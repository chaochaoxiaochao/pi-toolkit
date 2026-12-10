#!/usr/bin/env node
// detect: print GitHub step outputs describing whether pi-claude-code HEAD
//   changed the files the guest installs (src/ and LICENSE) relative to the
//   pinned revision. A pin that already contains HEAD (an unmerged upstream PR
//   head) is kept.
// pin REVISION: write REVISION to packages/claude-cage/guest/upstream.json.
//   A local patch that REVISION already contains (it reverse-applies) is
//   removed. Any other patch is kept; if it no longer applies, the installer
//   check fails and the workflow records the blocked revision.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const guest = resolve(dirname(fileURLToPath(import.meta.url)), "../packages/claude-cage/guest");
const pinPath = join(guest, "upstream.json");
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

function containedPatches(revision, patches) {
	if (patches.length === 0) return [];
	const work = mkdtempSync(join(tmpdir(), "claude-cage-patches-"));
	try {
		git(["init", "--quiet", "repo"], work);
		const repo = join(work, "repo");
		git(["fetch", "--quiet", "--no-tags", "--depth=1", pin.repository, revision], repo);
		git(["checkout", "--quiet", "FETCH_HEAD"], repo);
		return patches.filter(({ file }) => {
			try {
				execFileSync("git", ["apply", "--reverse", "--check", join(guest, file)], { cwd: repo, stdio: "ignore" });
				return true;
			} catch {
				return false;
			}
		});
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

function write(revision) {
	if (!revisionPattern.test(revision ?? "")) throw new Error("pin needs a 40-character lowercase revision");
	const patches = pin.patches ?? [];
	const contained = containedPatches(revision, patches);
	for (const { file } of contained) {
		unlinkSync(join(guest, file));
		console.log(`Dropped ${file}: pi-claude-code ${revision.slice(0, 12)} already contains it`);
	}
	const next = { ...pin, revision, patches: patches.filter((patch) => !contained.includes(patch)) };
	if (next.patches.length === 0) delete next.patches;
	writeFileSync(pinPath, `${JSON.stringify(next, null, 2)}\n`);
}

const [command, value] = process.argv.slice(2);
if (command === "detect") detect();
else if (command === "pin") write(value);
else {
	console.error("Usage: check-claude-cage-upstream.mjs detect | pin REVISION");
	process.exit(2);
}
