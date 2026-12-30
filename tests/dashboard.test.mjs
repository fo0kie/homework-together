import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromePath, openDashboard } from "./dashboard-browser.mjs";

const skip = chromePath ? false : "Chrome unavailable. Set CHROME_BIN to run the browser regression.";
test("sidebar follows manifest.json even when Chrome still reports an older version", { skip, timeout: 15000 }, async t => {
  const { page, navigate, waitFor, evaluate } = await openDashboard(t);
  const { version } = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    const manifest = chrome.runtime.getManifest();
    chrome.runtime.getManifest = () => ({ ...manifest, version: "0.0.1" });
  ` });
  await navigate();
  await waitFor(version => document.querySelector("#version")?.textContent === "v" + version, version);
  assert.match(await evaluate(() => document.querySelector("#version").title), /v0\.0\.1/);
});

test("the brand opens plugin details from the sidebar, mobile header and drawer", { skip, timeout: 15000 }, async t => {
  const { navigate, resize, waitFor, click, pointerClick, press, evaluate } = await openDashboard(t);
  await resize(1440, 900);
  await navigate();
  await waitFor(() => document.querySelector("#cards article") && document.querySelector("#version").textContent);
  const sidebar = "#rail [data-about]";
  const mobile = "#mobile [data-about]";
  const checkAbout = async () => {
    await waitFor(() => document.querySelector("#aboutPage:not([hidden]) [data-version]")?.textContent);
    assert.ok(await evaluate(() => {
      const about = document.querySelector("#aboutPage");
      return document.querySelector("#managerTitle").textContent === "关于" &&
        about.querySelector("[data-version]").textContent === document.querySelector("#version").textContent &&
        about.querySelector(".about-logo").width === 66 &&
        about.querySelector("#check-update").offsetTop === about.querySelector("a").offsetTop &&
        about.querySelector('a[href="https://github.com/fo0kie/homework-together"]')?.target === "_blank" &&
        about.scrollWidth === about.clientWidth;
    }));
  };

  await pointerClick(sidebar + " svg");
  await checkAbout();
  await press("Escape", 27);
  assert.ok(await evaluate(() => document.activeElement.id === "manage"));

  await resize(320, 640);
  await click("#mobileManage");
  await evaluate(selector => document.querySelector(selector).focus(), mobile);
  await press("Enter", 13);
  await checkAbout();
  await click('#compactNav [data-section="preferences"]');
  assert.ok(await evaluate(() => !document.getElementById("manager").inert));

  await click("#menu");
  await click(sidebar);
  await checkAbout();
  await press("Escape", 27);
  assert.ok(await evaluate(() => !document.querySelector("#main").inert && !document.querySelector("#dialog").open));
});

test("update checks are manual, compare numeric versions and recover after failure", { skip, timeout: 15000 }, async t => {
  const { page, navigate, waitFor, click, evaluate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    const originalFetch = window.fetch;
    chrome.permissions.request = async () => true;
    window.checks = 0;
    window.fetch = (url, options) => {
      if (url === "manifest.json") return Promise.resolve(Response.json({ version: "0.2.9" }));
      if (url !== "https://github.com/fo0kie/homework-together/releases/latest") return originalFetch(url, options);
      window.checks++;
      return new Promise(resolve => {
        window.finishCheck = (tag, status) => resolve({
          ok: status === 200, status, url: "https://github.com/fo0kie/homework-together/releases/tag/" + tag
        });
      });
    };
  ` });
  await navigate();
  await waitFor(() => document.getElementById("version")?.textContent === "v0.2.9");
  await click("#mobileManage");
  await click("#mobile [data-about]");
  assert.equal(await evaluate(() => window.checks), 0);
  const check = async (tag, status = 200) => {
    await click("#check-update");
    await waitFor(() => window.finishCheck && document.getElementById("check-update").disabled);
    await evaluate((tag, status) => {
      window.finishCheck(tag, status);
      delete window.finishCheck;
    }, tag, status);
    await waitFor(() => !document.getElementById("check-update").disabled);
    return evaluate(() => document.getElementById("update-result").textContent);
  };
  assert.match(await check("v0.2.10"), /v0\.2\.10/);
  assert.equal(await evaluate(() => document.querySelector("#update-result a").href),
    "https://github.com/fo0kie/homework-together/releases/tag/v0.2.10");
  assert.match(await check("v0.2.9"), /已是最新/);
  assert.match(await check("v0.2.8"), /暂无更新/);
  assert.match(await check("v0.3.0-beta"), /版本号/);
  assert.match(await check(null, 503), /503/);
  assert.match(await check(null, 429), /请求过多/);
  assert.match(await check("v1.0.0"), /v1\.0\.0/);
});

