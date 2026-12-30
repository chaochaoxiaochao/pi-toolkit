import { closeSync, fstatSync, openSync, readSync } from "node:fs";

// Reads a growing Pi session file. Only the new bytes are read each time.
export class Transcript {
	constructor(path) { this.path = path; this.offset = 0; this.rest = Buffer.alloc(0); this.items = []; }
	refresh() {
		let file;
		try { file = openSync(this.path, "r"); } catch (error) { if (error.code === "ENOENT") return this.items; throw error; }
		try {
			const { size } = fstatSync(file);
			if (size < this.offset) { this.offset = 0; this.rest = Buffer.alloc(0); this.items = []; }
			const chunk = Buffer.alloc(size - this.offset);
			readSync(file, chunk, 0, chunk.length, this.offset);
			this.offset = size;
			const data = Buffer.concat([this.rest, chunk]);
			const end = data.lastIndexOf(10) + 1;
			this.rest = data.subarray(end);
			for (const line of data.subarray(0, end).toString("utf8").split("\n")) if (line) this.add(JSON.parse(line));
		} finally { closeSync(file); }
		return this.items;
	}
	add(entry) {
		if (entry.type !== "message") return;
		const { role, content, stopReason, errorMessage } = entry.message;
		if (role !== "user" && role !== "assistant") return;
		const text = (typeof content === "string" ? content : (content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n")).trim();
		const error = role === "assistant" && stopReason === "error" ? errorMessage || "模型报错" : undefined;
		if (text || error) this.items.push({ id: entry.id, role, text, at: Date.parse(entry.timestamp), ...(error ? { error } : {}) });
	}
	lastAssistant() { return this.refresh().findLast((item) => item.role === "assistant" && item.text)?.text; }
}
