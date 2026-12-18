import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe } from "../skills/android-ui/scripts/ui-tree.js";

const node = (attrs, children = "") => {
  const body = Object.entries({ "visible-to-user": "true", enabled: "true", ...attrs })
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ");
  return children ? `<node ${body}>${children}</node>` : `<node ${body} />`;
};
const hierarchy = (children) =>
  `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${node({ class: "android.widget.FrameLayout", bounds: "[0,0][1024,552]" }, children)}</hierarchy>`;

const longText = "Lorem ipsum ".repeat(10);
const screen = hierarchy([
  node({ class: "android.widget.TextView", text: "Network &amp; Wi-Fi", bounds: "[0,0][1024,60]" }),
  node({ class: "androidx.appcompat.widget.SwitchCompat", "resource-id": "com.example.app:id/wifi_switch", "content-desc": "Wi-Fi", checkable: "true", checked: "true", clickable: "true", bounds: "[900,90][1020,150]" }),
  node({ class: "android.widget.EditText", "resource-id": "com.example.app:id/ssid", hint: "SSID", text: "", clickable: "true", bounds: "[100,150][924,200]" }),
  node({ class: "android.widget.EditText", "resource-id": "com.example.app:id/password", hint: "Password", text: "hunter2", password: "true", focused: "true", clickable: "true", bounds: "[100,210][924,270]" }),
  node({ class: "android.widget.LinearLayout", "resource-id": "com.example.app:id/row_connect", clickable: "true", bounds: "[0,290][1024,350]" },
    node({ class: "android.widget.TextView", text: "Connect", bounds: "[400,300][624,340]" })),
  node({ class: "android.widget.Button", text: "Delete", enabled: "false", bounds: "[0,360][200,400]" }),
  node({ class: "android.widget.TextView", text: "Volume", bounds: "[210,360][300,400]" }),
  node({ class: "android.widget.SeekBar", "content-desc": "Volume", bounds: "[300,360][1000,400]" }),
  node({ class: "android.widget.TextView", text: "Hidden", "visible-to-user": "false", bounds: "[0,0][10,10]" }),
  node({ class: "androidx.recyclerview.widget.RecyclerView", scrollable: "true", bounds: "[0,400][1024,552]" },
    node({ class: "android.widget.TextView", text: longText, bounds: "[0,400][1024,460]" })),
].join(""));

const controlLines = [
  'switch "Wi-Fi" #wifi_switch @960,120 [checked]',
  'textbox "SSID" #ssid @512,175',
  'textbox "Password" value="[redacted]" #password @512,240 [focused]',
  'button "Connect" #row_connect @512,320',
  'button "Delete" @100,380 [disabled]',
  'slider "Volume" @650,380',
  "scrollable @512,476 1024x152",
];
const view = describe(screen);
assert.deepEqual(view.lines, [
  'text "Network & Wi-Fi"',
  ...controlLines,
  `text ${JSON.stringify(`${longText.trim().slice(0, 80)}…`)}`,
]);
assert.equal(view.controls, 6);
assert.equal(`${view.width}x${view.height}`, "1024x552");
assert.deepEqual(describe(screen, { interactiveOnly: true }).lines, controlLines);

// The CLI runs against a fake adb so the fallback paths and on-device cleanup are checked without a device.
const snapshot = resolve("skills/android-ui/scripts/snapshot.js");
const dir = mkdtempSync(join(tmpdir(), "android-ui-test-"));
try {
  writeFileSync(join(dir, "adb"), `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
let args = process.argv.slice(2);
appendFileSync(process.env.FAKE_ADB_LOG, JSON.stringify(args) + "\\n");
if (args[0] === "-s") {
  if (args[1] === "missing") {
    process.stderr.write("adb: device 'missing' not found\\n");
    process.exit(1);
  }
  args = args.slice(2);
}
if (args[0] === "pull") {
  writeFileSync(args[2], Buffer.from("89504e470d0a1a0a", "hex"));
} else if (args.join(" ").includes("uiautomator dump")) {
  process.stdout.write("  topResumedActivity=ActivityRecord{1a2b u0 com.example.app/.MainActivity t12}\\n");
  process.stdout.write(process.env.FAKE_ADB_XML ? "@@dump UI hierchary dumped to: /data/local/tmp/x.xml\\n" + readFileSync(process.env.FAKE_ADB_XML, "utf8") : "@@dump ERROR: could not get idle state.\\n");
}
`);
  chmodSync(join(dir, "adb"), 0o755);
  const log = join(dir, "adb.log");
  const run = (args, xml) => {
    writeFileSync(log, "");
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir, FAKE_ADB_LOG: log, FAKE_ADB_XML: "" };
    if (xml) {
      env.FAKE_ADB_XML = join(dir, "screen.xml");
      writeFileSync(env.FAKE_ADB_XML, xml);
    }
    const result = spawnSync(process.execPath, [snapshot, ...args], { encoding: "utf8", env });
    const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return { ...result, calls };
  };
  const screenshots = () => readdirSync(dir).filter((name) => name.startsWith("android-ui-") && name.endsWith(".png"));

  const text = run(["-s", "emulator-5554"], screen);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout.split("\n")[0], "screen: com.example.app/.MainActivity 1024x552");
  assert.match(text.stdout, /^button "Connect" #row_connect @512,320$/m);
  assert.doesNotMatch(text.stdout, /hunter2|screenshot/);
  assert.ok(text.calls.every((call) => call[0] === "-s" && call[1] === "emulator-5554"));
  assert.match(text.calls[0].at(-1), /uiautomator dump (\/data\/local\/tmp\/pi-android-ui-\d+\.xml).*rm -f \1$/);

  const truncated = run(["--max", "150"], screen);
  assert.equal(truncated.status, 0, truncated.stderr);
  assert.ok(truncated.stdout.length < 300);
  assert.match(truncated.stdout, /^… truncated: \d+ more lines; use -i or a larger --max$/m);

  const animating = run(["--tries", "2"]);
  assert.equal(animating.status, 0, animating.stderr);
  assert.match(animating.stdout, /^ui tree unavailable after 2 tries: ERROR: could not get idle state\.$/m);
  assert.match(animating.stdout, /^screenshot: .+android-ui-\d+\.png \(text view unavailable/m);
  assert.equal(animating.calls.filter((call) => call.join(" ").includes("uiautomator dump")).length, 2);
  assert.ok(animating.calls.some((call) => /^rm -f \/data\/local\/tmp\/pi-android-ui-\d+\.png$/.test(call.at(-1))));
  assert.equal(screenshots().length, 1);

  const visual = run([], hierarchy(node({ class: "android.view.SurfaceView", bounds: "[0,0][1024,552]" })));
  assert.equal(visual.status, 0, visual.stderr);
  assert.match(visual.stdout, /^screenshot: .+ \(the screen has almost no text or controls; read it/m);
  assert.equal(screenshots().length, 2);

  const missing = run(["-s", "missing"], screen);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /device 'missing' not found/);
  assert.equal(missing.stdout, "");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("android-ui tests passed");
