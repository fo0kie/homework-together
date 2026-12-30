import {
  createPlatforms, loadManualTaskStatuses, loadPlatformDetails, loadRainSettings, onPlatformDisconnected,
  rainRegions, refreshDue, storeManualTaskStatus, storeRainSettings
} from "../backend/platforms.js";
import { loadRules } from "../backend/task-rules.js";
import { compareTaskRowsByColumns } from "../backend/task.js";
import { formatDate, platformCard, platformCardView } from "./platform-card.js";
import { platformColor, platformIcon } from "./platform-icon.js";
import { editPlatform } from "./connect.js";
import { taskRows, taskDetails, todayLabel, paintRows } from "./task-list.js";
import { setupDisplay } from "./display.js";
import { $, make, icon, link, showDialog } from "./ui.js";

const motion = matchMedia("(prefers-reduced-motion: reduce)");
const narrow = matchMedia("(max-width: 1010px)");
const states = new Map();
const saving = new Set();
const columns = { title: "任务名称", source: "来源平台", deadline: "截止时间", status: "任务状态" };
const defaultSort = new Map([["deadline", "ascending"]]);
const taskList = $("task-list");
const dialog = $("dialog");
let platforms = [];
let manual;
let rules;
let region = "changjiang";
let schoolIds = {};
let view = "all";
let selectedPlatform = "";
let selectedCourse = "";
let metric = "all";
let taskSort;
let switching = false;
let rows = new Map();
let undoTask;
let toastTimer;

document.querySelectorAll("[data-icon]").forEach(node => node.replaceWith(icon(node.dataset.icon)));

// Chrome keeps the loaded manifest until the unpacked extension is reloaded.
const loadedVersion = chrome.runtime.getManifest().version;
let currentVersion = loadedVersion;
function displayVersion() {
  for (const label of document.querySelectorAll("[data-version]")) {
    label.textContent = "v" + currentVersion;
    label.title = currentVersion === loadedVersion ? "" :
      `浏览器当前加载的是 v${loadedVersion}，重新加载扩展后新版本才会生效。`;
  }
}

async function updateVersion() {
  try {
    const response = await fetch("manifest.json", { cache: "no-store" });
    if (response.ok) currentVersion = (await response.json()).version || loadedVersion;
  } catch {
    // The manifest may be temporarily incomplete while it is being saved.
  }
  displayVersion();
}
updateVersion();
window.addEventListener("focus", updateVersion);

function hideToast() {
  clearTimeout(toastTimer);
  $("toast").hidden = true;
  undoTask = null;
}

function notify(message) {
  hideToast();
  $("message").textContent = message;
  $("undo").hidden = true;
  $("toast").hidden = false;
  toastTimer = setTimeout(hideToast, 5000);
}

function findTask(id) {
  return taskList.querySelector(`[data-task-id="${CSS.escape(id)}"]`);
}

async function markTask(task, status, undo = false) {
  const current = rows.get(task.id)?.task;
  if (current?.status !== "unknown" || saving.has(task.id)) return;
  const previous = manual.get(task.id) ?? null;
  const tr = findTask(task.id);
  const next = tr?.nextElementSibling || tr?.previousElementSibling;
  saving.add(task.id);
  try {
    if (!await storeManualTaskStatus(task, status)) return;
    if (status === null) manual.delete(task.id);
    else manual.set(task.id, status);
  } catch {
    notify("无法保存任务状态，请重试。");
    return;
  } finally {
    saving.delete(task.id);
  }
  dialog.close();
  renderTasks();
  const focus = () => (findTask(task.id)?.querySelector(".name") ||
    (next?.isConnected && next.querySelector(".name")) || $("search")).focus({ preventScroll: true });
  if (undo) {
    notify("已撤销");
    focus();
    return;
  }
  hideToast();
  undoTask = { task, previous };
  $("message").textContent = status === "done" ? `已将「${task.title}」设为完成` :
    status === "todo" ? "已标记为待完成" : "已恢复为待确认";
  $("undo").hidden = $("toast").hidden = false;
  $("undo").focus({ preventScroll: true });
  toastTimer = setTimeout(() => {
    if (document.activeElement === $("undo")) focus();
    hideToast();
  }, 5000);
}

function showDetails(row) {
  taskDetails(row, markTask);
  dialog.dataset.task = row.task.id;
}

$("undo").onclick = () => {
  if (undoTask) markTask(undoTask.task, undoTask.previous, true);
};
taskList.onclick = event => {
  if (event.target.closest("a")) return;
  const row = rows.get(event.target.closest("tr")?.dataset.taskId);
  if (!row) return;
  const action = event.target.closest("[data-quick]")?.dataset.quick;
  if (action) markTask(row.task, action === "restore" ? null : action);
  else showDetails(row);
};

