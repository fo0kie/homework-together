import { pickTaskFacts } from "../task-fields.js";
import { normalizeTask } from "../task.js";
import { formatZhihuishuAgentTask, readZhihuishuAgentPage } from "./zhihuishu-agent.js";
import { formatZhihuishuFlipTask, readZhihuishuFlipPage } from "./zhihuishu-flip.js";
import { formatZhihuishuSharedTask, readZhihuishuSharedPage } from "./zhihuishu-shared.js";

const id = "zhihuishu";
const portalOrigin = "https://onlineweb.zhihuishu.com";
const flipOrigin = "https://wenda.zhihuishu.com";
const smartOrigin = "https://ai-smart-course-student-pro.zhihuishu.com";
const homeworkOrigin = "https://hiexam.zhihuishu.com";
const agentOrigin = "https://hike-teaching-center.polymas.com";
const sharedOrigin = "https://onlineexamh5new.zhihuishu.com";
const entryUrl = portalOrigin + "/onlinestuh5";

// These readers run in the signed-in page. Use the site's list clients so the
// extension does not need to copy authentication parameters or open a task.
export async function readZhihuishuPage(view, course) {
  const partial = message => ({ status: "partial", message });
  const success = result => Number(result?.code ?? result?.status) === 200;

  async function waitFor(read) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }

  function pageComponent(selector, matches) {
    for (let element = document.querySelector(selector); element; element = element.parentElement) {
      for (let vm = element.__vue__; vm; vm = vm.$parent) {
        if (matches(vm)) return vm;
      }
    }
  }

  if (view === "courses") {
    const page = await waitFor(() => pageComponent("#flipLessoned", vm =>
      Array.isArray(vm.courseList) && vm.pageData && vm.filpLoading === false &&
      typeof vm.$api?.getFilpCourseListApi === "function" && typeof vm.$api?.getAiCourseList === "function"));
    if (!page) return partial("智慧树学生首页未加载完整的课程列表。");

    const flip = [];
    let totalPages = 1;
    for (let nextPage = 1; nextPage <= totalPages; nextPage++) {
      const result = await page.$api.getFilpCourseListApi({ ...page.pageData, pageNum: nextPage });
      const data = result?.rt;
      const pages = Number(data?.totalPages);
      // The site sends pageNum=0 even for later pages. Its totalPages is usable.
      if (!success(result) || !Number.isSafeInteger(pages) || pages < 0 ||
          !Array.isArray(data.pageList) || (pages > 1 && !data.pageList.length) ||
          (nextPage > 1 && pages !== totalPages)) {
        return partial("智慧树翻转课分页未完整加载。");
      }
      totalPages = pages;
      flip.push(...data.pageList);
    }
    if (new Set(flip.map(item => String(item.courseId))).size !== flip.length) {
      return partial("智慧树翻转课分页返回了重复课程。");
    }

    const current = await page.$api.getAiCourseList({ status: 3 });
    if (!success(current) || !Array.isArray(current.rt)) return partial("智慧课程列表未完整加载。");
    // The portal chooses the correct site for each version. Only follow the
    // new-format course links that use the task list supported by this adapter.
    const smart = current.rt.length ? await waitFor(() => {
      const cards = [...document.querySelectorAll("#aiCourseed .datalist")];
      if (cards.length !== current.rt.length) return;
      return cards.map(card => card.querySelector("a.courseName[href]"))
        .filter(Boolean).map(link => ({ name: link.textContent.trim(), url: link.href }));
    }) : [];
    if (!smart) return partial("智慧课程入口未完整加载。");

    async function collectCourses(load, countKey, listKey) {
      const items = [];
      let total;
      for (let number = 1; number === 1 || items.length < total; number++) {
        const result = await load(number);
        const count = Number(result?.[countKey]);
        const list = result?.[listKey] ?? (count === 0 ? [] : null);
        if (!Number.isSafeInteger(count) || count < items.length || !Array.isArray(list) ||
            (number > 1 && count !== total) || (!list.length && items.length < count)) return null;
        total = count;
        items.push(...list);
      }
      return items.length === total ? items : null;
    }

    const [agentRecords, activeShared, completedShared] = await Promise.all([
      collectCourses(async number => {
        const result = await page.$api.getAgentCourseListApi({ term: "", status: 2, keyword: "", crateCourseType: "",
          page: number, size: 20, allCourse: false });
        return success(result) ? result.data : null;
      }, "total", "list"),
      ...[0, 1].map(status => collectCourses(async pageNo => {
        const result = await page.$api.queryShareCourseInfo({ status, pageNo, pageSize: 20 });
        return success(result) ? result.result : null;
      }, "totalCount", "courseOpenDtos"))
    ]);
    if (!agentRecords) return partial("AI 智课课程列表未完整加载。");
    if (!activeShared || !completedShared) return partial("共享课课程列表未完整加载。");

    const agent = [];
    for (const { courseId, courseName, courseType, isFrozen } of agentRecords) {
      if (courseType !== "hikeAiCourse" || isFrozen === true || Number(isFrozen) === 1) continue;
      const result = await page.$api.querySchoolCustomizationConfig({ schoolId: page.authMsg?.schoolId,
        courseId, courseType, clientType: "STUDENT", configType: "REDIRECT" });
      const url = result?.data?.value?.url;
      if (!success(result) || typeof url !== "string") return partial(`未找到 AI 智课「${courseName}」的课程入口。`);
      agent.push({ courseId, name: courseName, url });
    }

    return {
      status: "ok",
      flip: flip.map(({ courseId, courseName }) => ({ courseId, name: courseName })),
      smart, agent,
      shared: [...activeShared, ...completedShared].filter(record => Number(record.courseType) !== 5)
        .map(({ courseId, recruitId, courseName }) => ({ courseId, recruitId, name: courseName }))
    };
  }

  // The course page loads this same-origin module for its own task tabs.
  // Locate the current asset by name so a deployment hash change is harmless.
  const asset = await waitFor(() => performance.getEntriesByType("resource").map(entry => entry.name).find(name => {
    const url = new URL(name);
    return url.origin === location.origin && /^\/assets\/runApi-[\w-]+\.js$/.test(url.pathname);
  }));
  if (!asset) return partial("智慧课程未加载作业考试模块。");
  const module = await import(asset);
  const client = Object.values(module).find(value =>
    typeof value?.queryCourseTaskType === "function" && typeof value?.getTaskList === "function");
  if (!client) return partial("未识别智慧课程的任务读取接口。");

  const summary = await client.queryCourseTaskType({ courseId: course.courseId, classId: course.classId });
  if (!success(summary) || !Array.isArray(summary.data)) return partial("智慧课程未返回任务分类。");
  const tasks = [];
  for (const { taskType, count } of summary.data.filter(item => [1, 2].includes(Number(item.taskType)))) {
    const type = Number(taskType);
    const lists = await Promise.all([0, 1].map(status => client.getTaskList({
      courseId: course.courseId, taskType: type, taskName: "", status
    })));
    if (!lists.every(list => success(list) && Array.isArray(list.data))) return partial("智慧课程任务列表未完整加载。");

    const byId = new Map(lists.flatMap(list => list.data).map(task => [String(task.id), task]));
    if (byId.size !== Number(count)) return partial("智慧课程任务条数与官网不一致。");
    for (const task of byId.values()) {
      const { id, taskName, examStatus, endTime, latestSubmitTime, peerReviewEndTime,
        examTestId, examPaperId, withoutQFlag, submitMode } = task;
      tasks.push({ id, taskName, examStatus, endTime, latestSubmitTime, peerReviewEndTime,
        examTestId, examPaperId, withoutQFlag, submitMode, type });
    }
  }
  return { status: "ok", tasks, mapUid: new URL(location.href).searchParams.get("mapUid") };
}

