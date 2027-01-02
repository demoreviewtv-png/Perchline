// File sending through the provider's upload server (XEP-0363 HTTP File Upload).
const UPLOAD = 'urn:xmpp:http:upload:0';
let uploader, uploading = false;
const within = (promise, ms = 15000) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(Error('The server did not answer')), ms))]);
async function findUpload() {
  uploader = null;
  const items = await within(x.iq('get', "<query xmlns='http://jabber.org/protocol/disco#items'/>", x.domain)).catch(() => null);
  const jids = [x.domain, ...[...items?.getElementsByTagName('item') || []].map(i => i.getAttribute('jid'))];
  const found = await Promise.all(jids.map(async jid => {
    const info = await within(x.iq('get', "<query xmlns='http://jabber.org/protocol/disco#info'/>", jid)).catch(() => null);
    if (!info || ![...info.getElementsByTagName('feature')].some(f => f.getAttribute('var') === UPLOAD)) return null;
    const max = [...info.getElementsByTagName('field')].find(f => f.getAttribute('var') === 'max-file-size');
    return { jid, max: +max?.textContent.trim() || Infinity };
  }));
  uploader = found.find(Boolean);
}
function put(url, headers, file, type, progress) {
  return new Promise((done, fail) => {
    const h = new XMLHttpRequest();
    h.open('PUT', url);
    h.setRequestHeader('Content-Type', type);
    for (const [name, value] of headers) h.setRequestHeader(name, value);
    h.upload.onprogress = e => e.lengthComputable && progress(Math.floor(e.loaded / e.total * 100));
    h.onload = () => h.status >= 200 && h.status < 300 ? done() : fail(Error('Upload refused (' + h.status + ')'));
    h.onerror = () => fail(Error('Upload failed. Check your connection.'));
    h.send(file);
  });
}
async function upload(file) {
  const type = file.type || 'application/octet-stream';
  const reply = await within(x.iq('get', `<request xmlns='${UPLOAD}' filename='${esc(file.name)}' size='${file.size}' content-type='${esc(type)}'/>`, uploader.jid));
  const slot = reply.getElementsByTagName('slot')[0];
  if (!slot) throw Error(reply.getElementsByTagName('text')[0]?.textContent || 'The server would not accept this file');
  const target = slot.getElementsByTagName('put')[0], url = target.getAttribute('url'), get = slot.getElementsByTagName('get')[0].getAttribute('url');
  if (!url.startsWith('https://') || !get.startsWith('https://')) throw Error('The server gave an unsafe upload address');
  const headers = [...target.getElementsByTagName('header')]
    .map(h => [h.getAttribute('name'), h.textContent.replace(/[\r\n]/g, '')])
    .filter(h => /^(authorization|expires)$/i.test(h[0]));
  await put(url, headers, file, type, n => { $('attach').textContent = n + '%'; });
  return get;
}
async function sendFiles(files, ask) {
  const jid = current, c = chats.get(jid);
  if (!c || !files.length || !x || x.dead) return;
  if (uploading) return alert('Wait for the current upload to finish.');
  if (!uploader) return alert('No upload server was found for your account. Your provider may not support file sending.');
  if (ask && !confirm(`Send ${files.map(f => f.name).join(', ')} to ${c.name}?`)) return;
  uploading = true; $('attach').disabled = true;
  for (const file of files) {
    try {
      if (file.size > uploader.max) throw Error(`The limit is ${Math.floor(uploader.max / 1048576)} MB`);
      $('attach').textContent = '0%';
      const url = await upload(file);
      if (x.dead) throw Error('You were disconnected. Try again.');
      if (chats.get(jid) !== c) break;
      const id = crypto.randomUUID();
      x.send(`<message to='${esc(jid)}' type='${c.room ? 'groupchat' : 'chat'}' id='${id}'><body>${esc(url)}</body><x xmlns='jabber:x:oob'><url>${esc(url)}</url></x>${c.room ? '' : "<request xmlns='urn:xmpp:receipts'/>"}</message>`);
      if (!c.room) c.msgs.push({ id, body: url, me: true, time: new Date() });
      draw();
    } catch (e) { alert(`${file.name} was not sent. ${e.message}`); }
  }
  uploading = false; $('attach').disabled = false; $('attach').textContent = '📎';
}
$('attach').onclick = () => $('file').click();
$('file').onchange = () => { sendFiles([...$('file').files]); $('file').value = ''; };
$('text').onpaste = e => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); sendFiles(files, true); } };
const hasFiles = e => e.dataTransfer.types.includes('Files');
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => { if (hasFiles(e)) { e.preventDefault(); sendFiles([...e.dataTransfer.files], true); } });
