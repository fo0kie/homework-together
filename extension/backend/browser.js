export function waitForTab(tabId, beforeLoad = false) {
  return new Promise((resolve, reject) => {
    const ready = tab => tab.status === "complete" ||
      (beforeLoad && Boolean(tab.url) && tab.url !== "about:blank");
    const finish = (error, tab) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (error) reject(error);
      else resolve(tab);
    };
    const onUpdated = (id, _change, tab) => {
      if (id === tabId && ready(tab)) finish(null, tab);
    };
    const onRemoved = id => {
      if (id === tabId) finish(new Error("同步用的标签页已关闭"));
    };
    const timer = setTimeout(() => finish(new Error("打开平台页面超时")), 15000);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.get(tabId).then(tab => {
      if (ready(tab)) finish(null, tab);
    }, finish);
  });
}

export async function readPage(url, reader, args = [], { beforeLoad = false, world = "ISOLATED" } = {}) {
  const origin = new URL(url).origin;
  if (!await chrome.permissions.contains({ origins: [origin + "/*"] })) {
    return { status: "not_connected" };
  }

  const { id } = await chrome.tabs.create({ url, active: false });
  try {
    const tab = await waitForTab(id, beforeLoad);
    if (!tab.url || new URL(tab.url).origin !== origin) {
      return { status: "login_required", message: "平台跳转了，请检查网页版登录状态。" };
    }
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: id },
      injectImmediately: beforeLoad,
      world,
      func: reader,
      args
    });
    return frame?.result ?? { status: "partial", message: "页面没有返回可识别的数据。" };
  } finally {
    await chrome.tabs.remove(id).catch(() => {});
  }
}
