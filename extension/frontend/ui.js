const paths = {
  logo: '<path fill="currentColor" stroke="none" d="M2 5a3 3 0 0 1 3-3h11l6 6v11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z"/><path fill="#92b9ff" stroke="none" d="M16 2v6h6z"/><path stroke="white" stroke-width="2.35" d="m6.5 12.5 3.6 3.6 7.2-7.2"/>',
  list: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m7 9 1.4 1.4L11 7.6M14 9h3M7 15l1.4 1.4 2.6-2.8M14 15h3"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M8 14h2v2H8z"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  sliders: '<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/><path fill="currentColor" stroke="none" opacity=".25" d="M15 5h5v14h-5z"/>',
  expand: '<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
  sync: '<path d="M20 4v6h-6M4 20v-6h6M20 10a8.3 8.3 0 0 0-15.6-2M4 14a8.3 8.3 0 0 0 15.6 2"/>',
  book: '<path d="M12 6c-3-2-6-2.7-10-2v14c4-.7 7 0 10 2 3-2 6-2.7 10-2V4c-4-.7-7 0-10 2v14"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  asc: '<path d="M12 20V4m-6 6 6-6 6 6"/>',
  desc: '<path d="M12 4v16m-6-6 6 6 6-6"/>',
  sort: '<path d="M8 4v16M4 8l4-4 4 4m4-4v16m-4-4 4 4 4-4"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  external: '<path d="M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  x: '<path d="M6 6l12 12M6 18 18 6"/>'
};

export const $ = (id) => document.getElementById(id);

export function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function icon(key) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths[key];
  return svg;
}

export function showDialog(title, ...nodes) {
  const dialog = $("dialog");
  dialog.className = "";
  $("dialogTitle").textContent = title;
  $("content").replaceChildren(...nodes);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  $("closeDialog").focus({ preventScroll: true });
}

export function link(label, url, className = "btn") {
  const a = make("a", label, className);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
