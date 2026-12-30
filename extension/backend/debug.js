// Import on demand from the dashboard console. Never call refresh() or request permissions.
import { fieldPlatforms } from "./task-fields.js";
import { suggestName } from "./rule-compiler.js";
import { classifyTask, compileText, loadRules, ruleFields } from "./task-rules.js";
import { createAdapters } from "./adapters/registry.js";
import { createConfiguredAdapter } from "./adapters/configured.js";
import { readPage } from "./browser.js";
import { createPlatforms, loadManualTaskStatuses, loadPlatformConfigs, loadPlatformDetails, loadRainSettings } from "./platforms.js";
import { isPending } from "./task.js";

export async function compile(source) {
  const ids = (await loadPlatformConfigs()).map(item => item.id);
  const result = compileText(source, "preview.ht", ids);
  if (result.diagnostics.length) console.table(result.diagnostics);
  return result;
}

export async function fields(id) {
  await details(id);
  return ruleFields(id).map(({ key, name, label, type }) => ({ key, name, label, type }));
}

async function variables(id) {
  const ids = [...fieldPlatforms, ...(await loadPlatformConfigs()).map(item => item.id)];
  if (id !== undefined && !ids.includes(id)) {
    throw new Error("未知平台 " + id + "，可用平台有 " + ids.join(", "));
  }
  const entries = new Map();
  for (const platform of id === undefined ? ids : [id]) {
    for (const field of ruleFields(platform)) entries.set(field.name, field);
  }
  return entries;
}

export async function vars(id) {
  const groups = { common: [] };
  for (const { platform = "common", name } of (await variables(id)).values()) {
    if (!Object.hasOwn(groups, platform)) groups[platform] = [];
    groups[platform].push(name);
  }
  return groups;
}

export async function describe(name) {
  const entries = await variables();
  if (typeof name !== "string" || !name) throw new Error("请输入变量名，例如 pta_score。");
  if (!entries.has(name)) {
    const similar = suggestName(name, entries.keys());
    throw new Error("未知变量 " + name + (similar ? "，是否想查询 " + similar + "？" : "，请用 await ht.vars() 查看变量名。"));
  }
  const { key, platform = "common", ...info } = entries.get(name);
  return structuredClone({ name, platform, ...info });
}

export function help() {
  console.table([
    { 命令: 'await ht.compile("return default")', 用途: "试编译规则，查看语法树和诊断，不保存" },
    { 命令: "ht.help()", 用途: "查看命令帮助" },
    { 命令: "await ht.platforms()", 用途: "列出平台名称和标识" },
    { 命令: "await ht.vars()", 用途: '按平台列出变量名，可用 await ht.vars("pta") 只看通用和 PTA 变量' },
    { 命令: 'await ht.describe("pta_scoreRate")', 用途: "查询变量含义、类型、来源、示例及可用枚举" },
    { 命令: 'await ht.fields("pta")', 用途: "列出平台可用于分类的字段和类型" },
    { 命令: 'await ht.cache("pta")', 用途: "查看本地缓存，不访问平台" },
    { 命令: 'await ht.inspect("pta")', 用途: "一次读取，查看诊断、任务和待办" },
    { 命令: 'await ht.read("pta")', 用途: "查看适配器原始结果" },
    { 命令: 'await ht.tasks("pta")', 用途: "查看标准化、去重后的任务" },
    { 命令: 'await ht.pending("pta")', 用途: "查看应用规则和手动标记后的待办" }
  ]);
  console.log('可将 "pta" 换成其他平台标识。inspect、read、tasks、pending 每次都会重新读取平台，不写入同步缓存。');
}

export async function platforms() {
  const { rainRegion, rainSchoolIds } = await loadRainSettings();
  return (await createPlatforms(rainRegion, rainSchoolIds?.[rainRegion])).map(({ id, name }) => ({ id, name }));
}

async function details(id) {
  const platform = await loadPlatformDetails(id);
  if (!platform) throw new Error("未知平台 " + id + "，请用 await ht.platforms() 查看平台标识。");
  return platform;
}

export async function cache(id) {
  return (await details(id)).state.snapshot;
}

async function diagnose(id, normalize) {
  const platform = await details(id);
  const { connected, needsCourseTaskAccess } = platform.state;
  if (!connected) return { status: "not_connected", message: "请先在平台管理中连接 " + platform.name };
  const { rainRegion, rainSchoolIds } = await loadRainSettings();
  const adapter = platform.configured ? createConfiguredAdapter(platform)
    : createAdapters(rainRegion, rainSchoolIds?.[rainRegion]).find(item => item.id === id);
  const rows = [];
  const unique = new Map();
  const warnings = [];
  if (needsCourseTaskAccess) warnings.push("未授权课程任务，仅检查基础任务。");
  const sources = [adapter];
  if (adapter.courseTasks && !needsCourseTaskAccess) sources.push(adapter.courseTasks);
  async function tracePage(...args) {
    try {
      const result = await readPage(...args);
      if (result.status !== "ok") warnings.push(result.message || result.status);
      return result;
    } catch (error) {
      warnings.push(error.message);
      throw error;
    }
  }
  try {
    for (const source of sources) {
      const result = await source.readAll({ readPage: tracePage });
      if (result.status !== "ok") return { ...result, warnings };
      for (const row of result.rows) {
        rows.push(row);
        if (!normalize) continue;
        const task = source.normalize(row);
        unique.set(task.id, task);
      }
    }
    return { status: "ok", rows, warnings, ...(normalize && { tasks: [...unique.values()] }) };
  } catch (error) {
    return { status: "error", message: error.message, warnings };
  }
}

export function read(id) {
  return diagnose(id, false);
}

async function classified(id) {
  const result = await diagnose(id, true);
  if (result.status !== "ok") return result;
  const [manual, rules] = await Promise.all([loadManualTaskStatuses(), loadRules()]);
  const now = Date.now();
  const tasks = [];
  const pending = [];
  for (const item of result.tasks) {
    const { baseline, hidden, resolved } = classifyTask(item, rules, manual.get(item.id), now);
    tasks.push(baseline);
    if (!hidden && isPending(resolved)) pending.push(resolved);
  }
  return { ...result, tasks, pending };
}

async function checked(id) {
  const result = await classified(id);
  if (result.status !== "ok") throw new Error(result.message || result.status);
  for (const warning of result.warnings) console.warn(warning);
  return result;
}

export async function tasks(id) {
  return (await checked(id)).tasks;
}

export async function pending(id) {
  return (await checked(id)).pending;
}

export async function inspect(id) {
  const start = performance.now();
  const result = await classified(id);
  if (result.status !== "ok") {
    console.warn(id, result.status, result.message);
    return result;
  }
  const elapsedMs = Math.round(performance.now() - start);
  console.group(id + " 诊断 · " + elapsedMs + " ms");
  for (const warning of result.warnings) console.warn(warning);
  console.log("原始任务", result.rows.length, "去重后", result.tasks.length, "应用规则和手动标记后待办", result.pending.length);
  console.table(result.tasks, ["title", "course", "status", "answeredCount", "totalCount", "score", "maxScore"]);
  console.groupEnd();
  return { ...result, elapsedMs };
}
