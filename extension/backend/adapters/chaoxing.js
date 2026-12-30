import { exactDeadline, isOverdue, isPending, normalizeTask } from "../task.js";
import { chaoxingActivityTypes } from "./chaoxing-activity-types.js";

const entryUrl = "https://mooc1-api.chaoxing.com/work/stu-work";
const entryOrigin = new URL(entryUrl).origin;
const desktopWorkList = entryOrigin + "/mooc-ans/mooc2/work/all-task";
const desktopOrigin = "https://mooc1.chaoxing.com";
const courseEntry = desktopOrigin + "/mooc-ans/visit/stucoursemiddle";
const courseTaskOrigin = "https://mobilelearn.chaoxing.com";
const activityListUrl = courseTaskOrigin + "/v2/apis/active/student/activelist";
const courseTaskSubmissionUrl = courseTaskOrigin + "/v2/apis/taskStu/getMyGroupInfo";
const loginUrl = "https://i.chaoxing.com/";
const beijingYear = new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Asia/Shanghai" });

export function parseChaoxingDeadline(labels, observedAt) {
  // The detail page includes the year for cross-year dates and omits it for dates this year.
  const pattern = /^截止时间\s*[：:]?\s*(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})日?\s*(\d{1,2})[:时](\d{2})(?:[:分](?:(\d{2})秒?)?)?\s*$/;
  const matches = labels.map(label => label.trim().match(pattern)).filter(Boolean);
  const match = matches.find(parts => parts[1]) ?? matches[0];
  if (!match) return null;

  const [, year, month, day, hour, minute, second = "00"] = match;
  const fullYear = year || beijingYear.format(observedAt);
  return exactDeadline(fullYear + "-" + month + "-" + day + " " + hour + ":" + minute + ":" + second);
}

export function parseChaoxingLists(work, exam, origin) {
  const recognizedWork = work.querySelector("ul.nav") || /暂无(?:相关|任何)?作业|没有作业/.test(work.body.textContent);
  const recognizedExam = exam.querySelector("ul.ks_list") || /暂无(?:相关|任何)?考试|没有考试/.test(exam.body.textContent);
  if (!recognizedWork || !recognizedExam) {
    return { status: "partial", message: "没有识别出完整的作业和考试列表。" };
  }

  const rows = [];
  const courseNames = new Map();
  const workItems = work.querySelectorAll('ul.nav > li[data], ul.nav > li:has([role="option"])');
  const examItems = exam.querySelectorAll("ul.ks_list > li");
  const sourceLink = item => {
    const path = item.getAttribute("data");
    return path ? new URL(path, origin) : null;
  };
  const value = (params, ...names) => names.map(name => params?.get(name)).find(Boolean) || "";
  const text = (parent, selector) => parent.querySelector(selector)?.textContent.trim() || "";

  for (const item of workItems) {
    const option = item.querySelector('[role="option"]');
    const link = sourceLink(item);
    const params = link?.searchParams;
    const sourceId = value(params, "taskrefId", "workId", "workid");
    const title = text(item, '[role="option"] p');
    if (!sourceId || !title || !option) {
      return { status: "partial", message: "有学习通作业缺少可识别的标题或标识。" };
    }
    const courseId = value(params, "courseId", "courseid");
    const classId = value(params, "clazzId", "clazzid", "classId");
    const course = text(option, "span:nth-of-type(2)");
    if (courseId && course) courseNames.set(courseId, course);
    const statusElement = option.querySelector("span:first-of-type");
    const rawStatus = statusElement?.textContent.trim() || "";
    const timeLabel = option.querySelector(".fr");
    rows.push({
      sourceId, courseId: [courseId, classId].filter(Boolean).join("/"), course, title, rawStatus,
      kind: /测验|小测/.test(title) ? "quiz" : "homework",
      status: !rawStatus && statusElement?.classList.contains("status") ? "todo" : undefined,
      deadline: item.dataset.endtime || timeLabel?.getAttribute("title"),
      deadlineText: timeLabel?.textContent.trim(),
      url: link.href
    });
  }

  for (const item of examItems) {
    const link = sourceLink(item);
    const params = link?.searchParams;
    const sourceId = value(params, "taskrefId", "examId", "examid");
    const title = text(item, "dl dt");
    if (!sourceId || !title) {
      if (/暂无|没有考试/.test(item.textContent)) continue;
      return { status: "partial", message: "有学习通考试缺少可识别的标题或标识。" };
    }
    const courseId = value(params, "courseId", "moocId", "courseid");
    const classId = value(params, "clazzId", "clazzid", "classId");
    const timeLabel = item.querySelector("dl dd");
    rows.push({
      sourceId, courseId: [courseId, classId].filter(Boolean).join("/"), title, kind: "exam",
      course: text(item, ".courseName, .course_name") || courseNames.get(courseId),
      rawStatus: text(item, ".ks_state"),
      deadline: item.dataset.endtime || timeLabel?.getAttribute("title"),
      deadlineText: timeLabel?.textContent.trim(),
      url: link.href
    });
  }
  return { status: "ok", rows };
}