function numericId(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  return /^[1-9]\d*$/.test(String(value)) ? String(value) : null;
}

function smartListUrl(course, type) {
  const url = new URL(`/singleCourse/taskAndExam/${course.courseId}/${course.classId}`, smartOrigin);
  url.searchParams.set("taskType", String(type));
  if (course.mapUid) url.searchParams.set("mapUid", course.mapUid);
  url.searchParams.set("activeKey", "TaskAndExam");
  return url.href;
}

function readCourses(result) {
  const courses = new Map();
  for (const record of result.flip) {
    const courseId = numericId(record.courseId);
    if (!courseId || !record.name?.trim()) return null;
    const url = new URL("/stu/courseInfo/homeworkExam", flipOrigin);
    url.searchParams.set("courseId", courseId);
    courses.set("flip-" + courseId, { view: "flip", courseId, name: record.name.trim(), url: url.href });
  }
  for (const record of result.smart) {
    const url = new URL(record.url);
    const ids = url.pathname.match(/^\/singleCourse\/(?:knowledgeStudy|taskAndExam)\/([1-9]\d*)\/([1-9]\d*)\/?$/);
    if (url.origin !== smartOrigin || !ids || !record.name) continue;
    const [, courseId, classId] = ids;
    const course = { view: "smart", courseId, classId, name: record.name, mapUid: numericId(url.searchParams.get("mapUid")) };
    courses.set(`smart-${courseId}-${classId}`, { ...course, url: smartListUrl(course, 1) });
  }
  for (const record of result.agent) {
    const url = URL.canParse(record.url) && new URL(record.url);
    const path = url && url.pathname.match(/^\/(?:custom-stu-hike\/|stu-hike\/)?agent-course-full\/([\w-]+)\/stu\/(?:course-home|task)\/?$/);
    if (!path || url.origin !== agentOrigin || path[1] !== String(record.courseId) || !record.name?.trim()) return null;
    url.pathname = url.pathname.replace(/\/(?:course-home|task)\/?$/, "/task");
    courses.set(`agent-${record.courseId}`, { view: "agent", courseId: path[1], name: record.name.trim(), url: url.href });
  }
  for (const record of result.shared) {
    const recruitId = numericId(record.recruitId);
    const courseId = numericId(record.courseId);
    if (!recruitId || !courseId || !record.name?.trim()) return null;
    const url = `${sharedOrigin}/stuExamWeb.html#/webExamList?eid=${recruitId}`;
    courses.set(`shared-${recruitId}`, { view: "shared", recruitId, courseId, name: record.name.trim(), url });
  }
  return courses;
}

