import { loadPlatformConfigs, savePlatformConfig } from "../backend/platforms.js";
import { httpsUrl, readLocalPlatformIcon, renderPlatformIcon } from "./platform-icon.js";

const form = document.getElementById("platform-form");
const save = document.getElementById("save-platform");
const message = document.getElementById("connect-message");
const entry = form.elements.entryUrl;
const login = form.elements.loginUrl;
const icon = form.elements.iconUrl;
const iconFile = form.elements.iconFile;
const iconFileMessage = document.getElementById("icon-file-message");
const removeIconFile = document.getElementById("remove-icon-file");
const iconPreview = document.getElementById("platform-icon-preview");
const permission = document.getElementById("site-permission");
const optionalRules = document.getElementById("optional-rules");
const selectorFields = [...form.querySelectorAll("[data-selector]")];
const editingId = new URLSearchParams(location.search).get("edit");
const editing = editingId !== null;
let iconDataUrl = "";

function updateIconPreview() {
  removeIconFile.hidden = !iconDataUrl;
  renderPlatformIcon(iconPreview, {
    iconDataUrl,
    iconUrl: icon.value.trim(),
    loginUrl: login.value.trim(),
    entryUrl: entry.value.trim()
  });
}

function setFormBusy(busy) {
  save.disabled = busy;
  iconFile.disabled = busy;
  removeIconFile.disabled = busy;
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

form.addEventListener("change", event => {
  if ([entry, login, icon].includes(event.target)) updateIconPreview();
});

form.addEventListener("invalid", event => {
  if (optionalRules.contains(event.target)) optionalRules.open = true;
}, true);

iconFile.addEventListener("change", async () => {
  const [file] = iconFile.files;
  if (!file) return;
  setFormBusy(true);
  iconFileMessage.textContent = "";
  try {
    iconDataUrl = await readLocalPlatformIcon(file);
    updateIconPreview();
    iconFileMessage.textContent = "已选用本地图片。";
  } catch {
    iconFileMessage.textContent = "无法读取这张图片，请重新选择。";
  } finally {
    iconFile.value = "";
    setFormBusy(false);
  }
});

removeIconFile.addEventListener("click", () => {
  iconDataUrl = "";
  iconFileMessage.textContent = "";
  updateIconPreview();
  iconFile.focus();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (save.disabled) return;
  const entryUrl = httpsUrl(entry.value.trim());
  const loginUrl = httpsUrl(login.value.trim());
  const iconUrl = httpsUrl(icon.value.trim());
  const name = form.elements.name.value.trim();
  const attribute = form.elements.taskIdAttribute;
  const attributeName = attribute.value.trim();
  form.elements.name.setCustomValidity(name ? "" : "请填写平台名称。");
  entry.setCustomValidity(entryUrl ? "" : "请输入完整的 HTTPS 任务列表地址。");
  login.setCustomValidity(login.value.trim() && !loginUrl ? "请输入完整的 HTTPS 登录地址。" : "");
  icon.setCustomValidity(icon.value.trim() && !iconUrl ? "请输入完整的 HTTPS 图片地址。" : "");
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

  setFormBusy(true);
  message.textContent = "";
  try {
    await savePlatformConfig({
      id: editingId ?? form.elements.id.value,
      name,
      entryUrl: entryUrl.href,
      loginUrl: loginUrl?.href || "",
      iconUrl: iconUrl?.href || "",
      iconDataUrl,
      kind: form.elements.kind.value,
      taskIdAttribute: attributeName,
      selectors
    }, editing);
    location.replace("dashboard.html#connections-title");
  } catch (error) {
    message.textContent = error.message || "无法保存平台，请重试。";
    setFormBusy(false);
  }
});

try {
  if (editing) {
    const config = (await loadPlatformConfigs()).find(item => item.id === editingId);
    if (!config) throw new Error("找不到该平台配置，请返回看板。");
    document.title = "编辑平台接入 · 课业待办";
    document.getElementById("connect-title").textContent = "编辑平台接入";
    document.getElementById("connect-intro").textContent = "更新平台信息、图标或任务读取规则。";
    save.textContent = "保存接入";
    for (const field of ["id", "name", "entryUrl", "loginUrl", "iconUrl", "kind", "taskIdAttribute"]) {
      form.elements[field].value = config[field] ?? "";
    }
    for (const field of selectorFields) field.value = config.selectors[field.name];
    optionalRules.open = [...optionalRules.querySelectorAll("input")].some(field => field.value);
    form.elements.id.readOnly = true;
    iconDataUrl = config.iconDataUrl ?? "";
    if (iconDataUrl) iconFileMessage.textContent = "已选用本地图片。";
    updatePermission();
    updateIconPreview();
  }
  setFormBusy(false);
} catch (error) {
  message.textContent = error.message;
}
