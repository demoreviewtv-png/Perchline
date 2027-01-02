// Extras: voice messages, earlier history, search, pinned chats, emoji, text styling.
TYPES.weba = 'audio/webm';
let pins = new Set(), pinsFor, rec, searchedChat;

function rich(text) {
  const out = [], lines = text.split('\n');
  const style = s => s.split(/(?<![\w`*~])(`[^`\n]+`|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_|~[^~\s][^~\n]*~)(?![\w`*~])/).map((t, i) =>
    i % 2 ? el({ '`': 'code', '*': 'strong', _: 'em', '~': 's' }[t[0]], t.slice(1, -1)) : t);
  for (let i = 0; i < lines.length;) {
    const quoted = lines[i].startsWith('>'), block = [];
    while (i < lines.length && lines[i].startsWith('>') === quoted) block.push(lines[i++]);
    if (!quoted) { out.push(...style(block.join('\n'))); continue; }
    const q = el('span', '', 'quote');
    q.append(...style(block.map(l => l.replace(/^> ?/, '')).join('\n')));
    out.push(q);
  }
  return out;
}

async function loadHistory(jid) {
  const c = chats.get(jid);
  if (!c || c.busy) return;
  c.busy = true; draw();
  try {
    const reply = await within(x.iq('set', `<query xmlns='urn:xmpp:mam:2'><x xmlns='jabber:x:data' type='submit'><field var='FORM_TYPE' type='hidden'><value>urn:xmpp:mam:2</value></field><field var='with'><value>${esc(jid)}</value></field></x><set xmlns='http://jabber.org/protocol/rsm'><max>50</max><before>${esc(c.first || '')}</before></set></query>`));
    const fin = reply.getElementsByTagName('fin')[0], first = reply.getElementsByTagName('first')[0]?.textContent;
    if (fin) { c.first = first; c.done = !first || fin.getAttribute('complete') === 'true'; }
  } catch {}
  c.busy = false; draw();
}
$('older').onclick = async () => {
  const log = $('log'), fromEnd = log.scrollHeight - log.scrollTop;
  await loadHistory(current);
  log.scrollTop = log.scrollHeight - fromEnd;
};

function findInChat() {
  const term = $('seek').hidden ? '' : $('seek').value.toLowerCase();
  for (const n of $('log').children) n.hidden = !!term && (n.tagName !== 'P' || !n.textContent.toLowerCase().includes(term));
}
const openSearch = () => { $('seek').hidden = false; $('seek').focus(); };
const closeSearch = () => { $('seek').hidden = true; $('seek').value = ''; findInChat(); };
$('search').onclick = openSearch;
$('seek').oninput = findInChat;
$('seek').onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); closeSearch(); $('text').focus(); } };
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'f' && current) { e.preventDefault(); openSearch(); } });

$('pin').onclick = () => {
  pins.has(current) ? pins.delete(current) : pins.add(current);
  chrome.storage.local.set({ ['pins:' + x.jid]: [...pins] }); draw();
};

for (const face of '😀 😂 😊 😍 😉 😎 🤔 😅 😢 😭 😡 😴 👍 👎 👏 🙏 👋 💪 ❤️ 🔥 🎉 ✨ ✅ 👀'.split(' ')) {
  const b = el('button', face); b.type = 'button';
  b.onclick = () => { const t = $('text'); t.setRangeText(face, t.selectionStart, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input')); $('faces').hidden = true; t.focus(); };
  $('faces').append(b);
}
$('emoji').onclick = () => { $('faces').hidden = !$('faces').hidden; };

function stopRecording(send) {
  if (!rec) return;
  const r = rec; rec = null;
  r.send = send; clearInterval(r.timer); $('recording').hidden = true;
  r.media.stop();
}
$('talk').onclick = async () => {
  if (rec) return;
  const jid = current;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return alert('The microphone is not available. Check the permission for Perchline.'); }
  if (jid !== current || rec) return stream.getTracks().forEach(t => t.stop());
  const mp4 = MediaRecorder.isTypeSupported('audio/mp4'), media = new MediaRecorder(stream, { mimeType: mp4 ? 'audio/mp4' : 'audio/webm' }), parts = [];
  const r = rec = { jid, media }, since = Date.now();
  media.ondataavailable = e => parts.push(e.data);
  media.onstop = () => {
    stream.getTracks().forEach(t => t.stop());
    if (r.send && current === r.jid) sendFiles([new File(parts, `voice-${Date.now()}.${mp4 ? 'm4a' : 'weba'}`, { type: mp4 ? 'audio/mp4' : 'audio/webm' })]);
  };
  const tick = () => { $('recTime').textContent = '● Recording ' + clockText((Date.now() - since) / 1000); };
  media.start(); tick(); r.timer = setInterval(tick, 500); $('recording').hidden = false;
};
$('recSend').onclick = () => stopRecording(true);
$('recCancel').onclick = () => stopRecording(false);

const baseDraw = draw;
draw = function () {
  baseDraw();
  const c = chats.get(current);
  if (x && pinsFor !== x.jid) {
    pinsFor = x.jid; pins = new Set();
    chrome.storage.local.get('pins:' + x.jid, v => { pins = new Set(v['pins:' + pinsFor]); draw(); });
  }
  if (rec && rec.jid !== current) stopRecording(false);
  if (searchedChat !== current) { searchedChat = current; $('faces').hidden = true; closeSearch(); } else findInChat();
  $('pin').textContent = pins.has(current) ? 'Unpin' : 'Pin to top';
  $('older').hidden = !c || c.room || !c.first || c.done;
  $('older').disabled = !!c?.busy;
  $('older').textContent = c?.busy ? 'Loading…' : 'Load earlier messages';
};
