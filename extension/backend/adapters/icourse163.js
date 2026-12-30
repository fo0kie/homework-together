import { normalizeTask } from "../task.js";

const entryUrl = "https://www.icourse163.org/";

function learnUrl(courseId, termId, kind, schoolShortName = "") {
  const course = encodeURIComponent(schoolShortName) + "-" + encodeURIComponent(courseId);
  const tab = kind === "exam" ? "examlist" : "testlist";
  return entryUrl + "learn/" + course + "?tid=" + encodeURIComponent(termId) + "#/learn/" + tab;
}

function taskPage(task) {
  const url = new URL(task.url, entryUrl);
  const legacyCourse = url.pathname.match(/^\/learn\/(\d+)$/);
  const termId = url.searchParams.get("tid");
  if (url.origin !== new URL(entryUrl).origin || !legacyCourse || !termId) return task.url;
  return learnUrl(legacyCourse[1], termId, task.kind);
}

export function parseMoocTerm(term, course) {
  const chapters = term?.chapters;
  if (!Array.isArray(chapters) && !Array.isArray(term?.exams)) {
    return { status: "partial", message: course.name + "的章节数据结构无法识别。" };
  }

  const rows = new Map();
  const number = value => value == null || value === "" ? NaN : Number(value);

  function add(raw, kind) {
    if (raw?.isPublished === false || raw?.published === false) return true;
    const details = raw?.test ?? raw?.objectTest ?? raw;
    const student = raw?.objectTestVo ?? details;
    const id = details?.id ?? raw?.contentId ?? raw?.id;
    const title = String(details?.name ?? raw?.name ?? "").trim();
    if (!id || !title) return false;

    const score = number(student?.userScore ?? raw?.userScore);
    const attempts = number(student?.usedTryCount ?? details?.usedTryCount);
    let status = "unknown";
    if (Number.isFinite(score) && score >= 0) status = "done";
    else if (attempts > 0) status = "submitted";
    else if (attempts === 0) status = "todo";
    const row = {
      sourceId: String(id), courseId: course.termId, course: course.name, title, kind, status,
      score: Number.isFinite(score) && score >= 0 ? score : undefined,
      attempts: Number.isInteger(attempts) && attempts >= 0 ? attempts : undefined,
      deadline: details?.deadline ?? raw?.deadline ?? raw?.endTime,
      url: learnUrl(course.courseId, course.termId, kind, course.schoolShortName)
    };
    const key = kind + ":" + id;
    const previous = rows.get(key);
    // The same exam can appear in the chapter and again in the term summary.
    if (!previous) rows.set(key, row);
    else {
      if (previous.status === "unknown") previous.status = row.status;
      previous.deadline ??= row.deadline;
      previous.score ??= row.score;
      previous.attempts ??= row.attempts;
    }
    return true;
  }

  for (const chapter of chapters ?? []) {
    for (const homework of chapter?.homeworks ?? []) {
      if (!add(homework, "homework")) return { status: "partial", message: course.name + "有作业无法识别。" };
    }
    for (const quiz of chapter?.quizs ?? []) {
      if (!add(quiz, "quiz")) return { status: "partial", message: course.name + "有测验无法识别。" };
    }
    if (chapter?.exam && !add(chapter.exam, "exam")) {
      return { status: "partial", message: course.name + "有考试无法识别。" };
    }
  }
  for (const exam of term.exams ?? []) {
    if (!add(exam, "exam")) return { status: "partial", message: course.name + "有考试无法识别。" };
  }
  return { status: "ok", rows: [...rows.values()] };
}

