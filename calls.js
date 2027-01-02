const fallback = { urls: 'stun:stun.l.google.com:19302' };
let call, relays = [fallback];
function usable(server) {
  try { new RTCPeerConnection({ iceServers: [server] }).close(); return true; } catch { return false; }
}
async function findRelays() {
  const r = await x.iq('get', "<services xmlns='urn:xmpp:extdisco:2'/>", x.domain);
  const found = [...r.getElementsByTagName('service')].map(s => {
    let [type, host, port, transport] = ['type', 'host', 'port', 'transport'].map(a => s.getAttribute(a));
    if (!host || !/^(stun|stuns|turn|turns)$/.test(type)) return null;
    if (host.includes(':') && !host.startsWith('[')) host = `[${host}]`;
    let urls = `${type}:${host}${port ? ':' + port : ''}`;
    if (type.startsWith('turn') && /^(udp|tcp)$/.test(transport)) urls += `?transport=${transport}`;
    const server = { urls };
    if (type.startsWith('turn')) {
      server.username = s.getAttribute('username');
      server.credential = s.getAttribute('password');
      if (!server.username || !server.credential) return null;
    }
    return server;
  }).filter(s => s && usable(s));
  relays = [fallback, ...found];
}
const JM = 'urn:xmpp:jingle-message:0';
const jmi = (to, tag, sid, inner = '') => x.send(`<message to='${esc(to)}' type='chat'><${tag} xmlns='${JM}' id='${esc(sid)}'>${inner}</${tag}><store xmlns='urn:xmpp:hints'/></message>`);
const jingle = (to, action, sid, inner, extra = '') => x.iq('set', `<jingle xmlns='urn:xmpp:jingle:1' action='${action}' sid='${esc(sid)}'${extra}>${inner}</jingle>`, to)
  .then(r => { if (r.getAttribute('type') === 'error' && call?.sid === sid) { finish(); alert('The other app rejected the call setup.'); } return r; });
