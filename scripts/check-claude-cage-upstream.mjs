#!/usr/bin/env node
// detect: print GitHub step outputs describing whether pi-claude-code HEAD
//   changed the files the guest installs (src/ and LICENSE) relative to the
//   pinned revision. A pin that already contains HEAD (an unmerged upstream PR
//   head) is kept.
// pin REVISION: write REVISION to packages/claude-cage/guest/upstream.json.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pinPath = resolve(dirname(fileURLToPath(import.meta.url)), "../packages/claude-cage/guest/upstream.json");
const pin = JSON.parse(readFileSync(pinPath, "utf8"));
const revisionPattern = /^[0-9a-f]{40}$/;
const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

function detect() {
	const head = git(["ls-remote", pin.repository, "HEAD"]).split(/\s+/)[0];
	if (!revisionPattern.test(head)) throw new Error(`Cannot resolve ${pin.repository} HEAD`);
	let changed = false;
	if (head !== pin.revision) {
		const work = mkdtempSync(join(tmpdir(), "claude-cage-upstream-"));
		try {
			git(["init", "--quiet"], work);
			git(["fetch", "--quiet", "--no-tags", "--filter=blob:none", pin.repository, pin.revision, head], work);
			let contained = true;
			try {
				git(["merge-base", "--is-ancestor", head, pin.revision], work);
			} catch {
				contained = false;
			}
			changed = !contained && git(["diff", "--name-only", pin.revision, head, "--", "src", "LICENSE"], work) !== "";
		} finally {
			rmSync(work, { recursive: true, force: true });
		}
	}
	const compare = `${pin.repository.replace(/\.git$/, "")}/compare/${pin.revision}...${head}`;
	console.log(`changed=${changed}\nrevision=${head}\nshort=${head.slice(0, 12)}\nprevious=${pin.revision}\ncompare=${compare}`);
}

function write(revision) {
	if (!revisionPattern.test(revision ?? "")) throw new Error("pin needs a 40-character lowercase revision");
	// install.sh reads the revision from its own line of this two-space layout.
	writeFileSync(pinPath, `${JSON.stringify({ ...pin, revision }, null, 2)}\n`);
}

const [command, value] = process.argv.slice(2);
if (command === "detect") detect();
else if (command === "pin") write(value);
else {
	console.error("Usage: check-claude-cage-upstream.mjs detect | pin REVISION");
	process.exit(2);
}
