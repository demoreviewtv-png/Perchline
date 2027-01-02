// One iframe per account, so every account stays connected at once.
const frames = [];
let active;
function paint() {
  document.getElementById('tabs').replaceChildren(...frames.map(a => {
    const b = document.createElement('button');
    b.textContent = (a.jid || 'New account') + (a.unread ? ` (${a.unread})` : '');
    b.className = a === active ? 'main' : '';
    b.onclick = () => show(a);
    return b;
  }));
  const n = frames.reduce((s, a) => s + a.unread, 0);
  document.title = (n ? `(${n}) ` : '') + 'Perchline';
  chrome.action.setBadgeText({ text: n ? String(n) : '' });
}
function show(a) {
  active = a;
  for (const f of frames) f.el.hidden = f !== a;
  paint();
  a.el.contentWindow?.postMessage('shown', location.origin);
}
function add(jid = '') {
  const el = document.createElement('iframe');
  el.allow = 'camera; microphone; clipboard-write';
  el.src = 'index.html?account=' + encodeURIComponent(jid);
  el.hidden = true;
  const a = { el, jid, unread: 0 };
  frames.push(a);
  document.getElementById('frames').append(el);
  return a;
}
function drop(a) {
  a.el.remove(); frames.splice(frames.indexOf(a), 1);
  show(frames[0] || add());
}
addEventListener('message', e => {
  const a = frames.find(f => f.el.contentWindow === e.source);
  if (e.origin !== location.origin || !a) return;
  const { type, jid, unread } = e.data;
  if (type === 'unread') a.unread = unread;
  if (type === 'ready') {
    const other = frames.find(f => f !== a && f.jid === jid);
    a.jid = jid;
    if (other) { const viewing = a === active; drop(other); if (viewing) show(a); }
  }
  if (type === 'attention') return show(a);
  if (type === 'remove') return drop(a);
  paint();
});
document.getElementById('addAccount').onclick = () => show(frames.find(f => !f.jid) || add());
chrome.storage.local.get(null, all => {
  const jids = Object.keys(all).filter(k => k.startsWith('account:')).map(k => k.slice(8));
  if (!jids.length && all.jid) { jids.push(all.jid); chrome.storage.local.set({ ['account:' + all.jid]: { url: all.url || '' } }); }
  chrome.storage.local.remove(['jid', 'url']);
  jids.forEach(add);
  show(frames[0] || add());
});
