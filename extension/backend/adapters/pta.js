import { exactDeadline, normalizeTask } from "../task.js";

const origin = "https://pintia.cn";
const entryUrl = origin + "/problem-sets/all";
const activeUrl = origin + "/problem-sets/active";

// Executed in an isolated tab. Only follow pagination and the score tab.
export async function readPtaPage(view) {
  const partial = message => ({ status: "partial", message });
  const compact = element => element.innerText.replace(/\s+/g, " ").trim();
  async function waitFor(read) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  const login = () => /^(登录|账号登录|手机号登录)$/m.test(document.body.innerText);
  const ready = await waitFor(() => login() || (view === "list"
    ? /共\s*\d+\s*条数据|暂无(?:活跃)?题目集/.test(document.body.innerText)
    : document.body.innerText.includes("答题信息")));
  if (login()) return { status: "login_required", message: "请登录 PTA 后刷新。" };
  if (!ready) return partial("PTA 页面未完整加载。");

  if (view === "list") {
    const text = document.body.innerText;
    const total = Number(text.match(/共\s*(\d+)\s*条数据/)?.[1] ?? 0);
    if (!total && document.querySelector('a[href*="/problem-sets/"][href*="/exam"]')) {
      return partial("PTA 题目集数量与页面不一致。");
    }
    const sets = new Map();
    while (sets.size < total) {
      const cards = await waitFor(() => {
        const links = [...document.querySelectorAll("a[href]")].filter(link =>
          link.origin === "https://pintia.cn" && /^\/problem-sets\/\d+\/exam\/?$/.test(link.pathname));
        if (links.length && links.every(link => !sets.has(link.pathname.split("/")[2]))) return links;
      });
      if (!cards) return partial("PTA 题目集分页未完整加载。");
      for (const card of cards) {
        const sourceId = card.pathname.split("/")[2];
        const value = compact(card);
        const titleLine = card.innerText.trim().split("\n")[0].trim();
        const title = titleLine.split(/\s+(?:开放|关闭|来源用户组|未开考|已开考|已开放|未开放|已关闭|长期开放|永久开放)/)[0];
        const group = value.match(/来源用户组\s*[:：]\s*(.*?)(?:[（(](?:班级|邀请)[）)]|\s+(?:已开考|未开考|已开放|未开放|已关闭)|$)/);
        const deadline = value.match(/关闭\s*[:：]?\s*((?:\d{4}-)?\d{1,2}-\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)/)?.[1];
        if (!title || sets.has(sourceId)) return partial("PTA 题目集缺少标题或重复。");
        const labels = value.slice(title.length);
        sets.set(sourceId, {
          sourceId, title, course: group?.[1].trim() || "PTA 其他题目集", deadline,
          rawStatus: labels.match(/已开考|未开考|未开放|已开放|已关闭/)?.[0],
          started: labels.includes("已开考"), closed: labels.includes("已关闭"),
          unstarted: /未开考|未开放/.test(labels)
        });
      }
      if (sets.size < total) {
        const next = [...document.querySelectorAll('button, a, [role="button"], [title="下一页"]')]
          .find(el => [compact(el), el.title, el.getAttribute("aria-label")].includes("下一页"));
        if (!next) return partial("PTA 题目集列表不完整。");
        next.click();
      }
    }
    if (sets.size !== total) return partial("PTA 题目集数量不一致。");
    return { status: "ok", sets: [...sets.values()] };
  }

  const info = compact(document.body);
  const deadline = info.match(/答题结束时间\s*(\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)/)?.[1];
  const rawStatus = info.match(/答题信息\s*(已结束|已交卷|答题中|未开始)/)?.[1];
  const ended = rawStatus === "已结束" || rawStatus === "已交卷";
  const requiresSubmit = /必须手动交卷|待交卷|请手动交卷/.test(info);
  const result = { status: "ok", deadline, rawStatus, ended: rawStatus ? ended : undefined, requiresSubmit };
  function tableRows(label) {
    const table = [...document.querySelectorAll("table")].find(el => compact(el).includes(label));
    return table && [...table.rows].map(row => [...row.cells].map(compact));
  }
  if (!ended) {
    const progress = await waitFor(() => {
      const rows = tableRows("总题数")?.filter(row => row[0] !== "题型" && row[0] !== "总计");
      return rows?.length && rows;
    });
    if (progress?.length && progress.every(row => /^\d+$/.test(row[2]) && /^\d+$/.test(row[3]) && +row[2] <= +row[3])) {
      result.answeredCount = progress.reduce((sum, row) => sum + Number(row[2]), 0);
      result.totalCount = progress.reduce((sum, row) => sum + Number(row[3]), 0);
    }
    const scoreTab = [...document.querySelectorAll('a, [role="tab"], button, span, div')]
      .find(el => el.textContent.trim() === "得分详情" && el.getClientRects().length);
    if (!scoreTab) return result;
    scoreTab.click();
  }
  const total = await waitFor(() => tableRows("考生得分")?.find(row => row.includes("总计")));
  const scores = total?.slice(total.indexOf("总计") + 1).filter(Boolean);
  if (scores?.length === 2 && scores.every(value => /^\d+(?:\.\d+)?$/.test(value))) {
    [result.score, result.maxScore] = scores.map(Number);
  }
  return result;
}

