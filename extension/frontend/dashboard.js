import {
  createPlatforms, loadManualTaskStatuses, loadRainSettings, onPlatformDisconnected, rainRegions,
  storeManualTaskStatus, storeRainSettings
} from "../backend/platforms.js";
import { applyManualTaskStatus, compareTaskRowsByColumns, deadlineTimestamp, isOverdue, isPending } from "../backend/task.js";
import { formatDate, platformCardView } from "./platform-card.js";
import { renderPlatformIcon } from "./platform-icon.js";

const get = id => document.getElementById(id);
const refresh = get("refresh");
const refreshLabel = get("refresh-label");
const summary = get("summary");
const overviewCaption = get("overview-caption");
const pendingCount = get("pending-count");
const todoMetric = get("todo-count");
const overdueMetric = get("overdue-count");
const unconfirmedCount = get("unknown-count");
const sourceList = get("sources");
const platformFilter = get("platform-filter");
const platformOptions = get("platform-options");
const platformThumb = get("platform-thumb");
const coursePicker = get("course-filter");
const courseTrigger = get("course-trigger");
const courseMenu = get("course-menu");
const courseClear = get("course-clear");
const metricButtons = [...document.querySelectorAll("[data-metric]")];
const filterBanner = get("filter-banner");
const taskList = get("task-list");
const manualCompleted = get("manual-completed");
const manualCompletedList = get("manual-completed-list");
const toast = get("undo-toast");
const toastUndo = get("toast-undo");
const pageJump = get("page-jump");
const pageScroller = document.scrollingElement;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const sortButtons = [...document.querySelectorAll(".sort-button")];
const notice = get("notice");
const snapshots = new Map();
const connected = new Map();
const courseTasksEnabled = new Map();
const refreshing = new Set();
const disconnecting = new Set();
const savingTaskStatuses = new Set();
const beijingDay = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short" });
const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;

function relativeDeadline(deadline, overdue, now) {
  if (deadline == null) return;
  const remaining = deadline - now;
  if (remaining < 0) {
    if (!overdue) return;
    const elapsed = -remaining;
    const duration = elapsed >= dayMs ? `${Math.floor(elapsed / dayMs)} 天` :
      `${Math.max(1, Math.floor(elapsed / hourMs))} 小时`;
    return { text: `已逾期 ${duration}`, tone: "overdue" };
  }
  if (remaining <= dayMs) {
    return { text: `今天 · 剩 ${Math.max(1, Math.ceil(remaining / hourMs))} 小时`, tone: "urgent" };
  }
  const days = Math.ceil(remaining / dayMs);
  const text = beijingDay.format(deadline) === beijingDay.format(now + dayMs) ? "明天截止" : `${days} 天后`;
  return { text, tone: days <= 3 ? "soon" : "later" };
}
const kindLabels = { homework: "作业", quiz: "测验", exam: "考试", peer_review: "互评", course_task: "课程任务" };
const platformIcons = { chaoxing: "waves", icourse163: "book", yuketang: "bars" };
const metricFilterLabels = {
  todo: "仅显示待完成任务",
  overdue: "仅显示已逾期任务",
  unknown: "仅显示待确认任务"
};
const defaultTaskSort = new Map([["deadline", "ascending"]]);
let region = "changjiang";
let schoolIds = {};
let platforms = [];
let savingRainSettings = false;
let taskSort;
let manualTaskStatuses = new Map();
let metricFilter = "all";
let selectedCourse = "";
let undoTask = null;
let undoTimer;
let previousScrollTop = pageScroller.scrollTop;
let platformThumbAnimation;

function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function makeIcon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("class", "icon");
  icon.setAttribute("aria-hidden", "true");
  const glyph = document.createElementNS(namespace, "use");
  glyph.setAttribute("href", "#icon-" + name);
  icon.append(glyph);
  return icon;
}

function notify(message = "") {
  notice.textContent = message;
  notice.hidden = !message;
}

