import { chaoxingActivityTypes } from "./adapters/chaoxing-activity-types.js";

function field(label, type, description, example, values) {
  return { label, type, description, example, ...(values && { values }) };
}

const common = {
  platform: field("平台", "text", "来源平台的英文代号，包含用户接入的自定义平台。", "pta"),
  title: field("任务名称", "text", "看板中显示的任务标题。", "线性结构练习"),
  course: field("课程", "text", "看板使用的课程名称。PTA 缺少课程名称时使用来源用户组。", "数据结构"),
  kind: field("任务类型", "text", "插件统一的任务类别。", "homework", {
    homework: "作业", quiz: "测验", exam: "考试", peer_review: "互评", course_task: "课程任务"
  }),
  defaultStatus: field("默认状态", "text", "应用用户规则和手动标记之前的任务状态。", "todo", {
    todo: "待完成", unknown: "待确认", done: "已完成", submitted: "已提交", needs_action: "待处理", archived: "已归档"
  }),
  dueAt: field("截止时间", "timestamp", "任务的精确截止时间。只有倒计时时可能缺失。", 1798686600000),
  deadlineText: field("截止提示", "text", "平台提供的截止提示或剩余时间文本。", "已截止"),
  expired: field("平台截止标记", "boolean", "是否识别到明确的截止提示。判断当前是否逾期请用 overdue。", false)
};
const rawStatus = field("状态原文", "text", "平台显示的状态或操作按钮文字，含义取决于具体平台。", "进行中");
const score = field("个人得分", "number", "平台返回的个人实际成绩。未取得成绩时缺失，零分仍有效。", 75);

