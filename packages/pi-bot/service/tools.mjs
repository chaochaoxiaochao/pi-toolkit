// What the bot's model can call. The service does the work; there is no tool that merges, pushes or answers for the user.
const string = (description) => ({ type: "string", description });
const flag = (description) => ({ type: "boolean", description });
const list = (items, description) => ({ type: "array", items, description });
const params = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const task = { type: "integer", description: "任务编号" };

export const BOT_TOOLS = [
	{ name: "project_list", description: "列出能动的项目：名字、别名、目录、记住的事。", parameters: params({}) },
	{
		name: "project_add", description: "用户说要管某个目录，或要新建项目时用。",
		parameters: params({ dir: string("绝对路径或 ~ 开头。新建时可以不写，用默认位置"), name: string("项目名，默认用目录名。新建时用简短的英文"), create: flag("新建一个空项目"), aliases: list({ type: "string" }, "用户平时怎么叫它") }),
	},
	{ name: "task_list", description: "细看任务：目标、做到哪一步、用户定过什么、汇报。", parameters: params({ task: { ...task, description: "只看这一件，做完的也能看。不填就看没结束的" } }) },
	{
		name: "task_dispatch", description: "新开一件事，派给一个新的 Agent。马上返回，有结果会叫醒你。",
		parameters: params({
			title: string("四到八个字的名字，用户在手机上看它"), goal: string("要做什么，和用户提的要求"), name: string("英文短名，两三个词，例如 fix-login"),
			project: string("项目名或别名。不属于任何项目就不填"), dir: string("只给不属于项目的事：用户指定的目录，绝对路径或 ~ 开头。没指定就不填"),
			continues: { type: "integer", description: "在哪件已经结束的任务上接着做。目标、决定和会话会带过去" },
			readonly: flag("只查不改"), review: flag("做完要另一个 agent 审查"), model: string("用户指定的模型，provider/id"),
		}, ["title", "goal"]),
	},
	{ name: "task_reply", description: "把用户的话转给一件任务的 Agent，做完的也行，会接着上次的做。任务卡住时，也用它告诉 Agent 怎么继续。", parameters: params({ task, text: string("用户的原话和要求，要能直接照着做") }, ["task", "text"]) },
	{
		name: "ask_which", description: "分不清用户这句话说的是哪件事时用。手机上会出现一张卡片让他选，选好后服务直接转过去。",
		parameters: params({ tasks: { ...list({ type: "integer" }, "可能的任务编号"), minItems: 1 } }, ["tasks"]),
	},
	{
		name: "task_judge", description: "核对一次汇报：通过或退回。",
		parameters: params({ task, report: { type: "integer", description: "汇报编号" }, verdict: { type: "string", enum: ["pass", "return"] }, reason: string("依据；退回时写清哪里不对、要改成什么") }, ["task", "report", "verdict", "reason"]),
	},
	{
		name: "task_stop", description: "用户说停时用。做过的改动会保留。他没说清是哪件，服务会弹卡片问他。",
		parameters: params({ task, quote: string("用户话里指这件任务的那几个字，照抄。他没说是哪件就留空"), all: flag("用户说了全部停下") }),
	},
	{ name: "remember", description: "用户说“记住”或“以后都这样”时，把它记下来。", parameters: params({ text: string("一句话，单独看也能懂"), project: string("只跟这个项目有关时填。不填就是所有项目都用") }, ["text"]) },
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
