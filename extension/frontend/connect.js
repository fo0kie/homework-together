import { savePlatformConfig, savePlatformProfile } from "../backend/platforms.js";
import { platformCard } from "./platform-card.js";
import { httpsUrl, readLocalPlatformIcon, platformIcon } from "./platform-icon.js";
import { $, make, showDialog } from "./ui.js";

// Keep existing bookmarks to the standalone editor working.
if (location.pathname === "/connect.html") {
  location.replace("dashboard.html" + location.search + "#connect");
}

export function editPlatform(config, state, onSaved) {
  const editingId = config?.id;
  const editing = Boolean(config);
  const builtIn = editing && !config.configured;
  const form = $("editor-template").content.firstElementChild.cloneNode(true);
  showDialog(editing ? "编辑平台" : "接入新平台", form);
  const dialog = $("dialog");
  dialog.className = "editor";
  const save = $("save-platform");
  const message = $("connect-message");
  const nameField = form.elements.name;
  const entry = form.elements.entryUrl;
  const login = form.elements.loginUrl;
  const icon = form.elements.iconUrl;
  const iconFile = form.elements.iconFile;
  const iconFileMessage = $("icon-file-message");
  const removeIconFile = $("remove-icon-file");
  const siteLink = $("connect-site");
  const reset = $("reset-platform");
  const permission = $("site-permission");
  const optionalRules = $("optional-rules");
  const selectorFields = [...form.querySelectorAll("[data-selector]")];
  const sample = $("sampleCard");
  const nav = $("sampleNav");
  const defaultName = config?.defaultName || config?.name || "新平台";
  let iconDataUrl = config?.iconDataUrl || "";
  let iconPreviewTimer;

  if (editing) {
    save.textContent = "保存修改";
    for (const field of ["id", "name", "entryUrl", "loginUrl", "iconUrl", "kind", "taskIdAttribute"]) {
      if (config[field] != null) form.elements[field].value = config[field];
    }
    form.elements.id.readOnly = true;
    for (const field of selectorFields) field.value = config.selectors?.[field.name] ?? "";
    optionalRules.open = [...optionalRules.querySelectorAll("input")].some(field => field.value);
  }
  $("task-rules").hidden = $("task-rules").disabled = builtIn;
  entry.readOnly = login.readOnly = builtIn;
  reset.hidden = !builtIn;
  $("cancel").onclick = () => dialog.close();
  dialog.addEventListener("close", () => clearTimeout(iconPreviewTimer), { once: true });
  const template = $("template-preview");
  template.ontoggle = async () => {
    const code = template.querySelector("pre");
    if (!template.open || code.textContent) return;
    try {
      code.textContent = await (await fetch(template.querySelector("a").href)).text();
    } catch {
      code.textContent = "无法载入模板，请在新标签页打开。";
    }
  };

  function updatePreview() {
    const draft = {
      id: editingId, configured: !builtIn, name: nameField.value.trim() || defaultName,
      iconDataUrl, iconUrl: icon.value.trim(), loginUrl: login.value.trim(), entryUrl: entry.value.trim()
    };
    const site = httpsUrl(draft.loginUrl) ?? httpsUrl(draft.entryUrl);
    siteLink.hidden = !editing || !site;
    if (site) siteLink.href = site.href;
    const card = platformCard(draft, state, true);
    card.querySelector(".brand-icon").id = "platform-icon-preview";
    sample.replaceChildren(card);
    nav.replaceChildren(platformIcon(draft), make("span", draft.name));
    removeIconFile.hidden = !iconDataUrl && !draft.iconUrl;
    removeIconFile.textContent = iconDataUrl ? "移除本地图标" : "清除图标链接";
    reset.disabled = save.disabled || (draft.name === defaultName && !draft.iconUrl && !iconDataUrl);
  }

  function setFormBusy(busy) {
    save.disabled = iconFile.disabled = removeIconFile.disabled = busy;
    updatePreview();
  }

  function updatePermission() {
    const url = httpsUrl(entry.value.trim());
    permission.value = builtIn ? config.origins.join("，") : url ? url.origin + "/*" : "";
  }

  form.addEventListener("input", event => {
    event.target.setCustomValidity("");
    message.textContent = "";
    if (event.target === entry) updatePermission();
    if (event.target === nameField) updatePreview();
    if ([entry, login, icon].includes(event.target)) {
      clearTimeout(iconPreviewTimer);
      iconPreviewTimer = setTimeout(updatePreview, 300);
    }
  });

  form.addEventListener("change", event => {
    if ([entry, login, icon].includes(event.target)) {
      clearTimeout(iconPreviewTimer);
      updatePreview();
    }
  });

  const iconHelp = "本地图片优先。填写 HTTPS 地址会加载该图片。";
  form.addEventListener("invalid", event => {
    if (optionalRules.contains(event.target)) optionalRules.open = true;
  }, true);

  iconFile.addEventListener("change", async () => {
    const [file] = iconFile.files;
    if (!file) return;
    setFormBusy(true);
    iconFileMessage.textContent = iconHelp;
    try {
      iconDataUrl = await readLocalPlatformIcon(file);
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
    iconFileMessage.textContent = iconHelp;
    updatePreview();
    (removeIconFile.hidden ? iconFile : removeIconFile).focus();
  });

  reset.addEventListener("click", () => {
    nameField.value = defaultName;
    nameField.setCustomValidity("");
    icon.value = "";
    icon.setCustomValidity("");
    iconDataUrl = "";
    iconFileMessage.textContent = iconHelp;
    updatePreview();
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
      await onSaved(editingId ?? form.elements.id.value);
    } catch (error) {
      message.textContent = error.message || "无法保存平台，请重试。";
      setFormBusy(false);
    }
  });

  iconFileMessage.textContent = iconDataUrl ? "已选用本地图片。" : iconHelp;
  updatePermission();
  updatePreview();
}
