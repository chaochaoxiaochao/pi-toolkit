// postinstall hook: sync the bundled global AGENTS.md, per-provider guidance,
// and seed the default theme without overriding a theme the user has already selected.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { installWorktree } from "../packages/worktree/scripts/install.mjs";
import { registerAgyRules } from "./agy-rules.mjs";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function resolveAgentDir() {
  const configured = process.env.PI_CODING_AGENT_DIR?.trim();
  if (!configured) return join(homedir(), ".pi", "agent");
  if (configured === "~") return homedir();
  if (configured.startsWith("~/")) return join(homedir(), configured.slice(2));
  return configured;
}

function syncManagedFile(target, content, label) {
  let stat = null;
  try {
    stat = lstatSync(target);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (stat?.isSymbolicLink()) {
    unlinkSync(target);
  } else if (stat && readFileSync(target, "utf8") === content) {
    return false;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
  console.log(`[pi-toolkit] ${label} synced ->`, target);
  return true;
}

const agentDir = resolveAgentDir();
const bundled = readFileSync(join(packageRoot, "global", "AGENTS.md"), "utf8");
const agentsTarget = join(agentDir, "AGENTS.md");
const settingsTarget = join(agentDir, "settings.json");

try {
  syncManagedFile(agentsTarget, bundled, "global AGENTS.md");
} catch (error) {
  console.warn("[pi-toolkit] could not sync global AGENTS.md:", error instanceof Error ? error.message : String(error));
}

try {
  const providersSource = join(packageRoot, "global", "providers");
  const files = readdirSync(providersSource, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort();
  for (const file of files) {
    const content = readFileSync(join(providersSource, file), "utf8");
    const target = join(agentDir, "providers", file);
    syncManagedFile(target, content, "provider instructions");
  }
} catch (error) {
  console.warn("[pi-toolkit] could not sync provider instructions:", error instanceof Error ? error.message : String(error));
}

function writeSettings(settings) {
  mkdirSync(dirname(settingsTarget), { recursive: true });
  writeFileSync(settingsTarget, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
}

if (!existsSync(settingsTarget)) {
  writeSettings({ theme: "nightowl" });
  console.log("[pi-toolkit] default theme set -> nightowl");
} else {
  try {
    const settings = JSON.parse(readFileSync(settingsTarget, "utf8"));
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      throw new Error("settings.json must contain a JSON object");
    }

    const record = settings;
    if (typeof record.theme !== "string" || record.theme.length === 0) {
      record.theme = "nightowl";
      writeSettings(record);
      console.log("[pi-toolkit] default theme set -> nightowl");
    }
  } catch (error) {
    console.warn("[pi-toolkit] could not set default theme:", error instanceof Error ? error.message : String(error));
  }
}

try {
  for (const [label, rulesFile] of [
    ["global AGENTS.md", agentsTarget],
    ["Google provider instructions", join(agentDir, "providers", "google.md")],
  ]) {
    const agy = registerAgyRules({ rulesFile });
    if (agy.status === "added") console.log(`[pi-toolkit] ${label} registered for AGY ->`, agy.path);
  }
} catch (error) {
  console.warn("[pi-toolkit] could not register AGY rules:", error instanceof Error ? error.message : String(error));
}

try {
  for (const path of installWorktree({ root: join(packageRoot, "packages", "worktree") })) {
    console.log("[pi-toolkit] pi-worktree installed ->", path);
  }
} catch (error) {
  console.warn("[pi-toolkit] could not install pi-worktree CLI:", error instanceof Error ? error.message : String(error));
}