function updatePageJump(trackDirection = false) {
  const { scrollTop, scrollHeight, clientHeight } = pageScroller;
  const bottom = Math.max(0, scrollHeight - clientHeight);
  const position = Math.min(bottom, Math.max(0, scrollTop));
  if (bottom <= 1) {
    delete pageJump.dataset.direction;
  } else if (trackDirection && position !== previousScrollTop) {
    const direction = position < previousScrollTop ? "up" : "down";
    if (direction !== pageJump.dataset.direction) {
      pageJump.dataset.direction = direction;
      const label = direction === "up" ? "回到顶部" : "跳到底部";
      pageJump.setAttribute("aria-label", label);
      pageJump.title = label;
    }
  }
  if (trackDirection || bottom <= 1) previousScrollTop = position;
  const { direction } = pageJump.dataset;
  const canJump = direction === "up" ? position > 1 : direction === "down" && position < bottom - 1;
  pageJump.toggleAttribute("data-visible", canJump);
}

function jumpToPageEdge() {
  if (!pageJump.hasAttribute("data-visible")) return;
  window.scrollTo({
    top: pageJump.dataset.direction === "up" ? 0 : pageScroller.scrollHeight,
    behavior: reducedMotion.matches ? "instant" : "smooth"
  });
}

async function loadPlatforms(platformId) {
  platforms = await createPlatforms(region, schoolIds[region] || "");
  const targets = platformId ? platforms.filter(platform => platform.id === platformId) : platforms;
  await Promise.all(targets.map(async platform => {
    const state = await platform.loadState();
    snapshots.set(platform.id, state.snapshot);
    connected.set(platform.id, state.connected);
    courseTasksEnabled.set(platform.id, state.courseTasksEnabled);
  }));
}

function platformBusy(platform) {
  return refreshing.has(platform.id) || disconnecting.has(platform.id) || (platform.id === "yuketang" && savingRainSettings);
}

function canRefresh(platform) {
  return connected.get(platform.id) && !platformBusy(platform);
}

async function saveRainSettings(nextRegion, nextSchoolIds) {
  if (savingRainSettings || refreshing.has("yuketang")) return;
  savingRainSettings = true;
  render();
  try {
    await storeRainSettings(nextRegion, nextSchoolIds);
    region = nextRegion;
    schoolIds = nextSchoolIds;
    await loadPlatforms("yuketang");
  } catch {
    notify("无法更新雨课堂设置，请再试一次。");
  } finally {
    savingRainSettings = false;
    render();
  }
}

function positionPlatformThumb(animate = false) {
  const option = platformOptions.querySelector("input:checked")?.closest("label");
  if (!option) return;
  const target = {
    width: `${option.offsetWidth}px`,
    height: `${option.offsetHeight}px`,
    transform: `translate(${option.offsetLeft}px, ${option.offsetTop}px)`
  };
  const { style } = platformThumb;
  if (style.width === target.width && style.height === target.height && style.transform === target.transform) return;

  const moving = platformThumbAnimation?.playState === "running";
  let start;
  if (!reducedMotion.matches && (animate || moving)) {
    // Sample the rendered frame while the previous animation is still in effect.
    const { width, height, transform } = getComputedStyle(platformThumb);
    start = { width, height, transform };
  }
  platformThumbAnimation?.cancel();
  Object.assign(style, target);
  platformThumbAnimation = start && platformThumb.animate([start, target], {
    duration: 240,
    easing: "cubic-bezier(.2, .7, .3, 1)"
  });
}

function renderPlatformFilter() {
  const options = [{ id: "", name: "全部" }, ...platforms];
  platformOptions.replaceChildren(platformThumb, ...options.map(({ id, name }) => {
    const option = make("label", null, "platform-option");
    const radio = make("input", null, "visually-hidden");
    radio.type = "radio";
    radio.name = "platform";
    radio.value = id;
    radio.checked = id === "";
    option.append(radio, make("span", name));
    return option;
  }));
  platformFilter.hidden = false;
  positionPlatformThumb();
  const observer = new ResizeObserver(() => positionPlatformThumb());
  observer.observe(platformOptions);
  for (const option of platformOptions.querySelectorAll("label")) observer.observe(option);
}

function setCourseMenuOpen(open, focusOption) {
  courseMenu.hidden = !open;
  courseTrigger.setAttribute("aria-expanded", String(open));
  if (open) (focusOption || courseMenu.querySelector('[aria-selected="true"]'))?.focus();
}

function focusCourseFilter() {
  (courseTrigger.disabled ? platformOptions.querySelector("input:checked") : courseTrigger)?.focus();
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
  get("course-label").textContent = label;
  courseTrigger.setAttribute("aria-label", `按课程筛选：${label}`);
  courseTrigger.disabled = courses.size === 0;
  courseClear.hidden = !selectedCourse;
  coursePicker.classList.toggle("is-selected", Boolean(selectedCourse));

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
      const dot = make("span", null, "course-dot");
      dot.dataset.platform = id;
      dots.append(dot);
    }
    const check = makeIcon("check");
    check.classList.add("course-check");
    const countBadge = make("span", count, "course-count");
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

