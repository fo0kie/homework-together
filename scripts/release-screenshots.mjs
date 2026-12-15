import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { createAdapters } from "../extension/backend/adapters/registry.js";
import { snapshotKey } from "../extension/backend/sync.js";
import { chromePath, openDashboard } from "../tests/dashboard-browser.mjs";

const now = Date.parse("2026-12-12T17:00:00+08:00");
const tasks = [
  ["chaoxing", "数据库表结构设计", "数据库原理", "homework", "11T23:59"],
  ["icourse163", "图的遍历与最短路径", "数据结构", "quiz", "12T20:00"],
  ["yuketang", "随机变量与常见分布", "概率论与数理统计", "homework", "12T23:59"],
  ["educoder", "线性回归模型评估", "机器学习导论", "homework", "13T12:00"],
  ["zhihuishu", "第三单元阅读练习", "大学英语", "quiz", "13T23:59", "unknown"],
  ["chaoxing", "需求分析报告", "软件工程", "homework", null],
  ["educoder", "多线程与进程同步", "操作系统", "homework", "16T18:00"],
  ["icourse163", "矩阵的特征值与特征向量", "线性代数", "quiz", "18T23:59"]
];

function exampleSnapshots() {
  const snapshots = {};
  for (const [index, adapter] of createAdapters().entries()) {
    const rows = tasks.filter(([id]) => id === adapter.id);
    snapshots[snapshotKey(adapter)] = {
      status: "ok",
      lastSuccessAt: now - (index + 2) * 60000,
      tasks: rows.map(([platform, title, course, kind, deadline, status = "todo"], i) => ({
        id: `${platform}:example:${i}`, platform, title, course, kind, status, url: adapter.entryUrl,
        dueAt: deadline ? Date.parse(`2026-12-${deadline}:00+08:00`) : null,
        deadlineText: deadline ? "" : "剩余3天5小时2分钟"
      }))
    };
  }
  return snapshots;
}

test("render release screenshots from the unpacked extension", { timeout: 60000 }, async t => {
  const output = process.argv[2];
  assert.ok(output, "Usage: node scripts/release-screenshots.mjs <output-directory>");
  assert.ok(chromePath, "Chrome unavailable. Set CHROME_BIN to render screenshots.");
  await mkdir(output, { recursive: true });
  const { page, navigate, resize, waitFor, evaluate, click } = await openDashboard(t);
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page("Emulation.setScrollbarsHidden", { hidden: true });
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `
    Date.now = () => ${now};
    if (chrome.permissions) {
      chrome.permissions.contains = async ({ origins }) => !origins[0].includes("mobilelearn");
    }` });
  await resize(1440, 900);
  await navigate();
  await waitFor(() => document.querySelector("#cards article"));
  await evaluate(saved => chrome.storage.local.set(saved), exampleSnapshots());
  await page("Page.reload");
  await waitFor(count => document.querySelectorAll("#task-list tr").length === count, tasks.length);

  async function capture(name) {
    await evaluate(async () => {
      document.activeElement.blur();
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const { data } = await page("Page.captureScreenshot", { format: "png" });
    await writeFile(join(output, name), Buffer.from(data, "base64"));
  }

  await capture("dashboard-landscape.png");
  await resize(390, 844);
  await waitFor(() => document.querySelector("#mobile #mode + #mobileManage") || !chrome.sidePanel?.close);
  await capture("dashboard-portrait.png");
  await resize(1440, 900);
  await click("#syncInfo");
  await waitFor(() => !document.querySelector("#manager").inert);
  await capture("platforms.png");
  await click('#cards [data-platform="chaoxing"] .identity');
  await waitFor(() => document.querySelector("#dialog[open] #sampleCard article"));
  await capture("platform-editor.png");
});
