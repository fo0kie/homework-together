import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { classifyTask, compileText } from "../extension/backend/task-rules.js";
import { ptaAdapter } from "../extension/backend/adapters/pta.js";
import { syncPlatform } from "../extension/backend/sync.js";
import { chromePath, openDashboard } from "./dashboard-browser.mjs";

const builtin = compileText(await readFile(new URL("../extension/backend/builtin.ht", import.meta.url), "utf8"), "builtin.ht").run;
const set = { sourceId: "2099000000000000001", title: "练习", started: true, deadline: "2026-12-31 11:10" };
const full = { status: "ok", answeredCount: 5, totalCount: 5, score: 85, maxScore: 85 };

test("PTA uses personal deadlines, actual full marks, progress and submission requirements", async () => {
  for (const [changes, expected] of [
    [{}, "done"], [{ score: 0 }, "unknown"], [{ score: 75 }, "unknown"],
    [{ score: null, maxScore: null }, "unknown"], [{ score: 0, maxScore: 0 }, "unknown"],
    [{ answeredCount: 4 }, "todo"], [{ totalCount: 0 }, "unknown"],
    [{ requiresSubmit: true }, "todo"], [{ ended: true, score: 40 }, "submitted"]
  ]) {
    const result = await ptaAdapter.readAll({ readPage: async (_url, _reader, [view]) => view === "list"
      ? { status: "ok", sets: [set] }
      : { ...full, deadline: "2026/12/30 10:00:00", ...changes } });
    const { baseline: task } = classifyTask(ptaAdapter.normalize(result.rows[0]), { builtin });
    assert.equal(task.status, expected);
    assert.equal(task.defaultStatus, expected);
    assert.equal(task.facts.pta_score, task.score);
    assert.equal(task.facts.pta_personalDueAt, task.dueAt);
    assert.equal(task.facts.pta_closesAt, Date.parse("2026-12-31T11:10:00+08:00"));
    assert.equal(task.dueAt, Date.parse("2026-12-30T10:00:00+08:00"));
    assert.equal(task.url, "https://pintia.cn/problem-sets/" + set.sourceId + "/exam");
    assert.equal(task.score, changes.score === null ? undefined : changes.score ?? 85);
  }
});

test("PTA built-in rules preserve priorities, missing values, old caches and user overrides", async () => {
  const user = compileText("if defaultStatus == 'done':\n    return todo").run;
  const stop = compileText("return default").run;
  for (const [changes, expected] of [
    [{ ended: true, requiresSubmit: true }, "submitted"],
    [{ requiresSubmit: true }, "todo"],
    [{ answeredCount: 0, score: 0 }, "todo"],
    [{ answeredCount: 6 }, "unknown"],
    [{ answeredCount: undefined }, "unknown"],
    [{ totalCount: 0, answeredCount: 0 }, "unknown"],
    [{ score: 85, maxScore: undefined }, "unknown"],
    [{ score: 0, maxScore: 0 }, "unknown"],
    [{ score: 82.5, maxScore: 82.5 }, "done"]
  ]) {
    const { rows } = await ptaAdapter.readAll({ readPage: async (_url, _reader, [view]) =>
      view === "list" ? { status: "ok", sets: [set] } : { ...full, ...changes } });
    const item = ptaAdapter.normalize(rows[0]);
    assert.equal(item.defaultStatus, "unknown");
    assert.equal(classifyTask(item, { builtin }).resolved.status, expected);
    assert.equal(classifyTask(item, { user: stop, builtin }).resolved.status, expected);
    assert.equal(classifyTask(item, { user, builtin }).resolved.status, expected === "done" ? "todo" : expected);
    assert.equal(classifyTask(item, { builtin }, "done").resolved.status, expected === "unknown" ? "done" : expected);
  }
  const legacy = { platform: "pta", status: "done" };
  assert.equal(classifyTask(legacy, { builtin }).resolved, legacy);
});

test("PTA sync stores facts without executing rules and can reclassify one frozen snapshot", async () => {
  const readPage = async (_url, _reader, [view]) => view === "list" ? { status: "ok", sets: [set] } : full;
  const snapshot = await syncPlatform(ptaAdapter, { readPage }, { get: async () => ({}), set: async () => {} });
  const cached = Object.freeze(snapshot.tasks[0]);
  assert.equal(cached.status, "unknown");
  assert.equal(cached.facts.pta_score, 85);
  const user = compileText("if defaultStatus == 'done':\n    return todo").run;
  let calls = 0;
  const counted = (...args) => { calls++; return builtin(...args); };
  const result = classifyTask(cached, { builtin: counted, user });
  assert.equal(calls, 1);
  assert.equal(result.baseline.status, "done");
  assert.equal(result.resolved.status, "todo");
  assert.equal(result.resolved.defaultStatus, "done");
  assert.equal(classifyTask(cached, { builtin: compileText("return submitted").run, user }).resolved.status, "submitted");
  assert.equal(cached.defaultStatus, "unknown");
});

