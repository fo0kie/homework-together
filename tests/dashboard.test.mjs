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
  const eventHandlers = new Map();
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
      const { id, result, error, method, params } = JSON.parse(message);
      if (method) eventHandlers.get(method)?.(params);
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
  const onEvent = (method, handler) => eventHandlers.set(method, handler);
  return { send, page, onEvent, evaluate, waitFor, click, pointerClick, press, resize, navigate };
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
  await click('#platform-options label:has(input[value="zhihuishu"])');
  assert.equal(await read("#empty"), "未连接，可在右侧进行连接");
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
        document.documentElement.scrollWidth === document.documentElement.clientWidth &&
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
  await click('.source[data-platform="icourse163"] .source-refresh');
  await waitFor(() => document.querySelector('.source[data-platform="icourse163"] .source-state.ok'));
  assert.equal((await visibleTasks()).includes("urgent"), false);
  await evaluate(() => { window.refreshError = "模拟读取失败"; });
  await click('.source[data-platform="icourse163"] .source-refresh');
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

  await resize(1440, 4000);
  await waitFor(() => getComputedStyle(document.querySelector("#page-jump")).visibility === "hidden");
  await resize(1440, 520);
  assert.equal(await evaluate(() => document.querySelector("#page-jump").hasAttribute("data-visible")), false);
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await evaluate(() => window.scrollTo(0, (document.scrollingElement.scrollHeight - innerHeight) / 2));
  const pageJumpLabel = label => waitFor(label => {
    const button = document.querySelector("#page-jump");
    return button.getAttribute("aria-label") === label && getComputedStyle(button).visibility === "visible";
  }, label);
  await pageJumpLabel("跳到底部");
  await evaluate(async () => {
    const button = document.querySelector("#page-jump");
    await Promise.all(button.getAnimations({ subtree: true }).map(animation => animation.finished));
  });
  const sampleJumpAnimation = delta => evaluate(async delta => {
    const button = document.querySelector("#page-jump");
    window.scrollBy(0, delta);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const animations = button.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = animation.effect.getTiming().duration / 2;
    }
    const paths = [...button.querySelectorAll("path")].map(path => {
      const style = getComputedStyle(path);
      const offset = style.transform === "none" ? 0 : new DOMMatrix(style.transform).m42;
      return [Math.round(offset * 100) / 100, Math.round(Number(style.opacity) * 100) / 100];
    });
    for (const animation of animations) animation.finish();
    return { count: animations.length, paths };
  }, delta);
  assert.deepEqual(await sampleJumpAnimation(-60), { count: 5, paths: [[-4, 1], [-2, 0.75], [6, 0.25]] });
  await pageJumpLabel("回到顶部");
  assert.deepEqual(await sampleJumpAnimation(60), { count: 5, paths: [[-12, 1], [-6, 0.25], [2, 0.75]] });
  await pageJumpLabel("跳到底部");
  await pointerClick("#page-jump");
  await waitFor(() => {
    const { scrollHeight, scrollTop, clientHeight } = document.scrollingElement;
    return scrollHeight - scrollTop - clientHeight <= 1 &&
      !document.querySelector("#page-jump").hasAttribute("data-visible");
  });
  await evaluate(() => window.scrollBy(0, -60));
  await pageJumpLabel("回到顶部");
  await evaluate(() => document.querySelector("#page-jump").focus());
  await press("Enter", 13);
  await waitFor(() => scrollY <= 1 && !document.querySelector("#page-jump").hasAttribute("data-visible"));
  await resize(320, 680);
  await evaluate(() => window.scrollBy(0, 60));
  await pageJumpLabel("跳到底部");
  assert.equal(await evaluate(() => {
    const button = document.querySelector("#page-jump").getBoundingClientRect();
    return button.right > innerWidth - 24 && button.right <= innerWidth &&
      button.bottom > innerHeight - 24 && button.bottom <= innerHeight;
  }), true);
});