test("update checks ask for GitHub access before any request and stop on denial", { skip, timeout: 15000 }, async t => {
  const { page, navigate, waitFor, click, evaluate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    const originalFetch = window.fetch;
    window.fetch = async (url, options) => {
      if (url === "manifest.json") return Response.json({ version: "0.2.9" });
      if (url.startsWith("https://")) window.requests.push(url);
      if (url.startsWith("https://api.github.com/")) throw new Error("Unexpected API request");
      if (url === "https://github.com/fo0kie/homework-together/releases/latest") {
        if (!window.granted || options.method !== "HEAD" || options.credentials !== "omit") throw new Error("Unexpected request");
        if (!window.releaseUrl) throw new DOMException("Timeout", "TimeoutError");
        return { ok: true, url: window.releaseUrl };
      }
      return originalFetch(url, options);
    };
    window.requests = [];
    chrome.permissions.request = async ({origins}) => {
      window.requested = origins;
      return window.granted = !!window.allow;
    };
  ` });
  await navigate();
  await waitFor(() => document.getElementById("version")?.textContent === "v0.2.9");
  await click("#mobile [data-about]");
  const result = () => evaluate(() => document.querySelector("#update-result").textContent);
  const check = async () => {
    await click("#check-update");
    await waitFor(() => !document.querySelector("#check-update").disabled);
  };
  assert.equal(await evaluate(() => window.requested), undefined);
  await check();
  assert.deepEqual(await evaluate(() => window.requests), []);
  assert.deepEqual(await evaluate(() => window.requested), ["https://github.com/*"]);
  assert.match(await result(), /未授权/);
  await evaluate(() => { window.allow = true; });
  await check();
  assert.match(await result(), /超时/);
  await evaluate(() => { window.releaseUrl = "https://github.com/fo0kie/homework-together/releases/tag/v0.2.10"; });
  await check();
  assert.match(await result(), /发现新版本 v0\.2\.10/);
  await evaluate(() => { window.releaseUrl = "https://github.com/another/repo/releases/tag/v9.9.9"; });
  await check();
  assert.doesNotMatch(await result(), /发现新版本|已是最新/);
  assert.equal(await evaluate(() => document.querySelector("#update-result a").href),
    "https://github.com/fo0kie/homework-together/releases/latest");
});

test("dashboard interactions and layout in an unpacked Chrome extension", { skip, timeout: 35000 }, async t => {
  const { page, evaluate, waitFor, click, pointerClick, press, resize, navigate } = await openDashboard(t);
  const now = Date.parse("2026-12-31T06:00:00+08:00");
  const hour = 3600000;
  const course = "非常完整的课程名称——数值计算、概率与工程实践专题";
  const cx = "chaoxing";
  const mooc = "icourse163";
  const rain = "yuketang";
  const chaoxingKey = "tasks:chaoxing:mooc1-api.chaoxing.com";
  const makeTask = (id, platform, course, status, hours, extra) => ({
    id, title: `任务 ${id}`, platform, course, status, kind: "exam",
    dueAt: hours == null ? null : now + hours * hour,
    url: "https://example.com/tasks/" + id, ...extra
  });
  const snapshot = (tasks, status = "ok", message = "") => ({ tasks, lastSuccessAt: now, status, message });
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    Date.now = () => ${now};
    if (chrome.permissions) {
      chrome.permissions.contains = async ({ origins }) =>
        !origins[0].includes("mobilelearn") &&
        !["https://www.educoder.net/*", "https://onlineweb.zhihuishu.com/*", "https://pintia.cn/*"].includes(origins[0]);
      chrome.permissions.request = async ({ origins }) => { window.requestedOrigin = origins[0]; return false; };
      chrome.tabs.create = async ({ url }) => { window.openedPlatform = url; return { id: 1 }; };
      chrome.tabs.get = async () => ({ url: window.openedPlatform, status: "complete" });
      chrome.tabs.remove = async () => {};
      chrome.scripting.executeScript = async () => {
        if (window.refreshError) throw new Error(window.refreshError);
        return [{ result: { status: "ok", courses: [] } }];
      };
    }` });
  await resize(1440);
  await navigate();
  const ready = () => document.querySelectorAll("#cards .platform-card").length === 6;
  await waitFor(ready);
  await evaluate(async saved => chrome.storage.local.set(saved), {
    [chaoxingKey]: { ...snapshot([
      makeTask("late-hours", cx, course, "todo", -5),
      makeTask("late-days", cx, course, "todo", -49),
      makeTask("unknown", cx, course, "unknown", 26, {
        url: "https://mooc1-api.chaoxing.com/exam-ans/exam/phone/task-exam?taskrefId=33&courseId=11&classId=22&from=examlist"
      }),
      makeTask("drawn", cx, "已完成课程", "unknown", 28),
      makeTask("synced-done", cx, "已完成课程", "done", 30),
      makeTask("estimated", cx, "旧数据课程", "todo", null, { deadlineText: "剩余2天" }),
      makeTask("estimate-past", cx, "旧数据课程", "todo", null, { deadlineText: "剩余0分钟" }),
      makeTask("no-date", cx, "旧数据课程", "todo", null)
    ]), lastSuccessAt: now - 60 * 1000 },
    "tasks:icourse163:www.icourse163.org": snapshot([
      makeTask("urgent", mooc, course, "todo", 18),
      makeTask("mobile-unknown", mooc, "移动端课程", "unknown", 48)
    ], "login_required", "登录已失效，请重新登录。"),
    "tasks:yuketang:changjiang.yuketang.cn": snapshot([
      makeTask("later", rain, "数据结构", "todo", 96)
    ], "partial", "读取课程进度不完整。"),
    "task-status:drawn": "done", "task-status:deleted": "done", "task-status:synced-done": "done"
  });
  await page("Page.reload");
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 9);
  assert.equal(await evaluate(() => Date.now()), now);

  const visibleTasks = () => evaluate(() => [...document.querySelectorAll("#task-list tr")].map(row => row.dataset.taskId));
  const read = selector => evaluate(selector => document.querySelector(selector)?.textContent, selector);
  const hidden = selector => evaluate(selector => document.querySelector(selector).hidden, selector);
  const taskRow = id => `[data-task-id="${id}"]`;
  const badge = id => read(`${taskRow(id)} .status`);
  const relative = id => read(`${taskRow(id)} td:nth-child(3) .sub`);
  const stored = id => evaluate(async id => (await chrome.storage.local.get(`task-status:${id}`))[`task-status:${id}`], id);
  const metric = status => `.tab[data-filter="${status}"]`;

  const counts = () => evaluate(() => [...document.querySelectorAll(".tab span")].map(span => span.textContent));
  assert.deepEqual(await counts(), ["9", "5", "2", "2"]);
  assert.equal(await read("#total"), "共 9 项任务 · 待办 7 项");
  assert.equal(await read("#date"), "12 月 31 日　星期四");
  await click('#platforms [data-platform="icourse163"] + .nav-refresh');
  assert.equal(await read("#dialogTitle"), "中国大学 MOOC · 需要登录");
  assert.match(await read("#content"), /登录已失效，请重新登录。/);
  assert.match(await read("#content .note"), /显示旧数据/);
  assert.equal(await read("#content .actions button"), "重新登录");
  await press("Escape", 27);
  await click("#today");
  assert.deepEqual(await visibleTasks(), ["late-hours", "estimate-past"]);
  await click("#today");
  await click('[data-view="done"]');
  assert.deepEqual(await visibleTasks(), ["drawn"]);
  await click('[data-view="all"]');
  await click(metric("todo"));
  assert.deepEqual(await visibleTasks(), ["estimate-past", "urgent", "estimated", "later", "no-date"]);
  assert.equal(await hidden("#banner"), false);
  assert.equal(await read("#filterText"), "仅显示待完成任务");
  assert.equal(await evaluate(selector => document.querySelector(selector).ariaPressed, metric("todo")), "true");
  await click(metric("todo"));
  assert.equal((await visibleTasks()).length, 9);
  await click(metric("overdue"));
  assert.deepEqual(await visibleTasks(), ["late-days", "late-hours"]);
  assert.equal(await hidden("#banner"), false);
  assert.equal(await read("#filterText"), "仅显示已逾期任务");
  assert.equal(await evaluate(selector => document.querySelector(selector).ariaPressed, metric("overdue")), "true");
  await click(metric("overdue"));
  assert.equal((await visibleTasks()).length, 9);
  await click(metric("unknown"));
  assert.deepEqual(await visibleTasks(), ["unknown", "mobile-unknown"]);
  await click(metric("all"));
  assert.equal(await hidden("#banner"), true);
  await click(metric("unknown"));
  await click("#clear");
  assert.equal((await visibleTasks()).length, 9);
  assert.equal(await hidden("#banner"), true);

  assert.equal(await relative("late-hours"), "已逾期 5 小时");
  assert.equal(await relative("late-days"), "已逾期 2 天");
  assert.equal(await relative("urgent"), "剩余 18 小时");
  assert.equal(await relative("unknown"), "剩余 26 小时");
  assert.equal(await relative("mobile-unknown"), "2 天后");
  assert.equal(await relative("later"), "4 天后");
  assert.equal(await relative("estimate-past"), "");
  assert.equal(await relative("no-date"), "");
  assert.match(await read(`${taskRow("estimated")} .when`), /^约 /);
  assert.equal(await evaluate(() => document.querySelector('[data-task-id="estimated"] td[title]').title), "剩余2天");
  assert.equal(await evaluate(() => document.querySelector('[data-task-id="urgent"] .name').href), "https://example.com/tasks/urgent");
  assert.equal(
    await evaluate(() => document.querySelector('[data-task-id="unknown"] .name').href),
    "https://mooc1.chaoxing.com/exam-ans/exam/test/examcode/examnotes?courseId=11&classId=22&examId=33"
  );

  const thumbAligned = () => {
    const thumb = document.getElementById("thumb").getBoundingClientRect();
    const selected = document.querySelector("#platforms [aria-pressed=true]").getBoundingClientRect();
    return Math.abs(thumb.top - selected.top) < 1 && Math.abs(thumb.height - selected.height) < 1;
  };
  await evaluate(() => document.querySelector('[data-view="done"]').focus());
  await press("ArrowDown", 40);
  assert.equal(await evaluate(() => document.activeElement.dataset.platform), cx);
  await waitFor(thumbAligned);
  await click(metric("todo"));
  assert.deepEqual(await visibleTasks(), ["estimate-past", "estimated", "no-date"]);
  await click(metric("unknown"));
  assert.deepEqual(await visibleTasks(), ["unknown"]);
  await click("#clear");
  assert.equal((await visibleTasks()).length, 6);
  await click('#platforms [data-platform="zhihuishu"]');
  assert.equal(await read("#emptyText"), "未连接，可在平台管理中进行连接");
  await click('[data-view="all"]');

  await click("#course");
  assert.equal(await hidden("#courseMenu"), false);
  assert.deepEqual(await evaluate(name => {
    const option = [...document.querySelectorAll(".course-option")].find(el => el.dataset.course === name);
    return [option.querySelector(".course-option-name").textContent, option.querySelector(".course-count").textContent,
      [...option.querySelectorAll(".course-dot")].map(dot => getComputedStyle(dot).backgroundColor)];
  }, course), [course, "4", ["rgb(235, 16, 28)", "rgb(24, 173, 70)"]]);
  await press("Escape", 27);
  assert.equal(await hidden("#courseMenu"), true);
  assert.equal(await evaluate(() => document.activeElement.id), "course");
  await press("ArrowDown", 40);
  await press("ArrowDown", 40);
  const chosen = await evaluate(() => document.activeElement.dataset.course);
  assert.ok(chosen);
  await press("Enter", 13);
  assert.equal(await read("#courseText"), chosen);
  assert.equal(await hidden("#clearCourse"), false);
  await click("#course");
  assert.equal(await evaluate(() => document.querySelector('#courseMenu [aria-selected="true"]').dataset.course), chosen);
  await click("#title");
  assert.equal(await hidden("#courseMenu"), true);
  await click("#clearCourse");
  assert.equal(await read("#courseText"), "全部课程");

  const selectPlatform = id => click(id ? `#platforms [data-platform="${id}"]` : '[data-view="all"]');
  const completedTitles = () => evaluate(() =>
    [...document.querySelectorAll("#manual-completed-list [data-detail] span:first-child")].map(link => link.textContent));

  await click(`${taskRow("mobile-unknown")} .status`);
  await click('[data-mark="done"]');
  await waitFor(() => document.querySelectorAll("#manual-completed-list .finished-row").length === 2);
  assert.equal(await read("#manual-completed-label"), "已手动完成 (2)");
  await click("#manual-completed-label");
  assert.deepEqual(await completedTitles(), ["任务 drawn", "任务 mobile-unknown"]);

  await selectPlatform(rain);
  assert.equal(await hidden("#finished"), true);
  assert.deepEqual(await completedTitles(), []);
  assert.equal(await stored("drawn"), "done");
  assert.equal(await stored("mobile-unknown"), "done");

  await selectPlatform(cx);
  assert.equal(await hidden("#finished"), false);
  assert.equal(await read("#manual-completed-label"), "已手动完成 (1)");
  assert.deepEqual(await completedTitles(), ["任务 drawn"]);

  await selectPlatform(mooc);
  assert.equal(await hidden("#finished"), false);
  assert.equal(await read("#manual-completed-label"), "已手动完成 (1)");
  assert.deepEqual(await completedTitles(), ["任务 mobile-unknown"]);
  await click("#manual-completed-label");
  await click("#manual-completed-list [data-restore]");
  await waitFor(() => document.getElementById("finished").hidden);
  assert.equal(await badge("mobile-unknown"), "待确认");

  await selectPlatform("");
  assert.equal(await read("#manual-completed-label"), "已手动完成 (1)");
  await click("#manual-completed-label");
  assert.equal(await read("#manual-completed-list [data-detail] span:first-child"), "任务 drawn");
  await click("#manual-completed-list [data-restore]");
  await waitFor(() => document.getElementById("finished").hidden);
  assert.equal(await stored("drawn"), undefined);
  assert.equal(await badge("drawn"), "待确认");

  await evaluate(() => document.querySelector('[data-task-id="unknown"] .status').focus());
  await press("Enter", 13);
  await evaluate(() => document.querySelector('[data-mark="done"]').focus());
  await press("Enter", 13);
  await waitFor(() => document.activeElement.id === "undo");
  assert.equal(await read("#message"), "已将「任务 unknown」设为完成");
  assert.equal(await evaluate(() => document.activeElement.id), "undo");
  assert.equal(await stored("unknown"), "done");
  assert.equal((await visibleTasks()).includes("unknown"), false);
  await press("Enter", 13);
  await waitFor(() => document.getElementById("undo").hidden);
  assert.equal(await stored("unknown"), undefined);
  assert.equal(await badge("unknown"), "待确认");

  await waitFor(() => !document.querySelector("#task-list").getAnimations({ subtree: true }).length);
  await pointerClick(`${taskRow("unknown")} .status`);
  assert.ok(await evaluate(() => document.querySelector("#dialog").open));
  await pointerClick('[data-mark="todo"]');
  await waitFor(() => document.querySelector('[data-task-id="unknown"] .quick'));
  assert.equal(await stored("unknown"), "todo");
  assert.equal(await badge("unknown"), "待完成 · 手动");
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('[data-task-id="unknown"] .quick>div')).opacity), "0");
  await pointerClick(`${taskRow("unknown")} [data-quick="done"]`);
  await waitFor(() => document.querySelector("#message").textContent.includes("设为完成"));
  assert.equal(await evaluate(() => document.querySelector('[data-task-id="mobile-unknown"] .quick')), null);
  await waitFor(() => document.getElementById("toast").hidden);
  assert.equal(await stored("unknown"), "done");
  await page("Page.reload");
  await waitFor(() => document.getElementById("manual-completed-label").textContent === "已手动完成 (1)");
  await click("#manual-completed-label");
  await click("#manual-completed-list [data-restore]");
  await waitFor(() => document.getElementById("finished").hidden);
  assert.equal(await stored("unknown"), undefined);
  assert.equal(await badge("unknown"), "待确认");

  const platformStyles = await evaluate(ids => ids.map(id => {
    const card = document.querySelector(`#cards [data-platform="${id}"]`);
    const nav = document.querySelector(`#platforms [data-platform="${id}"]`);
    const mark = card.querySelector(".brand-icon");
    const source = [...document.querySelectorAll("#task-list .source")].find(node => node.textContent === card.querySelector(".identity").textContent);
    return [getComputedStyle(mark).color, [nav, source].every(node => node.querySelector(".brand-icon").isEqualNode(mark)),
      card.querySelector("p.warning")?.textContent ?? null];
  }), [cx, mooc, rain]);
  assert.deepEqual(platformStyles, [
    ["rgb(235, 16, 28)", true, "尚未授权课程任务，请在平台管理中补全授权。"],
    ["rgb(24, 173, 70)", true, "登录已失效，请重新登录。"],
    ["rgb(32, 149, 255)", true, "读取课程进度不完整。"]
  ]);
  assert.equal(await evaluate(() => document.querySelector("#addPlatform")), null);
  assert.equal(await read('#cards [data-platform="educoder"] .identity'), "头歌");
  assert.equal(await read('#cards [data-platform="zhihuishu"] .identity'), "智慧树");
  assert.equal(await evaluate(() => document.querySelectorAll("#platforms .nav").length), 6);
  assert.match(await read('#cards [data-platform="icourse163"] .note'), /显示旧数据/);
  assert.equal(await read("#syncInfo"), "3 个平台需处理");
  for (const width of [1440, 1010, 681, 680, 390, 320]) {
    await resize(width);
    assert.ok(await evaluate(() => {
      const tabs = [...document.querySelectorAll(".tab")].map(card => card.getBoundingClientRect());
      const row = document.querySelector('[data-task-id="urgent"]');
      const mobile = innerWidth <= 680;
      const cells = [...row.cells].slice(0, 4).map(cell => cell.getBoundingClientRect());
      const [title, source, date, status] = cells;
      return tabs.every(tab => tab.top === tabs[0].top && tab.left >= 0 && tab.right <= innerWidth) &&
        (getComputedStyle(row).display === "grid") === mobile &&
        (getComputedStyle(document.querySelector("#mobile")).display === "flex") === (innerWidth <= 1010) &&
        (mobile ? title.bottom <= source.top && title.right <= status.left && source.top <= date.top :
          title.right <= source.left && source.right <= date.left && date.right <= status.left) &&
        document.documentElement.scrollWidth === document.documentElement.clientWidth;
    }), `layout at ${width}px`);
    await click("#course");
    assert.equal(await evaluate(() => {
      const menu = document.getElementById("courseMenu").getBoundingClientRect();
      return menu.left >= 0 && menu.right <= innerWidth;
    }), true);
    await press("Escape", 27);
  }
  await click("#mobileSort");
  await click('#dialog [data-sort="deadline"]');
  await click("#dialog .primary");
  assert.equal((await visibleTasks())[0], "later");

  await click("#mobileManage");
  assert.equal(await read("#managerTitle"), "平台管理");
  await click('#cards [data-platform="chaoxing"] [data-act="access"]');
  await click("#confirm");
  assert.equal(await evaluate(() => window.requestedOrigin), "https://mobilelearn.chaoxing.com/*");
  await click('#cards [data-platform="icourse163"] [data-act=refresh]');
  await waitFor(() => document.querySelector('#cards [data-platform="icourse163"] .meta.ok'));
  assert.equal((await visibleTasks()).includes("urgent"), false);
  await evaluate(() => { window.refreshError = "模拟读取失败"; });
  await click('#cards [data-platform="icourse163"] [data-act=refresh]');
  await waitFor(() => document.querySelector('#cards [data-platform="icourse163"].sync-failed .meta.error'));
  assert.equal(await read('#cards [data-platform="icourse163"] p.warning'), "模拟读取失败");
  await click(".rain details summary");
  await evaluate(() => {
    const school = document.querySelector(".rain details input");
    school.value = "42";
    school.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(async () => (await chrome.storage.local.get("rainSchoolIds")).rainSchoolIds?.changjiang === "42");
  await waitFor(() => !document.querySelector(".rain select").disabled);
  const switchRegion = async value => {
    await evaluate(value => {
      const selector = document.querySelector(".rain select");
      selector.value = value;
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
    await waitFor(async value => (await chrome.storage.local.get("rainRegion")).rainRegion === value, value);
    await waitFor(() => !document.querySelector(".rain select").disabled);
    return evaluate(() => document.querySelector(".rain details input").value);
  };
  for (const [region, id] of [["hetang", "43"], ["huanghe", "44"], ["standard", "45"]]) {
    assert.equal(await switchRegion(region), "");
    await evaluate(value => {
      document.querySelector(".rain input").value = value;
      document.querySelector(".rain form").requestSubmit();
    }, id);
    await waitFor(() => !document.querySelector(".rain select").disabled);
  }
  assert.equal(await switchRegion("changjiang"), "42");
  assert.deepEqual(await evaluate(async () => (await chrome.storage.local.get("rainSchoolIds")).rainSchoolIds),
    { changjiang: "42", hetang: "43", huanghe: "44", standard: "45" });

  await click("#backToTasks");
  await resize(1440, 4000);
  await waitFor(() => document.querySelector("#jump").hidden);
  await resize(1440, 520);
  assert.equal(await evaluate(() => document.querySelector("#jump").hidden), true);
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await evaluate(() => window.scrollTo(0, (document.scrollingElement.scrollHeight - innerHeight) / 2));
  const pageJumpLabel = label => waitFor(label => {
    const button = document.querySelector("#jump");
    return button.getAttribute("aria-label") === label && !button.hidden;
  }, label);
  await pageJumpLabel("跳到底部");
  await evaluate(async () => {
    const button = document.querySelector("#jump");
    await Promise.all(button.getAnimations({ subtree: true }).map(animation => animation.finished));
  });
  const sampleJumpAnimation = delta => evaluate(async delta => {
    const button = document.querySelector("#jump");
    window.scrollBy(0, delta);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const animations = button.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = animation.effect.getTiming().duration / 2;
    }
    const transform = getComputedStyle(button.querySelector("svg")).transform;
    for (const animation of animations) animation.finish();
    return transform !== "none" && Math.abs(new DOMMatrix(transform).b) > 0.01;
  }, delta);
  assert.ok(await sampleJumpAnimation(-60));
  await pageJumpLabel("回到顶部");
  assert.ok(await sampleJumpAnimation(60));
  await pageJumpLabel("跳到底部");
  await pointerClick("#jump");
  await waitFor(() => {
    const { scrollHeight, scrollTop, clientHeight } = document.scrollingElement;
    return scrollHeight - scrollTop - clientHeight <= 1 &&
      document.querySelector("#jump").hidden;
  });
  await evaluate(() => window.scrollBy(0, -60));
  await pageJumpLabel("回到顶部");
  await evaluate(() => document.querySelector("#jump").focus());
  await press("Enter", 13);
  await waitFor(() => scrollY <= 1 && document.querySelector("#jump").hidden);
  await resize(320, 680);
  await evaluate(() => window.scrollBy(0, 60));
  await pageJumpLabel("跳到底部");
  assert.equal(await evaluate(() => {
    const button = document.querySelector("#jump").getBoundingClientRect();
    return button.right > innerWidth - 24 && button.right <= innerWidth &&
      Math.abs(button.bottom - innerHeight + (document.querySelector("#toast").hidden ? 16 : 80)) < 1;
  }), true);
});

test("rapid platform switching retargets the moving thumb and keeps the dashboard in place", { skip, timeout: 15000 }, async t => {
  const { page, evaluate, waitFor, navigate, resize } = await openDashboard(t);
  await resize(1440, 1250);
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await navigate();
  await waitFor(() => document.querySelector("#platforms .nav"));
  await evaluate(async () => {
    const now = Date.now();
    const snapshot = (platform, count) => ({
      status: "ok", lastSuccessAt: now,
      tasks: Array.from({ length: count }, (_, index) => ({
        id: `${platform}:${index}`, platform, title: `任务 ${index}`, course: "测试课程",
        kind: "homework", status: "todo", dueAt: now + 86400000, url: `https://example.com/tasks/${index}`
      }))
    });
    await chrome.storage.local.set({
      "tasks:chaoxing:mooc1-api.chaoxing.com": snapshot("chaoxing", 6),
      "tasks:icourse163:www.icourse163.org": snapshot("icourse163", 65)
    });
  });
  await page("Page.reload");
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 71);
  await evaluate(() => {
    const classicScrollbar = document.createElement("style");
    classicScrollbar.textContent = "html::-webkit-scrollbar { width: 18px; }";
    document.head.append(classicScrollbar);
  });
  const position = () => evaluate(() => ({
    overflowing: document.scrollingElement.scrollHeight > innerHeight,
    gutter: innerWidth - document.body.getBoundingClientRect().width,
    left: ["#rail", "#workspace", "#board .page"].map(selector => document.querySelector(selector).getBoundingClientRect().left)
  }));
  const all = await position();
  assert.equal(all.overflowing, true);
  assert.equal(all.gutter, 18);

  await evaluate(() => document.querySelector('#platforms [data-platform="chaoxing"]').click());
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 6);
  await waitFor(() => !document.querySelector("#task-list").getAnimations({ subtree: true }).length);
  assert.deepEqual(await position(), { ...all, overflowing: false });
  const movement = await evaluate(async () => {
    const thumb = document.getElementById("thumb");
    const top = () => thumb.getBoundingClientRect().top;
    const start = top();
    document.querySelector('#platforms [data-platform="icourse163"]').click();
    const [first] = thumb.getAnimations();
    first.pause();
    first.currentTime = 65;
    const mid = top();
    const target = document.querySelector('#platforms [data-platform="yuketang"]');
    target.click();
    const [next] = thumb.getAnimations();
    const retarget = top();
    await next.finished;
    return { start, mid, retarget, end: top(), goal: target.getBoundingClientRect().top,
      duration: first.effect.getTiming().duration };
  });
  assert.equal(movement.duration, 240);
  assert.ok(movement.start < movement.mid && movement.mid < movement.end);
  assert.ok(Math.abs(movement.mid - movement.retarget) < 1);
  assert.ok(Math.abs(movement.end - movement.goal) < 1);
  await evaluate(() => document.querySelector('[data-view="all"]').click());
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 71);
  assert.deepEqual(await position(), all);

  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  assert.equal(await evaluate(() => {
    const option = document.querySelector('#platforms [data-platform="chaoxing"]');
    option.click();
    const thumb = document.querySelector("#thumb");
    return thumb.getAnimations().length === 0 &&
      Math.abs(thumb.getBoundingClientRect().top - option.getBoundingClientRect().top) < 1;
  }), true);
});

