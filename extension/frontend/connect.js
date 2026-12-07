import { loadPlatformConfigs, savePlatformConfig } from "../backend/platforms.js";

const form = document.getElementById("platform-form");
const save = document.getElementById("save-platform");
const message = document.getElementById("connect-message");
const entry = form.elements.entryUrl;
const login = form.elements.loginUrl;
const permission = document.getElementById("site-permission");
const selectorFields = [...form.querySelectorAll("[data-selector]")];
const editingId = new URLSearchParams(location.search).get("edit");
const editing = editingId !== null;

function httpsUrl(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" && !/[*%]/.test(url.hostname) && !url.username && !url.password ? url : null;
}

function updatePermission() {
  const url = httpsUrl(entry.value.trim());
  permission.value = url ? url.origin + "/*" : "";
}

form.addEventListener("input", event => {
  event.target.setCustomValidity("");
  message.textContent = "";
  if (event.target === entry) updatePermission();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const entryUrl = httpsUrl(entry.value.trim());
  const loginUrl = httpsUrl(login.value.trim());
  const name = form.elements.name.value.trim();
  const attribute = form.elements.taskIdAttribute;
  const attributeName = attribute.value.trim();
  form.elements.name.setCustomValidity(name ? "" : "请填写平台名称。");
  entry.setCustomValidity(entryUrl ? "" : "请输入完整的 HTTPS 任务列表地址。");
  login.setCustomValidity(login.value.trim() && !loginUrl ? "请输入完整的 HTTPS 登录地址。" : "");
  attribute.setCustomValidity(attributeName && !/^[a-zA-Z_][\w.:-]*$/.test(attributeName)
    ? "请输入 HTML 属性名，例如 data-task-id。" : "");

  const fragment = document.createDocumentFragment();
  const selectors = {};
  for (const field of selectorFields) {
    const selector = field.value.trim();
    try {
      if (selector || field.required) fragment.querySelector(selector);
    } catch {
      field.setCustomValidity("请输入有效的 CSS 选择器，例如 .task-item。");
    }
    selectors[field.name] = selector;
  }
  if (!form.reportValidity()) return;

  save.disabled = true;
  message.textContent = "";
  try {
    await savePlatformConfig({
      id: editingId ?? form.elements.id.value,
      name,
      entryUrl: entryUrl.href,
      loginUrl: loginUrl?.href || "",
      kind: form.elements.kind.value,
      taskIdAttribute: attributeName,
      selectors
    }, editing);
    location.replace("dashboard.html#connections-title");
  } catch (error) {
    message.textContent = error.message || "无法保存平台，请重试。";
    save.disabled = false;
  }
});

try {
  if (editing) {
    const config = (await loadPlatformConfigs()).find(item => item.id === editingId);
    if (!config) throw new Error("找不到该平台配置，请返回看板。");
    document.title = "编辑平台接入 · 课业待办";
    document.getElementById("connect-title").textContent = "编辑平台接入";
    save.textContent = "保存接入";
    for (const field of ["id", "name", "entryUrl", "loginUrl", "kind", "taskIdAttribute"]) {
      form.elements[field].value = config[field];
    }
    for (const field of selectorFields) field.value = config.selectors[field.name];
    form.elements.id.readOnly = true;
    updatePermission();
  }
  save.disabled = false;
} catch (error) {
  message.textContent = error.message;
}
