# 这里是课业待办开发者文档

如果你自认为是有一定开发能力的可以看一下[开发者速览](#开发者速览)，这部分是给古法开发者准备的。 当然如果你什么都不会也没关系，我们在这个大AI时代当然是要狠狠摇AI轮椅，就把这个文档发给AI让他直接看了就行了。[AI 接入指南](#ai-接入指南) 

这里还有个[适配器模板](backend/adapters/adapter-template.js)的指路。

## 开发者速览

项目使用原生 JavaScript 和 Manifest V3。直接在 Chrome 或 Edge 加载仓库的 `extension/` 目录，无需构建。下文的文件路径均相对于该目录，测试命令在仓库根目录执行。

### 项目结构与运行流程

完整看板和侧栏共用 [dashboard.html](dashboard.html)。刷新时，扩展读取官网任务并保存快照。展示时，看板根据快照、分类规则和手动标记生成任务列表。

```mermaid
flowchart TD
    UI["看板与侧栏 · dashboard.js"] -->|刷新| P["平台管理 · platforms.js"]
    R["平台注册表 · registry.js"] -->|提供适配器| P
    P --> S["同步 · sync.js"]
    S -->|readAll| A["平台适配器"]
    A -->|readPage| B["browser.js · 官网临时标签页"]
    B -->|读取结果| A
    A -->|状态与原始任务| S
    S -->|读取完整| N["适配器 normalize · task.js"]
    N -->|按任务 ID 去重后保存| C["本地快照 · chrome.storage.local"]
    S -->|读取失败时保留旧任务| C
    C -->|加载任务| L["任务列表 · task-list.js"]
    T["task-rules.js · 内置规则、手动标记、用户规则"] -->|分类| L
    L -->|渲染| UI
```

### 新增平台

1. 复制 [adapter-template.js](backend/adapters/adapter-template.js)，实现官网读取和任务转换。仅在确认读完全部任务后返回 `ok`。
2. 在 [registry.js](backend/adapters/registry.js) 导入适配器并加入 `createAdapters()`，核对 [manifest.json](manifest.json) 中的可选站点权限。
3. 重新加载扩展并重新打开看板，在「设置 → 平台管理」连接平台。用 [debug.js](backend/debug.js) 检查读取结果，再实际刷新并核对任务跳转。

回归测试使用 Node.js 22 或更高版本，运行 `node --test tests/*.test.mjs`。

## AI 接入指南

接入目标是让新平台沿用现有的连接、同步、分类和展示流程。先检查工作区已有改动，保留其他平台的注册项、用户规则和旧版自定义平台配置。

### 1. 确认读取范围与数据来源

从官方电脑网页版登录，沿课程列表进入任务详情，记录登录入口、任务列表、课程标识、任务标识和最终跳转地址。核对分页、学期切换、空列表和登录失效时的页面或只读接口响应。区分个人提交记录、小组提交记录和全班统计，不能用全班状态推断个人已完成。

只复用用户已授权站点的登录态。不要代替用户开考、交卷或提交作业。无法访问真实账号时，使用脱敏样本测试，并在交付时列出未验证的页面和状态。

### 2. 新增平台适配器

在 `backend/adapters/` 中复制[模板](backend/adapters/adapter-template.js)，命名为 `<平台代号>.js`。保留模板供后续接入使用。先检查 [registry.js](backend/adapters/registry.js) 中已有的代号和导出名，再填写以下内容。

- **平台信息**：设置唯一且稳定的 `platformId`、导出名、显示名称 `name` 和 HTTPS 任务入口 `entryUrl`。登录入口不同时补充 `loginUrl`。只把读取所需的站点写入 `origins`。
- **官网读取**：将 `readPlatformPage()` 中的占位返回替换为真实读取逻辑。该函数由 [browser.js](backend/browser.js) 注入官网标签页，无法直接引用模块作用域中的变量。辅助函数放在注入函数内部，外部数据通过 `readPage` 的第三个参数数组传入。
- **读取调度**：单页列表沿用模板的 `readAll({ readPage })`。需要逐门课程或多页读取时，在适配器内组织请求、汇总记录并核对完整性。动态页面应等待列表、明确的空状态或登录提示出现。
- **任务转换**：让 `normalize(row)` 调用 [normalizeTask()](backend/task.js)。优先在适配器内处理平台特有的字段和状态码，避免把单个平台的判断写入共享逻辑。

[同步模块](backend/sync.js) 在 `status` 为 `ok` 时用 `rows` 替换旧任务。只有明确确认没有任务时才返回空数组。缺页、缺关键字段或页面结构无法识别时返回 `partial` 并附简短的 `message`。会话失效返回 `login_required`，缺少授权时透传 `not_connected`。这些状态会保留上次成功读取的任务。

### 3. 核对任务字段和跳转

每条记录必须提供 `sourceId` 和 `title`。长编号保留为字符串。任务 ID 由平台代号、入口主机名、`courseId`、`kind` 和 `sourceId` 组成。同一任务跨刷新应保持 ID 不变，不同课程的同号任务应能区分。用 `course` 保存显示名称，按实际类型填写 `homework`、`quiz`、`exam`、`peer_review` 或 `course_task`。

有可靠个人记录时，将 `status` 映射为 `todo`、`needs_action`、`submitted`、`done` 或 `unknown`。只有官网文案时，保留 `rawStatus` 交给共享逻辑识别。截止时间 `deadline` 优先取带时区的 ISO 日期或 Unix 时间戳。只有倒计时时保留 `deadlineText`，不要猜测精确时间。

`url` 应指向带正常导航的官网电脑端任务页。无法定位时回退到对应课程的任务列表或官网入口。不要使用移动端、微信页、App 唤起页、内嵌答题页、接口地址或临时授权链接。若详情页与入口主机名不同，在适配器调用 `normalizeTask` 时通过第三个参数 `allowsLinkHost` 明确允许已核实的主机名。仅增加站点读取权限不会改变链接校验。

### 4. 注册平台并核对权限

在 [backend/adapters/registry.js](backend/adapters/registry.js) 顶部增加导入，在 `createAdapters()` 原有返回数组中追加适配器。若平台需要根据地区或学校创建实例，先参照已有工厂函数检查配置来源。固定入口的平台直接注册导出的对象。

对照 `origins` 检查 [manifest.json](manifest.json) 的 `optional_host_permissions`，仅补充缺少的站点匹配模式。连接时由用户授权。不要将可选站点改成全局必需权限。若新增平台未显示，先检查导出名、注册数组和模块加载错误。

### 5. 按需要扩展字段、规则和界面

**平台专属字段。** 若通用字段不足以支持分类，在 [task-fields.js](backend/task-fields.js) 的 `byPlatform` 中增加平台条目，登记字段原名、类型和含义。适配器在 `row` 顶层提供同名标量，由 `taskFacts()` 生成 `facts.<平台代号>_<字段名>`。需要保留状态原文时，在新条目中显式包含 `rawStatus`。缺失值、零和 `false` 必须区分。时间戳使用毫秒，比例和距截止时间在分类时计算。

**默认分类。** 只有平台需要专属默认判断时，才在 [builtin.ht](backend/builtin.ht) 增加受平台条件限制的分支，放在会提前返回的通用规则之前。兼容缺少新字段的旧快照。保留 [user.ht](backend/user.ht) 中的用户设置。内置规则先生成默认状态，有效手动标记优先于用户规则。用户规则未命中或返回 `default` 时沿用默认结果。

**共享模块。** 常规接入无需修改 [platforms.js](backend/platforms.js)、[sync.js](backend/sync.js)、[browser.js](backend/browser.js) 和 [task-rules.js](backend/task-rules.js)。新增规则字段通常也无需修改 [解析器](backend/rule-parser.js) 或 [编译器](backend/rule-compiler.js)。

**界面。** 注册后先验证通用卡片和任务行。需要专属图标时检查 [platform-icon.js](frontend/platform-icon.js)，需要额外配置项时检查 [platform-card.js](frontend/platform-card.js) 和 [connect.js](frontend/connect.js)，需要显示专属进度时检查 [task-list.js](frontend/task-list.js)。不要分别为侧栏和完整看板实现两套逻辑。

### 6. 调试、测试与交付

重新加载扩展，打开新的完整看板并连接平台。在看板开发者工具控制台执行 `const ht = await import("./backend/debug.js")`，通过 `await ht.platforms()` 确认代号。以下命令中的 `id` 代表已注册的平台代号字符串。

- 用 `await ht.inspect(id)` 只读诊断一轮。先看 `status` 和 `message`，再依次核对原始记录 `rows`、去重后的 `tasks` 和应用规则及手动标记后的 `pending`。诊断不会写入同步缓存。
- 用 `await ht.fields(id)` 和 `await ht.vars(id)` 核对规则字段，用 `await ht.describe(name)` 查变量含义。用 `await ht.compile(text)` 检查规则诊断和语法树。修改正式规则后刷新看板或重新打开侧栏。
- 实际点击刷新，用 `await ht.cache(id)` 核对保存的快照。对照官网检查课程、任务数量、标题、个人状态、截止时间和点击后的最终页面。分别验证完整看板和侧栏。

在仓库根目录的 `tests/` 下为新适配器增加 `<平台代号>.test.mjs`，必要时把脱敏样本放在 `tests/fixtures/`。覆盖完整列表、明确空列表、分页中断、登录失效、重复任务和链接回退。验证失败后旧任务仍在，成功空列表能清空旧任务。

改动同步行为时检查 `tests/sync.test.mjs`，改动分类时检查 `tests/task-rules.test.mjs`，改动调试输出或界面时分别检查 `tests/debug.test.mjs` 和 `tests/dashboard.test.mjs`。运行相关测试后再执行全套回归。交付时列出修改文件、权限变化、测试结果和仍需真实账号确认的事项，不在样本中保留账号、令牌或私人任务数据。

### 维护已有平台时的注意事项

学习通新增活动类型前先查[活动类型对照表](backend/adapters/chaoxing-activity-types.js)，确认去重、截止时间和个人提交状态后再启用同步。智慧树应先区分课程类型，各类型的状态码含义不同。PTA 的已结束标记不能单独证明用户主动交卷，调整默认分类时同时核对题目集状态和交卷提醒。

雨课堂章节作业从[雨课堂网页版](https://www.yuketang.cn/web)进入课程的「学习日志」，点击作业打开「学习空间」。使用当前站点下的 `/ai-workspace/lms-graph/{班级ID}/exercise/{章节条目ID}?is_chapter=1`。章节条目 ID 取自 `leaf.id`。旧版 `/v2/web/exercise/` 链接缺少这个编号，刷新前先打开该班级的学习日志。

接入参考见 [学习通网页版任务列表](https://github.com/Cooanyh/chaoxing-list) · [中国大学 MOOC 数据格式](https://github.com/zhihang64/studydash) · [长江雨课堂接口记录](https://github.com/linpigeon/UniversityTodos/blob/master/docs/ykt-api.md)。
