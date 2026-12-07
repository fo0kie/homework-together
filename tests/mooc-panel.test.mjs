import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { icourse163Adapter, parseMoocTerm, readMoocPage } from "../extension/backend/adapters/icourse163.js";

const origin = "https://www.icourse163.org";
const panel = "learnerCourseRpcBean.getMyLearnedCoursePanelList.rpc";
const profile = "mocMemberFollowBean.userInfo.rpc";
const term = "courseBean.getMocTermDto.rpc";

async function runReader(replies) {
  const calls = [];
  const read = runInNewContext("(" + readMoocPage.toString() + ")", {
    document: { cookie: "NTESSTUDYSI=fixture" },
    location: { origin },
    URL, URLSearchParams, AbortSignal,
    fetch: async (path, { body }) => {
      const expected = replies[calls.length];
      const endpoint = new URL(path, origin).pathname.split("/").at(-1);
      assert.equal(endpoint, expected?.endpoint);
      calls.push(Object.fromEntries(body));
      return { ok: true, status: 200, url: origin + path,
        json: async () => ({ code: 0, result: expected.data }) };
    }
  });
  const result = structuredClone(await read());
  assert.equal(calls.length, replies.length);
  return { result, calls };
}

test("MOOC treats a guest's successful null list as signed out and a signed-in empty list as valid", async () => {
  const data = { result: null, pagination: { pageSize: 30, totleCount: 0 } };
  const first = { endpoint: panel, data };
  const guest = await runReader([first, { endpoint: profile, data: null }]);
  assert.equal(guest.result.status, "login_required");

  const signedIn = await runReader([first, { endpoint: profile, data: { id: 42 } }]);
  assert.deepEqual(signedIn.result, { status: "ok", courses: [] });
});

test("MOOC requests further courses using the web panel's p and psize", async () => {
  const panelData = id => ({
    id, name: "课程 " + id, termPanel: { id: id + 100 }, schoolPanel: { shortName: "HDU" }
  });
  const mockPage = (key, page) => ({
    endpoint: panel, data: {
      [key]: [panelData(page)],
      [page === 1 ? "pagination" : "query"]: { pageIndex: page, pageSize: 1, totleCount: 2 }
    }
  });
  const { result, calls } = await runReader([
    mockPage("result", 1), mockPage("list", 2),
    { endpoint: term, data: { chapters: [] } }, { endpoint: term, data: { chapters: [] } }
  ]);
  assert.equal(result.status, "ok");
  assert.deepEqual(result.courses.map(item => item.course.termId), [101, 102]);
  assert.equal(result.courses[0].course.schoolShortName, "HDU");
  assert.deepEqual(calls.slice(0, 2), [
    { type: "30", p: "1", psize: "30" },
    { type: "30", p: "2", psize: "1" }
  ]);
});

test("MOOC task links open the correct course term and work or exam tab", () => {
  const course = { courseId: 11, termId: 22, name: "学校课程", schoolShortName: "HDU" };
  const term = {
    chapters: [{ homeworks: [{ id: 1, name: "第一章作业" }] }],
    exams: [{ id: 2, name: "期末考试" }]
  };
  const { rows } = parseMoocTerm(term, course);
  assert.deepEqual(rows.map(row => row.url), [
    origin + "/learn/HDU-11?tid=22#/learn/testlist",
    origin + "/learn/HDU-11?tid=22#/learn/examlist"
  ]);

  const cachedUrl = origin + "/learn/11?tid=22";
  assert.equal(icourse163Adapter.taskPage({ url: cachedUrl, kind: "quiz" }),
    origin + "/learn/-11?tid=22#/learn/testlist");
  assert.equal(icourse163Adapter.taskPage({ url: cachedUrl, kind: "exam" }),
    origin + "/learn/-11?tid=22#/learn/examlist");
  const spocUrl = origin + "/spoc/learn/HDU-11?tid=22#/learn/testlist";
  assert.equal(icourse163Adapter.taskPage({ url: spocUrl, kind: "quiz" }), spocUrl);
});

test("MOOC reports an incomplete page separately from an unrecognized course list", async () => {
  const { result } = await runReader([
    { endpoint: panel, data: { result: [{ id: 1 }], pagination: { pageIndex: 1, pageSize: 1, totleCount: 2, totlePageCount: 2 } } },
    { endpoint: panel, data: { result: [], pagination: { pageIndex: 2, pageSize: 1, totleCount: 2, totlePageCount: 2 } } }
  ]);
  assert.equal(result.status, "partial");
  assert.match(result.message, /报告 2 门课.*读到 1 门/);

  const invalid = await runReader([
    { endpoint: panel, data: { unexpected: [] } },
    { endpoint: profile, data: { id: 42 } }
  ]);
  assert.equal(invalid.result.status, "partial");
  assert.match(invalid.result.message, /格式无法识别/);
});

test("MOOC reads the 11 courses on the only page even when the platform reports 12", async () => {
  const courses = Array.from({ length: 11 }, (_, index) => ({
    id: index + 1, name: "课程 " + (index + 1), termPanel: { id: index + 101 }
  }));
  const { result } = await runReader([
    { endpoint: panel, data: { result: courses, pagination: {
      pageIndex: 1, pageSize: 30, totleCount: 12, totlePageCount: 1
    } } },
    ...courses.map(() => ({ endpoint: term, data: { chapters: [] } }))
  ]);
  assert.equal(result.status, "ok");
  assert.equal(result.courses.length, 11);
});
