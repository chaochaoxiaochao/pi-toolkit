import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { githubRepoSlug, parseUpstreamSource, writePin } from "../scripts/check-claude-cage-upstream.mjs";

function git(args, cwd) {
	return execFileSync(
		"git",
		["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
		{ cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
	).trim();
}

function createFixtureUpstream() {
	const root = mkdtempSync(join(tmpdir(), "claude-cage-upstream-test-"));
	const upstream = join(root, "upstream");
	mkdirSync(join(upstream, "src"), { recursive: true });
	git(["init", "--quiet"], upstream);
	const baseContent = [
		"export function alpha() {",
		"  return 1;",
		"}",
		"",
		"export function beta() {",
		"  return 2;",
		"}",
		"",
		"export function gamma() {",
		"  return 3;",
		"}",
		"",
	].join("\n");
	writeFileSync(join(upstream, "src/claude-cli.ts"), baseContent);
	git(["add", "."], upstream);
	git(["commit", "-qm", "base"], upstream);
	const baseSha = git(["rev-parse", "HEAD"], upstream);

	const prContent = [
		"export function alpha() {",
		"  return 1;",
		"}",
		"",
		"export function beta() {",
		"  return 20;",
		"}",
		"",
		"export function gamma() {",
		"  return 3;",
		"}",
		"",
	].join("\n");
	writeFileSync(join(upstream, "src/claude-cli.ts"), prContent);
	const patchText = `${git(["diff"], upstream)}\n`;
	git(["add", "."], upstream);
	git(["commit", "-qm", "Merge PR #35"], upstream);
	const mergedPrSha = git(["rev-parse", "HEAD"], upstream);

	// Modify a context line right above beta() so git apply --reverse --check fails on HEAD.
	const driftedContent = [
		"export function alpha() {",
		"  return 1;",
		"}",
		"",
		"// Neighboring upstream change after PR #35.",
		"export function beta() {",
		"  return 20;",
		"}",
		"",
		"export function gamma() {",
		"  return 3;",
		"}",
		"",
	].join("\n");
	writeFileSync(join(upstream, "src/claude-cli.ts"), driftedContent);
	git(["add", "."], upstream);
	git(["commit", "-qm", "neighbor change"], upstream);
	const headSha = git(["rev-parse", "HEAD"], upstream);

	// Create an unrelated commit on another branch (not an ancestor of headSha).
	git(["checkout", "-qb", "side", baseSha], upstream);
	writeFileSync(join(upstream, "src/other.ts"), "export const side = true;\n");
	git(["add", "."], upstream);
	git(["commit", "-qm", "side commit"], upstream);
	const sideSha = git(["rev-parse", "HEAD"], upstream);
	git(["checkout", "-q", headSha], upstream);

	return { root, upstream, baseSha, mergedPrSha, headSha, sideSha, patchText };
}

function setupGuest(root, name, { revision, patches, patchText }) {
	const guestDir = join(root, name);
	mkdirSync(join(guestDir, "patches"), { recursive: true });
	for (const patch of patches) {
		writeFileSync(join(guestDir, patch.file), patchText);
	}
	writeFileSync(
		join(guestDir, "upstream.json"),
		`${JSON.stringify({
			repository: "https://github.com/example/pi-claude-code.git",
			revision,
			patches,
		}, null, 2)}\n`,
	);
	return guestDir;
}

test("githubRepoSlug and parseUpstreamSource match only same-repo PR and commit URLs", () => {
	assert.equal(githubRepoSlug("https://github.com/earendil-works/pi-claude-code.git"), "earendil-works/pi-claude-code");
	assert.deepEqual(
		parseUpstreamSource("https://github.com/earendil-works/pi-claude-code/pull/35", "https://github.com/earendil-works/pi-claude-code.git"),
		{ kind: "pull", repo: "earendil-works/pi-claude-code", number: 35 },
	);
	const sha = "a".repeat(40);
	assert.deepEqual(
		parseUpstreamSource(`https://github.com/earendil-works/pi-claude-code/commit/${sha}`, "https://github.com/earendil-works/pi-claude-code.git"),
		{ kind: "commit", repo: "earendil-works/pi-claude-code", sha },
	);
	assert.equal(
		parseUpstreamSource("https://github.com/other/repo/pull/35", "https://github.com/earendil-works/pi-claude-code.git"),
		undefined,
	);
});

test("writePin drops a patch when it reverse-applies without querying GitHub", async () => {
	const fixture = createFixtureUpstream();
	try {
		const guestDir = setupGuest(fixture.root, "guest-reverse", {
			revision: fixture.baseSha,
			patches: [{ file: "patches/pr35.patch", source: "https://github.com/example/pi-claude-code/pull/35" }],
			patchText: fixture.patchText,
		});
		let fetchCalls = 0;
		const result = await writePin(fixture.mergedPrSha, {
			guestDir,
			gitRepository: fixture.upstream,
			fetchImpl: async () => {
				fetchCalls += 1;
				throw new Error("should not call fetch");
			},
		});
		assert.equal(fetchCalls, 0);
		assert.equal(result.dropped.length, 1);
		assert.equal(existsSync(join(guestDir, "patches/pr35.patch")), false);
		assert.deepEqual(JSON.parse(readFileSync(join(guestDir, "upstream.json"), "utf8")), {
			repository: "https://github.com/example/pi-claude-code.git",
			revision: fixture.mergedPrSha,
		});
	} finally {
		rmSync(fixture.root, { recursive: true, force: true });
	}
});

test("writePin drops a patch whose upstream PR merged into history even after neighboring context drift", async () => {
	const fixture = createFixtureUpstream();
	try {
		const guestDir = setupGuest(fixture.root, "guest-pr-merged", {
			revision: fixture.baseSha,
			patches: [{ file: "patches/pr35.patch", source: "https://github.com/example/pi-claude-code/pull/35" }],
			patchText: fixture.patchText,
		});
		let requestedUrl = "";
		const result = await writePin(fixture.headSha, {
			guestDir,
			gitRepository: fixture.upstream,
			fetchImpl: async (url) => {
				requestedUrl = String(url);
				return new Response(JSON.stringify({ merged: true, merge_commit_sha: fixture.mergedPrSha }), { status: 200 });
			},
		});
		assert.equal(requestedUrl, "https://api.github.com/repos/example/pi-claude-code/pulls/35");
		assert.equal(result.dropped.length, 1);
		assert.match(result.dropped[0].reason, /upstream PR #35 was merged/);
		assert.equal(existsSync(join(guestDir, "patches/pr35.patch")), false);
		assert.deepEqual(JSON.parse(readFileSync(join(guestDir, "upstream.json"), "utf8")), {
			repository: "https://github.com/example/pi-claude-code.git",
			revision: fixture.headSha,
		});
	} finally {
		rmSync(fixture.root, { recursive: true, force: true });
	}
});

test("writePin drops a patch whose source commit URL is an ancestor of revision", async () => {
	const fixture = createFixtureUpstream();
	try {
		const guestDir = setupGuest(fixture.root, "guest-commit-source", {
			revision: fixture.baseSha,
			patches: [{ file: "patches/pr35.patch", source: `https://github.com/example/pi-claude-code/commit/${fixture.mergedPrSha}` }],
			patchText: fixture.patchText,
		});
		const result = await writePin(fixture.headSha, {
			guestDir,
			gitRepository: fixture.upstream,
			fetchImpl: async () => {
				throw new Error("should not call fetch for commit URLs");
			},
		});
		assert.equal(result.dropped.length, 1);
		assert.equal(existsSync(join(guestDir, "patches/pr35.patch")), false);
	} finally {
		rmSync(fixture.root, { recursive: true, force: true });
	}
});

test("writePin keeps a patch when the PR is unmerged, merged off-branch, or GitHub API fails", async () => {
	const fixture = createFixtureUpstream();
	try {
		for (const [label, response] of [
			["unmerged", () => new Response(JSON.stringify({ merged: false, merge_commit_sha: null }), { status: 200 })],
			["off-branch", () => new Response(JSON.stringify({ merged: true, merge_commit_sha: fixture.sideSha }), { status: 200 })],
			["api-error", () => new Response("rate limited", { status: 403 })],
		]) {
			const guestDir = setupGuest(fixture.root, `guest-${label}`, {
				revision: fixture.baseSha,
				patches: [{ file: "patches/pr35.patch", source: "https://github.com/example/pi-claude-code/pull/35" }],
				patchText: fixture.patchText,
			});
			const result = await writePin(fixture.headSha, {
				guestDir,
				gitRepository: fixture.upstream,
				fetchImpl: async () => response(),
			});
			assert.equal(result.dropped.length, 0, `${label} must keep patch`);
			assert.equal(existsSync(join(guestDir, "patches/pr35.patch")), true, `${label} must not delete patch`);
			const updated = JSON.parse(readFileSync(join(guestDir, "upstream.json"), "utf8"));
			assert.equal(updated.patches?.length, 1, `${label} must preserve patches entry`);
		}
	} finally {
		rmSync(fixture.root, { recursive: true, force: true });
	}
});