function renderFinished(done) {
  const finished = $("finished");
  finished.hidden = view !== "all" || !done.length;
  if (finished.hidden) finished.open = false;
  $("manual-completed-label").textContent = `已手动完成 (${done.length})`;
  const list = $("manual-completed-list");
  const active = list.contains(document.activeElement) ? document.activeElement.dataset : null;
  list.replaceChildren(...done.map(row => {
    const item = make("div", null, "finished-row");
    const details = make("button");
    details.dataset.detail = row.task.id;
    details.append(make("span", row.title), make("span", row.task.course + " · " + row.source, "sub"));
    details.onclick = () => showDetails(row);
    const restore = make("button", "恢复为待办", "link");
    restore.dataset.restore = row.task.id;
    restore.setAttribute("aria-label", `恢复「${row.title}」为待办`);
    restore.onclick = () => markTask(row.task, null);
    item.append(details, restore);
    return item;
  }));
  if (active) {
    const key = active.detail ? "detail" : "restore";
    list.querySelector(`[data-${key}="${CSS.escape(active[key])}"]`)?.focus({ preventScroll: true });
  }
}

function positionInk() {
  const active = $("tabs").querySelector("[aria-pressed=true]");
  if (!active || $("tabs").hidden) return;
  $("ink").style.width = active.offsetWidth + "px";
  $("ink").style.transform = "translateX(" + active.offsetLeft + "px)";
}

function positionThumb() {
  const selected = $("platforms").querySelector("[aria-pressed=true]");
  $("thumb").hidden = !selected;
  if (!selected) return;
  $("thumb").style.height = selected.offsetHeight + "px";
  $("thumb").style.transform = "translateY(" + selected.offsetTop + "px)";
}

function renderNavigation(pending, done, now) {
  const today = pending.filter(row => row.today).length;
  const counts = { all: pending.length, done: done.length, today };
  for (const button of $("rail").querySelectorAll("[data-view], [data-platform]")) {
    const { platform, view: key } = button.dataset;
    const active = selectedPlatform ? platform === selectedPlatform : key === view;
    button.setAttribute("aria-pressed", !$("board").inert && active);
    if (active) $("title").textContent = button.querySelector(".nav-name").textContent;
    button.querySelector(".n").textContent = platform ?
      pending.filter(row => row.task.platform === platform).length : counts[key];
  }
  positionThumb();
  $("date").textContent = todayLabel(now);
  if (view === "today") $("today").textContent = "查看全部待办";
  else $("today").replaceChildren("今天有 ", make("b", today), " 项任务截止");
  $("tabs").hidden = view === "done";
}

const courseTrigger = $("course");
const courseMenu = $("courseMenu");
const courseClear = $("clearCourse");

function setCourseMenuOpen(open, focusOption) {
  courseMenu.hidden = !open;
  courseTrigger.setAttribute("aria-expanded", String(open));
  if (open) (focusOption || courseMenu.querySelector('[aria-selected="true"]'))?.focus();
}

function focusCourseFilter() {
  (courseTrigger.disabled ? $("search") : courseTrigger)?.focus();
}

function renderCourseFilter(tasks) {
  const courses = new Map();
  for (const task of tasks) {
    const course = courses.get(task.course) ?? { count: 0, platforms: new Set() };
    course.count++;
    course.platforms.add(task.platform);
    courses.set(task.course, course);
  }
  if (!courses.has(selectedCourse)) selectedCourse = "";
  const label = selectedCourse || "全部课程";
  $("courseText").textContent = label;
  courseTrigger.setAttribute("aria-label", `按课程筛选：${label}`);
  courseTrigger.disabled = courses.size === 0;
  courseClear.hidden = !selectedCourse;

  const focusedOption = courseMenu.contains(document.activeElement) ? document.activeElement.dataset.course : undefined;
  const all = { count: tasks.length, platforms: [] };
  const options = [["", all], ...[...courses].sort(([a], [b]) => a.localeCompare(b, "zh-CN"))];
  courseMenu.replaceChildren(...options.map(([name, { count, platforms }]) => {
    const option = make("button", null, "course-option");
    option.type = "button";
    option.tabIndex = -1;
    option.dataset.course = name;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(name === selectedCourse));
    const dots = make("span", null, "course-dots");
    dots.setAttribute("aria-hidden", "true");
    for (const id of platforms) {
      const dot = make("i", null, "course-dot");
      dot.style.background = platformColor(id);
      dots.append(dot);
    }
    const check = icon("check");
    check.classList.add("course-check");
    const countBadge = make("small", count, "course-count");
    countBadge.setAttribute("aria-label", `${count} 项`);
    option.append(dots, make("span", name || "全部课程", "course-option-name"), countBadge, check);
    return option;
  }));
  if (courseTrigger.disabled && !courseMenu.hidden) {
    setCourseMenuOpen(false);
    if (focusedOption !== undefined) focusCourseFilter();
  } else if (!courseMenu.hidden && focusedOption !== undefined) {
    const option = [...courseMenu.children].find(item => item.dataset.course === focusedOption);
    setCourseMenuOpen(true, option);
  }
}

