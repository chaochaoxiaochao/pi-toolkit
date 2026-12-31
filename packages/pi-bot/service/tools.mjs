// What the bot's model can call. The service does the work; there is no tool that merges, pushes or answers for the user.
const string = (description) => ({ type: "string", description });
const flag = (description) => ({ type: "boolean", description });
const list = (items, description) => ({ type: "array", items, description });
const params = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const task = { type: "integer", description: "任务编号" };

/** `everywhere`: also for the conversation of one large task. The others belong to the main conversation. */
export const BOT_TOOLS = [
	{ name: "project_list", everywhere: true, description: "列出能动的项目：名字、别名、目录。", parameters: params({}) },
	{
		name: "project_add", description: "用户说要管某个目录，或要新建项目时用。",
		parameters: params({ dir: string("绝对路径或 ~ 开头。新建时可以不写，用默认位置"), name: string("项目名，默认用目录名。新建时用简短的英文"), create: flag("新建一个空项目"), aliases: list({ type: "string" }, "用户平时怎么叫它") }),
	},
	{ name: "task_list", everywhere: true, description: "看进行中的任务：状态、步骤、决定、汇报。", parameters: params({}) },
	{
		name: "task_dispatch", description: "把一件事派给一个新伙伴。马上返回，有结果会叫醒你。",
		parameters: params({
			title: string("几个字的任务名，用户在手机上看它"), goal: string("要做什么，和用户提的要求"), name: string("英文短名，两三个词，例如 fix-login"),
			project: string("项目名或别名。不属于任何项目就不填"), dir: string("只给不属于项目的任务：用户指定的目录，绝对路径或 ~ 开头。没指定就不填"),
			steps: list({ type: "string" }, "有先后顺序的步骤。每步由新伙伴做，通过后才做下一步"), readonly: flag("只查不改"), review: flag("做完要另一个 agent 审查"), model: string("用户指定的模型，provider/id"),
		}, ["title", "goal"]),
	},
	{ name: "task_reply", everywhere: true, description: "回答伙伴的提问，或追加要求。", parameters: params({ task, text: string("给伙伴的话，要能直接照着做") }, ["task", "text"]) },
	{
		name: "task_judge", everywhere: true, description: "判断一次汇报：通过或退回。",
		parameters: params({ task, report: { type: "integer", description: "汇报编号" }, verdict: { type: "string", enum: ["pass", "return"] }, reason: string("依据；退回时写清哪里不对、要改成什么") }, ["task", "report", "verdict", "reason"]),
	},
	{
		name: "ask_user", everywhere: true, description: "给用户发一张决定卡片。只用于你不能替用户定的事。",
		parameters: params({
			task, question: string("一句话的问题，不看上下文也能懂"),
			options: { ...list(params({ id: string("简短的英文编号"), label: string("几个字"), detail: string("一句话说明后果") }, ["id", "label"])), minItems: 2 },
			recommended: string("你建议的选项 id"), reason: string("为什么这样建议"),
		}, ["task", "question", "options", "recommended", "reason"]),
	},
	{ name: "task_stop", everywhere: true, description: "停一个任务，或 all=true 停下全部。做过的改动会保留。", parameters: params({ task, all: flag("停下全部") }) },
	{ name: "remember", description: "用户说“记住”或“以后都这样”时，把它记进用户的偏好。", parameters: params({ text: string("一句话，单独看也能懂") }, ["text"]) },
	{ name: "herdr_agents", description: "看用户自己开着的其他 agent：在哪个目录、忙不忙。只能看。", parameters: params({}) },
	{
		name: "schedule_set", description: "新建定时，同名则更新。先跑脚本，有输出才叫醒你。",
		parameters: params({
			title: string("定时的名字"), when: string("每天 9:00、每周一 10:00 或 每 30 分钟"),
			script: string("bash 检查脚本，在项目目录运行。项目是只读的，看远端更新用 git ls-remote。没变化就不输出；有变化就输出要点；以后不用再跑时用 exit 10"),
			prompt: string("有变化时你要做什么"), project: string("项目名"),
		}, ["title", "when", "script", "prompt"]),
	},
];
