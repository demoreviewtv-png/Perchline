// Join buttons for addresses in messages, and group sync through the account's bookmarks.
const MARKS = 'urn:xmpp:bookmarks:1';
const ADDRESS = /(?<![\w.+\-/])(xmpp:)?([\w.+\-]+@[a-z0-9\-]+(?:\.[a-z0-9\-]+)+)(\?join)?/gi;
const bookmarkSet = key => new Promise(done => chrome.storage.local.get(key, v => done(new Set(v[key]))));

function publishMark(jid) {
  const c = chats.get(jid);
  const field = (name, value) => `<field var='pubsub#${name}'><value>${value}</value></field>`;
  x.iq('set', `<pubsub xmlns='http://jabber.org/protocol/pubsub'><publish node='${MARKS}'><item id='${esc(jid)}'><conference xmlns='${MARKS}' name='${esc(c.name)}' autojoin='true'><nick>${esc(c.nick)}</nick>${c.password ? `<password>${esc(c.password)}</password>` : ''}</conference></item></publish><publish-options><x xmlns='jabber:x:data' type='submit'><field var='FORM_TYPE' type='hidden'><value>http://jabber.org/protocol/pubsub#publish-options</value></field>${field('persist_items', 'true')}${field('max_items', 'max')}${field('send_last_published_item', 'never')}${field('access_model', 'whitelist')}</x></publish-options></pubsub>`);
  bookmarkSet('left:' + x.jid).then(left => { left.delete(jid); chrome.storage.local.set({ ['left:' + x.jid]: [...left] }); });
}
async function removeMark(jid) {
  x.iq('set', `<pubsub xmlns='http://jabber.org/protocol/pubsub'><retract node='${MARKS}' notify='true'><item id='${esc(jid)}'/></retract></pubsub>`);
  const left = await bookmarkSet('left:' + x.jid);
  chrome.storage.local.set({ ['left:' + x.jid]: [...left.add(jid)] });
}

async function syncRooms() {
  const ask = body => within(x.iq('get', body)).catch(() => null);
  const [modern, old] = await Promise.all([
    ask(`<pubsub xmlns='http://jabber.org/protocol/pubsub'><items node='${MARKS}'/></pubsub>`),
    ask("<query xmlns='jabber:iq:private'><storage xmlns='storage:bookmarks'/></query>")
  ]);
  const found = new Map(), left = await bookmarkSet('left:' + x.jid), before = await bookmarkSet('synced:' + x.jid);
  const read = (jid, n) => ({
    jid: jid.toLowerCase(), name: n.getAttribute('name'), autojoin: ['true', '1'].includes(n.getAttribute('autojoin')),
    nick: n.getElementsByTagName('nick')[0]?.textContent, password: n.getElementsByTagName('password')[0]?.textContent
  });
  for (const n of old?.getElementsByTagName('conference') || []) {
    const mark = read(n.getAttribute('jid') || '', n);
    if (mark.jid && !left.has(mark.jid)) found.set(mark.jid, mark);
  }
  for (const item of modern?.getElementsByTagName('item') || []) {
    const n = item.getElementsByTagName('conference')[0];
    if (n) found.set(item.getAttribute('id').toLowerCase(), read(item.getAttribute('id'), n));
  }
  // A group synced earlier and now gone was left on another device.
  if (modern?.getAttribute('type') === 'result') for (const jid of before) {
    if (found.has(jid) || !chats.get(jid)?.room) continue;
    x.send(`<presence to='${esc(jid + '/' + chats.get(jid).nick)}' type='unavailable'/>`);
    if (current === jid) close();
    chats.delete(jid);
  }
  for (const [jid, mark] of found) {
    const had = chats.has(jid), c = chat(jid, mark.name, true);
    if (!c.room) continue;
    if (mark.name) c.name = mark.name;
    c.password = mark.password;
    if (!had && mark.nick) c.nick = mark.nick;
    c.closed = !had && !mark.autojoin;
    if (!c.closed && (!had || c.password)) join(jid);
  }
  chrome.storage.local.set({ ['synced:' + x.jid]: [...found.keys()] });
  saveRooms(); draw();
}

function addContact(jid) {
  x.iq('set', `<query xmlns='jabber:iq:roster'><item jid='${esc(jid)}'/></query>`);
  x.send(`<presence to='${esc(jid)}' type='subscribe'/>`);
}
function openAddress(jid, room) {
  if (!chats.has(jid)) {
    if (room) {
      if (!confirm(`Join the group ${jid}?`)) return;
      chat(jid, null, true); join(jid); saveRooms(); publishMark(jid);
    } else {
      chat(jid);
      if (confirm(`Also add ${jid} to your contacts? Cancel just opens the chat.`)) addContact(jid);
    }
  }
  select(jid);
}
function addressCards(m) {
  const text = m.body.split('\n').filter(l => !l.startsWith('>')).join('\n').replace(new RegExp(URLS, 'g'), ' ');
  const seen = new Map();
  for (const [, scheme, address, joins] of text.matchAll(ADDRESS)) {
    const jid = address.toLowerCase(), domain = jid.split('@')[1];
    // Ordinary email addresses are not chat addresses.
    if (jid === x.jid || (!scheme && /^(gmail|outlook|hotmail|yahoo|icloud|proton|protonmail)\./.test(domain))) continue;
    seen.set(jid, !!joins || !!chats.get(jid)?.room || /^(conference|muc|rooms?|chat|groups?)\./.test(domain));
  }
  return [...seen].slice(0, 3).map(([jid, room]) => button(`${room ? '👥 Join' : '💬 Chat with'} ${jid}`, 'att att-ask', room ? 'Open group' : 'Open chat', () => openAddress(jid, room)));
}

$('share').onclick = () => navigator.clipboard.writeText(`xmpp:${current}${chats.get(current).room ? '?join' : ''}`);
// Accept pasted xmpp: links in the add box.
$('add').addEventListener('submit', () => { $('who').value = $('who').value.trim().replace(/^xmpp:/i, '').split('?')[0]; }, true);