courseTrigger.addEventListener("click", () => setCourseMenuOpen(courseMenu.hidden));
courseTrigger.addEventListener("keydown", event => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  setCourseMenuOpen(true);
});
courseMenu.addEventListener("keydown", event => {
  const options = [...courseMenu.children];
  const index = options.indexOf(document.activeElement);
  const next = {
    ArrowDown: (index + 1) % options.length,
    ArrowUp: (index + options.length - 1) % options.length,
    Home: 0,
    End: options.length - 1
  }[event.key];
  if (next !== undefined) {
    event.preventDefault();
    options[next].focus();
  }
  if (event.key === "Tab") {
    setCourseMenuOpen(false);
    focusCourseFilter();
  }
});
function selectCourse(name) {
  selectedCourse = name;
  setCourseMenuOpen(false);
  renderTasks();
  focusCourseFilter();
}
courseMenu.addEventListener("click", event => {
  const option = event.target.closest(".course-option");
  if (option) selectCourse(option.dataset.course);
});
courseClear.addEventListener("click", () => selectCourse(""));
document.addEventListener("click", event => {
  if (!courseMenu.hidden && !$("courseBox").contains(event.target)) setCourseMenuOpen(false);
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || courseMenu.hidden) return;
  event.preventDefault();
  setCourseMenuOpen(false);
  focusCourseFilter();
});

function changeSort(column) {
  taskSort ??= new Map(defaultSort.has(column) ? defaultSort : []);
  const direction = taskSort.get(column);
  if (direction === "descending") taskSort.delete(column);
  else taskSort.set(column, direction === "ascending" ? "descending" : "ascending");
  renderTasks();
}

function renderSortButtons() {
  const order = taskSort ?? defaultSort;
  for (const button of document.querySelectorAll("[data-sort]")) {
    const key = button.dataset.sort;
    const direction = order.get(key);
    const priority = [...order.keys()].indexOf(key) + 1;
    button.replaceChildren(columns[key], icon(!direction ? "sort" : direction === "ascending" ? "asc" : "desc"));
    if (priority && order.size > 1) button.append(make("small", priority));
    button.classList.toggle("active", !!direction);
    if (button.closest("th")) button.parentElement.setAttribute("aria-sort", priority === 1 ? direction : "none");
    else button.setAttribute("aria-pressed", !!direction);
    const action = direction === "ascending" ? "切换为降序" : direction === "descending" ? "取消排序" : "加入升序排序";
    const status = direction ? "，第 " + priority + " 排序项，" + (direction === "ascending" ? "升序" : "降序") : "";
    button.title = action + " · 可依次点击多列";
    button.setAttribute("aria-label", columns[key] + status + "。" + action);
    button.onclick = () => changeSort(key);
  }
  $("sortText").textContent = columns[order.keys().next().value] || "排序";
}

$("mobileSort").onclick = () => {
  const buttons = Object.keys(columns).map(key => {
    const button = make("button", null, "nav");
    button.dataset.sort = key;
    return button;
  });
  const actions = make("div", null, "actions");
  const reset = make("button", "默认排序", "btn");
  reset.onclick = () => { taskSort = undefined; renderTasks(); };
  const ok = make("button", "完成", "btn primary");
  ok.onclick = () => dialog.close();
  actions.append(reset, ok);
  showDialog("多列排序", make("p", "依次选择排序项。再次点击切换降序，第三次点击取消该项。", "note"), ...buttons, actions);
  renderSortButtons();
};

function renderTasks(animate = true) {
  const now = Date.now();
  const previousDetail = rows.get(dialog.dataset.task);
  const all = platforms.flatMap(p => taskRows(p, states.get(p.id).snapshot, manual, now, rules));
  rows = new Map(all.map(row => [row.task.id, row]));
  const pending = all.filter(row => row.metric !== "done");
  const done = all.filter(row => row.metric === "done");
  const matchesPlatform = row => !selectedPlatform || selectedPlatform === row.task.platform;
  const inView = view === "done" ? done : view === "today" ? pending.filter(row => row.today) : pending.filter(matchesPlatform);
  renderNavigation(pending, done, now);
  renderFinished(done.filter(matchesPlatform));
  renderCourseFilter(inView.map(row => row.task));
  renderSortButtons();
  const search = $("search").value.trim();
  const query = search.toLowerCase();
  const scoped = inView.filter(row => (!selectedCourse || selectedCourse === row.task.course) &&
    [row.title, row.task.course, row.source, row.kind].join(" ").toLowerCase().includes(query));
  for (const button of $("tabs").querySelectorAll("button")) {
    const key = button.dataset.filter;
    button.setAttribute("aria-pressed", key === metric);
    button.querySelector("span").textContent = scoped.filter(row => key === "all" || key === row.metric).length;
  }
  positionInk();
  const label = $("tabs").querySelector("[aria-pressed=true]").firstChild.textContent.trim();
  const criteria = [metric === "all" ? "" : "仅显示" + label + "任务",
    selectedCourse, search ? "搜索「" + search + "」" : ""].filter(Boolean);
  $("banner").hidden = !criteria.length;
  $("filterText").textContent = criteria.join(" · ");
  const visible = scoped.filter(row => metric === "all" || metric === row.metric);
  const order = taskSort ?? defaultSort;
  if (order.size) visible.sort((a, b) => compareTaskRowsByColumns(a, b, order));
  paintRows(visible, animate && !motion.matches && !$("board").inert);

  const total = visible.length === scoped.length ? `共 ${visible.length} 项任务` : `显示 ${visible.length} / ${scoped.length} 项`;
  $("total").textContent = total + (view === "done" ? "" : ` · 待办 ${scoped.filter(row => row.metric !== "unknown").length} 项`);
  if (!visible.length) {
    const offline = selectedPlatform && !states.get(selectedPlatform).connected;
    const noSites = !platforms.some(p => states.get(p.id).connected);
    const manage = offline || noSites || !all.length;
    $("emptyText").textContent = offline ? "未连接，可在平台管理中进行连接" : noSites ? "连接任一平台即可开始。" :
      view === "done" && !done.length ? "还没有手动完成的任务" :
      !all.length ? "暂无任务，请查看平台同步状态。" : "没有符合当前条件的任务";
    $("showAll").textContent = manage ? "平台管理" : "查看全部任务";
    $("showAll").onclick = () => manage ? switchPanel(true) : navigate("all");
  }
  if (undoTask && rows.get(undoTask.task.id)?.task.status !== "unknown") hideToast();
  if (dialog.open && previousDetail) {
    const current = rows.get(dialog.dataset.task);
    if (!current) dialog.close();
    else if (current.task !== previousDetail.task || current.date !== previousDetail.date ||
      current.status !== previousDetail.status) showDetails(current);
  }
}

