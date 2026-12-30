import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { educoderAdapter, readEducoderPage } from "../extension/backend/adapters/educoder.js";

const course = {
  identifier: "course1",
  name: "示例课堂",
  first_category_url: "/classrooms/course1/teaching_plan",
  is_accessible: true
};

function evaluateReader(view, document) {
  return runInNewContext(`(${readEducoderPage.toString()})(${JSON.stringify(view)})`, { document, setTimeout });
}

test("Educoder reads the signed-in classroom filter and its next page", async () => {
  let page = [{ identifier: "public1", name: "公开课堂" }];
  const root = {};
  root.stateNode = { current: root };
  const list = {
    "__reactFiber$fixture": {
      return: { return: root, get memoizedProps() {
        return { trackEventItems: ["教学课堂", "查看课堂详情"], dataSource: page, loading: false };
      } }
    }
  };
  const mine = {
    textContent: "我的", getClientRects: () => [{}],
    click: () => { page = [course]; }
  };
  const next = { click: () => { page = [{ ...course, identifier: "course2" }]; } };
  const document = {
    querySelectorAll: selector => selector.includes("aside") ? [mine] : selector.startsWith("div") ? [list] : [],
    querySelector: () => page[0] === course ? next : null
  };
  const result = JSON.parse(JSON.stringify(await evaluateReader("classrooms", document)));
  assert.equal(result.status, "ok");
  assert.deepEqual(result.courses.map(item => item.identifier), ["course1", "course2"]);
});

test("Educoder reads mounted learning plans and uses personal completion over class phase", async () => {
  const first = {
    item_id: 20, plan_stage_type: "NormalHomework", name: "尚未完成",
    is_finished: 0, btn_text: "进行中", status_code: "in_progress",
    times: { end_time: "2026-12-31 08:00:00" }
  };
  const lecture = {
    "__reactProps$fixture": { children: { props: { data: {
      plan_stages: [first, { ...first, item_id: 21, name: "已经完成", is_finished: 1 },
        { ...first, item_id: 22, name: "待发布", status_code: "pending" }]
    } } } }
  };
  const plan = await evaluateReader("plan", { querySelectorAll: () => [lecture] });
  const requests = [];
  const result = await educoderAdapter.readAll({ readPage: async (url, fn, [view], options) => {
    requests.push([url, view]);
    assert.equal(fn, readEducoderPage);
    assert.equal(options.world, "MAIN");
    return view === "classrooms" ? { status: "ok", courses: [
      course, { ...course, identifier: "restricted", is_accessible: false }
    ] } : plan;
  } });
  assert.equal(result.status, "ok");
  assert.deepEqual(requests, [
    ["https://www.educoder.net/classrooms", "classrooms"],
    ["https://www.educoder.net/classrooms/course1/teaching_plan", "plan"]
  ]);
  const tasks = result.rows.map(row => educoderAdapter.normalize(row));
  assert.deepEqual(tasks.map(task => [task.title, task.status]), [["尚未完成", "todo"], ["已经完成", "done"]]);
  assert.equal(tasks[0].id, "educoder:www.educoder.net:course1:homework:20");
  assert.deepEqual(tasks[0].facts, { educoder_rawStatus: "进行中", educoder_stageType: "NormalHomework", educoder_phase: "in_progress", educoder_finishCode: 0 });
  assert.equal(tasks[0].dueAt, Date.parse("2026-12-31T08:00:00+08:00"));
  assert.equal(tasks[0].url, "https://www.educoder.net/classrooms/course1/common_homework/20/detail?from=teaching_plan");
});

test("Educoder preserves errors from the browser reader and identifies unsupported classroom layouts", async () => {
  const expired = { status: "login_required" };
  assert.equal(await educoderAdapter.readAll({ readPage: async () => expired }), expired);
  const unsupported = { ...course, first_category_url: "/classrooms/course1/shixun_homework" };
  const result = await educoderAdapter.readAll({ readPage: async () => ({ status: "ok", courses: [unsupported] }) });
  assert.equal(result.status, "partial");
});

test("Educoder merges separate group homework pages with the learning plan", async () => {
  const group = { homework_id: 31, name: "项目", status: ["提交中"], un_commit_work: true,
    end_time_s: "2026-12-24 15:50:00" };
  const pages = [[group], [
    { ...group, homework_id: 32, un_commit_work: false },
    { ...group, homework_id: 33, un_commit_work: undefined },
    { ...group, homework_id: 35, un_commit_work: false },
    { ...group, homework_id: 34, status: ["待发布"] }
  ]];
  const lecture = { "__reactProps$fixture": { children: { props: { data: { plan_stages: [
    { item_id: 32, plan_stage_type: "GroupHomework", name: "已交项目", is_finished: 1 }
  ] } } } } };
  const plan = await evaluateReader("plan", {
    body: { innerText: "分组作业" }, querySelectorAll: () => [lecture]
  });
  const document = {
    querySelectorAll: selector => selector.includes("listContainer") ? pages[0].map(dataSource => ({
      "__reactFiber$fixture": { return: { memoizedProps: { dataSource } } }
    })) : [],
    querySelector: selector => selector.includes("pagination-next") && pages.length > 1
      ? { click: () => pages.shift() } : null
  };
  const result = await educoderAdapter.readAll({ readPage: async (url, fn, [view]) => {
    if (view === "classrooms") return { status: "ok", courses: [course] };
    if (view === "plan") return plan;
    assert.equal(url, "https://www.educoder.net/classrooms/course1/group_homework");
    return evaluateReader(view, document);
  } });
  assert.equal(result.status, "ok");
  const tasks = result.rows.map(row => educoderAdapter.normalize(row));
  assert.deepEqual(tasks.map(task => task.status), ["done", "todo", "unknown", "done"]);
  assert.equal(tasks[1].dueAt, Date.parse("2026-12-24T15:50:00+08:00"));
  assert.equal(tasks[1].url, "https://www.educoder.net/classrooms/course1/group_homework/31/detail");
});
