#!/usr/bin/env node
// detect: print GitHub step outputs describing whether pi-claude-code HEAD
//   changed the files the guest installs (src/ and LICENSE) relative to the
//   pinned revision. A pin that already contains HEAD (an unmerged upstream PR
//   head) is kept.
// pin REVISION: write REVISION to packages/claude-cage/guest/upstream.json.
//   A local patch that REVISION already contains (it reverse-applies, or its
//   upstream source PR/commit is an ancestor of REVISION) is removed. Any other
//   patch is kept; if it no longer applies, the installer check fails and the
//   workflow records the blocked revision.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const defaultGuest = resolve(dirname(fileURLToPath(import.meta.url)), "../packages/claude-cage/guest");
const revisionPattern = /^[0-9a-f]{40}$/;
const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

export function githubRepoSlug(repository) {
	const match = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(repository ?? "");
	return match ? match[1] : undefined;
}

export function parseUpstreamSource(source, repository) {
	const slug = githubRepoSlug(repository);
	if (!slug || typeof source !== "string") return undefined;
	const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const pr = new RegExp(`^https://github\\.com/${escaped}/pull/(\\d+)(?:/.*)?$`, "i").exec(source);
	if (pr) return { kind: "pull", repo: slug, number: Number(pr[1]) };
	const commit = new RegExp(`^https://github\\.com/${escaped}/commit/([0-9a-f]{40})(?:/.*)?$`, "i").exec(source);
	if (commit) return { kind: "commit", repo: slug, sha: commit[1].toLowerCase() };
	return undefined;
}

function isAncestor(sha, revision, cwd) {
	try {
		execFileSync("git", ["merge-base", "--is-ancestor", sha, revision], { cwd, stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

async function mergedPullRequestCommit(repo, number, { fetchImpl = fetch, token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN } = {}) {
	const headers = {
		Accept: "application/vnd.github+json",
		"User-Agent": "pi-toolkit-claude-cage-upstream",
	};
	if (token) headers.Authorization = `Bearer ${token}`;
	try {
		const response = await fetchImpl(`https://api.github.com/repos/${repo}/pulls/${number}`, {
			headers,
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) {
			console.error(`Warning: GitHub API returned ${response.status} for ${repo}#${number}; keeping patch unless it reverse-applies`);
			return undefined;
		}
		const body = await response.json();
		if (body?.merged === true && revisionPattern.test(body?.merge_commit_sha ?? "")) {
			return body.merge_commit_sha;
		}
		return undefined;
	} catch (error) {
		console.error(`Warning: failed to query ${repo}#${number} (${error instanceof Error ? error.message : String(error)}); keeping patch unless it reverse-applies`);
		return undefined;
	}
}

export function detect({ guestDir = defaultGuest } = {}) {
	const pin = JSON.parse(readFileSync(join(guestDir, "upstream.json"), "utf8"));
	const head = git(["ls-remote", pin.repository, "HEAD"]).split(/\s+/)[0];
	if (!revisionPattern.test(head)) throw new Error(`Cannot resolve ${pin.repository} HEAD`);
	let changed = false;
	if (head !== pin.revision) {
		const work = mkdtempSync(join(tmpdir(), "claude-cage-upstream-"));
		try {
			git(["init", "--quiet"], work);
			const fetchArgs = ["fetch", "--quiet", "--no-tags"];
			if (/^https?:\/\//.test(pin.repository)) fetchArgs.push("--filter=blob:none");
			fetchArgs.push(pin.repository, pin.revision, head);
			git(fetchArgs, work);
			const contained = isAncestor(head, pin.revision, work);
			changed = !contained && git(["diff", "--name-only", pin.revision, head, "--", "src", "LICENSE"], work) !== "";
		} finally {
			rmSync(work, { recursive: true, force: true });
		}
	}
	const compare = `${pin.repository.replace(/\.git$/, "")}/compare/${pin.revision}...${head}`;
	console.log(`changed=${changed}\nrevision=${head}\nshort=${head.slice(0, 12)}\nprevious=${pin.revision}\ncompare=${compare}`);
}

export async function containedPatches(
	revision,
	patches,
	{ repository, gitRepository = repository, guestDir = defaultGuest, fetchImpl = fetch, token } = {},
) {
	if (patches.length === 0) return [];
	const work = mkdtempSync(join(tmpdir(), "claude-cage-patches-"));
	try {
		git(["init", "--quiet", "repo"], work);
		const repo = join(work, "repo");
		const fetchArgs = ["fetch", "--quiet", "--no-tags"];
		if (/^https?:\/\//.test(gitRepository)) fetchArgs.push("--filter=blob:none");
		fetchArgs.push(gitRepository, revision);
		git(fetchArgs, repo);
		git(["checkout", "--quiet", "FETCH_HEAD"], repo);

		const dropped = [];
		for (const patch of patches) {
			try {
				execFileSync("git", ["apply", "--reverse", "--check", join(guestDir, patch.file)], { cwd: repo, stdio: "ignore" });
				dropped.push({ patch, reason: `pi-claude-code ${revision.slice(0, 12)} already contains it (reverse-applied)` });
				continue;
			} catch {
				// Fall through to check whether the upstream source PR/commit is in revision's history.
			}
			const source = parseUpstreamSource(patch.source, repository);
			if (!source) continue;
			if (source.kind === "commit" && isAncestor(source.sha, revision, repo)) {
				dropped.push({ patch, reason: `source commit ${source.sha.slice(0, 12)} is in ${revision.slice(0, 12)}` });
				continue;
			}
			if (source.kind === "pull") {
				const mergeCommit = await mergedPullRequestCommit(source.repo, source.number, { fetchImpl, token });
				if (mergeCommit && isAncestor(mergeCommit, revision, repo)) {
					dropped.push({ patch, reason: `upstream PR #${source.number} was merged as ${mergeCommit.slice(0, 12)}` });
				}
			}
		}
		return dropped;
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

export async function writePin(revision, { guestDir = defaultGuest, gitRepository, fetchImpl = fetch, token } = {}) {
	if (!revisionPattern.test(revision ?? "")) throw new Error("pin needs a 40-character lowercase revision");
	const pinPath = join(guestDir, "upstream.json");
	const pin = JSON.parse(readFileSync(pinPath, "utf8"));
	const patches = pin.patches ?? [];
	const contained = await containedPatches(revision, patches, {
		repository: pin.repository,
		gitRepository: gitRepository ?? pin.repository,
		guestDir,
		fetchImpl,
		token,
	});
	const droppedPatches = new Set(contained.map(({ patch }) => patch));
	for (const { patch, reason } of contained) {
		unlinkSync(join(guestDir, patch.file));
		console.log(`Dropped ${patch.file}: ${reason}`);
	}
	const next = { ...pin, revision, patches: patches.filter((patch) => !droppedPatches.has(patch)) };
	if (next.patches.length === 0) delete next.patches;
	writeFileSync(pinPath, `${JSON.stringify(next, null, 2)}\n`);
	return { pin: next, dropped: contained };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [command, value] = process.argv.slice(2);
	if (command === "detect") detect();
	else if (command === "pin") await writePin(value);
	else {
		console.error("Usage: check-claude-cage-upstream.mjs detect | pin REVISION");
		process.exit(2);
	}
}