async function openPlatform(platform) {
  try {
    if (!connected.get(platform.id)) {
      const granted = await platform.requestAccess();
      if (!granted) return;
      await loadPlatforms(platform.id);
      render();
    }
    await platform.openSite();
  } catch {
    notify(platform.name + "连接失败。请从 Chrome 扩展管理中检查站点权限。");
  }
}

function clearPlatformSession(id) {
  const taskIds = new Set((snapshots.get(id)?.tasks ?? []).map(task => task.id));
  for (const taskId of manualTaskStatuses.keys()) {
    if (taskId.startsWith(id + ":") || taskIds.has(taskId)) manualTaskStatuses.delete(taskId);
  }
  if (undoTask?.platform === id) hideUndo();
  snapshots.delete(id);
  connected.set(id, false);
  courseTasksEnabled.set(id, false);
}

async function disconnectPlatform(platform, button) {
  const restoreFocus = button === document.activeElement;
  disconnecting.add(platform.id);
  render();
  try {
    await platform.disconnect();
    clearPlatformSession(platform.id);
    notify(`已断开${platform.name}，并清除它在扩展中的任务数据。`);
  } catch {
    notify(`无法断开${platform.name}，请稍后重试。`);
  } finally {
    disconnecting.delete(platform.id);
    render();
    if (restoreFocus) {
      sourceList.querySelector(`[data-platform="${CSS.escape(platform.id)}"] .source-open`)?.focus({ preventScroll: true });
    }
  }
}

async function enableCourseTasks(platform) {
  try {
    if (!await platform.requestCourseTaskAccess()) return;
    courseTasksEnabled.set(platform.id, true);
    await refreshPlatforms([platform]);
  } catch {
    notify("无法启用学习通课程任务，请检查扩展的站点权限。");
  }
}