test("platform guide opens the bundled template and developer documentation in separate tabs", { skip, timeout: 15000 }, async t => {
  const { send, page, navigate, waitFor, evaluate, click, press, resize } = await openDashboard(t);
  await navigate();
  await waitFor(() => !!document.querySelector("#cards article"));
  await click("#manage");
  assert.ok(await evaluate(() => document.querySelector("#platformGuide").hidden));
  await click('#preferencesNav [data-section="cards"]');
  await waitFor(() => !document.querySelector("#manager").getAnimations().length);
  for (const width of [1440, 681, 480, 390, 320]) {
    await resize(width);
    assert.ok(await evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const title = rect("#managerTitle");
      const plus = rect("#platformGuide");
      return plus.width > 0 && title.right <= plus.left && plus.right <= rect("#syncAll").left &&
        title.top < plus.bottom && title.bottom > plus.top;
    }), "platform header at " + width);
  }
  await click("#platformGuide");
  const urls = await evaluate(() => {
    const dialog = document.querySelector("#dialog");
    if (!dialog.open || dialog.querySelector("form") || dialog.scrollWidth > dialog.clientWidth) return [];
    return [...dialog.querySelectorAll("a[target=_blank]")].map(a => a.getAttribute("href"));
  });
  assert.deepEqual(urls, ["backend/adapters/adapter-template.js"]);
  for (const path of [...urls, "developer.md"]) {
    if (path === "developer.md") {
      await click("#developerGuide");
      assert.ok(await evaluate(() => {
        const dialog = document.querySelector("#dialog");
        return dialog.open && dialog.scrollWidth <= dialog.clientWidth &&
          dialog.textContent.includes("下载列表") &&
          dialog.querySelector('a[download="developer.md"][href="developer.md"]')?.textContent === "下载文档" &&
          dialog.querySelector('a[target=_blank][href="developer.md"]')?.textContent === "浏览器查看";
      }));
    }
    const href = await evaluate(path => chrome.runtime.getURL(path), path);
    await click(`#dialog a[target=_blank][href="${path}"]`);
    let target;
    for (let attempt = 0; !target && attempt < 80; attempt++) {
      target = (await send("Target.getTargets")).targetInfos.find(item => item.url === href);
      if (!target) await delay(50);
    }
    assert.ok(target, "new tab for " + path);
    const { sessionId } = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    const expected = path.endsWith(".js") ? "export const examplePlatformAdapter" : "项目结构";
    let content;
    for (let attempt = 0; !content && attempt < 80; attempt++) {
      const { result } = await send("Runtime.evaluate", {
        expression: `document.body?.textContent.includes(${JSON.stringify(expected)})`, returnByValue: true
      }, sessionId);
      content = result.value;
      if (!content) await delay(50);
    }
    assert.ok(content, "loaded content for " + path);
    await send("Target.closeTarget", { targetId: target.targetId });
  }
  await press("Escape", 27);
  await waitFor(() => !document.querySelector("#dialog").open);
  await click('#compactNav [data-section="aboutPage"]');
  assert.ok(await evaluate(() => document.querySelector("#platformGuide").hidden));
});

