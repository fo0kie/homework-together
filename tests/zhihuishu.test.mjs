import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { readZhihuishuFlipPage } from "../extension/backend/adapters/zhihuishu-flip.js";
import { readZhihuishuPage, zhihuishuAdapter } from "../extension/backend/adapters/zhihuishu.js";

function evaluateReader(view, component, course) {
  const document = { querySelector: () => ({ __vue__: component }), querySelectorAll: () => [] };
  return runInNewContext(`(${readZhihuishuPage.toString()})(view, course)`, { document, view, course, setTimeout });
}

test("Wisdom Tree discovers flip courses beyond the homepage and verifies the smart list", async () => {
  const first = { courseId: 101, courseName: "第一门翻转课" };
  const second = { courseId: 102, courseName: "第二门翻转课" };
  const calls = [];
  const component = {
    courseList: [first], pageData: { pageNum: 1, pageSize: 5 }, filpLoading: false, showFilpMoreBtn: true,
    $api: {
      async getFilpCourseListApi(params) {
        calls.push(JSON.stringify(params));
        return { status: 200, rt: { pageNum: 0, totalPages: 2, pageList: [params.pageNum === 1 ? first : second] } };
      },
      async getAiCourseList(params) {
        calls.push(JSON.stringify(params));
        return { status: 200, rt: [] };
      },
      async getAgentCourseListApi() { return { code: 200, data: { total: 0 } }; },
      async queryShareCourseInfo() { return { code: 200, result: { totalCount: 0 } }; }
    }
  };
  const result = JSON.parse(JSON.stringify(await evaluateReader("courses", component)));
  assert.deepEqual(result, { status: "ok", flip: [{ courseId: 101, name: first.courseName },
    { courseId: 102, name: second.courseName }], smart: [], agent: [], shared: [] });
  assert.deepEqual(calls, ['{"pageNum":1,"pageSize":5}', '{"pageNum":2,"pageSize":5}', '{"status":3}']);
});

test("Wisdom Tree discovers AI course routes and both active and completed shared courses", async () => {
  const course = (recruitId, courseType = 1) => ({ courseId: 1001, recruitId, courseName: `共享课 ${recruitId}`, courseType });
  const agent = { courseId: "agent-A", courseName: "AI 智课", courseType: "hikeAiCourse" };
  const component = {
    courseList: [], pageData: { pageNum: 1, pageSize: 5 }, filpLoading: false, authMsg: { schoolId: 42 },
    $api: {
      async getFilpCourseListApi() { return { status: 200, rt: { totalPages: 0, pageList: [] } }; },
      async getAiCourseList() { return { status: 200, rt: [] }; },
      async getAgentCourseListApi({ page }) {
        return { code: 200, data: { total: "2", list: [page === 1 ? agent : { ...agent, isFrozen: 1 }] } };
      },
      async querySchoolCustomizationConfig({ schoolId, courseId, courseType, clientType, configType }) {
        assert.deepEqual([schoolId, courseId, courseType, clientType, configType],
          [42, "agent-A", "hikeAiCourse", "STUDENT", "REDIRECT"]);
        return { code: 200, data: { value: { url:
          "https://hike-teaching-center.polymas.com/custom-stu-hike/agent-course-full/agent-A/stu/course-home" } } };
      },
      async queryShareCourseInfo({ status }) {
        const courseOpenDtos = status === 0 ? [course(501)] : [course(502), course(503, 5)];
        return { code: 200, result: { totalCount: courseOpenDtos.length, courseOpenDtos } };
      }
    }
  };
  const result = JSON.parse(JSON.stringify(await evaluateReader("courses", component)));
  assert.equal(result.status, "ok");
  assert.deepEqual(result.agent.map(record => record.courseId), ["agent-A"]);
  assert.deepEqual(result.shared.map(record => record.recruitId), [501, 502]);

  const visited = [];
  const sync = await zhihuishuAdapter.readAll({ readPage: async (url, _reader, [view, item]) => {
    if (view === "courses") return result;
    visited.push([view, item.courseId, url]);
    return { status: "ok", tasks: [] };
  } });
  assert.deepEqual(sync, { status: "ok", rows: [] });
  assert.deepEqual(visited, [
    ["agent", "agent-A", "https://hike-teaching-center.polymas.com/custom-stu-hike/agent-course-full/agent-A/stu/task"],
    ["shared", "1001", "https://onlineexamh5new.zhihuishu.com/stuExamWeb.html#/webExamList?eid=501"],
    ["shared", "1001", "https://onlineexamh5new.zhihuishu.com/stuExamWeb.html#/webExamList?eid=502"]
  ]);
});