function renderSources() {
  const schoolSettingsOpen = sourceList.querySelector(".school-settings")?.open ?? false;
  sourceList.replaceChildren(...platforms.map(platform => {
    const isRefreshing = refreshing.has(platform.id);
    const view = platformCardView({
      connected: connected.get(platform.id), snapshot: snapshots.get(platform.id), refreshing: isRefreshing
    });
    const card = make("article", null, "source");
    card.dataset.platform = platform.id;
    card.classList.toggle("source-warning", Boolean(view.warning || view.courseTasksWarning));
    const heading = make("div", null, "source-heading");
    const detailsUrl = "connect.html?edit=" + encodeURIComponent(platform.id);
    const mark = make("a", null, "source-mark source-avatar-link");
    mark.href = detailsUrl;
    mark.setAttribute("aria-label", `编辑${platform.name}的平台详情`);
    mark.append(makeIcon(platformIcons[platform.id] || "book"));
    renderPlatformIcon(mark, platform.configured ? platform : { iconUrl: platform.iconUrl, iconDataUrl: platform.iconDataUrl });
    const info = make("div", null, "source-info");
    const title = make("h3");
    const nameLink = make("a", platform.name, "source-name-link");
    nameLink.href = detailsUrl;
    title.append(nameLink);
    info.append(title, make("span", view.statusLabel, "source-state " + view.status));
    heading.append(mark, info);
    card.append(heading);

    if (view.detail) info.append(make("p", view.detail));
    if (view.warning) card.append(make("p", view.warning, "source-alert"));
    if (view.courseTasksWarning) card.append(make("p", view.courseTasksWarning, "source-alert"));

    if (connected.get(platform.id) && platform.requestCourseTaskAccess && !courseTasksEnabled.get(platform.id)) {
      const enable = make("button", "启用课程任务", "source-task-access");
      enable.type = "button";
      enable.disabled = platformBusy(platform);
      enable.addEventListener("click", () => enableCourseTasks(platform));
      card.append(enable);
    }

    const controls = make("div", null, "source-controls");
    const label = view.siteLabel;
    const button = make("button", null, "source-open");
    button.append(makeIcon("external"), label);
    button.type = "button";
    button.disabled = platformBusy(platform);
    button.setAttribute("aria-label", label + platform.name);
    button.addEventListener("click", () => openPlatform(platform));
    controls.append(button);

    const refreshButton = make("button", null, "source-refresh");
    refreshButton.append(makeIcon("refresh"), isRefreshing ? "刷新中…" : "刷新状态");
    refreshButton.type = "button";
    refreshButton.disabled = !canRefresh(platform);
    refreshButton.setAttribute("aria-label", "刷新" + platform.name + "状态");
    refreshButton.addEventListener("click", () => refreshPlatforms([platform]));
    controls.append(refreshButton);

    const disconnectButton = make("button", null, "source-disconnect");
    disconnectButton.append(makeIcon("disconnect"), disconnecting.has(platform.id) ? "断开中…" : "断开连接");
    disconnectButton.type = "button";
    disconnectButton.disabled = platformBusy(platform);
    disconnectButton.setAttribute("aria-label", `断开${platform.name}的扩展连接`);
    disconnectButton.title = "清除此平台在扩展中的任务数据";
    disconnectButton.addEventListener("click", () => disconnectPlatform(platform, disconnectButton));
    controls.append(disconnectButton);

    if (platform.id === "yuketang") {
      const settings = make("div", null, "rain-settings");
      const selector = make("select");
      selector.setAttribute("aria-label", "雨课堂版本");
      for (const [id, item] of Object.entries(rainRegions)) selector.add(new Option(item.name, id));
      selector.value = region;
      selector.disabled = platformBusy(platform);
      selector.addEventListener("change", () => saveRainSettings(selector.value, schoolIds));

      const school = make("details", null, "school-settings");
      school.open = schoolSettingsOpen;
      school.append(make("summary", "学校 ID"));
      const input = make("input");
      input.inputMode = "numeric";
      input.pattern = "[0-9]*";
      input.placeholder = "选填";
      input.value = schoolIds[region] || "";
      input.setAttribute("aria-label", "雨课堂学校 ID");
      input.disabled = platformBusy(platform);
      input.addEventListener("change", () => {
        const value = input.value.trim();
        if (value && !/^[1-9]\d*$/.test(value)) {
          input.value = schoolIds[region] || "";
          notify("学校 ID 应填写正整数。");
          return;
        }
        return saveRainSettings(region, { ...schoolIds, [region]: value });
      });
      school.append(input, make("p", "官网课程链接中的 university_id，读取失败时可填写。"));
      settings.append(selector, school);
      card.append(settings);
    }
    card.append(controls);
    return card;
  }));
  const placeholder = make("a", null, "source source-placeholder");
  placeholder.href = "connect.html";
  const mark = make("span", null, "source-mark");
  mark.append(makeIcon("plus"));
  const info = make("div", null, "source-info");
  info.append(make("h3", "接入新平台"), make("p", "填写平台地址和任务读取规则"));
  placeholder.append(mark, info);
  sourceList.append(placeholder);
}

function renderSortButtons(sortColumns) {
  const orderedColumns = [...sortColumns.keys()];
  for (const button of sortButtons) {
    const column = button.dataset.sort;
    const direction = sortColumns.get(column);
    const priority = orderedColumns.indexOf(column) + 1;
    const header = button.closest("th");

    if (priority === 1) header.setAttribute("aria-sort", direction);
    else header.removeAttribute("aria-sort");

    if (direction) button.dataset.sortDirection = direction;
    else delete button.dataset.sortDirection;
    if (priority && orderedColumns.length > 1) button.dataset.sortPriority = priority;
    else delete button.dataset.sortPriority;

    const action = direction === "ascending" ? "切换为降序" :
      direction === "descending" ? "取消排序" : "加入升序排序";
    const status = direction ? "，第 " + priority + " 排序项，" +
      (direction === "ascending" ? "升序" : "降序") : "";
    button.title = action;
    button.setAttribute("aria-label", button.textContent + status + "。" + action);
  }
}

function focusTask(id, fallback) {
  const link = id && taskList.querySelector(`[data-task-id="${CSS.escape(id)}"] .task-title`);
  (link || fallback || platformOptions.querySelector("input:checked"))?.focus({ preventScroll: true });
}

function hideUndo() {
  clearTimeout(undoTimer);
  undoTask = null;
  toast.hidden = true;
  get("toast-announcement").textContent = "";
}

