const inputs = [...document.querySelectorAll('[data-k]')];
const apply = () => inputs.forEach(i => document.documentElement.style.setProperty('--' + i.dataset.k, i.dataset.k === 'size' ? i.value + 'px' : i.value));
chrome.storage.local.get('prefs', v => { for (const i of inputs) if (v.prefs?.[i.dataset.k]) i.value = v.prefs[i.dataset.k]; apply(); draw(); });
$('prefs').oninput = () => { apply(); draw(); chrome.storage.local.set({ prefs: Object.fromEntries(inputs.map(i => [i.dataset.k, i.value])) }); };
$('reset').onclick = () => { inputs.forEach(i => { i.value = i.tagName === 'SELECT' ? i.options[0].value : i.defaultValue; }); $('prefs').oninput(); };
chrome.storage.onChanged.addListener(c => { if (!c.prefs?.newValue) return; inputs.forEach(i => { i.value = c.prefs.newValue[i.dataset.k] || i.value; }); apply(); draw(); });
