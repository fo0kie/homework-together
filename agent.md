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

一次 inspect 只执行一轮读取。成功后查看 report.rows（适配器输出）、report.tasks（去重并计算默认分类）和 report.pending（应用用户规则和手动标记后的待办）。先检查 report.status 和 report.warnings，失败时没有待办统计。分享日志前请遮挡个人信息和成绩。

单独调用 await ht.read("pta")、await ht.tasks("pta") 或 await ht.pending("pta") 都会重新访问平台。后两者遇到读取失败会抛错。只查看最近缓存用 await ht.cache("pta")。

## 任务分类字段

在看板控制台导入调试模块后，可按平台查看分类字段清单和缓存样本。字段清单来自 `extension/backend/task-fields.js`，列出的是适配器支持的字段，不保证每条任务都有值。

```js
await ht.vars()                  // 所有平台，通用变量只列一次
await ht.vars("pta")             // common 和 pta 两组
await ht.describe("pta_scoreRate")
await ht.describe("kind")        // values 中列出任务类型
console.table(await ht.fields("pta"))
const snapshot = await ht.cache("pta")
console.table(snapshot?.tasks.map(t => ({ title: t.title, defaultStatus: t.defaultStatus, ...t.facts })))
```

vars 和 describe 返回可直接展开的对象。两者只需读取本地平台配置，不依赖网站授权或已同步的任务。describe 使用规则变量名，例如 pta_score，不加 facts. 前缀。source 区分 raw（平台字段）、normalized（标准化字段）和 derived（计算字段）。nullable 表示字段是否可能缺失，example 是示例数据，values 只列已知的枚举含义。

通用字段为平台、标题、课程、类型、默认状态、截止时间、截止提示和平台截止标记。快照保留适配器提供的基础状态，不写入规则执行结果。用户规则中的 `defaultStatus` 是本轮内置分类结果。旧快照仍可用原有 `status`，下一次成功同步后才有新增字段。

| 平台 | facts 中可用的信息 | 使用限制 |
| --- | --- | --- |
| 学习通 chaoxing | 状态原文、归档、活动类型及全班状态、问卷已答、参与状态、提交记录数、个人及小组提交时间 | 活动进行中不代表个人未交。仅限当前同步的活动类型。 |
| 中国大学 MOOC icourse163 | 个人得分、尝试次数 | 零分有效，未提供满分时无法计算得分率。 |
| 雨课堂 yuketang | 活动类型、已完成数、进度总数 | 同名章节无法唯一关联时缺少进度。完成数不等于正确题数。 |
| 头歌 educoder | 按钮文本、任务类型、班级阶段、个人完成码 | 分组独立列表的完成码来自个人未交标记。 |
| 智慧树 zhihuishu | 翻转课的考试参与和补考标记、智慧课程的状态与提交模式、AI 智课的完成评分回复重做标记、共享课的退回互评和考试模式等 | 先按 zhihuishu_courseType 区分 flip、smart、agent、shared，状态码含义各不相同。 |
| PTA pta | 答题状态、开考、结束或交卷、手动交卷提示、题数、得分、满分、题目集关闭和个人截止时间 | 读取所有题目集，由适配器跳过已关闭项。pta_ended 包含自然结束，不能据此断定主动交卷。 |

平台特有分类字段使用 `facts.<平台代号>_<字段名>`，例如 `facts.pta_score` 和 `facts.icourse163_score`。通用字段保持原名，旧缓存下次成功同步后更新。

facts 只收录字段清单允许的标量。缺失值不等同于零或否。时间戳使用毫秒。比例、距截止时间和逾期天数应在匹配时计算。平台截止标记仅表示读取到截止提示，实际逾期判断还要考虑截止时间。自定义平台可保留选择器读取的状态原文。

## 任务分类规则

在 [user.ht](extension/backend/user.ht) 写用户规则，保存后刷新看板或重新打开侧栏。每个页面只加载并编译一次。每轮分类先对每条任务执行一次 [builtin.ht](extension/backend/builtin.ht)，生成当前默认状态。有效的手动标记优先，否则按顺序执行 user.ht。第一条 return 结束用户规则。未命中或执行 `return default` 时直接复用本轮默认结果。内置规则里的 `return default` 沿用适配器提供的状态。