function showUndo(task, focusId) {
  clearTimeout(undoTimer);
  undoTask = task;
  const message = `已将「${task.title}」设为完成`;
  get("toast-text").textContent = message;
  toast.hidden = false;
  get("toast-announcement").textContent = `${message}，5 秒内可撤销。`;
  undoTimer = setTimeout(() => {
    const hadFocus = document.activeElement === toastUndo;
    hideUndo();
    if (hadFocus) focusTask(focusId, manualCompleted.hidden ? null : get("manual-completed-label"));
  }, 5000);
}

async function markTask(task, status, button, fromKeyboard = false) {
  if (savingTaskStatuses.has(task.id)) return;
  savingTaskStatuses.add(task.id);
  const row = button.closest("tr");
  const nextRow = row?.nextElementSibling ?? row?.previousElementSibling;
  const focusId = status === "done" ? nextRow?.dataset.taskId : task.id;
  try {
    if (!await storeManualTaskStatus(task, status)) return;
    if (status === null) manualTaskStatuses.delete(task.id);
    else manualTaskStatuses.set(task.id, status);
  } catch {
    notify("无法保存任务状态，请重试。");
    return;
  } finally {
    savingTaskStatuses.delete(task.id);
  }
  const restoreFocus = button === document.activeElement;
  if (status === "done") showUndo(task, focusId);
  else if (status === null && undoTask?.id === task.id) hideUndo();
  renderTasks();
  if (restoreFocus && fromKeyboard) {
    if (status === "done") {
      toastUndo.focus({ preventScroll: true });
      return;
    }
    const fallback = status === null && !manualCompleted.hidden ? get("manual-completed-label") : null;
    focusTask(focusId, fallback);
  }
}

function renderTaskStatus(task, badge, manualTodo) {
  if (task.status !== "unknown" && !manualTodo) return badge;
  const control = make("div", null, "task-status-control");
  control.classList.toggle("course-task-status", task.platform === "chaoxing" && task.kind === "course_task");
  const actions = make("div", null, "task-status-actions");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "确认「" + task.title + "」的完成状态");
  const choices = [["done", "check", "设为完成"]];
  if (task.status === "unknown") choices.push(["todo", "cross", "设为未完成"]);
  for (const [status, icon, label] of choices) {
    const button = make("button", null, "task-status-action");
    button.type = "button";
    button.classList.add("action-" + status);
    button.title = label;
    button.setAttribute("aria-label", label);
    button.append(makeIcon(icon));
    button.addEventListener("click", event => markTask(task, status, button, event.detail === 0));
    actions.append(button);
  }
  control.append(badge, actions);
  return control;
}

