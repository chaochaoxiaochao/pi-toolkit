const TEXT_LIMIT = 80;
const TAG = /<(\/?)node\b([^>]*?)(\/?)>/g;
const ATTR = /([\w-]+)="([^"]*)"/g;
const ENTITY = /&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi;
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const ROLES = [
  [/EditText$|AutoCompleteTextView$/, "textbox"],
  [/Switch(Compat|Material)?$/, "switch"],
  [/CheckBox$/, "checkbox"],
  [/RadioButton$/, "radio"],
  [/ToggleButton$/, "toggle"],
  [/Spinner$/, "combobox"],
  [/SeekBar$|Slider$/, "slider"],
  [/Button$/, "button"],
];

function decode(value) {
  return value.replace(ENTITY, (_, hex, dec, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : NAMED[name.toLowerCase()]);
}

function clean(text) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > TEXT_LIMIT ? `${flat.slice(0, TEXT_LIMIT)}…` : flat;
}

export function parse(xml) {
  const root = { attrs: {}, children: [] };
  const stack = [root];
  for (const [, closing, body, selfClosing] of xml.matchAll(TAG)) {
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    for (const [, name, value] of body.matchAll(ATTR)) attrs[name] = decode(value);
    const node = { attrs, children: [] };
    stack.at(-1).children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function bounds(attrs) {
  const [x1, y1, x2, y2] = (attrs.bounds?.match(/-?\d+/g) ?? []).map(Number);
  return x2 > x1 && y2 > y1 ? { x1, y1, x2, y2 } : null;
}

function roleOf(attrs) {
  const cls = attrs.class ?? "";
  for (const [pattern, role] of ROLES) if (pattern.test(cls)) return role;
  if (attrs.checkable === "true") return "checkbox";
  if (attrs.clickable === "true" || attrs["long-clickable"] === "true") return "button";
  return "";
}

function ownText(attrs) {
  return clean(attrs.text) || clean(attrs["content-desc"]);
}

// Text of non-control descendants, which become the control's label and are not printed again.
function descendantText(node, consumed) {
  const parts = [];
  for (const child of node.children) {
    if (roleOf(child.attrs) || !bounds(child.attrs)) continue;
    const text = ownText(child.attrs);
    if (text) {
      parts.push(text);
      consumed.add(child);
    }
    parts.push(descendantText(child, consumed));
  }
  return clean(parts.filter(Boolean).join(" "));
}

function states(attrs, role) {
  const list = [];
  if (attrs.checked === "true") list.push("checked");
  if (attrs.selected === "true") list.push("selected");
  if (attrs.focused === "true" && role === "textbox") list.push("focused");
  if (attrs.enabled === "false") list.push("disabled");
  return list.map((s) => ` [${s}]`).join("");
}

// Lines in tree order: controls with their centre to tap, text, and scrollable areas to swipe.
export function describe(xml, { interactiveOnly = false } = {}) {
  const root = parse(xml);
  const lines = [];
  const consumed = new Set();
  let controls = 0;
  let textChars = 0;
  let width = 0;
  let height = 0;
  const visit = (node) => {
    const { attrs } = node;
    const box = bounds(attrs);
    if (!box || attrs["visible-to-user"] === "false") return;
    width = Math.max(width, box.x2);
    height = Math.max(height, box.y2);
    const id = (attrs["resource-id"] ?? "").split("/").pop();
    const tag = `${id ? ` #${id}` : ""} @${Math.round((box.x1 + box.x2) / 2)},${Math.round((box.y1 + box.y2) / 2)}`;
    const role = roleOf(attrs);
    if (role) {
      let label;
      let value = "";
      if (role === "textbox") {
        label = clean(attrs.hint) || clean(attrs["content-desc"]);
        value = attrs.password === "true" && attrs.text ? "[redacted]" : clean(attrs.text);
        if (value === label) value = "";
      } else {
        label = ownText(attrs) || descendantText(node, consumed);
      }
      if (label && lines.at(-1) === `text ${JSON.stringify(label)}`) lines.pop();
      lines.push(`${role}${label ? ` ${JSON.stringify(label)}` : ""}${value ? ` value=${JSON.stringify(value)}` : ""}${tag}${states(attrs, role)}`);
      controls += 1;
      textChars += label.length + value.length;
    } else if (attrs.scrollable === "true") {
      lines.push(`scrollable${tag} ${box.x2 - box.x1}x${box.y2 - box.y1}`);
    } else if (!interactiveOnly && !consumed.has(node)) {
      const text = ownText(attrs);
      if (text) {
        lines.push(`text ${JSON.stringify(text)}`);
        textChars += text.length;
      }
    }
    for (const child of node.children) visit(child);
  };
  for (const child of root.children) visit(child);
  return { lines, controls, textChars, width, height };
}
