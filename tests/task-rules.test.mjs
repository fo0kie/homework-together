import assert from "node:assert/strict";
import test from "node:test";
import { compileText, classifyTask } from "../extension/backend/task-rules.js";
import { taskRows } from "../extension/frontend/task-list.js";
import { chromePath, openDashboard } from "./dashboard-browser.mjs";

const now = Date.parse("2026-12-24T08:00:00+08:00");
const task = Object.freeze({ id: "1", platform: "pta", title: "数据结构", course: "实践课", kind: "homework",
  status: "todo", dueAt: now + 3600000, facts: { pta_score: 0, pta_maxScore: 85, pta_requiresSubmit: false } });
const platform = { id: "pta", name: "PTA", taskPage: () => "https://pintia.cn/" };

function program(source) {
  const { run, diagnostics } = compileText(source);
  assert.deepEqual(diagnostics, []);
  return run;
}

test("first return stops the current task only and leaves snapshots unchanged", () => {
  const user = program(`if platform == "educoder":
    return hide
if "数据" in title:
    return unknown
if course == "实践课":
    return done
return hide`);
  const first = Object.defineProperty({ ...task }, "course", {
    enumerable: false, get() { throw new Error("should not read course"); }
  });
  const second = { ...task, title: "练习" };
  const third = { ...second, course: "其他" };
  assert.deepEqual([first, second, third].map(item => classifyTask(item, { user }).matchedRule),
    ["user.ht:4", "user.ht:6", "user.ht:7"]);
  assert.equal(second.status, "todo");
});

test("zero, false, missing values and platform-specific percentages", () => {
  const matches = (condition, item = task) => classifyTask(item,
    { user: program("if " + condition + ":\n    return hide") }).hidden;
  assert.ok(matches("pta_scoreRate == 0 and pta_requiresSubmit == False"));
  assert.ok(!matches("pta_scoreRate == 0 and pta_answerRate != 100"));
  assert.ok(matches("pta_answerRate != 100 or pta_requiresSubmit == False"));
  assert.ok(matches("pta_answerRate is None"));
  assert.ok(!matches("pta_scoreRate == 0", { ...task, facts: { pta_score: 0, pta_maxScore: 0 } }));
  assert.ok(!matches("pta_scoreRate == 0", { ...task, platform: "other" }));
  assert.ok(matches("pta_scoreRate >= 29", { ...task, facts: { pta_score: 29, pta_maxScore: 100 } }));
  assert.ok(matches("yuketang_completionRate >= 50", { ...task, platform: "yuketang", facts: {
    yuketang_completedCount: 2, yuketang_totalCount: 4
  } }));
});

test("time is recalculated without altering the cache or counting missing deadlines as overdue", () => {
  const rules = { user: program("if remainingHours <= 1:\n    return unknown\nif overdueDays > 30:\n    return hide") };
  assert.equal(classifyTask(task, rules, null, now).resolved.status, "unknown");
  const future = { user: program("if overdue == False:\n    return hide") };
  assert.equal(classifyTask({ ...task, dueAt: null }, future, null, now).hidden, false);
  const rows = taskRows(platform, { tasks: [task] }, new Map(), task.dueAt + 1, rules);
  assert.equal(rows[0].metric, "overdue");
  assert.equal(classifyTask(task, rules, null, now + 31 * 86400000).hidden, true);
  assert.equal(classifyTask({ ...task, dueAt: null }, rules, null, now).matchedRule, undefined);
});

test("rule overrides can reopen completed tasks and preserve manual choices for unknown tasks", () => {
  const rules = { user: program('if defaultStatus == "done":\n    return unknown\nreturn hide') };
  const completed = { ...task, status: "done" };
  const uncertain = { ...task, id: "2", status: "unknown" };
  const snapshot = { tasks: [completed, uncertain, { ...task, id: "3" }] };
  const rows = taskRows(platform, snapshot, new Map([["1", "done"], ["2", "todo"]]), now, rules);
  assert.deepEqual(rows.map(row => row.metric), ["done", "todo"]);
  assert.equal(taskRows(platform, snapshot, new Map(), now, rules)[0].metric, "unknown");
  assert.equal(completed.status, "done");
  assert.equal(taskRows(platform, { tasks: [task] }, new Map(), now, { user: program("return done") }).length, 0);
});

test("one built-in evaluation supplies user defaultStatus, default action, visibility and manual precedence", () => {
  const stale = Object.freeze({ ...task, status: "unknown", defaultStatus: "unknown" });
  for (const [source, expected] of [["", "done"], ["return default", "done"],
    ["if defaultStatus == 'done':\n    return todo", "todo"]]) {
    let calls = 0;
    const builtin = () => { calls++; return { action: "done", name: "builtin.ht:1" }; };
    const result = classifyTask(stale, { builtin, user: program(source) }, "todo");
    assert.equal(calls, 1);
    assert.equal(result.resolved.status, expected);
    assert.equal(result.resolved.defaultStatus, "done");
    assert.equal(stale.defaultStatus, "unknown");
  }
  const builtin = program("return hide");
  assert.equal(classifyTask(task, { builtin, user: program("return default") }).hidden, true);
  assert.equal(classifyTask(task, { builtin, user: program("return todo") }).hidden, false);
});

test("the unpacked dashboard and debug module share the same rule file without rewriting snapshots",
  { skip: !chromePath, timeout: 15000 }, async t => {
    const { navigate, page, waitFor, evaluate } = await openDashboard(t);
    const user = 'if title == "隐藏":\n    return hide\nif defaultStatus == "done":\n    return todo';
    const builtin = 'if title == "保留":\n    return done\nreturn unknown';
    await page("Page.addScriptToEvaluateOnNewDocument", { source: `
      const originalFetch = window.fetch;
      window.ruleReads = 0;
      window.fetch = (url, ...args) => {
        if (String(url).endsWith(".ht")) {
          window.ruleReads++;
          return Promise.resolve(new Response(String(url).endsWith("/user.ht") ? ${JSON.stringify(user)} : ${JSON.stringify(builtin)}));
        }
        return originalFetch(url, ...args);
      };
      chrome.permissions.contains = async ({ origins }) => origins[0] === "https://pintia.cn/*";
      chrome.tabs.create = async () => ({ id: 1 });
      chrome.tabs.get = async () => ({ url: "https://pintia.cn/problem-sets/active", status: "complete" });
      chrome.tabs.remove = async () => {};
      chrome.scripting.executeScript = async () => [{result: {status:"ok", sets:[
        {sourceId:"1",title:"隐藏",unstarted:true},{sourceId:"2",title:"保留",unstarted:true}
      ]}}];
    ` });
    await navigate();
    await waitFor(() => !!document.querySelector("#cards article"));
    await evaluate(async item => chrome.storage.local.set({ "tasks:pta:pintia.cn": {
      status: "ok", lastSuccessAt: Date.now(), tasks: [
        { ...item, title: "隐藏" }, { ...item, id: "2", title: "保留", status: "unknown" }
      ]
    } }), { ...task, url: "https://pintia.cn/" });
    await page("Page.reload");
    await waitFor(() => document.querySelector("#task-list .name")?.textContent === "保留");
    const result = await evaluate(async () => {
      const ht = await import("./backend/debug.js");
      return [document.querySelectorAll("#task-list tr").length, (await ht.pending("pta")).map(t => t.title),
        (await ht.cache("pta")).tasks.map(t => t.status), window.ruleReads];
    });
    assert.deepEqual(result, [1, ["保留"], ["todo", "unknown"], 2]);
  });