test("rapid platform switching retargets the moving thumb and keeps the dashboard in place", { skip, timeout: 15000 }, async t => {
  const { page, evaluate, waitFor, navigate, resize } = await openDashboard(t);
  await resize(1440, 1250);
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await navigate();
  await waitFor(() => document.querySelector("#platform-options input:checked"));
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
    left: [".topbar-inner", "#task-board", ".connections"].map(selector => document.querySelector(selector).getBoundingClientRect().left)
  }));
  const all = await position();
  assert.equal(all.overflowing, true);
  assert.equal(all.gutter, 18);

  await evaluate(() => {
    document.querySelector('#platform-options label:has(input[value="chaoxing"])').click();
    const [animation] = document.querySelector("#platform-thumb").getAnimations();
    animation.pause();
    animation.currentTime = 65;
  });
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 6);
  assert.deepEqual(await position(), { ...all, overflowing: false });

  const retarget = platform => evaluate(platform => {
    const thumb = document.querySelector("#platform-thumb");
    const measure = node => {
      const { left, width } = node.getBoundingClientRect();
      return { left, width };
    };
    const [previous] = thumb.getAnimations();
    const before = measure(thumb);
    const option = document.querySelector(`#platform-options label:has(input[value="${platform}"])`);
    option.click();
    const animations = thumb.getAnimations();
    const [next] = animations;
    next.pause();
    next.currentTime = 0;
    const start = measure(thumb);
    next.currentTime = 65;
    return {
      before, start, moving: measure(thumb), target: measure(option), activeAnimations: animations.length,
      previousCancelled: previous.playState === "idle", timing: next.effect.getTiming()
    };
  }, platform);
  for (const [platform, direction] of [["icourse163", 1], ["", -1]]) {
    const { before, start, moving, target, activeAnimations, previousCancelled, timing } = await retarget(platform);
    assert.equal(activeAnimations, 1);
    assert.equal(previousCancelled, true);
    assert.ok(Math.abs(start.left - before.left) < 0.1);
    assert.ok(Math.abs(start.width - before.width) < 0.1);
    assert.ok((moving.left - start.left) * direction > 1);
    assert.ok((target.left - moving.left) * direction > 1);
    assert.equal(timing.duration, 240);
    assert.equal(timing.easing, "cubic-bezier(0.2, 0.7, 0.3, 1)");
  }
  await evaluate(async () => {
    const [animation] = document.querySelector("#platform-thumb").getAnimations();
    animation.play();
    await animation.finished;
  });
  await waitFor(() => document.querySelectorAll("#task-list tr").length === 71);
  assert.deepEqual(await position(), all);
  assert.equal(await evaluate(() => {
    const thumb = document.querySelector("#platform-thumb").getBoundingClientRect();
    const option = document.querySelector("#platform-options input:checked").closest("label").getBoundingClientRect();
    return Math.abs(thumb.left - option.left) < 1 && Math.abs(thumb.width - option.width) < 1;
  }), true);

  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  assert.equal(await evaluate(() => {
    const option = document.querySelector('#platform-options label:has(input[value="chaoxing"])');
    option.click();
    const thumb = document.querySelector("#platform-thumb");
    return thumb.getAnimations().length === 0 &&
      Math.abs(thumb.getBoundingClientRect().left - option.getBoundingClientRect().left) < 1;
  }), true);
});

