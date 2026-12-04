// Cross-platform equivalent of build.sh, usable on Windows with Bun.
import { mkdir, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = new URL("../", import.meta.url);
const out = new URL("app/", root);
await mkdir(out, { recursive: true });
const build = await Bun.build({ entrypoints: [fileURLToPath(new URL("server.ts", root))], target: "bun", outdir: fileURLToPath(out), naming: "server.ts" });
if (!build.success) throw new AggregateError(build.logs, "Не удалось собрать MCP-сервер");
for (const name of ["voiceos.integration.json", "icon.png"]) await copyFile(new URL(name, root), new URL(name, out));
console.log("Готово: app/ (server.ts, манифест, иконка)");
