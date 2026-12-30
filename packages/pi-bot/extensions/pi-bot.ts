// The only extension an installed package loads by itself: `/pi-bot` runs the command line tool.
// The bot service loads bot.ts and task.ts into the sessions it starts.
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const BIN = fileURLToPath(new URL("../bin/pi-bot", import.meta.url));

export default function (pi: ExtensionAPI) {
	pi.registerCommand("pi-bot", {
		description: "安装和查看 pi-bot 服务，例如 /pi-bot install、/pi-bot status",
		async handler(args, ctx) {
			const words = [...args.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]);
			if (words[0] === "serve") return ctx.ui.notify("serve 要在终端里运行", "warning");
			const result = await pi.exec(BIN, words.length ? words : ["status"]);
			ctx.ui.notify((result.stdout || result.stderr).trim(), result.code === 0 ? "info" : "error");
		},
	});
}
