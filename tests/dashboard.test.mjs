import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const chromePath = process.env.CHROME_BIN || [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium"
].find(existsSync);

async function openDashboard(t) {
  const profile = await mkdtemp(join(tmpdir(), "homework-dashboard-"));
  const args = ["--headless", "--no-first-run", "--disable-background-networking",
    "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", `--user-data-dir=${profile}`];
  if (process.getuid?.() === 0) args.push("--no-sandbox");
  const browser = spawn(chromePath, [...args, "about:blank"], {
    stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"]
  });
  t.after(async () => {
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      const finished = once(browser, "exit");
      browser.kill();
      await finished;
    }
    await rm(profile, { recursive: true, force: true });
  });

  const pending = new Map();
  const fail = error => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  browser.on("error", fail);
  browser.on("exit", code => fail(new Error(`Chrome exited (${code})`)));
  let buffer = "";
  browser.stdio[4].setEncoding("utf8").on("data", chunk => {
    buffer += chunk;
    const messages = buffer.split("\0");
    buffer = messages.pop();
    for (const message of messages) {
      const { id, result, error } = JSON.parse(message);
      const request = pending.get(id);
      if (!request) continue;
      pending.delete(id);
      if (error) request.reject(new Error(error.message));
      else request.resolve(result);
    }
  });
  let nextId = 0;
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0", error => {
      if (error && pending.delete(id)) reject(error);
    });
  });
  browser.stdio[3].on("error", fail);

  const { id } = await send("Extensions.loadUnpacked", {
    path: fileURLToPath(new URL("../extension", import.meta.url))
  });
  const { targetInfos } = await send("Target.getTargets");
  const target = targetInfos.find(item => item.type === "page");
  const { sessionId } = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page("Page.enable");
  const evaluate = async (fn, ...args) => {
    const expression = `(${fn})(${args.map(arg => JSON.stringify(arg)).join(",")})`;
    const { result, exceptionDetails } = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description || exceptionDetails?.text);
    return result.value;
  };
  const waitFor = async (fn, ...args) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await evaluate(fn, ...args)) return;
      await delay(50);
    }
    assert.fail(`Condition did not become true: ${fn}`);
  };
  const click = selector => evaluate(selector => {
    const button = document.querySelector(selector);
    button.focus();
    button.click();
  }, selector);
  const pointerClick = async selector => {
    const { x, y } = await evaluate(selector => {
      const target = document.querySelector(selector);
      target.scrollIntoView({ block: "center" });
      const box = target.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, selector);
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await page("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await page("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  };
  const press = async (key, windowsVirtualKeyCode) => {
    const event = { key, code: key, windowsVirtualKeyCode };
    await page("Input.dispatchKeyEvent", { ...event, type: "keyDown", text: key === "Enter" ? "\r" : undefined });
    await page("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  };
  const resize = (width, height = 1000) => page("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 1, mobile: false
  });
  const navigate = () => page("Page.navigate", { url: `chrome-extension://${id}/dashboard.html` });
  return { send, page, evaluate, waitFor, click, pointerClick, press, resize, navigate };
}

const skip = chromePath ? false : "Chrome unavailable. Set CHROME_BIN to run the browser regression.";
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
        !["https://www.educoder.net/*", "https://onlineweb.zhihuishu.com/*"].includes(origins[0]);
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
  const ready = () => document.querySelectorAll(".source").length === 6;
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
  const badge = id => read(`${taskRow(id)} .badge`);
  const relative = id => read(`${taskRow(id)} .deadline-relative`);
  const stored = id => evaluate(async id => (await chrome.storage.local.get(`task-status:${id}`))[`task-status:${id}`], id);
  const metric = status => `.metric[data-metric="${status}"]`;

  assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".metric-label")].map(label => label.textContent)),
    ["待办", "待完成", "已逾期", "待确认"]);
  assert.equal(await read("#pending-count"), "07");
  assert.equal(await read("#todo-count"), "05");
  assert.equal(await read("#overdue-count"), "02");
  assert.equal(await read("#unknown-count"), "02");
  await click(metric("todo"));
  assert.deepEqual(await visibleTasks(), ["estimate-past", "urgent", "estimated", "later", "no-date"]);
  assert.equal(await hidden("#filter-banner"), false);
  assert.equal(await read("#filter-label"), "仅显示待完成任务");
  assert.equal(await evaluate(selector => document.querySelector(selector).ariaPressed, metric("todo")), "true");
  await click(metric("todo"));
  assert.equal((await visibleTasks()).length, 9);
  await click(metric("overdue"));
  assert.deepEqual(await visibleTasks(), ["late-days", "late-hours"]);
  assert.equal(await hidden("#filter-banner"), false);
  assert.equal(await read("#filter-label"), "仅显示已逾期任务");
  assert.equal(await evaluate(selector => document.querySelector(selector).ariaPressed, metric("overdue")), "true");
  await click(metric("overdue"));
  assert.equal((await visibleTasks()).length, 9);
  await click(metric("unknown"));
  assert.deepEqual(await visibleTasks(), ["unknown", "mobile-unknown"]);
  await click(metric("all"));
  assert.equal(await hidden("#filter-banner"), true);
  await click(metric("unknown"));
  await click("#clear-metric-filter");
  assert.equal((await visibleTasks()).length, 9);
  assert.equal(await hidden("#filter-banner"), true);

  assert.equal(await relative("late-hours"), "已逾期 5 小时");
  assert.equal(await relative("late-days"), "已逾期 2 天");
  assert.equal(await relative("urgent"), "今天 · 剩 18 小时");
  assert.equal(await relative("unknown"), "明天截止");
  assert.equal(await relative("mobile-unknown"), "2 天后");
  assert.equal(await relative("later"), "4 天后");
  assert.equal(await relative("estimate-past"), undefined);
  assert.equal(await relative("no-date"), undefined);
  assert.match(await read(`${taskRow("estimated")} .deadline-date`), /^约 /);
  assert.equal(await evaluate(() => document.querySelector('[data-task-id="estimated"] td[title]').title), "剩余2天");
  assert.equal(await evaluate(() => document.querySelector('[data-task-id="urgent"] .task-title').href), "https://example.com/tasks/urgent");
  assert.equal(
    await evaluate(() => document.querySelector('[data-task-id="unknown"] .task-title').href),
    "https://mooc1.chaoxing.com/exam-ans/exam/test/examcode/examnotes?courseId=11&classId=22&examId=33"
  );

  const thumbAligned = () => {
    const thumb = document.getElementById("platform-thumb").getBoundingClientRect();
    const selected = document.querySelector("#platform-options input:checked").closest("label").getBoundingClientRect();
    return Math.abs(thumb.left - selected.left) < 1 && Math.abs(thumb.width - selected.width) < 1;
  };
  await waitFor(thumbAligned);
  const width = await evaluate(() => [...document.querySelectorAll(".platform-option")].map(option => option.offsetWidth));
  assert.ok(width[2] > width[0]);
  await evaluate(() => document.querySelector("#platform-options input:checked").focus());
  await press("ArrowRight", 39);
  assert.equal(await evaluate(() => document.querySelector("#platform-options input:checked").value), cx);
  await waitFor(thumbAligned);
  await click(metric("todo"));
  assert.deepEqual(await visibleTasks(), ["estimate-past", "estimated", "no-date"]);
  await click(metric("unknown"));
  assert.deepEqual(await visibleTasks(), ["unknown"]);
  await click("#clear-metric-filter");
  assert.equal((await visibleTasks()).length, 6);
  await click('#platform-options label:has(input[value=""])');

  await click("#course-trigger");
  assert.equal(await hidden("#course-menu"), false);
  assert.deepEqual(await evaluate(name => {
    const option = [...document.querySelectorAll(".course-option")].find(el => el.dataset.course === name);
    return [option.querySelector(".course-option-name").textContent, option.querySelector(".course-count").textContent,
      [...option.querySelectorAll(".course-dot")].map(dot => getComputedStyle(dot).backgroundColor)];
  }, course), [course, "4", ["rgb(117, 71, 214)", "rgb(57, 128, 72)"]]);
  await press("Escape", 27);
  assert.equal(await hidden("#course-menu"), true);
  assert.equal(await evaluate(() => document.activeElement.id), "course-trigger");
  await press("ArrowDown", 40);
  await press("ArrowDown", 40);
  const chosen = await evaluate(() => document.activeElement.dataset.course);
  assert.ok(chosen);
  await press("Enter", 13);
  assert.equal(await read("#course-label"), chosen);
  assert.equal(await hidden("#course-clear"), false);
  await click("#course-trigger");
  assert.equal(await evaluate(() => document.querySelector('#course-menu [aria-selected="true"]').dataset.course), chosen);
  await click("#list-title");
  assert.equal(await hidden("#course-menu"), true);
  await click("#course-clear");
  assert.equal(await read("#course-label"), "全部课程");

  const selectPlatform = id => click(`#platform-options label:has(input[value="${id}"])`);
  const completedTitles = () => evaluate(() =>
    [...document.querySelectorAll("#manual-completed-list .task-title")].map(link => link.textContent));

  await click(`${taskRow("mobile-unknown")} .action-done`);
  await waitFor(() => document.querySelectorAll("#manual-completed-list li").length === 2);
  assert.equal(await read("#manual-completed-label"), "已手动完成 (2)");
  await click("#manual-completed-label");
  assert.deepEqual(await completedTitles(), ["任务 drawn", "任务 mobile-unknown"]);

  await selectPlatform(rain);
  assert.equal(await hidden("#manual-completed"), true);
  assert.deepEqual(await completedTitles(), []);
  assert.equal(await stored("drawn"), "done");
  assert.equal(await stored("mobile-unknown"), "done");

  await selectPlatform(cx);
  assert.equal(await hidden("#manual-completed"), false);
  assert.equal(await read("#manual-completed-label"), "已手动完成 (1)");
  assert.deepEqual(await completedTitles(), ["任务 drawn"]);

  await selectPlatform(mooc);
  assert.equal(await hidden("#manual-completed"), false);
  assert.equal(await read("#manual-completed-label"), "已手动完成 (1)");
  assert.deepEqual(await completedTitles(), ["任务 mobile-unknown"]);
  await click("#manual-completed-label");
  await click("#manual-completed-list .restore-task");
  await waitFor(() => document.getElementById("manual-completed").hidden);
  assert.equal(await badge("mobile-unknown"), "待确认");

  await selectPlatform("");
  assert.equal(await read("#manual-completed-label"), "已手动完成 (1)");
  await click("#manual-completed-label");
  assert.equal(await read("#manual-completed-list .task-title"), "任务 drawn");
  await click("#manual-completed-list .restore-task");
  await waitFor(() => document.getElementById("manual-completed").hidden);
  assert.equal(await stored("drawn"), undefined);
  assert.equal(await badge("drawn"), "待确认");

  await evaluate(() => document.querySelector('[data-task-id="unknown"] .action-done').focus());
  await press("Enter", 13);
  await waitFor(() => !document.getElementById("undo-toast").hidden);
  assert.equal(await read("#toast-text"), "已将「任务 unknown」设为完成");
  assert.equal(await evaluate(() => document.activeElement.id), "toast-undo");
  assert.equal(await stored("unknown"), "done");
  assert.equal((await visibleTasks()).includes("unknown"), false);
  await press("Enter", 13);
  await waitFor(() => document.getElementById("undo-toast").hidden);
  assert.equal(await stored("unknown"), undefined);
  assert.equal(await badge("unknown"), "待确认");

  await pointerClick(`${taskRow("unknown")} .action-todo`);
  await waitFor(() => document.querySelector('[data-task-id="unknown"] .manual-todo'));
  assert.equal(await stored("unknown"), "todo");
  assert.equal(await badge("unknown"), "待完成 · 手动");
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('[data-task-id="unknown"] .task-status-actions')).opacity), "0");
  await pointerClick(`${taskRow("unknown")} .action-done`);
  await waitFor(() => !document.getElementById("undo-toast").hidden);
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('[data-task-id="mobile-unknown"] .task-status-actions')).opacity), "0");
  await waitFor(() => document.getElementById("undo-toast").hidden);
  assert.equal(await stored("unknown"), "done");
  await page("Page.reload");
  await waitFor(() => document.getElementById("manual-completed-label").textContent === "已手动完成 (1)");
  await click("#manual-completed-label");
  await click("#manual-completed-list .restore-task");
  await waitFor(() => document.getElementById("manual-completed").hidden);
  assert.equal(await stored("unknown"), undefined);
  assert.equal(await badge("unknown"), "待确认");

  const platformStyles = await evaluate(platformIds => platformIds.map(id => {
    const card = document.querySelector(`.source[data-platform="${id}"]`);
    const source = document.querySelector(`.task-source[data-platform="${id}"]`);
    return [getComputedStyle(card.querySelector(".source-mark")).color, getComputedStyle(source, "::before").backgroundColor,
      card.classList.contains("source-warning"), card.querySelector(".source-alert")?.textContent ?? null];
  }), [cx, mooc, rain]);
  assert.deepEqual(platformStyles, [
    ["rgb(117, 71, 214)", "rgb(117, 71, 214)", false, null],
    ["rgb(57, 128, 72)", "rgb(57, 128, 72)", true, "登录已失效，请重新登录。"],
    ["rgb(40, 112, 189)", "rgb(40, 112, 189)", true, "读取课程进度不完整。"]
  ]);
  assert.equal(await read(".source-placeholder h3"), "接入新平台");
  assert.equal(await read('.source[data-platform="educoder"] h3'), "头歌");
  assert.equal(await read('.source[data-platform="zhihuishu"] h3'), "智慧树");
  assert.equal(await evaluate(() => document.querySelectorAll(".platform-option").length), 6);
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('[data-task-id="urgent"] td')).boxShadow.includes("3px")), true);

  await resize(1020, 1500);
  assert.equal(await evaluate(() => {
    const rain = document.querySelector('.source[data-platform="yuketang"]').getBoundingClientRect();
    const educoder = document.querySelector('.source[data-platform="educoder"]').getBoundingClientRect();
    const placeholder = document.querySelector(".source-placeholder").getBoundingClientRect();
    return rain.right < educoder.left && rain.top === educoder.top &&
      rain.height === educoder.height && placeholder.top > educoder.top;
  }), true);
  for (const width of [640, 390, 320]) {
    await resize(width);
    await waitFor(thumbAligned);
    assert.equal(await evaluate(() => {
      const cards = [...document.querySelectorAll(".metric")].map(card => card.getBoundingClientRect());
      return cards.every(card => card.top === cards[0].top && card.left >= 0 && card.right <= innerWidth);
    }), true, `overview cards at ${width}px`);
    assert.equal(await evaluate(() => {
      const row = document.querySelector('[data-task-id="urgent"]');
      const title = row.querySelector(".course-name").getBoundingClientRect();
      const date = row.querySelector(".deadline-date").getBoundingClientRect();
      const relative = row.querySelector(".deadline-relative").getBoundingClientRect();
      const source = row.querySelector(".task-source").getBoundingClientRect();
      const status = row.querySelector(".badge").getBoundingClientRect();
      return title.bottom < date.top && date.right < relative.left && Math.abs(date.top - relative.top) <= 3 &&
        relative.bottom < source.top && source.right < status.left && source.top <= status.bottom &&
        relative.right < row.getBoundingClientRect().right && getComputedStyle(row).borderLeftWidth === "3px" &&
        getComputedStyle(row.firstElementChild).boxShadow === "none" &&
        document.querySelector(".source-placeholder").offsetTop > document.querySelector('.source[data-platform="yuketang"]').offsetTop &&
        document.documentElement.scrollWidth === innerWidth &&
        getComputedStyle(document.querySelector('[data-task-id="mobile-unknown"] .task-status-actions')).opacity === "1";
    }), true, `card layout at ${width}px`);
    await click("#course-trigger");
    assert.equal(await evaluate(() => {
      const menu = document.getElementById("course-menu").getBoundingClientRect();
      return menu.left >= 0 && menu.right <= innerWidth;
    }), true);
    await press("Escape", 27);
  }
  await click('.sort-button[data-sort="deadline"]');
  assert.equal((await visibleTasks())[0], "later");

  await click('.source[data-platform="chaoxing"] .source-task-access');
  assert.equal(await evaluate(() => window.requestedOrigin), "https://mobilelearn.chaoxing.com/*");
  await click('.source[data-platform="icourse163"] .source-controls button:last-child');
  await waitFor(() => document.querySelector('.source[data-platform="icourse163"] .source-state.ok'));
  assert.equal((await visibleTasks()).includes("urgent"), false);
  await evaluate(() => { window.refreshError = "模拟读取失败"; });
  await click('.source[data-platform="icourse163"] .source-controls button:last-child');
  await waitFor(() => document.querySelector('.source[data-platform="icourse163"].source-warning .source-state.error'));
  assert.equal(await read('.source[data-platform="icourse163"] .source-alert'), "模拟读取失败");
  await click(".school-settings summary");
  await evaluate(() => {
    const school = document.querySelector(".school-settings input");
    school.value = "42";
    school.dispatchEvent(new Event("change"));
  });
  await waitFor(async () => (await chrome.storage.local.get("rainSchoolIds")).rainSchoolIds?.changjiang === "42");
  await waitFor(() => !document.querySelector(".rain-settings select").disabled);
  await evaluate(() => {
    const region = document.querySelector(".rain-settings select");
    region.value = "standard";
    region.dispatchEvent(new Event("change"));
  });
  await waitFor(async () => (await chrome.storage.local.get("rainRegion")).rainRegion === "standard");
  await waitFor(() => !document.querySelector(".rain-settings select").disabled);
  assert.equal(await evaluate(() => document.querySelector(".school-settings input").value), "");
});

