// Saved accounts, sign-up, and everything about your own profile.
const wanted = new URLSearchParams(location.search).get('account') || '';
const tell = data => parent !== window && parent.postMessage(data, location.origin);
const readSaved = key => new Promise(done => chrome.storage.local.get(key, v => done(v[key])));
let registering = false;

// The password is encrypted with a key that stays in this browser profile.
// That hides it from a casual look at storage, not from someone who controls your computer.
function vault() {
  return new Promise((done, fail) => {
    const open = indexedDB.open('perchline', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => fail(open.error);
    open.onsuccess = async () => {
      const db = open.result, store = mode => db.transaction('keys', mode).objectStore('keys');
      const read = () => new Promise(r => { const q = store('readonly').get('k'); q.onsuccess = () => r(q.result); });
      let key = await read();
      if (!key) {
        const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        await new Promise(r => { const q = store('readwrite').add(made, 'k'); q.onsuccess = r; q.onerror = e => { e.preventDefault(); r(); }; });
        key = await read();
      }
      done(key);
    };
  });
}
async function remember(jid, url, pass) {
  const entry = { url };
  if (pass) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    entry.box = { iv: b64(iv), data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await vault(), enc.encode(pass))) };
  }
  chrome.storage.local.set({ ['account:' + jid]: entry });
}
const recall = async box => new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await vault(), unb64(box.data)));

function signIn(create) {
  if (!$('login').reportValidity()) return;
  const jid = $('jid').value.trim().toLowerCase();
  if (!/^[^@\s/]+@[^@\s/]+$/.test(jid)) return $('note').textContent = 'Enter a full address, like you@example.org';
  clearTimeout(retry);
  if (x) { x.dead = true; x.ws?.close(); }
  registering = create;
  creds = [jid, $('pass').value, $('url').value.trim()];
  $('note').textContent = create ? 'Creating your account…' : 'Connecting…';
  start();
}
$('login').onsubmit = e => { e.preventDefault(); signIn(false); };
$('create').onclick = () => signIn(true);
$('forget').onclick = () => { chrome.storage.local.remove('account:' + wanted); tell({ type: 'remove' }); };

(async () => {
  if (!wanted) return;
  const saved = await readSaved('account:' + wanted) || {};
  $('jid').value = wanted; $('url').value = saved.url || ''; $('forget').hidden = false;
  if (!saved.box) return;
  try { $('pass').value = await recall(saved.box); $('save').checked = true; signIn(false); }
  catch { $('note').textContent = 'Type your password again. The saved one could not be read.'; }
})();

// Sign-up form sent by the server (XEP-0077).
function askRegistration(query, user, pass) {
  const form = [...query.children].find(n => n.localName === 'x' && n.namespaceURI === 'jabber:x:data');
  const fields = form
    ? [...form.children].filter(n => n.localName === 'field').map(f => ({ name: f.getAttribute('var'), type: f.getAttribute('type') || 'text-single', label: f.getAttribute('label'), value: f.getElementsByTagName('value')[0]?.textContent || '', options: [...f.getElementsByTagName('option')].map(o => [o.getAttribute('label'), o.textContent.trim()]), uri: [...f.getElementsByTagName('uri')].map(u => u.textContent.trim()).find(u => /^(cid:|https:)/.test(u)) }))
    : [...query.children].filter(n => !['instructions', 'registered', 'x', 'data', 'key'].includes(n.localName)).map(n => ({ name: n.localName, type: n.localName === 'password' ? 'text-private' : 'text-single', value: '' }));
  const key = [...query.children].find(n => n.localName === 'key')?.textContent;
  if (!fields.length) throw Error('This server only allows sign-up on its website. ' + (query.textContent.match(/https:\/\/\S+/)?.[0] || ''));
  for (const f of fields) { if (f.name === 'username') f.value = user; if (f.name === 'password') f.value = pass; }
  const finishForm = () => {
    if (!form) return (key ? `<key>${esc(key)}</key>` : '') + fields.map(f => `<${f.name}>${esc(f.value)}</${f.name}>`).join('');
    return `<x xmlns='jabber:x:data' type='submit'>${fields.filter(f => f.type !== 'fixed' && f.name).map(f => `<field var='${esc(f.name)}'><value>${esc(f.value)}</value></field>`).join('')}</x>`;
  };
  const visible = fields.filter(f => !['hidden', 'fixed'].includes(f.type) && !['username', 'password'].includes(f.name));
  if (!visible.length) return Promise.resolve(finishForm());
  return new Promise((done, fail) => {
    $('regFields').replaceChildren(...visible.map(f => {
      const label = el('label', f.label || f.name);
      if (f.uri) {
        const blob = [...query.getElementsByTagName('data')].find(d => 'cid:' + d.getAttribute('cid') === f.uri);
        const img = el('img', ''); img.src = blob ? `data:${blob.getAttribute('type')};base64,${blob.textContent.replace(/\s/g, '')}` : f.uri; label.append(img);
      }
      const input = document.createElement(f.options?.length ? 'select' : 'input');
      if (f.options?.length) input.append(...f.options.map(([name, value]) => new Option(name || value, value)));
      else input.type = f.type === 'text-private' ? 'password' : f.type === 'boolean' ? 'checkbox' : 'text';
      if (f.value) input.value = f.value;
      input.oninput = () => { f.value = input.type === 'checkbox' ? (input.checked ? '1' : '0') : input.value; };
      label.append(input);
      return label;
    }));
    $('regNote').textContent = query.getElementsByTagName('instructions')[0]?.textContent || '';
    $('reg').returnValue = '';
    $('reg').onclose = () => $('reg').returnValue === 'ok' ? done(finishForm()) : fail(Error('Sign-up cancelled'));
    $('reg').showModal();
  });
}

