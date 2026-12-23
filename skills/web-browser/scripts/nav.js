#!/usr/bin/env node

import { connect } from "./cdp.js";
import { applyActiveEmulation } from "./emulation-state.js";

const DEBUG = process.env.DEBUG === "1";
const log = DEBUG ? (...args) => console.error("[debug]", ...args) : () => {};

function printUsage() {
  console.log("Usage: nav.js <url> [--new | --clean]");
  console.log("\nExamples:");
  console.log("  nav.js https://example.com         # Navigate active tab");
  console.log("  nav.js https://example.com --new   # Open in new tab");
  console.log("  nav.js https://example.com --clean # Open in isolated clean context");
}

const args = process.argv.slice(2);
let url = null;
let newTab = false;
let cleanContext = false;

for (const arg of args) {
  if (arg === "--help" || arg === "-h") {
    printUsage();
    process.exit(0);
  } else if (arg === "--new") {
    newTab = true;
  } else if (arg === "--clean") {
    cleanContext = true;
  } else if (arg.startsWith("--")) {
    console.error(`✗ Unknown argument: ${arg}`);
    printUsage();
    process.exit(1);
  } else if (!url) {
    url = arg;
  } else {
    console.error(`✗ Unexpected argument: ${arg}`);
    printUsage();
    process.exit(1);
  }
}

if (!url) {
  printUsage();
  process.exit(1);
}

if (newTab && cleanContext) {
  console.error("✗ --new and --clean cannot be combined");
  process.exit(1);
}

const globalTimeout = setTimeout(() => {
  console.error("✗ Global timeout exceeded (45s)");
  process.exit(1);
}, 45000);

try {
  log("connecting...");
  const cdp = await connect(5000);

  let targetId;
  if (cleanContext) {
    log("creating isolated browser context...");
    const { browserContextId } = await cdp.send("Target.createBrowserContext", {});
    const { targetId: newTargetId } = await cdp.send("Target.createTarget", {
      url: "about:blank",
      browserContextId,
    });
    targetId = newTargetId;
  } else if (newTab) {
    log("creating new tab...");
    const { targetId: newTargetId } = await cdp.send("Target.createTarget", {
      url: "about:blank",
    });
    targetId = newTargetId;
  } else {
    const pages = await cdp.getPages();
    const page = pages.at(-1);
    if (!page) {
      console.error("✗ No active tab found");
      process.exit(1);
    }
    targetId = page.targetId;
  }

  log("attaching to page...");
  const sessionId = await cdp.attachToPage(targetId);

  log("applying active emulation (if configured)...");
  const activeEmulation = await applyActiveEmulation(cdp, sessionId);

  if (newTab || cleanContext) {
    // Allow background watch.js to attach and enable Network on the new target.
    await new Promise((r) => setTimeout(r, 100));
  }

  log("navigating...");
  await cdp.navigate(sessionId, url);

  if (cleanContext) {
    console.log("✓ Opened (clean context):", url);
  } else {
    console.log(newTab ? "✓ Opened:" : "✓ Navigated to:", url);
  }
  if (activeEmulation) {
    console.log(
      `  emulation: ${activeEmulation.preset.id}${activeEmulation.landscape ? " (landscape)" : ""}`,
    );
  }

  log("closing...");
  cdp.close();
  log("done");
} catch (e) {
  console.error("✗", e.message);
  process.exit(1);
} finally {
  clearTimeout(globalTimeout);
  setTimeout(() => process.exit(0), 100);
}
