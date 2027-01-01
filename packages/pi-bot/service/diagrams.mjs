// Draws the diagrams of a report before it counts, with the renderer the phone uses: the agent cannot see that one failed.
import { render } from "pele";

/** The sources of all ```mermaid blocks. The same rules as formatChat() on the phone, also for a block that never ends. */
export function diagramsIn(text) {
	const found = [];
	let fence, lines;
	for (const line of text.split(/\r?\n/)) {
		if (fence) {
			if (line.trim() === fence) fence = undefined;
			else lines?.push(line);
			continue;
		}
		const open = /^\s*(`{3,}|~{3,})\s*(\S*)/.exec(line);
		if (!open) continue;
		fence = open[1];
		lines = /^mermaid$/i.test(open[2]) ? [] : undefined;
		if (lines) found.push(lines);
	}
	return found.map((block) => block.join("\n"));
}

/** Why the phone could not draw a diagram in this text, for the agent, or undefined. */
export function badDiagram(text) {
	const all = diagramsIn(text);
	for (const [index, source] of all.entries()) {
		try { render(source, { links: false, images: false }); } catch (error) {
			const line = error.line > 0 ? source.split("\n")[error.line - 1]?.trim() : undefined;
			return `没有收下汇报：${all.length > 1 ? `第 ${index + 1} 张` : ""}图画不出来，用户在手机上只会看到原文。${line ? `错在图里第 ${error.line} 行：${line.slice(0, 200)}\n` : ""}${String(error.message).slice(0, 400)}\n改好再汇报一次。文字里有括号、引号这类符号时，用双引号包起来，例如 A["呼梯(1楼)"]。改不好就去掉图，用文字写。`;
		}
	}
}
