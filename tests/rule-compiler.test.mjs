import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { classifyTask, compileText } from "../extension/backend/task-rules.js";

function program(source, name) {
  const { run, diagnostics } = compileText(source, name);
  assert.deepEqual(diagnostics, []);
  return run;
}

const pta = { platform: "pta", status: "unknown", title: "练习 #1", kind: "homework",
  facts: { pta_score: 60, pta_maxScore: 85, pta_answeredCount: 5, pta_totalCount: 5 } };

test("indentation, branch fallthrough, precedence, membership and comments", () => {
  const run = program(`# user
if platform == "pta":
    if pta_requiresSubmit:
        return todo
    elif pta_answerRate == 100 and (pta_scoreRate >= 90 or pta_score == pta_maxScore):
        return done
    elif '练习 #1' in title and kind not in ["exam", 'quiz']:
        return unknown  # fallback
    else:
        return hide
elif platform in ["educoder", "chaoxing"]:
    return default
`.replaceAll("\n", "\r\n"));
  assert.deepEqual(run(pta), { name: "user.ht:8", action: "unknown" });
  assert.equal(run({ ...pta, facts: { ...pta.facts, pta_score: 85 } }).action, "done");
  assert.equal(run({ ...pta, kind: "exam" }).action, "hide");
  assert.equal(run({ ...pta, platform: "educoder" }).action, "default");
  assert.equal(run({ ...pta, platform: "other" }), undefined);
  const nested = program(`if platform == "pta":
    if pta_requiresSubmit:
        return todo
else:
    return done
return unknown`);
  assert.equal(nested(pta).action, "unknown");
});

test("unknown values stay unknown through negation, zero and false remain distinct", () => {
  const run = program(`if not pta_started or pta_score != 0:
    return done
if pta_started is None and pta_score is not None:
    return unknown
if pta_started == True:
    return todo`);
  assert.equal(run({ ...pta, facts: {} }), undefined);
  assert.equal(run({ ...pta, facts: { pta_score: 0 } }).action, "unknown");
  assert.equal(run({ ...pta, facts: { pta_started: false } }).action, "done");
  assert.equal(run({ ...pta, facts: { pta_started: true } }).action, "todo");
  assert.equal(program('if not False or False and False:\n  return hide')(pta).action, "hide");
});

test("short-circuiting and return stop later statements, manual marks still win", () => {
  const user = program(`if platform == "pta" or course == "不可访问":
    return default
if course == "不可访问":
    return hide`);
  const guarded = { ...pta, get course() { throw Error("unexpected read"); } };
  const later = () => { throw Error("unexpected user rule"); };
  assert.equal(classifyTask(guarded, { user }).resolved.status, "unknown");
  assert.equal(classifyTask(pta, { user: later }, "done").resolved.status, "done");
  assert.equal(classifyTask(pta, { user: program("# empty"), builtin: program("return hide") }).hidden, true);
});

test("compile errors carry locations, refuse assignments and never expose a partial program", () => {
  for (const [condition, code] of [
    ["if pta_scroe > 60:", "E001"], ['if pta_score > "60":', "E002"],
    ['if kind in ["quiz", 1]:', "E002"], ["if title:", "E002"],
    ["if pta_started", "E003"], ["if pta_started = True:", "E003"],
    ["if pta_started():", "E003"], ["x = True", "E003"],
    ['if title == "缺失:', "E003"], ["if pta_started: return done", "E003"]
  ]) {
    const { diagnostics, run } = compileText("if overdue:\n    return hide\n" + condition + "\n    return todo", "bad.ht");
    assert.equal(run, undefined);
    assert.equal(diagnostics.at(-1).code, code, condition);
    assert.equal(diagnostics.at(-1).file, "bad.ht");
    assert.equal(diagnostics.at(-1).line, 3);
    assert.ok(diagnostics.at(-1).column > 0);
  }
  assert.match(compileText("if pta_scroe > 0:\n  return done").diagnostics[0].message, /pta_score/);
  for (const input of ["else:\n  return hide", "if overdue:", "if overdue:\nreturn hide", "if overdue:\n  return done\n return hide",
    "if overdue:\n\treturn done", "return invalid", "return done extra"]) {
    assert.equal(compileText(input).diagnostics[0].code, "E003");
  }
});

test("static warnings do not change execution or reject rules", () => {
  const { diagnostics, run } = compileText(`if platform == "pta":
    if chaoxing_isAnswered:
        return done
if pta_answerRate == 100:
    return done
if pta_answerRate == 100 and pta_scoreRate < 100:
    return unknown
if pta_scoreRate > 80 and pta_scoreRate < 60:
    return hide
if pta_answerRate > 100:
    return todo
return default
return done`);
  assert.deepEqual(diagnostics.map(d => [d.code, d.line]),
    [["W003", 2], ["W001", 6], ["W004", 8], ["W005", 10], ["W002", 13]]);
  assert.equal(run(pta).action, "done");
  assert.equal(compileText("if pta_score >= 60:\n  return done\nif pta_score > 80:\n  return hide").diagnostics[0].code, "W001");
  assert.equal(compileText("if pta_started:\n  return todo\nelif pta_started:\n  return done").diagnostics[0].code, "W001");
  program("if pta_score > 60:\n  return done\nif pta_score >= 60:\n  return todo");
  program("if pta_started:\n  if overdue:\n    return hide\nif pta_started:\n  return todo");
});

test("both bundled files preserve adapter status and visibility by default", async () => {
  const rules = {};
  for (const key of ["user", "builtin"]) {
    const file = key + ".ht";
    rules[key] = program(await readFile(new URL("../extension/backend/" + file, import.meta.url), "utf8"), file);
  }
  for (const status of ["todo", "unknown", "submitted", "done", "needs_action", "archived"]) {
    const task = { ...pta, status };
    const result = classifyTask(task, rules);
    assert.equal(result.hidden, false);
    assert.equal(result.resolved, task);
  }
});