test("PTA keeps long-term practice, skips closed sets and never visits unstarted exams", async () => {
  const result = await ptaAdapter.readAll({ readPage: async url => {
    assert.equal(url, ptaAdapter.entryUrl);
    return { status: "ok", sets: [{ ...set, closed: true }, { ...set, started: false, unstarted: true, deadline: undefined }] };
  } });
  assert.equal(result.rows.length, 1);
  const task = ptaAdapter.normalize(result.rows[0]);
  assert.equal(task.dueAt, null);
  assert.equal(classifyTask(task, { builtin }).resolved.status, "todo");
});

const closed = { sourceId: "2099305220060672000", title: "历史练习", closed: true, rawStatus: "已关闭" };
const current = { sourceId: "2099305220060672001", title: "当前练习", closed: false, rawStatus: "已开放" };

test("PTA reads all first, joins active flags by exact ID, skips before details and stores only selected tasks", async () => {
  const requests = [];
  const readPage = async url => {
    requests.push(url);
    if (url.endsWith("/all")) return { status: "ok", sets: [closed, current] };
    if (url.endsWith("/active")) return { status: "ok", sets: [{ ...current, started: true }] };
    return { status: "ok", answeredCount: 5, totalCount: 5, score: 85, maxScore: 85 };
  };
  const result = await ptaAdapter.readAll({ readPage });
  assert.deepEqual(requests, ["https://pintia.cn/problem-sets/all", "https://pintia.cn/problem-sets/active",
    "https://pintia.cn/problem-sets/2099305220060672001/exam/overview"]);
  assert.equal(classifyTask(ptaAdapter.normalize(result.rows[0]), { builtin }).resolved.status, "done");
  const saved = {};
  const snapshot = await syncPlatform(ptaAdapter, { readPage }, {
    get: async () => saved, set: async items => Object.assign(saved, items)
  });
  assert.equal(snapshot.tasks.length, 1);
  assert.ok(!JSON.stringify(saved).includes(closed.title));
  const partial = await syncPlatform(ptaAdapter, { readPage: async url =>
    url.endsWith("/all") ? { status: "ok", sets: [current] } : { status: "partial" } },
  { get: async () => saved, set: async items => Object.assign(saved, items) });
  assert.deepEqual(partial.tasks, snapshot.tasks);
});

test("PTA keeps an unreadable exam and preserves the snapshot on incomplete lists or login loss", async () => {
  const saved = {};
  const storage = { get: async () => saved, set: async data => Object.assign(saved, data) };
  const sync = readPage => syncPlatform(ptaAdapter, { readPage }, storage);
  const list = { status: "ok", sets: [set] };
  const snapshot = await sync(async url => {
    if (url === ptaAdapter.entryUrl) return list;
    throw new Error("timeout");
  });
  assert.equal(snapshot.tasks[0].status, "unknown");
  const partial = await sync(async () => ({ status: "partial" }));
  assert.deepEqual(partial.tasks, snapshot.tasks);
  const login = await sync(async url => url === ptaAdapter.entryUrl ? list : { status: "login_required" });
  assert.equal(login.status, "login_required");
  assert.deepEqual(login.tasks, snapshot.tasks);
  assert.deepEqual((await sync(async () => ({ status: "ok", sets: [] }))).tasks, []);
});