// Only these scalar fields may enter the classification facts in local snapshots.
const byPlatform = {
  chaoxing: {
    rawStatus,
    activityType: field("活动类型编号", "number", "学习通课程活动类别，仅列出当前同步的类型。", 14,
      Object.fromEntries(Object.entries(chaoxingActivityTypes).filter(([, item]) => item.sync).map(([id, item]) => [id, item.name]))),
    activityStatus: field("全班活动状态", "number", "全班共享的活动阶段，不能用来确认个人提交。", 1, { 1: "进行中", 2: "已结束" }),
    isAnswered: field("问卷已答", "boolean", "个人是否回答过该问卷。查询失败时缺失。", false),
    attendanceStatus: field("个人参与状态", "number", "个人任务的参与状态码，需结合提交记录或提交时间判断。", 3),
    commitCount: field("提交记录数", "number", "任务详情中的个人提交记录数量，撤回后仍可能存在记录。", 1),
    submittedAt: field("个人提交时间", "timestamp", "个人参与记录中的提交时间。", 1798686600000),
    groupSubmittedAt: field("小组提交时间", "timestamp", "小组任务记录中的提交时间。", 1798686600000),
    archived: field("已归档", "boolean", "作业详情是否明确提示课程已归档且作业无法查看。", true)
  },
  icourse163: {
    score,
    attempts: field("已尝试次数", "number", "本次任务已使用的尝试次数。可在尚无成绩时辅助判断是否提交。", 1)
  },
  yuketang: {
    activityType: field("活动类型编号", "number", "雨课堂活动所属的任务渠道。", 19, { 5: "试卷", 19: "章节练习" }),
    completedCount: field("已完成数", "number", "章节进度中的已完成数量，不代表正确题数。", 4),
    totalCount: field("进度总数", "number", "与任务唯一匹配的章节进度总量。", 5)
  },
  educoder: {
    rawStatus,
    stageType: field("教学计划任务类型", "text", "头歌教学计划中任务的原始类别。", "GroupHomework", {
      NormalHomework: "普通作业", GroupHomework: "分组作业", PracticeHomework: "实训作业", HackHomework: "编程作业", Exercise: "试卷"
    }),
    phase: field("班级阶段", "text", "班级共享的任务阶段，个人完成情况请看 educoder_finishCode。", "in_progress"),
    finishCode: field("个人完成状态码", "number", "个人完成标记，独立分组作业由未交标记转换。", 1,
      { 0: "待完成", 1: "已完成", 2: "按待完成处理" })
  },
  zhihuishu: {
    courseType: field("课程来源", "text", "区分智慧树不同课程系统，解读状态码前应先判断此字段。", "flip",
      { flip: "翻转课", smart: "智慧课程", agent: "AI 智课", shared: "共享课" }),
    statusCode: field("课程内状态码", "number", "翻转课、智慧课程和共享课的状态编号。同一编号在不同课程系统中含义可能不同。", 4),
    activityType: field("活动类型编号", "number", "智慧课程或 AI 智课的任务类别，需结合课程来源判断。", 2),
    examDateStatus: field("考试时间状态", "number", "翻转课考试所处的时间阶段。", 3, { 3: "已结束" }),
    submitOption: field("提交方式", "number", "翻转课考试的提交方式编号。", 1, { 1: "线上" }),
    inExam: field("已参加考试", "boolean", "翻转课个人是否参加了考试。", true),
    makeUp: field("补考", "boolean", "翻转课考试是否属于补考。", false),
    isEndSubmit: field("截止提交标记", "boolean", "翻转课作业的截止提交标记，具体含义待确认。", false),
    submitMode: field("智慧课程提交模式", "number", "智慧课程作业的提交模式编号，具体含义待确认。", 2),
    withoutQFlag: field("无题目标记", "boolean", "智慧课程作业是否被平台标记为无题目。", true),
    isCompleted: field("已完成", "boolean", "AI 智课的个人任务完成标记。讨论任务请看 zhihuishu_isUserReplied。", true),
    isScored: field("已评分", "boolean", "AI 智课是否已对任务评分。", false),
    isUserReplied: field("已回复讨论", "boolean", "本人是否回复过 AI 智课讨论。", true),
    isRedo: field("需重做", "boolean", "AI 智课是否要求重新完成任务。", false),
    flag: field("共享课列表分组", "number", "任务所在的共享课列表。", 1, { 1: "待提交", 2: "已提交" }),
    courseState: field("共享课课程状态", "number", "共享课的课程状态，辅助判断待提交作业是否已截止。", 1),
    backStatus: field("退回状态", "number", "共享课任务是否被退回的状态码。", 1, { 1: "已退回" }),
    reviewType: field("互评类型", "number", "共享课评阅类型，需结合任务状态判断是否待互评。", 1),
    examMode: field("考试模式", "text", "共享课考试的组织方式。", "online", { online: "线上", offline: "线下" }),
    meetCourseType: field("见面课类型", "number", "共享课的见面课类型标记，辅助识别测验。", 1),
    cpOrderNumber: field("章节序号", "text", "共享课任务所属章节的编号或名称。", "第3章")
  },
  pta: {
    rawStatus: field("状态原文", "text", "概览页答题状态，缺少时使用题目集列表中的状态。", "答题中"),
    started: field("已开考", "boolean", "题目集是否已开考。列表未明确标注时缺失。", true),
    ended: field("已结束或交卷", "boolean", "答题是否已结束，包括自然结束和主动交卷。", false),
    requiresSubmit: field("手动交卷提示", "boolean", "概览页是否出现明确要求手动交卷的提示。", false),
    answeredCount: field("已答题数", "number", "各题型已作答的题目总数，不代表通过题数。", 4),
    totalCount: field("总题数", "number", "题目集中各题型的题目总数。", 5),
    score,
    maxScore: field("满分", "number", "得分详情中列出的实际试卷总分。", 85),
    closesAt: field("题目集关闭时间", "timestamp", "列表标注的题目集统一关闭时间。", 1798686600000),
    personalDueAt: field("个人截止时间", "timestamp", "概览中当前用户的答题结束时间，可能早于题目集关闭时间。", 1798683000000)
  }
};

export const fieldPlatforms = Object.keys(byPlatform);

function schema(platform) {
  return Object.hasOwn(byPlatform, platform) ? byPlatform[platform] : { rawStatus };
}

function factKey(platform, key) {
  return platform + "_" + key;
}

export function taskFields(platform) {
  const fields = Object.entries(common).map(([key, info]) => ({ key, ...info, source: "normalized", nullable: key === "dueAt" || key === "deadlineText" }));
  for (const [key, info] of Object.entries(schema(platform))) {
    fields.push({ key: "facts." + factKey(platform, key), ...info, source: "raw", nullable: true });
  }
  return fields;
}

export function pickTaskFacts(platform, row) {
  const facts = {};
  for (const [key, { type }] of Object.entries(schema(platform))) {
    const value = row[key];
    if (value == null || (typeof value === "string" && !value.trim())) continue;
    if (type === "boolean") {
      if ([true, 1, "1"].includes(value)) facts[key] = true;
      if ([false, 0, "0"].includes(value)) facts[key] = false;
    } else if (typeof value === "string" || Number.isFinite(value)) {
      if (type === "text") facts[key] = String(value).trim();
      else if (Number.isFinite(Number(value))) facts[key] = Number(value);
    }
  }
  return facts;
}

export function taskFacts(platform, row) {
  const entries = Object.entries(pickTaskFacts(platform, row));
  return Object.fromEntries(entries.map(([key, value]) => [factKey(platform, key), value]));
}
