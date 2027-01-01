import assert from "node:assert/strict";
import test from "node:test";
import { badDiagram, diagramsIn } from "../service/diagrams.mjs";
import { world } from "./world.mjs";

const block = (source, name = "mermaid") => `\`\`\`${name}\n${source}\n\`\`\``;

test("a diagram that cannot be drawn is named with its line; good ones and other code are left alone", () => {
	const good = block("sequenceDiagram\n  participant B as 盒子\n  B->>I: 本层到达"), quoted = block('flowchart TD\n  A["呼梯(1楼)"] --> B');
	assert.equal(badDiagram(`看图：\n\n${good}\n\n${quoted}\n\n${block("A[呼梯(1楼)]", "js")}`), undefined);
	assert.equal(badDiagram("没有图"), undefined);
	const wrong = badDiagram(`${good}\n${block("flowchart TD\n  A[呼梯(1楼)] --> B")}`);
	assert.match(wrong, /第 2 张图画不出来[\s\S]*第 2 行：A\[呼梯\(1楼\)\] --> B/);
	assert.match(badDiagram(block("随便写写")), /画不出来/);
	assert.match(badDiagram("```mermaid\nsequenceDiagram\n A->>"), /画不出来/, "also when the block never ends");
	assert.deepEqual(diagramsIn("- x\n  ~~~ Mermaid\n  pie\n  ~~~\n````md\n```mermaid\nno\n```\n````"), ["  pie"]);
});

const REST_TOKENS = 20_000, REST_MS = 60 * 60_000;
test("a long conversation is summed up once when nobody talks", async (t) => {
	const { service } = await world(t), at = Date.now();
	let tokens = REST_TOKENS, sums = 0, busy = false, minutes = 60;
	// Still long afterwards, and every summary is a new entry.
	Object.assign(service.bot, { state: () => ({ busy, size: 7 + sums }), usage: async () => ({ tokens, at, rest: { tokens: REST_TOKENS, minutes } }), compact: async () => { sums++; return true; } });
	await service.restTalk(at + REST_MS - 1);
	busy = true; await service.restTalk(at + REST_MS);
	assert.equal(sums, 0);
	busy = false; await service.restTalk(at + REST_MS); await service.restTalk(at + 2 * REST_MS);
	assert.equal(sums, 1);
	service.rested = undefined; tokens--;
	await service.restTalk(at + REST_MS);
	assert.equal(sums, 1, "a short one stays as it is");
	service.rested = undefined; tokens = REST_TOKENS; minutes = 0; await service.restTalk(at + 9 * REST_MS);
	assert.equal(sums, 1, "the user switched it off");
	minutes = 60; service.tell("said", "hi");
	await service.restTalk(at + REST_MS);
	assert.equal(sums, 1, "not while something waits for an answer");
	await assert.rejects(async () => service.phone("bot.new", {}), /等它说完/);
});
