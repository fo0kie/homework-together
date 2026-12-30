import { loadPlatformConfigs } from "./adapters/configured.js";
import { compileSource } from "./rule-compiler.js";
import { fieldPlatforms, taskFields } from "./task-fields.js";
import { applyManualTaskStatus, isOverdue } from "./task.js";

function percent(count, total) {
  if (Number.isFinite(count) && count >= 0 && Number.isFinite(total) && total > 0) {
    return count * 100 / total;
  }
}

function calculated(label, type, description, example, read) {
  return { label, type, description, example, read };
}

const derived = {
  overdue: calculated("已逾期", "boolean", "根据当前时间和截止信息判断是否已逾期。缺少可靠依据时未知。", true,
    (task, now) => isOverdue(task, now) ? true : task.dueAt != null ? false : undefined),
  overdueDays: calculated("逾期天数", "number", "只在任务有精确截止时间且已逾期时可用。", 2,
    (task, now) => task.dueAt != null && task.dueAt < now ? (now - task.dueAt) / 86400000 : undefined),
  remainingHours: calculated("距截止小时数", "number", "只在任务有精确截止时间且尚未逾期时可用。", 12,
    (task, now) => task.dueAt != null && task.dueAt >= now ? (task.dueAt - now) / 3600000 : undefined),
  pta_answerRate: calculated("答题率", "number", "题目集中已作答的比例，不反映答案正确与否。", 80,
    ({ facts }) => percent(facts?.pta_answeredCount, facts?.pta_totalCount)),
  pta_scoreRate: calculated("得分率", "number", "个人得分占试卷满分的比例。成绩隐藏或满分无效时未知。", 75,
    ({ facts }) => percent(facts?.pta_score, facts?.pta_maxScore)),
  yuketang_completionRate: calculated("完成率", "number", "章节任务的完成比例。未匹配到有效章节进度时未知。", 80,
    ({ facts }) => percent(facts?.yuketang_completedCount, facts?.yuketang_totalCount))
};

export function ruleFields(platform) {
  const fields = taskFields(platform);
  for (const [key, { label, type, description, example }] of Object.entries(derived)) {
    if (!key.includes("_") || key.startsWith(platform + "_")) {
      fields.push({ key, label, type, description, example, source: "derived", nullable: true });
    }
  }
  return fields.map(field => {
    const name = field.key.replace(/^facts\./, "");
    return { ...field, name, platform: name.startsWith(platform + "_") ? platform : undefined };
  });
}

function fieldReader(field) {
  if (Object.hasOwn(derived, field)) return derived[field].read;
  if (field === "defaultStatus") return task => task.defaultStatus ?? task.status;
  if (field.startsWith("facts.")) {
    const key = field.slice(6);
    return task => task.facts?.[key];
  }
  return task => task[field];
}

export function compileText(source, file = "user.ht", customPlatforms = []) {
  const fields = new Map();
  for (const platform of [...fieldPlatforms, ...customPlatforms]) {
    for (const { key, name, type, platform: owner } of ruleFields(platform)) {
      const get = fieldReader(key);
      const read = owner ? (task, now) => task.platform === owner ? get(task, now) : undefined : get;
      fields.set(name, { type: type === "timestamp" ? "number" : type, platform: owner, read });
    }
  }
  return compileSource(source, file, fields);
}

// Compute the baseline once per evaluation. Never write rule results into the snapshot.
export function classifyTask(original, { builtin, user } = {}, manualStatus, now = Date.now()) {
  const base = builtin?.(original, now);
  const defaultStatus = base && base.action !== "default" && base.action !== "hide"
    ? base.action : original.defaultStatus ?? original.status;
  const baseline = defaultStatus === original.status && (original.defaultStatus ?? original.status) === defaultStatus
    ? original : { ...original, status: defaultStatus, defaultStatus };

  const manual = applyManualTaskStatus(baseline, manualStatus);
  if (manual !== baseline) {
    return { baseline, task: baseline, resolved: manual, hidden: false, overdue: isOverdue(manual, now) };
  }

  const override = user?.(baseline, now);
  const useDefault = !override || override.action === "default";
  const hidden = (useDefault ? base : override)?.action === "hide";
  const task = useDefault || hidden || override.action === defaultStatus
    ? baseline : { ...baseline, defaultStatus, status: override.action };
  const resolved = task === baseline ? task : applyManualTaskStatus(task, manualStatus);
  return { baseline, task, resolved, hidden, matchedRule: override?.name ?? base?.name, overdue: isOverdue(resolved, now) };
}

async function loadFile(file, platforms) {
  try {
    const response = await fetch(chrome.runtime.getURL("backend/" + file), { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const compiled = compileText(await response.text(), file, platforms);
    for (const { line, column, code, message } of compiled.diagnostics) {
      const log = code.startsWith("E") ? console.error : console.warn;
      log(file + ":" + line + ":" + column, code, message);
    }
    return compiled.run;
  } catch (error) {
    console.error(file + " 未加载，跳过该文件。", error);
  }
}

let files;
export function loadRules() {
  files ??= (async () => {
    const platforms = (await loadPlatformConfigs()).map(config => config.id);
    const [user, builtin] = await Promise.all(["user.ht", "builtin.ht"].map(file => loadFile(file, platforms)));
    return { user, builtin };
  })();
  return files;
}
