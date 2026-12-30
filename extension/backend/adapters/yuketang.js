import { normalizeTask } from "../task.js";

export const rainRegions = {
  changjiang: { name: "长江雨课堂", origin: "https://changjiang.yuketang.cn" },
  hetang: { name: "荷塘雨课堂", origin: "https://pro.yuketang.cn" },
  huanghe: { name: "黄河雨课堂", origin: "https://huanghe.yuketang.cn" },
  standard: { name: "雨课堂", origin: "https://www.yuketang.cn" }
};

function studentLog(origin, room, universityId) {
  const query = new URLSearchParams({ platform_id: 3, classroom_id: room });
  if (universityId) query.set("university_id", universityId);
  return origin + "/v2/web/studentLog/" + room + "?" + query;
}

export function parseRainCourse(course, activities, chapters, progress, origin, universityId) {
  const relevant = activities.filter(task => [5, 19].includes(Number(task.type)));
  const leavesByName = new Map();
  const clean = text => String(text || "").trim().replace(/\s+/g, " ");
  for (const chapter of chapters) {
    for (const leaf of chapter.section_leaf_list ?? []) {
      const key = clean(leaf.name);
      const leaves = leavesByName.get(key) ?? [];
      leaves.push(leaf);
      leavesByName.set(key, leaves);
    }
  }

  const room = course.classroom_id;
  const courseUrl = studentLog(origin, room, universityId);
  const rows = [];
  for (const task of relevant) {
    const title = clean(task.title);
    if (!task.id || !title) return { status: "partial", message: "雨课堂有任务缺少标识或标题。" };
    const matches = leavesByName.get(title) ?? [];
    const leaf = matches.length === 1 ? matches[0] : null;
    const record = leaf ? progress[leaf.id] : null;
    let status = "unknown";
    if (record && Number.isInteger(record.done) && Number.isInteger(record.total)) {
      status = record.total > 0 && record.done >= record.total ? "done" : "todo";
    }
    const isPaper = Number(task.type) === 5;
    const content = task.content;
    let url = courseUrl;
    if (isPaper && /^\d+$/.test(task.courseware_id ?? "")) {
      url = origin + "/v2/web/exam/" + room + "/" + task.courseware_id;
    } else if (!isPaper && /^[1-9]\d*$/.test(leaf?.id ?? "")) {
      url = origin + "/ai-workspace/lms-graph/" + room + "/exercise/" + leaf.id + "?is_chapter=1";
    }
    rows.push({
      sourceId: task.id,
      courseId: room,
      course: course.name || course.course?.name,
      title,
      kind: isPaper && /考试|期末|期中/.test(title) ? "exam" : /测验|小测/.test(title) ? "quiz" : "homework",
      status,
      activityType: Number(task.type),
      completedCount: record?.done,
      totalCount: record?.total,
      deadline: Number(leaf?.score_deadline) > 0 ? leaf.score_deadline : content?.score_d,
      url
    });
  }
  return { status: "ok", rows };
}

