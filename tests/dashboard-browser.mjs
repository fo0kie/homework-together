import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const chromePath = process.env.CHROME_BIN || [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium"
].find(existsSync);

export async function openDashboard(t) {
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
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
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
