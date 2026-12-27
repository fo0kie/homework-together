import assert from "node:assert/strict";
import test from "node:test";
import { chromePath, openDashboard } from "./dashboard-browser.mjs";
import * as ht from "../extension/backend/debug.js";

test("console help lists every command without browser access", t => {
  const table = t.mock.method(console, "table", () => {});
  t.mock.method(console, "log", () => {});
  ht.help();
  const rows = table.mock.calls[0].arguments[0];
  assert.deepEqual(rows.map(row => row.命令.match(/ht\.(\w+)\(/)[1]).sort(), Object.keys(ht).sort());
});

test("dashboard console diagnoses PTA without writing cache or treating failure as zero tasks",
  { skip: !chromePath, timeout: 15000 }, async t => {
    const { navigate, waitFor, evaluate } = await openDashboard(t);
    await navigate();
    await waitFor(() => document.querySelector("#cards article") !== null);
    const result = await evaluate(async () => {
      const ht = await import("./backend/debug.js");
      const denied = await ht.inspect("pta");
      let calls = 0;
      chrome.permissions.contains = async () => true;
      chrome.tabs.create = async () => ({ id: ++calls });
      chrome.tabs.get = async () => ({ url: "https://pintia.cn/problem-sets/active", status: "complete" });
      chrome.tabs.remove = async () => {};
      chrome.scripting.executeScript = async ({ args: [view] }) => [{ result: view === "list"
        ? { status: "ok", sets: [{ title: "练习", sourceId: "1", started: true }] }
        : { status: "ok", answeredCount: 5, totalCount: 5, score: 75, maxScore: 85 } }];
      const [task] = await ht.tasks("pta");
      await chrome.storage.local.set({
        ["task-status:" + task.id]: "done",
        "tasks:pta:pintia.cn": { tasks: [], lastSuccessAt: 1 }
      });
      const before = await chrome.storage.local.get(null);
      calls = 0;
      const report = await ht.inspect("pta");
      const pageCount = calls;
      const cached = await ht.cache("pta");
      const raw = await ht.read("pta");
      const pending = await ht.pending("pta");
      chrome.scripting.executeScript = async () => [{ result: { status: "partial", message: "列表不完整" } }];
      const failed = await ht.inspect("pta");
      const error = await ht.tasks("pta").catch(e => e.message);
      return {
        found: (await ht.platforms()).some(p => p.id === "pta"),
        denied, pageCount, report, cached, raw, pending, failed, error,
        before, after: await chrome.storage.local.get(null)
      };
    });
    assert.equal(result.found, true);
    assert.equal(result.denied.status, "not_connected");
    assert.equal(result.pageCount, 2);
    assert.equal(result.report.tasks[0].status, "unknown");
    assert.equal(result.report.tasks[0].score, 75);
    assert.deepEqual(result.report.pending, []);
    assert.deepEqual(result.pending, []);
    assert.equal(result.cached.lastSuccessAt, 1);
    assert.deepEqual(result.raw.rows, result.report.rows);
    assert.equal(result.failed.status, "partial");
    assert.equal(result.failed.pending, undefined);
    assert.equal(result.error, "列表不完整");
    assert.deepEqual(result.before, result.after);
  });
