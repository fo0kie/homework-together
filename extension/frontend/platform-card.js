import { rainRegions } from "../backend/platforms.js";
import { make, icon } from "./ui.js";
import { platformIcon } from "./platform-icon.js";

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

export function platformCardView({ connected, snapshot, refreshing, needsCourseTaskAccess }) {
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
    warning: connected && status === "not_connected" ? "缺少站点权限，请在浏览器的扩展管理页恢复权限后重试。" :
      warnings[status] ? snapshot?.message || warnings[status] : "",
    courseTasksWarning: refreshing ? "" : needsCourseTaskAccess ? "尚未授权课程任务，请在平台管理中补全授权。" : snapshot?.courseTasksMessage,
    siteLabel: status === "not_connected" ? "连接" : status === "login_required" ? "重新登录" : "打开官网"
  };
}

function rainSettings({ region, schoolId, busy }, preview) {
  const settings = make("div", null, "rain");
  const selector = make("select");
  selector.setAttribute("aria-label", "雨课堂版本");
  for (const [id, item] of Object.entries(rainRegions)) {
    selector.add(new Option(id === "standard" ? "标准雨课堂" : item.name, id));
  }
  selector.value = region;
  selector.disabled = busy;

  const school = make("details");
  const fields = make(preview ? "div" : "form", null, "school-fields");
  const input = make("input");
  input.inputMode = "numeric";
  input.pattern = "[1-9][0-9]*";
  input.title = "学校 ID 应填写正整数";
  input.placeholder = "选填";
  input.value = schoolId || "";
  input.setAttribute("aria-label", "雨课堂学校 ID");
  input.disabled = busy;
  const save = make("button", "保存", "link");
  save.type = preview ? "button" : "submit";
  save.disabled = busy;
  fields.append(input, save);
  school.append(make("summary", "学校 ID"), fields, make("small", "课程链接中的 university_id"));
  settings.append(selector, school);
  return settings;
}

export function platformCard(platform, state, preview = false) {
  const { id, name } = platform;
  const { connected, refreshing, busy, needsCourseTaskAccess, disconnecting } = state;
  const view = platformCardView(state);
  const card = make("article", null, "platform-card");
  card.dataset.platform = id;
  card.inert = preview;

  function action(key, label, className, disabled = busy) {
    const button = make("button", label, className);
    button.type = "button";
    button.disabled = disabled;
    button.dataset.act = key;
    return button;
  }
  const edit = action("edit", null, "identity");
  edit.title = "编辑平台名称、图标与配置";
  edit.append(platformIcon(platform), make("span", name), icon("right"));
  card.append(edit, make("div", view.statusLabel, "meta " + view.status + (view.warning ? " warning" : "")));
  if (view.detail) card.append(make("p", view.detail, "note"));
  for (const warning of [view.warning, view.courseTasksWarning]) {
    if (warning) card.append(make("p", warning, "warning"));
  }
  if (needsCourseTaskAccess) {
    card.append(action("access", "补全授权", "link"));
  }
  if (id === "yuketang") card.append(rainSettings(state, preview));

  const controls = make("div", null, "controls");
  const site = connected && view.status !== "login_required";
  const open = action("connect", view.siteLabel + (site ? " ↗" : ""), site ? "site" : "");
  open.setAttribute("aria-label", view.siteLabel + name);
  const refresh = action("refresh", refreshing ? "刷新中" : "刷新状态", refreshing ? "busy" : "", !connected || busy);
  refresh.prepend(icon("sync"));
  refresh.setAttribute("aria-label", "刷新" + name + "状态");
  const disconnect = action("disconnect", disconnecting ? "断开中…" : "断开连接", "", !connected || busy);
  disconnect.setAttribute("aria-label", "断开" + name + "的扩展连接");
  controls.append(open, refresh, disconnect);
  card.append(controls);
  return card;
}
