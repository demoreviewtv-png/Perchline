// A small card for web page links: title, description and picture.
const pages = new Map();
async function readPage(url) {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 10000);
  const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal, headers: { Accept: 'text/html' } });
  if (!r.ok || !/text\/html|xhtml/.test(r.headers.get('content-type'))) throw Error('Not a page');
  // The details are near the top, so stop after 600 KB.
  const reader = r.body.getReader(), parts = [];
  for (let size = 0; size < 600000;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value); size += value.length;
  }
  reader.cancel().catch(() => {});
  const bytes = await new Blob(parts).arrayBuffer();
  const charset = /charset=["']?([\w-]+)/i.exec(r.headers.get('content-type'))?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder().decode(bytes.slice(0, 4000)))?.[1];
  let decoder;
  try { decoder = new TextDecoder(charset || 'utf-8'); } catch { decoder = new TextDecoder(); }
  // DOMParser only reads the page: its scripts never run and nothing in it loads.
  const doc = new DOMParser().parseFromString(decoder.decode(bytes), 'text/html');
  const meta = (...names) => names.map(n => doc.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.content?.trim()).find(Boolean) || '';
  let image = meta('og:image', 'twitter:image');
  try { image = image && new URL(image, r.url).href; } catch { image = ''; }
  return {
    title: (meta('og:title', 'twitter:title') || doc.title.trim()).slice(0, 160),
    text: meta('og:description', 'twitter:description', 'description').slice(0, 240),
    site: (meta('og:site_name') || new URL(r.url).hostname).slice(0, 60),
    image: image.startsWith('https://') ? image : ''
  };
}
function pageCard(url) {
  const box = el('a', '', 'att att-page');
  box.href = url; box.target = '_blank'; box.rel = 'noreferrer';
  box.append(el('small', 'Loading preview…'));
  // http addresses are read over https, so the preview is never fetched unencrypted.
  const secure = url.replace(/^http:/, 'https:');
  if (!pages.has(secure)) pages.set(secure, readPage(secure));
  pages.get(secure).then(page => {
    if (!page.title) return box.remove();
    box.replaceChildren(el('small', page.site), el('strong', page.title));
    if (page.text) box.append(el('span', page.text));
    if (page.image) {
      const img = el('img', ''); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.onerror = () => img.remove(); img.src = page.image;
      box.append(img);
    }
    if (pinned) $('log').scrollTop = $('log').scrollHeight;
  }).catch(() => { pages.delete(secure); box.remove(); });
  return box;
}
const isPage = u => { try { new URL(u); return !kindOf(u); } catch { return false; } };
function linkCards(m, c) {
  // Skip quoted lines, so a reply doesn't repeat the card.
  const text = m.body.split('\n').filter(l => !l.startsWith('>')).join('\n');
  const urls = (text.match(new RegExp(URLS, 'g')) || []).map(u => {
    u = u.replace(/[.,;:!?'\]]+$/, '');
    while (u.endsWith(')') && u.split(')').length > u.split('(').length) u = u.slice(0, -1);
    return u;
  }).filter(u => isPage(u));
  return [...new Set(urls)].slice(0, 3).map(url => {
    let mine = widgets.get(m);
    if (!mine) widgets.set(m, mine = new Map());
    const key = 'page:' + url;
    if (!mine.has(key)) {
      if (trusted(url, m, c)) mine.set(key, pageCard(url));
      else {
        const ask = button(`Show preview of ${new URL(url).hostname}`, 'att att-ask', 'Load from this site', () => {
          const card = pageCard(url); mine.set(key, card); ask.replaceWith(card);
        });
        mine.set(key, ask);
      }
    }
    return mine.get(key);
  });
}
