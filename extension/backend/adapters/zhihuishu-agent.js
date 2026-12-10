// Runs in the signed-in AI 智课 tab and reuses its read-only list client.
export async function readZhihuishuAgentPage(view, course) {
  const partial = message => ({ status: "partial", message });
  const listPath = "/student-course/activityTask/list";
  const pageSize = 20;

  async function waitFor(read) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  if (view !== "agent" || !location.pathname.replace(/\/$/, "").endsWith(`/${course.courseId}/stu/task`)) {
    return partial("未打开 AI 智课的「我的任务」。");
  }

  const asset = await waitFor(() => {
    if (!document.querySelector("#teachingActWrap")) return;
    const resources = performance.getEntriesByType("resource").map(entry => new URL(entry.name));
    if (!resources.some(url => url.pathname.endsWith(listPath))) return;
    return resources.find(url => url.origin === location.origin &&
      /^\/(?:custom_)?agent_course_app\/assets\/index-[\w-]+\.js$/.test(url.pathname));
  });
  if (!asset) return partial("未识别 AI 智课的通用「我的任务」列表。");

  try {
    const exports = Object.values(await import(asset.href));
    const list = exports.find(value => typeof value === "function" &&
      Function.prototype.toString.call(value).includes(listPath));
    const useCourseStore = exports.find(value => typeof value === "function" && value.$id === "GlobalState");
    if (!list || !useCourseStore) return partial("未识别 AI 智课的任务接口。");
    const store = useCourseStore();
    const term = await waitFor(() => store.currentTerm?.term);
    if (!term) return partial("未识别 AI 智课的当前学期。");

    const tasks = [];
    const seen = new Set();
    let total;
    for (let pageNum = 1; pageNum === 1 || tasks.length < total; pageNum++) {
      const result = await list({ term, courseId: course.courseId, pageNum, pageSize, keyword: "", type: "",
        status: [], completed: "", filterType: "", timeSortField: 0, requestSource: 2 });
      const data = result?.data;
      const rawCount = data?.totalCount;
      const count = typeof rawCount === "number" || (typeof rawCount === "string" && /^\d+$/.test(rawCount))
        ? Number(rawCount) : NaN;
      const page = data?.activityTaskList ?? (count === 0 ? [] : null);
      if (Number(result?.code) !== 200 || !Number.isSafeInteger(count) || count < 0 ||
          (pageNum > 1 && count !== total) || !Array.isArray(page) ||
          tasks.length + page.length > count || (!page.length && tasks.length < count)) {
        return partial("AI 智课任务分页未完整加载。");
      }
      total = count;

      for (const task of page) {
        if (!task || typeof task !== "object" || Array.isArray(task)) {
          return partial("AI 智课返回了无效的任务记录。");
        }
        const { activityTaskId, topicId, title, type, isCompleted, isScored, isUserReplied, isRedo } = task;
        const discussion = Number(type) === 7;
        const identity = discussion ? topicId || activityTaskId : activityTaskId;
        if (identity != null && identity !== "") {
          const key = `${discussion}/${identity}`;
          if (seen.has(key)) return partial("AI 智课任务分页返回了重复记录。");
          seen.add(key);
        }

        const windows = Array.isArray(task.classTaskTimeList) ? task.classTaskTimeList : [];
        const classId = task.classId || store?.currentClass?.classId;
        const classWindow = classId && windows.find(window => String(window?.classId) === String(classId));
        const endTime = classWindow?.endTime || (windows.length === 1 ? windows[0]?.endTime : null) || task.endTime;
        tasks.push({ activityTaskId, topicId, title, type, isCompleted, isScored, isUserReplied, isRedo, endTime });
      }
    }
    return { status: "ok", tasks };
  } catch {
    return partial("AI 智课的任务列表读取失败。");
  }
}

// The default task view renders type 10 as a flipped learning path.
const agentKinds = new Map([
  [2, "homework"], [4, "exam"], [5, "homework"], [6, "homework"], [7, "course_task"], [9, "homework"],
  [11, "exam"], [12, "exam"], [14, "homework"], [101, "homework"], [102, "exam"]
]);

export function formatZhihuishuAgentTask(course, task) {
  const type = Number(task.type);
  const kind = agentKinds.get(type);
  if (!kind) return undefined;

  const positive = value => value === true || value === 1 || value === "1";
  const negative = value => value === false || value === 0 || value === "0";
  const discussion = type === 7;
  const complete = discussion ? task.isUserReplied : task.isCompleted;
  let status = "unknown";
  if (!discussion && positive(task.isRedo)) status = "needs_action";
  else if (positive(complete)) status = !discussion && negative(task.isScored) ? "submitted" : "done";
  else if (negative(complete)) status = "todo";

  const identity = discussion ? task.topicId || task.activityTaskId : task.activityTaskId;
  const validId = (typeof identity === "string" || Number.isSafeInteger(identity)) && /^[\w-]+$/.test(identity);
  return {
    sourceId: validId ? String(identity) : null,
    title: typeof task.title === "string" ? task.title.trim() : "",
    kind,
    status,
    deadline: task.endTime,
    url: course.url
  };
}
