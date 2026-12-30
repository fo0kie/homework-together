# 大学作业 ALL in one。

<p align="center">
  <a href="https://github.com/dsadw/homework-together/releases/latest/download/dashboard-landscape.png"><img src="https://github.com/dsadw/homework-together/releases/latest/download/dashboard-landscape.png" alt="课业待办横屏看板，左侧为平台导航，右侧为任务清单" width="74%"></a>
  <a href="https://github.com/dsadw/homework-together/releases/latest/download/dashboard-portrait.png"><img src="https://github.com/dsadw/homework-together/releases/latest/download/dashboard-portrait.png" alt="课业待办竖屏任务清单，任务以卡片显示" width="20%"></a>
</p>

<details>
  <summary>查看平台管理和编辑界面</summary>
  <p align="center">
    <a href="https://github.com/dsadw/homework-together/releases/latest/download/platforms.png"><img src="https://github.com/dsadw/homework-together/releases/latest/download/platforms.png" alt="平台管理与同步状态" width="48%"></a>
    <a href="https://github.com/dsadw/homework-together/releases/latest/download/platform-editor.png"><img src="https://github.com/dsadw/homework-together/releases/latest/download/platform-editor.png" alt="编辑平台名称与图标，实时预览卡片" width="48%"></a>
  </p>
</details>

在一个看板里查看学习通、中国大学 MOOC、雨课堂、头歌、智慧树和 PTA 等网课平台的作业、测验与考试。

课业待办是面向桌面版 Chrome 和 Edge 的浏览器扩展，已经在Windows和macOS上验证。另外本项目为完全vibe coding产物，而且作者也没有检查后端到底写的怎么样，如果在使用过程中有遇到任何问题欢迎PR。

## 安装

