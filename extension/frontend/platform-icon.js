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

export function renderPlatformIcon(mark, { iconDataUrl, iconUrl, loginUrl, entryUrl }) {
  mark.querySelector(".platform-image")?.remove();
  const site = httpsUrl(loginUrl) ?? httpsUrl(entryUrl);
  const siteIcon = site && new URL("/favicon.ico", site).href;
  const localIcon = iconDataUrl?.startsWith("data:image/png;base64,") ? iconDataUrl : null;
  const sources = [localIcon, httpsUrl(iconUrl)?.href, siteIcon].filter(Boolean);
  const source = sources.shift();
  if (!source) return;

  const image = document.createElement("img");
  image.className = "platform-image";
  image.alt = "";
  image.referrerPolicy = "no-referrer";
  image.hidden = true;
  image.addEventListener("load", () => { image.hidden = false; }, { once: true });
  image.addEventListener("error", () => {
    const next = sources.shift();
    if (next) image.src = next;
    else image.remove();
  });
  mark.prepend(image);
  image.src = source;
}
