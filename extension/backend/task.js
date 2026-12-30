import { taskFacts } from "./task-fields.js";

const statusRules = [
  ["needs_action", /待重做|需重做|需重交|已退回|被退回|被打回|待互评|未通过/],
  ["todo", /未提交|未交|未作答|未答题|未参加|待提交|待交|待做|待完成|未完成|进行中|待开始|未开始|未答/],
  ["submitted", /待批阅|待批改|已提交|已交|已作答|阅卷中|批阅中/],
  ["done", /已完成|已批阅|已批改|已通过|已评分|已评阅/]
];

export function taskStatus(text = "") {
  return statusRules.find(([, pattern]) => pattern.test(text))?.[0] ?? "unknown";
}

function reportsExpired(text) {
  return typeof text === "string" && /^(已截止|已逾期|已过期)$/.test(text.trim());
}

export function exactDeadline(value) {
  if (value == null || value === "") return null;
  if (/^\d{10}(?:\d{3})?$/.test(String(value))) {
    return Number(value) * (String(value).length === 10 ? 1000 : 1);
  }
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(String(value))) {
    return Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
  }
  const matches = [...String(value).matchAll(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*[T ]?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/g)];
  const match = matches.at(-1);
  if (!match) return null;
  const [, y, m, d, h, min, s = "00"] = match;
  const pad = number => number.padStart(2, "0");
  const time = Date.parse(y + "-" + pad(m) + "-" + pad(d) + "T" + pad(h) + ":" + min + ":" + s + "+08:00");
  return Number.isFinite(time) ? time : null;
}

export function normalizeTask(platform, row, allowsLinkHost = () => false) {
  if (!row.sourceId || !row.title) throw new Error("平台任务缺少标题或标识");
  const base = new URL(row.entryUrl);
  const url = new URL(row.url || base.href, base);
  const safeUrl = url.protocol === "https:" &&
    (url.hostname === base.hostname || allowsLinkHost(url.hostname));
  const expired = reportsExpired(row.rawStatus) || reportsExpired(row.deadlineText);
  const status = row.status ?? taskStatus(row.rawStatus);
  const defaultStatus = status === "unknown" && expired ? "todo" : status;
  return {
    id: [platform, base.hostname, row.courseId, row.kind, row.sourceId].join(":"),
    platform,
    course: row.course || "平台任务",
    title: row.title,
    kind: row.kind,
    status: defaultStatus,
    defaultStatus,
    facts: taskFacts(platform, row),
    expired,
    dueAt: exactDeadline(row.deadline) ?? exactDeadline(row.deadlineText),
    deadlineText: row.deadlineText || "",
    url: safeUrl ? url.href : base.href
  };
}

export function applyManualTaskStatus(task, status) {
  if (task.status !== "unknown" || (status !== "todo" && status !== "done")) return task;
  return { ...task, status };
}

export function isPending(task) {
  return ["todo", "needs_action", "unknown"].includes(task.status);
}

export function isOverdue(task, now) {
  if (task.dueAt != null) return task.dueAt < now;
  return task.expired === true || reportsExpired(task.deadlineText);
}

export function deadlineTimestamp(task, syncedAt) {
  if (task.dueAt != null) return task.dueAt;
  if (!Number.isFinite(syncedAt)) return null;

  const countdown = task.deadlineText?.trim().match(/^剩余\s*(?:(\d+)\s*天\s*)?(?:(\d+)\s*小时\s*)?(?:(\d+)\s*分钟\s*)?(?:(\d+)\s*秒)?$/);
  if (!countdown || !countdown.slice(1).some(Boolean)) return null;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = countdown;
  const remainingSeconds = Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  return syncedAt + remainingSeconds * 1000;
}

const pinyin = new Intl.Collator("zh-Hans-u-co-pinyin", { numeric: true });

function compareTaskColumn(a, b, column, direction) {
  if (column === "deadline") {
    if (a.deadline == null && b.deadline != null) return 1;
    if (a.deadline != null && b.deadline == null) return -1;
  }
  const order = column === "deadline" ? (a.deadline ?? 0) - (b.deadline ?? 0) :
    pinyin.compare(a[column], b[column]);
  return direction === "descending" ? -order : order;
}

export function compareTaskRowsByColumns(a, b, sortColumns) {
  for (const [column, direction] of sortColumns) {
    const order = compareTaskColumn(a, b, column, direction);
    if (order) return order;
  }
  return pinyin.compare(a.title, b.title);
}

export function compareTaskRows(a, b, column, direction) {
  return compareTaskRowsByColumns(a, b, [[column, direction]]);
}