function show(text, ringing) {
  if ($('call').hidden) tell({ type: 'attention' });
  $('call').hidden = false; $('callText').textContent = text; $('answer').hidden = !ringing;
}
let audio, ringer, player, ringNote, ringRun = 0;
function tone(notes) {
  audio = audio || new AudioContext(); audio.resume();
  notes.forEach((f, n) => {
    const o = audio.createOscillator(), v = audio.createGain(), at = audio.currentTime + n * 0.18;
    o.frequency.value = f; v.gain.value = 0.15; o.connect(v).connect(audio.destination);
    o.start(at); o.stop(at + (notes.length > 1 ? 0.16 : 0.5));
  });
}
function every(ms, play) { play(); ringer = setInterval(play, ms); }
// Extensions can't play the OS ringtone, so "system" means repeating the system's notification sound.
function alertCall(id, peer, silent) {
  const run = ringRun;
  chrome.notifications.clear(id, () => {
    if (run === ringRun) chrome.notifications.create(id, { type: 'basic', iconUrl: 'icon.png', title: 'Incoming call', message: peer, requireInteraction: true, silent });
  });
}
// peer is set for incoming calls only; outgoing calls keep the plain beep.
function ring(on, peer) {
  const run = ++ringRun;
  clearInterval(ringer);
  player?.pause(); player = null;
  if (ringNote) chrome.notifications.clear(ringNote);
  ringNote = null;
  if (!on) return;
  if (!peer) return every(2000, () => tone([520]));
  const id = ringNote = `${x.jid}|${peer}|call`;
  chrome.storage.local.get(['customRing', 'ringFile'], ({ customRing, ringFile }) => {
    if (run !== ringRun) return;
    if (!customRing) return every(4000, () => alertCall(id, peer, false));
    alertCall(id, peer, true);
    const melody = () => every(2000, () => tone([659, 784, 988, 784, 988]));
    if (!ringFile) return melody();
    player = new Audio(ringFile.data); player.loop = true;
    player.play().catch(() => { if (run === ringRun) melody(); });
  });
}
function showRingPrefs() {
  chrome.storage.local.get(['customRing', 'ringFile'], ({ customRing, ringFile }) => {
    $('customRing').checked = !!customRing;
    $('ringName').textContent = ringFile ? ringFile.name : 'Built-in melody';
    $('ringClear').hidden = !ringFile;
  });
}
$('customRing').onchange = () => chrome.storage.local.set({ customRing: $('customRing').checked });
$('ringPick').onchange = () => {
  const file = $('ringPick').files[0];
  $('ringPick').value = '';
  if (!file) return;
  if (file.size > 1024 * 1024) return alert('Pick a sound file under 1 MB.');
  const reader = new FileReader();
  reader.onload = () => chrome.storage.local.set({ ringFile: { name: file.name, data: reader.result } }, () => {
    if (chrome.runtime.lastError) alert('Could not save that sound.');
  });
  reader.readAsDataURL(file);
};
$('ringClear').onclick = () => chrome.storage.local.remove('ringFile');
chrome.storage.onChanged.addListener(c => { if (c.customRing || c.ringFile) showRingPrefs(); });
showRingPrefs();
function finish(tell) {
  if (!call) return;
  if (tell) {
    if (call.started) jingle(call.to, 'session-terminate', call.sid, '<reason><success/></reason>');
    else jmi(call.to, call.out ? 'retract' : 'reject', call.sid);
  }
  call.pc?.close();
  call.stream?.getTracks().forEach(t => t.stop());
  clearTimeout(call.timer);
  clearInterval(call.clock);
  ring(false);
  call = null;
  $('remote').srcObject = $('local').srcObject = null;
  $('call').hidden = true;
}
async function prepare(c) {
  const md = navigator.mediaDevices;
  const stream = await md.getUserMedia({ audio: true, video: c.video }).catch(e => { if (!c.video) throw e; c.video = false; return md.getUserMedia({ audio: true }); });
  if (call !== c) { stream.getTracks().forEach(t => t.stop()); throw Error('cancelled'); }
  c.stream = stream; $('local').srcObject = stream; $('local').hidden = !c.video; $('cam').hidden = !c.video;
  $('mic').textContent = 'Mute'; $('cam').textContent = 'Camera off';
  c.pc = new RTCPeerConnection({ iceServers: relays });
  stream.getTracks().forEach(t => c.pc.addTrack(t, stream));
  const remote = new MediaStream();
  c.pc.ontrack = e => { remote.addTrack(e.track); $('remote').srcObject = new MediaStream(remote.getTracks()); $('remote').play().catch(() => {}); };
  c.pc.onconnectionstatechange = () => {
    if (c.pc.connectionState === 'connected') {
      clearTimeout(c.timer); ring(false);
      const since = c.since = c.since || Date.now();
      clearInterval(c.clock);
      c.clock = setInterval(() => { const s = Math.floor((Date.now() - since) / 1000); show(`${c.peer}  ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); }, 500);
    }
    if (c.pc.connectionState === 'failed') { finish(true); alert('The call could not connect. Your server may need a TURN relay.'); }
  };
}
async function describe(c, type) {
  await c.pc.setLocalDescription(await c.pc[type]());
  await new Promise(done => {
    if (c.pc.iceGatheringState === 'complete') return done();
    c.pc.onicegatheringstatechange = () => c.pc.iceGatheringState === 'complete' && done();
    setTimeout(done, 4000);
  });
  return c.pc.localDescription.sdp;
}
const failed = e => { if (e.message !== 'cancelled') { finish(true); alert('Call failed: ' + e.message); } };
function place(video) {
  if (call || group) return;
  const c = call = { peer: current, to: current, sid: crypto.randomUUID(), video, out: true, ice: [] };
  show('Calling ' + c.peer + '…');
  ring(true);
  const media = m => `<description xmlns='urn:xmpp:jingle:apps:rtp:1' media='${m}'/>`;
  jmi(c.to, 'propose', c.sid, media('audio') + (video ? media('video') : ''));
  c.timer = setTimeout(() => finish(true), 45000);
}
function onCall(from, node) {
  const kind = node.localName, sid = node.getAttribute('id'), peer = bareOf(from);
  if (kind === 'propose') {
    const video = [...node.children].some(d => d.getAttribute('media') === 'video');
    // Friends can always ring. People who share a room with us can ring for audio, which is how group calls arrive.
    const roomMate = peer !== x.jid && [...chats.values()].some(c => [...c.jids?.values() || []].includes(peer));
    if (!chats.get(peer)?.friend && (video || !roomMate)) return;
    if (call || group) return jmi(from, 'reject', sid);
    call = { peer, to: from, sid, video, ice: [], timer: setTimeout(() => finish(), 45000) };
    jmi(peer, 'ringing', sid);
    ring(true, peer);
    show(`Incoming ${video ? 'video' : 'voice'} call from ${peer}`, true);
    return;
  }
  const p = group?.peers.get(sid);
  if (p) return gcReply(p, from, node);
  if (!call || call.sid !== sid) return;
  if (from !== x.jid && peer === x.jid && !call.out && !call.accepted && (kind === 'accept' || kind === 'reject')) return finish();
  if (peer !== call.peer) return;
  if (kind === 'proceed' && call.out && !call.proceeded) { call.proceeded = true; ring(false); call.to = from; offer(call); }
  if (['reject', 'retract', 'finish'].includes(kind)) finish();
}
async function offer(c) {
  try {
    await prepare(c);
    const sdp = await describe(c, 'createOffer');
    if (call !== c) return;
    c.started = true;
    jingle(c.to, 'session-initiate', c.sid, toJingle(sdp), ` initiator='${esc(x.full)}'`);
  } catch (e) { failed(e); }
}
async function addIce(c) {
  if (!c.pc?.remoteDescription) return;
  for (const i of c.ice.splice(0)) await c.pc.addIceCandidate(i).catch(() => {});
}
async function onJingle(iq) {
  const from = iq.getAttribute('from'), j = iq.getElementsByTagName('jingle')[0];
  const g = group, c = g ? g.peers.get(j.getAttribute('sid')) : call, action = j.getAttribute('action');
  if (!c || j.getAttribute('sid') !== c.sid || from !== c.to) return;
  try {
    if (action === 'session-terminate') g ? gcLost(g, c, 'left', false) : finish();
    if (action === 'session-accept' && c.out) { await c.pc.setRemoteDescription({ type: 'answer', sdp: fromJingle(j) }); await addIce(c); }
    if (action === 'transport-info') {
      for (const content of j.getElementsByTagName('content'))
        for (const k of content.getElementsByTagName('candidate')) c.ice.push({ candidate: candidate(k), sdpMid: content.getAttribute('name') });
      await addIce(c);
    }
    if (action === 'session-initiate' && !c.out && c.accepted && !c.pc) {
      c.started = true;
      await prepare(c);
      await c.pc.setRemoteDescription({ type: 'offer', sdp: fromJingle(j) });
      await addIce(c);
      const sdp = await describe(c, 'createAnswer');
      if (call === c) jingle(c.to, 'session-accept', c.sid, toJingle(sdp), ` responder='${esc(x.full)}'`);
    }
  } catch (e) { g ? gcLost(g, c, 'could not connect') : failed(e); }
}
$('answer').onclick = () => {
  call.accepted = true; ring(false); $('answer').hidden = true; show('Connecting…');
  jmi(x.jid, 'accept', call.sid);
  jmi(call.to, 'proceed', call.sid);
};
$('voice').onclick = () => place(false);
$('video').onclick = () => place(true);
$('hang').onclick = () => finish(true);
$('mic').onclick = () => { const t = call?.stream?.getAudioTracks()[0]; if (t) $('mic').textContent = (t.enabled = !t.enabled) ? 'Mute' : 'Unmute'; };
$('cam').onclick = () => { const t = call?.stream?.getVideoTracks()[0]; if (t) $('cam').textContent = (t.enabled = !t.enabled) ? 'Camera off' : 'Camera on'; };