// Profile, pictures and status.
const VCARD = 'vcard-temp';
const avatars = new Map(), hashes = new Map();
let myHash = '', status = { show: '', text: '' };
const field = (card, path) => path.split('/').reduce((n, name) => n && [...n.children].find(c => c.localName === name), card)?.textContent.trim() || '';
async function vcard(jid) {
  const r = await x.iq('get', `<vCard xmlns='${VCARD}'/>`, jid);
  return r.getAttribute('type') === 'result' ? r.getElementsByTagName('vCard')[0] : null;
}
function photo(card) {
  const type = card && field(card, 'PHOTO/TYPE'), data = card && field(card, 'PHOTO/BINVAL').replace(/\s/g, '');
  return /^image\/(png|jpeg|gif|webp)$/.test(type) && /^[A-Za-z0-9+/=]+$/.test(data) ? `data:${type};base64,${data}` : '';
}
async function loadAvatar(jid) {
  const src = photo(await vcard(jid));
  src ? avatars.set(jid, src) : avatars.delete(jid);
  draw();
}
function seenPhoto(jid, p) {
  const update = p.getElementsByTagNameNS('vcard-temp:x:update', 'x')[0];
  const hash = update?.getElementsByTagName('photo')[0]?.textContent;
  if (hash != null && chats.get(jid)?.friend && hashes.get(jid) !== hash) { hashes.set(jid, hash); loadAvatar(jid); }
}
const sha1 = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-1', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
async function announce() {
  x.send(`<presence>${status.show ? `<show>${status.show}</show>` : ''}${status.text ? `<status>${esc(status.text)}</status>` : ''}<c xmlns='http://jabber.org/protocol/caps' hash='sha-1' node='urn:perchline' ver='${await capsVer()}'/><x xmlns='vcard-temp:x:update'><photo>${myHash}</photo></x></presence>`);
}
async function signedIn() {
  const [jid, pass, url] = creds;
  registering = false;
  await remember(jid, url, $('save').checked ? pass : '');
  tell({ type: 'ready', jid });
  status = await readSaved('status:' + jid) || status;
  const src = photo(await vcard(jid));
  if (src) { avatars.set(jid, src); myHash = await sha1(unb64(src.split(',')[1])); $('me').src = src; }
}
function checked(reply) {
  if (reply.getAttribute('type') !== 'error') return reply;
  const e = reply.getElementsByTagName('error')[0];
  throw Error(e?.getElementsByTagName('text')[0]?.textContent || e?.firstElementChild?.localName || 'The server refused');
}
const attempt = async (job, done) => {
  $('saved').textContent = 'Saving…';
  try { await job(); $('saved').textContent = done; } catch (e) { $('saved').textContent = e.message; }
};
let card;
const CARD = { pName: 'FN', pNick: 'NICKNAME', pEmail: 'EMAIL/USERID', pWeb: 'URL', pAbout: 'DESC' };
async function openProfile() {
  $('saved').textContent = ''; $('profile').showModal();
  card = await vcard(x.jid) || new DOMParser().parseFromString(`<vCard xmlns='${VCARD}'/>`, 'text/xml').documentElement;
  for (const [id, path] of Object.entries(CARD)) $(id).value = field(card, path);
  $('pShow').value = status.show; $('pStatus').value = status.text;
}
function put1(node, path, value) {
  for (const name of path.split('/')) {
    node = [...node.children].find(c => c.localName === name) || node.appendChild(node.ownerDocument.createElementNS(VCARD, name));
  }
  node.textContent = value;
}
const saveCard = async () => checked(await x.iq('set', new XMLSerializer().serializeToString(card)));
const publish = async (node, id, item) => checked(await x.iq('set', `<pubsub xmlns='http://jabber.org/protocol/pubsub'><publish node='${node}'><item${id ? ` id='${id}'` : ''}>${item}</item></publish></pubsub>`));
$('saveProfile').onclick = () => attempt(async () => {
  for (const [id, path] of Object.entries(CARD)) put1(card, path, $(id).value.trim());
  await saveCard();
  await publish('http://jabber.org/protocol/nick', 'current', `<nick xmlns='http://jabber.org/protocol/nick'>${esc($('pNick').value.trim())}</nick>`).catch(() => {});
}, 'Profile saved');
$('saveStatus').onclick = () => attempt(async () => {
  status = { show: $('pShow').value, text: $('pStatus').value.trim() };
  chrome.storage.local.set({ ['status:' + x.jid]: status });
  await announce();
}, 'Status set');
$('pPhoto').onchange = () => attempt(async () => {
  const bitmap = await createImageBitmap($('pPhoto').files[0]);
  const side = Math.min(bitmap.width, bitmap.height), canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 192, 192);
  const src = canvas.toDataURL('image/png'), data = src.split(',')[1], bytes = unb64(data);
  put1(card, 'PHOTO/TYPE', 'image/png'); put1(card, 'PHOTO/BINVAL', data);
  await saveCard();
  myHash = await sha1(bytes); avatars.set(x.jid, src); $('me').src = src;
  // Newer apps read the picture from here; not every server supports it.
  await publish('urn:xmpp:avatar:data', myHash, `<data xmlns='urn:xmpp:avatar:data'>${data}</data>`)
    .then(() => publish('urn:xmpp:avatar:metadata', myHash, `<metadata xmlns='urn:xmpp:avatar:metadata'><info id='${myHash}' type='image/png' bytes='${bytes.length}' width='192' height='192'/></metadata>`)).catch(() => {});
  await announce();
}, 'Picture changed');
$('savePass').onclick = () => attempt(async () => {
  const next = $('pPass').value;
  if (next.length < 8) throw Error('Use at least 8 characters');
  if (next !== $('pPass2').value) throw Error('The two passwords do not match');
  checked(await x.iq('set', `<query xmlns='jabber:iq:register'><username>${esc(x.user)}</username><password>${esc(next)}</password></query>`, x.domain));
  creds[1] = x.pass = next;
  await remember(x.jid, creds[2], (await readSaved('account:' + x.jid))?.box ? next : '');
  $('pPass').value = $('pPass2').value = '';
}, 'Password changed');
$('deleteAccount').onclick = () => {
  if (prompt(`This permanently deletes ${x.jid} from the server. Type the address to confirm.`) !== x.jid) return;
  attempt(async () => {
    checked(await x.iq('set', "<query xmlns='jabber:iq:register'><remove/></query>"));
    x.dead = true; x.ws?.close();
    chrome.storage.local.remove(['account:' + x.jid, 'status:' + x.jid, 'muted:' + x.jid, 'rooms:' + x.jid]);
    tell({ type: 'remove' });
  }, 'Account deleted');
};
$('openProfile').onclick = openProfile;

