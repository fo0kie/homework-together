import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { formatZhihuishuAgentTask, readZhihuishuAgentPage } from "../extension/backend/adapters/zhihuishu-agent.js";

const origin = "https://hike-teaching-center.polymas.com";
const courseId = "1910951863077183490";
const course = { view: "agent", courseId, url: `${origin}/custom-stu-hike/agent-course-full/${courseId}/stu/task` };
const asset = `${origin}/custom_agent_course_app/assets/index-sample.js`;
const taskApi = `${origin}/polymasApi/student-course/activityTask/list`;
const term = 202602;

async function evaluateReader(loadPage, resources = [asset, taskApi]) {
  const calls = [];
  const useCourseStore = Object.assign(() => ({ currentTerm: { term }, currentClass: { classId: "mine" } }),
    { $id: "GlobalState" });
  function list(params) {
    const path = "/student-course/activityTask/list";
    calls.push({ path, ...params });
    return loadPage(params.pageNum);
  }

  // The VM substitutes the page's native module loader for a fixture. Evaluating
  // the function by itself also checks that browser injection has no imports in scope.
  const reader = readZhihuishuAgentPage.toString().replace("import(asset.href)", "loadModule(asset.href)");
  const result = await runInNewContext(`(${reader})("agent", course)`, {
    document: { querySelector(selector) { return selector === "#teachingActWrap"; } },
    location: new URL(course.url),
    performance: { getEntriesByType() { return resources.map(name => ({ name })); } },
    setTimeout(callback) { callback(); },
    loadModule(url) {
      assert.equal(url, asset);
      return { list, useCourseStore };
    },
    URL,
    course
  });
  return { result: JSON.parse(JSON.stringify(result)), calls };
}

test("AI 智课 reads every page for the selected term and keeps the student's class deadline", async () => {
  const firstPage = Array.from({ length: 20 }, (_, i) => ({ activityTaskId: `200${i}`, type: 5, title: `作业 ${i + 1}` }));
  const lastPage = [{ activityTaskId: "1910951863077183491", type: 4, title: "期末考试", isCompleted: 0,
    endTime: "2027-01-22 20:00:00", classTaskTimeList: [
      { classId: "other", endTime: "2027-01-22 20:00:00" }, { classId: "mine", endTime: "2027-01-20 22:00:00" }
    ] }];
  const { result, calls } = await evaluateReader(page => ({
    code: 200, data: { totalCount: 21, activityTaskList: page === 1 ? firstPage : lastPage }
  }), [`https://other.example/custom_agent_course_app/assets/index-ignored.js`, asset, taskApi]);

  assert.equal(result.status, "ok");
  assert.equal(result.tasks.length, 21);
  assert.deepEqual(calls.map(({ courseId: id, pageNum, pageSize, term: selectedTerm, requestSource }) =>
    [id, pageNum, pageSize, selectedTerm, requestSource]), [[courseId, 1, 20, term, 2], [courseId, 2, 20, term, 2]]);
  assert.deepEqual(formatZhihuishuAgentTask(course, result.tasks[20]), {
    sourceId: "1910951863077183491", title: "期末考试", kind: "exam", status: "todo",
    deadline: "2027-01-20 22:00:00", url: course.url
  });
});

test("AI 智课 distinguishes an authoritative empty list from failed or unsupported responses", async () => {
  const empty = await evaluateReader(() => ({ code: 200, data: { totalCount: 0 } }));
  assert.deepEqual(empty.result, { status: "ok", tasks: [] });
  for (const response of [
    { code: 200, data: { totalCount: null } },
    { code: 200, data: { totalCount: 1, activityTaskList: [] } },
    { code: 500, data: { totalCount: 0 } }
  ]) {
    assert.equal((await evaluateReader(() => response)).result.status, "partial");
  }
  const custom = await evaluateReader(() => ({ code: 200, data: { totalCount: 0 } }),
    [asset, `${origin}/ctp-student-platform/task/list`]);
  assert.equal(custom.result.status, "partial");
  assert.deepEqual(custom.calls, []);
});

test("AI 智课 rejects duplicated pages and changing totals", async () => {
  const record = { activityTaskId: "1", type: 5, title: "作业" };
  const duplicate = await evaluateReader(() => ({ code: 200, data: { totalCount: 2, activityTaskList: [record] } }));
  assert.equal(duplicate.result.status, "partial");
  assert.equal(duplicate.calls.length, 2);

  const changed = await evaluateReader(page => ({ code: 200, data: { totalCount: page + 1, activityTaskList: [record] } }));
  assert.equal(changed.result.status, "partial");
});

test("AI 智课 reads replies, completion, grading and returned work from their own fields", () => {
  const homework = { activityTaskId: "1", type: 2, title: " 知识点作业 " };
  const discussion = { type: 7, topicId: "1", title: "课程讨论", isParticipate: 1 };
  assert.equal(formatZhihuishuAgentTask(course, { ...homework, isCompleted: "1", isScored: 0 }).status, "submitted");
  assert.equal(formatZhihuishuAgentTask(course, { ...homework, isCompleted: 1, isScored: 1 }).status, "done");
  assert.equal(formatZhihuishuAgentTask(course, { ...homework, isCompleted: 1, isRedo: true }).status, "needs_action");
  assert.equal(formatZhihuishuAgentTask(course, { ...homework, isCompleted: "" }).status, "unknown");
  assert.equal(formatZhihuishuAgentTask(course, discussion).status, "unknown");
  assert.equal(formatZhihuishuAgentTask(course, { ...discussion, isUserReplied: 0 }).status, "todo");
  assert.deepEqual(formatZhihuishuAgentTask(course, { ...discussion, isUserReplied: 1 }), {
    sourceId: "1", title: "课程讨论", kind: "course_task", status: "done", deadline: undefined, url: course.url
  });
  assert.equal(formatZhihuishuAgentTask(course, { ...homework, type: 10, planId: "42" }), undefined);
});
