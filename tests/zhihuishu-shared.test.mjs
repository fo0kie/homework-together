import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { formatZhihuishuSharedTask, readZhihuishuSharedPage } from "../extension/backend/adapters/zhihuishu-shared.js";
import { normalizeTask } from "../extension/backend/task.js";

const course = {
  recruitId: "21001",
  courseId: "31001",
  url: "https://onlineexamh5new.zhihuishu.com/stuExamWeb.html#/webExamList?eid=21001"
};
const ok = rt => ({ status: 200, rt });
const emptyHomework = () => ok({ next: -1, studentHomeworkList: [] });

function read(client, page = { param: course, getSchoolId1: 6729 }) {
  const document = {
    querySelector(selector) {
      assert.equal(selector, "#examStateTabWsj");
      return { parentElement: { __vue__: page } };
    }
  };
  // The actual page uses the Webpack 2 JSONP entry and an ES module default export.
  const require = { c: { 68: { exports: { a: client } } }, m: {} };
  const window = {
    webpackJsonp(chunks, modules, entries) {
      assert.equal(chunks.length, 0);
      const moduleId = entries[0];
      require.m[moduleId] = modules[moduleId];
      const module = require.c[moduleId] = { exports: {} };
      modules[moduleId](module, module.exports, require);
      return module.exports;
    }
  };
  return runInNewContext(`(${readZhihuishuSharedPage.toString()})("shared", course)`, {
    course, document, window, setTimeout: callback => callback()
  });
}

function rows(result) {
  assert.equal(result.status, "ok");
  return Object.fromEntries(Array.from(result.tasks, task => [task.sourceId,
    formatZhihuishuSharedTask(course, task)]));
}

test("Wisdom Tree shared course reads both homework tabs and keeps quiz, return, review and exam statuses", async () => {
  const endDate = "2026-12-20 23:59:00";
  const reviewDeadline = "2026-12-25 23:59:00";
  const quiz = { examId: 101, id: "student-abc", examName: "第一章测验", state: 1, endDate, courseState: 0 };
  const returned = { examId: 102, examName: "实验报告", state: 1, backStatus: 1, endDate, courseState: 1 };
  const review = { examId: 103, examName: "小组报告", state: 3, reviewType: 1, endDate, workCorrectEndTime: reviewDeadline };
  const graded = { examId: 104, examName: "第二章作业", state: 4, cpOrderNumber: "第二章", endDate };
  const exam = { examId: 101, examName: "在线期末考试", state: 1, endDate };
  const reviewedExam = { examId: 105, examName: "作品考核", state: 3, reviewType: 1, endDate,
    examCorrectEndDate: reviewDeadline };
  const gradedQuiz = { examId: 106, examName: "第一章单元测试", state: 4, cpOrderNumber: "第一章",
    endDate: "2026-06-21 23:59:59", courseState: 1, meetCourseType: 0, reviewType: 0 };
  const chapterCheck = { examId: 107, examName: "知识检查", state: 4, cpOrderNumber: "第十二章", endDate };
  const requests = [];
  const result = await read({
    async getExamTypeN({ recruitId, schoolId }) {
      assert.equal(recruitId, course.recruitId);
      assert.equal(schoolId, 6729);
      return ok(1);
    },
    async getWorkLists({ recruitId, courseId, flag, pageSize, pageNum }) {
      assert.equal(recruitId, course.recruitId);
      assert.equal(courseId, course.courseId);
      assert.equal(pageSize, 100);
      requests.push(`${flag}:${pageNum}`);
      if (flag === 2) return ok({ next: -1, studentHomeworkList: [review, graded, gradedQuiz, chapterCheck] });
      return pageNum === 0 ? ok({ next: 1, studentHomeworkList: [quiz] }) :
        ok({ next: -1, studentHomeworkList: [returned] });
    },
    async getStudentFinalExamN({ flag }) { return ok(flag === 1 ? [exam] : [reviewedExam]); }
  });
  const byTitle = Object.fromEntries(Array.from(result.tasks, task => [task.examName,
    formatZhihuishuSharedTask(course, task)]));
  assert.equal(result.status, "ok");
  assert.deepEqual(requests.sort(), ["1:0", "1:1", "2:0"]);
  assert.equal(result.tasks.length, 8);
  assert.deepEqual([byTitle[quiz.examName].kind, byTitle[quiz.examName].status], ["quiz", "todo"]);
  assert.deepEqual([byTitle[graded.examName].kind, byTitle[graded.examName].status], ["homework", "done"]);
  assert.deepEqual([byTitle[gradedQuiz.examName].kind, byTitle[gradedQuiz.examName].status], ["quiz", "done"]);
  assert.deepEqual([byTitle[chapterCheck.examName].kind, byTitle[chapterCheck.examName].status], ["quiz", "done"]);
  assert.deepEqual([byTitle[returned.examName].status, byTitle[returned.examName].rawStatus], ["needs_action", "已截止"]);
  assert.deepEqual([byTitle[exam.examName].kind, byTitle[exam.examName].status], ["exam", "todo"]);
  assert.deepEqual([byTitle[review.examName].kind, byTitle[review.examName].deadline], ["peer_review", reviewDeadline]);
  assert.deepEqual([byTitle[reviewedExam.examName].kind, byTitle[reviewedExam.examName].deadline], ["peer_review", reviewDeadline]);
  const entryUrl = "https://onlineweb.zhihuishu.com/onlinestuh5";
  const normalized = normalizeTask("zhihuishu", { ...byTitle[exam.examName], entryUrl }, () => true);
  assert.equal(normalized.dueAt, Date.parse("2026-12-20T23:59:00+08:00"));
  assert.equal(normalized.url, course.url);
});

