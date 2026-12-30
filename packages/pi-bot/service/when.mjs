// Schedule times in the user's words: 每天 9:00, 每周一 10:00, 每 30 分钟.
const DAYS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

export function parseWhen(text) {
	const value = String(text).trim();
	let match = /^每\s*(\d+)\s*(分钟|小时)$/.exec(value);
	if (match) {
		const minutes = Number(match[1]) * (match[2] === "小时" ? 60 : 1);
		if (minutes >= 1 && minutes <= 7 * 24 * 60) return { minutes };
	}
	match = /^每(?:天|(?:周|星期)([一二三四五六日天]))\s*(\d{1,2})[:：](\d{2})$/.exec(value);
	if (match && Number(match[2]) < 24 && Number(match[3]) < 60) return { day: match[1] ? DAYS[match[1]] : undefined, hour: Number(match[2]), minute: Number(match[3]) };
	throw new Error(`看不懂时间“${value}”。可以写：每天 9:00、每周一 10:00、每 30 分钟`);
}

/** The first run strictly after `now` (both in milliseconds, local time). */
export function nextRun(text, now) {
	const when = parseWhen(text);
	if (when.minutes) return now + when.minutes * 60_000;
	const next = new Date(now);
	next.setHours(when.hour, when.minute, 0, 0);
	while (next.getTime() <= now || (when.day !== undefined && next.getDay() !== when.day)) next.setDate(next.getDate() + 1);
	return next.getTime();
}