test("PTA browser reader handles pagination, mixed question types, promotion links and score totals",
  { skip: !chromePath, timeout: 15000 }, async t => {
    const { navigate, waitFor, evaluate } = await openDashboard(t);
    await navigate();
    await waitFor(() => document.querySelector("#cards article") !== null);
    const tasks = await evaluate(async () => {
      const { ptaAdapter } = await import("./backend/adapters/pta.js");
      const result = await ptaAdapter.readAll({ readPage: async (url, reader, [view]) => {
        if (view === "list") {
          document.body.innerHTML = `
            <a href="https://activity.pintia.cn/22">活动</a>
            <a id="set" href="https://pintia.cn/problem-sets/100/exam">数组练习 开放 11-23 09:10 关闭 12-31 11:10 来源用户组: 数据结构（班级） 已开考 已开放</a>
            <button>下一页</button>共 2 条数据`;
          document.querySelector("button").onclick = () => {
            document.querySelector("#set").href = "https://pintia.cn/problem-sets/101/exam";
            document.querySelector("#set").textContent = "自主练习 长期开放 未开考";
          };
        } else {
          document.body.innerHTML = `
            答题信息 答题中 答题结束时间 2026/12/31 11:10:00
            <button>提前结束答题</button><a>得分详情</a>
            <table><tr><th>题型</th><th>进度</th><th>已作答</th><th>总题数</th></tr>
            <tr><td>单选题</td><td>100%</td><td>2</td><td>2</td></tr>
            <tr><td>编程题</td><td>100%</td><td>3</td><td>3</td></tr></table>`;
          document.querySelector("button").onclick = () => document.body.replaceChildren();
          document.querySelector("a").onclick = () => {
            document.querySelector("table").innerHTML = `
              <tr><th>考生得分</th><th>试卷/题目分值</th></tr>
              <tr><td colspan="4">总计</td><td>85</td><td>85</td><td></td></tr>
              <tr><td>题型小计</td><td>30</td><td>30</td></tr>`;
          };
        }
        return reader(view);
      } });
      const { classifyTask, loadRules } = await import("./backend/task-rules.js");
      const rules = await loadRules();
      return result.rows.map(row => classifyTask(ptaAdapter.normalize(row), rules).resolved);
    });
    assert.equal(tasks.length, 2);
    assert.equal(tasks[0].facts.pta_rawStatus, "答题中");
    assert.equal(tasks[0].facts.pta_ended, false);
    assert.equal(tasks[1].facts.pta_started, false);
    assert.equal(tasks[1].facts.pta_ended, undefined);
    assert.deepEqual([tasks[0].title, tasks[0].course, tasks[0].status], ["数组练习", "数据结构", "done"]);
    assert.deepEqual([tasks[0].answeredCount, tasks[0].totalCount, tasks[0].score, tasks[0].maxScore], [5, 5, 85, 85]);
    assert.deepEqual([tasks[1].title, tasks[1].course, tasks[1].dueAt], ["自主练习", "PTA 其他题目集", null]);
  });

test("PTA progress shows answered counts and scores independently across dashboard widths",
  { skip: !chromePath, timeout: 15000 }, async t => {
    const { navigate, waitFor, evaluate, resize } = await openDashboard(t);
    await navigate();
    await waitFor(() => document.querySelector("#cards article") !== null);
    const render = async (items, id = "pta") => evaluate(async (items, id) => {
      const { paintRows, taskRows } = await import("./frontend/task-list.js");
      const platform = { id, name: "PTA", taskPage: () => "https://pintia.cn/" };
      const tasks = items.map((item, i) => ({
        id: String(i), course: "26秋卓越学院课程实践教学班", title: "数据结构课程实践（查找和排序）",
        kind: "homework", status: "todo", dueAt: Date.now() + 172800000, ...item
      }));
      paintRows(taskRows(platform, { tasks }, new Map(), Date.now()), false);
      return [...document.querySelectorAll("#task-list tr")].map(row => [
        row.querySelector("progress")?.position ?? null,
        row.querySelector(".task-progress")?.textContent ?? null
      ]);
    }, items, id);
    assert.deepEqual(await render([
      { answeredCount: 3, totalCount: 5, score: 55, maxScore: 85 },
      { ...full, status: "unknown", score: 75 },
      { answeredCount: 8, totalCount: 10 }
    ]), [[0.6, "已答 3 / 5 题得分 55 / 85"], [1, "已答 5 / 5 题得分 75 / 85"], [0.8, "已答 8 / 10 题得分暂不可见"]]);
    for (const width of [1440, 1024, 681, 480, 390, 320]) {
      await resize(width);
      assert.ok(await evaluate(() => [...document.querySelectorAll("#task-list tr")].every(row => {
        const progress = row.querySelector(".task-progress").getBoundingClientRect();
        const source = row.querySelector(".source").getBoundingClientRect();
        const time = row.cells[2].getBoundingClientRect();
        return progress.width > 0 && progress.bottom <= row.getBoundingClientRect().bottom &&
          (progress.right <= source.left || progress.bottom <= source.top) && source.right <= time.left;
      })), "layout at " + width);
    }
    assert.deepEqual(await render([
      { answeredCount: 0, totalCount: 5 }, { score: 0, maxScore: 85 }, {}
    ]), [[0, "已答 0 / 5 题"], [null, "得分 0 / 85"], [null, null]]);
    assert.deepEqual(await render([{ ...full, status: "todo" }], "educoder"), [[null, null]]);
    assert.deepEqual(await render([{ ...full, status: "done" }]), []);
  });