function makeTaskLink(task, url) {
  const link = make("a", task.title, "task-title");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function renderManualCompleted(tasks, sources) {
  manualCompleted.hidden = tasks.length === 0;
  if (manualCompleted.hidden) manualCompleted.open = false;
  get("manual-completed-label").textContent = `已手动完成 (${tasks.length})`;
  manualCompletedList.replaceChildren(...tasks.map(task => {
    const item = make("li");
    const source = sources.get(task.platform);
    const info = make("div");
    info.append(makeTaskLink(task, source?.taskPage(task) ?? task.url),
      make("span", `${task.course} · ${source?.name ?? task.platform}`, "course-name"));
    const button = make("button", "恢复为待办", "restore-task");
    button.type = "button";
    button.setAttribute("aria-label", `恢复「${task.title}」为待办`);
    button.addEventListener("click", event => markTask(task, null, button, event.detail === 0));
    item.append(info, button);
    return item;
  }));
}

function renderTasks() {
  const now = Date.now();
  const activeTasks = [];
  const manuallyCompleted = [];
  const count = { todo: 0, overdue: 0, unknown: 0 };
  for (const platform of platforms) {
    for (const task of snapshots.get(platform.id)?.tasks ?? []) {
      const resolved = applyManualTaskStatus(task, manualTaskStatuses.get(task.id));
      if (resolved !== task && resolved.status === "done") manuallyCompleted.push(task);
      if (!isPending(resolved)) continue;
      const metric = resolved.status === "unknown" ? "unknown" : isOverdue(resolved, now) ? "overdue" : "todo";
      count[metric]++;
      activeTasks.push({ task: resolved, manualTodo: resolved !== task && resolved.status === "todo", metric });
    }
  }
  const pendingTotal = count.todo + count.overdue;
  pendingCount.textContent = String(pendingTotal).padStart(2, "0");
  todoMetric.textContent = String(count.todo).padStart(2, "0");
  overdueMetric.textContent = String(count.overdue).padStart(2, "0");
  unconfirmedCount.textContent = String(count.unknown).padStart(2, "0");

  const counters = [pendingTotal + " 项待办"];
  if (count.todo) counters.push(count.todo + " 项待完成");
  if (count.overdue) counters.push(count.overdue + " 项已逾期");
  if (count.unknown) counters.push(count.unknown + " 项待确认");
  const hasSuccess = [...snapshots.values()].some(item => item?.lastSuccessAt);
  const hasConnected = [...connected.values()].some(Boolean);
  const busy = refreshing.size > 0;
  const hasProblems = platforms.some(platform => connected.get(platform.id) &&
    snapshots.get(platform.id)?.status !== "ok");

  overviewCaption.hidden = activeTasks.length === 0;
  summary.classList.toggle("visually-hidden", activeTasks.length > 0);
  summary.textContent = activeTasks.length
    ? counters.join(" · ")
    : !hasConnected ? "连接学习平台，汇总你的任务。" :
      hasProblems || busy ? "请查看平台同步状态。" : "已同步的平台没有待办";

  const selectedPlatform = platformOptions.querySelector("input:checked")?.value;
  const matchesPlatform = task => !selectedPlatform || task.platform === selectedPlatform;
  const fromSelectedPlatform = activeTasks.filter(({ task }) => matchesPlatform(task));
  renderCourseFilter(fromSelectedPlatform.map(({ task }) => task));
  for (const button of metricButtons) button.setAttribute("aria-pressed", String(button.dataset.metric === metricFilter));
  filterBanner.hidden = metricFilter === "all";
  filterBanner.dataset.filter = metricFilter;
  get("filter-label").textContent = metricFilterLabels[metricFilter] ?? "";
  const filtered = fromSelectedPlatform.filter(({ task, metric }) =>
    (!selectedCourse || task.course === selectedCourse) && (metricFilter === "all" || metric === metricFilter));

  const sources = new Map(platforms.map(platform => [platform.id, platform]));
  const rows = filtered.map(({ task, manualTodo }) => {
    const source = sources.get(task.platform);
    const overdue = isOverdue(task, now);
    const status = task.status === "unknown" ? "待确认" :
      task.status === "needs_action" ? (task.kind === "peer_review" ? "待互评" : "待处理") :
      overdue ? "已逾期" : manualTodo ? "待完成 · 手动" : "待完成";
    return {
      task, manualTodo, overdue, status,
      title: task.title,
      source: source?.name,
      url: source?.taskPage(task) ?? task.url,
      deadline: deadlineTimestamp(task, snapshots.get(task.platform)?.lastSuccessAt)
    };
  });
  const sortColumns = taskSort ?? defaultTaskSort;
  if (sortColumns.size) rows.sort((a, b) => compareTaskRowsByColumns(a, b, sortColumns));
  renderSortButtons(sortColumns);

  taskList.replaceChildren(...rows.map(({ task, manualTodo, overdue, status, source, deadline, url }) => {
    const row = make("tr");
    row.dataset.taskId = task.id;
    row.setAttribute("role", "row");
    const titleCell = make("td");
    titleCell.append(makeTaskLink(task, url), make("span", task.course + " · " + (kindLabels[task.kind] || "任务"), "course-name"));

    let time = overdue ? "已截止" : "未提供";
    if (deadline != null) {
      const date = formatDate(deadline);
      time = task.dueAt == null ? "约 " + date : date;
    }
    const timeCell = make("td");
    if (task.dueAt == null && task.deadlineText) timeCell.title = task.deadlineText;
    const deadlineDisplay = make("div", null, "deadline-cell");
    deadlineDisplay.append(make("span", time, overdue ? "deadline-date overdue-date" : "deadline-date"));
    const relative = relativeDeadline(deadline, overdue, now);
    if (relative) {
      deadlineDisplay.append(make("span", relative.text, "deadline-relative " + relative.tone));
      if (relative.tone === "urgent") row.classList.add("row-urgent");
    }
    timeCell.append(deadlineDisplay);
    const badge = make("span", status, "badge " + (overdue ? "overdue" : manualTodo ? "manual-todo" : task.status));
    const stateCell = make("td");
    stateCell.append(renderTaskStatus(task, badge, manualTodo));
    const sourceCell = make("td");
    const sourceLabel = make("span", source, "task-source");
    sourceLabel.dataset.platform = task.platform;
    sourceCell.append(sourceLabel);
    for (const cell of [titleCell, sourceCell, timeCell, stateCell]) cell.setAttribute("role", "cell");
    row.append(titleCell, sourceCell, timeCell, stateCell);
    return row;
  }));
  const empty = get("empty");
  get("table-wrap").hidden = !filtered.length;
  empty.hidden = Boolean(filtered.length);
  if (!filtered.length && selectedPlatform && connected.get(selectedPlatform) === false) {
    empty.textContent = "未连接，可在右侧进行连接";
  } else if (!filtered.length) {
    empty.textContent = activeTasks.length || metricFilter !== "all" ? "当前筛选条件下没有任务。" : !hasConnected ? "连接任一平台即可开始。" :
      hasProblems || busy ? "暂无可确认的待办，请查看平台同步状态。" :
      hasSuccess ? "已同步的平台没有待办。" : "登录完成后，点击刷新全部。";
  }
  renderManualCompleted(manuallyCompleted.filter(matchesPlatform), sources);
}

function render() {
  refresh.disabled = !platforms.some(canRefresh);
  refreshLabel.textContent = refresh.disabled && refreshing.size > 0 ? "正在刷新…" : "刷新全部";
  renderSources();
  renderTasks();
}

async function refreshPlatforms(candidates) {
  const targets = candidates.filter(canRefresh);
  if (!targets.length) return;
  notify();
  for (const platform of targets) refreshing.add(platform.id);
  render();
  await Promise.all(targets.map(async platform => {
    try {
      const snapshot = await platform.refresh();
      if (snapshot) snapshots.set(platform.id, snapshot);
      else clearPlatformSession(platform.id);
    } catch {
      snapshots.set(platform.id, {
        ...snapshots.get(platform.id),
        status: "error",
        message: "无法保存同步结果，请再试一次。"
      });
    } finally {
      refreshing.delete(platform.id);
      render();
    }
  }));
}

pageJump.addEventListener("click", jumpToPageEdge);
window.addEventListener("scroll", () => updatePageJump(true), { passive: true });
window.addEventListener("resize", () => updatePageJump());
new ResizeObserver(() => updatePageJump()).observe(document.body);
updatePageJump();

refresh.addEventListener("click", () => refreshPlatforms(platforms));
onPlatformDisconnected(id => {
  if (disconnecting.has(id) || !platforms.some(platform => platform.id === id)) return;
  clearPlatformSession(id);
  render();
});
reducedMotion.addEventListener("change", () => {
  if (reducedMotion.matches) platformThumbAnimation?.cancel();
});
platformOptions.addEventListener("change", () => {
  positionPlatformThumb(true);
  renderTasks();
});
for (const button of metricButtons) {
  button.addEventListener("click", () => {
    metricFilter = metricFilter === button.dataset.metric ? "all" : button.dataset.metric;
    renderTasks();
  });
}
get("clear-metric-filter").addEventListener("click", () => {
  metricFilter = "all";
  renderTasks();
  metricButtons[0].focus({ preventScroll: true });
});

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
  if (!courseMenu.hidden && !coursePicker.contains(event.target)) setCourseMenuOpen(false);
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || courseMenu.hidden) return;
  event.preventDefault();
  setCourseMenuOpen(false);
  focusCourseFilter();
});
toastUndo.addEventListener("click", () => {
  if (undoTask) markTask(undoTask, null, toastUndo);
});
for (const button of sortButtons) {
  button.addEventListener("click", () => {
    const column = button.dataset.sort;
    taskSort ??= new Map(defaultTaskSort.has(column) ? defaultTaskSort : []);
    const direction = taskSort.get(column);
    if (direction === "descending") taskSort.delete(column);
    else taskSort.set(column, direction === "ascending" ? "descending" : "ascending");
    renderTasks();
  });
}

try {
  const [saved, statuses] = await Promise.all([loadRainSettings(), loadManualTaskStatuses()]);
  manualTaskStatuses = statuses;
  schoolIds = saved.rainSchoolIds ?? {};
  if (Object.hasOwn(rainRegions, saved.rainRegion)) region = saved.rainRegion;
  await loadPlatforms();
  renderPlatformFilter();
  render();
} catch {
  notify("本地看板初始化失败，请重新打开扩展。");
}
