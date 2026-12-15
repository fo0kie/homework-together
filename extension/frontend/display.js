import { $, icon } from "./ui.js";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const blur = "blur(8px)";
const clear = "blur(0px)";

function animateReturn() {
  if (reducedMotion.matches) return;
  const easing = getComputedStyle(document.documentElement).getPropertyValue("--ease").trim();
  const timing = { duration: 600, easing };
  const animations = [
    document.documentElement.animate({ filter: [blur, clear] }, { duration: timing.duration, easing: "ease-in-out" }),
    $("board").animate([
      { translate: "32px 0", opacity: 0.7 },
      { translate: "0 0", opacity: 1 }
    ], timing)
  ];
  if (matchMedia("(min-width: 1011px)").matches) {
    animations.push($("rail").animate([
      { clipPath: "inset(0 100% 0 0)", opacity: 0 },
      { clipPath: "inset(0 0 0 0)", opacity: 1 }
    ], timing));
  }

  // Start as soon as the tab is visible, alongside the native sidebar closing.
  if (document.hidden) {
    for (const animation of animations) animation.pause();
    document.addEventListener("visibilitychange", () => {
      for (const animation of animations) animation.play();
    }, { once: true });
  }
}

// A new dashboard only starts listening once its cached tasks are available.
async function transfer(windowId, target, state) {
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const result = await chrome.runtime.sendMessage({
      type: "dashboard-transfer", windowId, target, state
    }).catch(() => undefined);
    if (result === "ready") return;
    if (result === "failed") throw new Error("无法恢复目标看板，已保留当前页面。");
    if (result === "busy") throw new Error("目标看板正在操作中，请稍后再试。");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("目标看板未就绪，已保留当前页面。");
}

export async function setupDisplay({ notify, busy, setSwitching, capture, restore }) {
  const showSync = $("showSync");
  function displayTime(show) {
    showSync.checked = show;
    $("syncInfo").hidden = !show;
  }
  displayTime((await chrome.storage.local.get("showSync")).showSync !== false);
  showSync.onchange = async () => {
    try {
      await chrome.storage.local.set({ showSync: showSync.checked });
    } catch {
      displayTime(!showSync.checked);
      notify("无法保存同步时间设置。");
    }
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.showSync) displayTime(changes.showSync.newValue !== false);
  });

  const launch = $("launchMode");
  const panel = chrome.sidePanel;
  if (!panel?.open || !panel.close) {
    launch.querySelector('[value="panel"]').disabled = true;
    return;
  }
  async function readLaunchMode() {
    launch.value = (await panel.getPanelBehavior()).openPanelOnActionClick ? "panel" : "full";
  }
  await readLaunchMode();
  window.addEventListener("focus", readLaunchMode);
  launch.onchange = async () => {
    launch.disabled = true;
    try {
      await panel.setPanelBehavior({ openPanelOnActionClick: launch.value === "panel" });
    } catch {
      launch.value = launch.value === "panel" ? "full" : "panel";
      notify("无法保存默认打开方式。");
    } finally {
      launch.disabled = false;
    }
  };

  const tab = await chrome.tabs.getCurrent();
  let windowId = tab?.windowId ?? (await chrome.windows.getCurrent()).id;
  if (tab) chrome.tabs.onAttached.addListener((id, info) => {
    if (id === tab.id) windowId = info.newWindowId;
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message.type !== "dashboard-transfer" ||
        message.windowId !== windowId || message.target !== (tab?.id ?? "panel")) return;
    if (busy() || $("dialog").open) return respond("busy");
    setSwitching(true);
    restore(message.state).then(() => {
      if (tab) animateReturn();
      respond("ready");
    }, () => respond("failed")).finally(() => setSwitching(false));
    return true;
  });

  const mode = $("mode");
  if (!tab) {
    const compact = matchMedia("(max-width: 1010px)");
    const positionMode = () => {
      mode.className = compact.matches ? "square" : "btn";
      $(compact.matches ? "mobileManage" : "refresh").before(mode);
    };
    positionMode();
    compact.addEventListener("change", positionMode);
  }
  mode.hidden = false;
  mode.ariaLabel = tab ? "切换到侧栏" : "切换到完整看板";
  if (!mode.disabled) mode.title = mode.ariaLabel;
  mode.append(icon(tab ? "panel" : "expand"));
  mode.onclick = async () => {
    if (busy()) return;
    setSwitching(true);
    const state = capture();
    let departing;
    try {
      if (tab) {
        // Opening must happen during the click, before any asynchronous work.
        await panel.open({ windowId });
        await transfer(windowId, "panel", state);
        const tabs = await chrome.tabs.query({ windowId });
        if (tabs.length === 1) await chrome.tabs.create({ windowId });
        await chrome.tabs.remove(tab.id);
      } else {
        const url = chrome.runtime.getURL("dashboard.html");
        const [existing] = await chrome.tabs.query({ windowId, url });
        const target = existing || await chrome.tabs.create({ windowId, url, active: false });
        if (!reducedMotion.matches) {
          departing = document.documentElement.animate({ filter: [clear, blur] }, {
            duration: 200, easing: "ease-in-out", fill: "forwards"
          });
        }
        await Promise.all([transfer(windowId, target.id, state), departing?.finished]);
        await chrome.tabs.update(target.id, { active: true });
        await panel.close({ windowId });
      }
    } catch (error) {
      departing?.cancel();
      notify(error.message || "切换失败，已保留当前页面。");
    } finally {
      setSwitching(false);
    }
  };
}
