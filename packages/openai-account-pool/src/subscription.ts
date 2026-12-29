import { ensureFreshAccountCredential, type PoolAccount } from "./auth.ts";
import { recordSubscription } from "./availability.ts";
import type { AccountStateRecord, AccountSubscription } from "./store.ts";
import { readJsonBounded } from "./usage.ts";

/** ChatGPT's read-only subscription endpoint. Private and not guaranteed stable. */
export const CODEX_SUBSCRIPTIONS_ENDPOINT = "https://chatgpt.com/backend-api/subscriptions";

const MAX_SUBSCRIPTION_BODY_BYTES = 64 * 1024;
const DEFAULT_SUBSCRIPTION_TIMEOUT_MS = 10_000;
const MILLISECOND_EPOCH_FLOOR = 1e10;
const ONE_DAY_MS = 24 * 60 * 60 * 1_000;
const SUBSCRIPTION_CONCURRENCY = 3;
const SOON_DAYS = 14;
const PLAN_PATTERN = /^[a-z0-9_-]{1,32}$/i;

function finite(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** Accepts ISO timestamps and epoch seconds or milliseconds, dropping anything implausible. */
function timestampMs(value: unknown): number | undefined {
	if (typeof value === "string") {
		// Date.parse alone accepts "0" and rolls February 30 into March.
		const date = /^\d{4}-\d{2}-\d{2}(?=T|$)/.exec(value)?.[0];
		if (!date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return undefined;
		return sanitizeTimestamp(Date.parse(value));
	}
	const raw = finite(value);
	if (raw === undefined || raw <= 0) return undefined;
	return sanitizeTimestamp(raw > MILLISECOND_EPOCH_FLOOR ? raw : raw * 1_000);
}

function sanitizePlan(value: unknown): string | undefined {
	return typeof value === "string" && PLAN_PATTERN.test(value) ? value : undefined;
}

/** Normalizes one subscriptions response into the non-secret state we persist. */
export function normalizeSubscriptionResponse(value: unknown, now: number): AccountSubscription {
	const root = recordOf(value);
	if (!root) throw new Error("Codex subscription response is not an object.");
	// The entitlement is what carries the expiry; tolerate a flat shape from a changing backend.
	const entitlement = recordOf(root.entitlement) ?? root;
	const lastActive = recordOf(root.last_active_subscription);
	const hasActiveSubscription =
		typeof entitlement.has_active_subscription === "boolean" ? entitlement.has_active_subscription : undefined;
	const expiresAtMs = timestampMs(entitlement.expires_at);
	const cancelsAtMs = timestampMs(entitlement.cancels_at);
	const willRenew = typeof lastActive?.will_renew === "boolean" ? lastActive.will_renew : undefined;
	const plan = sanitizePlan(root.plan_type) ?? sanitizePlan(entitlement.plan_type);
	if (
		hasActiveSubscription === undefined &&
		expiresAtMs === undefined &&
		cancelsAtMs === undefined &&
		willRenew === undefined &&
		plan === undefined
	) {
		throw new Error("Codex subscription response contains no usable subscription data.");
	}
	return {
		...(hasActiveSubscription !== undefined ? { hasActiveSubscription } : {}),
		...(plan ? { plan } : {}),
		...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
		...(cancelsAtMs !== undefined ? { cancelsAtMs } : {}),
		...(willRenew !== undefined ? { willRenew } : {}),
		observedAtMs: now,
	};
}

/** Fetches the subscription for one account. Tokens are used only in request headers. */
export async function fetchAccountSubscription(input: {
	credential: Record<string, unknown>;
	accountId: string;
	now?: () => number;
	fetch?: typeof globalThis.fetch;
	signal?: AbortSignal;
	timeoutMs?: number;
}): Promise<AccountSubscription> {
	const access = typeof input.credential.access === "string" ? input.credential.access : undefined;
	if (!access) throw new Error("Codex account has no access token.");
	const controller = new AbortController();
	const abort = () => controller.abort(input.signal?.reason);
	if (input.signal?.aborted) abort();
	else input.signal?.addEventListener("abort", abort, { once: true });
	const timer = setTimeout(() => controller.abort(new Error("subscription_timeout")), input.timeoutMs ?? DEFAULT_SUBSCRIPTION_TIMEOUT_MS);
	try {
		const url = `${CODEX_SUBSCRIPTIONS_ENDPOINT}?account_id=${encodeURIComponent(input.accountId)}`;
		const response = await (input.fetch ?? globalThis.fetch)(url, {
			method: "GET",
			headers: {
				Authorization: `Bearer ${access}`,
				"ChatGPT-Account-Id": input.accountId,
				Accept: "application/json",
			},
			signal: controller.signal,
		});
		if (!response.ok) throw new Error(`Codex subscription request failed (${response.status}).`);
		const now = (input.now ?? (() => Date.now()))();
		return normalizeSubscriptionResponse(await readJsonBounded(response, MAX_SUBSCRIPTION_BODY_BYTES), now);
	} finally {
		clearTimeout(timer);
		input.signal?.removeEventListener("abort", abort);
	}
}

function sanitizeTimestamp(value: unknown): number | undefined {
	const raw = finite(value);
	return raw !== undefined && raw > 0 && Number.isFinite(new Date(raw).getTime()) ? raw : undefined;
}

export function storedSubscription(record: AccountStateRecord | undefined): AccountSubscription | undefined {
	const raw = record?.subscription;
	if (typeof raw !== "object" || raw === null) return undefined;
	const observedAtMs = sanitizeTimestamp(raw.observedAtMs);
	if (observedAtMs === undefined) return undefined;
	const hasActiveSubscription = typeof raw.hasActiveSubscription === "boolean" ? raw.hasActiveSubscription : undefined;
	const willRenew = typeof raw.willRenew === "boolean" ? raw.willRenew : undefined;
	const plan = sanitizePlan(raw.plan);
	const expiresAtMs = sanitizeTimestamp(raw.expiresAtMs);
	const cancelsAtMs = sanitizeTimestamp(raw.cancelsAtMs);
	if (
		hasActiveSubscription === undefined &&
		willRenew === undefined &&
		plan === undefined &&
		expiresAtMs === undefined &&
		cancelsAtMs === undefined
	) {
		return undefined;
	}
	return {
		...(hasActiveSubscription !== undefined ? { hasActiveSubscription } : {}),
		...(plan ? { plan } : {}),
		...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
		...(cancelsAtMs !== undefined ? { cancelsAtMs } : {}),
		...(willRenew !== undefined ? { willRenew } : {}),
		observedAtMs,
	};
}

function dateText(atMs: number): string {
	const at = new Date(atMs);
	const month = String(at.getMonth() + 1).padStart(2, "0");
	const day = String(at.getDate()).padStart(2, "0");
	return `${at.getFullYear()}-${month}-${day}`;
}

/** Short non-secret sentence for the status line, e.g. `Plus 订阅 2027-01-17 到期，不自动续订`. */
export function describeSubscription(subscription: AccountSubscription | undefined, now = Date.now()): string | undefined {
	if (!subscription) return undefined;
	if (subscription.plan?.toLowerCase() === "free") return "Free · 免费套餐";
	const plan = subscription.plan ? `${subscription.plan[0].toUpperCase()}${subscription.plan.slice(1)}` : undefined;
	const name = plan ? `${plan} 订阅` : "订阅";
	const expiresAtMs = subscription.expiresAtMs ?? subscription.cancelsAtMs;
	if (expiresAtMs !== undefined && expiresAtMs <= now) return `${name}已于 ${dateText(expiresAtMs)} 到期`;
	if (subscription.hasActiveSubscription === false) return `${name}已失效`;
	const parts: string[] = [];
	if (expiresAtMs !== undefined) {
		const days = Math.ceil((expiresAtMs - now) / ONE_DAY_MS);
		parts.push(`${dateText(expiresAtMs)} 到期${days <= SOON_DAYS ? `（剩 ${days} 天）` : ""}`);
	}
	if (subscription.willRenew === false) parts.push("不自动续订");
	else if (subscription.willRenew === true) parts.push("自动续订");
	if (parts.length === 0) return name;
	return `${name} ${parts.join("，")}`;
}

/**
 * Refreshes subscriptions with bounded concurrency. Used by `/codex_pool status` only: the model request
 * path has no use for it. A failed account is reported but never blocks the rest.
 */
export async function refreshPoolSubscriptions(input: {
	authPath: string;
	statePath: string;
	accounts: readonly PoolAccount[];
	refresh: (credential: Record<string, unknown>, signal?: AbortSignal) => Promise<Record<string, unknown>>;
	now?: () => number;
	fetch?: typeof globalThis.fetch;
	signal?: AbortSignal;
	timeoutMs?: number;
}): Promise<SubscriptionRefreshResult[]> {
	const results: SubscriptionRefreshResult[] = [];
	const pending = [...input.accounts].sort((left, right) => left.ordinal - right.ordinal).entries();
	async function worker() {
		for (const [index, account] of pending) {
			input.signal?.throwIfAborted();
			try {
				const fresh = await ensureFreshAccountCredential({
					authPath: input.authPath,
					account,
					refresh: (credential) => input.refresh(credential, input.signal),
					signal: input.signal,
					now: input.now,
				});
				const observedAtMs = (input.now ?? Date.now)();
				const fetched = await fetchAccountSubscription({
					credential: fresh.credential,
					accountId: account.id,
					now: input.now,
					fetch: input.fetch,
					signal: input.signal,
					timeoutMs: input.timeoutMs,
				});
				// The request start is the latest instant this response can safely disprove.
				const subscription: AccountSubscription = { ...fetched, observedAtMs };
				await recordSubscription({ statePath: input.statePath, account, subscription });
				results[index] = { account, subscription };
			} catch {
				if (input.signal?.aborted) throw input.signal.reason ?? new Error("Request was aborted");
				results[index] = { account, error: "subscription_unavailable" };
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(SUBSCRIPTION_CONCURRENCY, input.accounts.length) }, worker));
	return results;
}

export interface SubscriptionRefreshResult {
	account: PoolAccount;
	subscription?: AccountSubscription;
	error?: string;
}
