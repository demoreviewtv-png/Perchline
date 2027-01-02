const NS = 'urn:xmpp:jingle:apps:';
const at = o => Object.entries(o).filter(a => a[1] != null).map(([k, v]) => ` ${k}='${esc(v)}'`).join('');
function toJingle(sdp) {
  const [head, ...media] = sdp.split(/\r?\nm=/);
  const names = [];
  const contents = media.map(block => {
    const L = ('m=' + block).split(/\r?\n/).filter(Boolean);
    const all = p => L.filter(l => l.startsWith(p)).map(l => l.slice(p.length));
    const one = p => all(p)[0] ?? head.split(/\r?\n/).find(l => l.startsWith(p))?.slice(p.length);
    const kind = L[0].slice(2).split(' ')[0], mid = one('a=mid:');
    names.push(mid);
    const fb = id => all(`a=rtcp-fb:${id} `).map(v => { const [type, subtype] = v.split(' '); return `<rtcp-fb xmlns='${NS}rtp:rtcp-fb:0'${at({ type, subtype })}/>`; }).join('');
    const pts = all('a=rtpmap:').map(v => {
      const [id, codec] = v.split(' '), [name, clockrate, channels] = codec.split('/');
      const params = (all(`a=fmtp:${id} `)[0] || '').split(';').filter(Boolean).map(p => { const i = p.indexOf('='); return `<parameter${at(i < 0 ? { value: p } : { name: p.slice(0, i).trim(), value: p.slice(i + 1) })}/>`; }).join('');
      return `<payload-type${at({ id, name, clockrate, channels })}>${params}${fb(id)}</payload-type>`;
    }).join('');
    const ext = all('a=extmap:').map(v => { const [id, uri] = v.split(' '); return `<rtp-hdrext xmlns='${NS}rtp:rtp-hdrext:0'${at({ id: id.split('/')[0], uri })}/>`; }).join('');
    const ssrcs = {};
    for (const v of all('a=ssrc:')) {
      const [, id, name, value] = v.match(/^(\d+) ([^:]+):?(.*)$/);
      ssrcs[id] = (ssrcs[id] || '') + `<parameter${at({ name, value })}/>`;
    }
    const sources = Object.entries(ssrcs).map(([ssrc, p]) => `<source xmlns='${NS}rtp:ssma:0'${at({ ssrc })}>${p}</source>`).join('') +
      all('a=ssrc-group:').map(v => { const [semantics, ...ids] = v.split(' '); return `<ssrc-group xmlns='${NS}rtp:ssma:0'${at({ semantics })}>${ids.map(ssrc => `<source${at({ ssrc })}/>`).join('')}</ssrc-group>`; }).join('');
    const cands = all('a=candidate:').map((v, n) => {
      const p = v.split(' '), get = k => p.includes(k) ? p[p.indexOf(k) + 1] : null;
      return `<candidate${at({ id: 'c' + n, foundation: p[0], component: p[1], protocol: p[2].toLowerCase(), priority: p[3], ip: p[4], port: p[5], type: p[7], 'rel-addr': get('raddr'), 'rel-port': get('rport'), tcptype: get('tcptype'), generation: 0 })}/>`;
    }).join('');
    const [hash, print] = one('a=fingerprint:').split(' ');
    return `<content creator='initiator' senders='both'${at({ name: mid })}><description xmlns='${NS}rtp:1' media='${kind}'>${pts}${ext}${sources}<rtcp-mux/></description><transport xmlns='urn:xmpp:jingle:transports:ice-udp:1'${at({ ufrag: one('a=ice-ufrag:'), pwd: one('a=ice-pwd:') })}><fingerprint xmlns='${NS}dtls:0'${at({ hash, setup: one('a=setup:') })}>${print}</fingerprint>${cands}</transport></content>`;
  }).join('');
  return `<group xmlns='urn:xmpp:jingle:apps:grouping:0' semantics='BUNDLE'>${names.map(name => `<content${at({ name })}/>`).join('')}</group>${contents}`;
}
const kids = (n, name) => [...(n?.children || [])].filter(c => c.localName === name);
const g = (n, a) => (n.getAttribute(a) || '').replace(/[\r\n]/g, '');
function candidate(c) {
  let s = `candidate:${g(c, 'foundation')} ${g(c, 'component')} ${g(c, 'protocol')} ${g(c, 'priority')} ${g(c, 'ip')} ${g(c, 'port')} typ ${g(c, 'type')}`;
  if (g(c, 'rel-addr')) s += ` raddr ${g(c, 'rel-addr')} rport ${g(c, 'rel-port')}`;
  if (g(c, 'tcptype')) s += ` tcptype ${g(c, 'tcptype')}`;
  return s;
}
function fromJingle(j) {
  const contents = kids(j, 'content');
  const L = ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE ' + contents.map(c => g(c, 'name')).join(' ')];
  for (const c of contents) {
    const d = kids(c, 'description')[0], t = kids(c, 'transport')[0], fp = kids(t, 'fingerprint')[0];
    const pts = kids(d, 'payload-type');
    L.push(`m=${g(d, 'media')} 9 UDP/TLS/RTP/SAVPF ${pts.map(p => g(p, 'id')).join(' ')}`, 'c=IN IP4 0.0.0.0', 'a=mid:' + g(c, 'name'), 'a=sendrecv', 'a=rtcp-mux',
      'a=ice-ufrag:' + g(t, 'ufrag'), 'a=ice-pwd:' + g(t, 'pwd'), `a=fingerprint:${g(fp, 'hash')} ${fp.textContent.trim()}`, 'a=setup:' + g(fp, 'setup'));
    for (const p of pts) {
      const id = g(p, 'id'), ch = g(p, 'channels');
      L.push(`a=rtpmap:${id} ${g(p, 'name')}/${g(p, 'clockrate')}${ch > 1 ? '/' + ch : ''}`);
      const params = kids(p, 'parameter').map(q => g(q, 'name') ? `${g(q, 'name')}=${g(q, 'value')}` : g(q, 'value'));
      if (params.length) L.push(`a=fmtp:${id} ${params.join(';')}`);
      for (const f of kids(p, 'rtcp-fb')) L.push(`a=rtcp-fb:${id} ${g(f, 'type')} ${g(f, 'subtype')}`.trim());
    }
    for (const e of kids(d, 'rtp-hdrext')) L.push(`a=extmap:${g(e, 'id')} ${g(e, 'uri')}`);
    for (const s of kids(d, 'ssrc-group')) L.push(`a=ssrc-group:${g(s, 'semantics')} ${kids(s, 'source').map(q => g(q, 'ssrc')).join(' ')}`);
    for (const s of kids(d, 'source')) for (const p of kids(s, 'parameter')) L.push(`a=ssrc:${g(s, 'ssrc')} ${g(p, 'name')}${g(p, 'value') ? ':' + g(p, 'value') : ''}`);
    for (const k of kids(t, 'candidate')) L.push('a=' + candidate(k));
  }
  return L.join('\r\n') + '\r\n';
}
