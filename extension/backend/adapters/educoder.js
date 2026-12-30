import { normalizeTask } from "../task.js";

const id = "educoder";
const origin = "https://www.educoder.net";
const entryUrl = origin + "/classrooms";

// This reader runs in the classroom tab. React props contain the destinations and
// personal completion flags for the cards rendered by Educoder's own client.
export async function readEducoderPage(view) {
  const partial = message => ({ status: "partial", message });

  async function waitFor(read) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }

  function reactValue(element, prefix) {
    const key = Object.keys(element).find(name => name.startsWith(prefix));
    return key ? element[key] : undefined;
  }

  function currentFiber(element) {
    const fiber = reactValue(element, "__reactFiber$");
    if (!fiber) return;
    let root = fiber;
    while (root.return) root = root.return;
    return root.stateNode?.current === root ? fiber : fiber.alternate ?? fiber;
  }

  function classroomList() {
    for (const list of document.querySelectorAll('div[class*="list___"]')) {
      let fiber = currentFiber(list);
      for (; fiber; fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (props?.trackEventItems?.[1] === "查看课堂详情" && Array.isArray(props.dataSource)) return props;
      }
    }
  }

  function nextClassroomPage() {
    const standard = document.querySelector(".ant-pagination-next:not(.ant-pagination-disabled) button");
    if (standard) return standard;
    return [...document.querySelectorAll('[class*="quickPager___"] > div')].find(button =>
      button.textContent.trim() === "下一页" &&
      ![...button.classList].some(name => name.startsWith("disabled___")));
  }

  if (view === "classrooms") {
    const filters = '[class*="tabs___"] > span, aside, [role="tab"]';
    const mine = await waitFor(() => [...document.querySelectorAll(filters)].find(tab =>
      tab.textContent.trim() === "我的" && tab.getClientRects().length));
    if (!mine) {
      if ([...document.querySelectorAll("a, button, span")].some(element =>
        element.textContent.trim() === "登录" && element.getClientRects().length)) {
        return { status: "login_required", message: "请在头歌官网登录后刷新。" };
      }
      return partial("未找到头歌的「我的」课堂入口。");
    }

    const readyList = previous => {
      const props = classroomList();
      if (props && !props.loading && props.dataSource !== previous) return props.dataSource;
    };
    let page = await waitFor(() => readyList());
    if (!page) return partial("未识别头歌的课堂列表。");

    mine.click();
    const courses = new Map();
    while (true) {
      page = await waitFor(() => readyList(page));
      if (!page) return partial("头歌的个人课堂列表没有完整加载。");
      for (const course of page) {
        const { identifier, name, first_category_url, is_accessible } = course;
        if (!identifier || !name || courses.has(identifier)) return partial("头歌的课堂列表有缺失或重复。");
        courses.set(identifier, { identifier, name, first_category_url, is_accessible });
      }
      const next = nextClassroomPage();
      if (!next) return { status: "ok", courses: [...courses.values()] };
      if (!page.length) return partial("头歌课堂分页未返回数据。");
      next.click();
    }
  }

  if (view === "groups") {
    const seen = new Set();
    const tasks = [];
    while (true) {
      const page = await waitFor(() => {
        const cards = [...document.querySelectorAll('[class*="listContainer___"]')];
        if (!cards.length) {
          if (!seen.size && document.querySelector(".ant-empty")) return [];
          return;
        }
        const items = cards.map(card => currentFiber(card)?.return?.memoizedProps?.dataSource);
        if (items.every(item => item?.homework_id && !seen.has(String(item.homework_id)))) return items;
      });
      if (!page) return partial("头歌分组作业列表没有完整加载。");
      for (const item of page) {
        const key = String(item.homework_id);
        if (seen.has(key)) return partial("头歌分组作业列表有重复。");
        seen.add(key);
        if (item.is_archive || item.status?.includes("待发布")) continue;
        tasks.push({
          item_id: item.homework_id, plan_stage_type: "GroupHomework", name: item.name,
          is_finished: item.un_commit_work === true ? 0 : item.un_commit_work === false ? 1 : undefined,
          deadline: item.end_time_s || item.end_time, btn_text: item.status?.[0], standalone: true
        });
      }
      const next = nextClassroomPage();
      if (!next) return { status: "ok", tasks };
      next.click();
    }
  }

  const plans = await waitFor(() => {
    const lectures = [...document.querySelectorAll("[data-lecture-id]")];
    if (!lectures.length) {
      if (document.querySelector(".ant-empty") && document.body.innerText.includes("学习计划")) return [];
      return;
    }
    const mounted = lectures.map(lecture => reactValue(lecture, "__reactProps$")?.children?.props);
    if (!mounted.every(item => Array.isArray(item?.data?.plan_stages) && !item.childrenLoading)) return;
    return mounted.map(({ data }) => data);
  });
  if (!plans) return partial("未识别头歌的学习计划，请在官网确认课堂可打开。");
  if (plans.some(plan => plan.is_need_get_children && Number(plan.plan_stage_size) > 0 && !plan.plan_stages.length)) {
    return partial("头歌有学习计划分组尚未加载。");
  }

  const tasks = [];
  const groups = plans.map(plan => plan.plan_stages);
  while (groups.length) {
    for (const item of groups.pop()) {
      const { item_id, plan_stage_type, name, is_finished, btn_text, status_code, times, end_time } = item;
      tasks.push({
        item_id, plan_stage_type, name, is_finished, btn_text, status_code,
        deadline: times?.end_time || end_time
      });
      if (Array.isArray(item.children) && item.children.length) groups.push(item.children);
    }
  }
  return { status: "ok", tasks, hasGroups: document.body?.innerText.includes("分组作业") };
}

