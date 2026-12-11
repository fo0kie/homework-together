import { loadPlatformDetails, savePlatformConfig, savePlatformProfile } from "../backend/platforms.js";
import { platformCardView } from "./platform-card.js";
import { httpsUrl, readLocalPlatformIcon, renderPlatformIcon } from "./platform-icon.js";

const form = document.getElementById("platform-form");
const save = document.getElementById("save-platform");
const message = document.getElementById("connect-message");
const nameField = form.elements.name;
const entry = form.elements.entryUrl;
const login = form.elements.loginUrl;
const icon = form.elements.iconUrl;
const iconFile = form.elements.iconFile;
const iconFileMessage = document.getElementById("icon-file-message");
const removeIconFile = document.getElementById("remove-icon-file");
const iconPreview = document.getElementById("platform-icon-preview");
const heroIcon = document.getElementById("connect-hero-icon");
const heroTitle = document.getElementById("connect-title");
const siteLink = document.getElementById("connect-site");
const previewName = document.getElementById("preview-name");
const previewFilterName = document.getElementById("preview-filter-name");
const reset = document.getElementById("reset-platform");
const permission = document.getElementById("site-permission");
const optionalRules = document.getElementById("optional-rules");
const selectorFields = [...form.querySelectorAll("[data-selector]")];
const editingId = new URLSearchParams(location.search).get("edit");
const editing = editingId !== null;
let iconDataUrl = "";
let builtIn = false;
let platformName = "";
let defaultName = "";
let iconPreviewTimer;

function updateIconPreview() {
  removeIconFile.hidden = !iconDataUrl && (!editing || !icon.value.trim());
  removeIconFile.textContent = iconDataUrl ? "移除本地图标" : "清除图标";
  const options = {
    iconDataUrl,
    iconUrl: icon.value.trim(),
    loginUrl: builtIn ? "" : login.value.trim(),
    entryUrl: builtIn ? "" : entry.value.trim()
  };
  renderPlatformIcon(iconPreview, options);
  if (editing) renderPlatformIcon(heroIcon, options);
}

function updateEditPreview() {
  const name = nameField.value.trim() || defaultName || platformName;
  heroTitle.textContent = previewName.textContent = previewFilterName.textContent = name;
  const site = httpsUrl(login.value.trim()) ?? httpsUrl(entry.value.trim());
  if (site) siteLink.href = site.href;
  siteLink.hidden = !site;
}

function showPreviewCard(config) {
  const card = document.querySelector(".connect-preview-card");
  const view = platformCardView(config.state);
  card.dataset.platform = config.id;
  card.classList.toggle("source-warning", Boolean(view.warning || view.courseTasksWarning));
  const state = document.getElementById("preview-state");
  state.classList.add(view.status);
  state.textContent = view.statusLabel;
  document.getElementById("preview-site-label").textContent = view.siteLabel;
  for (const [id, text] of [
    ["preview-detail", view.detail],
    ["preview-warning", view.warning],
    ["preview-course-tasks-warning", view.courseTasksWarning]
  ]) {
    const element = document.getElementById(id);
    element.textContent = text || "";
    element.hidden = !text;
  }
  const viewport = card.parentElement;
  const fitCard = () => {
    const { width, height } = getComputedStyle(card);
    const scale = Math.min(1, viewport.getBoundingClientRect().width / parseFloat(width));
    card.style.setProperty("--preview-scale", scale);
    viewport.style.height = `${parseFloat(height) * scale}px`;
  };
  new ResizeObserver(fitCard).observe(card);
  window.addEventListener("resize", fitCard);
}

function updateResetButton() {
  reset.disabled = save.disabled || (nameField.value.trim() === defaultName && !icon.value.trim() && !iconDataUrl);
}

function setFormBusy(busy) {
  save.disabled = busy;
  iconFile.disabled = busy;
  removeIconFile.disabled = busy;
  if (builtIn) updateResetButton();
}

function updatePermission() {
  const url = httpsUrl(entry.value.trim());
  permission.value = url ? url.origin + "/*" : "";
}

form.addEventListener("input", event => {
  event.target.setCustomValidity("");
  message.textContent = "";
  if (event.target === entry) updatePermission();
  if (!editing) return;
  if ([nameField, entry, login].includes(event.target)) updateEditPreview();
  if (event.target === icon) {
    clearTimeout(iconPreviewTimer);
    iconPreviewTimer = setTimeout(updateIconPreview, 300);
  }
  if (builtIn) updateResetButton();
});

form.addEventListener("change", event => {
  if ([entry, login, icon].includes(event.target)) {
    clearTimeout(iconPreviewTimer);
    updateIconPreview();
  }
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
  if (iconDataUrl) {
    iconDataUrl = "";
  } else {
    icon.value = "";
    icon.setCustomValidity("");
  }
  iconFileMessage.textContent = "";
  updateIconPreview();
  if (builtIn) updateResetButton();
  (removeIconFile.hidden ? iconFile : removeIconFile).focus();
});

