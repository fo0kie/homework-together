import { createAdapters } from "./adapters/registry.js";
import { createConfiguredAdapter } from "./adapters/configured.js";
import { readPage } from "./browser.js";
import { snapshotKey, syncPlatform } from "./sync.js";

export { rainRegions } from "./adapters/registry.js";

const manualTaskStatusPrefix = "task-status:";
const platformConfigsKey = "configured-platforms";
const platformProfilesKey = "built-in-platform-profiles";
const disconnectedPrefix = "platform-disconnected:";

const platformSessionKey = id => disconnectedPrefix + id;

async function isPlatformDisconnected(id) {
  const key = platformSessionKey(id);
  return (await chrome.storage.local.get(key))[key] === true;
}

export function onPlatformDisconnected(listener) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [key, change] of Object.entries(changes)) {
      if (key.startsWith(disconnectedPrefix) && change.newValue === true) listener(key.slice(disconnectedPrefix.length));
    }
  });
}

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

async function loadPlatformProfiles() {
  const saved = await chrome.storage.local.get(platformProfilesKey);
  return saved[platformProfilesKey] ?? {};
}

function describePlatform(adapter, profile = adapter) {
  return {
    id: adapter.id,
    configured: adapter.configured ?? false,
    name: profile.name || adapter.name,
    iconUrl: profile.iconUrl,
    iconDataUrl: profile.iconDataUrl,
    loginUrl: adapter.loginUrl || "",
    entryUrl: adapter.entryUrl,
    origins: connectionOrigins(adapter)
  };
}

export async function loadPlatformDetails(id) {
  const { rainRegion, rainSchoolIds } = await loadRainSettings();
  const adapter = createAdapters(rainRegion, rainSchoolIds?.[rainRegion]).find(item => item.id === id);
  if (adapter) {
    const [profiles, state] = await Promise.all([loadPlatformProfiles(), loadAdapterState(adapter)]);
    return { ...describePlatform(adapter, profiles[id]), defaultName: adapter.name, state };
  }
  const config = (await loadPlatformConfigs()).find(item => item.id === id);
  if (config) {
    const configured = createConfiguredAdapter(config);
    return { ...config, ...describePlatform(configured), state: await loadAdapterState(configured) };
  }
}

export async function savePlatformProfile(id, { name, iconUrl, iconDataUrl }) {
  const adapter = createAdapters().find(item => item.id === id);
  if (!adapter) throw new Error("找不到该内置平台。");
  await navigator.locks.request(platformProfilesKey, async () => {
    const profiles = await loadPlatformProfiles();
    if (name === adapter.name && !iconUrl && !iconDataUrl) delete profiles[id];
    else profiles[id] = { name, iconUrl, iconDataUrl };
    await chrome.storage.local.set({ [platformProfilesKey]: profiles });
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

export function storeManualTaskStatus(task, status) {
  return navigator.locks.request(platformSessionKey(task.platform), async () => {
    if (await isPlatformDisconnected(task.platform)) return false;
    const key = manualTaskStatusPrefix + task.id;
    if (status === null) await chrome.storage.local.remove(key);
    else await chrome.storage.local.set({ [key]: status });
    return true;
  });
}

export function loadRainSettings() {
  return chrome.storage.local.get(["rainRegion", "rainSchoolIds"]);
}

export function storeRainSettings(region, schoolIds) {
  return chrome.storage.local.set({ rainRegion: region, rainSchoolIds: schoolIds });
}

// Request all sites together, but keep reading existing installations with only basic access.
function connectionOrigins(adapter) {
  return adapter.courseTasks ? [...adapter.origins, ...adapter.courseTasks.origins] : adapter.origins;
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

async function loadAdapterState(adapter) {
  const [state, extra] = await Promise.all([
    loadPlatformState(adapter),
    adapter.courseTasks && loadPlatformState(adapter.courseTasks)
  ]);
  if (await isPlatformDisconnected(adapter.id)) return { connected: false };
  const snapshot = includeCourseTasks(state.snapshot, extra?.connected ? extra.snapshot : null);
  return { ...state, snapshot, needsCourseTaskAccess: Boolean(state.connected && extra && !extra.connected) };
}

async function refreshCourseTasks(adapter) {
  if (adapter && await chrome.permissions.contains(siteAccess(adapter))) {
    return syncPlatform(adapter, { readPage }, chrome.storage.local);
  }
}

async function disconnectPlatform(id) {
  const key = platformSessionKey(id);
  // A sync or manual edit in another dashboard must finish before we remove its data.
  await navigator.locks.request(key, async () => {
    const saved = await chrome.storage.local.get(null);
    const snapshots = Object.keys(saved).filter(name => name.startsWith(`tasks:${id}:`));
    const manualKeys = new Set(Object.keys(saved).filter(name => name.startsWith(`${manualTaskStatusPrefix}${id}:`)));
    for (const snapshot of snapshots) {
      for (const task of saved[snapshot]?.tasks ?? []) manualKeys.add(manualTaskStatusPrefix + task.id);
    }
    await chrome.storage.local.remove([...snapshots, ...manualKeys]);
    await chrome.storage.local.set({ [key]: true });
  });
}

export function refreshDue(snapshot, minutes) {
  const last = snapshot?.lastRefreshAt ?? snapshot?.lastSuccessAt;
  const elapsed = Date.now() - last;
  return !minutes || !last || elapsed < 0 || elapsed >= minutes * 60000;
}

export async function createPlatforms(rainRegion, schoolId) {
  const builtIn = createAdapters(rainRegion, schoolId);
  const [configs, profiles] = await Promise.all([loadPlatformConfigs(), loadPlatformProfiles()]);
  const configured = configs
    .filter(config => !builtIn.some(adapter => adapter.id === config.id))
    .map(createConfiguredAdapter);
  return [...builtIn, ...configured].map(adapter => ({
    ...describePlatform(adapter, adapter.configured ? adapter : profiles[adapter.id]),
    taskPage: task => adapter.taskPage?.(task) ?? task.url,
    loadState: () => loadAdapterState(adapter),
    async requestAccess() {
      if (!await chrome.permissions.request({ origins: connectionOrigins(adapter) })) return false;
      const key = platformSessionKey(adapter.id);
      await navigator.locks.request(key, () => chrome.storage.local.remove(key));
      return true;
    },
    courseTaskOrigins: adapter.courseTasks?.origins,
    requestCourseTaskAccess: adapter.courseTasks ? () => chrome.permissions.request(siteAccess(adapter.courseTasks)) : null,
    openSite: () => chrome.tabs.create({ url: adapter.loginUrl || adapter.entryUrl }),
    disconnect: () => disconnectPlatform(adapter.id),
    refresh: minutes => navigator.locks.request(platformSessionKey(adapter.id), async () => {
      if (await isPlatformDisconnected(adapter.id)) return;
      // Another window may have completed a refresh while we waited for the lock.
      if (minutes) {
        const key = snapshotKey(adapter);
        const latest = (await chrome.storage.local.get(key))[key];
        if (!refreshDue(latest, minutes)) return (await loadAdapterState(adapter)).snapshot;
      }
      const [snapshot, extra] = await Promise.all([
        syncPlatform(adapter, { readPage }, chrome.storage.local),
        refreshCourseTasks(adapter.courseTasks)
      ]);
      return includeCourseTasks(snapshot, extra);
    })
  }));
}