function cardFor(id) {
  return $("cards").querySelector(`[data-platform="${CSS.escape(id)}"]`);
}

function cardState(id) {
  return { ...states.get(id), region, schoolId: schoolIds[region] };
}

function showSyncError(platform, view) {
  const reason = make("div", null, "sync-error");
  for (const message of [view.warning, view.courseTasksWarning]) {
    if (message) reason.append(make("p", message));
  }
  if (view.warning && states.get(platform.id).snapshot.lastSuccessAt) reason.append(make("p", view.detail, "note"));

  const actions = make("div", null, "actions");
  if (view.status === "login_required") {
    const login = make("button", "重新登录", "btn");
    login.onclick = () => {
      dialog.close();
      platformAction(platform, "connect");
    };
    actions.append(login);
  }
  const needsAccess = states.get(platform.id).needsCourseTaskAccess;
  const retry = make("button", needsAccess ? "补全授权" : "重新同步", "btn primary");
  retry.id = "retry-sync";
  retry.prepend(icon("sync"));
  retry.onclick = () => {
    dialog.close();
    if (needsAccess) confirmAction(platform, "access");
    else refreshPlatforms([platform]);
  };
  actions.append(retry);
  showDialog(platform.name + " · " + (view.warning ? view.statusLabel : "课程任务同步失败"), reason, actions);
}

function renderPlatform(platform, refreshed = false) {
  const state = states.get(platform.id);
  const view = platformCardView(state);
  const failed = state.connected && Boolean(view.warning || view.courseTasksWarning);
  const row = $("platforms").querySelector(`[data-platform="${CSS.escape(platform.id)}"]`).parentElement;
  const refresh = row.querySelector(".nav-refresh");
  row.classList.toggle("sync-failed", failed);
  refresh.title = failed ? `查看${platform.name}的同步问题` : "刷新" + platform.name;
  refresh.setAttribute("aria-label", refresh.title);
  refresh.setAttribute("aria-haspopup", failed ? "dialog" : "false");
  refresh.onclick = failed ? () => showSyncError(platform, view) : () => refreshPlatforms([platform]);
  refresh.hidden = !state.connected || (state.busy && !state.refreshing);
  refresh.setAttribute("aria-disabled", Boolean(state.busy));
  clearTimeout(row.successTimer);
  row.classList.remove("show-count");
  const restarting = state.refreshing && row.classList.contains("refreshed");
  row.classList.toggle("refreshed", refreshed);
  // Commit the empty fill before restarting during the previous success flash.
  if (restarting) void getComputedStyle(row.querySelector(".nav-progress"), "::before").width;
  row.setAttribute("aria-busy", Boolean(state.refreshing));
  if (refreshed) {
    row.successTimer = setTimeout(() => {
      row.classList.toggle("show-count", row.matches(":hover"));
      row.classList.remove("refreshed");
    }, 1350);
  }

  const card = platformCard(platform, cardState(platform.id));
  card.setAttribute("aria-busy", Boolean(state.refreshing));
  const old = cardFor(platform.id);
  if (old?.getAttribute("aria-busy") === "true" && (refreshed || failed) && !$("cards").hidden) {
    card.classList.add(refreshed ? "refreshed" : "sync-failed");
  }
  if (!old) {
    $("cards").append(card);
    return;
  }
  const focused = old.querySelector(":focus")?.dataset.act;
  if (old.querySelector(".rain details")?.open) card.querySelector("details").open = true;
  old.replaceWith(card);
  if (focused) {
    const target = card.querySelector(`[data-act="${focused}"]`);
    (target?.disabled ? $("backToTasks") : target)?.focus({ preventScroll: true });
  }
}

