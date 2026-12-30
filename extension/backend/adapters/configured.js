import { normalizeTask } from "../task.js";

export const platformConfigsKey = "configured-platforms";

export async function loadPlatformConfigs() {
  const saved = await chrome.storage.local.get(platformConfigsKey);
  return saved[platformConfigsKey] ?? [];
}

async function readConfiguredPage(config, origin) {
  const { selectors, taskIdAttribute, kind } = config;

  function match(row, selector) {
    if (!selector) return null;
    return row.matches(selector) ? row : row.querySelector(selector);
  }

  function text(row, selector) {
    return match(row, selector)?.textContent.trim() || "";
  }

  function read() {
    if (location.origin !== origin || (selectors.login && document.querySelector(selectors.login))) {
      return { status: "login_required", message: "请在平台官网登录后重新刷新。" };
    }

    const items = document.querySelectorAll(selectors.rows);
    if (items.length === 0) {
      if (selectors.empty && document.querySelector(selectors.empty)) return { status: "ok", rows: [] };
      return { status: "partial", message: "未找到任务条目，请检查登录状态和任务条目选择器。" };
    }

    const rows = [];
    const ids = new Set();
    for (const item of items) {
      const title = text(item, selectors.title);
      const link = match(item, selectors.link);
      const href = link?.getAttribute("href")?.trim();
      const url = href && href !== "#" && URL.canParse(href, document.baseURI)
        ? new URL(href, document.baseURI) : null;
      if (!title || !url || url.origin !== origin || url.username || url.password) {
        return { status: "partial", message: "有任务缺少标题或同站 HTTPS 链接，请检查字段选择器。" };
      }

      const course = text(item, selectors.course);
      const sourceId = taskIdAttribute ? item.getAttribute(taskIdAttribute)?.trim() : url.href;
      const key = JSON.stringify([course, sourceId]);
      if (!sourceId || ids.has(key)) {
        return { status: "partial", message: "有任务标识缺失或重复，请检查任务标识属性。" };
      }
      ids.add(key);

      const deadline = match(item, selectors.deadline);
      rows.push({
        sourceId, courseId: course, course, title, kind,
        rawStatus: text(item, selectors.status),
        deadline: deadline?.getAttribute("datetime"),
        deadlineText: deadline?.textContent.trim(),
        url: url.href
      });
    }
    return { status: "ok", rows };
  }

  // Give pages that load the task list after navigation a short window to render it.
  let result = read();
  for (let attempt = 0; result.status === "partial" && attempt < 20; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    result = read();
  }
  return result;
}

export function createConfiguredAdapter(config) {
  const { id, name, entryUrl, loginUrl, iconUrl, iconDataUrl, selectors, taskIdAttribute, kind } = config;
  const origin = new URL(entryUrl).origin;
  return {
    id, name, entryUrl, loginUrl, iconUrl, iconDataUrl,
    origins: [origin + "/*"],
    configured: true,
    readAll({ readPage }) {
      return readPage(entryUrl, readConfiguredPage, [{ selectors, taskIdAttribute, kind }, origin]);
    },
    normalize(row) {
      return normalizeTask(id, { ...row, entryUrl });
    }
  };
}
