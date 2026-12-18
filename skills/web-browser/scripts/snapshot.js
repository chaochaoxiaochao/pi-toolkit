#!/usr/bin/env node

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

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: snapshot.js [-i|--interactive] [--max <chars>]");
  console.log("\nPrints the active tab's accessibility tree as text, one element per line.");
  console.log("Interactive elements get [ref=eN] and a data-pi-ref=\"eN\" attribute until the next snapshot.");
  console.log("  -i, --interactive  only interactive elements");
  console.log("  --max <chars>      output limit (default 12000)");
  process.exit(0);
}
const interactiveOnly = args.includes("-i") || args.includes("--interactive");
const maxIndex = args.indexOf("--max");
const maxChars = maxIndex >= 0 ? Number(args[maxIndex + 1]) : 12000;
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
    let descend = true;
    if (!node.ignored) {
      const props = properties(node);
      if (INTERACTIVE.has(role) && node.backendDOMNodeId) {
        const states = [];
        for (const key of ["disabled", "required", "selected", "expanded"]) if (props[key] === true) states.push(key);
        if (props.checked !== undefined && props.checked !== false && props.checked !== "false") states.push(props.checked === "mixed" ? "mixed" : "checked");
        const value = VALUE_ROLES.has(role) ? clean(node.value?.value) : "";
        entries.push({ role, name, states, value, backendNodeId: node.backendDOMNodeId });
        descend = false;
      } else if (!interactiveOnly) {
        if (role === "heading") {
          entries.push({ line: `- heading${quoted(name)}${props.level ? ` [level=${props.level}]` : ""}` });
          descend = false;
        } else if (SECTIONS.has(role)) {
          entries.push({ line: `- ${role}${quoted(name)}:` });
        } else if ((role === "image" || role === "img") && name) {
          entries.push({ line: `- img${quoted(name)}` });
        } else if (role === "StaticText" && name) {
          entries.push({ line: `- text${quoted(name)}`, text: name });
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
  const controls = entries.filter((entry) => entry.backendNodeId);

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
  const passwordRefs = new Set(await cdp.evaluate(sessionId, '[...document.querySelectorAll("input[type=password][data-pi-ref]")].map((e) => e.getAttribute("data-pi-ref"))'));
  const { title, url } = await cdp.evaluate(sessionId, "({ title: document.title, url: location.href })");

  const lines = [`page:${quoted(clean(title))} ${clean(url)}`];
  for (const entry of entries) {
    if (entry.line) {
      lines.push(entry.line);
      continue;
    }
    if (!entry.ref) continue;
    const value = passwordRefs.has(entry.ref) ? (entry.value ? "[redacted]" : "") : entry.value;
    const states = entry.states.length ? ` [${entry.states.join(", ")}]` : "";
    lines.push(`- ${entry.role}${quoted(entry.name)}${value ? ` value=${JSON.stringify(value)}` : ""}${states} [ref=${entry.ref}]`);
  }

  let output = "";
  let shown = 0;
  for (const line of lines) {
    if (shown > 0 && output.length + line.length + 1 > maxChars) break;
    output += `${line}\n`;
    shown++;
  }
  if (shown < lines.length) output += `… truncated: ${lines.length - shown} more lines; use -i or a larger --max\n`;
  process.stdout.write(output);
  cdp.close();
} catch (e) {
  console.error("✗", e.message);
  process.exit(1);
} finally {
  clearTimeout(globalTimeout);
  setTimeout(() => process.exit(0), 100);
}