test("legacy connect link opens platform management without a creation dialog", { skip, timeout: 15000 }, async t => {
  const { page, navigate, waitFor, evaluate } = await openDashboard(t);
  await navigate();
  await waitFor(() => !!document.querySelector("#cards article"));
  const url = await evaluate(() => chrome.runtime.getURL("connect.html"));
  await page("Page.navigate", { url });
  await waitFor(() => location.pathname === "/dashboard.html" && !location.hash &&
    document.querySelector("#manager")?.inert === false && document.querySelector("#cards article"));
  assert.equal(await evaluate(() => document.querySelector("#dialog").open), false);
  assert.equal(await evaluate(() => !!document.querySelector("#addPlatform")), false);
  const error = await evaluate(async () => {
    const { savePlatformConfig } = await import("./backend/platforms.js");
    return savePlatformConfig({ id: "new_site" }).catch(error => error.message);
  });
  assert.match(error, /找不到该平台配置/);
});

test("existing configured platforms remain editable and can still supply dashboard tasks", { skip, timeout: 25000 }, async t => {
  const { page, onEvent, evaluate, waitFor, click, pointerClick, resize, navigate } = await openDashboard(t);
  const taskOrigin = "https://courses.fixture.test";
  const loginUrl = "https://accounts.fixture.test/sign-in";
  const loginIcon = new URL("/favicon.ico", loginUrl).href;
  const taskIcon = taskOrigin + "/favicon.ico";
  const customIcon = "https://images.fixture.test/logo.svg";
  const missingIcon = "https://images.fixture.test/missing.svg";
  const localImage = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="128"><rect width="256" height="128" fill="blue"/></svg>';
  const preview = "#platform-icon-preview";
  const card = '#cards [data-platform="campus_lms"]';
  const cardMark = card + " .brand-icon";
  const imageBody = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="green"/></svg>').toString("base64");
  const availableImages = new Set([loginIcon, taskIcon, customIcon]);
  onEvent("Fetch.requestPaused", async ({ requestId, request }) => {
    const found = availableImages.has(request.url);
    await page("Fetch.fulfillRequest", {
      requestId, responseCode: found ? 200 : 404,
      responseHeaders: [{ name: "Content-Type", value: "image/svg+xml" }], body: found ? imageBody : ""
    });
  });
  await page("Fetch.enable", { patterns: [{ urlPattern: "https://*.fixture.test/*", resourceType: "Image" }] });
  const waitForIcon = (mark, url) => waitFor((mark, url) => {
    const element = document.querySelector(mark);
    const image = element?.querySelector("img");
    return image?.src === url && !image.hidden && image.naturalWidth > 0 &&
      getComputedStyle(element.querySelector("span")).display === "none";
  }, mark, url);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (chrome.permissions) {
      chrome.permissions.contains = async ({ origins }) =>
        origins[0] === ${JSON.stringify(taskOrigin + "/*")} && Boolean(sessionStorage.getItem("site-granted"));
      chrome.permissions.request = async ({ origins }) => {
        window.requestedOrigins = origins;
        if (!window.acceptPermission) return false;
        sessionStorage.setItem("site-granted", "yes");
        return true;
      };
      window.openedSites = [];
      chrome.tabs.create = async ({ url }) => { window.openedSite = url; window.openedSites.push(url); return { id: 1 }; };
      chrome.tabs.get = async () => ({ url: window.openedSite, status: "complete" });
      chrome.tabs.remove = async () => {};
      chrome.scripting.executeScript = ({ func, args }) => new Promise(resolve => {
          window.reader = { source: func.toString(), args };
          window.finishRead = result => resolve([{ result }]);
      });
    }` });
  await navigate();
  await waitFor(() => document.querySelector("#cards article"));
  await evaluate(config => chrome.storage.local.set({ "configured-platforms": [config] }), {
    id: "campus_lms", name: "旧平台", entryUrl: taskOrigin + "/tasks", loginUrl, kind: "homework",
    selectors: { rows: ".task", title: ".title", link: "a[href]" }
  });
  await page("Page.reload");
  await waitFor(selector => !!document.querySelector(selector), card);
  await pointerClick("#mobileManage");
  await waitFor(() => !document.querySelector("#manager").getAnimations().length);
  await pointerClick('#compactNav [data-section="cards"]');
  await waitFor(() => !document.querySelector("#cards").getAnimations().length);
  await pointerClick(card + " .identity");
  await waitFor(() => document.getElementById("save-platform")?.disabled === false);
  assert.equal(await evaluate(() => location.pathname), "/dashboard.html");
  await resize(320);
  assert.ok(await evaluate(() => {
    const dialog = document.querySelector("#dialog");
    return dialog.open && dialog.scrollWidth === dialog.clientWidth &&
      document.querySelector("#sampleCard article").inert &&
      document.querySelector("#site-permission").getBoundingClientRect().top >
        document.querySelector("#sampleNav").getBoundingClientRect().bottom;
  }));
  assert.equal(await evaluate(() => document.querySelector("#optional-rules").open), false);
  const fill = fields => evaluate(fields => {
    for (const [name, value] of Object.entries(fields)) {
      const input = document.getElementById("platform-form").elements[name];
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, fields);
  const chooseIconFile = (content, type) => evaluate((content, type) => {
    const file = document.querySelector("#icon-file");
    const selection = new DataTransfer();
    selection.items.add(new File([content], "campus.svg", { type }));
    file.files = selection.files;
    file.dispatchEvent(new Event("change", { bubbles: true }));
    return document.getElementById("save-platform").disabled;
  }, content, type);
  await fill({
    name: "测试课程平台", entryUrl: "https://*/*", loginUrl,
    rows: ".task", title: "[", link: "a[href]", course: ".course", status: ".status",
    deadline: "time", taskIdAttribute: "data-task-id"
  });
  await click("#save-platform");
  assert.equal(await evaluate(() => document.getElementById("site-permission").value), "");
  await fill({ entryUrl: taskOrigin + "/tasks" });
  await click("#save-platform");
  assert.ok(await evaluate(() => document.querySelector('[name="title"]').validity.customError));
  assert.equal(await evaluate(() => document.getElementById("site-permission").value), taskOrigin + "/*");
  await waitForIcon(preview, loginIcon);
  await fill({ loginUrl: "" });
  await waitForIcon(preview, taskIcon);
  await fill({ loginUrl, iconUrl: missingIcon });
  await waitForIcon(preview, loginIcon);
  await fill({ title: ".title" });
  await fill({ course: "[" });
  await click("#save-platform");
  assert.equal(await evaluate(() => document.querySelector("#optional-rules").open), true);
  assert.ok(await evaluate(() => document.querySelector('[name="course"]').validity.customError));
  await fill({ course: ".course" });
  await fill({ iconUrl: "http://images.fixture.test/logo.svg" });
  await click("#save-platform");
  assert.ok(await evaluate(() => document.getElementById("icon-url").validity.customError));
  await fill({ iconUrl: customIcon });
  await waitForIcon(preview, customIcon);

  await page("Page.setInterceptFileChooserDialog", { enabled: true });
  const fileChooser = new Promise(resolve => onEvent("Page.fileChooserOpened", resolve));
  await pointerClick("#icon-file");
  assert.equal((await fileChooser).mode, "selectSingle");
  await page("Page.setInterceptFileChooserDialog", { enabled: false });
  await chooseIconFile("broken image", "image/svg+xml");
  await waitFor(() => document.getElementById("icon-file-message").textContent.includes("无法读取"));
  await waitForIcon(preview, customIcon);
  assert.equal(await chooseIconFile(localImage, "image/svg+xml"), true);
  await waitFor(() => {
    const image = document.querySelector("#platform-icon-preview img");
    return image?.src.startsWith("data:image/png;base64,") && !image.hidden &&
      image.naturalWidth === 128 && image.naturalHeight === 64;
  });
  const localIcon = await evaluate(() => document.querySelector("#platform-icon-preview img").src);
  await click("#save-platform");
  await waitFor(() => !document.getElementById("dialog").open);
  await waitForIcon(cardMark, localIcon);
  assert.equal(await evaluate(() => location.pathname), "/dashboard.html");
  assert.ok(await evaluate(() => document.querySelector('#platforms [data-platform="campus_lms"]')));
  assert.equal(await evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), true);
  assert.equal(await evaluate(selector => document.querySelector(selector + " .meta").textContent, card), "未连接");

  const connect = card + " [data-act=connect]";
  const refresh = card + " [data-act=refresh]";
  await click(connect);
  await click("#confirm");
  await waitFor(() => window.requestedOrigins);
  assert.deepEqual(await evaluate(() => window.requestedOrigins), [taskOrigin + "/*"]);
  assert.equal(await evaluate(() => window.openedSite), undefined);
  await evaluate(() => { window.acceptPermission = true; });
  await click(connect);
  await click("#confirm");
  await waitFor(url => window.openedSite === url, loginUrl);
  await click(refresh);
  await waitFor(() => window.reader);
  const { source, args } = await evaluate(() => window.reader);
  assert.equal(await evaluate(() => window.openedSite), taskOrigin + "/tasks");

  // Evaluate the same self-contained function Chrome injects, with a fixture document.
  const markup = `<base href="${taskOrigin}/tasks"><article class="task" data-task-id="42">
      <a class="title" href="/tasks/42">图的遍历</a><span class="course">数据结构</span>
      <span class="status">未提交</span><time datetime="2099-12-31T22:00:00+08:00">期末截止</time>
    </article>`;
  const reading = await page("Runtime.evaluate", {
    expression: `((markup, args) => {
      const document = new DOMParser().parseFromString(markup, "text/html");
      const location = { origin: args[1] };
      return (${source})(...args);
    })(${JSON.stringify(markup)}, ${JSON.stringify(args)})`,
    awaitPromise: true,
    returnByValue: true
  });
  assert.ok(!reading.exceptionDetails, reading.exceptionDetails?.text);
  assert.equal(reading.result.value.status, "ok");
  await evaluate(result => window.finishRead(result), reading.result.value);
  await waitFor(() => document.querySelector("#task-list .name")?.textContent === "图的遍历");
  assert.equal(await evaluate(() => document.querySelector("#task-list .name").href), taskOrigin + "/tasks/42");
  const task = await evaluate(async () => {
    const key = "tasks:campus_lms:courses.fixture.test";
    return (await chrome.storage.local.get(key))[key].tasks[0];
  });
  assert.equal(task.status, "todo");
  assert.equal(task.course, "数据结构");
  assert.equal(task.dueAt, Date.parse("2099-12-31T22:00:00+08:00"));

  await resize(1424);
  await click(card + " .identity");
  await waitFor(() => document.getElementById("save-platform")?.disabled === false);
  assert.equal(await evaluate(() => document.getElementById("save-platform").textContent), "保存修改");
  assert.equal(await evaluate(() => document.querySelector('[name="loginUrl"]').value), loginUrl);
  assert.equal(await evaluate(() => document.querySelector("#connect-site").href), loginUrl);
  assert.equal(await evaluate(() => document.getElementById("reset-platform").hidden), true);
  await waitFor(() => !document.querySelector("#dialog").getAnimations().length);
  for (const width of [1424, 320]) {
    await resize(width);
    assert.ok(await evaluate(selector => {
      const editor = document.querySelector("#appearance-fields").getBoundingClientRect();
      const preview = document.querySelector(".sample").getBoundingClientRect();
      const sample = document.querySelector("#sampleCard article");
      const actual = document.querySelector(selector);
      const controls = [...sample.querySelectorAll(".controls button")];
      const dialog = document.querySelector("#dialog");
      const bounds = dialog.getBoundingClientRect();
      return (innerWidth > 700 ? editor.right < preview.left && editor.top === preview.top && bounds.width === 742 :
        editor.bottom < preview.top && editor.left === preview.left) &&
        sample.textContent === actual.textContent && sample.inert &&
        controls.length === 3 && controls.every(control => control.scrollWidth === control.clientWidth) &&
        dialog.scrollWidth === dialog.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth;
    }, card), `live preview at ${width}px`);
  }
  await resize(320);
  assert.equal(await evaluate(() => document.querySelector('[name="id"]').readOnly), true);
  assert.equal(await evaluate(() => document.querySelector('[name="rows"]').value), ".task");
  assert.equal(await evaluate(() => document.querySelector("#optional-rules").open), true);
  assert.equal(await evaluate(() => document.getElementById("icon-url").value), customIcon);
  await waitForIcon(preview, localIcon);
  await waitForIcon("#sampleNav .brand-icon", localIcon);
  await click("#remove-icon-file");
  await waitForIcon(preview, customIcon);
  await click("#remove-icon-file");
  await waitForIcon(preview, loginIcon);
  await fill({ name: "已更新课程平台" });
  assert.deepEqual(await evaluate(() => ["#sampleCard .identity", "#sampleNav"]
    .map(selector => document.querySelector(selector).textContent)), Array(2).fill("已更新课程平台"));
  await click("#save-platform");
  await waitFor(selector => document.querySelector(selector + " .identity")?.textContent === "已更新课程平台", card);
  await waitForIcon(cardMark, loginIcon);
  assert.equal(await evaluate(() => document.querySelectorAll('#cards [data-platform="campus_lms"]').length), 1);
  await waitFor(() => document.querySelector("#task-list .name")?.textContent === "图的遍历");

  availableImages.delete(loginIcon);
  await evaluate(async () => {
    const key = "configured-platforms";
    const { [key]: configs } = await chrome.storage.local.get(key);
    delete configs[0].iconUrl;
    delete configs[0].iconDataUrl;
    await chrome.storage.local.set({ [key]: configs });
  });
  await page("Page.reload", { ignoreCache: true });
  await waitFor(mark => {
    const element = document.querySelector(mark);
    return element && !element.querySelector("img") && getComputedStyle(element.querySelector("span")).display !== "none";
  }, cardMark);

  const builtIn = '#cards [data-platform="chaoxing"]';
  await click("#mobileManage");
  await click('#compactNav [data-section="cards"]');
  await click(builtIn + " .identity");
  await waitFor(() => document.getElementById("save-platform")?.disabled === false);
  assert.equal(await evaluate(() => document.querySelector("#sampleCard .identity").textContent), "学习通");
  assert.equal(await evaluate(() => document.querySelector("#task-rules").hidden), true);
  assert.equal(await evaluate(() => document.getElementById("entry-url").readOnly), true);
  assert.equal(await evaluate(() => document.getElementById("reset-platform").disabled), true);
  await fill({ name: "我的学习通" });
  assert.equal(await evaluate(() => document.getElementById("reset-platform").disabled), false);
  await chooseIconFile(localImage, "image/svg+xml");
  await waitForIcon(preview, localIcon);
  await click("#save-platform");
  await waitForIcon(builtIn + " .brand-icon", localIcon);
  assert.equal(await evaluate(selector => document.querySelector(selector + " .identity")?.textContent, builtIn), "我的学习通");
  await waitFor(() => document.querySelector('#platforms [data-platform="chaoxing"] .nav-name')?.textContent === "我的学习通");

  await evaluate(async () => {
    await chrome.storage.local.set({
      "tasks:campus_lms:old.fixture.test": { tasks: [{ id: "legacy-task" }] },
      "task-status:legacy-task": "done",
      "task-status:campus_lms:removed-task": "todo",
      "task-status:chaoxing:unrelated": "done"
    });
    const { createPlatforms } = await import("./backend/platforms.js");
    const platform = (await createPlatforms()).find(item => item.id === "campus_lms");
    window.campusPlatform = platform;
    window.pendingPlatformRefresh = platform.refresh();
  });
  await waitFor(() => window.reader);
  await click(card + " [data-act=disconnect]");
  await click("#cancel");
  assert.equal(await evaluate(() => document.querySelectorAll("#task-list tr").length), 1);
  await click(card + " [data-act=disconnect]");
  await click("#confirm");
  await waitFor(selector => document.querySelector(selector + " [data-act=disconnect]").disabled, card);
  await evaluate(result => {
    window.latePlatformRefresh = window.campusPlatform.refresh();
    window.finishRead(result);
  }, reading.result.value);
  await waitFor(selector => document.querySelector(selector + " .meta").textContent === "未连接", card);
  assert.deepEqual(await evaluate(async () => [
    Boolean(await window.pendingPlatformRefresh), Boolean(await window.latePlatformRefresh)
  ]), [true, false]);
  assert.deepEqual(await evaluate(() => window.openedSites), [taskOrigin + "/tasks"]);
  assert.equal(await evaluate(() => document.querySelectorAll("#task-list tr").length), 0);
  const after = await evaluate(() => chrome.storage.local.get(null));
  assert.equal(after["platform-disconnected:campus_lms"], true);
  assert.equal(after["task-status:legacy-task"], undefined);
  assert.equal(after["task-status:campus_lms:removed-task"], undefined);
  assert.equal(after["task-status:chaoxing:unrelated"], "done");
  assert.equal(Object.keys(after).some(key => key.startsWith("tasks:campus_lms:")), false);
  assert.equal(after["configured-platforms"][0].name, "已更新课程平台");
  assert.equal(after["built-in-platform-profiles"].chaoxing.name, "我的学习通");

  await page("Page.reload");
  await waitFor(selector => document.querySelector(selector + " .meta")?.textContent === "未连接", card);
  assert.equal(await evaluate(selector => document.querySelector(selector + " [data-act=refresh]").disabled, card), true);
  await evaluate(() => { window.acceptPermission = true; });
  await click("#mobileManage");
  await click('#compactNav [data-section="cards"]');
  await click(connect);
  await click("#confirm");
  await waitFor(url => window.openedSite === url, loginUrl);
  assert.equal(await evaluate(selector => document.querySelector(selector + " .meta").textContent, card), "等待同步");

  await click(builtIn + " .identity");
  await waitFor(() => document.getElementById("reset-platform")?.disabled === false);
  await click("#reset-platform");
  assert.equal(await evaluate(() => document.querySelector("#sampleCard .identity").textContent), "学习通");
  assert.equal(await evaluate(() => document.querySelector("#platform-icon-preview img")), null);
  assert.equal(await evaluate(async () => {
    const profiles = (await chrome.storage.local.get("built-in-platform-profiles"))["built-in-platform-profiles"];
    return profiles.chaoxing.name;
  }), "我的学习通");
  await click("#save-platform");
  await waitFor(selector => document.querySelector(selector + " .identity")?.textContent === "学习通", builtIn);
  assert.equal(await evaluate(async () => {
    const profiles = (await chrome.storage.local.get("built-in-platform-profiles"))["built-in-platform-profiles"];
    return profiles.chaoxing;
  }), undefined);
});

test("submitted Chaoxing course tasks are hidden and unresolved ones keep both manual choices", { skip, timeout: 20000 }, async t => {
  const { page, evaluate, waitFor, click, resize, navigate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (chrome.permissions) {
      chrome.permissions.contains = async ({ origins }) => origins[0].endsWith(".chaoxing.com/*");
    }` });
  await navigate();
  await waitFor(() => document.querySelector("#cards article"));
  await evaluate(async () => {
    const now = Date.now();
    const courseTask = (id, status, offset) => ({
      id, title: id, platform: "chaoxing", course: "课堂", kind: "course_task",
      status, dueAt: now + offset, url: "https://mooc1.chaoxing.com/"
    });
    await chrome.storage.local.set({
      "tasks:chaoxing:mobilelearn.chaoxing.com": {
        status: "ok",
        lastSuccessAt: now,
        tasks: [
          courseTask("submitted-classroom", "done", -86400000),
          courseTask("manually-pending", "unknown", 86400000),
          courseTask("manually-finished", "unknown", 172800000)
        ]
      },
      "task-status:submitted-classroom": "todo"
    });
  });
  await page("Page.reload");
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 2);

  const row = id => `[data-task-id="${id}"]`;
  const read = selector => evaluate(selector => document.querySelector(selector)?.textContent, selector);
  assert.equal(await read(row("submitted-classroom")), undefined);
  assert.equal(await evaluate(() => document.getElementById("finished").hidden), true);
  assert.equal(await read("#total"), "共 2 项任务 · 待办 0 项");
  assert.equal(await read("[data-filter=overdue] span"), "0");
  assert.equal(await read("[data-filter=unknown] span"), "2");

  await click('#platforms [data-platform="chaoxing"]');
  assert.equal(await read(row("submitted-classroom")), undefined);
  await resize(320);
  assert.equal(await evaluate(selector => {
    const badge = document.querySelector(selector + " .status");
    return getComputedStyle(badge).display !== "none" && getComputedStyle(badge).visibility === "visible";
  }, row("manually-pending")), true);
  assert.equal(await read(row("manually-pending") + " .status"), "待确认");

  await click(row("manually-pending") + " .status");
  await click("[data-mark=todo]");
  await waitFor(selector => document.querySelector(selector + " .status")?.textContent === "待完成 · 手动", row("manually-pending"));
  await click(row("manually-finished") + " .status");
  await click("[data-mark=done]");
  await waitFor(() => document.getElementById("manual-completed-label").textContent === "已手动完成 (1)");
  assert.equal(await read("#manual-completed-list [data-detail] span:first-child"), "manually-finished");
  assert.equal(await read(row("submitted-classroom")), undefined);
});

