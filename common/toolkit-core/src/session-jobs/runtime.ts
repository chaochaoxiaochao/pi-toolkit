import type { CompletionEntry, PiBoundaryDelivery } from "./delivery.ts";

export type JobStatus = "running" | "completed" | "failed" | "cancelled";

export interface JobClock {
	now(): number;
}

export interface JobProgress<TProgress> {
	value: TProgress;
	at: number;
}

export interface JobSnapshot<TResult = unknown, TProgress = unknown, TDetail = unknown> {
	id: string;
	kind: string;
	label: string;
	ownerId: string;
	status: JobStatus;
	foreground: boolean;
	accepted: boolean;
	startedAt: number;
	endedAt?: number;
	progress?: JobProgress<TProgress>;
	result?: TResult;
	error?: string;
	detail?: TDetail;
	consumed: boolean;
}

export interface JobRunResult<TResult, TDetail = unknown> {
	status?: Exclude<JobStatus, "running">;
	result?: TResult;
	error?: string;
	detail?: TDetail;
	authoritative?: boolean;
}

export interface JobRunContext<TProgress> {
	jobId: string;
	signal: AbortSignal;
	accept(): void;
	reportProgress(value: TProgress): void;
}

export interface JobSpec<TResult = unknown, TProgress = unknown, TDetail = unknown> {
	id?: string;
	kind: string;
	label: string;
	foreground?: boolean;
	explicitAcceptance?: boolean;
	detail?: TDetail;
	run(context: JobRunContext<TProgress>): Promise<JobRunResult<TResult, TDetail>>;
	completion?(job: JobSnapshot<TResult, TProgress, TDetail>): CompletionEntry | undefined;
}

export interface JobHandle<TResult = unknown, TProgress = unknown, TDetail = unknown> {
	id: string;
	accepted: Promise<JobSnapshot<TResult, TProgress, TDetail>>;
	settled: Promise<JobSnapshot<TResult, TProgress, TDetail>>;
}

export interface SessionJobRuntimeOptions {
	ownerId: string;
	maxRunning?: number;
	clock?: JobClock;
	delivery?: PiBoundaryDelivery;
	idFactory?: (kind: string) => string;
	onChange?: (jobs: readonly JobSnapshot[]) => void;
}

interface JobRecord<TResult = unknown, TProgress = unknown, TDetail = unknown> {
	snapshot: JobSnapshot<TResult, TProgress, TDetail>;
	controller: AbortController;
	acceptedResolve: (snapshot: JobSnapshot<TResult, TProgress, TDetail>) => void;
	settledResolve: (snapshot: JobSnapshot<TResult, TProgress, TDetail>) => void;
	accepted: Promise<JobSnapshot<TResult, TProgress, TDetail>>;
	settled: Promise<JobSnapshot<TResult, TProgress, TDetail>>;
	cancelRequested?: string;
	spec: JobSpec<TResult, TProgress, TDetail>;
}

const defaultClock: JobClock = { now: () => Date.now() };

export class SessionJobRuntime {
	readonly ownerId: string;
	private readonly maxRunning: number;
	private readonly clock: JobClock;
	private readonly delivery?: PiBoundaryDelivery;
	private readonly idFactory: (kind: string) => string;
	private readonly onChange?: (jobs: readonly JobSnapshot[]) => void;
	private readonly jobs = new Map<string, JobRecord>();
	private sequence = 0;
	private closed = false;
	private shutdownPromise?: Promise<void>;

	constructor(options: SessionJobRuntimeOptions) {
		this.ownerId = options.ownerId;
		this.maxRunning = options.maxRunning ?? 16;
		if (!Number.isInteger(this.maxRunning) || this.maxRunning <= 0) throw new Error("maxRunning must be a positive integer");
		this.clock = options.clock ?? defaultClock;
		this.delivery = options.delivery;
		this.idFactory = options.idFactory ?? ((kind) => `${kind}-${++this.sequence}`);
		this.onChange = options.onChange;
	}

	start<TResult, TProgress = unknown, TDetail = unknown>(spec: JobSpec<TResult, TProgress, TDetail>): JobHandle<TResult, TProgress, TDetail> {
		if (this.closed) throw new Error("Session Job Runtime is closed");
		if (!spec.kind.trim() || !spec.label.trim()) throw new Error("Job kind and label are required");
		if (this.runningCount() >= this.maxRunning) throw new Error(`Session Job Runtime capacity reached (${this.maxRunning})`);
		if (spec.id !== undefined && !spec.id.trim()) throw new Error("Job id must not be empty");
		const id = spec.id?.trim() ?? this.idFactory(spec.kind);
		if (this.jobs.has(id)) throw new Error(`Job '${id}' already exists`);
		let acceptedResolve!: JobRecord<TResult, TProgress, TDetail>["acceptedResolve"];
		let settledResolve!: JobRecord<TResult, TProgress, TDetail>["settledResolve"];
		const accepted = new Promise<JobSnapshot<TResult, TProgress, TDetail>>((resolve) => { acceptedResolve = resolve; });
		const settled = new Promise<JobSnapshot<TResult, TProgress, TDetail>>((resolve) => { settledResolve = resolve; });
		const snapshot: JobSnapshot<TResult, TProgress, TDetail> = {
			id,
			kind: spec.kind,
			label: spec.label,
			ownerId: this.ownerId,
			status: "running",
			foreground: spec.foreground === true,
			accepted: spec.explicitAcceptance !== true,
			startedAt: this.clock.now(),
			...(spec.detail === undefined ? {} : { detail: spec.detail }),
			consumed: false,
		};
		const record: JobRecord<TResult, TProgress, TDetail> = {
			snapshot,
			controller: new AbortController(),
			acceptedResolve,
			settledResolve,
			accepted,
			settled,
			spec,
		};
		this.jobs.set(id, record as JobRecord);
		if (snapshot.foreground) this.delivery?.suppress(id);
		if (snapshot.accepted) acceptedResolve(this.copy(snapshot));
		this.changed();
		void this.run(record);
		return { id, accepted, settled };
	}

