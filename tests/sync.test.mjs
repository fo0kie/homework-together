import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { snapshotKey, syncPlatform } from "../extension/backend/sync.js";
import { applyManualTaskStatus, compareTaskRows, compareTaskRowsByColumns, deadlineTimestamp, exactDeadline, isOverdue, isPending, normalizeTask, taskStatus } from "../extension/backend/task.js";
import { chaoxingAdapter, parseChaoxingDeadline, parseChaoxingDesktopLinks, readChaoxingClasses } from "../extension/backend/adapters/chaoxing.js";
import { parseMoocTerm } from "../extension/backend/adapters/icourse163.js";
import { createYuketangAdapter, parseRainCourse } from "../extension/backend/adapters/yuketang.js";

test("synchronization preserves cached tasks on partial and expired sessions", async () => {
  const data = {};
  const storage = {
    get: async key => ({ [key]: data[key] }),
    set: async values => Object.assign(data, values)
  };
  const task = { id: "one", title: "待交" };
  let reply = { status: "ok", rows: [task, task] };
  const adapter = {
    id: "example", entryUrl: "https://example.com/",
    readAll: async () => reply, normalize: row => row
  };
  const original = await syncPlatform(adapter, {}, storage);
  assert.deepEqual(original.tasks, [task]);

  for (const status of ["partial", "login_required"]) {
    reply = { status };
    const current = await syncPlatform(adapter, {}, storage);
    assert.deepEqual(current.tasks, [task]);
    assert.equal(current.lastSuccessAt, original.lastSuccessAt);
    assert.equal(current.status, status);
  }

  reply = { status: "ok", rows: [] };
  await syncPlatform(adapter, {}, storage);
  assert.deepEqual(data[snapshotKey(adapter)].tasks, []);
});

test("task statuses and exam time ranges are interpreted without guessing", () => {
  assert.equal(taskStatus("待批阅"), "submitted");
  assert.equal(taskStatus("已退回，需重交"), "needs_action");
  assert.equal(isPending({ status: "unknown" }), true);
  assert.equal(isPending({ status: "submitted" }), false);
  assert.equal(exactDeadline("剩余 1 天"), null);
  assert.equal(
    exactDeadline("2026-12-02 08:00 至 2026-12-02 18:00"),
    Date.parse("2026-12-02T18:00:00+08:00")
  );
  const entryUrl = "https://example.com/courses";
  const row = { sourceId: "1", courseId: "1", kind: "homework", title: "实验", entryUrl, url: "javascript:alert(1)" };
  const task = normalizeTask("example", row);
  assert.equal(task.url, entryUrl);
  assert.equal(task.status, "unknown");
});

test("manual choices resolve only unknown tasks and leave the synced snapshot intact", () => {
  const task = { id: "practice", status: "unknown", dueAt: 1000 };
  assert.equal(isPending(applyManualTaskStatus(task, "done")), false);
  assert.deepEqual(applyManualTaskStatus(task, "todo"), { ...task, status: "todo" });
  assert.equal(task.status, "unknown");
  assert.equal(applyManualTaskStatus(task, "archived"), task);

  const synced = { ...task, status: "submitted" };
  assert.equal(applyManualTaskStatus(synced, "todo"), synced);
});

test("text columns use pinyin and deadlines use time in both directions", () => {
  const rows = [
    { title: "作业10", source: "中国大学 MOOC", status: "已逾期", deadline: 100 },
    { title: "安装", source: "雨课堂", status: "待完成", deadline: null },
    { title: "作业2", source: "学习通", status: "待确认", deadline: 25 }
  ];
  const order = (column, direction) => [...rows]
    .sort((a, b) => compareTaskRows(a, b, column, direction)).map(row => row.title);
  assert.deepEqual(order("title", "ascending"), ["安装", "作业2", "作业10"]);
  assert.deepEqual(order("title", "descending"), ["作业10", "作业2", "安装"]);
  assert.deepEqual(order("source", "ascending"), ["作业2", "安装", "作业10"]);
  assert.deepEqual(order("status", "descending"), ["作业10", "安装", "作业2"]);
  assert.deepEqual(order("deadline", "ascending"), ["作业2", "作业10", "安装"]);
  assert.deepEqual(order("deadline", "descending"), ["作业10", "作业2", "安装"]);
});