const taskTypes = {
  NormalHomework: ["homework", "common_homework"],
  GroupHomework: ["homework", "group_homework"],
  PracticeHomework: ["homework", "shixun_homework"],
  HackHomework: ["homework", ""],
  Exercise: ["exam", "exercise"]
};

export const educoderAdapter = {
  id,
  name: "头歌",
  entryUrl,
  origins: [origin + "/*"],
  async readAll({ readPage }) {
    const pageOptions = { world: "MAIN" };
    const list = await readPage(entryUrl, readEducoderPage, ["classrooms"], pageOptions);
    if (list.status !== "ok") return list;

    const courses = list.courses.filter(course => course.is_accessible !== false);
    const withPlan = courses.filter(course =>
      /^[a-z0-9_-]+$/i.test(course.identifier) &&
      course.first_category_url === "/classrooms/" + course.identifier + "/teaching_plan");
    if (courses.length && !withPlan.length) {
      return { status: "partial", message: "头歌暂支持以「学习计划」为入口的课堂。" };
    }

    const rows = [];
    for (const course of withPlan) {
      const coursePath = "/classrooms/" + course.identifier;
      const planUrl = origin + course.first_category_url;
      const result = await readPage(planUrl, readEducoderPage, ["plan"], pageOptions);
      if (result.status !== "ok") return result;
      if (result.hasGroups) {
        const groups = await readPage(origin + coursePath + "/group_homework", readEducoderPage, ["groups"], pageOptions);
        if (groups.status !== "ok") return groups;
        const planned = new Set(result.tasks.filter(task => task.plan_stage_type === "GroupHomework")
          .map(task => String(task.item_id)));
        result.tasks.push(...groups.tasks.filter(task => !planned.has(String(task.item_id))));
      }
      for (const task of result.tasks) {
        const type = Object.hasOwn(taskTypes, task.plan_stage_type) && taskTypes[task.plan_stage_type];
        if (!type || task.status_code === "pending" || task.btn_text === "待发布") continue;
        if (!/^\d+$/.test(String(task.item_id)) || !task.name?.trim()) {
          return { status: "partial", message: "头歌有学习任务缺少标题或标识。" };
        }
        const [kind, section] = type;
        const url = section
          ? coursePath + "/" + section + "/" + task.item_id + "/detail" + (task.standalone ? "" : "?from=teaching_plan")
          : planUrl;
        rows.push({
          sourceId: String(task.item_id),
          courseId: course.identifier,
          course: course.name,
          title: task.name.trim(),
          kind,
          // The classroom's display phase is shared by the whole class.
          status: task.is_finished === 1 ? "done" : [0, 2].includes(task.is_finished) ? "todo" : "unknown",
          deadline: task.deadline,
          rawStatus: task.btn_text,
          stageType: task.plan_stage_type,
          phase: task.status_code,
          finishCode: task.is_finished,
          url
        });
      }
    }
    return { status: "ok", rows };
  },
  normalize(row) {
    return normalizeTask(id, { ...row, entryUrl });
  }
};