export async function readRainPage(configuredSchoolId) {
  const standard = location.origin === "https://www.yuketang.cn";
  const findSchoolId = (...values) => values.find(value => /^[1-9]\d*$/.test(String(value ?? "")));

  async function lookup(path, description, body) {
    const headers = { xtbz: "ykt" };
    if (body) {
      const csrf = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/i)?.[1];
      if (!csrf) return { status: "partial", message: "当前页面没有完成状态所需的信息，请在官网重新登录后刷新。" };
      headers["X-CSRFToken"] = csrf;
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(path, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
      signal: AbortSignal.timeout(12000)
    });
    if (response.status === 401 || new URL(response.url).origin !== location.origin) {
      return { status: "login_required" };
    }
    const json = await response.json().catch(() => null);
    const rawCode = json?.errcode ?? json?.error_code ?? json?.code;
    const code = Number(rawCode ?? NaN);
    if (code === 401002 || /UNAUTHENTICATED|请先登录|未登录/i.test(json?.errmsg ?? json?.msg ?? "")) {
      return { status: "login_required" };
    }
    const success = rawCode == null ? json?.success === true : code === 0;
    if (!response.ok || !success || json?.data == null) {
      const detail = Number.isFinite(code) ? "（错误码 " + code + "）" :
        !response.ok ? "（HTTP " + response.status + "）" : "";
      return { status: "partial", message: "雨课堂无法读取" + description + detail + "。" };
    }
    return { status: "ok", data: json.data };
  }

  const list = await lookup("/v2/api/web/courses/list?identity=2", "课程列表");
  if (list.status !== "ok") return list;
  if (!Array.isArray(list.data.list)) {
    return { status: "partial", message: "雨课堂返回的课程列表无法识别。" };
  }

  const courses = [];
  const visited = new Set();
  const idFromPage = new URL(location.href).searchParams.get("university_id");
  for (const course of list.data.list) {
    const room = Number(course.classroom_id);
    if (!Number.isSafeInteger(room) || room <= 0) {
      return { status: "partial", message: "雨课堂有课程缺少班级 ID。" };
    }
    if (visited.has(room)) continue;
    visited.add(room);
    const courseLabel = "「" + (course.course?.name || course.name || "班级 " + room) + "」";
    let schoolId = findSchoolId(
      configuredSchoolId, course.university_id, course.course?.university_id,
      list.data.university_id, idFromPage
    );
    const activities = [];
    const activityIds = new Set();
    const pageSize = standard ? 20 : 500;
    for (let page = 0; ; page++) {
      const params = new URLSearchParams({ actype: -1, page, offset: pageSize, sort: -1 });
      if (!standard) {
        params.set("term", "latest");
        if (schoolId) params.set("uv_id", schoolId);
      }
      const logs = await lookup("/v2/api/web/logs/learn/" + room + "?" + params, courseLabel + "的学习日志");
      if (logs.status !== "ok") return logs;
      const batch = logs.data.activities;
      if (!Array.isArray(batch)) return { status: "partial", message: "雨课堂有班级的学习日志无法识别。" };
      const hasMore = logs.data.has_more ?? (batch.length >= pageSize);
      if (hasMore && !batch.length) {
        return { status: "partial", message: "雨课堂" + courseLabel + "的学习日志续页为空。" };
      }
      for (const item of batch) {
        if (!item?.id || activityIds.has(item.id)) {
          return { status: "partial", message: "雨课堂学习日志的分页结果不完整。" };
        }
        activityIds.add(item.id);
        if ([5, 19].includes(Number(item.type))) activities.push(item);
      }
      if (!hasMore) break;
    }
    if (!activities.length) continue;

    let classroom;
    if (standard) {
      const result = await lookup("/v2/api/web/classrooms/" + room + "?role=5", courseLabel + "的班级资料");
      if (result.status !== "ok") return result;
      classroom = result.data;
      schoolId = findSchoolId(schoolId, classroom.uv_id);
      if (!classroom.course_sign) {
        return { status: "partial", message: "雨课堂" + courseLabel + "的班级资料缺少读取作业进度所需的字段。" };
      }
    }

    const query = new URLSearchParams({ cid: room, term: "latest", classroom_id: room });
    if (schoolId) query.set("uv_id", schoolId);
    const chapters = await lookup("/mooc-api/v1/lms/learn/course/chapter?" + query, courseLabel + "的章节");
    if (chapters.status !== "ok") return chapters;
    let progress;
    if (standard) {
      query.set("sign", classroom.course_sign);
      progress = await lookup("/mooc-api/v1/lms/learn/course/schedule?" + query, courseLabel + "的作业进度");
    } else {
      const body = { classroom_id: room, cid: room, term: "latest" };
      if (schoolId) body.uv_id = Number(schoolId);
      progress = await lookup("/mooc-api/v1/lms/learn/course/pub_new_pro?" + query, courseLabel + "的作业进度", body);
    }
    if (progress.status !== "ok") return progress;
    if (!Array.isArray(chapters.data.course_chapter) ||
        !progress.data.leaf_schedules || typeof progress.data.leaf_schedules !== "object") {
      return { status: "partial", message: "雨课堂有班级的章节或完成状态无法识别。" };
    }
    courses.push({
      course: { classroom_id: room, name: course.name || course.course?.name },
      activities,
      chapters: chapters.data.course_chapter,
      progress: progress.data.leaf_schedules,
      schoolId
    });
  }
  return { status: "ok", courses };
}

export function createYuketangAdapter(region, schoolId) {
  const { origin } = rainRegions[region] ?? rainRegions.changjiang;
  const entryUrl = origin + "/web/";
  return {
    id: "yuketang",
    name: "雨课堂",
    entryUrl,
    loginUrl: entryUrl,
    origins: [origin + "/*"],
    async readAll({ readPage }) {
      const result = await readPage(entryUrl, readRainPage, [schoolId]);
      if (result.status !== "ok") return result;
      const rows = [];
      for (const item of result.courses) {
        const parsed = parseRainCourse(item.course, item.activities, item.chapters, item.progress, origin, item.schoolId);
        if (parsed.status !== "ok") return parsed;
        rows.push(...parsed.rows);
      }
      return { status: "ok", rows };
    },
    taskPage(task) {
      const url = new URL(task.url, entryUrl);
      // Old exercise URLs only contain the exercise and SKU IDs, not the chapter leaf ID.
      const legacy = url.pathname.match(/^\/v2\/web\/exercise\/(\d+)\/\d+\/\d+\/?$/);
      return url.origin === origin && legacy ? studentLog(origin, legacy[1], schoolId) : task.url;
    },
    normalize(row) { return normalizeTask("yuketang", { ...row, entryUrl }); }
  };
}
