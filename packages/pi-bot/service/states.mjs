// The one place that says how a task moves, and how each state looks on the phone.
// Something happens -> next(state, event) -> the new state. What is not in the table is a mistake and throws.

/** What can happen to a task that is not over. */
// `merge` is here because Git may already be moving main while the state changes: then the merge has happened.
const LIVE_EVENTS = { assign: "queued", report: "reviewing", ask_user: "awaiting_user", stop: "stopped", merge: "merged" };

export const TABLE = {
	/** Waits for a free partner. */
	queued: { ...LIVE_EVENTS, start: "running" },
	running: { ...LIVE_EVENTS, stuck: "unconfirmed" },
	/** The partner has reported; the service and the bot look at it. */
	reviewing: { ...LIVE_EVENTS, pass: "awaiting_merge", finish: "done", stuck: "unconfirmed" },
	/** Waits for an answer. After a confirmed command or a retry it goes back to where it was. */
	awaiting_user: {
		...LIVE_EVENTS, pass: "awaiting_merge", finish: "done", stuck: "unconfirmed",
		"back:queued": "queued", "back:running": "running", "back:reviewing": "reviewing", "back:awaiting_merge": "awaiting_merge", "back:unconfirmed": "unconfirmed",
	},
	awaiting_merge: { ...LIVE_EVENTS },
	unconfirmed: { ...LIVE_EVENTS },
	done: {},
	merged: {},
	stopped: { merge: "merged" },
};

export function next(state, event) {
	const to = Object.hasOwn(TABLE, state) && Object.hasOwn(TABLE[state], event) ? TABLE[state][event] : undefined;
	if (!to) throw new Error(`任务在“${state}”时不能发生“${event}”`);
	return to;
}

export const isLive = (state) => "stop" in TABLE[state];

const LOOKS = {
	queued: ["排队", "grey"], running: ["在做", "blue"], reviewing: ["在核对", "blue"], awaiting_user: ["等你选", "amber"], awaiting_merge: ["等你点", "amber"],
	unconfirmed: ["卡住了", "red"], done: ["已完成", "green"], merged: ["已合入", "green"], stopped: ["已停下", "grey"],
};
export const stateName = (state) => LOOKS[state][0];

/** The name and colour of a task. `merging`: the user said yes and Git is at it. `answered`: nothing waits for the user any more. */
export function look(state, { merging = false, answered = false } = {}) {
	const [name, tone] = state === "awaiting_merge" && merging ? ["正在合入", "blue"] : state === "awaiting_user" && answered ? ["处理中", "blue"] : LOOKS[state];
	return { name, tone };
}

/** One line about all tasks, and the mood of the bot's face because of them. Takes the looks of the tasks that are not over. */
export function summary(looks) {
	const count = (what) => looks.filter(what).length;
	const trouble = count(({ tone }) => tone === "red"), waits = count(({ tone }) => tone === "amber"), works = count(({ tone }) => tone === "blue"), rests = count(({ tone }) => tone === "grey");
	const parts = [[trouble, "卡住了"], [waits, "在等你"], [works, "在做"], [rests, "在排队"]].filter(([n]) => n).map(([n, name]) => `${n} 件${name}`);
	return { line: parts.join(" · ") || "现在没在做事", mood: trouble || waits ? "ask" : works ? "busy" : "idle" };
}