// Contact and room actions.
$('more').onclick = () => {
  const c = chats.get(current);
  if (c.room) {
    const who = prompt('Invite which address to this room? Leave empty to change the room topic instead.');
    if (who === null) return;
    if (who.trim()) return x.send(`<message to='${esc(current)}'><x xmlns='http://jabber.org/protocol/muc#user'><invite to='${esc(who.trim())}'/></x></message>`);
    const topic = prompt('New room topic');
    if (topic) x.send(`<message to='${esc(current)}' type='groupchat'><subject>${esc(topic)}</subject></message>`);
  } else {
    const name = prompt('Name for this contact', c.name)?.trim();
    if (!name) return;
    c.name = name;
    x.iq('set', `<query xmlns='jabber:iq:roster'><item jid='${esc(current)}' name='${esc(name)}'/></query>`); draw();
  }
};
$('block').onclick = () => {
  const jid = current;
  if (!confirm(`Block ${jid}? They will not be able to message you.`)) return;
  x.iq('set', `<block xmlns='urn:xmpp:blocking'><item jid='${esc(jid)}'/></block>`).then(r => alert(r.getAttribute('type') === 'result' ? 'Blocked. You can unblock from Profile.' : 'Your server does not support blocking.'));
};
$('unblock').onclick = () => attempt(async () => {
  const jid = $('pUnblock').value.trim().toLowerCase();
  if (!jid) throw Error('Enter the address to unblock');
  checked(await x.iq('set', `<unblock xmlns='urn:xmpp:blocking'><item jid='${esc(jid)}'/></unblock>`));
}, 'Unblocked');
addEventListener('message', e => { if (e.origin === location.origin && e.data === 'shown') { $('log').scrollTop = $('log').scrollHeight; const c = chats.get(current); if (c) { c.unread = 0; draw(); } } });
