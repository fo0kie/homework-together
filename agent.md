# 课业待办 · 开发入口

课业待办是使用原生 HTML、CSS 和 JavaScript 的 Manifest V3 扩展。浏览器加载 `extension/`，完整看板和侧栏共用 `dashboard.html`。界面在 `frontend/`，同步、分类和平台适配器在 `backend/`。

新增平台从[适配器模板](extension/backend/adapters/adapter-template.js)开始，在注册表中显式注册。只读复用用户已授权站点的登录态，读取不完整时保留上次成功快照。任务链接使用官网电脑端页面。

具体接入步骤、跳转规范、控制台调试、HT 规则和验收方法见[开发者文档](extension/developer.md)。在仓库根目录使用 Node.js 22 或更高版本运行 `node --test tests/*.test.mjs`。