test("the connection form registers a platform and its page adapter supplies dashboard tasks", { skip, timeout: 25000 }, async t => {
  const { send, page, onEvent, evaluate, waitFor, click, pointerClick, resize, navigate } = await openDashboard(t);
  const taskOrigin = "https://courses.fixture.test";
  const loginUrl = "https://accounts.fixture.test/sign-in";
  const loginIcon = new URL("/favicon.ico", loginUrl).href;
  const taskIcon = taskOrigin + "/favicon.ico";
  const customIcon = "https://images.fixture.test/logo.svg";
  const missingIcon = "https://images.fixture.test/missing.svg";
  const localImage = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="128"><rect width="256" height="128" fill="blue"/></svg>';
  const preview = "#platform-icon-preview";
  const card = '.connections .source[data-platform="campus_lms"]';
  const cardMark = card + " .source-mark";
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
      getComputedStyle(element.querySelector(".icon")).display === "none";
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
  await waitFor(() => document.querySelector(".source-placeholder"));
  await pointerClick(".source-placeholder");
  await waitFor(() => document.getElementById("save-platform")?.disabled === false);
  assert.equal(await evaluate(() => location.pathname), "/connect.html");

  await resize(320);
  assert.equal(await evaluate(() => document.documentElement.scrollWidth === innerWidth), true);
  assert.equal(await evaluate(() => {
    const preview = document.querySelector("#platform-icon-preview");
    const permission = document.querySelector("#site-permission");
    const address = document.querySelector("#icon-url");
    const mark = preview.getBoundingClientRect();
    const field = permission.getBoundingClientRect();
    return preview.closest("fieldset") === permission.closest("fieldset") &&
      mark.top > field.bottom && mark.left >= field.left && mark.right < address.getBoundingClientRect().left;
  }), true);
  assert.equal(await evaluate(() => document.querySelector("#optional-rules").open), false);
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
  await click("#save-platform");
  await waitFor(() => document.getElementById("connect-message")?.textContent.includes("内置平台"));

  await page("Page.setInterceptFileChooserDialog", { enabled: true });
  const fileChooser = new Promise(resolve => onEvent("Page.fileChooserOpened", resolve));
  await pointerClick(".connect-icon-upload span");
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
  await fill({ id: "campus_lms" });
  await click("#save-platform");
  await waitFor(selector => document.querySelector(selector), card);
  await waitForIcon(cardMark, localIcon);
  assert.equal(await evaluate(() => location.pathname), "/dashboard.html");
  assert.ok(await evaluate(() => document.querySelector('input[name="platform"][value="campus_lms"]')));
  assert.equal(await evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), true);
  assert.equal(await evaluate(selector => document.querySelector(selector + " .source-state").textContent, card), "未连接");

  const connect = card + " .source-controls button:first-child";
  const refresh = card + " .source-refresh";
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

  const cardLayout = selector => evaluate(selector => {
    const card = document.querySelector(selector);
    const scale = Number(getComputedStyle(card).getPropertyValue("--preview-scale") || 1);
    const boxes = ["", ".source-mark", "h3", ".source-state", ".source-info p", ".source-controls button"]
      .flatMap(part => part ? [...card.querySelectorAll(part)] : [card])
      .map(element => {
        const { width, height } = element.getBoundingClientRect();
        return [width / scale, height / scale];
      });
    return { scale, boxes, detail: card.querySelector(".source-info p").textContent };
  }, selector);
  await resize(320);
  const mobileCard = await cardLayout(card);
  await resize(1424);
  const desktopCard = await cardLayout(card);
  await click(card + " .source-name-link");
  await waitFor(() => document.getElementById("save-platform")?.disabled === false);
  assert.equal(await evaluate(() => document.getElementById("save-platform").textContent), "保存修改");
  assert.equal(await evaluate(() => document.getElementById("connect-site").href), loginUrl);
  assert.equal(await evaluate(() => document.getElementById("reset-platform").hidden), true);
  await resize(1424);
  assert.equal(await evaluate(() => {
    const editor = document.querySelector("#appearance-fields").getBoundingClientRect();
    const preview = document.querySelector(".connect-preview").getBoundingClientRect();
    const panel = document.querySelector("#platform-appearance").getBoundingClientRect();
    return editor.right < preview.left && editor.top === preview.top && panel.width === 960 &&
      Math.abs(panel.left - (innerWidth - panel.right)) <= 1;
  }), true);
  await resize(320);
  await waitFor(() => {
    const scale = Number(document.querySelector(".connect-preview-card").style.getPropertyValue("--preview-scale"));
    return scale > 0 && scale < 1;
  });
  assert.equal(await evaluate(() => {
    const editor = document.querySelector("#appearance-fields").getBoundingClientRect();
    const preview = document.querySelector(".connect-preview");
    const bounds = preview.getBoundingClientRect();
    const controls = [...preview.querySelectorAll(".source-controls > button")];
    return editor.bottom < bounds.top && editor.left === bounds.left &&
      controls.length === 3 && controls.every(control =>
        control.scrollWidth === control.clientWidth && control.querySelector("svg path")?.getBoundingClientRect().width > 0) &&
      document.documentElement.scrollWidth === document.documentElement.clientWidth;
  }), true);
  const mobilePreview = await cardLayout(".connect-preview-card");
  await resize(1424);
  await waitFor(() => document.querySelector(".connect-preview-card").style.getPropertyValue("--preview-scale") === "1");
  const desktopPreview = await cardLayout(".connect-preview-card");
  assert.equal(desktopPreview.scale, 1);
  assert.ok(mobilePreview.scale > 0 && mobilePreview.scale < 1);
  for (const [actual, preview] of [[desktopCard, desktopPreview], [mobileCard, mobilePreview]]) {
    assert.equal(preview.detail, actual.detail);
    assert.equal(preview.boxes.length, actual.boxes.length);
    for (const [index, [width, height]] of preview.boxes.entries()) {
      assert.ok(Math.abs(width - actual.boxes[index][0]) < 1, `Preview width for element ${index}: ${width} vs ${actual.boxes[index][0]}`);
      assert.ok(Math.abs(height - actual.boxes[index][1]) < 1, `Preview height for element ${index}: ${height} vs ${actual.boxes[index][1]}`);
    }
  }
  await resize(320);
  assert.equal(await evaluate(() => document.querySelector('[name="id"]').readOnly), true);
  assert.equal(await evaluate(() => document.querySelector('[name="rows"]').value), ".task");
  assert.equal(await evaluate(() => document.querySelector("#optional-rules").open), true);
  assert.equal(await evaluate(() => document.getElementById("icon-url").value), customIcon);
  await waitForIcon(preview, localIcon);
  await waitForIcon("#connect-hero-icon", localIcon);
  await click("#remove-icon-file");
  await waitForIcon(preview, customIcon);
  await click("#remove-icon-file");
  await waitForIcon(preview, loginIcon);
  await fill({ name: "已更新课程平台" });
  assert.deepEqual(await evaluate(() => ["connect-title", "preview-name", "preview-filter-name"]
    .map(id => document.getElementById(id).textContent)), Array(3).fill("已更新课程平台"));
  await click("#save-platform");
  await waitFor(selector => document.querySelector(selector + " h3")?.textContent === "已更新课程平台", card);
  await waitForIcon(cardMark, loginIcon);
  assert.equal(await evaluate(() => document.querySelectorAll('.source[data-platform="campus_lms"]').length), 1);
  await waitFor(() => document.querySelector("#task-list .task-title")?.textContent === "图的遍历");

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
    return element && !element.querySelector("img") && getComputedStyle(element.querySelector(".icon")).display !== "none";
  }, cardMark);

  const builtIn = '.connections .source[data-platform="chaoxing"]';
  await click(builtIn + " .source-avatar-link");
  await waitFor(() => document.getElementById("save-platform")?.disabled === false);
  assert.equal(await evaluate(() => document.querySelector("#connect-title").textContent), "学习通");
  assert.equal(await evaluate(() => document.querySelector("#task-rules").hidden), true);
  assert.equal(await evaluate(() => document.getElementById("entry-url").readOnly), true);
  assert.equal(await evaluate(() => document.getElementById("reset-platform").disabled), true);
  await fill({ name: "我的学习通" });
  assert.equal(await evaluate(() => document.getElementById("reset-platform").disabled), false);
  await chooseIconFile(localImage, "image/svg+xml");
  await waitForIcon(preview, localIcon);
  await click("#save-platform");
  await waitForIcon(builtIn + " .source-mark", localIcon);
  assert.equal(await evaluate(selector => document.querySelector(selector + " h3")?.textContent, builtIn), "我的学习通");
  await waitFor(() => document.querySelector('.platform-option:has(input[value="chaoxing"])')?.textContent === "我的学习通");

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
  await click(card + " .source-disconnect");
  await waitFor(selector => document.querySelector(selector + " .source-disconnect").disabled, card);
  await evaluate(result => {
    window.latePlatformRefresh = window.campusPlatform.refresh();
    window.finishRead(result);
  }, reading.result.value);
  await waitFor(selector => document.querySelector(selector + " .source-state").textContent === "未连接", card);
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
  await waitFor(selector => document.querySelector(selector + " .source-state")?.textContent === "未连接", card);
  assert.equal(await evaluate(selector => document.querySelector(selector + " .source-refresh").disabled, card), true);
  await evaluate(() => { window.acceptPermission = true; });
  await click(connect);
  await waitFor(url => window.openedSite === url, loginUrl);
  assert.equal(await evaluate(selector => document.querySelector(selector + " .source-state").textContent, card), "等待同步");

  await click(builtIn + " .source-name-link");
  await waitFor(() => document.getElementById("reset-platform")?.disabled === false);
  await click("#reset-platform");
  assert.equal(await evaluate(() => document.querySelector("#connect-title").textContent), "学习通");
  assert.equal(await evaluate(() => document.querySelector("#platform-icon-preview img")), null);
  assert.equal(await evaluate(async () => {
    const profiles = (await chrome.storage.local.get("built-in-platform-profiles"))["built-in-platform-profiles"];
    return profiles.chaoxing.name;
  }), "我的学习通");
  await click("#save-platform");
  await waitFor(selector => document.querySelector(selector + " h3")?.textContent === "学习通", builtIn);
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
