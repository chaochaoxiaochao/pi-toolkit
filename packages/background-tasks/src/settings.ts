import { Key, type KeyId } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_TIMEOUT_CAP = 7200;
export const DEFAULT_PANEL_SHORTCUT: KeyId = "alt+j";
export const DEFAULT_BACKGROUND_SHORTCUT: KeyId = "alt+g";

export interface ShortcutSettings {
	togglePanel: KeyId | null;
	moveToBackground: KeyId | null;
	conflict?: string;
}

const MODIFIERS = ["ctrl", "shift", "alt", "super"] as const;
const SPECIAL_KEYS = new Map<string, string>();
for (const value of Object.values(Key)) {
	if (typeof value === "string") SPECIAL_KEYS.set(value.toLowerCase(), value);
}

const DISPLAY_LABELS: Record<string, string> = {
	ctrl: "Ctrl",
	shift: "Shift",
	alt: "Alt",
	super: "Super",
	escape: "Esc",
	esc: "Esc",
	enter: "Enter",
	return: "Return",
	tab: "Tab",
	space: "Space",
	backspace: "Backspace",
	delete: "Delete",
	insert: "Insert",
	clear: "Clear",
	home: "Home",
	end: "End",
	pageUp: "PageUp",
	pageDown: "PageDown",
	up: "Up",
	down: "Down",
	left: "Left",
	right: "Right",
};

function readRawSettings(agentDir: string): Record<string, unknown> | undefined {
	try {
		const parsed: unknown = JSON.parse(readFileSync(join(agentDir, "background-tasks.json"), "utf8"));
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch {
		// Missing or malformed optional settings should not disable the Bash tool.
	}
	return undefined;
}

export function readTimeoutCap(agentDir: string): number {
	const settings = readRawSettings(agentDir);
	const seconds = settings?.maxTimeout;
	// Node schedules delays larger than a signed 32-bit millisecond value after just 1 ms.
	if (typeof seconds === "number" && Number.isInteger(seconds) && seconds >= DEFAULT_TIMEOUT_CAP && seconds <= Math.floor(0x7fffffff / 1000)) {
		return seconds;
	}
	return DEFAULT_TIMEOUT_CAP;
}

export function parseShortcutKey(value: string): KeyId | undefined {
	let rest = value.trim().toLowerCase();
	if (!rest) return undefined;
	const seen = new Set<string>();
	const mods: string[] = [];
	while (true) {
		const mod = MODIFIERS.find((name) => rest.startsWith(`${name}+`));
		if (!mod) break;
		if (seen.has(mod)) return undefined;
		seen.add(mod);
		mods.push(mod);
		rest = rest.slice(mod.length + 1);
	}
	if (!rest || (rest.includes("+") && rest !== "+")) return undefined;
	let base: string | undefined;
	if (/^[a-z0-9]$/.test(rest)) {
		base = rest;
	} else {
		base = SPECIAL_KEYS.get(rest);
	}
	if (!base) return undefined;
	return (mods.length > 0 ? `${mods.join("+")}+${base}` : base) as KeyId;
}

function canonicalShortcutSignature(key: KeyId): string {
	let rest = key.toLowerCase();
	const mods: string[] = [];
	while (true) {
		const mod = MODIFIERS.find((name) => rest.startsWith(`${name}+`));
		if (!mod) break;
		mods.push(mod);
		rest = rest.slice(mod.length + 1);
	}
	mods.sort();
	if (rest === "esc") rest = "escape";
	else if (rest === "return") rest = "enter";
	return mods.length > 0 ? `${mods.join("+")}+${rest}` : rest;
}

function resolveShortcutValue(raw: unknown, fallback: KeyId): { value: KeyId | null; explicit: boolean } {
	if (raw === undefined) return { value: fallback, explicit: false };
	if (raw === null || raw === false || (Array.isArray(raw) && raw.length === 0)) {
		return { value: null, explicit: true };
	}
	if (typeof raw === "string") {
		if (raw.trim() === "") return { value: null, explicit: true };
		const parsed = parseShortcutKey(raw);
		if (parsed) return { value: parsed, explicit: true };
	}
	return { value: fallback, explicit: false };
}

export function resolveShortcutOverrides(
	base: { togglePanel: { value: KeyId | null; explicit: boolean }; moveToBackground: { value: KeyId | null; explicit: boolean } },
): ShortcutSettings {
	let togglePanel = base.togglePanel.value;
	let moveToBackground = base.moveToBackground.value;
	let conflict: string | undefined;

	if (togglePanel && moveToBackground && canonicalShortcutSignature(togglePanel) === canonicalShortcutSignature(moveToBackground)) {
		if (!base.togglePanel.explicit && base.moveToBackground.explicit) {
			conflict = `background-tasks: shortcuts.moveToBackground ('${moveToBackground}') conflicts with default shortcuts.togglePanel; disabling togglePanel.`;
			togglePanel = null;
		} else {
			conflict = `background-tasks: shortcuts.moveToBackground ('${moveToBackground}') conflicts with shortcuts.togglePanel; disabling moveToBackground.`;
			moveToBackground = null;
		}
	}

	return conflict ? { togglePanel, moveToBackground, conflict } : { togglePanel, moveToBackground };
}

export function readShortcuts(agentDir: string): ShortcutSettings {
	const settings = readRawSettings(agentDir);
	const raw = settings?.shortcuts;
	const shortcutsObj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
	return resolveShortcutOverrides({
		togglePanel: resolveShortcutValue(shortcutsObj?.togglePanel, DEFAULT_PANEL_SHORTCUT),
		moveToBackground: resolveShortcutValue(shortcutsObj?.moveToBackground, DEFAULT_BACKGROUND_SHORTCUT),
	});
}

export function formatShortcutLabel(key: KeyId): string {
	let rest = key as string;
	const parts: string[] = [];
	while (true) {
		const lower = rest.toLowerCase();
		const mod = MODIFIERS.find((name) => lower.startsWith(`${name}+`));
		if (!mod) break;
		parts.push(DISPLAY_LABELS[mod]);
		rest = rest.slice(mod.length + 1);
	}
	if (DISPLAY_LABELS[rest]) {
		parts.push(DISPLAY_LABELS[rest]);
	} else if (/^[a-z]$/.test(rest)) {
		parts.push(rest.toUpperCase());
	} else if (/^f(?:[1-9]|1[0-2])$/.test(rest)) {
		parts.push(rest.toUpperCase());
	} else {
		parts.push(rest);
	}
	return parts.join("+");
}
