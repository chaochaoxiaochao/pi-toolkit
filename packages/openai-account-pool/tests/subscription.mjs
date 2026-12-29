import assert from "node:assert/strict";

import { commitAccount, loadPoolSnapshot } from "../src/auth.ts";
import { recordSuccess } from "../src/availability.ts";
import { poolStatus } from "../src/enrollment.ts";
import { poolStatePathFor, readPoolState } from "../src/store.ts";
import {
	CODEX_SUBSCRIPTIONS_ENDPOINT,
	describeSubscription,
	fetchAccountSubscription,
	normalizeSubscriptionResponse,
	refreshPoolSubscriptions,
	storedSubscription,
} from "../src/subscription.ts";
import { fakeAccessToken, fakeCredential, makeAgentDir } from "./helpers/fixtures.mjs";

const NOW = new Date(2026, 9, 13, 12).getTime();
const ACCOUNT_A = "account-aaaa";
const ACCOUNT_B = "account-bbbb";

function subscriptionPayload({ expiresAt = new Date(2027, 0, 17, 12).toISOString(), plan = "plus", renew = false, active = true } = {}) {
	return {
		plan_type: plan,
		entitlement: {
			has_active_subscription: active,
			expires_at: expiresAt,
			renews_at: expiresAt,
			cancels_at: expiresAt,
		},
		last_active_subscription: { will_renew: renew },
	};
}

function response(payload, status = 200) {
	return new Response(typeof payload === "string" ? payload : JSON.stringify(payload), {
		status,
		headers: { "content-type": "application/json" },
	});
}

async function setupPool(credentials = [
	fakeCredential(ACCOUNT_A, { now: NOW, email: "a@example.com", plan: "plus" }),
	fakeCredential(ACCOUNT_B, { now: NOW, email: "b@example.com", plan: "plus" }),
]) {
	const agent = makeAgentDir();
	for (const credential of credentials) await commitAccount({ authPath: agent.authPath, credential, now: NOW });
	return { agent, statePath: poolStatePathFor(agent.directory), snapshot: await loadPoolSnapshot(agent.authPath) };
}

// Normalization reads the entitlement expiry, plan and renewal flag without keeping other fields.
{
	const subscription = normalizeSubscriptionResponse(subscriptionPayload(), NOW);
	assert.deepEqual(subscription, {
		hasActiveSubscription: true,
		plan: "plus",
		expiresAtMs: new Date(2027, 0, 17, 12).getTime(),
		cancelsAtMs: new Date(2027, 0, 17, 12).getTime(),
		willRenew: false,
		observedAtMs: NOW,
	});
	assert.equal(normalizeSubscriptionResponse({ entitlement: { expires_at: 1_700_000_000 } }, NOW).expiresAtMs, 1_700_000_000_000);
	assert.equal(storedSubscription({ cooldowns: {}, subscription }).expiresAtMs, subscription.expiresAtMs);
	assert.equal(storedSubscription({ cooldowns: {} }), undefined);
}

// Description covers active renewing, cancelled and lapsed subscriptions in short form.
{
	const expiry = new Date(2027, 0, 17, 12).getTime();
	assert.equal(
		describeSubscription({ plan: "plus", hasActiveSubscription: true, expiresAtMs: expiry, willRenew: true, observedAtMs: NOW }, NOW),
		"Plus 订阅 2027-01-17 到期，自动续订",
	);
	assert.equal(
		describeSubscription({ plan: "pro", hasActiveSubscription: true, expiresAtMs: NOW + 3 * 86_400_000, willRenew: false, observedAtMs: NOW }, NOW),
		"Pro 订阅 2026-10-16 到期（剩 3 天），不自动续订",
	);
	assert.equal(describeSubscription({ plan: "plus", hasActiveSubscription: false, observedAtMs: NOW }, NOW), "Plus 订阅已失效");
	assert.equal(describeSubscription({ expiresAtMs: NOW - 86_400_000, observedAtMs: NOW }, NOW), "订阅已于 2026-10-12 到期");
	assert.equal(describeSubscription({ plan: "free", hasActiveSubscription: false, observedAtMs: NOW }, NOW), "Free · 免费套餐");
	assert.equal(describeSubscription({ plan: "plus", hasActiveSubscription: false, expiresAtMs: NOW - 1, observedAtMs: NOW }, NOW), "Plus 订阅已于 2026-10-13 到期");
	assert.equal(describeSubscription(undefined, NOW), undefined);
	for (const expires_at of [1e19, "0", "2027-02-30T12:00:00Z"]) {
		assert.throws(() => normalizeSubscriptionResponse({ expires_at }, NOW), /no usable/);
	}
	assert.equal(storedSubscription({ cooldowns: {}, subscription: { expiresAtMs: 1e19, observedAtMs: NOW } }), undefined);
}

