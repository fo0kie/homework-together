import { createAdapters } from "./adapters/registry.js";
import { createConfiguredAdapter } from "./adapters/configured.js";
import { readPage } from "./browser.js";
import { snapshotKey, syncPlatform } from "./sync.js";

export { rainRegions } from "./adapters/registry.js";

const manualTaskStatusPrefix = "task-status:";
const platformConfigsKey = "configured-platforms";

export async function loadPlatformConfigs() {
  const saved = await chrome.storage.local.get(platformConfigsKey);
  return saved[platformConfigsKey] ?? [];
}

export async function savePlatformConfig(config, editing = false) {
  if (createAdapters().some(adapter => adapter.id === config.id)) {
    throw new Error("这个标识已被内置平台使用，请填写不同的标识。");
  }
  // Serialize updates across extension tabs so two submissions keep both configurations.
  await navigator.locks.request(platformConfigsKey, async () => {
    const configs = await loadPlatformConfigs();
    const index = configs.findIndex(item => item.id === config.id);
    if (editing && index < 0) throw new Error("找不到该平台配置，请返回看板。");
    if (!editing && index >= 0) throw new Error("这个平台标识已存在，可从看板编辑接入。");
    if (editing) configs[index] = config;
    else configs.push(config);
    await chrome.storage.local.set({ [platformConfigsKey]: configs });
  });
}

export async function loadManualTaskStatuses() {
  const saved = await chrome.storage.local.get(null);
  const statuses = new Map();
  for (const [key, status] of Object.entries(saved)) {
    if (key.startsWith(manualTaskStatusPrefix)) {
      statuses.set(key.slice(manualTaskStatusPrefix.length), status);
    }
  }
  return statuses;
}

export function storeManualTaskStatus(taskId, status) {
  const key = manualTaskStatusPrefix + taskId;
  if (status === null) return chrome.storage.local.remove(key);
  return chrome.storage.local.set({ [key]: status });
}

export function loadRainSettings() {
  return chrome.storage.local.get(["rainRegion", "rainSchoolIds"]);
}

export function storeRainSettings(region, schoolIds) {
  return chrome.storage.local.set({ rainRegion: region, rainSchoolIds: schoolIds });
}

const siteAccess = adapter => ({ origins: adapter.origins });

async function loadPlatformState(adapter) {
  const key = snapshotKey(adapter);
  const [saved, connected] = await Promise.all([
    chrome.storage.local.get(key),
    chrome.permissions.contains(siteAccess(adapter))
  ]);
  return { snapshot: saved[key], connected };
}

function includeCourseTasks(snapshot, extra) {
  if (!extra) return snapshot;
  return {
    ...snapshot,
    tasks: [...(snapshot?.tasks ?? []), ...(extra.tasks ?? [])],
    courseTasksMessage: extra.status === "ok" ? "" : "课程任务：" + (extra.message || "同步失败。")
  };
}

async function refreshCourseTasks(adapter) {
  if (adapter && await chrome.permissions.contains(siteAccess(adapter))) {
    return syncPlatform(adapter, { readPage }, chrome.storage.local);
  }
}

export async function createPlatforms(rainRegion, schoolId) {
  const builtIn = createAdapters(rainRegion, schoolId);
  const configured = (await loadPlatformConfigs())
    .filter(config => !builtIn.some(adapter => adapter.id === config.id))
    .map(createConfiguredAdapter);
  return [...builtIn, ...configured].map(adapter => ({
    id: adapter.id,
    name: adapter.name,
    configured: adapter.configured ?? false,
    iconUrl: adapter.iconUrl,
    iconDataUrl: adapter.iconDataUrl,
    loginUrl: adapter.loginUrl,
    entryUrl: adapter.entryUrl,
    taskPage: task => adapter.taskPage?.(task) ?? task.url,
    async loadState() {
      const [state, extra] = await Promise.all([
        loadPlatformState(adapter),
        adapter.courseTasks && loadPlatformState(adapter.courseTasks)
      ]);
      const courseTasksEnabled = Boolean(extra?.connected);
      const snapshot = includeCourseTasks(state.snapshot, courseTasksEnabled ? extra.snapshot : null);
      return { ...state, snapshot, courseTasksEnabled };
    },
    requestAccess: () => chrome.permissions.request(siteAccess(adapter)),
    requestCourseTaskAccess: adapter.courseTasks ? () => chrome.permissions.request(siteAccess(adapter.courseTasks)) : null,
    openSite: () => chrome.tabs.create({ url: adapter.loginUrl || adapter.entryUrl }),
    async refresh() {
      const [snapshot, extra] = await Promise.all([
        syncPlatform(adapter, { readPage }, chrome.storage.local),
        refreshCourseTasks(adapter.courseTasks)
      ]);
      return includeCourseTasks(snapshot, extra);
    }
  }));
}
