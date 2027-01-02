// Look at shared files without leaving the chat.
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', pdf: 'application/pdf' };
const TEXT = 'txt md log csv json xml yml yaml ini conf js ts py c cpp h java sh bat html css brs'.split(' ');
const LIMIT = 50 * 1048576;
let job, blobUrl;
function fileName(url) {
  try {
    const u = new URL(url), last = decodeURIComponent(u.pathname.split('/').pop());
    return u.protocol === 'https:' && /\.[a-z0-9]{1,8}$/i.test(last) ? last : '';
  } catch { return ''; }
}
async function preview(url) {
  const name = fileName(url), ext = name.split('.').pop().toLowerCase();
  closePreview();
  const mine = job = new AbortController();
  $('pvName').textContent = name;
  $('pvBody').replaceChildren(el('p', 'Loading…'));
  $('pvSave').hidden = true; $('pvOpen').href = url;
  const all = [...document.querySelectorAll('#log .att-img img')].map(i => i.getAttribute('src')), at = all.indexOf(url);
  for (const [id, step] of [['pvPrev', -1], ['pvNext', 1]]) {
    const next = at < 0 ? null : all[at + step];
    $(id).hidden = !next; $(id).onclick = () => preview(next);
  }
  if (!$('viewer').open) $('viewer').showModal();
  try {
    const r = await fetch(url, { signal: mine.signal, credentials: 'omit' });
    if (!r.ok) throw Error(r.status === 404 ? 'This file is no longer on the server.' : `The server refused (${r.status}).`);
    if (+r.headers.get('content-length') > LIMIT) { mine.abort(); return $('pvBody').replaceChildren(el('p', 'Too big to preview. Use "Open in browser".')); }
    // The type comes from the file name, never from the server, so a web page can't run in here.
    const blob = new Blob([await r.arrayBuffer()], { type: TYPES[ext] || 'application/octet-stream' });
    if (job !== mine) return;
    blobUrl = URL.createObjectURL(blob);
    $('pvSave').href = blobUrl; $('pvSave').download = name; $('pvSave').hidden = false;
    let view;
    const kind = (TYPES[ext] || '').split('/')[0];
    if (kind === 'image') view = el('img', '');
    else if (kind === 'video' || kind === 'audio') { view = el(kind, ''); view.controls = true; }
    else if (ext === 'pdf') view = el('iframe', '');
    else if (TEXT.includes(ext)) view = el('pre', await blob.slice(0, 200000).text() + (blob.size > 200000 ? '\n… (cut off here)' : ''));
    else view = el('p', `No preview for .${ext} files (${Math.ceil(blob.size / 1024)} KB). You can download it.`);
    if (kind || ext === 'pdf') view.src = blobUrl;
    if (job === mine) $('pvBody').replaceChildren(view);
  } catch (e) {
    if (job === mine && e.name !== 'AbortError') $('pvBody').replaceChildren(el('p', e.message === 'Failed to fetch' ? 'Could not load the file.' : e.message));
  }
}
function closePreview() {
  job?.abort(); job = null;
  $('pvBody').replaceChildren();
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  blobUrl = null;
}
$('viewer').onclose = closePreview;
$('viewer').onkeydown = e => { const b = $({ ArrowLeft: 'pvPrev', ArrowRight: 'pvNext' }[e.key]); if (b && !b.hidden && !/^(VIDEO|AUDIO)$/.test(e.target.tagName)) b.click(); };
$('viewer').addEventListener('click', e => { if (e.target === $('viewer')) $('viewer').close(); });
// Stay at the newest message while pictures and previews arrive.
let pinned = true;
$('log').addEventListener('scroll', () => { pinned = $('log').scrollHeight - $('log').scrollTop - $('log').clientHeight < 80; });
for (const type of ['load', 'loadedmetadata']) $('log').addEventListener(type, () => { if (pinned) $('log').scrollTop = $('log').scrollHeight; }, true);
addEventListener('click', e => { const m = $('menu'); if (m.open && !e.target.closest('summary')) m.open = false; });
