import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { readRainPage } from "../extension/backend/adapters/yuketang.js";

const origin = "https://www.yuketang.cn";

async function runRainReader(respond) {
  const read = runInNewContext("(" + readRainPage.toString() + ")", {
    document: { cookie: "" },
    location: { origin, href: origin + "/v2/web/index" },
    URL, URLSearchParams, AbortSignal,
    fetch: async (path, options) => {
      const url = new URL(path, origin);
      const json = respond(url, options);
      return { ok: true, status: 200, url: url.href, json: async () => json };
    }
  });
  return structuredClone(await read());
}

test("standard Rain Classroom follows has_more and reads progress from the official course schedule", async () => {
  const pages = [];
  const result = await runRainReader((url, options) => {
    const params = url.searchParams;
    assert.equal(options.method, "GET");
    switch (url.pathname) {
      case "/v2/api/web/courses/list":
        return { errcode: 0, data: { list: [{ classroom_id: 12, name: "数据结构" }] } };
      case "/v2/api/web/logs/learn/12": {
        assert.equal(params.get("offset"), "20");
        assert.equal(params.has("term"), false);
        const page = Number(params.get("page"));
        pages.push(page);
        return { errcode: 0, data: page === 0
          ? { activities: [{ id: 1, type: 14 }], has_more: true }
          : { activities: [{ id: 2, type: 19, title: "作业" }], has_more: false }
        };
      }
      case "/v2/api/web/classrooms/12":
        assert.equal(params.get("role"), "5");
        return { errcode: 0, data: { uv_id: 14, course_sign: "fixture" } };
      case "/mooc-api/v1/lms/learn/course/chapter":
        assert.equal(params.get("uv_id"), "14");
        return { success: true, data: { course_chapter: [] } };
      case "/mooc-api/v1/lms/learn/course/schedule":
        assert.equal(params.get("sign"), "fixture");
        assert.equal(params.get("classroom_id"), "12");
        return { success: true, data: { leaf_schedules: { 3: { done: 0, total: 2 } } } };
      default:
        assert.fail("unexpected request " + url.pathname);
    }
  });
  assert.deepEqual(pages, [0, 1]);
  assert.equal(result.status, "ok");
  assert.equal(result.courses[0].schoolId, 14);
  assert.deepEqual(result.courses[0].activities.map(item => item.title), ["作业"]);
  assert.deepEqual(result.courses[0].progress, { 3: { done: 0, total: 2 } });
});

test("Rain Classroom reports the stage returned as an error", async () => {
  const result = await runRainReader(() => ({ errcode: 321, data: null }));
  assert.equal(result.status, "partial");
  assert.match(result.message, /课程列表.*321/);
});
