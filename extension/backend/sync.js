export function snapshotKey(adapter) {
  return "tasks:" + adapter.id + ":" + new URL(adapter.entryUrl).hostname;
}

export async function syncPlatform(adapter, context, storage) {
  const key = snapshotKey(adapter);
  const previous = (await storage.get(key))[key] ?? { tasks: [], lastSuccessAt: null };
  let snapshot;
  try {
    const result = await adapter.readAll(context);
    snapshot = {
      ...previous,
      status: result.status,
      message: result.message || ""
    };
    if (result.status === "ok") {
      const tasks = new Map();
      for (const row of result.rows) {
        const task = adapter.normalize(row);
        tasks.set(task.id, task);
      }
      snapshot.tasks = [...tasks.values()];
      snapshot.lastSuccessAt = Date.now();
    }
  } catch (error) {
    snapshot = { ...previous, status: "error", message: error.message || "读取平台失败" };
  }
  snapshot.lastRefreshAt = Date.now();
  await storage.set({ [key]: snapshot });
  return snapshot;
}
