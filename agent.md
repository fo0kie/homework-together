# 课业待办开发指南

## 项目概况

「课业待办」是可以在 Mac 版 Chrome 和 Edge 中使用的 Manifest V3 浏览器扩展，使用原生 HTML、CSS 和 JavaScript。它将学习通、中国大学 MOOC、雨课堂和头歌的待办汇总到同一个看板，支持按平台或课程筛选、按表头排序、单独刷新平台和跳转回原任务。

扩展经用户授权后复用官网的浏览器登录态。同步结果保存在当前浏览器配置中的 `chrome.storage.local`，同步失败或数据不完整时保留最近一次成功的数据。后台逻辑在浏览器扩展内运行，无需单独启动服务器。

## 目录结构

```text
extension/                   浏览器加载的扩展目录
├── manifest.json            扩展清单和站点权限
├── dashboard.html           看板入口和静态页面结构
├── frontend/
│   ├── dashboard.css        配色、排版、组件样式和响应式布局
│   └── dashboard.js         动态渲染及筛选、排序和刷新交互
└── backend/
    ├── background.js        工具栏点击后打开或聚焦看板
    ├── platforms.js         前端调用的平台操作和雨课堂设置
    ├── browser.js           在平台网页中读取数据
    ├── sync.js              同步流程和本地快照
    ├── task.js              统一任务格式、状态、截止时间和排序规则
    └── adapters/            各平台的读取逻辑和适配器注册表
tests/                       数据解析、同步和缓存回归测试
```

## 优化界面从哪里改

- [dashboard.css](extension/frontend/dashboard.css) 管外观。`:root` 中集中定义了基础字体和主题色，`.page` 控制正文宽度，`.sources` 和 `.source` 控制平台卡片，`.board`、`.sort-button` 和 `.badge` 控制任务表、排序按钮和状态标签。文件底部的媒体查询处理窄屏布局。
- [dashboard.html](extension/dashboard.html) 管静态结构，包括页面标题、平台卡片容器、筛选器和任务表头。现有浏览器地址继续使用 `/dashboard.html`。调整结构时，保留供脚本绑定的元素 ID 和 `data-sort`，或同步修改脚本中的绑定。
- [dashboard.js](extension/frontend/dashboard.js) 管动态结构。改平台卡片的内容或控件顺序时看 `renderSources()`，改任务行、截止时间文案或状态标签时看 `renderTasks()`。

## 同步和接入边界

看板通过 `backend/platforms.js` 读取缓存、申请站点权限、打开官网和刷新平台。适配器读取各官网的数据，`sync.js` 将结果转换为统一任务并保存快照。`task.js` 提供截止时间和任务状态的判断，界面据此决定怎样显示。

看板的「接入新平台」打开 `connect.html`。表单将网页选择器保存到当前浏览器，本地配置通过 `backend/adapters/configured.js` 读取任务并接入通用同步流程。

需要定制读取逻辑时，在 `backend/adapters/` 实现读取和转换，在 `registry.js` 注册，并在扩展清单声明对应站点权限。具体接口见 [README 的新增平台说明](README.md#新增平台)。

## 电脑端跳转规范

所有平台的登录、课程和任务链接都应打开官方电脑网页版。新增平台或修改跳转时，先搜索「平台名 + 网页版」确认官方入口，再登录并从课程列表逐级点到目标任务。登录后的私人作业无需被搜索引擎收录，但用户应能从公开官网按正常导航找到同一页。

- 优先直达带完整导航的电脑端任务页。无法可靠定位时，回退到对应课程的电脑端任务列表或官网入口。禁止把移动端、微信页、App 唤起页、内嵌答题页、接口地址或临时授权链接用作跳转目标。
- 雨课堂章节作业从[雨课堂网页版](https://www.yuketang.cn/web)进入课程的「学习日志」，点击作业打开「学习空间」。使用当前站点下的 `/ai-workspace/lms-graph/{班级ID}/exercise/{章节条目ID}?is_chapter=1`。章节条目 ID 取自 `leaf.id`。旧版 `/v2/web/exercise/` 链接缺少这个编号，刷新前先打开该班级的学习日志。
- 验收时比对插件和官网点击后的最终网址、课程导航及任务标题。为新链接、旧缓存和缺少标识时的回退补充回归测试，确认看板和侧栏共用同一跳转规则。

## 本地预览与验证

在 `chrome://extensions` 或 `edge://extensions` 加载项目中的 `extension` 目录。只修改看板 HTML、CSS 或渲染脚本时，可刷新看板查看效果。修改扩展清单或后台服务工作线程后，在扩展管理页重新加载，再打开看板。

在项目根目录使用 Node.js 22 或更新版本运行回归测试。

```sh
node --test tests/*.test.mjs
```

## 看板控制台调试

在扩展的 dashboard.html 开发者工具控制台运行以下代码。调试模块按需加载，使用已授权站点，不申请权限，也不写入同步缓存。打开看板本身仍可能触发正常自动刷新。

```js
const ht = await import("./backend/debug.js")
ht.help()
console.table(await ht.platforms())
const report = await ht.inspect("pta")
```

一次 inspect 只执行一轮读取。成功后查看 report.rows（适配器输出）、report.tasks（标准化去重）和 report.pending（应用手动标记后的待办）。先检查 report.status 和 report.warnings，失败时没有待办统计。分享日志前请遮挡个人信息和成绩。

单独调用 await ht.read("pta")、await ht.tasks("pta") 或 await ht.pending("pta") 都会重新访问平台。后两者遇到读取失败会抛错。只查看最近缓存用 await ht.cache("pta")。