test("search, course, metrics and multi-sort survive sliding panels and keyboard navigation", { skip, timeout: 15000 }, async t => {
  const { page, evaluate, waitFor, click, press, resize, navigate } = await openDashboard(t);
  await resize(1440, 900);
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await navigate();
  await waitFor(() => document.querySelector("#cards article"));
  await evaluate(async () => {
    const tasks = ["needs_action", "unknown", "needs_action", "submitted"].map((status, i) => ({
      id: "item-" + i, title: ["作业 3", "作业 2", "作业 1", "已交"][i], status,
      platform: "icourse163", course: i === 1 ? "英语" : "数学", kind: i ? "homework" : "peer_review",
      dueAt: Date.now() + (i + 1) * 3600000, url: "https://www.icourse163.org/"
    }));
    await chrome.storage.local.set({ "tasks:icourse163:www.icourse163.org": { status: "ok", tasks } });
  });
  await page("Page.reload");
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 3);
  const titles = () => evaluate(() => [...document.querySelectorAll("#task-list .name")].map(node => node.textContent));
  const search = text => evaluate(text => {
    const input = document.querySelector("#search");
    input.value = text;
    input.dispatchEvent(new Event("input"));
  }, text);
  await press("/", 191);
  assert.equal(await evaluate(() => document.activeElement.id), "search");
  await search("互评");
  assert.deepEqual(await titles(), ["作业 3"]);
  await click("#task-list .status");
  assert.equal(await evaluate(() => document.querySelector("#dialog [data-mark]")), null);
  await press("Escape", 27);
  await search("mooc");
  await click("#course");
  await click('[data-course="数学"]');
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".tab span")].map(s => s.textContent)), ["2", "2", "0", "0"]);
  await click("[data-filter=todo]");
  await click("[data-sort=source]");
  await click("[data-sort=title]");
  assert.deepEqual(await titles(), ["作业 1", "作业 3"]);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll("#task-list .status")].map(n => n.textContent)), ["待处理", "待互评"]);
  assert.ok(await evaluate(() => document.querySelector("#task-list tr").getAnimations().some(a => a.effect.getTiming().duration === 230)));
  await click("#manage");
  assert.ok(await evaluate(() => {
    const manager = document.getElementById("manager");
    document.getElementById("search").focus();
    return document.activeElement.id === "backToTasks" && document.getElementById("board").inert &&
      !manager.inert && manager.getAnimations().some(a => a.effect.getTiming().duration === 380);
  }));
  await click("#backToTasks");
  await click("#manage");
  await press("Escape", 27);
  await waitFor(() => getComputedStyle(document.querySelector("#manager")).visibility === "hidden");
  assert.deepEqual(await evaluate(() => [
    document.querySelector("#search").value, document.querySelector("#courseText").textContent,
    document.querySelector(".tab[aria-pressed=true]").dataset.filter,
    ...[...document.querySelectorAll("#columns small")].map(n => n.textContent)
  ]), ["mooc", "数学", "todo", "2", "1"]);
  await click("[data-sort=title]");
  assert.deepEqual(await titles(), ["作业 3", "作业 1"]);
  await click("[data-sort=title]");
  assert.equal(await evaluate(() => document.querySelectorAll("#columns small").length), 0);
  await resize(390);
  await click("#menu");
  assert.equal(await evaluate(() => document.getElementById("main").inert), true);
  await press("Escape", 27);
  assert.equal(await evaluate(() => document.activeElement.id), "menu");
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await click("#mobileManage");
  await click('#compactNav [data-section="cards"]');
  assert.equal(await evaluate(() => document.querySelector("#manager").getAnimations().length), 0);
  await click('#cards [data-platform="pta"] .identity');
  await waitFor(() => document.querySelector("#dialog").open);
  await click("#cancel");
  assert.ok(await evaluate(() => document.querySelector("#board").inert && !document.querySelector("#dialog").open));
});