export const ptaAdapter = {
  id: "pta",
  name: "PTA",
  entryUrl,
  origins: [origin + "/*"],
  async readAll({ readPage }) {
    const list = await readPage(entryUrl, readPtaPage, ["list"]);
    if (list.status !== "ok") return list;

    // The all-sets list can omit the personal start flag. Join by string ID, never by title.
    let active = new Map();
    if (list.sets.some(set => !set.closed && !set.started && !set.unstarted)) {
      const extra = await readPage(activeUrl, readPtaPage, ["list"]);
      if (extra.status !== "ok") return extra;
      active = new Map(extra.sets.map(set => [set.sourceId, set]));
    }

    const rows = [];
    const year = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
    for (const set of list.sets) {
      if (set.closed) continue;
      const flag = active.get(set.sourceId) ?? set;
      const url = origin + "/problem-sets/" + set.sourceId + "/exam";
      let detail = {};
      if (flag.started) {
        const response = await readPage(url + "/overview", readPtaPage, ["overview"])
          .catch(() => ({ status: "partial" }));
        if (response.status === "login_required" || response.status === "not_connected") return response;
        if (response.status === "ok") detail = response;
      }
      // PTA omits the year for dates in the current calendar year (Beijing time).
      const closing = /^\d{1,2}-/.test(set.deadline) ? year + "-" + set.deadline : set.deadline;
      const closesAt = exactDeadline(closing);
      const personalDueAt = exactDeadline(detail.deadline);
      const times = [closesAt, personalDueAt].filter(Number.isFinite);
      const { answeredCount, totalCount, score, maxScore } = detail;
      rows.push({
        courseId: "sets", sourceId: set.sourceId, course: set.course, title: set.title,
        kind: "homework", url, deadline: times.length ? Math.min(...times) : null,
        rawStatus: detail.rawStatus ?? flag.rawStatus ?? set.rawStatus,
        started: flag.started ? true : flag.unstarted ? false : undefined,
        ended: detail.ended, requiresSubmit: detail.requiresSubmit, closesAt, personalDueAt,
        status: "unknown", answeredCount, totalCount, score, maxScore
      });
    }
    return { status: "ok", rows };
  },
  normalize(row) {
    const task = normalizeTask("pta", { ...row, entryUrl });
    for (const key of ["answeredCount", "totalCount", "score", "maxScore"]) {
      if (Number.isFinite(row[key])) task[key] = row[key];
    }
    return task;
  }
};
