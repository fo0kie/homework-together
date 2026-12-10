import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { formatZhihuishuFlipTask, readZhihuishuFlipPage } from "../extension/backend/adapters/zhihuishu-flip.js";
import { isOverdue, normalizeTask } from "../extension/backend/task.js";

const course = { courseId: "101", name: "翻转课", url: "https://wenda.zhihuishu.com/stu/courseInfo/homeworkExam?courseId=101" };
const lastMinute = Date.parse("2027-01-09T17:35:00+08:00");
const homework = { homeworkId: 201, title: "第一单元作业", paperId: 801, endTime: lastMinute, status: 4 };
const exam = { homeworkId: 201, title: "期末考试", endTime: lastMinute, submitOption: 1, examDateStatus: 1, status: 1 };

function evaluateReader(api) {
  const document = {
    querySelector(selector) {
      assert.equal(selector, ".work-exam");
      return { __vue__: { $parent: { $api: api } } };
    }
  };
  return runInNewContext(`(${readZhihuishuFlipPage.toString()})("flip", course)`, { document, course, setTimeout });
}

function response(rowCount, list) {
  return { status: "200", rt: { rowCount, list } };
}

test("Wisdom Tree flip courses read homework and every exam page", async () => {
  const exams = Array.from({ length: 21 }, (_, index) => ({ ...exam, homeworkId: exam.homeworkId + index }));
  exams[20] = { ...exams[20], makeUp: 1, inExam: true, examDateStatus: 3, status: 3 };
  const pages = [];
  function checkParameters({ courseId, pageSize, key, completeTab }) {
    assert.deepEqual({ courseId, pageSize, key, completeTab }, { courseId: "101", pageSize: 20, key: "", completeTab: 0 });
  }
  const result = await evaluateReader({
    getHomeworkList(params) {
      checkParameters(params);
      assert.equal(params.pageIndex, 1);
      return response(1, [homework]);
    },
    getExamList(params) {
      checkParameters(params);
      pages.push(params.pageIndex);
      return response("21", params.pageIndex === 1 ? exams.slice(0, 20) : exams.slice(20));
    }
  });
  assert.equal(result.status, "ok");
  assert.deepEqual(pages, [1, 2]);
  assert.equal(result.tasks.length, 22);
  assert.equal(result.tasks[0].homeworkId, result.tasks[1].homeworkId);
  const rows = Array.from(result.tasks, task => formatZhihuishuFlipTask(course, task));
  assert.equal(rows[0].status, "done");
  assert.equal(rows[0].url, "https://hiexam.zhihuishu.com/atHomeworkExam/stu/homeworkQ/homeworkDetail/201/homeworkDetail/6/7/101");
  assert.deepEqual(rows[1], { sourceId: "201", title: "期末考试", kind: "exam", status: "todo", deadline: lastMinute,
    url: course.url, rawStatus: "" });
  assert.equal(rows.at(-1).title, "补考 · 期末考试");
  assert.equal(rows.at(-1).status, "submitted");
});

test("Wisdom Tree reports incomplete flip lists without returning a partial snapshot", async () => {
  const first = Array.from({ length: 20 }, (_, index) => ({ ...exam, homeworkId: exam.homeworkId + index }));
  const repeated = await evaluateReader({
    getHomeworkList: () => response(1, [homework]),
    getExamList: ({ pageIndex }) => response(21, pageIndex === 1 ? first : [exam])
  });
  assert.equal(repeated.status, "partial");
  assert.equal(repeated.tasks, undefined);

  const missing = await evaluateReader({
    getHomeworkList: () => response(1, [homework]),
    getExamList: () => response(null, [exam])
  });
  assert.equal(missing.status, "partial");

  const truncated = await evaluateReader({
    getHomeworkList: () => response(1, [homework]),
    getExamList: ({ pageIndex }) => pageIndex === 1 ? response(21, first) : response(null, [])
  });
  assert.equal(truncated.status, "partial");

  const empty = await evaluateReader({
    getHomeworkList: () => response(0, []),
    getExamList: () => ({ status: "200", rt: { userId: 771, rowCount: null, list: [] } })
  });
  assert.equal(empty.status, "ok");
  assert.equal(empty.tasks.length, 0);
});

test("Wisdom Tree flip exams distinguish retakes, finished exams and unknown offline attendance", () => {
  function normalize(fields) {
    const row = formatZhihuishuFlipTask(course, { ...exam, kind: "exam", ...fields });
    return normalizeTask("zhihuishu", { ...row, entryUrl: course.url, courseId: "flip-101", course: course.name });
  }

  assert.equal(normalize({ status: 2, examDateStatus: 2 }).status, "needs_action");
  assert.equal(normalize({ status: 3, examDateStatus: 3, inExam: true }).status, "submitted");
  assert.equal(normalize({ status: 4, examDateStatus: 3, inExam: true }).status, "done");
  assert.equal(normalize({ status: 5, examDateStatus: 3, inExam: false }).status, "done");
  assert.equal(normalize({ title: "期末补考", makeUp: 1 }).title, "期末补考");

  const missed = normalize({ status: 1, examDateStatus: 3, inExam: false, endTime: null });
  assert.equal(missed.status, "todo");
  assert.equal(isOverdue(missed, lastMinute + 1), true);

  const offline = normalize({ status: 1, submitOption: 2, examDateStatus: 2 });
  assert.equal(offline.status, "unknown");
  assert.equal(offline.dueAt, lastMinute);
  assert.equal(offline.url, course.url);
});
