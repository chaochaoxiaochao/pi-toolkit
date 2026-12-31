// Which task do the user's words name? Used where a wrong guess hurts: stopping. A name counts only when all of it fits
// exactly one task; anything else is a reason to ask.
const VAGUE = /(?:不用|不要|别|先别)再?(?:做|查|看|修|写|画|改|弄|搞|管)了?|停一?下来?|停掉|停了|停止|停|取消|结束|stop|第[一二三四五六七八九十\d]+[个件]|最?[前后上下]面?[那这]?[个件]|[那这哪][个件边]?|任务|事情?|一下|先|把|给|我|你|它|他|的|了|吧|呢|啊|请|帮|和|跟|与|掉|都|全部|全都|所有|[，。！？、,.!?"“”「」：:；;]/giu;
const plain = (text) => String(text ?? "").toLowerCase().replace(/[\s，。！？、,.!?"“”「」]/g, "");
/** The parts of the words that can be a name. A single Chinese character is none. */
const parts = (words = "") => (words.replace(VAGUE, " ").toLowerCase().match(/[a-z0-9][a-z0-9._-]*|[\u3400-\u9fff]+/g) ?? []).filter((part) => part.length > 1);
export const realName = (words) => parts(words).join(" ");
/** "Do not stop …", "all but …", "… goes on": somebody has to look at what is meant. */
export const unclearStop = (words = "") => /(不要|别|不用|不想|不许|不能|不是)再?(把[^，。]*)?(全部|全都|都|所有)?(停|取消|结束)|除了|以外|之外|只留|继续|照常|接着做|留着|保留/.test(words);
export const saysAll = (words = "") => !unclearStop(words) && /全部|全都|所有|统统|通通|都先?(停|别|不要|取消)|\ball\b/i.test(words);

const labels = (task) => [task.title, task.project, ...task.aliases ?? []].map(plain).filter(Boolean);
const fits = (part, texts) => texts.some((text) => text.includes(part) || text.length > 1 && part.includes(text));
/** Whether the user's words name exactly this task among the live ones. `quote` is the part the model points at. */
export function names(said, quote, task, live) {
	if (!said || !quote || !plain(said).includes(plain(quote)) || unclearStop(said)) return false;
	// The model may quote half a name: what counts is the whole one in the user's sentence.
	const quoted = parts(quote), own = parts(said).filter((part) => quoted.some((piece) => part.includes(piece) || piece.includes(part)));
	if (!own.length) return false;
	const only = (texts) => live.filter((item) => own.every((part) => fits(part, texts(item))));
	const exact = live.filter((item) => own.length === 1 && plain(item.title) === own[0]), named = only(labels), found = exact.length ? exact : named.length ? named : live.filter((item) => own.every((part) => plain(item.goal).includes(part)));
	return found.length === 1 && found[0].id === task.id;
}
export const namesAny = (said, live) => parts(said).some((part) => live.some((task) => fits(part, labels(task))));