async function loadPlatforms(id) {
  const list = await createPlatforms(region, schoolIds[region] || "");
  const targets = list.filter(p => !id || !states.has(p.id) || p.id === id);
  await Promise.all(targets.map(async p => states.set(p.id, await p.loadState())));
  platforms = list;
  for (const platform of targets) {
    const row = make("div", null, "platform-row");
    const button = make("button", null, "nav");
    button.dataset.platform = platform.id;
    button.append(platformIcon(platform), make("span", platform.name, "nav-name"), make("span", null, "n"));
    const refresh = make("button", null, "nav-refresh");
    const error = icon("x");
    error.classList.add("refresh-error");
    refresh.append(icon("sync"), error, icon("check"));
    row.onpointerleave = () => row.classList.remove("show-count");
    row.append(make("span", null, "nav-progress"), button, refresh);
    const old = $("platforms").querySelector(`[data-platform="${CSS.escape(platform.id)}"]`);
    if (old) old.parentElement.replaceWith(row);
    else $("platforms").append(row);
    renderPlatform(platform);
  }
  renderSync();
  renderTasks(false);
}

function canRefresh(platform) {
  const state = states.get(platform.id);
  return state.connected && !state.busy;
}

function renderSync() {
  const all = platforms.map(p => states.get(p.id));
  const busy = all.some(s => s.refreshing);
  $("mode").disabled = busy || switching;
  $("mode").title = busy ? "同步完成后可切换" : $("mode").ariaLabel || "";
  const trouble = all.filter(state => {
    const view = platformCardView(state);
    return view.warning || view.courseTasksWarning;
  }).length;
  const last = Math.max(...all.map(s => s.snapshot?.lastSuccessAt || 0));
  const available = platforms.some(canRefresh);
  const lastTime = last && formatDate(last);
  $("syncInfo").textContent = busy ? "正在同步" : trouble ? trouble + " 个平台需处理" :
    last ? "上次同步 " + (todayLabel(last) === todayLabel(Date.now()) ? lastTime.split(" ").at(-1) : lastTime) :
    available ? "等待同步" : "连接学习平台";
  $("syncInfo").classList.toggle("ok", !!last && !trouble && !busy);
  for (const button of [$("manage"), $("mobileManage"), $("syncInfo")]) button.classList.toggle("warning", !!trouble);
  for (const button of [$("refresh"), $("syncAll")]) {
    button.classList.toggle("busy", busy);
    button.disabled = !available;
    button.querySelector("span").textContent = busy && !available ? "刷新中…" : "刷新全部";
  }
  $("managerNote").textContent = `${all.filter(s => s.connected).length} / ${all.length} 个平台已连接` +
    (trouble ? ` · ${trouble} 个平台需处理` : "");
}

function clearPlatformSession(id) {
  const taskIds = new Set((states.get(id)?.snapshot?.tasks ?? []).map(task => task.id));
  for (const taskId of manual.keys()) {
    if (taskId.startsWith(id + ":") || taskIds.has(taskId)) manual.delete(taskId);
  }
  states.set(id, { connected: false });
}

async function refreshPlatforms(candidates, minutes = 0) {
  if (switching) return;
  const targets = candidates.filter(p => canRefresh(p) && refreshDue(states.get(p.id).snapshot, minutes));
  if (!targets.length) return;
  await Promise.all(targets.map(async platform => {
    const state = states.get(platform.id);
    state.busy = state.refreshing = true;
    renderPlatform(platform);
    renderSync();
    try {
      const snapshot = await platform.refresh(minutes);
      if (snapshot) state.snapshot = snapshot;
      else clearPlatformSession(platform.id);
    } catch {
      state.snapshot = { ...state.snapshot, status: "error", message: "无法保存同步结果，请再试一次。" };
    } finally {
      state.busy = state.refreshing = false;
      const success = states.get(platform.id) === state && state.snapshot?.status === "ok" && !state.needsCourseTaskAccess && !state.snapshot.courseTasksMessage;
      renderPlatform(platform, success);
      renderSync();
      renderTasks();
    }
  }));
  if (!undoTask && !dialog.open && $("manager").inert) {
    notify($("manage").classList.contains("warning") ? "部分平台需要处理，请查看平台管理。" : "同步完成");
  }
}

async function platformAction(platform, action) {
  const state = states.get(platform.id);
  if (state.busy) return;
  state.busy = true;
  state.disconnecting = action === "disconnect";
  renderPlatform(platform);
  renderSync();
  try {
    if (action === "disconnect") {
      await platform.disconnect();
      clearPlatformSession(platform.id);
      notify(`已断开${platform.name}，并清除它在扩展中的任务数据。`);
    } else if (action === "access") {
      if (!await platform.requestCourseTaskAccess()) return;
      Object.assign(state, await platform.loadState());
    } else {
      if (!state.connected) {
        if (!await platform.requestAccess()) return;
        Object.assign(state, await platform.loadState());
      }
      await platform.openSite();
    }
  } catch {
    notify(action === "disconnect" ? "无法断开连接，请稍后重试。" : "操作失败，请检查扩展的站点权限。");
    return;
  } finally {
    state.busy = state.disconnecting = false;
    renderPlatform(platform);
    renderSync();
    renderTasks();
    if (!$("manager").inert && document.activeElement === $("backToTasks")) {
      cardFor(platform.id).querySelector('[data-act="connect"]').focus({ preventScroll: true });
    }
  }
  if (action === "access") await refreshPlatforms([platform]);
}

