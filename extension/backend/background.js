chrome.action.onClicked.addListener(async () => {
  if (chrome.sidePanel?.close && (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick) return;
  const url = chrome.runtime.getURL("dashboard.html");
  const [existing] = await chrome.tabs.query({ url });
  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true });
    await chrome.tabs.update(existing.id, { active: true });
  } else {
    await chrome.tabs.create({ url });
  }
});
