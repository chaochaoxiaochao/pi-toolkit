// Project guard for unattended Pi runs. It blocks, never asks: a long run has nobody to answer.
//
// What it blocks:
// - reading secret files (.env*, *.pem, *.key, id_rsa*, .npmrc credentials, auth.json, .git-credentials)
// - writing the files that decide what passes: .pi/ and scripts/check.sh. `.pi/goals/` and
//   tests/acceptance/ stay writable so `/goal` can set up a goal; the goal extension locks the
//   active goal's file and its acceptance tests while it runs.
// - bash that throws away uncommitted work, force-pushes, deletes remote refs, or runs npm publish
// - git push unless scripts/check.sh passed on the current, clean HEAD (it writes .git/pi-check-ok)
//
// Limits. These rules match the text of a tool call, not what a process does. They are a
// tripwire for honest mistakes, not a boundary. Forms that get through include:
// `sh -c "$(echo Y2F0IC5lbnY= | base64 -d)"`, a script file Pi writes and then runs, globs and
// variables (`cat .e*`, `f=.env; cat $f`), `source`, `node -e`/`python -c`, symlinks, and tools
// from packages that take a path under another field name. Isolation and GitHub rules carry the rest.
//
// `!` and `!!` commands typed by a person go through `user_bash`, not `tool_call`, so this guard
// does not see them. Calls made from inside codemode do fire `tool_call` (with parentToolCallId).
// Keys in your home folder (~/.ssh, ~/.aws, ~/.pi/agent/auth.json) belong in a user-level guard.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

const SECRET_FILE = /(^|[\/\s'"=:*])(\.env(\.[\w.-]+)?|[\w.-]*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)[\w.-]*|\.git-credentials|auth\.json|\.netrc)(?=$|[\s'"\/;|&)<>])/;
// `.env.example` and similar templates are fine to read.
const SECRET_TEMPLATE = /\.env\.(example|sample|template)\b/;
const PROTECTED_WRITE = [/^\.pi(\/(?!goals\/)|$)/, /^scripts\/check\.sh$/];

const DESTRUCTIVE_BASH: [RegExp, string][] = [
	[/\bgit\s+(reset\s+--hard|clean\s+-\w*f|checkout\s+(--\s+)?\.(\s|$)|restore\s+(--\S+\s+)*\.(\s|$)|stash\s+(drop|clear))/, "throws away uncommitted work"],
	[/\bgit\s+push\b[^;&|]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\S)/, "force-pushes and rewrites published history"],
	[/\bgit\s+push\b[^;&|]*(\s--delete\b|\s-d\b|\s:\S)/, "deletes a remote branch or tag"],
	[/\bgit\s+tag\s+(-d|--delete)\b/, "deletes a tag the release checks depend on"],
	[/\bnpm\s+(publish|unpublish|deprecate)\b/, "publishes outside the tag-triggered workflow"],
	[/\brm\s+-\w*r\w*\s+(-\w+\s+)*(\/|~|\$HOME|\.git)(\s|\/|$)/, "deletes the repository or home folder"],
];
const PROTECTED_BASH_WRITE = /(>>?|\btee\b|\bsed\s+-i|\bmv\b|\bcp\b|\brm\b|\bchmod\b|\bln\b)[^;&|]*(\.pi\/(?!goals\/)|scripts\/check\.sh)/;

function repoPath(cwd: string, path: string): string {
	const rel = relative(cwd, isAbsolute(path) ? path : resolve(cwd, path.replace(/^@/, "")));
	return rel.split("\\").join("/");
}

function patchPaths(patch: string): string[] {
	return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)].map((m) => (m[1] ?? m[2]).trim());
}

function isSecret(text: string): boolean {
	return SECRET_FILE.test(text) && !SECRET_TEMPLATE.test(text);
}

function checkedHead(cwd: string): string | undefined {
	try {
		const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
		if (git("status", "--porcelain")) return undefined;
		const head = git("rev-parse", "HEAD");
		const marker = readFileSync(resolve(cwd, git("rev-parse", "--git-path", "pi-check-ok")), "utf8").trim();
		return marker === head ? head : undefined;
	} catch {
		return undefined;
	}
}

const block = (reason: string) => ({ block: true, reason: `guard: ${reason}` });

export default function (pi: ExtensionAPI) {
	// No rule ever asks, so the guard fails closed in every mode, with or without UI (RPC has
	// hasUI true). An error inside a rule blocks the call instead of letting it through.
	pi.on("tool_call", async (event, ctx) => {
		try {
			return decide(event.toolName, event.input as Record<string, unknown>, ctx.cwd);
		} catch (error) {
			return block(`could not check this call (${error instanceof Error ? error.message : String(error)})`);
		}
	});
}

function decide(toolName: string, input: Record<string, unknown>, cwd: string) {
	const paths: string[] = [];
	// grep's `pattern` is file content, not a path; find's `pattern` is a path glob.
	for (const key of ["path", "file_path", "filePath", "glob", ...(toolName === "find" ? ["pattern"] : [])]) {
		if (typeof input[key] === "string") paths.push(input[key] as string);
	}
	if (typeof input.patch === "string") paths.push(...patchPaths(input.patch));
	if (typeof input.input === "string") paths.push(...patchPaths(input.input));

	if (paths.some(isSecret)) return block("secret files stay unread; ask the user for the value you need");

	const writes = ["write", "edit", "apply_patch", "multi_edit", "notebook_edit"].includes(toolName);
	if (writes) {
		const hit = paths.map((p) => repoPath(cwd, p)).find((p) => PROTECTED_WRITE.some((r) => r.test(p)));
		if (hit) return block(`${hit} decides what passes; a person changes it`);
	}

	if (toolName !== "bash" && typeof input.command !== "string") return;
	const command = String(input.command ?? "");
	if (isSecret(command)) return block("secret files stay unread; ask the user for the value you need");
	for (const [pattern, why] of DESTRUCTIVE_BASH) {
		if (pattern.test(command)) return block(`this command ${why}`);
	}
	if (PROTECTED_BASH_WRITE.test(command)) return block(".pi/ and scripts/check.sh decide what passes; a person changes them");
	if (/\bgit\s+push\b/.test(command) && !checkedHead(cwd)) {
		return block("run `bash scripts/check.sh` on a clean tree first; push needs it to pass on the current HEAD");
	}
}
