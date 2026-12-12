import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const desktopDir = import.meta.dirname;
const esbuildUrl = pathToFileURL(join(desktopDir, "../web/node_modules/esbuild/lib/main.js")).href;
const { build } = await import(esbuildUrl);

const outfile = join(desktopDir, "mcp-dist/mcp-server.cjs");
await mkdir(dirname(outfile), { recursive: true });

await build({
    entryPoints: [join(desktopDir, "mcp-server.js")],
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    minify: false,
    logLevel: "info",
});