test("sidebar refresh is independent of filtering and only confirms a complete sync", { skip, timeout: 15000 }, async t => {
  const { page, evaluate, waitFor, click, press, resize, navigate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    chrome.permissions.contains = async ({ origins }) => origins[0].includes("icourse163");
    chrome.tabs.create = async () => ({ id: 1 });
    chrome.tabs.get = async () => ({ status: "complete", url: "https://www.icourse163.org/" });
    chrome.tabs.remove = async () => {};
    chrome.scripting.executeScript = async () => [{ result: await new Promise(resolve => window.finish = resolve) }];
  ` });
  await resize(1440, 900);
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await navigate();
  const nav = '#platforms [data-platform="icourse163"]';
  const refresh = nav + " + .nav-refresh";
  await waitFor(selector => document.querySelector(selector), nav);
  const opacity = selector => evaluate(selector => getComputedStyle(document.querySelector(selector)).opacity, selector);
  const waitOpacity = (selector, value) => waitFor((selector, value) =>
    getComputedStyle(document.querySelector(selector)).opacity === value, selector, value);
  assert.equal(await opacity(nav + " .n"), "1");
  const move = async selector => {
    const point = await evaluate(selector => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, selector);
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    return point;
  };
  await move(nav);
  await waitOpacity(nav + " .n", "0");
  await waitOpacity(refresh + " svg:first-child", "1");
  const point = await move(refresh);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await page("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  }
  await waitFor(() => window.finish && document.querySelector("#refresh").disabled);
  assert.ok(await evaluate(() => document.querySelector("#mode").disabled));
  assert.equal(await evaluate(() => document.querySelector("#title").textContent), "我的待办");
  assert.ok(await evaluate(selector => {
    const row = document.querySelector(selector).parentElement;
    return row.getAttribute("aria-busy") === "true" &&
      row.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === Infinity).length >= 2;
  }, nav));
  const frames = await evaluate(selector => {
    const bar = document.querySelector(selector).parentElement.querySelector(".nav-progress");
    const fill = bar.getAnimations({ subtree: true }).find(a => a.transitionProperty === "width");
    fill.pause();
    return [0.02, 0.25, 0.95].map(fraction => {
      fill.currentTime = fill.effect.getTiming().duration * fraction;
      const style = getComputedStyle(bar, "::before");
      return { width: parseFloat(style.width), radius: style.borderTopRightRadius, edge: style.borderRightWidth };
    });
  }, nav);
  assert.ok(frames[0].width < frames[1].width && frames[1].width < frames[2].width);
  for (const frame of frames) {
    assert.equal(frame.radius, "0px");
    assert.equal(frame.edge, "1px");
  }
  // Freeze the fill and compare the rendered row on both sides of the loop.
  await waitFor(selector => document.querySelector(selector).parentElement.getAnimations({ subtree: true })
    .every(animation => animation.playState === "paused" || animation.effect.getTiming().iterations === Infinity), nav);
  const loopFrame = async offset => {
    const clip = await evaluate(async ([selector, offset]) => {
      const row = document.querySelector(selector).parentElement;
      for (const animation of row.getAnimations({ subtree: true })) {
        if (animation.effect.getTiming().iterations !== Infinity) continue;
        animation.pause();
        animation.currentTime = animation.effect.getTiming().duration + offset;
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { x, y, width, height } = row.getBoundingClientRect();
      return { x, y, width, height, scale: 1 };
    }, [nav, offset]);
    return (await page("Page.captureScreenshot", { clip })).data;
  };
  assert.ok(await loopFrame(-1) === await loopFrame(1), "refresh loop jumps at the boundary");
  await evaluate(() => window.finish({ status: "ok", courses: [{
    course: { name: "数学", termId: 22, courseId: 4 }, term: { exams: [{ id: 12, name: "测验", usedTryCount: 0 }] }
  }] }));
  await waitOpacity(refresh + " svg:last-child", "1");
  await waitOpacity(nav + " .n", "1");
  assert.equal(await evaluate(selector => document.querySelector(selector + " .n").textContent, nav), "1");
  await move("#title");
  await click(nav);
  await evaluate(() => { delete window.finish; });
  await click("#refresh");
  await waitFor(() => window.finish);
  await evaluate(() => window.finish({ status: "partial", message: "不完整" }));
  await waitFor(() => !document.getElementById("refresh").disabled);
  assert.equal(await opacity(refresh + " svg:last-child"), "0");
  assert.equal(await evaluate(selector => document.querySelector(selector).ariaPressed, nav), "true");
  assert.ok(await evaluate(() => document.querySelector("#platforms [data-platform=chaoxing] + .nav-refresh").hidden));
  await click(refresh);
  assert.equal(await evaluate(() => document.querySelector("#dialog[open] #dialogTitle")?.textContent), "中国大学 MOOC · 数据不完整");
  assert.match(await evaluate(() => document.querySelector("#content").textContent), /不完整/);
  await evaluate(() => { delete window.finish; });
  await click("#retry-sync");
  await waitFor(() => window.finish);
  await evaluate(() => window.finish({ status: "error", message: "同步超时 <b>请稍后重试</b>" }));
  await waitFor(() => !document.getElementById("refresh").disabled);
  await waitOpacity(refresh + " .refresh-error", "1");
  await move(refresh);
  await waitFor(selector => document.querySelector(selector).parentElement.getAnimations().length === 0, nav);
  assert.ok(await evaluate(selector => {
    const row = document.querySelector(selector).parentElement;
    return getComputedStyle(row).backgroundColor === "rgb(255, 244, 207)" &&
      getComputedStyle(row.querySelector(".nav-name")).color === getComputedStyle(row.querySelector(".refresh-error")).color &&
      getComputedStyle(row.querySelector(".n")).opacity === "0" && document.querySelector("#task-list .name").textContent === "测验";
  }, nav));
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await click("#manage");
  assert.equal(await evaluate(() => document.querySelector("#managerTitle").textContent), "平台管理");
  await click("#backToTasks");
  await evaluate(selector => { delete window.finish; document.querySelector(selector).focus(); }, refresh);
  await press("Enter", 13);
  assert.equal(await evaluate(() => document.querySelector("#dialogTitle").textContent), "中国大学 MOOC · 同步失败");
  assert.match(await evaluate(() => document.querySelector("#content").textContent), /同步超时 <b>请稍后重试<\/b>/);
  assert.equal(await evaluate(() => document.querySelector("#content b")), null);
  await click("#retry-sync");
  await waitFor(() => window.finish);
  assert.equal(await opacity(refresh + " .refresh-error"), "0");
  assert.equal(await evaluate(selector => document.querySelector(selector).parentElement.getAnimations({ subtree: true }).length, nav), 0);
  await evaluate(() => window.finish({ status: "ok", courses: [] }));
  await waitOpacity(refresh + " svg:last-child", "1");
  assert.equal(await evaluate(selector => getComputedStyle(document.querySelector(selector + " .nav-name")).color, nav), "rgb(16, 75, 210)");
  assert.equal(await evaluate(selector => document.querySelector(selector).getAttribute("aria-haspopup"), refresh), "false");
  await click("#manage");
  assert.equal(await evaluate(() => document.querySelector("#managerTitle").textContent), "设置");
  await click("#backToTasks");
  await evaluate(() => { chrome.permissions.contains = async () => false; });
  await click("#refresh");
  await waitFor(() => document.querySelector('#cards [data-platform="icourse163"] .not_connected'));
  await click(refresh);
  assert.match(await evaluate(() => document.querySelector("#dialog[open] #content")?.textContent || ""), /站点权限/);
});

test("refresh updates the existing row and keeps focus, partial reads preserve it", { skip, timeout: 15000 }, async t => {
  const { page, evaluate, waitFor, click, navigate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (chrome.permissions) {
      chrome.permissions.contains = async ({ origins }) => origins[0].includes("icourse163");
      chrome.tabs.create = async () => ({ id: 1 });
      chrome.tabs.get = async () => ({ status: "complete", url: "https://www.icourse163.org/" });
      chrome.tabs.remove = async () => {};
      chrome.scripting.executeScript = async () => [{ result: await new Promise(resolve => window.finish = resolve) }];
    }` });
  await navigate();
  await waitFor(() => document.querySelector("#cards article"));
  const result = (title, courseId, attempts) => ({ status: "ok", courses: [{
    course: { name: "课程", termId: 22, courseId }, term: { exams: [{ id: 123, name: title, usedTryCount: attempts }] }
  }] });
  const refresh = async data => {
    await click("#refresh");
    await waitFor(() => window.finish && document.querySelector("#syncAll").disabled);
    await evaluate(data => { window.finish(data); delete window.finish; }, data);
    await waitFor(() => !document.querySelector("#refresh").disabled);
  };
  await refresh(result("原任务", 1));
  await evaluate(() => {
    window.original = document.querySelector("#task-list tr");
    document.querySelector("#refresh").click();
    window.original.querySelector(".name").focus();
  });
  await waitFor(() => window.finish);
  await evaluate(data => { window.finish(data); delete window.finish; }, result("<b>更新</b>", 2, 0));
  await waitFor(() => document.querySelector("#task-list .status")?.textContent === "待完成");
  assert.ok(await evaluate(() => {
    const name = document.querySelector("#task-list .name");
    return document.activeElement === name && window.original === name.closest("tr") &&
      name.textContent === "<b>更新</b>" && !name.querySelector("b") && name.href.includes("-2?tid=22");
  }));
  await refresh({ status: "partial", message: "不完整" });
  assert.ok(await evaluate(() => document.querySelector("#task-list tr") === window.original &&
    document.querySelector('#cards [data-platform="icourse163"] .note').textContent.includes("显示旧数据")));
});

