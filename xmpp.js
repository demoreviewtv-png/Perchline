const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const utf64 = s => b64(enc.encode(s));
async function hmac(key, text, hash) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
async function scram(hash, pass, bare, first) {
  const a = Object.fromEntries(first.split(',').map(p => [p[0], p.slice(2)]));
  const key = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  const salted = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash, salt: unb64(a.s), iterations: +a.i }, key, hash === 'SHA-1' ? 160 : 256);
  const ck = await hmac(salted, 'Client Key', hash);
  const stored = await crypto.subtle.digest(hash, ck);
  const final = `c=biws,r=${a.r}`, msg = `${bare},${first},${final}`;
  const sig = await hmac(stored, msg, hash);
  const server = await hmac(await hmac(salted, 'Server Key', hash), msg, hash);
  return { nonce: a.r, reply: `${final},p=${b64(ck.map((x, i) => x ^ sig[i]))}`, verify: 'v=' + b64(server) };
}

const FEATURES = ['http://jabber.org/protocol/chatstates', 'http://jabber.org/protocol/disco#info', 'urn:ietf:rfc:5761', 'urn:ietf:rfc:5888', 'urn:xmpp:jingle-message:0', 'urn:xmpp:jingle:1', 'urn:xmpp:jingle:apps:dtls:0', 'urn:xmpp:jingle:apps:rtp:1', 'urn:xmpp:jingle:apps:rtp:audio', 'urn:xmpp:jingle:apps:rtp:video', 'urn:xmpp:jingle:transports:ice-udp:1', 'urn:xmpp:message-correct:0'];
const capsVer = async () => b64(await crypto.subtle.digest('SHA-1', enc.encode('client/web//Perchline<' + FEATURES.join('<') + '<')));
class Xmpp {
  constructor(jid, pass, url, on) {
    [this.user, this.domain] = jid.split('@');
    Object.assign(this, { jid, pass, url, on, n: 0, waiting: {} });
  }
  async discover() {
    try {
      const r = await fetch(`https://${this.domain}/.well-known/host-meta`, { signal: AbortSignal.timeout?.(8000) });
      const d = new DOMParser().parseFromString(await r.text(), 'text/xml');
      const l = [...d.getElementsByTagName('Link')].find(l => l.getAttribute('rel') === 'urn:xmpp:alt-connections:websocket' && l.getAttribute('href').startsWith('wss:'));
      if (l) return l.getAttribute('href');
    } catch {}
    return `wss://${this.domain}:5443/ws`;
  }
  async connect() {
    const url = this.url || await this.discover();
    if (!/^wss?:\/\//.test(url)) return this.close('The address must start with wss:// or ws://');
    const host = new URL(url).hostname;
    if (url.startsWith('ws://') && !Xmpp.allowed?.has(url) && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(host) && !confirm(`${host} is not encrypted. Your password and messages can be read or changed on the way. Connect anyway?`)) return this.close('Not connected');
    (Xmpp.allowed ||= new Set()).add(url); this.used = url;
    this.ws = new WebSocket(url, 'xmpp');
    this.ws.onopen = () => { this.opened = true; this.open(); };
    this.ws.onclose = () => this.close('Could not connect, or the connection was lost');
    this.ws.onmessage = m => {
      const doc = new DOMParser().parseFromString(`<s xmlns='jabber:client' xmlns:stream='http://etherx.jabber.org/streams'>${m.data}</s>`, 'text/xml');
      const el = doc.documentElement.firstElementChild;
      if (el) this.handle(el).catch(e => this.close(e.message));
    };
  }
  open() { this.send(`<open xmlns='urn:ietf:params:xml:ns:xmpp-framing' to='${esc(this.domain)}' version='1.0'/>`); }
  send(x) {
    if (this.ws?.readyState === 1) this.ws.send(x.replace(/^<(iq|message|presence)/, "<$1 xmlns='jabber:client'"));
  }
  iq(type, body, to) {
    const id = 'q' + ++this.n;
    return new Promise(done => {
      this.waiting[id] = done;
      this.send(`<iq type='${type}' id='${id}'${to ? ` to='${esc(to)}'` : ''}>${body}</iq>`);
    });
  }
  feed(text) {
    this.buf += text;
    const tag = /<(?:"[^"]*"|'[^']*'|[^'">])*>/g;
    tag.lastIndex = this.pos;
    let m;
    while ((m = tag.exec(this.buf))) {
      const t = m[0];
      this.pos = tag.lastIndex;
      if (t[1] === '?') continue;
      if (t.startsWith('<stream:stream')) { this.buf = this.buf.slice(this.pos); this.pos = tag.lastIndex = 0; continue; }
      if (t.startsWith('</stream:stream')) return this.close('Server ended the session');
      if (this.depth === 0) this.start = m.index;
      if (t[1] === '/') this.depth--; else if (!t.endsWith('/>')) this.depth++;
      if (this.depth === 0) {
        const xml = this.buf.slice(this.start, this.pos);
        this.buf = this.buf.slice(this.pos); this.pos = tag.lastIndex = 0;
        const doc = new DOMParser().parseFromString(`<s xmlns='jabber:client' xmlns:stream='http://etherx.jabber.org/streams'>${xml}</s>`, 'text/xml');
        this.handle(doc.documentElement.firstElementChild).catch(e => this.close(e.message));
      }
    }
  }
  async handle(e) {
    const has = n => e.getElementsByTagName(n)[0];
    switch (e.localName) {
      case 'features': {
        if (this.authed) {
          const bound = await this.iq('set', `<bind xmlns='urn:ietf:params:xml:ns:xmpp-bind'><resource>perch-${crypto.randomUUID().slice(0, 6)}</resource></bind>`);
          if (has('session') && !has('optional')) await this.iq('set', "<session xmlns='urn:ietf:params:xml:ns:xmpp-session'/>");
          this.full = bound.getElementsByTagName('jid')[0].textContent;
          return this.on('ready');
        }
        if (this.register) {
          const reg = await this.iq('get', "<query xmlns='jabber:iq:register'/>");
          const query = reg.getElementsByTagNameNS('jabber:iq:register', 'query')[0];
          if (reg.getAttribute('type') !== 'result' || !query) throw Error('This server does not allow creating accounts here. Try its website.');
          const filled = await this.register(query, this.user, this.pass);
          const made = await this.iq('set', `<query xmlns='jabber:iq:register'>${filled}</query>`);
          if (made.getAttribute('type') !== 'result') throw Error(made.getElementsByTagName('conflict')[0] ? 'That address is already taken' : 'The server rejected the sign-up: ' + (made.getElementsByTagName('text')[0]?.textContent || 'check the details'));
          this.register = null; this.onRegistered?.();
        }
        const offered = [...e.getElementsByTagName('mechanism')].map(x => x.textContent);
        this.mech = ['SCRAM-SHA-256', 'SCRAM-SHA-1', 'PLAIN'].find(x => offered.includes(x));
        if (!this.mech) throw Error('No supported sign-in method');
        this.bare = `n=${this.user.replace(/=/g, '=3D').replace(/,/g, '=2C')},r=${b64(crypto.getRandomValues(new Uint8Array(18)))}`;
        const init = this.mech === 'PLAIN' ? `\0${this.user}\0${this.pass}` : 'n,,' + this.bare;
        return this.send(`<auth xmlns='urn:ietf:params:xml:ns:xmpp-sasl' mechanism='${this.mech}'>${utf64(init)}</auth>`);
      }
      case 'open': return;
      case 'close': return this.close('Server ended the session');
      case 'challenge': {
        this.s = await scram(this.mech.slice(6), this.pass, this.bare, atob(e.textContent));
        if (!this.s.nonce.startsWith(this.bare.split(',r=')[1])) throw Error('Bad server reply');
        return this.send(`<response xmlns='urn:ietf:params:xml:ns:xmpp-sasl'>${utf64(this.s.reply)}</response>`);
      }
      case 'success':
        if (this.mech !== 'PLAIN' && atob(e.textContent) !== this.s.verify) throw Error('Server failed verification');
        this.authed = true; return this.open();
      case 'failure': throw Error('Sign-in failed. Check your address and password.');
      case 'error': throw Error('Server reported a stream error');
      case 'iq': {
        const done = this.waiting[e.getAttribute('id')], type = e.getAttribute('type');
        if (done && (type === 'result' || type === 'error')) { delete this.waiting[e.getAttribute('id')]; return done(e); }
        const from = e.getAttribute('from');
        if (type === 'get' || type === 'set') {
          const reply = `<iq id='${esc(e.getAttribute('id'))}'${from ? ` to='${esc(from)}'` : ''}`;
          if (type === 'set' && has('jingle')) { this.send(reply + " type='result'/>"); return this.on('jingle', e); }
          const info = e.getElementsByTagNameNS('http://jabber.org/protocol/disco#info', 'query')[0];
          if (type === 'get' && info) return this.send(`${reply} type='result'><query xmlns='http://jabber.org/protocol/disco#info'${info.getAttribute('node') ? ` node='${esc(info.getAttribute('node'))}'` : ''}><identity category='client' type='web' name='Perchline'/>${FEATURES.map(f => `<feature var='${f}'/>`).join('')}</query></iq>`);
          if (has('ping')) return this.send(reply + " type='result'/>");
          if (type === 'set' && has('query') && (!from || from === this.jid)) { this.send(reply + " type='result'/>"); return this.on('roster', e); }
          return this.send(reply + " type='error'><error type='cancel'><service-unavailable xmlns='urn:ietf:params:xml:ns:xmpp-stanzas'/></error></iq>");
        }
        return;
      }
      default: this.on(e.localName, e);
    }
  }
  close(why) {
    if (this.dead) return;
    this.dead = true;
    this.ws?.close();
    this.on('closed', why);
  }
}
