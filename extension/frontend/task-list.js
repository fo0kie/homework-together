import { classifyTask } from "../backend/task-rules.js";
import { deadlineTimestamp, isPending } from "../backend/task.js";
import { $, make, icon, link, showDialog } from "./ui.js";
import { platformIcon } from "./platform-icon.js";
import { formatDate } from "./platform-card.js";

const kinds = { homework: "作业", quiz: "测验", exam: "考试", peer_review: "互评", course_task: "课程任务" };
const dayMs = 86400000;
const dayNumber = time => Math.floor((time + 8 * 3600000) / dayMs);
const clock = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const weekday = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", weekday: "long" });

export function todayLabel(now) {
  const date = new Date(dayNumber(now) * dayMs);
  return `${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日　${weekday.format(now)}`;
}

function relativeTime(delta, days, overdue) {
  if (delta < 0 && !overdue) return "";
  if (delta >= 2 * dayMs) return days + " 天后";
  if (delta <= -2 * dayMs) return "已逾期 " + Math.floor(-delta / dayMs) + " 天";
  const minutes = Math.max(1, Math.floor(Math.abs(delta) / 60000));
  const hours = Math.floor(minutes / 60);
  const duration = [];
  if (hours) duration.push(hours + " 小时");
  if (minutes % 60 && hours < 12) duration.push(minutes % 60 + " 分钟");
  return (delta < 0 ? "已逾期 " : "剩余 ") + duration.join(" ");
}

export function taskRows(platform, snapshot, manual, now, rules) {
  const rows = [];
  for (const original of snapshot?.tasks ?? []) {
    const { task, resolved, hidden, overdue } = classifyTask(original, rules, manual.get(original.id), now);
    if (hidden) continue;
    const done = resolved !== task && resolved.status === "done";
    if (!done && !isPending(resolved)) continue;
    const metric = done ? "done" : resolved.status === "unknown" ? "unknown" : overdue ? "overdue" : "todo";
    const action = task.status === "needs_action";
    const status = done ? "已完成" : metric === "unknown" ? "待确认" :
      action ? (task.kind === "peer_review" ? "待互评" : "待处理") :
      overdue ? "已逾期" : resolved !== task ? "待完成 · 手动" : "待完成";
    const deadline = deadlineTimestamp(task, snapshot.lastSuccessAt);
    const days = deadline == null ? null : dayNumber(deadline) - dayNumber(now);
    let date = overdue ? "已截止" : "未提供";
    const estimate = task.dueAt == null && deadline != null;
    if (deadline != null) {
      const label = ["昨天", "今天", "明天"][days + 1];
      const text = label ? label + " " + clock.format(deadline) :
        formatDate(deadline).replace(/([年月日])/g, " $1 ").replace(/ +/g, " ");
      date = (estimate ? "约 " : "") + text;
    }
    rows.push({
      task, platform, metric, status, action, deadline, date, estimate, today: days === 0,
      tone: overdue ? "late" : days === 0 ? "soon" : "",
      relative: deadline == null ? "" : relativeTime(deadline - now, days, overdue),
      title: task.title, source: platform.name, kind: kinds[task.kind] || "任务", url: platform.taskPage(task)
    });
  }
  return rows;
}

function taskStatus({ task, metric, status, action }) {
  const manual = task.status === "unknown" && metric !== "unknown";
  const badge = make(manual ? "span" : "button", status, "status " + (action ? "unknown" : metric));
  if (task.status === "unknown") badge.append(icon("down"));
  if (!manual) return badge;

  const quick = make("div", null, "quick");
  const details = make("button");
  details.setAttribute("aria-label", "查看任务状态");
  details.append(badge);
  const actions = make("div");
  const button = make("button", null, "square");
  button.dataset.quick = metric === "done" ? "restore" : "done";
  button.title = metric === "done" ? "恢复为待办" : "设为完成";
  button.setAttribute("aria-label", button.title);
  button.append(icon(metric === "done" ? "asc" : "check"));
  actions.append(button);
  quick.append(details, actions);
  return quick;
}

function taskProgress({ answeredCount, totalCount, score, maxScore }) {
  const hasCount = Number.isInteger(answeredCount) && Number.isInteger(totalCount) &&
    totalCount > 0 && answeredCount >= 0 && answeredCount <= totalCount;
  const hasScore = Number.isFinite(score);
  if (!hasCount && !hasScore) return;

  const summary = make("div", null, "task-progress");
  if (hasCount) {
    const bar = make("progress");
    bar.max = totalCount;
    bar.value = answeredCount;
    bar.setAttribute("aria-label", "答题进度");
    const count = make("span");
    count.append(bar, "已答 ", make("strong", answeredCount + " / " + totalCount), " 题");
    summary.append(count);
  }
  if (hasScore) {
    const value = Number.isFinite(maxScore) && maxScore > 0 ? score + " / " + maxScore : score + " 分";
    const grade = make("span", "得分 ");
    grade.append(make("strong", value));
    summary.append(grade);
  } else if (answeredCount > 0) {
    summary.append(make("span", "得分暂不可见"));
  }
  return summary;
}