1. 从 [GitHub Releases](https://github.com/dsadw/homework-together/releases/latest) 下载 `homework-together-版本号.zip` 并解压。如果下载的是仓库源码，使用解压后的 `extension` 目录。
2. 在 Chrome 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`，并开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的目录。
4. 在浏览器工具栏的扩展菜单中打开「课业待办」。

## 开始使用

1. 点击浏览器工具栏中的插件图标打开看板，进入「设置 → 平台管理」。
2. 在平台卡片上点击「连接」，允许访问对应站点，并在浏览器打开的官网页面完成登录。
3. 回到看板，点击「刷新状态」同步单个平台，或点击「刷新全部」。登录失效或读取不完整时，看板会保留最近一次完整同步的结果并显示原因。登录过期后，回到官网重新登录即可再次刷新。
4. 点击平台卡片的头像或名称可编辑显示名称和图标。点击「断开连接」会清除该平台在扩展中同步的任务和手动标记，之后可以重新连接。
5. 按平台或课程筛选待办，点击表头可按多列排序。每列依次切换升序、降序和取消排序。截止时间统一显示为北京时间，点击任务标题可返回原平台。
6. 对显示「待确认」的任务，可在看板中手动标记状态。手动标记只影响本地看板。

点击插件图标打开完整看板或侧栏时，默认刷新未同步过或距上次刷新已满 5 分钟的已连接平台。各平台从上次手动或自动刷新结束时分别计时，失败也计入间隔。可在「设置」中调整分钟数，设为 0 表示每次打开都刷新，也可关闭「打开时自动刷新」。手动刷新不受间隔限制，切换显示模式不会触发刷新。

### 侧栏与完整看板

在支持侧栏双向切换的浏览器中，点击「刷新全部」左侧的按钮即可切换。切换会保留当前视图、筛选、搜索和排序，列表回到顶部。切换成功后只关闭原看板标签页或侧栏。

同步期间无法切换。

首次点击插件图标打开完整看板。可在「设置」中更改默认打开方式，也可关闭宽屏下的同步时间显示。旧版浏览器如果不支持侧栏切换，仍可使用完整看板。

## 平台支持
| 平台 | 支持范围与注意事项 |
| --- | --- |
| 学习通 | 一次授权同步课程任务（问卷、分组任务、个人任务、阅读任务和分组讨论）、作业、测验和考试。旧版仅授权作业和考试的用户可在「设置 → 平台管理 → 学习通」点击「补全授权」。只有倒计时的任务会换算截止时间并标注「约」。已归档且无法查看的作业会移出待办。 |
| 中国大学 MOOC | 分页读取课程及其作业、测验和考试。任务链接指向对应课程页，互评状态需在原平台核对。 |
| 雨课堂 | 支持长江、荷塘、黄河和标准网页版，默认选择长江雨课堂。章节作业直达电脑端「学习空间」，无法唯一匹配时打开课程学习日志。标准版会尝试从班级资料获取学校 ID，也可以手动填写课程链接里的 `university_id`。 |
| 头歌 | 读取「我的」课堂中「学习计划」里的实训、普通作业、分组作业、编程作业和试卷，并补充课堂「分组作业」栏目中未列入学习计划的项目，按个人完成或提交标记判断状态。 |
| 智慧树 | 读取翻转课和新形态智慧课程的作业、考试，AI 智课的作业、讨论和考试，以及共享课的章测试、作业和考试。考试链接打开任务列表。共享课的作业考试页可能需要单独登录。 |
| PTA | 读取所有题目集列表，跳过已关闭项，保留无截止时间的自主练习，按来源用户组分类。仅对已开考的题目集读取概览，全部作答且满分时移出待办，明确要求手动交卷时保留提醒。全部作答但未满分或成绩不可见时可手动确认。 |

## 数据与权限

同步时，扩展使用当前浏览器的官网登录态读取任务。任务标题、状态、截止时间、链接、PTA 答题数量与分数和接入设置等数据保存在当前浏览器的 `chrome.storage.local`。所有任务读取和整理都在浏览器中完成，无需运行额外服务。平台权限在你点击「连接」时按站点申请。

## 新增平台

打开看板上的「接入新平台」，填写任务列表所在的 HTTPS 地址，以及任务条目、标题和链接的 CSS 选择器。保存后回到平台卡片，点击「连接」授权并登录官网，再点击「刷新状态」。点击卡片的头像或名称可修改接入配置。

当然，通常情况下因为每个平台的稀奇古怪的设计，这个通用模板大概率是不能直接用的，所以我还是建议直接摇AI轮椅帮你完成。

需要分页、跨站或专用接口时，可通过接入页的「预览模板」查看 [适配器模板](extension/backend/adapters/adapter-template.js)。在 `extension/backend/adapters/` 中实现适配器，在 [registry.js](extension/backend/adapters/registry.js) 注册，并在 [manifest.json](extension/manifest.json) 声明对应的可选站点权限。

## 开发与测试

扩展使用 Manifest V3 和原生 HTML、CSS、JavaScript。[开发指南](agent.md) 介绍目录结构、看板入口和同步流程。

[学习通活动类型对照表（chaoxing-activity-types.js）](extension/backend/adapters/chaoxing-activity-types.js) 按 `activeType` 收录实测类型、已有适配和待核实编号。[学习通适配器](extension/backend/adapters/chaoxing.js) 直接读取这份表。新增类型时可先登记编号和名称，补充 [同步测试](tests/sync.test.mjs) 后再设置 `sync: true`。仅登记不会改变待办列表。

在项目根目录使用 Node.js 22 或更新版本运行回归测试。

```sh
node --test tests/*.test.mjs
```

平台接入参考：[学习通网页版任务列表](https://github.com/Cooanyh/chaoxing-list) · [中国大学 MOOC 数据格式](https://github.com/zhihang64/studydash) · [长江雨课堂接口记录](https://github.com/linpigeon/UniversityTodos/blob/master/docs/ykt-api.md)

## 开源协议

课业待办采用 [GNU 通用公共许可证第 3 版](LICENSE)（GPL-3.0-only），仅适用第 3 版。
