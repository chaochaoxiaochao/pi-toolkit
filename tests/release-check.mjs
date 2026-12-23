import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The release gate correctly includes uncommitted changes. Test routing in an
// isolated Git fixture rather than assuming the developer's worktree is clean.
const root = mkdtempSync(join(tmpdir(), "release-routing-"));
mkdirSync(join(root, "scripts"));
mkdirSync(join(root, "common", "toolkit-core"), { recursive: true });
writeFileSync(join(root, "common", "toolkit-core", "package.json"), JSON.stringify({ name: "@maxiaochao/pi-toolkit-core", version: "0.1.0", scripts: { test: "true" } }));
copyFileSync(new URL("../scripts/release-check.sh", import.meta.url), join(root, "scripts/release-check.sh"));
for (const slug of ["claude-cage", "openai-account-pool", "background-tasks", "herdr-subagents", "worktree"]) {
	mkdirSync(join(root, "packages", slug), { recursive: true });
	copyFileSync(new URL(`../packages/${slug}/package.json`, import.meta.url), join(root, "packages", slug, "package.json"));
}
const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root, stdio: "ignore" });
git("init", "-q"); git("add", "."); git("commit", "-qm", "fixture");

function plan(slugs, extraEnv = {}) {
	const args = Array.isArray(slugs) ? slugs : slugs ? [slugs] : [];
	return execFileSync("bash", ["scripts/release-check.sh", ...args], {
		encoding: "utf8",
		cwd: root,
		// Keep routing fixtures independent of changes since the latest release tag.
		env: { ...process.env, RELEASE_CHECK_DRY_RUN: "1", RELEASE_CHECK_BASE_TAG: "HEAD", ...extraEnv },
	});
}

try {
	const cage = plan("claude-cage");
	assert.match(cage, /npm --prefix packages\/claude-cage run test:upstream/);
	assert.match(cage, /npm --prefix packages\/claude-cage run test:wired/);
	const accountPool = plan("openai-account-pool");
	assert.match(accountPool, /node tests\/package-layout\.mjs/);
	assert.match(accountPool, /npm --prefix packages\/openai-account-pool test/);
	assert.match(accountPool, /npm --prefix packages\/openai-account-pool run load-test/);
	assert.match(accountPool, /node scripts\/pack-package\.mjs \.\/packages\/openai-account-pool --dry-run/);
	assert.doesNotMatch(accountPool, /npm test/);
	assert.doesNotMatch(accountPool, /packages\/herdr-subagents (?:test|run test:real-herdr)/);
	assert.match(accountPool, /real Herdr child Agent smoke skipped \(Herdr is unchanged\)/);

	const backgroundTasks = plan("background-tasks");
	assert.match(backgroundTasks, /npm --prefix packages\/background-tasks test/);
	assert.match(backgroundTasks, /npm --prefix packages\/background-tasks run load-test/);
	assert.match(backgroundTasks, /node tests\/bundled-core\.mjs/);
	assert.match(backgroundTasks, /tests\/shared-session-runtime\.mjs/);
	assert.match(backgroundTasks, /run load-test -- --toolkit/);
	assert.match(backgroundTasks, /node scripts\/pack-package\.mjs \.\/packages\/background-tasks --dry-run/);
	assert.doesNotMatch(backgroundTasks, /packages\/herdr-subagents (?:test|run test:real-herdr)/);

	const herdr = plan("herdr-subagents");
	assert.match(herdr, /npm --prefix packages\/herdr-subagents test/);
	assert.match(herdr, /npm --prefix packages\/herdr-subagents run load-test/);
	assert.match(herdr, /node tests\/bundled-core\.mjs/);
	assert.match(herdr, /tests\/shared-session-runtime\.mjs/);
	assert.match(herdr, /run load-test -- --toolkit/);
	assert.match(herdr, /npm --prefix packages\/herdr-subagents run test:real-herdr/);

	const worktree = plan("worktree");
	assert.match(worktree, /npm --prefix packages\/worktree test/);
	assert.doesNotMatch(worktree, /npm --prefix packages\/worktree run load-test/);

	const rootPlan = plan(undefined, { RELEASE_CHECK_BASE_TAG: "HEAD" });
	assert.match(rootPlan, /npm run test:root/);
	assert.match(rootPlan, /npm run load-test:root/);
	assert.doesNotMatch(rootPlan, /packages\/herdr-subagents test/);
	assert.doesNotMatch(rootPlan, /run test:real-herdr/);

	appendFileSync(join(root, "packages/herdr-subagents/package.json"), "\n");
	assert.match(plan("openai-account-pool"), /run test:real-herdr/, "Uncommitted Herdr changes must still require its smoke check");
	git("checkout", "--", "packages/herdr-subagents/package.json");
	appendFileSync(join(root, "common/toolkit-core/package.json"), "\n");
	const core = plan("background-tasks");
	assert.match(core, /npm --prefix common\/toolkit-core test/);
	assert.match(core, /npm --prefix packages\/herdr-subagents test/);
	assert.match(core, /npm --prefix packages\/herdr-subagents run load-test/);
	assert.match(core, /node tests\/bundled-core\.mjs/);
	assert.match(core, /tests\/shared-session-runtime\.mjs/);
	assert.match(core, /run load-test -- --toolkit/);
	assert.match(core, /npm --prefix packages\/herdr-subagents run test:real-herdr/);
	const rootCore = plan(undefined);
	assert.match(rootCore, /npm run test:root/);
	assert.match(rootCore, /run load-test -- --toolkit/);
	assert.doesNotMatch(rootCore, /npm --prefix common\/toolkit-core test/);

	// Multi-package coordinated release routing
	git("checkout", "--", "common/toolkit-core/package.json");
	const multi = plan(["claude-cage", "worktree"]);
	assert.equal((multi.match(/node tests\/package-layout\.mjs/g) ?? []).length, 1);
	assert.match(multi, /npm --prefix packages\/claude-cage test/);
	assert.match(multi, /npm --prefix packages\/claude-cage run test:upstream/);
	assert.match(multi, /npm --prefix packages\/claude-cage run test:wired/);
	assert.match(multi, /node scripts\/pack-package\.mjs \.\/packages\/claude-cage --dry-run/);
	assert.match(multi, /npm --prefix packages\/worktree test/);
	assert.doesNotMatch(multi, /npm --prefix packages\/worktree run load-test/);
	assert.match(multi, /node scripts\/pack-package\.mjs \.\/packages\/worktree --dry-run/);
	assert.doesNotMatch(multi, /run test:real-herdr/);

	appendFileSync(join(root, "common/toolkit-core/package.json"), "\n");
	const multiCore = plan(["background-tasks", "herdr-subagents"]);
	assert.equal((multiCore.match(/npm --prefix packages\/background-tasks test/g) ?? []).length, 1);
	assert.equal((multiCore.match(/npm --prefix packages\/herdr-subagents test/g) ?? []).length, 1);
	assert.equal((multiCore.match(/node tests\/bundled-core\.mjs/g) ?? []).length, 1);
	assert.equal((multiCore.match(/npm --prefix packages\/herdr-subagents run test:real-herdr/g) ?? []).length, 1);
	assert.match(multiCore, /npm --prefix common\/toolkit-core test/);

	assert.throws(() => plan(["worktree", "worktree"]), /duplicate child package/);
	console.log("Release check routing tests passed");
} finally {
	rmSync(root, { recursive: true, force: true });
}