test("native side panel transfers the view both ways and preserves the last browser window", { skip, timeout: 20000 }, async t => {
  const { send, navigate, evaluate, click, pointerClick, waitFor, resize } = await openDashboard(t);
  await resize(1440, 900);
  await navigate();
  if (!await evaluate(() => Boolean(chrome.sidePanel?.close))) return t.skip("Requires sidePanel.close");
  await waitFor(() => document.querySelector("#mode")?.ariaLabel === "切换到侧栏");
  const url = await evaluate(() => location.href);
  await click("#manage");
  await click("#showSync");
  await evaluate(() => {
    const select = document.querySelector("#launchMode");
    select.value = "panel";
    select.dispatchEvent(new Event("change"));
  });
  await waitFor(async () => (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick);
  await click("#backToTasks");
  await click('[data-view="today"]');
  await evaluate(() => {
    document.querySelector("#search").value = "数学";
    document.querySelector("#search").dispatchEvent(new Event("input"));
  });

  // Switching destroys the previous target, so attach to the replacement.
  async function replacement(previous, allowOverlap = false) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { targetInfos } = await send("Target.getTargets");
      const dashboards = targetInfos.filter(item => item.type === "page" && item.url === url &&
        (!allowOverlap || item.targetId !== previous));
      if (dashboards.length === 1 && dashboards[0].targetId !== previous) {
        const { targetId } = dashboards[0];
        const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
        const run = async fn => {
          const { result, exceptionDetails } = await send("Runtime.evaluate", {
            expression: `(${fn})()`, returnByValue: true, awaitPromise: true, userGesture: true
          }, sessionId);
          assert.ok(!exceptionDetails, exceptionDetails?.text);
          return result.value;
        };
        return { targetId, run };
      }
      await delay(80);
    }
    assert.fail("The previous dashboard did not close after the transfer");
  }
  const entering = () => document.querySelector("#board").getAnimations().some(animation =>
    animation.effect.getTiming().duration === 600 && animation.effect.getKeyframes()[0].translate === "32px");
  assert.equal(await evaluate(entering), false);
  for (const width of [1010, 390, 320, 1011, 1440]) {
    await resize(width, 900);
    await waitFor(id => document.querySelector("#mode").nextElementSibling.id === id,
      width <= 1010 ? "mobileManage" : "refresh");
    assert.equal(await evaluate(() => document.querySelector("#mode").ariaLabel), "切换到侧栏");
    assert.equal(await evaluate(() => document.querySelector("#search").value), "数学");
  }
  const original = (await send("Target.getTargets")).targetInfos.find(item => item.url === url);
  await pointerClick("#mode");
  const panel = await replacement(original.targetId);
  const read = () => [
    document.querySelector("#mode").ariaLabel, document.querySelector("#search").value,
    document.querySelector("#title").textContent, document.querySelector("#launchMode").value,
    document.querySelector("#syncInfo").hidden
  ];
  assert.deepEqual(await panel.run(read), ["切换到完整看板", "数学", "今日截止", "panel", true]);
  assert.equal(await panel.run(entering), false);
  assert.ok(await panel.run(() => {
    const button = document.querySelector("#mode");
    const brand = document.querySelector("#mobile .brand").getBoundingClientRect();
    const icon = getComputedStyle(button.querySelector("svg"));
    return button.nextElementSibling.id === "mobileManage" && getComputedStyle(button).borderWidth === "0px" &&
      icon.width === "21px" && parseFloat(icon.strokeWidth) > 2 &&
      brand.right < button.getBoundingClientRect().left && Math.abs(brand.x + brand.width / 2 - innerWidth / 2) < 1;
  }));
  const existing = await panel.run(async () => {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    if (!tabs.length) throw new Error("Missing replacement tab");
    const tab = await chrome.tabs.create({ url: location.href, active: false });
    while ((await chrome.tabs.get(tab.id)).status !== "complete") await new Promise(resolve => setTimeout(resolve, 25));
    return tab.id;
  });
  // The return animation starts before the browser finishes closing its sidebar.
  const destination = await replacement(panel.targetId, true);
  await destination.run(() => {
    document.addEventListener("visibilitychange", () => requestAnimationFrame(() => {
      const slide = document.querySelector("#board").getAnimations().find(a => a.effect.getKeyframes()[0].translate);
      window.firstFrame = [
        slide?.playState, slide?.effect.getTiming().duration,
        document.documentElement.getAnimations()[0]?.effect.getKeyframes().map(frame => frame.filter)
      ];
    }), { once: true });
  });
  const departure = await panel.run(() => {
    document.querySelector("#mode").click();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
    return new Promise(resolve => {
      function sample() {
        const animation = document.documentElement.getAnimations()[0];
        if (animation) resolve(animation.effect.getKeyframes().map(frame => frame.filter));
        else requestAnimationFrame(sample);
      }
      sample();
    });
  });
  if (departure) assert.deepEqual(departure, ["blur(0px)", "blur(8px)"]);
  const full = await replacement(panel.targetId);
  if (departure) {
    assert.deepEqual(await full.run(() => window.firstFrame), ["running", 600, ["blur(8px)", "blur(0px)"]]);
    await full.run(() => Promise.all(document.querySelector("#board").getAnimations().map(a => a.finished)).then(() => true));
    assert.equal(await full.run(entering), false);
  }
  assert.deepEqual(await full.run(read), ["切换到侧栏", "数学", "今日截止", "panel", true]);
  assert.equal(await full.run(async () => (await chrome.tabs.getCurrent()).id), existing);
  assert.equal(await full.run(() => scrollY), 0);
});

