// 学习通课程活动列表 /v2/apis/active/student/activelist 的 activeType 对照表。
// 按编号查询，如 chaoxingActivityTypes[14]?.name。未收录的编号返回 undefined。
// 新增编号时先记录名称和依据。核对重复来源、截止时间和提交状态，补测试后再设 sync: true。
// sync 只控制课程活动列表。status 为 1 表示进行中，2 表示已结束，与个人提交状态无关。
export const chaoxingActivityTypes = {
  // 2026-12-23 实测，43 个班级共 116 条。行末为进行中 / 已结束的条数。
  2:  { name: "签到" },                          // 0 / 16
  4:  { name: "抢答" },                          // 0 / 21
  5:  { name: "主题讨论" },                      // 0 / 10
  11: { name: "选人" },                          // 0 / 8
  14: { name: "问卷", sync: true, checkSubmission: "survey" }, // 2 / 9
  // 35 的 isSpecialPersonalTask 可辅助区分个人任务（1）和分组任务（0）。
  35: { name: "分组任务或个人任务", sync: true, checkSubmission: "assignment" }, // 7 / 6
  42: { name: "随堂练习" },                      // 0 / 6
  43: { name: "投票" },                          // 0 / 3
  45: { name: "通知" },                          // 0 / 28

  // 已有适配，本次样本未出现。
  63: { name: "阅读任务", sync: true },
  82: { name: "分组讨论", sync: true },

  // 仅供排查的候选编号，来自现有测试（19）和第三方脚本，需用实际活动核实。
  // https://greasyfork.org/scripts/559587/code
  // https://github.com/Meterprete/Learning-pass-automatic-sign-in-system
  0:  { name: "签到" },
  6:  { name: "投票" },
  17: { name: "直播" },
  19: { name: "作业" }, // 作业列表单独同步，注意去重。
  23: { name: "评分或随堂练习" },
  47: { name: "作业" },
  64: { name: "笔记" }
};