function confirmAction(platform, action) {
  const instructions = platform.courseTaskOrigins
    ? "一次授权即可同步课程任务、作业和考试。请在官网登录后回到这里刷新状态。"
    : "允许扩展访问以下站点后，请在官网完成登录，再回到这里刷新状态。";
  const [title, text, label] = {
    connect: ["连接" + platform.name, instructions, "授权并登录"],
    access: ["补全学习通授权", "允许读取课程任务，与作业和考试一起同步。", "允许并刷新"],
    disconnect: ["断开" + platform.name + "的连接？", "将清除该平台在扩展中的任务和手动标记。保留平台配置，不会退出官网账号，可重新连接。", "断开连接"]
  }[action];
  const actions = make("div", null, "actions");
  const cancel = make("button", "取消", "btn");
  cancel.id = "cancel";
  cancel.onclick = () => dialog.close();
  const confirm = make("button", label, "btn primary");
  confirm.id = "confirm";
  confirm.onclick = () => {
    dialog.close();
    platformAction(platform, action);
  };
  actions.append(cancel, confirm);
  const body = make("div");
  body.append(make("p", text, "note"));
  if (action !== "disconnect") {
    const origins = action === "access" ? platform.courseTaskOrigins : platform.origins;
    body.append(make("p", origins.join("，"), "permission"));
  }
  showDialog(title, body, actions);
}

$("platformGuide").onclick = () => {
  const note = make("p", "新增平台需要编写 JavaScript 适配器。复制模板，按开发者文档完成注册，再重新加载扩展。", "note");
  const actions = make("div", null, "guide-actions");
  const template = link("适配器模板", "backend/adapters/adapter-template.js");
  const guide = make("button", "开发者文档", "btn primary");
  guide.id = "developerGuide";
  guide.onclick = () => {
    const hint = make("p", "下载后，在浏览器的下载列表中点击 developer.md，即可用系统默认应用打开。也可以直接在浏览器中查看 Markdown 原文。", "note");
    const options = make("div", null, "guide-actions");
    const download = make("a", "下载文档", "btn primary");
    download.href = "developer.md";
    download.download = "developer.md";
    options.append(download, link("浏览器查看", "developer.md"));
    showDialog("打开开发者文档", hint, options);
  };
  template.append(icon("external"));
  actions.append(template, guide);
  showDialog("新增平台", note, actions);
};

async function openEditor(id) {
  try {
    const config = await loadPlatformDetails(id);
    if (!config) return notify("找不到该平台配置。");
    if ($("manager").inert) return;
    editPlatform(config, cardState(id), async savedId => {
      await loadPlatforms(savedId);
      dialog.close();
      const card = cardFor(savedId);
      card.scrollIntoView({ block: "nearest" });
      card.querySelector(".identity").focus({ preventScroll: true });
      $("managerNote").textContent = card.querySelector(".identity").textContent + " 已保存。";
    });
  } catch {
    notify("无法读取平台配置，请重试。");
  }
}

$("cards").onclick = event => {
  const action = event.target.closest("[data-act]")?.dataset.act;
  if (!action) return;
  const platform = platforms.find(p => p.id === event.target.closest("article").dataset.platform);
  if (action === "edit") openEditor(platform.id);
  else if (action === "refresh") refreshPlatforms([platform]);
  else if (action === "connect" && states.get(platform.id).connected) platformAction(platform, action);
  else confirmAction(platform, action);
};
$("refresh").onclick = $("syncAll").onclick = () => refreshPlatforms(platforms);

async function saveRainSettings(nextRegion, nextSchoolIds) {
  const state = states.get("yuketang");
  if (state.busy) return;
  state.busy = true;
  const active = cardFor("yuketang").querySelector(":focus")?.localName;
  const rain = platforms.find(platform => platform.id === "yuketang");
  renderPlatform(rain);
  renderSync();
  try {
    await storeRainSettings(nextRegion, nextSchoolIds);
    region = nextRegion;
    schoolIds = nextSchoolIds;
    await loadPlatforms("yuketang");
    $("managerNote").textContent = "已保存" + rainRegions[region].name + "的设置。";
    if (active) cardFor("yuketang").querySelector(".rain " + active)?.focus({ preventScroll: true });
  } catch {
    state.busy = false;
    renderPlatform(rain);
    renderSync();
    notify("无法更新雨课堂设置，请再试一次。");
  }
}

