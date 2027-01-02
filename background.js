chrome.action.onClicked.addListener(() => {
  const open = () => chrome.windows.create(
    { url: chrome.runtime.getURL('shell.html'), type: 'popup', width: 1100, height: 700 },
    w => chrome.storage.local.set({ windowId: w.id }));
  chrome.storage.local.get('windowId', ({ windowId }) => {
    if (!windowId) return open();
    chrome.windows.get(windowId, { populate: true }, w => {
      if (chrome.runtime.lastError || !w.tabs.some(t => !t.url || t.url.startsWith(chrome.runtime.getURL('')))) return open();
      chrome.windows.update(windowId, { focused: true });
    });
  });
});
chrome.windows.onRemoved.addListener(id => chrome.storage.local.get('windowId', v => { if (v.windowId === id) chrome.action.setBadgeText({ text: '' }); }));
