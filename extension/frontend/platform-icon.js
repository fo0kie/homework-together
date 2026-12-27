export function httpsUrl(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" && !/[*%]/.test(url.hostname) && !url.username && !url.password ? url : null;
}

export async function readLocalPlatformIcon(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const maxSize = 128;
    const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const builtins = {
  chaoxing: [
    "#eb101c",
    '<rect x="1" y="1" width="22" height="22" rx="4.5"/>' +
      '<path fill="#fff" d="m17.4 2.4 1.1 2.7 2.9.2-2.2 1.9.7 2.9-2.5-1.6-2.5 1.6.7-2.9-2.2-1.9 2.9-.2z"/>' +
      '<path fill="#fff" d="M3 20.4Q3.4 10.7 16.7 7.2 6.1 11.4 5.8 20.4zM7 20.4Q6.6 12 16.7 7.6 8.9 12.4 10 20.4zM11.2 20.4Q9.1 13.6 17 8q-5.9 6.1-2.1 12.4zM16.2 20.4Q11.2 15 17.4 8q-4.3 7.3 3.5 12.4z"/>'
  ],
  icourse163: [
    "#18ad46",
    '<path d="M.4 6.1Q.4 5 1.6 5q6-.4 10 2.9v12q-3.8-3.2-10-2.9Q.4 17 .4 16zM23.6 6.1Q23.6 5 22.4 5q-6-.4-10 2.9v12q3.8-3.2 10-2.9 1.2 0 1.2-1z"/>'
  ],
  yuketang: [
    "#2095ff",
    '<rect x=".6" y="6.2" width="3" height="13.7" rx="1.5"/><rect x="5.9" y="7.5" width="3" height="14" rx="1.5"/><path d="M11.4 6q0-1.2 1.2-1.6l9-2.7q1.8-.5 1.8 1.3v15q0 1.3-1.3 1.7l-9 2.8q-1.7.5-1.7-1.1z"/>'
  ],
  educoder: [
    "#713cf2",
    '<path fill="none" stroke="currentColor" stroke-width="2.3" d="m5.8 7.6-4.6 4.6 4.6 4.6m12.4-9.2 4.6 4.6-4.6 4.6M13.8 5 10 19"/>'
  ],
  zhihuishu: [
    "#18b454",
    '<g stroke-width="3"><path stroke="#1489ff" d="M2 12v6.5"/><path stroke="#20b454" d="M8 8v10.5"/><path stroke="#f5b51d" d="M14 4.5v14"/><path stroke="#fcd051" stroke-width="1.8" d="M17.1 7.5v11.6"/><path stroke="#ff6809" d="M22 10.5v8"/></g>'
  ],
  pta: [
    "#064a9c",
    '<rect x="1" y="2.5" width="22" height="15.5" rx="2.6"/><path d="M10 17h4v2.5h3.5v2H6.5v-2H10Z"/>' +
      '<path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m6.5 7 3.3 3.2-3.3 3.2M12.7 13.4h5"/>'
  ]
};

export function platformColor(id) {
  return builtins[id]?.[0] ?? "#1555ec";
}

export function platformIcon({ id, name, configured, iconDataUrl, iconUrl, loginUrl, entryUrl }) {
  const mark = document.createElement("span");
  mark.className = "brand-icon";
  mark.style.color = platformColor(id);
  mark.setAttribute("aria-hidden", "true");
  const fallback = document.createElement("span");
  const glyph = builtins[id]?.[1];
  if (glyph) fallback.innerHTML = '<svg viewBox="0 0 24 24">' + glyph + "</svg>";
  else fallback.dataset.initial = Array.from(name)[0] || "+";
  mark.append(fallback);

  const site = httpsUrl(loginUrl) ?? httpsUrl(entryUrl);
  const siteIcon = configured && site && new URL("/favicon.ico", site).href;
  const localIcon = iconDataUrl?.startsWith("data:image/png;base64,") ? iconDataUrl : null;
  const sources = [localIcon, httpsUrl(iconUrl)?.href, siteIcon].filter(Boolean);
  const source = sources.shift();
  if (!source) return mark;

  const image = document.createElement("img");
  image.className = "platform-image";
  image.alt = "";
  image.referrerPolicy = "no-referrer";
  image.hidden = true;
  image.addEventListener(
    "load",
    () => {
      image.hidden = false;
    },
    { once: true }
  );
  image.addEventListener("error", () => {
    const next = sources.shift();
    if (next) image.src = next;
    else image.remove();
  });
  mark.prepend(image);
  image.src = source;
  return mark;
}