test("task sorting applies each direction only after all higher-priority columns tie", () => {
  const rows = [
    { title: "B", source: "学习通", deadline: 10 },
    { title: "A", source: "学习通", deadline: 30 },
    { title: "D", source: "雨课堂", deadline: 80 },
    { title: "Z", source: "学习通", deadline: 30 },
    { title: "C", source: "学习通", deadline: null }
  ];
  const sortColumns = new Map([
    ["source", "ascending"],
    ["deadline", "descending"],
    ["title", "descending"]
  ]);
  assert.deepEqual(rows.sort((a, b) => compareTaskRowsByColumns(a, b, sortColumns)).map(row => row.title),
    ["Z", "A", "B", "C", "D"]);
});

test("display and sorting can use the saved time of a platform countdown", () => {
  const task = { dueAt: null, deadlineText: "剩余1天2小时3分钟" };
  assert.equal(deadlineTimestamp(task, 1000), 93781000);
  assert.equal(deadlineTimestamp(task, null), null);
  assert.equal(deadlineTimestamp({ ...task, dueAt: 50 }, 1000), 50);
  assert.equal(deadlineTimestamp({ dueAt: null, deadlineText: "已截止" }, 1000), null);
});

test("Chaoxing's signed desktop links are matched by course, class and work ID", () => {
  const host = "https://mooc1-api.chaoxing.com";
  const task = "/mooc-ans/mooc2/work/task?courseId=11&classId=22&workId=33&enc=official";
  const otherClass = task.replace("classId=22", "classId=99");
  const links = parseChaoxingDesktopLinks([
    task,
    otherClass,
    "https://example.com" + task.replace("classId=22", "classId=55"),
    task.replace("classId=22", "classId=77").replace("&enc=official", "")
  ]);
  assert.deepEqual([...links], [
    ["11/22:33", host + task],
    ["11/99:33", host + otherClass]
  ]);
});

test("cached Chaoxing homework links lead to the desktop course work tab", () => {
  const origin = "https://mooc1-api.chaoxing.com";
  const mobileUrl = origin + "/mooc-ans/android/mtaskmsgspecial?courseId=11&clazzId=22&type=work&enc_task=mobile";
  const phoneQuiz = "https://mooc1.chaoxing.com/mooc-ans/work/phone/task-work?courseId=11&classId=22&taskrefId=33";
  const desktopUrl = origin + "/mooc-ans/mooc2/work/task?courseId=11&classId=22&workId=33&enc=official";
  const courseUrl = new URL(chaoxingAdapter.taskPage({ kind: "homework", url: mobileUrl }));
  assert.equal(courseUrl.origin + courseUrl.pathname, "https://mooc1.chaoxing.com/mooc-ans/visit/stucoursemiddle");
  assert.equal(courseUrl.searchParams.get("courseid"), "11");
  assert.equal(courseUrl.searchParams.get("clazzid"), "22");
  assert.equal(courseUrl.searchParams.get("pageHeader"), "8");
  assert.equal(courseUrl.searchParams.has("enc_task"), false);
  assert.equal(chaoxingAdapter.taskPage({ kind: "quiz", url: phoneQuiz }), courseUrl.href);
  assert.equal(chaoxingAdapter.taskPage({ kind: "quiz", url: desktopUrl }), desktopUrl);
  assert.equal(chaoxingAdapter.taskPage({ kind: "exam", url: mobileUrl }), mobileUrl);
  assert.equal(chaoxingAdapter.taskPage({ kind: "homework", url: mobileUrl.replace("&clazzId=22", "") }),
    origin + "/mooc-ans/mooc2/work/all-task");
});

