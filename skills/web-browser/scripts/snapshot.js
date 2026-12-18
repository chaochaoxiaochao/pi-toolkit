#!/usr/bin/env node

import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "./cdp.js";
import { applyActiveEmulation } from "./emulation-state.js";

const INTERACTIVE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "listbox", "checkbox", "radio",
  "switch", "slider", "spinbutton", "tab", "menuitem", "menuitemcheckbox", "menuitemradio",
  "option", "treeitem",
]);
const SECTIONS = new Set([
  "banner", "navigation", "main", "complementary", "contentinfo", "form", "search",
  "region", "dialog", "alertdialog", "alert", "status",
]);
const VALUE_ROLES = new Set(["textbox", "searchbox", "combobox", "slider", "spinbutton"]);
const TEXT_LIMIT = 200;
// A default-viewport screenshot costs about 450 image tokens; this budget stays below it.
const VIEWPORT_MAX = 2000;
const ALL_MAX = 12000;
// Below this much text, with this much of the viewport covered by canvas/img/video/svg/iframe,
// the page is mostly pixels and a screenshot says more than the tree.
const EMPTY_TEXT_CHARS = 80;
const VISUAL_AREA_RATIO = 0.25;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: snapshot.js [-i] [--all] [--max <chars>] [--screenshot]");
  console.log("\nPrints the active tab as text: controls with [ref=eN], headings and text, one per line.");
  console.log("Each control also gets data-pi-ref=\"eN\" until the next snapshot; refs number the whole page.");
  console.log("  (default)          what is inside the viewport, up to 2000 characters");
  console.log("  --all              the whole document, up to 12000 characters");
  console.log("  -i, --interactive  controls only");
  console.log("  --max <chars>      output limit");
  console.log("  --screenshot       also save a viewport screenshot and print its path");
  console.log("A screenshot is taken automatically when the view has almost no text but large visual content.");
  process.exit(0);
}
const interactiveOnly = args.includes("-i") || args.includes("--interactive");
const wholePage = args.includes("--all");
const wantScreenshot = args.includes("--screenshot");
const maxIndex = args.indexOf("--max");
const maxChars = maxIndex >= 0 ? Number(args[maxIndex + 1]) : wholePage ? ALL_MAX : VIEWPORT_MAX;
if (!Number.isInteger(maxChars) || maxChars <= 0) {
  console.error("✗ --max needs a positive integer");
  process.exit(1);
}

function clean(text) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > TEXT_LIMIT ? `${flat.slice(0, TEXT_LIMIT)}…` : flat;
}

function quoted(text) {
  return text ? ` ${JSON.stringify(text)}` : "";
}

function properties(node) {
  return Object.fromEntries((node.properties ?? []).map((p) => [p.name, p.value?.value]));
}

// Depth-first in document order. A printed control or heading is labelled by its subtree,
// so its children are not printed again.
function collect(nodes) {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const root = nodes.find((node) => !node.parentId) ?? nodes[0];
  const entries = [];
  const stack = root ? [root] : [];
  while (stack.length) {
    const node = stack.pop();
    const role = node.role?.value ?? "";
    const name = clean(node.name?.value);
    const backendNodeId = node.backendDOMNodeId;
    let descend = true;
    if (!node.ignored) {
      const props = properties(node);
      if (INTERACTIVE.has(role) && backendNodeId) {
        const states = [];
        for (const key of ["disabled", "required", "selected", "expanded"]) if (props[key] === true) states.push(key);
        if (props.checked !== undefined && props.checked !== false && props.checked !== "false") states.push(props.checked === "mixed" ? "mixed" : "checked");
        const value = VALUE_ROLES.has(role) ? clean(node.value?.value) : "";
        entries.push({ kind: "control", role, name, states, value, backendNodeId });
        descend = false;
      } else if (!interactiveOnly) {
        if (role === "heading") {
          entries.push({ kind: "text", line: `- heading${quoted(name)}${props.level ? ` [level=${props.level}]` : ""}`, chars: name.length, backendNodeId });
          descend = false;
        } else if (SECTIONS.has(role)) {
          entries.push({ kind: "section", line: `- ${role}${quoted(name)}:`, backendNodeId });
        } else if ((role === "image" || role === "img") && name) {
          entries.push({ kind: "text", line: `- img${quoted(name)}`, chars: name.length, backendNodeId });
        } else if (role === "StaticText" && name) {
          entries.push({ kind: "text", line: `- text${quoted(name)}`, text: name, chars: name.length, backendNodeId });
        }
      }
    }
    if (descend) {
      for (const id of [...(node.childIds ?? [])].reverse()) {
        const child = byId.get(id);
        if (child) stack.push(child);
      }
    }
  }
  // A <label> prints as text right before the control it names; keep only the control.
  return entries.filter((entry, index) => !entry.text || entries[index + 1]?.name !== entry.text);
}

// Layout boxes of the main document, keyed by backend node id, in document coordinates.
async function layoutBoxes(cdp, sessionId) {
  const { documents } = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] }, sessionId, 30000);
  const doc = documents[0];
  const boxes = new Map();
  doc.layout.nodeIndex.forEach((nodeIndex, i) => boxes.set(doc.nodes.backendNodeId[nodeIndex], doc.layout.bounds[i]));
  return boxes;
}