reset.addEventListener("click", () => {
  nameField.value = defaultName;
  nameField.setCustomValidity("");
  icon.value = "";
  icon.setCustomValidity("");
  iconDataUrl = "";
  iconFileMessage.textContent = "";
  updateEditPreview();
  updateIconPreview();
  updateResetButton();
  message.classList.add("is-success");
  message.textContent = "已恢复默认信息，保存后生效。";
  save.focus();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (save.disabled) return;
  const entryUrl = httpsUrl(entry.value.trim());
  const loginUrl = httpsUrl(login.value.trim());
  const iconUrl = httpsUrl(icon.value.trim());
  const name = nameField.value.trim();
  const attribute = form.elements.taskIdAttribute;
  const attributeName = attribute.value.trim();
  nameField.setCustomValidity(name ? "" : "请填写平台名称。");
  entry.setCustomValidity(entryUrl ? "" : "请输入完整的 HTTPS 任务列表地址。");
  login.setCustomValidity(login.value.trim() && !loginUrl ? "请输入完整的 HTTPS 登录地址。" : "");
  icon.setCustomValidity(icon.value.trim() && !iconUrl ? "请输入完整的 HTTPS 图片地址。" : "");
  attribute.setCustomValidity(attributeName && !/^[a-zA-Z_][\w.:-]*$/.test(attributeName)
    ? "请输入 HTML 属性名，例如 data-task-id。" : "");

  const fragment = document.createDocumentFragment();
  const selectors = {};
  for (const field of builtIn ? [] : selectorFields) {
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
  message.classList.remove("is-success");
  message.textContent = "";
  try {
    const profile = { name, iconUrl: iconUrl?.href || "", iconDataUrl };
    if (builtIn) {
      await savePlatformProfile(editingId, profile);
    } else {
      await savePlatformConfig({
        id: editingId ?? form.elements.id.value,
        ...profile,
        entryUrl: entryUrl.href,
        loginUrl: loginUrl?.href || "",
        kind: form.elements.kind.value,
        taskIdAttribute: attributeName,
        selectors
      }, editing);
    }
    location.replace("dashboard.html#connections-title");
  } catch (error) {
    message.textContent = error.message || "无法保存平台，请重试。";
    setFormBusy(false);
  }
});

try {
  if (editing) {
    const config = await loadPlatformDetails(editingId);
    if (!config) throw new Error("找不到该平台配置，请返回看板。");
    builtIn = !config.configured;
    platformName = config.name;
    defaultName = config.defaultName || "";
    document.title = `${config.name} · 编辑平台`;
    document.body.classList.add("connect-edit");
    document.getElementById("connect-intro").textContent = builtIn
      ? "自定义看板上的名称和图标，查看平台连接信息。"
      : "编辑看板上的显示样式、平台入口和任务读取规则。";
    const kind = document.getElementById("connect-kind");
    kind.textContent = `${builtIn ? "内置平台" : "自定义平台"} · ${config.id}`;
    kind.hidden = false;
    save.textContent = "保存修改";
    for (const field of ["id", "name", "entryUrl", "loginUrl", "iconUrl", "kind", "taskIdAttribute"]) {
      if (config[field] !== undefined) form.elements[field].value = config[field];
    }
    const iconPicker = iconPreview.closest(".connect-icon-picker");
    document.getElementById("appearance-fields").append(nameField.closest("label"), iconPicker);
    document.getElementById("preview-card-heading").prepend(iconPreview);
    showPreviewCard(config);
    document.getElementById("platform-appearance").hidden = false;
    document.getElementById("platform-name-label").textContent = "显示名称";
    icon.placeholder = "或粘贴 HTTPS 图片链接（选填）";
    iconPicker.querySelector(".connect-icon-fields").insertBefore(document.getElementById("icon-help"), iconFileMessage);
    form.elements.id.closest("label").after(permission.closest("label"));
    document.getElementById("id-help").textContent = "平台标识用于关联已同步的任务。";
    document.getElementById("platform-info-title").textContent = "连接与权限详情";
    document.getElementById("platform-info-icon").setAttribute("hidden", "");
    document.getElementById("platform-connection-icon").removeAttribute("hidden");
    const connectionDescription = document.getElementById("platform-info-description");
    connectionDescription.textContent = builtIn
      ? "查看内置平台的入口地址与授权范围"
      : "修改平台入口地址并查看所需的站点权限";
    connectionDescription.hidden = false;
    if (builtIn) {
      const rules = document.getElementById("task-rules");
      rules.hidden = rules.querySelector("fieldset").disabled = true;
      document.getElementById("connect-help").hidden = true;
      entry.readOnly = login.readOnly = true;
      reset.hidden = false;
      document.getElementById("icon-help").textContent = "优先使用本地图片，其次使用图片链接。两项都留空时使用内置图标。";
      const glyph = iconPreview.querySelector(`path[data-platform="${config.id}"]`);
      if (glyph) {
        iconPreview.querySelector("path:not([data-platform])").setAttribute("hidden", "");
        glyph.removeAttribute("hidden");
      }
    } else {
      for (const field of selectorFields) field.value = config.selectors[field.name] ?? "";
      optionalRules.open = [...optionalRules.querySelectorAll("input")].some(field => field.value);
    }
    heroIcon.append(iconPreview.querySelector(".icon").cloneNode(true));
    heroIcon.hidden = false;
    form.elements.id.readOnly = true;
    iconDataUrl = config.iconDataUrl ?? "";
    if (iconDataUrl) iconFileMessage.textContent = "已选用本地图片。";
    permission.value = config.origins.join("，");
    updateEditPreview();
    updateIconPreview();
  }
  setFormBusy(false);
} catch (error) {
  message.textContent = error.message;
}