export async function readMoocPage() {
  // The page uses this anti-CSRF value for same-site lookup requests.
  const csrf = document.cookie.match(/(?:^|;\s*)NTESSTUDYSI=([^;]+)/i)?.[1];
  if (!csrf) return { status: "login_required" };

  async function lookup(path, form) {
    const params = new URLSearchParams({ csrfKey: csrf });
    const response = await fetch("/web/j/" + path + "?" + params, {
      method: "POST",
      credentials: "same-origin",
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(12000)
    });
    if ([401, 403].includes(response.status) || new URL(response.url).origin !== location.origin) {
      return { status: "login_required" };
    }
    if (!response.ok) return { status: "partial", message: "MOOC 查询请求失败。" };
    const data = await response.json().catch(() => null);
    if (!data) return { status: "partial", message: "MOOC 返回了无法识别的页面。" };
    if (Number(data.code) === -1002 || /请先登录|未登[录陆]|重新登录/.test(data.message || "")) {
      return { status: "login_required" };
    }
    return Number(data.code) === 0
      ? { status: "ok", data: data.result }
      : { status: "partial", message: "MOOC 没有返回有效的课程数据。" };
  }

  // The web course panel uses p and psize for this particular lookup.
  const coursePanel = "learnerCourseRpcBean.getMyLearnedCoursePanelList.rpc";
  const listFrom = data => [data, data?.result, data?.list].find(Array.isArray);
  const paginationFrom = data => data?.pagination ?? data?.query;
  const pageSize = 30;
  const panel = await lookup(coursePanel, { type: 30, p: 1, psize: pageSize });
  if (panel.status !== "ok") return panel;
  const firstList = listFrom(panel.data);
  const pagination = paginationFrom(panel.data);
  const total = Number(pagination?.totleCount ?? firstList?.length);

  if (!firstList?.length) {
    // A guest gets code 0 with a null course list and still has a CSRF cookie.
    const session = await lookup("mocMemberFollowBean.userInfo.rpc", {});
    if (session.status !== "ok") return session;
    if (session.data == null || Object.keys(session.data).length === 0) {
      return { status: "login_required", message: "请在 MOOC 官网登录后，再点击刷新状态。" };
    }
  }
  const emptyList = panel.data?.result === null && total === 0;
  if ((!firstList && !emptyList) || !Number.isSafeInteger(total) || total < 0) {
    return { status: "partial", message: "MOOC 返回的课程列表格式无法识别。" };
  }

  const items = [...(firstList ?? [])];
  const returnedPageSize = Number(pagination?.pageSize ?? pageSize);
  const incomplete = count => ({ status: "partial", message: "MOOC 共报告 " + total + " 门课，本次确认读到 " + count + " 门。" });
  const declaredPages = Number(pagination?.totlePageCount);
  const hasPageCount = Number.isSafeInteger(declaredPages) && declaredPages >= 1;
  const validPageSize = Number.isSafeInteger(returnedPageSize) && returnedPageSize > 0;
  const needsPages = hasPageCount ? declaredPages > 1 : items.length < total;
  if (hasPageCount && Number(pagination.pageIndex) !== 1) return incomplete(items.length);
  if (needsPages && !validPageSize) return incomplete(items.length);
  // The course count can include records the platform omits from its only page.
  const lastPage = hasPageCount ? declaredPages : needsPages ? Math.ceil(total / returnedPageSize) : 1;
  for (let page = 2; page <= lastPage && (hasPageCount || items.length < total); page++) {
    const next = await lookup(coursePanel, { type: 30, p: page, psize: returnedPageSize });
    if (next.status === "login_required") return next;
    const batch = listFrom(next.data);
    const nextPagination = paginationFrom(next.data);
    if (!batch?.length || Number(nextPagination?.pageIndex) !== page ||
        Number(nextPagination?.totleCount ?? total) !== total ||
        (hasPageCount && Number(nextPagination?.totlePageCount ?? declaredPages) !== declaredPages)) {
      return incomplete(items.length);
    }
    items.push(...batch);
  }
  if ((!hasPageCount || !items.length) && items.length < total) return incomplete(items.length);

  const terms = new Map();
  for (const item of items) {
    const termId = item?.termPanel?.id ?? item?.termId;
    const courseId = item?.id ?? item?.termPanel?.courseId;
    const name = item?.name ?? item?.termPanel?.courseName;
    if (!termId || !courseId || !name) {
      return { status: "partial", message: "MOOC 有课程缺少可读取的学期信息。" };
    }
    const schoolShortName = String(item?.schoolPanel?.shortName ?? "").trim();
    terms.set(termId, { termId, courseId, name, schoolShortName });
  }
  if (needsPages && terms.size < (hasPageCount ? items.length : total)) return incomplete(terms.size);

  const courses = [];
  const selected = [...terms.values()];
  for (let i = 0; i < selected.length; i += 3) {
    const group = selected.slice(i, i + 3);
    const replies = await Promise.all(group.map(course =>
      lookup("courseBean.getMocTermDto.rpc", { termId: course.termId, isDraft: 0, excludeUnrelease: 1 })
    ));
    for (const [index, result] of replies.entries()) {
      if (result.status !== "ok") return result;
      const course = group[index];
      const term = result.data;
      // Drop course content and keep only the task lists needed for normalization.
      courses.push({
        course,
        term: {
          chapters: Array.isArray(term?.chapters) ? term.chapters.map(chapter => ({
            homeworks: chapter.homeworks,
            quizs: chapter.quizs,
            exam: chapter.exam
          })) : undefined,
          exams: term?.exams
        }
      });
    }
  }
  return { status: "ok", courses };
}

export const icourse163Adapter = {
  id: "icourse163",
  name: "中国大学 MOOC",
  entryUrl,
  loginUrl: entryUrl,
  origins: ["https://www.icourse163.org/*"],
  async readAll({ readPage }) {
    // The lookup only needs the same-origin session cookie, even while the homepage is loading assets.
    const result = await readPage(entryUrl, readMoocPage, [], { beforeLoad: true });
    if (result.status !== "ok") return result;
    const rows = [];
    for (const { course, term } of result.courses) {
      const parsed = parseMoocTerm(term, course);
      if (parsed.status !== "ok") return parsed;
      rows.push(...parsed.rows);
    }
    return { status: "ok", rows };
  },
  normalize(row) { return normalizeTask("icourse163", { ...row, entryUrl }); },
  taskPage
};