function saveSchool(input) {
  if (!input.reportValidity()) return;
  saveRainSettings(region, { ...schoolIds, [region]: input.value });
}
$("cards").onchange = event => {
  if (event.target.matches(".rain select")) saveRainSettings(event.target.value, schoolIds);
  if (event.target.matches(".rain input")) saveSchool(event.target);
};
$("cards").onsubmit = event => {
  event.preventDefault();
  saveSchool(event.target.querySelector("input"));
};

function setNav(open) {
  document.body.classList.toggle("open", open);
  $("menu").setAttribute("aria-expanded", open);
  $("main").inert = $("toast").inert = $("jump").inert = open;
  if (open) $("closeNav").focus();
  else if (narrow.matches) $("menu").focus();
}

const sections = [...$("preferencesNav").children];
$("compactNav").append(...sections.map(button => button.cloneNode(true)));
for (const nav of [$("preferencesNav"), $("compactNav")]) {
  nav.onclick = event => {
    const button = event.target.closest("[data-section]");
    if (button) switchPanel(true, button.dataset.section);
  };
}

function switchPanel(managing, section = "cards") {
  const entering = $("manager").inert;
  document.body.classList.toggle("config", managing);
  if (managing) {
    const index = sections.findIndex(button => button.dataset.section === section);
    const previous = sections.findIndex(button => !$(button.dataset.section).hidden);
    $("manager").classList.toggle("changing", !entering && previous !== index);
    $("manager").style.setProperty("--offset", index > previous ? "24px" : "-24px");
    document.body.style.setProperty("--section", index);
    for (const button of document.querySelectorAll("[data-section]")) {
      const active = button.dataset.section === section;
      button.setAttribute("aria-current", active ? "page" : "false");
      $(button.dataset.section).hidden = !active;
    }
    $("managerTitle").textContent = sections[index].textContent;
    $("platformGuide").hidden = $("syncAll").hidden = $("managerNote").hidden = section !== "cards";
  }
  if (document.body.classList.contains("open")) setNav(false);
  setCourseMenuOpen(false);
  $("board").inert = managing;
  $("manager").inert = !managing;
  $("manage").setAttribute("aria-pressed", managing);
  $("mobileManage").setAttribute("aria-pressed", managing);
  window.scrollTo(0, 0);
  if (managing && !entering) return;
  renderTasks(false);
  $(managing ? "backToTasks" : narrow.matches ? "mobileManage" : "manage").focus({ preventScroll: true });
}

function clearFilters() {
  $("search").value = "";
  selectedCourse = "";
  metric = "all";
}

function navigate(nextView, platform = "") {
  const returning = $("board").inert;
  if (!platform && !(returning && nextView === view && !selectedPlatform)) clearFilters();
  view = nextView;
  selectedPlatform = platform;
  if (returning) return switchPanel(false);
  if (document.body.classList.contains("open")) setNav(false);
  renderTasks();
  window.scrollTo(0, 0);
}

function compareVersions(latest, current) {
  const a = latest.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

const releases = "https://github.com/fo0kie/homework-together/releases";
const githubAccess = { origins: ["https://github.com/*"] };

async function latestReleaseTag() {
  const response = await fetch(releases + "/latest", {
    method: "HEAD", cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(6000)
  });
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    throw new Error("GitHub 请求过多，请稍后再试");
  }
  if (!response.ok) throw new Error("GitHub 返回 HTTP " + response.status);

  // The public release page redirects to the tag without requiring an API request.
  const prefix = releases + "/tag/";
  const tag = response.url.startsWith(prefix) && response.url.slice(prefix.length);
  if (!/^v\d+(?:\.\d+){0,3}$/.test(tag)) throw new Error("无法识别正式版版本号");
  return tag;
}

async function checkForUpdate() {
  const button = $("check-update");
  const label = button.querySelector("span");
  const result = $("update-result");
  result.replaceChildren();
  button.disabled = true;
  button.classList.add("busy");
  label.textContent = "检查中…";
  try {
    if (!await chrome.permissions.request(githubAccess)) throw new Error("未授权访问 GitHub 网页");
    const tag = await latestReleaseTag();
    const comparison = compareVersions(tag.slice(1), currentVersion);
    if (comparison > 0) {
      result.append("发现新版本 " + tag + "　", link("前往下载 ↗", releases + "/tag/" + tag, "link"));
    } else {
      result.textContent = comparison === 0 ? "已是最新版本" : "暂无更新";
    }
  } catch (error) {
    const reason = error.name === "TimeoutError" ? "连接 GitHub 超时" :
      error instanceof TypeError ? "无法连接 GitHub" : error.message;
    result.append(reason, make("br"), link("查看发布页 ↗", releases + "/latest", "link"));
  } finally {
    button.disabled = false;
    button.classList.remove("busy");
    label.textContent = "检查更新";
  }
}

