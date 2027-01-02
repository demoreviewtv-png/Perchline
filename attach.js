// Inline previews for shared links: pictures, voice messages, video and files.
const AUTO_LIMIT = 15 * 1048576;
const widgets = new WeakMap();
const URLS = /(https?:\/\/[^\s<>"]+)/;
const extOf = url => fileName(url).split('.').pop().toLowerCase();
function kindOf(url) {
  const ext = extOf(url);
  // Conversations names some voice messages .oga or .aac.
  if (['oga', 'aac'].includes(ext)) return 'audio';
  if (!fileName(url)) return '';
  const type = (TYPES[ext] || '').split('/')[0];
  if (/^(html?|php|aspx?|jsp|cgi)$/.test(ext)) return '';
  return ['image', 'audio', 'video'].includes(type) || ext === 'weba' ? type : 'file';
}
// Short text for the chat list and notifications instead of a long address.
const summary = body => body.replace(new RegExp(URLS, 'g'), u =>
  ({ image: '📷 Photo', audio: '🎤 Audio', video: '🎬 Video', file: '📄 ' + fileName(u) })[kindOf(u)] || u);
// Loading a link shows your IP address to its server, so strangers' links wait for a click.
function trusted(url, m, c) {
  const host = new URL(url).hostname;
  return document.querySelector('[data-k=load]').value === 'all' || m.me || (!c.room && c.friend) || host === x.domain || host.endsWith('.' + x.domain);
}
async function grab(url, limit = LIMIT) {
  const stop = new AbortController();
  const r = await fetch(url, { credentials: 'omit', signal: stop.signal });
  if (!r.ok) throw Error(r.status === 404 ? 'No longer on the server' : `Server refused (${r.status})`);
  if (+r.headers.get('content-length') > limit) { stop.abort(); throw Error('Large file'); }
  return new Blob([await r.arrayBuffer()], { type: TYPES[extOf(url)] || 'application/octet-stream' });
}
async function save(url, button) {
  button.disabled = true;
  try {
    const a = el('a', ''); a.href = URL.createObjectURL(await grab(url, Infinity)); a.download = fileName(url); a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch { window.open(url, '_blank', 'noreferrer'); }
  button.disabled = false;
}
const button = (text, cls, label, run) => { const b = el('button', text, cls); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.onclick = run; return b; };
const clockText = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function imageCard(url) {
  const box = button('', 'att att-img', 'Open ' + fileName(url), () => preview(url));
  const img = el('img', ''); img.alt = fileName(url); img.src = url;
  img.onerror = () => box.replaceWith(fileCard(url, true));
  box.append(img);
  return box;
}
function videoCard(url) {
  const v = el('video', '', 'att'); v.controls = true; v.preload = 'metadata'; v.src = url;
  v.onerror = () => v.replaceWith(fileCard(url, true));
  return v;
}
function audioCard(url) {
  const box = el('div', '', 'att att-audio'), audio = new Audio(), time = el('time', '–:––'), wave = el('div', '', 'wave'), seek = el('input', '');
  const bars = Array.from({ length: 40 }, () => el('b', ''));
  let length = 0, rate = 1, loading;
  seek.type = 'range'; seek.max = 1000; seek.value = 0; seek.setAttribute('aria-label', 'Position');
  wave.append(...bars, seek);
  const paint = () => {
    const part = length ? Math.min(1, audio.currentTime / length) : 0;
    bars.forEach((b, i) => b.classList.toggle('done', i / bars.length < part));
    seek.value = part * 1000;
    time.textContent = length ? clockText(audio.paused && !audio.currentTime ? length : audio.currentTime) : '–:––';
  };
  const load = () => loading ||= (async () => {
    const blob = await grab(url);
    audio.src = URL.createObjectURL(blob);
    const ctx = new OfflineAudioContext(1, 1, 44100);
    try {
      const sound = await ctx.decodeAudioData(await blob.arrayBuffer()), data = sound.getChannelData(0), step = Math.floor(data.length / bars.length) || 1;
      const peaks = bars.map((_, i) => { let p = 0; for (let j = i * step; j < (i + 1) * step && j < data.length; j += 16) p = Math.max(p, Math.abs(data[j])); return p; });
      const top = Math.max(...peaks) || 1;
      bars.forEach((b, i) => b.style.height = 12 + 88 * peaks[i] / top + '%');
      length = sound.duration;
    } catch {
      await new Promise(done => { audio.onloadedmetadata = audio.onerror = done; });
      length = Number.isFinite(audio.duration) ? audio.duration : 0;
    }
    paint();
  })().catch(e => { loading = null; time.textContent = e.message === 'Failed to fetch' ? 'Could not load' : e.message; throw e; });
  const play = button('▶', 'play', 'Play', async () => {
    if (!audio.paused) return audio.pause();
    try { await load(); document.querySelectorAll('.att-audio').forEach(n => n !== box && n.stop()); await audio.play(); } catch {}
  });
  const speed = button('1×', 'speed', 'Playback speed', () => { rate = rate === 2 ? 1 : rate + .5; audio.playbackRate = audio.defaultPlaybackRate = rate; speed.textContent = rate + '×'; });
  box.stop = () => audio.pause();
  audio.onplay = () => { play.textContent = '❚❚'; play.title = 'Pause'; };
  audio.onpause = () => { play.textContent = '▶'; play.title = 'Play'; paint(); };
  audio.ontimeupdate = paint;
  audio.onended = () => { audio.currentTime = 0; paint(); };
  seek.oninput = async () => { const to = seek.value / 1000; try { await load(); audio.currentTime = to * length; paint(); } catch {} };
  const foot = el('div', '', 'foot'); foot.append(time, speed, button('⤓', 'speed', 'Download', e => save(url, e.target)));
  const body = el('div', '', 'body'); body.append(wave, foot);
  box.append(play, body);
  load().catch(() => {});
  return box;
}
function fileCard(url, auto) {
  const name = fileName(url), ext = extOf(url), box = el('div', '', 'att att-file'), info = el('small', ext.toUpperCase() + ' file');
  const open = button('', 'open', 'Preview ' + name, () => preview(url)), words = el('span', name);
  words.append(info);
  open.append(el('em', ext.slice(0, 4)), words);
  box.append(open, button('⤓', 'speed', 'Download', e => save(url, e.target)));
  if (auto) fetch(url, { method: 'HEAD', credentials: 'omit' }).then(r => {
    const n = +r.headers.get('content-length');
    if (r.ok && n) info.textContent += ', ' + (n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  }).catch(() => {});
  if (auto && TEXT.includes(ext)) grab(url, 200000).then(async b => box.append(el('pre', (await b.text()).split('\n').slice(0, 5).join('\n')))).catch(() => {});
  return box;
}
function attachment(url, m, c) {
  let mine = widgets.get(m);
  if (!mine) widgets.set(m, mine = new Map());
  if (mine.has(url)) return mine.get(url);
  const kind = kindOf(url), make = { image: imageCard, audio: audioCard, video: videoCard, file: fileCard }[kind];
  let node;
  if (trusted(url, m, c)) node = make(url, true);
  else if (kind === 'file') node = fileCard(url, false);
  else {
    node = button(`Load ${kind === 'image' ? 'picture' : kind} from ${new URL(url).hostname}`, 'att att-ask', 'Load from this server', () => {
      const real = make(url, true); mine.set(url, real); node.replaceWith(real);
    });
  }
  mine.set(url, node);
  return node;
}
