// JSON-RPC 2.0 over a unix socket, one JSON object per line.
import { chmodSync, rmSync } from "node:fs";
import net from "node:net";

const MAX_LINE = 4 * 1024 * 1024;

export class RpcError extends Error {
	constructor(code, message) { super(message); this.code = code; }
}
/** The request is understood but cannot be done in the current state. */
export const refuse = (message) => new RpcError(-32000, message);

export class Peer {
	constructor(socket, onRequest) {
		this.socket = socket;
		let buffer = "";
		socket.setEncoding("utf8");
		socket.on("data", (data) => {
			buffer += data;
			for (let at; (at = buffer.indexOf("\n")) >= 0;) {
				const line = buffer.slice(0, at);
				buffer = buffer.slice(at + 1);
				if (line.trim()) void this.receive(line, onRequest);
			}
			if (buffer.length > MAX_LINE) socket.destroy();
		});
		socket.on("error", () => socket.destroy());
		socket.on("end", () => { this.ended = true; this.settle(); });
		this.active = 0;
		this.watching = false;
	}
	/** The other side stopped sending. Close once every reply is out, unless it still listens for events. */
	settle() { if (this.ended && !this.active && !this.watching) this.socket.end(); }
	async receive(line, onRequest) {
		this.active++;
		try { await this.answer(line, onRequest); } finally { this.active--; this.settle(); }
	}
	async answer(line, onRequest) {
		let request;
		try { request = JSON.parse(line); } catch { return this.write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "不是 JSON" } }); }
		const id = request?.id ?? null;
		if (typeof request?.method !== "string") return this.write({ jsonrpc: "2.0", id, error: { code: -32600, message: "请求缺少 method" } });
		try {
			const result = await onRequest(request.method, request.params ?? {}, this);
			if (request.id !== undefined) this.write({ jsonrpc: "2.0", id, result: result ?? {} });
			this.afterReply?.();
			this.afterReply = undefined;
		} catch (error) {
			if (!(error instanceof RpcError)) console.error(`${request.method}: ${error?.stack ?? error}`);
			if (request.id !== undefined) this.write({ jsonrpc: "2.0", id, error: { code: error.code < 0 ? error.code : -32603, message: error?.message ?? String(error) } });
		}
	}
	notify(method, params) { this.write({ jsonrpc: "2.0", method, params }); }
	write(message) { if (this.socket.writable) this.socket.write(`${JSON.stringify(message)}\n`); }
}

export async function listen(path, onPeer) {
	rmSync(path, { force: true });
	// Phones half-close after the request; the reply must still go out.
	const server = net.createServer({ allowHalfOpen: true }, onPeer);
	const mask = process.umask(0o177);
	try { await new Promise((resolve, reject) => server.once("error", reject).listen(path, resolve)); }
	finally { process.umask(mask); }
	chmodSync(path, 0o600);
	return server;
}
