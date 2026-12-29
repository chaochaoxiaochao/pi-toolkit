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

const NOW = Date.UTC(2026, 9, 13, 12, 0, 0);
const ACCOUNT_A = "account-aaaa";
const ACCOUNT_B = "account-bbbb";

function subscriptionPayload({ expiresAt = "2027-01-17T08:54:02+00:00", plan = "plus", renew = false, active = true } = {}) {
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
		expiresAtMs: Date.parse("2027-01-17T08:54:02+00:00"),
		cancelsAtMs: Date.parse("2027-01-17T08:54:02+00:00"),
		willRenew: false,
		observedAtMs: NOW,
	});
	assert.equal(normalizeSubscriptionResponse({ entitlement: { expires_at: 1_700_000_000 } }, NOW).expiresAtMs, 1_700_000_000_000);
	assert.equal(storedSubscription({ cooldowns: {}, subscription }).expiresAtMs, subscription.expiresAtMs);
	assert.equal(storedSubscription({ cooldowns: {} }), undefined);
}

// Description covers active renewing, cancelled and lapsed subscriptions in short form.
{
	const expiry = Date.parse("2027-01-17T08:54:02+00:00");
	assert.equal(
		describeSubscription({ plan: "plus", hasActiveSubscription: true, expiresAtMs: expiry, willRenew: true, observedAtMs: NOW }, NOW),
		"Plus 订阅 2027-01-17 到期，自动续订",
	);
	assert.equal(
		describeSubscription({ plan: "pro", hasActiveSubscription: true, expiresAtMs: NOW + 3 * 86_400_000, willRenew: false, observedAtMs: NOW }, NOW),
		"Pro 订阅 2026-10-16 到期（剩 3 天），不自动续订",
	);
	assert.equal(describeSubscription({ plan: "plus", hasActiveSubscription: false, observedAtMs: NOW }, NOW), "Plus 订阅已失效");
	assert.equal(describeSubscription({ expiresAtMs: NOW - 86_400_000, observedAtMs: NOW }, NOW), "订阅 2026-10-12 已到期");
	assert.equal(describeSubscription(undefined, NOW), undefined);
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
	assert.equal(subscription.expiresAtMs, Date.parse("2027-01-17T08:54:02+00:00"));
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