const globalTimeout = setTimeout(() => {
  console.error("✗ Global timeout exceeded (45s)");
  process.exit(1);
}, 45000);

try {
  const cdp = await connect(5000);
  const page = (await cdp.getPages()).at(-1);
  if (!page) {
    console.error("✗ No active tab found");
    process.exit(1);
  }
  const sessionId = await cdp.attachToPage(page.targetId);
  await applyActiveEmulation(cdp, sessionId);
  // nav.js returns before late content renders; a snapshot of a half-loaded page lists almost nothing.
  await cdp.evaluate(sessionId, `new Promise((done) => {
    if (document.readyState === "complete") return done(0);
    addEventListener("load", () => done(0), { once: true });
    setTimeout(() => done(0), 10000);
  })`, 15000);

  const { nodes } = await cdp.send("Accessibility.getFullAXTree", {}, sessionId, 30000);
  const entries = collect(nodes);
  const controls = entries.filter((entry) => entry.kind === "control");

  await cdp.evaluate(sessionId, 'document.querySelectorAll("[data-pi-ref]").forEach((e) => e.removeAttribute("data-pi-ref")); 0');
  if (controls.length) {
    await cdp.send("DOM.getDocument", { depth: 0 }, sessionId);
    const { nodeIds } = await cdp.send("DOM.pushNodesByBackendIdsToFrontend", { backendNodeIds: controls.map((c) => c.backendNodeId) }, sessionId);
    let count = 0;
    for (const [index, nodeId] of nodeIds.entries()) {
      if (!nodeId) continue;
      const ref = `e${++count}`;
      await cdp.send("DOM.setAttributeValue", { nodeId, name: "data-pi-ref", value: ref }, sessionId);
      controls[index].ref = ref;
    }
  }
  const view = await cdp.evaluate(sessionId, `({
    title: document.title, url: location.href, x: scrollX, y: scrollY, width: innerWidth, height: innerHeight,
    passwordRefs: [...document.querySelectorAll("input[type=password][data-pi-ref]")].map((e) => e.getAttribute("data-pi-ref")),
    visualRatio: Math.min(1, [...document.querySelectorAll("canvas, img, video, svg, iframe, embed, object")].reduce((area, e) => {
      const r = e.getBoundingClientRect();
      return area + Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    }, 0) / (innerWidth * innerHeight)),
  })`);
  const passwordRefs = new Set(view.passwordRefs);

  let inView = () => true;
  if (!wholePage) {
    const boxes = await layoutBoxes(cdp, sessionId);
    inView = (entry) => {
      const box = boxes.get(entry.backendNodeId);
      if (!box) return false;
      const [x, y, width, height] = box;
      return width > 0 && height > 0 && x < view.x + view.width && x + width > view.x && y < view.y + view.height && y + height > view.y;
    };
  }

  const lines = [`page:${quoted(clean(view.title))} ${clean(view.url)}`];
  const hidden = { control: 0, text: 0 };
  let shownControls = 0;
  let shownChars = 0;
  for (const entry of entries) {
    if (entry.kind === "control" && !entry.ref) continue;
    if (!inView(entry)) {
      if (entry.kind !== "section") hidden[entry.kind]++;
      continue;
    }
    if (entry.kind === "control") {
      const value = passwordRefs.has(entry.ref) ? (entry.value ? "[redacted]" : "") : entry.value;
      const states = entry.states.length ? ` [${entry.states.join(", ")}]` : "";
      lines.push(`- ${entry.role}${quoted(entry.name)}${value ? ` value=${JSON.stringify(value)}` : ""}${states} [ref=${entry.ref}]`);
      shownControls++;
      shownChars += entry.name.length;
    } else {
      lines.push(entry.line);
      shownChars += entry.chars ?? 0;
    }
  }
  // Drop section headers left with nothing under them.
  const printed = lines.filter((line, index) => !line.endsWith(":") || (lines[index + 1] && !lines[index + 1].endsWith(":")));

  let output = "";
  let shown = 0;
  for (const line of printed) {
    if (shown > 0 && output.length + line.length + 1 > maxChars) break;
    output += `${line}\n`;
    shown++;
  }
  if (shown < printed.length) output += `… truncated: ${printed.length - shown} more lines; use -i or a larger --max\n`;
  if (hidden.control || hidden.text) output += `… outside the viewport: ${hidden.control} controls, ${hidden.text} text lines; scroll or use --all\n`;

  const mostlyVisual = shownControls === 0 && shownChars < EMPTY_TEXT_CHARS && view.visualRatio >= VISUAL_AREA_RATIO;
  if (wantScreenshot || mostlyVisual) {
    const file = join(tmpdir(), `screenshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
    writeFileSync(file, await cdp.screenshot(sessionId));
    const why = wantScreenshot ? "requested" : `the view is ${Math.round(view.visualRatio * 100)}% canvas/image/video/iframe with almost no text`;
    output += `screenshot: ${file} (${why}; read it to see the page)\n`;
  }
  process.stdout.write(output);
  cdp.close();
} catch (e) {
  console.error("✗", e.message);
  process.exit(1);
} finally {
  clearTimeout(globalTimeout);
  setTimeout(() => process.exit(0), 100);
}