$("check-update").prepend(icon("sync"));
$("check-update").onclick = checkForUpdate;
document.querySelectorAll("[data-about]").forEach(button => {
  button.onclick = () => switchPanel(true, "aboutPage");
});
$("menu").onclick = () => setNav(true);
$("closeNav").onclick = $("shade").onclick = () => setNav(false);
$("manage").onclick = $("mobileManage").onclick = event => {
  const section = event.currentTarget.classList.contains("warning") ? "cards" : "preferences";
  switchPanel($("manager").inert, section);
};
$("syncInfo").onclick = () => switchPanel(true);
$("backToTasks").onclick = () => switchPanel(false);
$("closeDialog").onclick = () => dialog.close();
dialog.onclick = event => {
  if (event.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
};
dialog.onclose = () => {
  if (dialog.open) return;
  delete dialog.dataset.task;
  $("content").replaceChildren();
};

$("today").onclick = () => navigate(view === "today" ? "all" : "today");
$("clear").onclick = () => { clearFilters(); renderTasks(); };
$("search").oninput = () => renderTasks();
$("rail").onclick = event => {
  const button = event.target.closest("[data-view], [data-platform]");
  if (button) navigate(button.dataset.view || "all", button.dataset.platform);
};
$("tabs").onclick = event => {
  const filter = event.target.closest("button")?.dataset.filter;
  if (!filter) return;
  metric = metric === filter ? "all" : filter;
  renderTasks();
};

document.addEventListener("keydown", event => {
  if (dialog.open || event.isComposing || event.defaultPrevented) return;
  const selector = "#rail [data-view], #rail [data-platform]";
  if (event.target.matches(selector) && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
    event.preventDefault();
    const items = [...document.querySelectorAll(selector)];
    const delta = ["ArrowUp", "ArrowLeft"].includes(event.key) ? -1 : 1;
    const next = items[(items.indexOf(event.target) + delta + items.length) % items.length];
    next.focus();
    if (!narrow.matches) next.click();
    return;
  }
  if (document.body.classList.contains("open")) {
    if (event.key === "Escape") setNav(false);
    return;
  }
  if (!$("manager").inert) {
    if (event.key === "Escape") switchPanel(false);
    return;
  }
  if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.target.matches("input,select")) {
    event.preventDefault();
    setCourseMenuOpen(false);
    $("search").focus();
  }
  if (event.key === "Escape" && event.target === $("search")) {
    $("search").value = "";
    renderTasks();
    $("search").blur();
  }
});

let previousY = scrollY;
function updateJump() {
  const jump = $("jump");
  const up = scrollY < previousY;
  if (scrollY !== previousY) {
    jump.classList.toggle("up", up);
    jump.title = up ? "回到顶部" : "跳到底部";
    jump.setAttribute("aria-label", jump.title);
  }
  jump.hidden = scrollY <= 1 || scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
  previousY = scrollY;
}
$("jump").onclick = () => window.scrollTo({
  top: $("jump").classList.contains("up") ? 0 : document.documentElement.scrollHeight,
  behavior: motion.matches ? "instant" : "smooth"
});
window.addEventListener("scroll", updateJump, { passive: true });
new ResizeObserver(updateJump).observe(document.body);
narrow.addEventListener("change", () => {
  if (document.body.classList.contains("open")) setNav(false);
});
window.addEventListener("resize", () => { positionInk(); positionThumb(); });
motion.addEventListener("change", () => { if (motion.matches) renderTasks(false); });

onPlatformDisconnected(id => {
  const platform = platforms.find(p => p.id === id);
  if (!platform || states.get(id).disconnecting) return;
  clearPlatformSession(id);
  renderPlatform(platform);
  renderSync();
  renderTasks();
});

async function loadDashboard() {
  const [saved, statuses, compiled] = await Promise.all([loadRainSettings(), loadManualTaskStatuses(), loadRules()]);
  rules = compiled;
  manual = statuses;
  schoolIds = saved.rainSchoolIds ?? {};
  if (Object.hasOwn(rainRegions, saved.rainRegion)) region = saved.rainRegion;
  await loadPlatforms();
}

try {
  await loadDashboard();
  setupDisplay({
    narrow, notify,
    refresh: minutes => refreshPlatforms(platforms, minutes),
    busy: () => switching || saving.size > 0 || platforms.some(p => states.get(p.id).busy),
    setSwitching(value) {
      switching = value;
      renderSync();
    },
    capture: () => ({
      view, selectedPlatform, selectedCourse, metric, search: $("search").value,
      sort: taskSort && [...taskSort]
    }),
    async restore(state) {
      // A dashboard that was already open may have older tasks and manual marks.
      await loadDashboard();
      ({ view, selectedPlatform, selectedCourse, metric } = state);
      $("search").value = state.search;
      taskSort = state.sort && new Map(state.sort);
      switchPanel(false);
    }
  }).catch(() => notify("无法初始化看板显示设置。"));
  if (["#connect", "#connections-title"].includes(location.hash)) {
    const edit = location.hash === "#connect";
    const id = new URLSearchParams(location.search).get("edit");
    history.replaceState(null, "", "dashboard.html");
    switchPanel(true);
    if (edit && id) openEditor(id);
  }
  setInterval(() => {
    renderSync();
    renderTasks(false);
  }, 60000);
} catch {
  notify("本地看板初始化失败，请重新打开扩展。");
}