test("cached Chaoxing exam links send pending exams to the desktop instructions and completed exams to the desktop list", () => {
  const mobileUrl = "https://mooc1-api.chaoxing.com/exam-ans/exam/phone/task-exam?taskrefId=33&courseId=11&classId=22&from=examlist";
  const desktopUrl = "https://mooc1.chaoxing.com/exam-ans/exam/test/examcode/examnotes?courseId=11&classId=22&examId=33";
  const task = { kind: "exam", status: "todo", url: mobileUrl };
  assert.equal(chaoxingAdapter.taskPage(task), desktopUrl);
  assert.equal(chaoxingAdapter.taskPage({ ...task, url: desktopUrl + "&cpi=44" }), desktopUrl + "&cpi=44");
  assert.equal(chaoxingAdapter.taskPage({ ...task, url: mobileUrl + "&cpi=44" }), desktopUrl + "&cpi=44");

  const courseUrl = new URL(chaoxingAdapter.taskPage({ ...task, status: "submitted" }));
  assert.equal(courseUrl.origin + courseUrl.pathname, "https://mooc1.chaoxing.com/mooc-ans/visit/stucoursemiddle");
  assert.equal(courseUrl.searchParams.get("courseid"), "11");
  assert.equal(courseUrl.searchParams.get("clazzid"), "22");
  assert.equal(courseUrl.searchParams.get("pageHeader"), "9");
  assert.equal(chaoxingAdapter.taskPage({ ...task, status: "done" }), courseUrl.href);
  assert.equal(chaoxingAdapter.taskPage({ ...task, dueAt: 1 }), courseUrl.href);
  assert.equal(chaoxingAdapter.taskPage({ ...task, url: mobileUrl.replace("taskrefId=33&", "") }), courseUrl.href);
  assert.equal(chaoxingAdapter.taskPage({ ...task, url: mobileUrl.replace("&classId=22", "") }), chaoxingAdapter.loginUrl);
});

test("Chaoxing identifies currently enrolled classes using the browser session", async () => {
  const origin = "https://mooc1-api.chaoxing.com";
  const content = {
    id: 22, isFiled: 0, isretire: 0,
    course: { data: [{ id: 11, name: "数据库课程设计", belongSchoolId: "1002" }] }
  };
  const readClasses = runInNewContext("(" + readChaoxingClasses.toString() + ")", {
    document: { cookie: "fid=1001; _uid=123" }, location: { origin }, URL, AbortSignal,
    fetch: async (path, options) => {
      assert.equal(path, "/mycourse/backclazzdata?view=json&rss=1");
      assert.equal(options.credentials, "same-origin");
      return {
        ok: true, status: 200, url: origin + path,
        json: async () => ({ result: 1, channelList: [
          { content }, { content: { ...content, id: 33, isFiled: 1 } }
        ] })
      };
    }
  });
  assert.deepEqual(structuredClone(await readClasses()), {
    status: "ok", userId: "123", classes: [{ courseId: "11", classId: "22", name: "数据库课程设计", fid: "1001" }]
  });
});

