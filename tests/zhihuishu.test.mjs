import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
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
      }
    }
  };
  const result = JSON.parse(JSON.stringify(await evaluateReader("courses", component)));
  assert.deepEqual(result, { status: "ok", flip: [{ courseId: 101, name: first.courseName },
    { courseId: 102, name: second.courseName }], smart: [] });
  assert.deepEqual(calls, ['{"pageNum":1,"pageSize":5}', '{"pageNum":2,"pageSize":5}', '{"status":3}']);
});

test("Wisdom Tree preserves the flip assignment data and rejects a repeated page", async () => {
  const sample = { homeworkId: 1, title: "单元作业", status: 4, paperId: 33, endTime: 1795874400000 };
  const homeworkData = Array.from({ length: 20 }, (_, index) => ({ ...sample, homeworkId: index + 1 }));
  const component = {
    $api: { async getHomeworkList(params) {
      assert.equal(params.completeTab, 0);
      const list = params.pageIndex === 1 ? homeworkData : [{ ...sample, homeworkId: 21 }];
      return { status: "200", rt: { rowCount: 21, list } };
    } }
  };
  const course = { courseId: "101" };
  const result = await evaluateReader("flip", component, course);
  assert.equal(result.status, "ok");
  assert.equal(result.tasks.length, 21);
  assert.equal(result.tasks[20].endTime, sample.endTime);

  component.$api.getHomeworkList = async params => ({ status: "200", rt: { rowCount: 21,
    list: params.pageIndex === 1 ? homeworkData : [sample] } });
  assert.equal((await evaluateReader("flip", component, course)).status, "partial");
});

test("Wisdom Tree merges the two course families with distinct statuses, dates and task destinations", async () => {
  const portal = "https://onlineweb.zhihuishu.com/onlinestuh5";
  const flip = "https://wenda.zhihuishu.com/stu/courseInfo/homeworkExam?courseId=101";
  const smart = "https://ai-smart-course-student-pro.zhihuishu.com/singleCourse/taskAndExam/101/21";
  const result = await zhihuishuAdapter.readAll({ readPage: async (url, reader, [view], { world }) => {
    assert.equal(reader, readZhihuishuPage);
    assert.equal(world, "MAIN");
    if (view === "courses") {
      assert.equal(url, portal);
      return { status: "ok", flip: [{ courseId: 101, name: "翻转课" }], smart: [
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
  assert.equal(graded.url, "https://hiexam.zhihuishu.com/atHomeworkExam/stu/homeworkQ/homeworkDetail/1/homeworkDetail/6/7/101");
  assert.notEqual(homework.id, graded.id);
  assert.deepEqual([homework.kind, homework.status, homework.dueAt],
    ["homework", "todo", Date.parse("2027-01-06T22:59:00+08:00")]);
  assert.deepEqual([exam.kind, exam.status, exam.dueAt], ["exam", "todo", Date.parse("2027-01-06T23:59:00+08:00")]);
  assert.equal(exam.url, smart + "?taskType=2&mapUid=1580600588868688454&activeKey=TaskAndExam");
});
