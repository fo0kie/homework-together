// Runs in the course tab and reads the same two lists as the website.
export async function readZhihuishuFlipPage(_view, course) {
  function findClient() {
    for (let element = document.querySelector(".work-exam"); element; element = element.parentElement) {
      for (let vm = element.__vue__; vm; vm = vm.$parent) {
        const api = vm.$api;
        if (typeof api?.getHomeworkList === "function" && typeof api.getExamList === "function") return api;
      }
    }
  }

  let api;
  for (let attempt = 0; attempt < 50 && !api; attempt++) {
    api = findClient();
    if (!api) await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!api) return { status: "partial", message: "未识别翻转课的作业考试列表。" };

  async function readList(load, kind) {
    const pageSize = 20;
    const tasks = [];
    const seen = new Set();
    let total;
    for (let pageIndex = 1; pageIndex === 1 || (pageIndex - 1) * pageSize < total; pageIndex++) {
      const response = await load({ courseId: course.courseId, pageIndex, pageSize, key: "", completeTab: 0 });
      const { rowCount, list } = response?.rt ?? {};
      const emptyFirstPage = pageIndex === 1 && rowCount === null && Array.isArray(list) && list.length === 0;
      const count = emptyFirstPage ? 0 : Number(rowCount ?? NaN);
      if (Number(response?.code ?? response?.status) !== 200 || rowCount === "" ||
          !Number.isSafeInteger(count) || count < 0 || (pageIndex > 1 && count !== total) ||
          !Array.isArray(list) || list.length !== Math.min(pageSize, count - (pageIndex - 1) * pageSize)) return null;
      total = count;
      for (const task of list) {
        if (task?.homeworkId == null || seen.has(String(task.homeworkId))) return null;
        seen.add(String(task.homeworkId));
        const { homeworkId, title, endTime, status } = task;
        const fields = kind === "exam" ? { examDateStatus: task.examDateStatus, submitOption: task.submitOption,
          inExam: task.inExam, makeUp: task.makeUp } : { homeworkEndDate: task.homeworkEndDate,
          isEndSubmit: task.isEndSubmit, paperId: task.paperId };
        tasks.push({ homeworkId, title, endTime, status, kind, ...fields });
      }
    }
    return tasks;
  }

  const [homework, exams] = await Promise.all([
    readList(params => api.getHomeworkList(params), "homework"),
    readList(params => api.getExamList(params), "exam")
  ]);
  if (!homework || !exams) return { status: "partial", message: "翻转课作业或考试分页未完整加载。" };
  return { status: "ok", tasks: [...homework, ...exams] };
}

const homeworkOrigin = "https://hiexam.zhihuishu.com";
const statuses = { 1: "todo", 2: "needs_action", 3: "submitted", 4: "done", 5: "done" };

export function formatZhihuishuFlipTask(course, task) {
  const id = String(task.homeworkId);
  const sourceId = /^[1-9]\d*$/.test(id) && (typeof task.homeworkId !== "number" || Number.isSafeInteger(task.homeworkId)) ? id : null;
  const title = task.title?.trim();
  const code = Number(task.status);
  let status = statuses[code] ?? "unknown";

  if (task.kind === "exam") {
    const online = Number(task.submitOption) === 1;
    const ended = Number(task.examDateStatus) === 3;
    const absent = task.inExam === false || task.inExam === 0 || task.inExam === "0";
    if (online && ended && absent && code !== 5) status = "todo";
    if (!online && (status === "todo" || status === "needs_action")) status = "unknown";
    return {
      sourceId, title: title && Number(task.makeUp) === 1 && !title.includes("补考") ? `补考 · ${title}` : title,
      kind: "exam", status, deadline: task.endTime, url: course.url,
      rawStatus: online && ended && (status === "todo" || status === "needs_action") ? "已截止" : ""
    };
  }

  let url = course.url;
  if (sourceId && statuses[code] && /^\d+$/.test(String(task.paperId))) {
    const route = Number(task.paperId) === 0 ? `${code}/1` : code === 5 ? "6/8" :
      code === 1 && Number(task.isEndSubmit) !== 1 ? "6/6" : "6/7";
    url = `${homeworkOrigin}/atHomeworkExam/stu/homeworkQ/homeworkDetail/${sourceId}/homeworkDetail/${route}/${course.courseId}`;
  }
  return { sourceId, title, kind: "homework", status, deadline: task.endTime || task.homeworkEndDate, url };
}