```python
# 手动交卷的例外要放在前面
if platform == "pta":
    if pta_requiresSubmit:
        return todo
    elif pta_answerRate == 100:
        if pta_scoreRate == 100:
            return done
        else:
            return unknown

if kind in ["homework", "quiz"] and "选做" in title:
    return hide
```

- 用空格缩进，建议每层 4 个空格。每行一条语句，支持空行、行尾注释、单双引号、数字、布尔值 True/False（也接受小写）。不支持变量赋值、循环、函数调用和任意脚本。
- 支持嵌套 if / elif / else。条件支持括号、比较符 `== != < <= > >=`、`in` 和 `not in`（字符串包含或字面量列表）、`is None` 和 `is not None`。逻辑运算优先级从高到低为 not、and、or，支持短路。每次比较仅使用一个比较符，范围用 and 组合。
- `console.table(await ht.fields("pta"))` 的 name 是规则中的字段名，key 是数据路径。直接写 `pta_score`，不要加 `facts.`。平台专属字段在其他平台上为未知。建议先限定平台，特别是判断缺失值时。
- 缺失字段和空文本视为未知。普通比较遇到未知值时结果仍是未知，not 也不会让它变真。if 只在结果为真时进入对应分支。零分和 False 均有效。时间戳用毫秒。
- `pta_answerRate`、`pta_scoreRate`、`yuketang_completionRate` 用百分数，满分写 100。分子缺失或分母无效时比例未知。`overdue` 根据精确截止时间或已截止提示判断。`overdueDays` 和 `remainingHours` 分别只在已逾期和未逾期时按精确截止时间计算，保留小数。倒计时估算不参与这两项。
- 动作为 `todo`（待完成）、`unknown`（待确认）、`done`（已完成）、`submitted`（已提交）、`hide`（隐藏）、`default`（采用默认分类）。逾期随时间判断。已完成和隐藏均不进入待办统计。规则仅作用于同步到缓存的任务，不改写原始快照。
- 文件出现 Error 时整份文件不执行，另一份仍可用。两份都不可用时沿用适配器返回的状态。控制台显示文件名、行列和错误码。E001 字段不存在，E002 类型错误，E003 语法错误。每次报告首个阻断错误。
- Warning 不阻止执行。W001 提示重复条件或简单范围遮蔽，W002 提示不可达代码，W003 提示平台冲突，W004 提示矛盾条件，W005 提示百分比越界。静态检查仅覆盖可直接识别的模式，不保证发现所有冲突。

### PTA 默认分类

PTA 同步仅保留题数、分数和开考标记等信息，基础状态为待确认。看板和调试模块在分类时共用同一入口。修改规则后刷新看板就能用已有信息重算，不需要重新访问 PTA。旧缓存缺少开考标记时沿用原状态；内置规则不可用时新读取的 PTA 任务保留为待确认。

PTA 的已结束和已交卷都沿用 submitted，优先于手动交卷提醒。提醒和明确未开考都返回 todo。总题数有效时，未答完返回 todo，全部作答且实际满分大于零、得分等于满分时返回 done，其余返回 unknown。适配器直接跳过已关闭题目集，个人截止时间和统一关闭时间取较早者。

### 控制台试编译

```js
const ht = await import("./backend/debug.js")
const program = await ht.compile(`if platform == "pta" and pta_score >= 60:
    return done
return unknown`)
console.table(program.diagnostics)
console.log(program.ast)
program.run?.({ platform: "pta", facts: { pta_score: 75 } })
```

试编译只执行传入的文本，不读写正式规则，也不调用网站。run 返回命中的文件与行号、动作，未执行 return 时返回 undefined。试编译用户规则时，可将 `await ht.tasks("pta")` 返回的单条任务传给 run，其中包含当前内置默认状态。`ht.cache("pta")` 只返回原始同步快照，`ht.pending("pta")` 与看板采用相同的分类判断。

### 从文本到执行

1. [rule-parser.js](extension/backend/rule-parser.js) 把每行拆为带行列的词元，按缩进和表达式优先级生成抽象语法树。每组 if 和其 elif、else 共享一个分支列表。
2. [rule-compiler.js](extension/backend/rule-compiler.js) 绑定字段，检查类型和分支覆盖。将每个条件和代码块编译成可复用的函数，不使用 eval 或 Python 运行环境。
3. [task-rules.js](extension/backend/task-rules.js) 加载两个文件并复用编译结果。执行时按顺序检查任务，一旦遇到返回值就停止，再交给现有看板计算展示状态。
