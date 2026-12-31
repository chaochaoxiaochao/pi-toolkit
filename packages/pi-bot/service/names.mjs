// Which task do the user's words name? Used where a wrong guess hurts: stopping. When in doubt the answer is "ask".
const VAGUE = /停一?下|停掉|停了|停|先|别做了?|不要?做了?|不用做了?|取消|结束|stop|第[一二三四五六七八九十\d]+[个件]|最?[前后上下]面?[那这]?[个件]|[那这哪][个件边]?|任务|事情?|一下|把|给|我|你|它|他|的|了|吧|呢|啊|请|帮|和|跟|掉|都|全部|全都|所有|[\s，。！？、,.!?"“”「」]/giu;
const plain = (text) => text.toLowerCase().replace(/[\s，。！？、,.!?"“”「」]/g, "");
/** What is left of the words when everything is gone that could mean any task. */
export const realName = (words = "") => plain(words.replace(VAGUE, " "));
export const saysAll = (words = "") => /全部|全都|所有|统统|通通|都(先)?(停|别|不要|取消)|\ball\b/i.test(words);

function common(a, b) {
	let best = 0;
	for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { let n = 0; while (i + n < a.length && a[i + n] === b[j + n]) n++; best = Math.max(best, n); }
	return best;
}
/** How well a name fits a task: its title counts most, then its project, then what was asked for. Less than two shared characters is chance. */
function fits(name, task) {
	const part = (text, weight) => { const n = common(name, plain(text ?? "")); return n >= 2 ? n * weight : 0; };
	return Math.max(part(task.title, 3), ...[task.project, ...task.aliases ?? []].map((text) => part(text, 2)), part(task.goal, 1));
}
/** Whether the user's words name exactly this task among the live ones. `quote` is the part the model points at. */
export function names(said, quote, task, live) {
	if (!said || !quote || !plain(said).includes(plain(quote))) return false;
	const name = realName(quote), score = fits(name, task);
	return score > 0 && live.every((other) => other.id === task.id || fits(name, other) < score);
}
export const namesAny = (said, live) => { const name = realName(said); return live.some((task) => fits(name, task) > 0); };
