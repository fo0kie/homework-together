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

在一个看板里查看学习通、中国大学 MOOC、雨课堂、头歌、智慧树和 PTA 等网课平台的作业、测验与考试。通过[自定义筛选规则](#自定义筛选规则)，可以自动隐藏选做题、过滤长期逾期的提醒，或把需要自己判断的任务列为「待确认」。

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


### 侧栏与完整看板

在支持侧栏双向切换的浏览器中，点击「刷新全部」左侧的按钮即可切换。切换会保留当前视图、筛选、搜索和排序，列表回到顶部。切换成功后只关闭原看板标签页或侧栏。

同步期间无法切换。

首次点击插件图标打开完整看板。可在「设置」中更改默认打开方式，也可关闭宽屏下的同步时间显示。旧版浏览器如果不支持侧栏切换，仍可使用完整看板。

## 自定义筛选规则

平台和课程筛选适合临时切换视图。想让看板每次都按自己的习惯整理任务，可以把条件写进 [`backend/user.ht`](extension/backend/user.ht)。规则同时用于完整看板和侧栏，只影响本地显示，不会修改官网上的提交状态，也不会删除已同步的任务。

### 第一次使用

1. 打开加载扩展时选择的文件夹，找到与 `manifest.json` 同级的 `backend` 文件夹，用文本编辑器打开 `user.ht`。如果使用仓库源码，文件位于 `extension/backend/user.ht`。
2. 文件中以 `#` 开头的行是注释。可以取消现有示例的注释，或把下面的规则粘贴到文件开头。保留每行开头的空格。
3. 保存文件，**刷新看板所在的浏览器标签页**，或关闭并重新打开侧栏。「刷新全部」只同步平台数据，不会重新加载规则。

假设你想让考试沿用默认分类，隐藏标题含“选做”的作业，同时不再显示逾期超过 30 天的其他任务。

```text
if kind == "exam":
    return default

if kind == "homework" and "选做" in title:
    return hide

if overdueDays > 30:
    return hide
```

每条任务从上往下匹配，**执行第一条 `return` 后就停止**。因此考试沿用原来的分类，即使逾期超过 30 天也不会被最后一条规则隐藏。没有精确截止时间时，`overdueDays` 未知，最后一条规则不会命中。

### 可以筛选什么

| 想按什么判断 | 可用字段 |
| --- | --- |
| 来源与内容 | `platform` 平台代号、`course` 课程名、`title` 任务标题 |
| 任务类型 | `kind` 的取值包括作业 `homework`、测验 `quiz`、考试 `exam`、互评 `peer_review` 和课程任务 `course_task` |
| 状态与时间 | `defaultStatus` 默认状态、`overdue` 是否逾期、`overdueDays` 逾期天数、`remainingHours` 距截止的小时数 |
| 平台专属信息 | PTA 的 `pta_answerRate` 答题率、`pta_scoreRate` 得分率、`pta_requiresSubmit` 是否需要手动交卷。百分比用 0 到 100 表示，成绩不可见时不能当作零分 |

### 在控制台查看各平台的变量

打开插件的**完整看板**，在页面空白处右键选择「检查」，切换到「控制台」（Console）。在看板里运行下面的命令，刷新页面后需要重新导入模块。

```js
const ht = await import("./backend/debug.js")
await ht.vars()
```

点击返回结果左侧的小三角展开列表。`common` 是所有平台共用的变量，其余各组按平台代号列出专属变量。写规则时直接使用列表里的变量名，例如 `title` 或 `pta_scoreRate`，不用加组名。

接下来可以按需逐条运行以下命令。要查其他平台，先用第一条命令找到对应的 `id`，再把示例中的 `"pta"` 换成该代号。

| 想查什么 | 控制台命令 |
| --- | --- |
| 各平台的名称和代号 | `console.table(await ht.platforms())` |
| 只看通用变量和 PTA 专属变量 | `await ht.vars("pta")` |
| 用表格对照变量名（`name`）、中文名称（`label`）和类型（`type`） | `console.table(await ht.fields("pta"))` |
| 查看得分率的含义、来源和示例值 | `await ht.describe("pta_scoreRate")` |
| 查看任务类型有哪些可选值 | `await ht.describe("kind")` |

查询单个变量时，把 `ht.describe()` 括号里的内容换成带引号的完整变量名。展开结果后，`description` 解释变量含义，`example` 给出示例值。对于 `kind` 这类有固定选项的变量，展开 `values` 就能看到每个取值对应的中文含义。

### 匹配后怎么处理

| 写法 | 看板上的效果 |
| --- | --- |
| `return hide` | 隐藏任务，保留原有状态 |
| `return todo` | 列入待办，即使原先已判定为完成 |
| `return unknown` | 列为「待确认」，方便手动标记 |
| `return done` / `return submitted` | 在本地按已完成或已提交处理，移出待办 |
| `return default` | 沿用默认分类，跳过后面的用户规则 |

**有效的手动标记优先。** 没有手动标记时，用户规则可以覆盖[内置规则](extension/backend/builtin.ht)给出的默认分类。没有命中任何 `return` 的任务沿用默认分类。

想恢复默认行为，把新增的规则整段注释掉并重新加载页面即可。如果规则没有生效，打开看板的开发者工具，在「控制台」查找 `user.ht` 的报错行号。编译错误会使整份用户规则失效，内置规则仍可使用。更换扩展文件夹升级前，记得备份自己的 `user.ht`。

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

## 开发与新增平台

完整接入步骤见[开发者文档](extension/developer.md)，包括项目结构、JavaScript 适配器编写、平台注册、调试和测试。

点击「设置 → 平台管理」标题旁的 **＋**，可以打开本地适配器模板，或点击「开发者文档」选择「下载文档」或「浏览器查看」。下载后可从浏览器的下载列表打开 `developer.md`。旧版已保存的自定义平台仍可编辑和同步。

## 开源协议

课业待办采用 [GNU 通用公共许可证第 3 版](LICENSE)（GPL-3.0-only）。