function updateRow(tr, row) {
  const { task, platform, title, kind, url, date, relative, tone, status } = row;
  if (!tr.cells.length) {
    tr.dataset.taskId = task.id;
    tr.insertCell().append(link(title, url, "name"), make("p", "", "sub"));
    tr.insertCell();
    tr.insertCell().append(make("div", "", "when"), make("p", "", "sub"));
    tr.insertCell();
    const go = make("span", null, "go");
    go.append(icon("right"));
    tr.insertCell().append(go);
  }
  const [name, source, time, state] = tr.cells;
  const anchor = name.firstElementChild;
  anchor.textContent = title;
  anchor.href = url;
  anchor.nextElementSibling.textContent = task.course + " · " + kind;
  name.querySelector(".task-progress")?.remove();
  const progress = platform.id === "pta" && taskProgress(task);
  if (progress) name.append(progress);
  if (tr.platform !== platform) {
    const label = make("span", null, "source");
    label.append(platformIcon(platform), platform.name);
    source.replaceChildren(label);
    tr.platform = platform;
  }
  time.className = tone;
  if (task.dueAt == null && task.deadlineText) time.title = task.deadlineText;
  else time.removeAttribute("title");
  time.firstElementChild.textContent = date;
  time.lastElementChild.textContent = relative;
  if (tr.dataset.state !== task.status + status) {
    state.replaceChildren(taskStatus(row));
    tr.dataset.state = task.status + status;
  }
}

export function paintRows(visible, moving) {
  const list = $("task-list");
  const oldPositions = new Map();
  const rows = new Map();
  const focused = list.contains(document.activeElement) && document.activeElement;
  const focusRow = focused && focused.closest("tr");
  for (const tr of list.children) {
    rows.set(tr.dataset.taskId, tr);
    if (moving) oldPositions.set(tr, tr.getBoundingClientRect().top);
  }
  const shown = new Set(visible.map(row => row.task.id));
  for (const [id, tr] of rows) {
    tr.getAnimations().forEach(animation => animation.cancel());
    if (!shown.has(id)) tr.remove();
  }
  for (const [index, row] of visible.entries()) {
    const tr = rows.get(row.task.id) || make("tr");
    updateRow(tr, row);
    if (list.children[index] !== tr) list.insertBefore(tr, list.children[index] || null);
  }
  $("table").hidden = !visible.length;
  $("empty").hidden = !!visible.length;
  if (focused && focused !== document.activeElement) {
    const fallback = focusRow.isConnected ? focusRow.querySelector("button") : $("search");
    (focused.isConnected ? focused : fallback).focus({ preventScroll: true });
  }
  if (!moving) return;
  const offsets = [...list.children].map(tr => [tr, oldPositions.has(tr) ? oldPositions.get(tr) - tr.getBoundingClientRect().top : null]);
  for (const [tr, dy] of offsets) {
    if (dy === 0) continue;
    const start = dy === null ? { opacity: 0, transform: "translateY(5px)" } : { transform: "translateY(" + dy + "px)" };
    tr.animate([start, { opacity: 1, transform: "none" }], {
      duration: dy === null ? 165 : 230, easing: "cubic-bezier(.22,.76,.32,1)"
    });
  }
}

export function taskDetails(row, markTask) {
  const { task, platform, kind, date, estimate, status, url } = row;
  const source = make("div", null, "source");
  source.append(platformIcon(platform), platform.name);
  const fields = make("dl");
  for (const [key, value] of [["课程", task.course], ["任务类型", kind], ["截止时间", date], ["任务状态", status]]) {
    const field = make("div");
    field.append(make("dt", key), make("dd", value));
    fields.append(field);
  }
  const note = make("p", "", "note");
  if (estimate) note.append("根据同步时的倒计时估算。");
  if (task.dueAt == null && task.deadlineText) note.append("平台提示「" + task.deadlineText + "」。");
  const actions = make("div", null, "actions");
  actions.append(link("打开任务 ↗", url));
  if (task.status === "unknown") {
    note.append("手动标记仅保存在本地。");
    for (const [value, label] of [["unknown", "恢复待确认"], ["todo", "标记未完成"], ["done", "标记完成"]]) {
      if (value === row.metric || (value === "todo" && row.metric === "overdue")) continue;
      const button = make("button", label, "btn");
      button.classList.toggle("primary", value === "done" || (row.metric === "done" && value === "unknown"));
      button.dataset.mark = value;
      button.onclick = () => markTask(task, value === "unknown" ? null : value);
      actions.append(button);
    }
  }
  showDialog(task.title, source, fields, note, actions);
}
