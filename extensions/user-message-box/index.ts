import {
	UserMessageComponent,
	type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const ORIGINAL_RENDER = Symbol.for("@maxiaochao/pi-toolkit.user-message-box.original");
const PATCHED_RENDER = Symbol.for("@maxiaochao/pi-toolkit.user-message-box.patched");
const OSC_PROMPT = /\x1b\](?:133|633);[A-Z](?:;[^\x07\x1b]*)?(?:\x07|\x1b\\)/g;
const ANSI_SGR = /\x1b\[([0-9;]*)m/g;
const STYLE_RESETS = [39, 22, 23, 24, 25, 27, 28, 29, 59];
const BG_RESET = "\x1b[49m";
const TITLE = " user ";

type Render = (this: unknown, width: number) => readonly string[];
type Prototype = {
	render: Render;
	[ORIGINAL_RENDER]?: Render;
	[PATCHED_RENDER]?: Render;
};
type Theme = {
	fg(color: string, text: string): string;
	bg?(color: string, text: string): string;
	bold?(text: string): string;
	getBgAnsi?(color: string): string;
};

function removeBackgroundAnsi(text: string): string {
	return text.replace(ANSI_SGR, (_sequence, raw: string) => {
		const params = raw ? raw.split(";").map(Number) : [0];
		const kept: number[] = [];
		for (let index = 0; index < params.length; index++) {
			const value = params[index] ?? 0;
			if (value === 0) {
				kept.push(...STYLE_RESETS);
				continue;
			}
			if (value === 49 || (value >= 40 && value <= 47) || (value >= 100 && value <= 107)) continue;
			if (value === 48) {
				index += params[index + 1] === 5 ? 2 : params[index + 1] === 2 ? 4 : 0;
				continue;
			}
			kept.push(value);
		}
		return kept.length > 0 ? `\x1b[${kept.join(";")}m` : "";
	});
}

function background(theme: Theme | undefined, text: string): string {
	if (!theme) return text;
	try {
		if (theme.getBgAnsi) return `${theme.getBgAnsi("userMessageBg")}${text}${BG_RESET}`;
		if (theme.bg) return theme.bg("userMessageBg", text);
	} catch {
		// Keep the native message readable when a custom theme omits the slot.
	}
	return text;
}

function foreground(theme: Theme | undefined, color: string, text: string): string {
	if (!theme) return text;
	try {
		return theme.fg(color, text);
	} catch {
		return text;
	}
}

function restore(prototype: Prototype): void {
	if (prototype.render === prototype[PATCHED_RENDER] && prototype[ORIGINAL_RENDER]) {
		prototype.render = prototype[ORIGINAL_RENDER];
	}
	delete prototype[ORIGINAL_RENDER];
	delete prototype[PATCHED_RENDER];
}

function patch(prototype: Prototype, getTheme: () => Theme | undefined): void {
	if (prototype.render === prototype[PATCHED_RENDER]) return;
	if (prototype[ORIGINAL_RENDER] || prototype[PATCHED_RENDER]) restore(prototype);
	const original = prototype.render;
	const cache = new WeakMap<object, { source: readonly string[]; width: number; theme: Theme | undefined; output: string[] }>();
	const patched: Render = function renderUserMessageBox(width) {
		const safeWidth = Math.max(0, Math.floor(width));
		if (safeWidth < 8 || typeof this !== "object" || this === null) return original.call(this, safeWidth);
		const innerWidth = safeWidth - 2;
		const source = original.call(this, innerWidth);
		const theme = getTheme();
		const cached = cache.get(this);
		if (cached?.source === source && cached.width === safeWidth && cached.theme === theme) return cached.output;

		const border = (text: string) => foreground(theme, "border", text);
		const labelText = truncateToWidth(TITLE, innerWidth, "");
		const label = foreground(theme, "accent", theme?.bold ? theme.bold(labelText) : labelText);
		const top = `${border("╭")}${label}${border(`${"─".repeat(Math.max(0, innerWidth - visibleWidth(labelText)))}╮`)}`;
		const bottom = `${border("╰")}${border(`${"─".repeat(innerWidth)}╯`)}`;
		const body = source.map((line) => {
			const clean = removeBackgroundAnsi(line.replace(OSC_PROMPT, ""));
			const content = truncateToWidth(clean, innerWidth, "", true);
			return `${border("│")}${content}${" ".repeat(Math.max(0, innerWidth - visibleWidth(content)))}${border("│")}`;
		});
		const output = [
			"",
			`\x1b]133;A\x07${background(theme, top)}`,
			...body.map((line) => background(theme, line)),
			`\x1b]133;B\x07\x1b]133;C\x07${background(theme, bottom)}`,
		];
		cache.set(this, { source, width: safeWidth, theme, output });
		return output;
	};
	prototype[ORIGINAL_RENDER] = original;
	prototype[PATCHED_RENDER] = patched;
	prototype.render = patched;
}

export default function userMessageBoxExtension(pi: ExtensionAPI): void {
	const prototype = UserMessageComponent.prototype as unknown as Prototype;
	let activeTheme: Theme | undefined;
	const apply = () => patch(prototype, () => activeTheme);
	apply();
	pi.on("session_start", (_event, ctx) => {
		activeTheme = ctx.ui.theme as unknown as Theme;
		apply();
	});
	pi.on("before_agent_start", apply);
	pi.on("session_shutdown", (event) => {
		if (event.reason === "reload") restore(prototype);
	});
}
