// The user's own Pi: its logins, models and extensions. The bot asks models through it, so an account pool or a provider
// from an extension works for the bot as it does in the terminal.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { run } from "./run.mjs";

const NAME = join("@earendil-works", "pi-coding-agent");
export const agentDir = () => join(homedir(), ".pi", "agent");

/** The directory of the installed Pi package: next to its launcher, or where the managed installer put it. */
async function piPackage() {
	const found = (await run("bash", ["-c", "command -v pi"])).stdout.trim() || join(agentDir(), "bin", "pi");
	if (!existsSync(found)) throw new Error("找不到 pi。先装好 Pi，再启动 bot 服务");
	const launcher = realpathSync(found);
	for (let dir = dirname(launcher); dirname(dir) !== dir; dir = dirname(dir)) {
		const manifest = join(dir, "package.json");
		if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).name === "@earendil-works/pi-coding-agent") return dir;
	}
	const install = join(dirname(launcher), "..", "install"), current = join(install, "current-version");
	const managed = existsSync(current) && join(install, "releases", readFileSync(current, "utf8").trim(), "node_modules", NAME);
	if (managed && existsSync(managed)) return managed;
	throw new Error(`看不懂 ${launcher} 是怎么装的，找不到 Pi 的模块`);
}

/**
 * Loads Pi with the user's settings and extensions, without a conversation of its own. `models` is Pi's ModelRuntime, which
 * pi-durable takes as its model collection.
 */
export async function openPi(cwd) {
	const pi = await import(pathToFileURL(join(await piPackage(), "dist", "index.js")));
	const services = await pi.createAgentSessionServices({ cwd, agentDir: agentDir() });
	// Extensions register their providers when a session starts. This one never gets a message and is not stored.
	const { session } = await pi.createAgentSessionFromServices({ services, sessionManager: pi.SessionManager.inMemory(cwd), noTools: "all" });
	const complain = (error) => console.error(`扩展：${error?.error ?? error?.message ?? error}`);
	for (const error of services.resourceLoader.getExtensions().errors) complain(error);
	await session.bindExtensions({ onError: complain });
	const models = services.modelRuntime;
	return {
		models,
		readOnlyTools: pi.createReadOnlyTools(cwd),
		/** The model a new Pi session in `dir` starts with, as provider/id. */
		defaultModel(dir) {
			const settings = pi.SettingsManager.create(dir, agentDir());
			const [provider, model] = [settings.getDefaultProvider(), settings.getDefaultModel()];
			return provider && model ? `${provider}/${model}` : undefined;
		},
		defaultThinking: (dir) => pi.SettingsManager.create(dir, agentDir()).getDefaultThinkingLevel() ?? null,
		/** An ACP model runs its own tools. It cannot be the bot, which needs the ones here. */
		usesOwnTools: (name) => !!models.getProvider(name.slice(0, name.indexOf("/")))?.baseUrl?.startsWith("stdio:"),
		close: () => session.dispose(),
	};
}