	get<TResult = unknown, TProgress = unknown, TDetail = unknown>(id: string): JobSnapshot<TResult, TProgress, TDetail> {
		const record = this.jobs.get(id);
		if (!record) throw new Error(`Unknown job '${id}'`);
		return this.copy(record.snapshot) as JobSnapshot<TResult, TProgress, TDetail>;
	}

	find<TResult = unknown, TProgress = unknown, TDetail = unknown>(id: string): JobSnapshot<TResult, TProgress, TDetail> | undefined {
		const record = this.jobs.get(id);
		return record ? this.copy(record.snapshot) as JobSnapshot<TResult, TProgress, TDetail> : undefined;
	}

	list(): JobSnapshot[] {
		return [...this.jobs.values()].map((record) => this.copy(record.snapshot));
	}

	async wait<TResult = unknown, TProgress = unknown, TDetail = unknown>(id: string): Promise<JobSnapshot<TResult, TProgress, TDetail>> {
		const record = this.jobs.get(id);
		if (!record) throw new Error(`Unknown job '${id}'`);
		return await record.settled as JobSnapshot<TResult, TProgress, TDetail>;
	}

	async cancel(id: string, reason = "Cancelled by request"): Promise<JobSnapshot> {
		const record = this.jobs.get(id);
		if (!record) throw new Error(`Unknown job '${id}'`);
		if (record.snapshot.status !== "running") return this.copy(record.snapshot);
		record.cancelRequested = reason;
		record.controller.abort(new Error(reason));
		return await record.settled;
	}

	consume(id: string): boolean {
		const record = this.jobs.get(id);
		if (!record || record.snapshot.status === "running" || record.snapshot.consumed) return false;
		record.snapshot.consumed = true;
		this.delivery?.consume(id);
		this.changed();
		return true;
	}

	shutdown(reason = "Session closed"): Promise<void> {
		if (this.shutdownPromise) return this.shutdownPromise;
		this.closed = true;
		this.delivery?.close();
		for (const record of this.jobs.values()) {
			if (record.snapshot.status !== "running") continue;
			record.cancelRequested = reason;
			record.controller.abort(new Error(reason));
		}
		this.shutdownPromise = Promise.all([...this.jobs.values()].map((record) => record.settled)).then(() => undefined);
		return this.shutdownPromise;
	}

	private async run<TResult, TProgress, TDetail>(record: JobRecord<TResult, TProgress, TDetail>): Promise<void> {
		const accept = () => {
			if (record.snapshot.accepted || record.snapshot.status !== "running" || record.cancelRequested !== undefined || this.closed) return;
			record.snapshot.accepted = true;
			record.acceptedResolve(this.copy(record.snapshot));
			this.changed();
		};
		const reportProgress = (value: TProgress) => {
			if (record.snapshot.status !== "running") return;
			record.snapshot.progress = { value, at: this.clock.now() };
			this.changed();
		};
		let returned: JobRunResult<TResult, TDetail> | undefined;
		let thrown: unknown;
		let didThrow = false;
		try {
			returned = await record.spec.run({ jobId: record.snapshot.id, signal: record.controller.signal, accept, reportProgress });
		} catch (error) {
			thrown = error;
			didThrow = true;
		}
		const structured = returned ?? {};
		const authoritative = returned?.authoritative === true;
		if (record.cancelRequested && !authoritative) {
			record.snapshot.status = "cancelled";
			record.snapshot.error = record.cancelRequested;
		} else if (didThrow) {
			record.snapshot.status = "failed";
			record.snapshot.error = thrown instanceof Error ? thrown.message : String(thrown);
		} else {
			const status = structured.status ?? "completed";
			if (!["completed", "failed", "cancelled"].includes(status)) {
				record.snapshot.status = "failed";
				record.snapshot.error = `Invalid terminal job status '${status}'`;
			} else {
				record.snapshot.status = status;
				if (structured.result !== undefined) record.snapshot.result = structured.result;
				if (structured.error !== undefined) record.snapshot.error = structured.error;
				if (structured.detail !== undefined) record.snapshot.detail = structured.detail;
			}
		}
		record.snapshot.endedAt = this.clock.now();
		if (!record.snapshot.accepted) record.acceptedResolve(this.copy(record.snapshot));
		record.settledResolve(this.copy(record.snapshot));
		if (!this.closed && record.snapshot.accepted && !record.snapshot.foreground && record.spec.completion) {
			const entry = record.spec.completion(this.copy(record.snapshot));
			if (entry) this.delivery?.enqueue(entry);
		}
		this.changed();
	}

	private runningCount(): number {
		return [...this.jobs.values()].filter((record) => record.snapshot.status === "running").length;
	}

	private changed(): void {
		this.onChange?.(this.list());
	}

	private copy<T>(value: T): T {
		return structuredClone(value);
	}
}
