import "../../../packages/background-tasks/tests/runtime.mjs";
import assert from "node:assert/strict";
const {
	getMarkdownTheme,
	initTheme,
	UserMessageComponent,
} = await import("@earendil-works/pi-coding-agent");
const { visibleWidth } = await import("@earendil-works/pi-tui");
const { default: registerUserMessageBox } = await import("../index.ts");

initTheme("dark", false);
const prototype = UserMessageComponent.prototype;
const originalRender = prototype.render;
const handlers = new Map();
const pi = {
	on(event, handler) {
		handlers.set(event, handler);
	},
};
const theme = {
	fg(_color, text) { return text; },
	bg(_color, text) { return text; },
	bold(text) { return text; },
	getBgAnsi() { return ""; },
};
const stripControls = (text) => text
	.replace(/\x1b\](?:133|633);[^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
	.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");

try {
	registerUserMessageBox(pi);
	handlers.get("session_start")?.({}, { ui: { theme } });
	const component = new UserMessageComponent(
		"hello **boxed** user\n\n- first\n- second",
		getMarkdownTheme(),
		1,
	);
	const lines = component.render(60).map(stripControls);
	assert.equal(lines[0], "");
	assert.match(lines[1], /^╭ user ─+╮$/);
	assert.ok(lines.some((line) => line.includes("hello boxed user")));
	assert.ok(lines.some((line) => line.includes("first")));
	assert.match(lines.at(-1), /^╰─+╯$/);
	for (const line of lines.slice(1)) assert.equal(visibleWidth(line), 60);

	handlers.get("session_shutdown")?.({ reason: "reload" });
	assert.equal(prototype.render, originalRender, "reload restores Pi's native renderer");
	console.log("User message box renderer tests passed");
} finally {
	prototype.render = originalRender;
}