export function parseChaoxingDesktopLinks(links = []) {
  const workLinks = new Map();
  for (const link of links) {
    let url;
    try {
      url = new URL(link, entryUrl);
    } catch {
      continue;
    }
    if (url.origin !== entryOrigin || url.pathname !== "/mooc-ans/mooc2/work/task") continue;
    const courseId = url.searchParams.get("courseId");
    const classId = url.searchParams.get("classId");
    const workId = url.searchParams.get("workId");
    if (courseId && classId && workId && url.searchParams.get("enc")) {
      workLinks.set(courseId + "/" + classId + ":" + workId, url.href);
    }
  }
  return workLinks;
}

function taskPage(task) {
  const link = new URL(task.url, entryUrl);
  if (link.origin !== entryOrigin && link.origin !== desktopOrigin) return task.url;

  const params = link.searchParams;
  const mobileWork = (task.kind === "homework" || task.kind === "quiz") &&
    (link.pathname === "/mooc-ans/work/phone/task-work" ||
      (link.pathname === "/mooc-ans/android/mtaskmsgspecial" && params.get("type") === "work"));
  const mobileExam = task.kind === "exam" && link.pathname.startsWith("/exam-ans/exam/phone/");
  if (!mobileWork && !mobileExam) return task.url;

  const courseId = params.get("courseId") || params.get("courseid") || params.get("moocId");
  const classId = params.get("clazzId") || params.get("clazzid") || params.get("classId") || params.get("classid");
  if (!/^\d+$/.test(courseId) || !/^\d+$/.test(classId)) return mobileWork ? desktopWorkList : loginUrl;
  if (mobileWork) return coursePage(courseId, classId, "8");

  const examId = params.get("taskrefId") || params.get("examId") || params.get("examid");
  if (link.pathname !== "/exam-ans/exam/phone/task-exam" || !/^\d+$/.test(examId) ||
      !isPending(task) || isOverdue(task, Date.now())) {
    return coursePage(courseId, classId, "9");
  }

  // Chaoxing resolves cpi from the signed-in course membership when the list omits it.
  const examPage = new URL("/exam-ans/exam/test/examcode/examnotes", desktopOrigin);
  examPage.search = new URLSearchParams({ courseId, classId, examId });
  const cpi = params.get("cpi");
  if (/^\d+$/.test(cpi)) examPage.searchParams.set("cpi", cpi);
  return examPage.href;
}

function coursePage(courseId, classId, pageHeader) {
  const course = new URL(courseEntry);
  course.search = new URLSearchParams({
    courseid: courseId, clazzid: classId, vc: "1", ismooc2: "1", v: "2", pageHeader
  });
  return course.href;
}

function normalize(row) {
  const task = normalizeTask("chaoxing", { ...row, entryUrl }, host => host.endsWith(".chaoxing.com"));
  if (row.kind === "course_task") return { ...task, status: row.status, defaultStatus: row.status };
  return task;
}

export async function readChaoxingClasses() {
  const response = await fetch("/mycourse/backclazzdata?view=json&rss=1", {
    credentials: "same-origin",
    signal: AbortSignal.timeout(10000)
  });
  if ([401, 403].includes(response.status) || new URL(response.url).origin !== location.origin) {
    return { status: "login_required", message: "请先登录学习通。" };
  }
  const data = response.ok ? await response.json().catch(() => null) : null;
  if (Number(data?.result) !== 1 || !Array.isArray(data.channelList)) {
    return { status: "partial", message: "无法读取已选课程。" };
  }

  const cookies = document.cookie;
  const sessionSchool = cookies.match(/(?:^|;\s*)fid=(\d+)(?:;|$)/)?.[1];
  const userId = cookies.match(/(?:^|;\s*)_uid=(\d+)(?:;|$)/)?.[1] || "";
  const classes = new Map();
  for (const channel of data.channelList) {
    const content = channel?.content;
    if (Number(content?.isFiled) === 1 || Number(content?.isretire) === 1) continue;
    const courses = content?.course?.data;
    if (!Array.isArray(courses)) continue;
    for (const course of courses) {
      const courseId = String(course?.id ?? "");
      const classId = String(content.id ?? "");
      const name = String(course?.name ?? "").trim();
      const fid = sessionSchool || String(course?.belongSchoolId ?? "");
      if (!/^\d+$/.test(courseId) || !/^\d+$/.test(classId) || !/^\d+$/.test(fid) || !name) {
        return { status: "partial", message: "有课程缺少任务所需的班级或学校信息。" };
      }
      classes.set(courseId + "/" + classId, { courseId, classId, name, fid });
    }
  }
  return { status: "ok", userId, classes: [...classes.values()] };
}