test("the connection form registers a platform and its page adapter supplies dashboard tasks", { skip, timeout: 25000 }, async t => {
  const { send, page, evaluate, waitFor, click, pointerClick, resize, navigate } = await openDashboard(t);
  const taskOrigin = "https://courses.fixture.test";
  const loginUrl = "https://accounts.fixture.test/sign-in";
  const card = '.source[data-platform="campus_lms"]';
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
      chrome.tabs.create = async ({ url }) => { window.openedSite = url; return { id: 1 }; };
      chrome.tabs.get = async () => ({ url: window.openedSite, status: "complete" });
      chrome.tabs.remove = async () => {};
      chrome.scripting.executeScript = ({ func, args }) => new Promise(resolve => {
        window.reader = { source: func.toString(), args };
        window.finishRead = result => resolve([{ result }]);
      });
    }` });
  await navigate();
  await waitFor(() => document.querySelector(".source-placeholder"));
  await pointerClick(".source-placeholder");
  await waitFor(() => document.getElementById("save-platform")?.disabled === false);
  assert.equal(await evaluate(() => location.pathname), "/connect.html");

  await resize(320);
  assert.equal(await evaluate(() => document.documentElement.scrollWidth === innerWidth), true);
  const templatePath = "/backend/adapters/adapter-template.js";
  const templateUrl = await evaluate(path => new URL(path, location.href).href, templatePath);
  await pointerClick(".template-preview");
  let templateTab;
  for (let attempt = 0; !templateTab && attempt < 120; attempt++) {
    const { targetInfos } = await send("Target.getTargets");
    templateTab = targetInfos.find(item => item.type === "page" && item.url === templateUrl);
    if (!templateTab) await delay(50);
  }
  assert.ok(templateTab, "Expected the template file to open in a new tab");
  const { sessionId } = await send("Target.attachToTarget", { targetId: templateTab.targetId, flatten: true });
  const { result } = await send("Runtime.evaluate", {
    expression: `new Promise(resolve => {
      const read = () => resolve(document.body?.textContent);
      if (document.readyState === "complete") read();
      else addEventListener("load", read, { once: true });
    })`,
    awaitPromise: true,
    returnByValue: true
  }, sessionId);
  const template = await readFile(new URL("../extension" + templatePath, import.meta.url));
  assert.equal(result.value, new TextDecoder().decode(template));
  await send("Target.closeTarget", { targetId: templateTab.targetId });
  assert.equal(await evaluate(() => location.pathname), "/connect.html");

  const fill = fields => evaluate(fields => {
    for (const [name, value] of Object.entries(fields)) {
      const input = document.getElementById("platform-form").elements[name];
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }, fields);
  await fill({
    id: "chaoxing", name: "测试课程平台", entryUrl: "https://*/*", loginUrl,
    rows: ".task", title: "[", link: "a[href]", course: ".course", status: ".status",
    deadline: "time", taskIdAttribute: "data-task-id"
  });
  await click("#save-platform");
  assert.equal(await evaluate(() => document.getElementById("site-permission").value), "");
  await fill({ entryUrl: taskOrigin + "/tasks" });
  await click("#save-platform");
  assert.ok(await evaluate(() => document.querySelector('[name="title"]').validity.customError));
  assert.equal(await evaluate(() => document.getElementById("site-permission").value), taskOrigin + "/*");
  await fill({ title: ".title" });
  await click("#save-platform");
  await waitFor(() => document.getElementById("connect-message")?.textContent.includes("内置平台"));

  await fill({ id: "campus_lms" });
  await click("#save-platform");
  await waitFor(selector => document.querySelector(selector), card);
  assert.equal(await evaluate(() => location.pathname), "/dashboard.html");
  assert.ok(await evaluate(() => document.querySelector('input[name="platform"][value="campus_lms"]')));
  assert.equal(await evaluate(() => document.documentElement.scrollWidth === innerWidth), true);
  assert.equal(await evaluate(selector => document.querySelector(selector + " .source-state").textContent, card), "未连接");

  const connect = card + " .source-controls button:first-child";
  const refresh = card + " .source-controls button:last-child";
  await click(connect);
  await waitFor(() => window.requestedOrigins);
  assert.deepEqual(await evaluate(() => window.requestedOrigins), [taskOrigin + "/*"]);
  assert.equal(await evaluate(() => window.openedSite), undefined);
  await evaluate(() => { window.acceptPermission = true; });
  await click(connect);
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
  await waitFor(() => document.querySelector("#task-list .task-title")?.textContent === "图的遍历");
  assert.equal(await evaluate(() => document.querySelector("#task-list .task-title").href), taskOrigin + "/tasks/42");
  const task = await evaluate(async () => {
    const key = "tasks:campus_lms:courses.fixture.test";
    return (await chrome.storage.local.get(key))[key].tasks[0];
  });
  assert.equal(task.status, "todo");
  assert.equal(task.course, "数据结构");
  assert.equal(task.dueAt, Date.parse("2099-12-31T22:00:00+08:00"));

  await click(card + " .source-config-link");
  await waitFor(() => document.getElementById("save-platform")?.textContent === "保存接入");
  assert.equal(await evaluate(() => document.querySelector('[name="id"]').readOnly), true);
  assert.equal(await evaluate(() => document.querySelector('[name="rows"]').value), ".task");
  await fill({ name: "已更新课程平台" });
  await click("#save-platform");
  await waitFor(selector => document.querySelector(selector + " h3")?.textContent === "已更新课程平台", card);
  assert.equal(await evaluate(() => document.querySelectorAll('.source[data-platform="campus_lms"]').length), 1);
  assert.equal(await evaluate(() => document.querySelector("#task-list .task-title")?.textContent), "图的遍历");
});

test("submitted Chaoxing course tasks are hidden and unresolved ones keep both manual choices", { skip, timeout: 20000 }, async t => {
  const { page, evaluate, waitFor, click, resize, navigate } = await openDashboard(t);
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (chrome.permissions) {
      chrome.permissions.contains = async ({ origins }) => origins[0].endsWith(".chaoxing.com/*");
    }` });
  await navigate();
  await waitFor(() => document.querySelector(".source"));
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
  assert.equal(await evaluate(() => document.getElementById("manual-completed").hidden), true);
  assert.equal(await read("#pending-count"), "00");
  assert.equal(await read("#overdue-count"), "00");
  assert.equal(await read("#unknown-count"), "02");

  await click('#platform-options label:has(input[value="chaoxing"])');
  assert.equal(await read(row("submitted-classroom")), undefined);
  await resize(320);
  assert.equal(await evaluate(selector => {
    const badge = document.querySelector(selector + " .badge");
    return getComputedStyle(badge).display !== "none" && getComputedStyle(badge).visibility === "visible";
  }, row("manually-pending")), true);
  assert.equal(await read(row("manually-pending") + " .badge"), "待确认");

  await click(row("manually-pending") + " .action-todo");
  await waitFor(selector => document.querySelector(selector + " .badge")?.textContent === "待完成 · 手动", row("manually-pending"));
  await click(row("manually-finished") + " .action-done");
  await waitFor(() => document.getElementById("manual-completed-label").textContent === "已手动完成 (1)");
  assert.equal(await read("#manual-completed-list .task-title"), "manually-finished");
  assert.equal(await read(row("submitted-classroom")), undefined);
});