test("Chaoxing checks personal submissions for active course assignments in their own snapshot", async t => {
  const course = { courseId: "11", classId: "22", name: "数据库课程设计", fid: "1001" };
  const endTime = Date.parse("2026-12-15T23:59:00+08:00");
  const data = {};
  const storage = {
    get: async key => ({ [key]: data[key] }),
    set: async values => Object.assign(data, values)
  };
  const base = snapshotKey(chaoxingAdapter);
  data[base] = { status: "ok", tasks: [{ title: "原有作业" }] };
  const submissionChecks = [];
  t.mock.method(globalThis, "fetch", async (address, options) => {
    const url = new URL(address);
    assert.equal(url.origin, "https://mobilelearn.chaoxing.com");
    assert.equal(options.credentials, "include");
    if (url.pathname === "/v2/apis/studentQuestion/getAnswerResult") {
      return { ok: true, json: async () => ({ result: 1, data: {} }) };
    }
    if (url.pathname === "/v2/apis/taskStu/getMyGroupInfo") {
      const taskId = url.searchParams.get("activeId");
      assert.equal(url.searchParams.get("puid"), "123");
      assert.equal(url.searchParams.get("fromDetail"), "1");
      submissionChecks.push(taskId);
      const details = {
        "1": { pptUserAttend: { status: 0 } },
        "5": { pptUserAttend: { status: 3 }, commitLogCount: 1 },
        "6": { pptUserAttend: { status: 0 }, commitLogCount: 1 },
        "7": { pptUserAttend: { status: "3", submittime: endTime } }
      };
      if (taskId === "8") throw new Error("读取详情失败");
      return { ok: true, json: async () => ({ result: 1, data: details[taskId] }) };
    }
    assert.equal(url.pathname, "/v2/apis/active/student/activelist");
    assert.equal(url.searchParams.get("courseId"), "11");
    assert.equal(url.searchParams.get("classId"), "22");
    assert.equal(url.searchParams.get("fid"), "1001");
    return {
      ok: true,
      json: async () => ({ result: 1, data: { activeList: [
        { id: 1, activeType: 35, status: 1, isLook: 1, nameOne: "课程实践（二）", endTime },
        { id: 2, activeType: 35, status: 2, nameOne: "课程实践（一）" },
        { id: 3, activeType: 19, status: 1, nameOne: "已由作业列表读取的任务" },
        { id: 4, activeType: 2, status: 1, nameOne: "签到活动" },
        { id: 5, activeType: 35, status: 1, nameOne: "有提交记录" },
        { id: 6, activeType: 35, status: 1, nameOne: "提交状态已撤回" },
        { id: 7, type: "35", status: 1, nameOne: "有提交时间" },
        { id: 8, activeType: 35, status: 1, nameOne: "读取失败", nameFour: "已逾期" },
        { id: 9, activeType: 63, status: 1, isLook: 1, nameOne: "阅读任务" },
        { id: 10, activeType: 14, status: 1, nameOne: "问卷", nameFour: "剩余:16天", endTime },
        { id: 11, activeType: 14, status: 2, nameOne: "已结束问卷" }
      ] } })
    };
  });
  const activityAdapter = chaoxingAdapter.courseTasks;
  const snapshot = await syncPlatform(activityAdapter, {
    readPage: async () => ({ status: "ok", userId: "123", classes: [course] })
  }, storage);
  assert.equal(snapshot.status, "ok");
  assert.deepEqual(submissionChecks, ["1", "5", "6", "7", "8"]);
  assert.deepEqual(snapshot.tasks.map(task => [task.title, task.status]), [
    ["课程实践（二）", "unknown"],
    ["有提交记录", "done"],
    ["提交状态已撤回", "unknown"],
    ["有提交时间", "done"],
    ["读取失败", "unknown"],
    ["阅读任务", "unknown"],
    ["问卷", "unknown"]
  ]);
  const survey = snapshot.tasks.at(-1);
  assert.deepEqual(snapshot.tasks[1].facts, { chaoxing_activityType: 35, chaoxing_activityStatus: 1, chaoxing_attendanceStatus: 3, chaoxing_commitCount: 1 });
  assert.equal(snapshot.tasks[3].facts.chaoxing_submittedAt, endTime);
  assert.equal(snapshot.tasks[4].defaultStatus, "unknown");
  assert.equal(snapshot.tasks[4].facts.chaoxing_attendanceStatus, undefined);
  assert.equal(survey.kind, "course_task");
  assert.equal(survey.dueAt, endTime);
  assert.equal(isPending(survey), true);
  const [assignment] = snapshot.tasks;
  assert.equal(assignment.title, "课程实践（二）");
  assert.equal(assignment.dueAt, endTime);
  assert.equal(assignment.kind, "course_task");
  assert.equal(isPending(assignment), true);
  assert.equal(new URL(assignment.url).searchParams.get("pageHeader"), "0");
  assert.deepEqual(data[base].tasks, [{ title: "原有作业" }]);
  assert.notEqual(snapshotKey(activityAdapter), base);
});

