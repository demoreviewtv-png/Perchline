// Audio-only room calls. Whoever starts one rings each member with an ordinary one-to-one call, so any client
// that takes Jingle calls can join. The starter mixes the audio: everyone hears everyone else through them.
const MAX_RING = 12;
let group;

function gcShow() {
  const g = group;
  if (g) show([`Group call in ${g.room}`, ...[...g.status].map(([nick, s]) => `${nick}: ${s}`)].join('\n'), false);
}
function gcDrop(g, p, status, tellThem = true) {
  if (!g.peers.delete(p.sid)) return;
  if (tellThem) {
    if (p.started) jingle(p.to, 'session-terminate', p.sid, '<reason><success/></reason>');
    else jmi(p.to, 'retract', p.sid);
  }
  p.source?.disconnect();
  if (p.dest) g.mic.disconnect(p.dest);
  p.pc?.close();
  p.audio.srcObject = null;
  g.status.set(p.nick, status);
}
function gcEnd(tellOthers, why) {
  const g = group;
  if (!g) return;
  for (const p of [...g.peers.values()]) gcDrop(g, p, 'left', tellOthers);
  group = null;
  g.timers.forEach(clearTimeout);
  g.stream?.getTracks().forEach(t => t.stop());
  g.audio?.close();
  ring(false);
  $('call').hidden = true; $('remote').hidden = false;
  if (why) alert(why);
}
// End once nobody is left to ring or talk to, saying why if nobody ever connected.
function gcCheck() {
  const g = group;
  if (!g) return;
  if (g.peers.size) return gcShow();
  gcEnd(false, g.joined ? '' : ['Nobody joined the call.', ...[...g.status].map(([nick, s]) => `${nick}: ${s}`)].join('\n'));
}
function gcLost(g, p, status, tellThem) { if (group === g) { gcDrop(g, p, status, tellThem); gcCheck(); } }
function gcGone(room, nick) {
  const g = group;
  if (g?.room !== room) return;
  for (const p of [...g.peers.values()]) if (p.nick === nick) gcLost(g, p, 'left');
}

async function gcStart(room) {
  if (call || group) return;
  const c = chats.get(room), people = new Map(), hidden = [];
  for (const nick of c.on) {
    if (nick === c.nick) continue;
    const jid = c.jids?.get(nick);
    if (!jid) hidden.push(nick);
    else if (jid !== x.jid) people.set(jid, nick);
  }
  if (!people.size) return alert(hidden.length ? "This room hides members' addresses from you, so they can't be called." : 'Nobody else is in this room right now.');
  if (people.size > MAX_RING) return alert(`Group calls work with up to ${MAX_RING} other people. This room has ${people.size}.`);
  const g = group = { room, peers: new Map(), status: new Map(hidden.map(nick => [nick, "can't be called (address hidden)"])), timers: [] };
  $('remote').hidden = $('local').hidden = $('cam').hidden = true;
  $('mic').textContent = 'Mute';
  gcShow();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (group !== g) return stream.getTracks().forEach(t => t.stop());
    g.stream = stream;
    g.audio = new AudioContext(); g.audio.resume();
    g.mic = g.audio.createMediaStreamSource(stream);
  } catch (e) { if (group === g) gcEnd(true, 'Group call failed: ' + e.message); return; }
  ring(true);
  for (const [jid, nick] of people) {
    const p = { nick, jid, to: jid, sid: crypto.randomUUID(), out: true, ice: [], audio: new Audio() };
    g.peers.set(p.sid, p); g.status.set(nick, 'ringing');
    jmi(jid, 'propose', p.sid, "<description xmlns='urn:xmpp:jingle:apps:rtp:1' media='audio'/>");
  }
  gcShow();
  g.timers.push(setTimeout(() => {
    for (const p of [...g.peers.values()]) if (g.status.get(p.nick) !== 'connected') gcDrop(g, p, 'no answer');
    ring(false); gcCheck();
  }, 45000));
}
// A reply to one of our rings.
function gcReply(p, from, node) {
  const g = group, kind = node.localName;
  if (bareOf(from) !== p.jid) return;
  if (kind === 'proceed' && !p.pc) { p.to = from; gcOffer(g, p); }
  if (['reject', 'retract', 'finish'].includes(kind)) gcLost(g, p, kind === 'reject' ? 'declined' : 'left', false);
}
async function gcOffer(g, p) {
  try {
    p.pc = new RTCPeerConnection({ iceServers: relays });
    // Each person gets their own mix: our microphone plus everyone except themselves.
    p.dest = g.audio.createMediaStreamDestination();
    g.mic.connect(p.dest);
    for (const other of g.peers.values()) other.source?.connect(p.dest);
    p.dest.stream.getTracks().forEach(t => p.pc.addTrack(t, p.dest.stream));
    p.pc.ontrack = e => {
      const stream = new MediaStream([e.track]);
      // Chrome only feeds remote audio into the mixer while a media element is playing it.
      p.audio.srcObject = stream; p.audio.play().catch(() => {});
      p.source?.disconnect();
      p.source = g.audio.createMediaStreamSource(stream);
      for (const other of g.peers.values()) if (other !== p && other.dest) p.source.connect(other.dest);
    };
    p.pc.onconnectionstatechange = () => {
      if (group !== g || g.peers.get(p.sid) !== p) return;
      if (p.pc.connectionState === 'connected') { g.joined = true; ring(false); g.status.set(p.nick, 'connected'); gcShow(); }
      if (p.pc.connectionState === 'failed') gcLost(g, p, 'could not connect');
    };
    g.status.set(p.nick, 'connecting'); gcShow();
    const sdp = await describe(p, 'createOffer');
    if (g.peers.get(p.sid) !== p) return;
    p.started = true;
    const r = await jingle(p.to, 'session-initiate', p.sid, toJingle(sdp), ` initiator='${esc(x.full)}'`);
    if (r.getAttribute('type') === 'error') gcLost(g, p, 'their app rejected the call', false);
  } catch (e) { gcLost(g, p, 'could not connect'); }
}

// The call screen's buttons are shared with one-to-one calls.
const oneToOne = { hang: $('hang').onclick, mic: $('mic').onclick, voice: $('voice').onclick };
$('hang').onclick = () => group ? gcEnd(true) : oneToOne.hang();
$('mic').onclick = () => {
  if (!group) return oneToOne.mic();
  const t = group.stream?.getAudioTracks()[0];
  if (t) $('mic').textContent = (t.enabled = !t.enabled) ? 'Mute' : 'Unmute';
};
$('voice').onclick = () => chats.get(current)?.room ? gcStart(current) : oneToOne.voice();