test("Wisdom Tree shared course combines computer-room and online makeup exams and tolerates explicit empty lists", async () => {
  const examCalls = [];
  const result = await read({
    getWorkLists: emptyHomework,
    getExamTypeN: () => ok(2),
    hasMakeupExamN({ recruitId }) {
      assert.equal(recruitId, course.recruitId);
      return ok(1);
    },
    getStudentRoomExamN({ flag }) {
      examCalls.push(`room:${flag}`);
      return ok(flag === 1 ? null : { examId: 201, examName: "机房期末考试", state: 3, endDate: "2026-12-17 16:00:00" });
    },
    getStudentFinalExamN({ flag }) {
      examCalls.push(`online:${flag}`);
      return ok(flag === 1 ? [{ examId: 202, examName: "线上补考", parentId: 201, state: 1 }] : {});
    }
  });
  assert.deepEqual(examCalls.sort(), ["online:1", "online:2", "room:1", "room:2"]);
  const byId = rows(result);
  assert.deepEqual([byId[201].kind, byId[201].status], ["exam", "submitted"]);
  assert.deepEqual([byId[202].kind, byId[202].status], ["exam", "todo"]);
});

test("Wisdom Tree shared course keeps a school-scheduled offline exam available for manual tracking", async () => {
  const byId = rows(await read({
    getWorkLists: emptyHomework,
    getExamTypeN: () => ok(3),
    getStudentOfflineExamN: () => ok({ examId: 301, examName: "线下期末考试", state: 1 })
  }));
  assert.deepEqual(Object.keys(byId), ["301"]);
  assert.deepEqual([byId[301].kind, byId[301].status, byId[301].deadline], ["exam", "unknown", undefined]);
});

test("Wisdom Tree shared course reports partial when a list repeats a page or access is denied", async () => {
  const task = { examId: 101, examName: "第一章测验", state: 1 };
  const client = {
    getExamTypeN: () => ok(0),
    getWorkLists({ flag, pageNum }) {
      return flag === 2 ? emptyHomework() : ok({ next: pageNum === 0 ? 1 : -1, studentHomeworkList: [task] });
    }
  };
  assert.equal((await read(client)).status, "partial");
  client.getWorkLists = () => ({ status: 200, code: -1, rt: { next: -1, studentHomeworkList: [] } });
  assert.equal((await read(client)).status, "partial");
  assert.equal((await read(client, { param: { ...course, recruitId: "10001" }, getSchoolId1: 6729 })).status, "partial");
});