test("Chaoxing homework detail provides the deadline before any countdown estimate", () => {
  const observedAt = Date.parse("2026-12-02T13:30:00+08:00");
  assert.equal(parseChaoxingDeadline([
    "截止时间：12-13 23:43", "截止时间12月13日23时43分18秒"
  ].reverse(), observedAt), Date.parse("2026-12-13T23:43:18+08:00"));
  assert.equal(parseChaoxingDeadline([
    "截止时间：01-15 21:42", "截止时间2027年01月15日21时42分00秒"
  ], observedAt), Date.parse("2027-01-15T21:42:00+08:00"));
  assert.equal(parseChaoxingDeadline(["截止时间：2026-12-13 23:43"], observedAt),
    Date.parse("2026-12-13T23:43:00+08:00"));
  assert.equal(parseChaoxingDeadline(["截止时间：未提供"], observedAt), null);
});

test("missing Chaoxing deadlines stay pending unless there is evidence of expiry", () => {
  const now = 1000;
  const homework = { platform: "chaoxing", kind: "homework", dueAt: null, deadlineText: "" };
  assert.equal(isOverdue(homework, now), false);
  assert.equal(isOverdue({ ...homework, deadlineText: "未提供" }, now), false);
  assert.equal(isOverdue({ ...homework, deadlineText: "剩余1068小时24分钟" }, now), false);
  assert.equal(isOverdue({ ...homework, deadlineText: "已截止" }, now), true);
  assert.equal(isOverdue({ ...homework, dueAt: now + 1 }, now), false);
  assert.equal(isOverdue({ ...homework, dueAt: now - 1 }, now), true);

  const row = { ...homework, entryUrl: "https://example.com/", sourceId: "1", title: "作业" };
  const pending = normalizeTask("chaoxing", { ...row, rawStatus: "未提交" });
  assert.equal(isPending(pending), true);
  assert.equal(isOverdue(pending, now), false);
  const expired = normalizeTask("chaoxing", { ...row, rawStatus: "已过期" });
  assert.equal(isPending(expired), true);
  assert.equal(isOverdue(expired, now), true);
  const submitted = normalizeTask("chaoxing", { ...row, rawStatus: "待批阅", deadlineText: "已截止" });
  assert.equal(isPending(submitted), false);
  const archived = normalizeTask("chaoxing", { ...row, status: "archived", rawStatus: "未提交" });
  assert.equal(isPending(archived), false);
  assert.deepEqual(archived.facts, { chaoxing_rawStatus: "未提交" });
  assert.equal(archived.defaultStatus, "archived");
});

test("MOOC merges duplicate exams and recognizes a zero score as graded", () => {
  const exam = { id: 55, name: "期中", userScore: 0 };
  const homework = { test: { id: 44, name: "单元作业", usedTryCount: 0 } };
  const data = parseMoocTerm({
    chapters: [{ homeworks: [homework], exam }],
    exams: [{ ...exam, deadline: 1796227140000 }]
  }, { courseId: 1, termId: 2, name: "数学" });

  assert.equal(data.status, "ok");
  assert.equal(data.rows.length, 2);
  assert.equal(data.rows.find(row => row.kind === "homework").status, "todo");
  assert.equal(data.rows.find(row => row.kind === "exam").status, "done");
  assert.equal(data.rows.find(row => row.kind === "exam").deadline, 1796227140000);
  const normalized = data.rows.map(row => normalizeTask("icourse163", { ...row, entryUrl: row.url }));
  assert.deepEqual(normalized.map(task => task.facts), [{ icourse163_attempts: 0 }, { icourse163_score: 0 }]);
  assert.equal(parseMoocTerm({}, {name: "数学"}).status, "partial");
});

