// Import on demand from the dashboard console. Never call refresh() or request permissions.
import { createAdapters } from "./adapters/registry.js";
import { createConfiguredAdapter } from "./adapters/configured.js";
import { readPage } from "./browser.js";
import { createPlatforms, loadManualTaskStatuses, loadPlatformDetails, loadRainSettings } from "./platforms.js";
import { applyManualTaskStatus, isPending } from "./task.js";

export function help() {
  console.table([
    { 命令: "ht.help()", 用途: "查看命令帮助" },
    { 命令: "await ht.platforms()", 用途: "列出平台名称和标识" },
    { 命令: 'await ht.cache("pta")', 用途: "查看本地缓存，不访问平台" },
    { 命令: 'await ht.inspect("pta")', 用途: "一次读取，查看诊断、任务和待办" },
    { 命令: 'await ht.read("pta")', 用途: "查看适配器原始结果" },
    { 命令: 'await ht.tasks("pta")', 用途: "查看标准化、去重后的任务" },
    { 命令: 'await ht.pending("pta")', 用途: "查看应用手动标记后的待办" }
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

export async function tasks(id) {
  const result = await diagnose(id, true);
  if (result.status !== "ok") throw new Error(result.message || result.status);
  for (const warning of result.warnings) console.warn(warning);
  return result.tasks;
}

async function pendingTasks(items) {
  const manual = await loadManualTaskStatuses();
  return items.map(task => applyManualTaskStatus(task, manual.get(task.id))).filter(isPending);
}

export async function pending(id) {
  return pendingTasks(await tasks(id));
}

export async function inspect(id) {
  const start = performance.now();
  const result = await diagnose(id, true);
  if (result.status !== "ok") {
    console.warn(id, result.status, result.message);
    return result;
  }
  const pending = await pendingTasks(result.tasks);
  const elapsedMs = Math.round(performance.now() - start);
  console.group(id + " 诊断 · " + elapsedMs + " ms");
  for (const warning of result.warnings) console.warn(warning);
  console.log("原始任务", result.rows.length, "去重后", result.tasks.length, "应用手动标记后待办", pending.length);
  console.table(result.tasks, ["title", "course", "status", "answeredCount", "totalCount", "score", "maxScore"]);
  console.groupEnd();
  return { ...result, pending, elapsedMs };
}