// The endpoint receives the bearer token and account selector, and never exposes them in errors.
{
	const token = fakeAccessToken(ACCOUNT_A);
	let call;
	const subscription = await fetchAccountSubscription({
		credential: { access: token },
		accountId: ACCOUNT_A,
		now: () => NOW,
		fetch: async (input, init) => {
			call = { input: String(input), init };
			return response(subscriptionPayload());
		},
	});
	assert.equal(call.input, `${CODEX_SUBSCRIPTIONS_ENDPOINT}?account_id=${ACCOUNT_A}`);
	assert.equal(call.init.method, "GET");
	assert.equal(call.init.headers.Authorization, `Bearer ${token}`);
	assert.equal(call.init.headers["ChatGPT-Account-Id"], ACCOUNT_A);
	assert.equal(subscription.expiresAtMs, new Date(2027, 0, 17, 12).getTime());
	const secret = "never-print-this-token";
	for (const fetch of [
		async () => response({ detail: "must specify either organization_id or account_id" }, 400),
		async () => response("not-json"),
		async () => response({ unrelated: true }),
		async () => response("x".repeat(64 * 1024 + 1)),
	]) {
		await assert.rejects(
			fetchAccountSubscription({ credential: { access: secret }, accountId: ACCOUNT_A, fetch, now: () => NOW }),
			(error) => error instanceof Error && !error.message.includes(secret),
		);
	}
}

// Quota reaches the TUI before slow subscriptions. Three workers share the queue.
{
	const ids = [ACCOUNT_A, ACCOUNT_B, "account-cccc", "account-dddd"];
	const { agent, statePath } = await setupPool(ids.map((id) => fakeCredential(id, { now: NOW })));
	const gate = Promise.withResolvers();
	const timer = setTimeout(gate.resolve, 2_000);
	let quota;
	let active = 0;
	let peak = 0;
	try {
		const status = await poolStatus({
			authPath: agent.authPath, statePath, now: NOW,
			refresh: async (credential) => credential,
			onUsage: (status) => { quota = status; },
			fetch: async (url, init) => {
				if (!String(url).startsWith(CODEX_SUBSCRIPTIONS_ENDPOINT)) {
					return response({ rate_limit: { allowed: false, limit_reached: true } });
				}
				assert.equal(quota.accounts[0].state, "cooling");
				peak = Math.max(peak, ++active);
				if (active === 3) setTimeout(gate.resolve, 50);
				await gate.promise;
				active--;
				return response({ plan_type: init.headers["ChatGPT-Account-Id"] });
			},
		});
		assert.equal(peak, 3);
		assert.ok(quota.accounts.every((line) => !line.subscription));
		assert.deepEqual(status.accounts.map((line) => line.subscription), ids.map((id) => `${id.replace("account", "Account")} 订阅`));
	} finally {
		clearTimeout(timer);
		agent.dispose();
	}
}

// A failed lookup is isolated per account and older observations never replace newer ones.
{
	const { agent, statePath, snapshot } = await setupPool();
	try {
		const results = await refreshPoolSubscriptions({
			authPath: agent.authPath,
			statePath,
			accounts: snapshot.accounts,
			refresh: async (credential) => credential,
			now: () => NOW,
			fetch: async (_input, init) => init.headers["ChatGPT-Account-Id"] === ACCOUNT_A
				? response({}, 500)
				: response(subscriptionPayload({ plan: "pro" })),
		});
		assert.equal(results[0].error, "subscription_unavailable");
		assert.equal(results[1].subscription.plan, "pro");
		const state = await readPoolState(statePath);
		assert.equal(state.accounts[ACCOUNT_A]?.subscription, undefined);
		assert.equal(state.accounts[ACCOUNT_B].subscription.observedAtMs, NOW);

		await refreshPoolSubscriptions({
			authPath: agent.authPath,
			statePath,
			accounts: [snapshot.accounts[1]],
			refresh: async (credential) => credential,
			now: () => NOW - 60_000,
			fetch: async () => response(subscriptionPayload({ plan: "plus" })),
		});
		assert.equal((await readPoolState(statePath)).accounts[ACCOUNT_B].subscription.plan, "pro");
	} finally {
		agent.dispose();
	}
}

// Status shows the subscription from cache when the live lookup fails, and a success keeps it.
{
	const { agent, statePath, snapshot } = await setupPool([fakeCredential(ACCOUNT_A, { now: NOW })]);
	try {
		await refreshPoolSubscriptions({
			authPath: agent.authPath,
			statePath,
			accounts: snapshot.accounts,
			refresh: async (credential) => credential,
			now: () => NOW,
			fetch: async () => response(subscriptionPayload()),
		});
		await recordSuccess({ statePath, account: snapshot.accounts[0], requestStartedAtMs: NOW + 1_000 });
		const cached = await poolStatus({ authPath: agent.authPath, statePath, now: NOW + 2_000 });
		assert.match(cached.accounts[0].subscription, /Plus 订阅 2027-01-17 到期/);
		const offline = await poolStatus({
			authPath: agent.authPath,
			statePath,
			now: NOW + 2_000,
			refresh: async (credential) => credential,
			fetch: async () => response({}, 503),
		});
		assert.match(offline.accounts[0].subscription, /Plus 订阅 2027-01-17 到期/);
	} finally {
		agent.dispose();
	}
}

console.log("Subscription tests passed");
