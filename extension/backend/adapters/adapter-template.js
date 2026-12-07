/*
 * 新平台适配器模板
 *
 * 1. 将本文件复制到同一目录，以平台标识命名，例如 my-platform.js。
 * 2. 填写平台信息，实现 readPlatformPage，再用真实账号验证任务列表。
 * 3. 在本目录的 registry.js 导入适配器，将它加入 createAdapters() 的返回数组。
 * 4. 将 origins 中的站点权限加入 extension/manifest.json 的 optional_host_permissions。
 *    在 Chrome 或 Edge 的扩展管理页重新加载扩展，再从看板连接并刷新平台。
 */

import { normalizeTask } from "../task.js";

const platformId = "example_platform"; // TODO：填写短且唯一的平台标识。发布后保持稳定。
const entryUrl = "https://courses.example/tasks"; // TODO：填写登录后可读取任务的 HTTPS 页面。

function readPlatformPage() {
  // TODO：根据实际页面识别是否已登录。发现登录页时返回 { status: "login_required" }。
  // 从当前网站的页面或只读接口获取任务，沿用浏览器里的官网登录状态。
  // 此函数会在官网的标签页里执行。辅助函数放在这里，需要的参数由 readPage 的第三个参数数组传入。
  // 如果课程或任务有分页，读完各页后再返回 ok。数据不完整时返回 partial，保留上次成功的同步结果。
  // 确认平台确实没有任务时，返回 { status: "ok", rows: [] }。

  /*
   * 将平台的每条任务转换成下面这样的普通对象，最后返回 { status: "ok", rows }。
   *
   * {
   *   sourceId: "task-123",                      // 平台原有的任务 ID，必填
   *   courseId: "course-456",                    // 稳定的课程或班级 ID
   *   course: "数据结构",                         // 看板显示的课程名
   *   title: "图的遍历",                          // 任务标题，必填
   *   kind: "homework",                          // 作业 homework、测验 quiz、考试 exam
   *   rawStatus: "未提交",                         // 官网状态文案，由 normalizeTask 识别
   *   deadline: "2026-12-31T23:59:00+08:00",      // 带时区的时间或 Unix 时间戳，未知填 null
   *   url: "/tasks/task-123"                      // 官网任务链接，可相对 entryUrl
   * }
   *
   * 如果平台提供数字状态码，可映射到 status 字段。
   * 取值为 todo、needs_action、submitted、done 或 unknown。
   */

  return { status: "partial", message: "请先填写适配器的任务读取逻辑。" };
}

export const examplePlatformAdapter = { // TODO：把导出名改成对应的平台名称。
  id: platformId,
  name: "示例平台", // TODO：填写看板显示的平台名称。
  entryUrl,
  // 如果官网登录入口与 entryUrl 不同，在这里添加 loginUrl。
  origins: [new URL(entryUrl).origin + "/*"], // 如需读取其他官网域名，也在这里声明。
  async readAll({ readPage }) {
    return readPage(entryUrl, readPlatformPage);
  },
  normalize(row) {
    // 共用项目的任务 ID、状态、时间和链接规则。
    return normalizeTask(platformId, { ...row, entryUrl });
  }
};
