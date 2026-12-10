// Runs in the shared-course list tab and uses the site's signed-in list client.
export async function readZhihuishuSharedPage(view, course) {
  const partial = message => ({ status: "partial", message });
  const success = result => Number(result?.status ?? result?.code) === 200 &&
    ![-1, -2, -3].includes(Number(result.code));
  const { recruitId, courseId } = course;
  let schoolId;
  for (let attempt = 0; attempt < 40; attempt++) {
    for (let element = document.querySelector("#examStateTabWsj"); element; element = element.parentElement) {
      const page = element.__vue__;
      if (String(page?.param?.recruitId) === recruitId && String(page.param.courseId) === courseId) {
        // The page supplies its public-course school when applicable.
        schoolId = page.getSchoolId1;
        break;
      }
    }
    if (Number(schoolId) > 0 && typeof window.webpackJsonp === "function") break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!(Number(schoolId) > 0) || typeof window.webpackJsonp !== "function") {
    return partial("共享课作业考试页未加载当前课程和学校信息。");
  }

  // Webpack 2 exposes the already-loaded module cache to its chunk entry.
  const moduleId = "homework-together-shared-list";
  const client = window.webpackJsonp([], { [moduleId](module, _exports, require) {
    module.exports = Object.values(require.c).map(record => record.exports?.a).find(value =>
      typeof value?.getWorkLists === "function" && typeof value?.getExamTypeN === "function");
    delete require.c[moduleId];
    delete require.m[moduleId];
  } }, [moduleId]);
  if (!client) return partial("未识别共享课的作业考试接口。");

  const examType = await client.getExamTypeN({ recruitId, schoolId });
  const type = Number(examType?.rt ?? NaN);
  const examLists = {
    0: [],
    1: [["getStudentFinalExamN", "online"]],
    2: [["getStudentRoomExamN", "room"]],
    3: [["getStudentOfflineExamN", "offline"]]
  }[type];
  if (!success(examType) || !examLists) return partial("共享课未返回可识别的考试类型。");

  if (type === 2) {
    const makeup = await client.hasMakeupExamN({ recruitId });
    const hasMakeup = Number(makeup?.rt ?? NaN);
    if (!success(makeup) || ![0, 1].includes(hasMakeup)) return partial("共享课补考列表未完整加载。");
    if (hasMakeup === 1) examLists.push(["getStudentFinalExamN", "online"]);
  }

  function taskRecord(record, flag, examMode) {
    const { id, examId, examName, endDate, workCorrectEndTime, examCorrectEndDate, state,
      courseState, backStatus, reviewType, meetCourseType, cpOrderNumber } = record ?? {};
    const sourceId = examId || id;
    if (!((typeof sourceId === "number" && Number.isSafeInteger(sourceId) && sourceId > 0) ||
        (typeof sourceId === "string" && sourceId.trim())) || typeof examName !== "string" || !examName.trim()) return null;
    return { sourceId: String(sourceId).trim(), examName, endDate, workCorrectEndTime, examCorrectEndDate,
      state, courseState, backStatus, reviewType, meetCourseType, cpOrderNumber, flag, examMode };
  }

  async function readTab(flag) {
    const tasks = new Map();
    function add(records, examMode) {
      for (const record of records) {
        const task = taskRecord(record, flag, examMode);
        if (!task) return false;
        const key = JSON.stringify([Boolean(examMode), task.sourceId]);
        if (tasks.has(key)) return false;
        tasks.set(key, task);
      }
      return true;
    }

    let pageNum = 0;
    do {
      const result = await client.getWorkLists({ recruitId, courseId, flag, pageSize: 100, pageNum });
      const next = Number(result?.rt?.next ?? NaN);
      const list = result?.rt?.studentHomeworkList ?? (next === -1 ? [] : null);
      if (!success(result) || !Array.isArray(list) || !Number.isSafeInteger(next) ||
          (next !== -1 && (next <= pageNum || !list.length)) || !add(list, null)) return null;
      pageNum = next;
    } while (pageNum !== -1);

    for (const [method, examMode] of examLists) {
      const result = await client[method]({ recruitId, courseId, flag });
      const list = result?.rt;
      if (!success(result) || list === undefined || (list !== null && typeof list !== "object")) return null;
      const records = Array.isArray(list) ? list : list && Object.keys(list).length ? [list] : [];
      if (!add(records, examMode)) return null;
    }
    return tasks;
  }

  const [submitted, pending] = await Promise.all([readTab(2), readTab(1)]);
  if (!pending || !submitted) return partial("共享课的作业、测验或考试列表未完整加载。");
  return { status: "ok", tasks: [...new Map([...submitted, ...pending]).values()] };
}

export function formatZhihuishuSharedTask(course, task) {
  const title = task.examName.trim();
  const state = Number(task.state);
  const pending = task.flag === 1;
  const review = !pending && state === 3 && Number(task.reviewType) === 1;
  const chapter = Number(task.cpOrderNumber) > 0 || /^第[零〇一二两三四五六七八九十百千\d]+(?:章|节|单元)/u.test(task.cpOrderNumber ?? "");
  const quiz = Number(task.meetCourseType) === 1 ||
    ((chapter || /测验|测试|小测|自测/.test(title)) && !/作业|报告/.test(title));
  const kind = review ? "peer_review" : task.examMode ? "exam" : quiz ? "quiz" : "homework";
  const status = review || (pending && Number(task.backStatus) === 1) ? "needs_action" : state === 4 ? "done" :
    state === 3 || !pending ? "submitted" : task.examMode === "offline" ? "unknown" : "todo";
  return {
    sourceId: task.sourceId,
    title,
    kind,
    status,
    deadline: review ? task.examMode ? task.examCorrectEndDate : task.workCorrectEndTime :
      task.examMode === "offline" ? undefined : task.endDate,
    rawStatus: pending && !task.examMode && Number(task.courseState) === 1 ? "已截止" : "",
    url: course.url
  };
}
