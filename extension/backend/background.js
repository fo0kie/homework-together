chrome.action.onClicked.addListener(async () => {
  if (chrome.sidePanel?.close && (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick) return;
  const url = chrome.runtime.getURL("dashboard.html");
  const [existing] = await chrome.tabs.query({ url });
  const target = existing || await chrome.tabs.create({ url });
  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true });
    await chrome.tabs.update(existing.id, { active: true });
  }
  if ((await chrome.storage.local.get("refreshOnOpen")).refreshOnOpen === false) return;

  // Newly opened or discarded tabs may still be loading their platform cache.
  for (let attempt = 0; attempt < 60; attempt++) {
    const ready = await chrome.runtime.sendMessage({ type: "toolbar-refresh", target: target.id })
      .catch(() => false);
    if (ready) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
});
