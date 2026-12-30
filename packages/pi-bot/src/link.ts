import { randomUUID } from "node:crypto";
import net from "node:net";

export interface Delivery { id: number; kind: "wake" | "said" | "user" | "partner" | "note"; text: string; taskId?: number }
interface Pending { method: string; params: unknown; resolve(value: any): void; reject(error: Error): void }

const RETRY_MS = 500;

/** The connection from one Pi session to the bot service. It reconnects, and repeats requests that got no reply. */
export class ServiceLink {
	private readonly path: string;
	private readonly hello: () => Record<string, unknown>;
	private readonly onNotice: (method: string, params: any) => void;
	private readonly pending = new Map<string, Pending>();
	private socket?: net.Socket;
	private ready = false;
	private closed = false;
	private timer?: ReturnType<typeof setTimeout>;

	constructor(path: string, hello: () => Record<string, unknown>, onNotice: (method: string, params: any) => void) {
		this.path = path;
		this.hello = hello;
		this.onNotice = onNotice;
		this.connect();
	}

	private connect(): void {
		const socket = net.connect(this.path);
		this.socket = socket;
		let buffer = "";
		socket.setEncoding("utf8");
		socket.on("connect", () => this.write("hello", "hello", this.hello()));
		socket.on("data", (data: string) => {
			buffer += data;
			for (let at; (at = buffer.indexOf("\n")) >= 0;) {
				const line = buffer.slice(0, at);
				buffer = buffer.slice(at + 1);
				if (line) this.receive(JSON.parse(line));
			}
		});
		socket.on("error", () => socket.destroy());
		socket.on("close", () => {
			this.ready = false;
			if (!this.closed) this.timer = setTimeout(() => this.connect(), RETRY_MS);
		});
	}

	private receive(message: any): void {
		if (message.method) return this.onNotice(message.method, message.params);
		if (message.id === "hello") {
			if (message.error) return void this.socket?.destroy();
			this.ready = true;
			this.onNotice("ready", message.result);
			for (const [id, request] of this.pending) this.write(id, request.method, request.params);
			return;
		}
		const request = this.pending.get(message.id);
		this.pending.delete(message.id);
		if (message.error) request?.reject(new Error(message.error.message));
		else request?.resolve(message.result);
	}

	private write(id: string, method: string, params: unknown): void {
		this.socket?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
	}

	call<T = any>(method: string, params: unknown = {}, signal?: AbortSignal): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			if (this.closed) return reject(new Error("会话已关闭"));
			if (signal?.aborted) return reject(new Error("已取消"));
			const id = randomUUID();
			const abort = () => { this.pending.delete(id); reject(new Error("已取消")); };
			const settle = <A extends unknown[]>(done: (...args: A) => void) => (...args: A) => { signal?.removeEventListener("abort", abort); done(...args); };
			signal?.addEventListener("abort", abort, { once: true });
			this.pending.set(id, { method, params, resolve: settle(resolve), reject: settle(reject) });
			if (this.ready) this.write(id, method, params);
		});
	}
	/** Tells the service something whose reply does not matter. */
	tell(method: string, params: unknown = {}): void { this.call(method, params).catch(() => {}); }
	/** State that is stale after a reconnect: sent now or not at all, because hello reports it again. */
	report(method: string, params: unknown = {}): void { if (this.ready) this.write(randomUUID(), method, params); }

	close(): void {
		this.closed = true;
		clearTimeout(this.timer);
		this.socket?.destroy();
		for (const request of this.pending.values()) request.reject(new Error("会话已关闭"));
		this.pending.clear();
	}
}
