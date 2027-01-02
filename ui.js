const $ = id => document.getElementById(id);
const chats = new Map();
let x, current, creds, retry, tab = 'chats', editing, muted = new Set(), sentState, pauseTimer;
const STATES = 'http://jabber.org/protocol/chatstates', CORRECT = 'urn:xmpp:message-correct:0';
const bareOf = j => j.split('/')[0];
function chat(jid, name, room) {
  if (!chats.has(jid)) chats.set(jid, { name: name || jid.split('@')[0], msgs: [], unread: 0, on: new Set(), room, nick: x.user });
  return chats.get(jid);
}
const saveRooms = () => chrome.storage.local.set({ ['rooms:' + x.jid]: [...chats].filter(a => a[1].room && !a[1].closed).map(a => a[0]) });
const notify = (title, message, jid = '') => chrome.notifications.create(`${x.jid}|${jid}|${Date.now()}`, { type: 'basic', iconUrl: 'icon.png', title, message });
chrome.notifications.onClicked.addListener(id => {
  const [account, jid] = id.split('|');
  if (account !== x?.jid) return;
  chrome.windows.getCurrent(w => chrome.windows.update(w.id, { focused: true }));
  tell({ type: 'attention' });
  if (chats.has(jid)) select(jid);
  chrome.notifications.clear(id);
});
function el(tag, text, cls) { const n = document.createElement(tag); n.textContent = text; n.className = cls || ''; return n; }
const drawn = new WeakMap(), heads = new Map();
function draw() {
  const latest = c => c.msgs.at(-1)?.time || 0;
  $('list').replaceChildren(...[...chats].filter(a => !!a[1].room === (tab === 'rooms')).sort((a, b) => pins.has(b[0]) - pins.has(a[0]) || latest(b[1]) - latest(a[1]) || a[1].name.localeCompare(b[1].name)).map(([jid, c]) => {
    const b = el('button', '', jid === current ? 'on' : '');
    const i = el('i', c.name[0].toUpperCase(), c.on.size && !c.room ? 'online' : '');
    if (avatars.has(jid)) { i.textContent = ''; i.style.backgroundImage = `url(${avatars.get(jid)})`; }
    else i.style.background = `hsl(${[...jid].reduce((h, ch) => h + ch.charCodeAt(0) * 7, 0) % 360} 75% 75%)`;
    const label = el('span', c.name + (c.unread ? ` (${c.unread})` : '') + (muted.has(jid) ? ' 🔕' : '') + (pins.has(jid) ? ' 📌' : ''));
    const last = c.msgs.at(-1);
    label.append(el('small', c.draft && jid !== current ? 'Draft: ' + c.draft : last ? (last.me ? 'You: ' : '') + summary(last.body) : ''));
    b.dataset.q = `${c.name} ${jid}`.toLowerCase();
    b.append(i, label);
    b.onclick = () => select(jid);
    return b;
  }));
  for (const [id, t] of [['tabChats', 'chats'], ['tabRooms', 'rooms']]) {
    const n = [...chats.values()].reduce((s, c) => s + (!!c.room === (t === 'rooms') ? c.unread : 0), 0);
    $(id).textContent = (t === 'rooms' ? 'Rooms' : 'Chats') + (n ? ` (${n})` : '');
    $(id).className = tab === t ? 'on' : '';
  }
  $('who').placeholder = tab === 'rooms' ? 'Room name or address' : 'friend@server';
  const c = chats.get(current);
  $('voice').hidden = !c; $('video').hidden = !c || c.room;
  $('leave').hidden = !c?.room;
  $('mute').hidden = !c; $('mute').textContent = muted.has(current) ? 'Unmute' : 'Mute';
  $('remove').hidden = $('block').hidden = !c || c.room;
  $('more').hidden = !c; $('more').textContent = c?.room ? 'Invite / topic' : 'Rename';
  $('hint').hidden = !editing; $('hint').textContent = 'Editing your last message. Press Esc to cancel.';
  $('send').hidden = !c;
  $('menu').hidden = !c;
  $('title').textContent = c ? c.name : 'Pick a chat';
  $('sub').textContent = !c ? '' : c.error || (c.room ? [c.subject, [...c.on].join(', ')].filter(Boolean).join(' | ') : c.typing ? 'typing…' : c.on.size ? c.status || 'online' : 'offline');
  const log = $('log'), stick = log.dataset.chat !== current || log.scrollHeight - log.scrollTop - log.clientHeight < 80, top = log.scrollTop;
  let day;
  const nodes = (c?.msgs || []).flatMap(m => {
    const d = m.time.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    const sig = [m.body, m.edited, m.got, m.nick, $('clock').value, c.friend, document.querySelector('[data-k=load]').value].join('\n');
    const head = d === day ? [] : [heads.get(d) || heads.set(d, el('h4', d)).get(d)];
    day = d;
    const known = drawn.get(m);
    if (known?.sig === sig) return [...head, known.p];
    const p = el('p', '', m.me ? 'me' : '');
    p.tabIndex = 0;
    const parts = m.body.split(URLS), media = [];
    const alone = parts.every((t, n) => n % 2 ? kindOf(t) : !t.trim());
    parts.forEach((part, n) => {
      if (!(n % 2)) return alone || p.append(...rich(part));
      if (kindOf(part)) media.push(attachment(part, m, c));
      if (alone) return;
      const a = el('a', part); a.href = part; a.target = '_blank'; a.rel = 'noreferrer';
      p.append(a);
    });
    p.append(...media, ...linkCards(m, c), ...addressCards(m));
    if (alone) p.classList.add('bare');
    p.append(el('small', `${c.room && !m.me ? m.nick + ', ' : ''}${m.time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hourCycle: $('clock').value })}${m.edited ? ', edited' : ''}${m.got ? ' ✓' : ''}`));
    const acts = el('span', '', 'acts'), copy = el('button', 'Copy'), reply = el('button', 'Reply');
    copy.onclick = () => navigator.clipboard.writeText(m.body).then(() => { copy.textContent = 'Copied'; });
    reply.onclick = () => { $('text').value = m.body.split('\n').map(l => '> ' + l).join('\n') + '\n' + $('text').value; grow(); $('text').focus(); };
    acts.append(copy, reply); p.append(acts);
    drawn.set(m, { sig, p });
    return [...head, p];
  });
  const keep = new Set(nodes);
  [...log.children].forEach(n => keep.has(n) || n.remove());
  nodes.forEach((n, at) => { if (log.children[at] !== n) log.insertBefore(n, log.children[at] || null); });
  if (log.dataset.chat !== current) document.querySelectorAll('.att-audio').forEach(n => n.isConnected || n.stop());
  if (!c) log.append(el('div', 'Choose a chat on the left, or add a friend to start one.', 'empty'));
  log.dataset.chat = current;
  log.scrollTop = stick ? log.scrollHeight : top;
  const unread = [...chats.values()].reduce((n, v) => n + v.unread, 0);
  tell({ type: 'unread', unread });
  jump();
  filter();
}
const filter = () => { for (const b of $('list').children) b.hidden = !b.dataset.q.includes($('find').value.toLowerCase()); };
$('find').oninput = filter;
const grow = () => { const t = $('text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
const jump = () => { const l = $('log'); $('jump').hidden = !current || l.scrollHeight - l.scrollTop - l.clientHeight < 80; };
function state(name) {
  if (!x || x.dead || !current || chats.get(current)?.room || document.querySelector('[data-k=typing]').value === 'off' || sentState === name) return;
  sentState = name;
  x.send(`<message to='${esc(current)}' type='chat'><${name} xmlns='${STATES}'/><no-store xmlns='urn:xmpp:hints'/></message>`);
}
function leaveChat() {
  document.querySelectorAll('.att-audio').forEach(n => n.stop());
  clearTimeout(pauseTimer);
  if (sentState === 'composing') state('paused');
  sentState = null;
  if (editing) { $('text').value = editing.saved; editing = null; }
  if (chats.has(current)) chats.get(current).draft = $('text').value;
  $('text').value = '';
}
function close() { leaveChat(); current = null; grow(); draw(); }
function select(jid) {
  leaveChat();
  $('text').value = chats.get(jid).draft || '';
  current = jid;
  const c = chats.get(jid);
  if (c.closed) { c.closed = false; join(jid); }
  tab = c.room ? 'rooms' : 'chats';
  c.unread = 0;
  if (!c.room && !c.loaded) {
    c.loaded = true;
    c.first = ''; c.done = c.busy = false; loadHistory(jid);
  }
  draw();
  grow();
  $('log').scrollTop = $('log').scrollHeight;
  $('text').focus();
}
function message(m, old, stamp) {
  const kid = n => m.getElementsByTagName(n)[0];
  const outer = m.getAttribute('from') || x.jid;
  const wrap = kid('result') || kid('sent') || kid('received');
  if (wrap && kid('forwarded')) {
    if (m.getAttribute('from') && outer !== x.jid) return;
    const inner = kid('forwarded').getElementsByTagName('message')[0];
    return inner && message(inner, wrap.localName === 'result', kid('delay')?.getAttribute('stamp'));
  }
  const jm = [...m.children].find(n => n.namespaceURI === 'urn:xmpp:jingle-message:0');
  if (jm) return old || kid('delay') ? undefined : onCall(outer, jm);
  if (m.getAttribute('type') === 'error') return;
  const [from, nick] = outer.split(/\/(.*)/s);
  const room = m.getAttribute('type') === 'groupchat';
  if (room && !chats.has(from)) return;
  if (!room && chats.get(from)?.room) return;
  const me = room ? nick === chats.get(from).nick : from === x.jid;
  const jid = !room && me ? bareOf(m.getAttribute('to')) : from;
  const c = chat(jid);
  const receipt = m.getElementsByTagNameNS('urn:xmpp:receipts', 'received')[0];
  if (receipt) {
    const hit = c.msgs.find(a => a.id === receipt.getAttribute('id'));
    if (hit) hit.got = true;
    return draw();
  }
  if (!old && !me) c.typing = !!kid('composing');
  const body = [...m.children].find(n => n.localName === 'body')?.textContent;
  const subject = [...m.children].find(n => n.localName === 'subject');
  if (room && subject && !body) c.subject = subject.textContent;
  if (!body) return draw();
  const id = m.getAttribute('id');
  if (id && c.msgs.some(a => a.id === id && a.me === me && a.nick === nick)) return;
  const fix = m.getElementsByTagNameNS(CORRECT, 'replace')[0]?.getAttribute('id');
  const target = fix && c.msgs.find(a => a.id === fix && a.me === me && a.nick === nick);
  if (target) { Object.assign(target, { body, edited: true }); return draw(); }
  const delay = stamp || kid('delay')?.getAttribute('stamp');
  c.msgs.push({ id: fix || id, body, me, nick, edited: !!fix, time: delay ? new Date(delay) : new Date() });
  c.msgs.sort((a, b) => a.time - b.time);
  if (!me && !old && !delay) {
    if (kid('request') && !room) x.send(`<message to='${esc(outer)}'><received xmlns='urn:xmpp:receipts' id='${esc(id)}'/></message>`);
    const away = jid !== current || !document.hasFocus();
    if (away) c.unread++;
    if (away && !muted.has(jid)) notify(c.name, summary(body), jid);
  }
  draw();
}
function roster(iq) {
  for (const i of iq.getElementsByTagName('item')) {
    const jid = i.getAttribute('jid');
    if (!jid) continue;
    if (i.getAttribute('subscription') === 'remove') chats.delete(jid);
    else chat(jid, i.getAttribute('name')).friend = true;
  }
  draw();
}
const join = jid => x.send(`<presence to='${esc(jid + '/' + chats.get(jid).nick)}'><x xmlns='http://jabber.org/protocol/muc'>${chats.get(jid).password ? `<password>${esc(chats.get(jid).password)}</password>` : ''}</x></presence>`);
function presence(p) {
  const [from, res] = p.getAttribute('from').split(/\/(.*)/s), type = p.getAttribute('type');
  if (type === 'subscribe') {
    if ([...$('requests').children].some(n => n.dataset.from === from)) return;
    const box = el('div', ''), b = el('button', 'Accept ' + from), no = el('button', 'Decline');
    box.dataset.from = from;
    b.onclick = () => { x.send(`<presence to='${esc(from)}' type='subscribed'/>`); x.send(`<presence to='${esc(from)}' type='subscribe'/>`); box.remove(); };
    no.onclick = () => { x.send(`<presence to='${esc(from)}' type='unsubscribed'/>`); box.remove(); };
    box.append(b, no);
    return $('requests').append(box);
  }
  const c = chats.get(from);
  if (!c || from === x.jid) return;
  if (type === 'error') {
    if (c.room && p.getElementsByTagName('conflict')[0]) { c.nick += '_'; return join(from); }
    c.error = 'Error: ' + (p.getElementsByTagName('error')[0]?.firstElementChild?.localName || 'could not join');
  } else {
    type === 'unavailable' ? c.on.delete(res) : c.on.add(res);
    if (c.room) {
      // Real addresses, where the room shows them, are what group calls ring.
      const real = p.getElementsByTagNameNS('http://jabber.org/protocol/muc#user', 'item')[0]?.getAttribute('jid');
      c.jids = c.jids || new Map();
      type !== 'unavailable' && real ? c.jids.set(res, bareOf(real)) : c.jids.delete(res);
      if (type === 'unavailable') gcGone(from, res);
    }
    c.error = '';
    if (!c.room) {
      const get = n => p.getElementsByTagName(n)[0]?.textContent;
      c.status = [{ away: 'away', xa: 'away', dnd: 'do not disturb', chat: 'free to chat' }[get('show')], get('status')].filter(Boolean).join(': ');
      seenPhoto(from, p);
    }
    const codes = [...p.getElementsByTagName('status')].map(s => s.getAttribute('code'));
    if (c.room && codes.includes('201')) x.iq('set', "<query xmlns='http://jabber.org/protocol/muc#owner'><x xmlns='jabber:x:data' type='submit'/></query>", from);
  }
  draw();
}
async function ready() {
  $('login').hidden = true; $('app').hidden = false; $('status').textContent = x.jid + (x.used.startsWith('ws://') ? ' ⚠ not encrypted' : '');
  for (const c of chats.values()) { c.on.clear(); c.jids?.clear(); c.loaded = false; }
  roster(await x.iq('get', "<query xmlns='jabber:iq:roster'/>"));
  await signedIn().catch(() => {});
  await announce();
  for (const [jid, c] of chats) if (c.friend) loadAvatar(jid);
  x.iq('set', "<enable xmlns='urn:xmpp:carbons:2'/>");
  findRelays();
  findUpload();
  const key = 'rooms:' + x.jid;
  chrome.storage.local.get('muted:' + x.jid, v => { muted = new Set(v['muted:' + x.jid]); draw(); });
  chrome.storage.local.get(key, v => {
    for (const jid of v[key] || []) chat(jid, null, true);
    for (const [jid, c] of chats) if (c.room && !c.closed) join(jid);
    if (current) select(current); else draw();
    syncRooms();
  });
}
// Extensions can't override certificate checks, so the popup opens Chrome's own warning page.
function certPopup(used) {
  if (document.querySelector('dialog[open]')) return;
  const url = new URL(used.replace('wss:', 'https:'));
  const d = el('dialog', ''), open = el('button', 'Open certificate warning'), again = el('button', 'Try again'), no = el('button', 'Close');
  open.className = 'main';
  open.onclick = () => chrome.windows.create({ url: url.origin + '/', type: 'popup', width: 720, height: 640 });
  again.onclick = () => { d.close(); $('login').requestSubmit(); };
  no.onclick = () => d.close();
  d.onclose = () => d.remove();
  d.append(el('h3', 'Could not connect to ' + url.host), el('p', 'If the certificate is the problem: open the warning, choose Advanced, then Proceed, close that window and press Try again.'), el('p', 'If no warning appears, the certificate is not what is failing. The server may be off, the port blocked, or the WebSocket address wrong.'), open, again, no);
  document.body.append(d); d.showModal();
}
function start() {
  let signedIn = false;
  x = new Xmpp(...creds, (type, e) => {
    if (type === 'ready') { signedIn = true; ready(); }
    else if (type === 'message') message(e);
    else if (type === 'presence') presence(e);
    else if (type === 'roster') roster(e);
    else if (type === 'jingle') onJingle(e);
    else if (type === 'closed') {
      if ($('app').hidden) {
        $('note').textContent = e;
        if (!x.opened && x.used?.startsWith('wss://')) certPopup(x.used);
        return;
      }
      $('status').textContent = e + '. Reconnecting…';
      retry = setTimeout(start, signedIn ? 3000 : 15000);
    }
  });
  if (registering) { x.register = askRegistration; x.onRegistered = () => { registering = false; }; }
  x.connect();
}
$('tabChats').onclick = () => { tab = 'chats'; close(); };
$('tabRooms').onclick = () => { tab = 'rooms'; close(); };
$('add').onsubmit = e => {
  e.preventDefault();
  let jid = $('who').value.trim().toLowerCase();
  if (tab === 'rooms') {
    if (!jid.includes('@')) jid += '@conference.' + x.domain;
    chat(jid, null, true); join(jid); saveRooms(); publishMark(jid);
  } else {
    x.iq('set', `<query xmlns='jabber:iq:roster'><item jid='${esc(jid)}'/></query>`);
    x.send(`<presence to='${esc(jid)}' type='subscribe'/>`); chat(jid);
  }
  $('who').value = ''; select(jid);
};
$('leave').onclick = () => {
  if (group?.room === current) gcEnd(true);
  x.send(`<presence to='${esc(current + '/' + chats.get(current).nick)}' type='unavailable'/>`);
  const jid = current; close(); chats.delete(jid); saveRooms(); removeMark(jid); draw();
};
$('mute').onclick = () => {
  muted.has(current) ? muted.delete(current) : muted.add(current);
  chrome.storage.local.set({ ['muted:' + x.jid]: [...muted] }); draw();
};
$('remove').onclick = () => {
  if (!confirm(`Remove ${chats.get(current).name} from your contacts?`)) return;
  const jid = current; close();
  x.iq('set', `<query xmlns='jabber:iq:roster'><item jid='${esc(jid)}' subscription='remove'/></query>`);
  chats.delete(jid); draw();
};
$('signout').onclick = () => {
  clearTimeout(retry);
  finish(true);
  gcEnd(true);
  x.send("<presence type='unavailable'/>");
  x.dead = true; x.ws?.close();
  remember(x.jid, creds[2], '').then(() => location.replace('index.html?account=' + encodeURIComponent(x.jid)));
};
$('text').oninput = () => {
  grow(); clearTimeout(pauseTimer);
  if (editing) return;
  if (!$('text').value) return state('active');
  state('composing');
  pauseTimer = setTimeout(() => state('paused'), 4000);
};
$('text').onkeydown = e => {
  if (e.isComposing) return;
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('send').requestSubmit(); }
  if (e.key === 'ArrowUp' && !$('text').value && !editing) {
    const m = chats.get(current)?.msgs.findLast?.(a => a.me && a.id) || [...chats.get(current)?.msgs || []].reverse().find(a => a.me && a.id);
    if (!m) return;
    e.preventDefault(); editing = { id: m.id, saved: '' }; $('text').value = m.body; grow(); draw();
  }
};
$('log').onscroll = jump;
$('jump').onclick = () => { $('log').scrollTop = $('log').scrollHeight; jump(); };
addEventListener('focus', () => { const c = chats.get(current); if (c?.unread) { c.unread = 0; draw(); } });
addEventListener('keydown', e => {
  if ($('app').hidden || !$('call').hidden || document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); $('find').focus(); $('find').select(); }
  else if (e.key === 'Escape') {
    if (editing) { $('text').value = editing.saved; editing = null; grow(); draw(); }
    else if ($('find').value) { $('find').value = ''; filter(); }
    else if (current) close();
  } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const shown = [...$('list').children].filter(b => !b.hidden);
    const at = shown.findIndex(b => b.classList.contains('on')), step = e.key === 'ArrowDown' ? 1 : -1;
    shown[at < 0 ? 0 : (at + step + shown.length) % shown.length]?.click();
  }
});
$('find').onkeydown = e => { if (e.key === 'Enter') [...$('list').children].find(b => !b.hidden)?.click(); };
$('send').onsubmit = e => {
  e.preventDefault();
  const body = $('text').value, c = chats.get(current);
  if (!body.trim() || !c || x.dead) return;
  const id = crypto.randomUUID(), fix = editing;
  clearTimeout(pauseTimer); sentState = 'active';
  x.send(`<message to='${esc(current)}' type='${c.room ? 'groupchat' : 'chat'}' id='${id}'><body>${esc(body)}</body>${c.room ? '' : `<request xmlns='urn:xmpp:receipts'/><active xmlns='${STATES}'/>`}${fix ? `<replace xmlns='${CORRECT}' id='${esc(fix.id)}'/>` : ''}</message>`);
  if (!c.room) {
    const old = fix && c.msgs.find(a => a.id === fix.id && a.me);
    if (old) Object.assign(old, { body, edited: true, got: false });
    else c.msgs.push({ id, body, me: true, time: new Date() });
  }
  editing = null; $('text').value = ''; grow(); draw();
  $('log').scrollTop = $('log').scrollHeight;
};
setInterval(() => x && !x.dead && x.authed && x.iq('get', "<ping xmlns='urn:xmpp:ping'/>"), 60000);
