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
      const preview = await ht.compile("if pta_score >= 60:\n    return done");
      const previewResult = preview.run({ platform: "pta", facts: { pta_score: 75 } });
      const { loadRules } = await import("./backend/task-rules.js");
      const files = await loadRules();
      const denied = await ht.inspect("pta");
      let calls = 0;
      chrome.permissions.contains = async () => true;
      chrome.tabs.create = async () => ({ id: ++calls });
      chrome.tabs.get = async () => ({ url: "https://pintia.cn/problem-sets/active", status: "complete" });
      chrome.tabs.remove = async () => {};
      chrome.scripting.executeScript = async ({ args: [view] }) => [{ result: view === "list"
        ? { status: "ok", sets: [{ title: "练习", sourceId: "1", started: true }, { title: "历史", sourceId: "2", closed: true }] }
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
        fields: await ht.fields("pta"), previewResult, fileCount: Object.values(files).filter(Boolean).length,
        denied, pageCount, report, cached, raw, pending, failed, error,
        before, after: await chrome.storage.local.get(null)
      };
    });
    assert.equal(result.found, true);
    assert.equal(result.fileCount, 2);
    assert.deepEqual(result.previewResult, { name: "preview.ht:2", action: "done" });
    assert.ok(result.fields.some(f => f.key === "facts.pta_score" && f.type === "number"));
    assert.ok(result.fields.some(f => f.key === "defaultStatus"));
    assert.ok(!result.fields.some(f => f.key === "facts.icourse163_attempts"));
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

test("console variable lookup works offline and agrees with the compiler", { skip: !chromePath }, async t => {
  const { navigate, waitFor, evaluate } = await openDashboard(t);
  await navigate();
  await waitFor(() => document.querySelector("#cards article") !== null);
  const result = await evaluate(async () => {
    const ht = await import("./backend/debug.js");
    const forbidden = () => { throw new Error("Unexpected browser access"); };
    chrome.permissions.contains = chrome.tabs.create = chrome.storage.local.set = window.fetch = forbidden;
    chrome.storage.local.get = async key => {
      if (key !== "configured-platforms") throw new Error("Unexpected storage key");
      return { [key]: [{ id: "campus_lms" }] };
    };
    const groups = await ht.vars();
    const names = Object.values(groups).flat();
    const info = await Promise.all(names.map(name => ht.describe(name)));
    const program = await ht.compile(names.map(name => "if " + name + " is None:\n    return unknown").join("\n"));
    return {
      groups, info, diagnostics: program.diagnostics, subset: await ht.vars("pta"),
      unknown: await ht.vars("missing").catch(error => error.message),
      typo: await ht.describe("pta_scroe").catch(error => error.message)
    };
  });
  const { groups, subset, info } = result;
  assert.deepEqual(Object.keys(groups), ["common", "chaoxing", "icourse163", "yuketang", "educoder", "zhihuishu", "pta", "campus_lms"]);
  assert.deepEqual(subset, { common: groups.common, pta: groups.pta });
  assert.deepEqual(groups.campus_lms, ["campus_lms_rawStatus"]);
  assert.equal(new Set(info.map(item => item.name)).size, info.length);
  assert.deepEqual(result.diagnostics, []);
  for (const item of info) {
    assert.ok(groups[item.platform].includes(item.name));
    assert.ok(item.description && item.label && typeof item.nullable === "boolean");
    assert.ok(["derived", "normalized", "raw"].includes(item.source));
    assert.equal(typeof item.example, ({ text: "string", timestamp: "number" })[item.type] ?? item.type);
    for (const key of ["formula", "unit", "range"]) assert.ok(!(key in item));
  }
  assert.equal(info.find(item => item.name === "kind").values.exam, "考试");
  assert.equal(info.find(item => item.name === "pta_scoreRate").source, "derived");
  assert.equal(info.find(item => item.name === "chaoxing_activityType").values[14], "问卷");
  assert.match(result.unknown, /未知平台.*pta/);
  assert.match(result.typo, /pta_score/);
});