export function parseChaoxingCourseTasks(data, course) {
  if (Number(data?.result) !== 1 || !Array.isArray(data.data?.activeList)) {
    return { status: "partial", message: "无法读取「" + course.name + "」的课程任务。" };
  }
  const rows = [];
  for (const activity of data.data.activeList) {
    const activityType = Number(activity?.activeType ?? activity?.type);
    if (!chaoxingActivityTypes[activityType]?.sync || Number(activity.status) !== 1) continue;
    const title = String(activity.nameOne ?? "").trim();
    if (!activity.id || !title) {
      return { status: "partial", message: "「" + course.name + "」有课程任务缺少标识或标题。" };
    }
    rows.push({
      sourceId: String(activity.id),
      courseId: course.courseId + "/" + course.classId,
      course: course.name,
      title,
      kind: "course_task",
      activityType,
      activityStatus: activity.status,
      status: "unknown",
      deadline: activity.endTime,
      deadlineText: String(activity.nameFour ?? "").replace(/^剩余\s*[:：]\s*/, "剩余"),
      url: coursePage(course.courseId, course.classId, "0")
    });
  }
  return { status: "ok", rows };
}

async function readSurveyStatus(activeId) {
  const params = new URLSearchParams({ activeId });
  try {
    const response = await fetch(courseTaskOrigin + "/v2/apis/studentQuestion/getAnswerResult?" + params, {
      credentials: "include",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return "unknown";
    const { result, data } = await response.json();
    if (Number(result) !== 1 || typeof data?.isAnswered !== "boolean") return "unknown";
    return data.isAnswered ? "done" : "todo";
  } catch {
    return "unknown";
  }
}

async function readAssignmentStatus(task, userId) {
  const params = new URLSearchParams({ activeId: task.sourceId, puid: userId, fromDetail: "1" });
  try {
    const response = await fetch(courseTaskSubmissionUrl + "?" + params, {
      credentials: "include",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return;
    const { result, data } = await response.json();
    if (Number(result) !== 1 || !data) return;
    const attendance = data.pptUserAttend;
    task.attendanceStatus = attendance?.status;
    task.commitCount = data.commitLogCount;
    task.submittedAt = exactDeadline(attendance?.submittime);
    task.groupSubmittedAt = exactDeadline(data.taskGroupInfo?.submitTime);
    // A class-wide activity state alone does not establish personal submission.
    if (Number(task.attendanceStatus) === 3 &&
        (Number(task.commitCount) > 0 || task.submittedAt != null || task.groupSubmittedAt != null)) {
      task.status = "done";
    }
  } catch {
    // Leave the personal status unknown if the detail request fails.
  }
}

async function readCourseTasks(course, userId) {
  const params = new URLSearchParams({
    fid: course.fid, courseId: course.courseId, classId: course.classId, showNotStartedActive: "0"
  });
  const response = await fetch(activityListUrl + "?" + params, {
    credentials: "include",
    signal: AbortSignal.timeout(8000)
  });
  const data = response.ok ? await response.json().catch(() => null) : null;
  const result = parseChaoxingCourseTasks(data, course);
  if (result.status !== "ok") return result;

  for (const task of result.rows) {
    const check = chaoxingActivityTypes[task.activityType].checkSubmission;
    if (check === "survey") {
      task.status = await readSurveyStatus(task.sourceId);
      if (task.status !== "unknown") task.isAnswered = task.status === "done";
    } else if (check === "assignment" && userId) {
      await readAssignmentStatus(task, userId);
    }
  }
  return result;
}

const courseTasks = {
  id: "chaoxing",
  entryUrl: activityListUrl,
  origins: [courseTaskOrigin + "/*"],
  async readAll({ readPage }) {
    const result = await readPage(entryUrl, readChaoxingClasses, [], { beforeLoad: true });
    if (result.status !== "ok") return result;
    const rows = [];
    for (let index = 0; index < result.classes.length; index += 4) {
      const batch = result.classes.slice(index, index + 4);
      const replies = await Promise.all(batch.map(course => readCourseTasks(course, result.userId)));
      for (const reply of replies) {
        if (reply.status !== "ok") return reply;
        rows.push(...reply.rows);
      }
    }
    return { status: "ok", rows };
  },
  normalize
};

export async function readChaoxingPage(desktopWorkList) {
  const loginPage = doc => Boolean(doc.querySelector('input[type="password"], #phone, #uname')) ||
    /请先登录|请重新登录/.test(doc.body.textContent);
  if (loginPage(document)) return { status: "login_required" };

  const desktopLinks = fetch(desktopWorkList, {
    credentials: "same-origin",
    signal: AbortSignal.timeout(6500)
  }).then(async response => {
    if (!response.ok || new URL(response.url).origin !== location.origin) return [];
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    return [...doc.querySelectorAll("li[data]")].map(item => item.getAttribute("data"));
  }).catch(() => []);

  const response = await fetch("/exam-ans/exam/phone/examcode", {
    credentials: "same-origin",
    signal: AbortSignal.timeout(12000)
  });
  if ([401, 403].includes(response.status) || new URL(response.url).origin !== location.origin) {
    return { status: "login_required" };
  }
  if (!response.ok) return { status: "partial", message: "学习通考试列表读取失败。" };
  const exam = new DOMParser().parseFromString(await response.text(), "text/html");
  if (loginPage(exam)) return { status: "login_required" };
  const workList = document.querySelector('ul.nav:has([role="option"]), ul.nav:has(li[data])') ??
    document.querySelector("ul.nav:empty");
  const examList = exam.querySelector("ul.ks_list");
  const observedAt = Date.now();
  const urls = new Set();
  for (const item of workList?.querySelectorAll(":scope > li[data]") ?? []) {
    const status = item.querySelector('[role="option"] span:first-of-type')?.textContent.trim();
    if (/^(已提交|待批阅|待批改|已批阅|已批改|已完成|已交|已评分)$/.test(status ?? "")) continue;
    try {
      const url = new URL(item.getAttribute("data"), location.origin);
      if (url.origin === location.origin && url.pathname === "/mooc-ans/android/mtaskmsgspecial" &&
          url.searchParams.get("type") === "work") {
        urls.add(url.href);
      }
    } catch {
      // An unreadable detail link does not prevent reading the list.
    }
  }

  async function readWorkDetails(url) {
    const detail = await fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(10000) });
    if (!detail.ok || new URL(detail.url).origin !== location.origin) return null;
    const doc = new DOMParser().parseFromString(await detail.text(), "text/html");
    const labels = [...doc.querySelectorAll('[aria-label^="截止时间"], h4')]
      .map(node => node.getAttribute("aria-label") || node.textContent.trim())
      .filter(label => label.startsWith("截止时间"));
    const archived = /课程(?:已经|已)归档.{0,45}作业.{0,25}无法查看/.test(doc.body.textContent.replace(/\s+/g, ""));
    return { labels, archived };
  }

  const workDetails = {};
  const detailUrls = [...urls];
  for (let i = 0; i < detailUrls.length; i += 4) {
    const batch = detailUrls.slice(i, i + 4);
    const results = await Promise.allSettled(batch.map(readWorkDetails));
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled" && result.value) workDetails[batch[index]] = result.value;
    }
  }

  // Return the lists and deadline metadata without including the assignment contents.
  return {
    status: "ok",
    observedAt,
    workDetails,
    desktopLinks: await desktopLinks,
    workHtml: workList?.outerHTML || (/暂无(?:相关|任何)?作业|没有作业/.test(document.body.textContent) ? "暂无作业" : ""),
    examHtml: examList?.outerHTML || (/暂无(?:相关|任何)?考试|没有考试/.test(exam.body.textContent) ? "暂无考试" : "")
  };
}

export const chaoxingAdapter = {
  id: "chaoxing",
  name: "学习通",
  entryUrl,
  loginUrl,
  origins: ["https://mooc1-api.chaoxing.com/*"],
  async readAll({ readPage }) {
    const source = await readPage(entryUrl, readChaoxingPage, [desktopWorkList]);
    if (source.status !== "ok") return source;
    const parser = new DOMParser();
    const result = parseChaoxingLists(
      parser.parseFromString(source.workHtml, "text/html"),
      parser.parseFromString(source.examHtml, "text/html"),
      entryUrl
    );
    if (result.status !== "ok") return result;
    const workLinks = parseChaoxingDesktopLinks(source.desktopLinks);
    for (const row of result.rows) {
      if (row.kind === "exam") continue;
      const detail = source.workDetails[row.url];
      row.url = workLinks.get(row.courseId + ":" + row.sourceId) ?? row.url;
      if (!detail) continue;
      row.archived = detail.archived;
      if (detail.archived) {
        row.status = "archived";
        continue;
      }
      if (exactDeadline(row.deadline) != null || exactDeadline(row.deadlineText) != null) continue;
      const deadline = parseChaoxingDeadline(detail.labels, source.observedAt);
      if (deadline != null) row.deadline = deadline;
    }
    return result;
  },
  normalize,
  taskPage,
  courseTasks
};