test("Rain Classroom reads both homework channels and leaves unclear progress visible", () => {
  const data = parseRainCourse(
    { classroom_id: 42, name: "操作系统" },
    [
      { id: 1, type: 5, title: "期中考试", courseware_id: "91" },
      { id: 2, type: 19, title: "章节练习", content: { leaf_type_id: 20, sku_id: 22, score_d: 1796303540000 } },
      { id: 3, type: 9, title: "公告" }
    ],
    [{ section_leaf_list: [{ id: 81, name: "期中考试" }, { id: 82, name: "章节练习" }] }],
    { 81: { done: 1, total: 1 }, 82: 1 },
    "https://changjiang.yuketang.cn",
    33
  );
  assert.deepEqual(data.rows.map(({ kind, status }) => [kind, status]), [["exam", "done"], ["homework", "unknown"]]);
  const tasks = data.rows.map(createYuketangAdapter().normalize);
  assert.deepEqual(tasks.map(task => task.facts), [
    { yuketang_activityType: 5, yuketang_completedCount: 1, yuketang_totalCount: 1 }, { yuketang_activityType: 19 }
  ]);
  assert.match(data.rows[0].url, /\/v2\/web\/exam\/42\/91$/);
  assert.equal(data.rows[1].url, "https://changjiang.yuketang.cn/ai-workspace/lms-graph/42/exercise/82?is_chapter=1");
});

test("Rain Classroom uses desktop logs for ambiguous exercises and legacy cached links", () => {
  const adapter = createYuketangAdapter("standard", 33);
  const origin = "https://www.yuketang.cn";
  const log = origin + "/v2/web/studentLog/42?platform_id=3&classroom_id=42&university_id=33";
  const data = parseRainCourse({ classroom_id: 42 }, [
    { id: 1, type: 19, title: "作业", content: { leaf_type_id: 20, sku_id: 22 } }
  ], [{ section_leaf_list: [{ id: 81, name: "作业" }, { id: 82, name: "作业" }] }], {}, origin, 33);
  assert.equal(data.rows[0].url, log);
  assert.equal(adapter.taskPage({ url: origin + "/v2/web/exercise/42/20/22" }), log);
  const desktop = origin + "/ai-workspace/lms-graph/42/exercise/82?is_chapter=1";
  assert.equal(adapter.taskPage({ url: desktop }), desktop);
});

test("Chaoxing surveys use the personal answer flag even without a user ID", async t => {
  const checks = [];
  const activeList = [1, 2, 3, 4, 5, 6, 7].map(id => ({
    id, activeType: 14, status: id === 7 ? 2 : 1, nameOne: "问卷", isLook: 1, userStatus: 1
  }));
  t.mock.method(globalThis, "fetch", async address => {
    const url = new URL(address);
    if (url.pathname.endsWith("/activelist")) {
      return { ok: true, json: async () => ({ result: 1, data: { activeList } }) };
    }
    const id = url.searchParams.get("activeId");
    checks.push(id);
    if (id === "5") throw new Error("timeout");
    const isAnswered = { 1: true, 2: false, 3: "false", 4: true }[id];
    return { ok: true, json: async () => ({ result: id === "4" ? 0 : 1, data: { isAnswered } }) };
  });
  const adapter = chaoxingAdapter.courseTasks;
  const { rows } = await adapter.readAll({
    readPage: async () => ({ status: "ok", classes: [{ courseId: "1", classId: "2", fid: "3", name: "实验" }] })
  });
  assert.deepEqual(checks, ["1", "2", "3", "4", "5", "6"]);
  const tasks = rows.map(adapter.normalize);
  assert.deepEqual(tasks.map(task => task.status), ["done", "todo", "unknown", "unknown", "unknown", "unknown"]);
  assert.deepEqual(tasks.slice(0, 3).map(task => task.facts.chaoxing_isAnswered), [true, false, undefined]);
  assert.equal(isPending(tasks[0]), false);
  assert.equal(isPending(tasks[1]), true);
});

test("task facts keep valid zeroes and omit missing, invalid and unrelated values", () => {
  const task = normalizeTask("pta", {
    entryUrl: "https://pintia.cn/", sourceId: "1", title: "练习", status: "unknown",
    score: 0, maxScore: " ", answeredCount: null, totalCount: NaN, started: false,
    activityType: 14, rawStatus: { text: "答题中" }, userId: "123"
  });
  assert.deepEqual(task.facts, { pta_score: 0, pta_started: false });
  const manual = applyManualTaskStatus(task, "done");
  assert.equal(manual.status, "done");
  assert.equal(manual.defaultStatus, "unknown");
  assert.deepEqual(manual.facts, task.facts);
});