test("toolbar refresh targets connected platforms, skips busy reads and remembers opt-out", { skip, timeout: 15000 }, async t => {
  const { page, send, waitFor, evaluate, navigate, click } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.reads = [];
    Date.now = () => 1800000000000;
    chrome.permissions.contains = async ({ origins }) => origins.some(origin =>
      origin.includes("icourse163") || origin.includes("educoder"));
    chrome.tabs.create = async ({ url }) => {
      window.reads.push(url);
      return new Promise(() => {});
    };
  ` });
  await navigate();
  await waitFor(() => document.querySelector("#mode")?.ariaLabel);
  assert.equal(await evaluate(() => document.querySelector("#refreshMinutes").value), "5");
  await click("#manage");
  await evaluate(async () => {
    const input = document.querySelector("#refreshMinutes");
    input.value = "10";
    input.dispatchEvent(new Event("change"));
    await chrome.storage.local.set({
      "tasks:icourse163:www.icourse163.org": { tasks: [], status: "ok", lastSuccessAt: Date.now() - 600000 + 1 }
    });
  });
  await waitFor(async () => (await chrome.storage.local.get("refreshMinutes")).refreshMinutes === 10);
  await page("Page.reload");
  await waitFor(() => document.querySelector("#mode")?.ariaLabel);
  assert.equal(await evaluate(() => document.querySelector("#refreshMinutes").value), "10");
  const url = await evaluate(() => chrome.runtime.getURL("backend/background.js"));
  const worker = (await send("Target.getTargets")).targetInfos.find(item => item.url === url);
  const { sessionId } = await send("Target.attachToTarget", { targetId: worker.targetId, flatten: true });
  const script = await readFile(new URL("../extension/backend/background.js", import.meta.url), "utf8");
  // Invoke the toolbar listener with the worker's real tab, storage and messaging APIs.
  const launch = async () => {
    const { exceptionDetails } = await send("Runtime.evaluate", {
      expression: `(async () => {
        let launch;
        (chrome => { ${script} })({
          tabs: chrome.tabs, windows: chrome.windows, storage: chrome.storage,
          runtime: chrome.runtime, sidePanel: chrome.sidePanel,
          action: { onClicked: { addListener(fn) { launch = fn; } } }
        });
        await launch();
      })()`,
      awaitPromise: true
    }, sessionId);
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
  };
  assert.deepEqual(await evaluate(() => window.reads), []);
  await launch();
  await waitFor(() => window.reads.length === 1);
  assert.match(await evaluate(() => window.reads[0]), /educoder/);
  await evaluate(() => { Date.now = () => 1800000000001; });
  await launch();
  await waitFor(() => window.reads.length === 2);
  await launch();
  assert.equal(await evaluate(() => window.reads.length), 2);
  await click("#manage");
  await click("#refreshOnOpen");
  await waitFor(async () => (await chrome.storage.local.get("refreshOnOpen")).refreshOnOpen === false);
  await page("Page.reload");
  await waitFor(() => document.querySelector("#mode")?.ariaLabel && !document.querySelector("#refreshOnOpen").checked);
  assert.ok(await evaluate(() => document.querySelector("#refreshMinutes").disabled));
  await launch();
  assert.deepEqual(await evaluate(() => window.reads), []);
});

test("a toolbar side panel refreshes on open but not during a view transfer", { skip, timeout: 15000 }, async t => {
  const { page, navigate, waitFor, evaluate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.reads = 0;
    chrome.tabs.getCurrent = async () => undefined;
    chrome.sidePanel.getPanelBehavior = async () => ({ openPanelOnActionClick: true });
    chrome.runtime.sendMessage = async message =>
      message.type === "panel-opening" && sessionStorage.transfer === "true";
    chrome.permissions.contains = async ({ origins }) => origins[0].includes("icourse163");
    chrome.tabs.create = async () => {
      window.reads++;
      return new Promise(() => {});
    };
  ` });
  await navigate();
  await waitFor(() => window.reads === 1);
  await evaluate(() => { sessionStorage.transfer = "true"; });
  await navigate();
  await waitFor(() => document.querySelector("#mode")?.ariaLabel);
  assert.equal(await evaluate(() => document.querySelector("#mode").disabled), false);
  assert.equal(await evaluate(() => window.reads), 0);
});

test("refresh interval preserves custom minutes and aligns both settings dropdowns", { skip, timeout: 15000 }, async t => {
  const { page, navigate, waitFor, evaluate, resize, click, press } = await openDashboard(t);
  await navigate();
  await waitFor(() => document.querySelector("#mode")?.ariaLabel);
  await evaluate(() => chrome.storage.local.set({ refreshMinutes: 17 }));
  await page("Page.reload");
  await waitFor(() => document.querySelector("#refreshMinutes")?.value === "17");
  await click("#manage");
  await waitFor(() => !document.querySelector("#manager").getAnimations().length);
  for (const width of [1440, 390, 320]) {
    await resize(width, 780);
    assert.ok(await evaluate(() => {
      const [a, b] = [...document.querySelectorAll("#preferences select")].map(el => el.getBoundingClientRect());
      return a.width === 112 && a.x === b.x && a.width === b.width && a.height === b.height &&
        document.documentElement.scrollWidth <= innerWidth;
    }));
  }
  const custom = () => evaluate(() => {
    const select = document.querySelector("#refreshMinutes");
    select.value = "custom";
    select.dispatchEvent(new Event("change"));
  });
  await custom();
  assert.equal(await evaluate(() => document.activeElement.value), "17");
  await click("#cancelInterval");
  assert.equal(await evaluate(() => document.querySelector("#refreshMinutes").value), "17");
  await custom();
  for (const value of ["-1", "1.5", ""]) {
    await evaluate(value => { document.querySelector("#customMinutes").value = value; }, value);
    await click("#dialog button[type=submit]");
    assert.ok(await evaluate(() => document.querySelector("#dialog").open));
  }
  await evaluate(() => { document.querySelector("#customMinutes").value = "23"; });
  await press("Enter", 13);
  await waitFor(() => document.querySelector("#refreshMinutes").value === "23");
  assert.equal(await evaluate(() => document.querySelectorAll("#refreshMinutes [data-custom]").length), 1);
  await custom();
  await evaluate(() => { document.querySelector("#customMinutes").value = "0"; });
  await click("#dialog button[type=submit]");
  await waitFor(() => document.querySelector("#refreshMinutes").value === "0");
  assert.equal(await evaluate(async () => (await chrome.storage.local.get("refreshMinutes")).refreshMinutes), 0);
});

test("Chaoxing requests both sites once and refreshes course tasks, homework and exams together", { skip, timeout: 15000 }, async t => {
  const { page, navigate, waitFor, click, evaluate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.requests = [];
    chrome.permissions.contains = async ({ origins }) => origins.every(origin => requests.flat().includes(origin));
    chrome.permissions.request = async ({ origins }) => { requests.push(origins); return true; };
    chrome.tabs.create = async () => ({ id: 1 });
    chrome.tabs.get = async () => ({ url: "https://mooc1-api.chaoxing.com/", status: "complete" });
    chrome.tabs.remove = async () => {};
    chrome.scripting.executeScript = async ({ func }) => [{ result: func.name === "readChaoxingClasses"
      ? { status: "ok", classes: [{ courseId: "1", classId: "2", fid: "3", name: "数据库" }] }
      : { status: "ok", workDetails: {},
          workHtml: '<ul class="nav"><li data="/work?workId=1"><div role="option"><p>报告</p><span>未交</span></div></li></ul>',
          examHtml: '<ul class="ks_list"><li data="/exam?examId=2"><dl><dt>考试</dt></dl><span class="ks_state">未考</span></li></ul>' }
    }];
    window.fetch = async () => ({ ok: true, json: async () => ({
      result: 1, data: { activeList: [{ id: 3, activeType: 35, status: 1, nameOne: "课程实践" }] }
    }) });
  ` });
  await navigate();
  const card = '#cards [data-platform="chaoxing"]';
  await waitFor(selector => !!document.querySelector(selector), card);
  await click("#manage");
  await click(card + ' [data-act="connect"]');
  await click("#confirm");
  await waitFor(selector => !document.querySelector(selector + ' [data-act="refresh"]').disabled, card);
  assert.deepEqual(await evaluate(() => window.requests), [["https://mooc1-api.chaoxing.com/*", "https://mobilelearn.chaoxing.com/*"]]);
  assert.equal(await evaluate(selector => !!document.querySelector(selector + ' [data-act="access"]'), card), false);
  await click(card + ' [data-act="refresh"]');
  await waitFor(selector => !!document.querySelector(selector + " .meta.ok"), card);
  assert.deepEqual(await evaluate(async () => {
    const { createPlatforms } = await import("./backend/platforms.js");
    const platform = (await createPlatforms()).find(p => p.id === "chaoxing");
    const state = await platform.loadState();
    window.fetch = async () => ({ ok: false });
    const retry = await platform.refresh();
    return [requests.length, state.snapshot.tasks.map(t => t.kind), retry.tasks.length, !!retry.courseTasksMessage];
  }), [1, ["homework", "exam", "course_task"], 3, true]);
});