const smartStatuses = { 0: "todo", 1: "todo", 5: "done", 6: "done", 7: "todo", 8: "needs_action",
  9: "needs_action", 10: "needs_action", 12: "todo", 13: "needs_action", 15: "needs_action" };

function smartTask(course, task) {
  const sourceId = numericId(task.id);
  const code = Number(task.examStatus);
  const kind = task.type === 2 ? "exam" : "homework";
  const testId = numericId(task.examTestId);
  const paperId = numericId(task.examPaperId);
  let url = smartListUrl(course, task.type);
  if (kind === "homework" && sourceId && testId && paperId && course.mapUid &&
      (task.withoutQFlag === true || Number(task.withoutQFlag) === 1) && Number(task.submitMode) !== 2 && [5, 6].includes(code)) {
    url = `${smartOrigin}/testDetail/${course.courseId}/${course.classId}/${testId}/${paperId}/${sourceId}` +
      `?examType=0&mapUid=${course.mapUid}&currentLabel=1`;
  }
  const deadline = (code === 13 ? task.peerReviewEndTime : [8, 9].includes(code) ? task.latestSubmitTime : null) || task.endTime;
  return { sourceId, title: task.taskName?.trim(), kind, status: smartStatuses[code] ?? "unknown",
    rawStatus: code === 7 ? "已截止" : "", deadline, url };
}

const courseReaders = {
  flip: { read: readZhihuishuFlipPage, format: formatZhihuishuFlipTask },
  smart: { read: readZhihuishuPage, format: smartTask },
  agent: { read: readZhihuishuAgentPage, format: formatZhihuishuAgentTask },
  shared: { read: readZhihuishuSharedPage, format: formatZhihuishuSharedTask }
};

export const zhihuishuAdapter = {
  id,
  name: "智慧树",
  entryUrl,
  origins: [portalOrigin, flipOrigin, smartOrigin, agentOrigin, sharedOrigin].map(origin => origin + "/*"),
  async readAll({ readPage }) {
    const options = { world: "MAIN" };
    const list = await readPage(entryUrl, readZhihuishuPage, ["courses"], options);
    if (list.status !== "ok") return list;

    const courses = readCourses(list);
    if (!courses) return { status: "partial", message: "智慧树课程缺少名称或标识。" };

    const rows = [];
    const entries = [...courses];
    for (let offset = 0; offset < entries.length; offset += 3) {
      const results = await Promise.all(entries.slice(offset, offset + 3).map(async ([courseId, course]) => {
        const { read, format } = courseReaders[course.view];
        const result = await readPage(course.url, read, [course.view, course], options);
        if (result.status !== "ok") return { ...result, message: `${course.name}：${result.message || "未读取到任务。"}` };

        if (course.view === "smart") course.mapUid = numericId(result.mapUid) || course.mapUid;
        const tasks = result.tasks.map(task => {
          const row = format(course, task);
          if (!row) return;
          return {
            ...row, ...pickTaskFacts(id, task), courseType: course.view, activityType: task.type,
            statusCode: task.status ?? task.examStatus ?? task.state
          };
        }).filter(Boolean);
        if (tasks.some(task => !task.sourceId || !task.title)) {
          return { status: "partial", message: `${course.name}有任务缺少标题或标识。` };
        }
        return { status: "ok", tasks: tasks.map(task => ({ ...task, courseId, course: course.name })) };
      }));
      const failure = results.find(result => result.status !== "ok");
      if (failure) return failure;
      for (const result of results) rows.push(...result.tasks);
    }
    return { status: "ok", rows };
  },
  normalize(row) {
    const deadline = typeof row.deadline === "string" ? row.deadline.replace(/([+-]\d{2})(\d{2})$/, "$1:$2") : row.deadline;
    return normalizeTask(id, { ...row, deadline, entryUrl }, host =>
      [flipOrigin, smartOrigin, homeworkOrigin, agentOrigin, sharedOrigin].includes("https://" + host));
  }
};
