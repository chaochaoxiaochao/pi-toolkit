#!/usr/bin/env node

import { connect } from "./cdp.js";
import { applyActiveEmulation } from "./emulation-state.js";

const MODIFIER_BITS = {
  alt: 1,
  control: 2,
  ctrl: 2,
  meta: 4,
  cmd: 4,
  command: 4,
  shift: 8,
};

const SPECIAL_KEYS = {
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  return: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  space: { key: " ", code: "Space", keyCode: 32, text: " " },
  " ": { key: " ", code: "Space", keyCode: 32, text: " " },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

function printUsage() {
  console.log("Usage: key.js <key-chord> [--repeat <n>]");
  console.log("\nExamples:");
  console.log("  key.js Tab");
  console.log("  key.js Shift+Tab --repeat 3");
  console.log("  key.js Enter");
  console.log("  key.js Control+k");
}

function parseKeySpec(spec) {
  const parts = spec === "+" ? ["+"] : spec.split("+").filter(Boolean);
  if (parts.length === 0) throw new Error(`Invalid key: ${spec}`);

  let modifiers = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    const bit = MODIFIER_BITS[parts[i].toLowerCase()];
    if (!bit) throw new Error(`Unknown modifier: ${parts[i]}`);
    modifiers |= bit;
  }

  const rawKey = parts[parts.length - 1];
  const special = SPECIAL_KEYS[rawKey.toLowerCase()];
  if (special) {
    return { modifiers, ...special };
  }
  if (rawKey.length === 1) {
    const upper = rawKey.toUpperCase();
    const isLetter = upper >= "A" && upper <= "Z";
    const isDigit = rawKey >= "0" && rawKey <= "9";
    if (isLetter && rawKey === upper && rawKey !== rawKey.toLowerCase()) {
      modifiers |= MODIFIER_BITS.shift;
    }
    return {
      modifiers,
      key: rawKey,
      code: isLetter ? `Key${upper}` : isDigit ? `Digit${rawKey}` : "",
      keyCode: upper.charCodeAt(0),
      text: rawKey,
    };
  }
  throw new Error(`Unsupported key: ${rawKey}`);
}

const args = process.argv.slice(2);
let keySpec = null;
let repeat = 1;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--help" || arg === "-h") {
    printUsage();
    process.exit(0);
  } else if (arg === "--repeat") {
    repeat = Number(args[++i]);
    if (!Number.isInteger(repeat) || repeat <= 0 || repeat > 100) {
      console.error("✗ --repeat requires an integer between 1 and 100");
      process.exit(1);
    }
  } else if (arg.startsWith("--")) {
    console.error(`✗ Unknown argument: ${arg}`);
    printUsage();
    process.exit(1);
  } else if (!keySpec) {
    keySpec = arg;
  } else {
    console.error(`✗ Unexpected argument: ${arg}`);
    printUsage();
    process.exit(1);
  }
}

if (!keySpec) {
  printUsage();
  process.exit(1);
}

let parsed;
try {
  parsed = parseKeySpec(keySpec);
} catch (e) {
  console.error("✗", e.message);
  process.exit(1);
}

const FOCUS_EXPR = `(() => {
  const el = document.activeElement;
  if (!el) return null;
  const tag = el.tagName.toLowerCase();
  const type = tag === "input" && el.type ? "[" + el.type + "]" : "";
  const label = (
    el.getAttribute("aria-label") ||
    (el.labels && el.labels[0] && el.labels[0].textContent) ||
    el.textContent ||
    el.getAttribute("placeholder") ||
    el.id ||
    ""
  ).replace(/\\s+/g, " ").trim().slice(0, 60);
  const ref = el.getAttribute("data-pi-ref") || null;
  let focusVisible = false;
  try { focusVisible = el.matches(":focus-visible"); } catch {}
  return { tag: tag + type, label, ref, focusVisible };
})()`;

const globalTimeout = setTimeout(() => {
  console.error("✗ Global timeout exceeded (30s)");
  process.exit(1);
}, 30000);

try {
  const cdp = await connect(5000);
  const page = (await cdp.getPages()).at(-1);
  if (!page) {
    console.error("✗ No active tab found");
    process.exit(1);
  }
  const sessionId = await cdp.attachToPage(page.targetId);
  await applyActiveEmulation(cdp, sessionId);
  await cdp.send("Page.bringToFront", {}, sessionId);

  const sendText = Boolean(parsed.text) && (parsed.modifiers & (1 | 2 | 4)) === 0;
  for (let i = 0; i < repeat; i++) {
    const base = {
      modifiers: parsed.modifiers,
      key: parsed.key,
      code: parsed.code,
      windowsVirtualKeyCode: parsed.keyCode,
      nativeVirtualKeyCode: parsed.keyCode,
    };
    await cdp.send(
      "Input.dispatchKeyEvent",
      {
        type: "rawKeyDown",
        ...base,
        ...(sendText ? { text: parsed.text, unmodifiedText: parsed.text } : {}),
      },
      sessionId,
    );
    if (sendText) {
      await cdp.send(
        "Input.dispatchKeyEvent",
        {
          type: "char",
          ...base,
          text: parsed.text,
          unmodifiedText: parsed.text,
        },
        sessionId,
      );
    }
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, sessionId);

    const focus = await cdp.evaluate(sessionId, FOCUS_EXPR);
    const label = focus?.label ? ` ${JSON.stringify(focus.label)}` : "";
    const ref = focus?.ref ? ` [ref=${focus.ref}]` : "";
    const desc = focus
      ? `${focus.tag}${label}${ref} focus-visible=${focus.focusVisible}`
      : "(none)";
    const prefix = repeat > 1 ? `${i + 1}.` : "✓";
    console.log(`${prefix} ${keySpec} -> ${desc}`);
  }

  cdp.close();
} catch (e) {
  console.error("✗", e.message);
  process.exit(1);
} finally {
  clearTimeout(globalTimeout);
  setTimeout(() => process.exit(0), 100);
}