test("Wisdom Tree merges the two course families with distinct statuses, dates and task destinations", async () => {
  const portal = "https://onlineweb.zhihuishu.com/onlinestuh5";
  const flip = "https://wenda.zhihuishu.com/stu/courseInfo/homeworkExam?courseId=101";
  const smart = "https://ai-smart-course-student-pro.zhihuishu.com/singleCourse/taskAndExam/101/21";
  const result = await zhihuishuAdapter.readAll({ readPage: async (url, reader, [view], { world }) => {
    assert.equal(reader, view === "flip" ? readZhihuishuFlipPage : readZhihuishuPage);
    assert.equal(world, "MAIN");
    if (view === "courses") {
      assert.equal(url, portal);
      return { status: "ok", flip: [{ courseId: 101, name: "翻转课" }], agent: [], shared: [], smart: [
        { name: "智慧课程", url: "https://ai-smart-course-student-pro.zhihuishu.com/singleCourse/knowledgeStudy/101/21" }
      ] };
    }
    if (view === "flip") {
      assert.equal(url, flip);
      return { status: "ok", tasks: [{ homeworkId: 1, title: "已批阅作业", status: 4, isComplete: "0",
        paperId: 33, endTime: 1795874400000 }] };
    }
    assert.equal(url, smart + "?taskType=1&activeKey=TaskAndExam");
    return { status: "ok", mapUid: "1580600588868688454", tasks: [
      { id: 1, type: 1, taskName: "阶段测试", examStatus: 1, endTime: "2027-01-06 22:59:00" },
      { id: 2, type: 2, taskName: "线上期末测试", examStatus: 0, endTime: "2027-01-06T15:59:00.000+0000" }
    ] };
  } });
  assert.equal(result.status, "ok");
  const [graded, homework, exam] = result.rows.map(row => zhihuishuAdapter.normalize(row));
  assert.equal(graded.status, "done");
  assert.deepEqual(graded.facts, { zhihuishu_courseType: "flip", zhihuishu_statusCode: 4 });
  assert.deepEqual(exam.facts, { zhihuishu_courseType: "smart", zhihuishu_activityType: 2, zhihuishu_statusCode: 0 });
  assert.equal(graded.url, "https://hiexam.zhihuishu.com/atHomeworkExam/stu/homeworkQ/homeworkDetail/1/homeworkDetail/6/7/101");
  assert.notEqual(homework.id, graded.id);
  assert.deepEqual([homework.kind, homework.status, homework.dueAt],
    ["homework", "todo", Date.parse("2027-01-06T22:59:00+08:00")]);
  assert.deepEqual([exam.kind, exam.status, exam.dueAt], ["exam", "todo", Date.parse("2027-01-06T23:59:00+08:00")]);
  assert.equal(exam.url, smart + "?taskType=2&mapUid=1580600588868688454&activeKey=TaskAndExam");
});

test("Wisdom Tree retains only classification fields for agent and shared courses", async () => {
  const result = await zhihuishuAdapter.readAll({ readPage: async (_url, _reader, [view]) => {
    if (view === "courses") return {
      status: "ok", flip: [], smart: [],
      agent: [{ courseId: "A", name: "智课", url: "https://hike-teaching-center.polymas.com/stu-hike/agent-course-full/A/stu/task" }],
      shared: [{ courseId: 2, recruitId: 3, name: "共享课" }]
    };
    const task = view === "agent"
      ? { type: 7, topicId: "abc", title: "讨论", isUserReplied: "0", content: "不要缓存" }
      : { sourceId: "5", examName: "测验", flag: 1, state: "0", backStatus: 1, examMode: "online" };
    return { status: "ok", tasks: [task] };
  } });
  assert.deepEqual(result.rows.map(row => zhihuishuAdapter.normalize(row).facts), [
    { zhihuishu_courseType: "agent", zhihuishu_activityType: 7, zhihuishu_isUserReplied: false },
    { zhihuishu_courseType: "shared", zhihuishu_flag: 1, zhihuishu_statusCode: 0, zhihuishu_backStatus: 1, zhihuishu_examMode: "online" }
  ]);
});
