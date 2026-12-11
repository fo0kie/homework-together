const dateOptions = {
  timeZone: "Asia/Shanghai", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
};
const dateTime = new Intl.DateTimeFormat("zh-CN", dateOptions);
const fullDateTime = new Intl.DateTimeFormat("zh-CN", { ...dateOptions, year: "numeric" });
const year = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric" });

export function formatDate(time) {
  const formatter = year.format(time) === year.format(Date.now()) ? dateTime : fullDateTime;
  return formatter.format(time);
}

const statusLabels = {
  ok: "已同步",
  waiting: "等待同步",
  not_connected: "未连接",
  login_required: "需要登录",
  partial: "数据不完整",
  error: "同步失败",
  refreshing: "同步中"
};

const warnings = {
  login_required: "请在官网登录后刷新状态。",
  partial: "平台只返回了部分数据，请刷新状态。",
  error: "同步未完成，请刷新状态。"
};

export function platformCardView({ connected, snapshot, refreshing }) {
  const status = refreshing ? "refreshing" : !connected ? "not_connected" : snapshot?.status || "waiting";
  const time = snapshot?.lastSuccessAt ? formatDate(snapshot.lastSuccessAt) : "";
  const detail = time ? "上次成功 " + time +
    (["ok", "refreshing"].includes(status) ? "" : " · 显示旧数据") :
    status === "waiting" ? "在官网完成登录后，返回这里刷新。" :
    status === "not_connected" ? "连接后可读取该站任务。" : "";
  return {
    status,
    statusLabel: statusLabels[status],
    detail,
    warning: warnings[status] ? snapshot?.message || warnings[status] : "",
    courseTasksWarning: refreshing ? "" : snapshot?.courseTasksMessage,
    siteLabel: status === "not_connected" ? "连接" : status === "login_required" ? "重新登录" : "打开官网"
  };
}
