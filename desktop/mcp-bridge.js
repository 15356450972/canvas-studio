import { app, BrowserWindow, ipcMain } from "electron";
import { randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";

export const BRIDGE_FILE_PATH = join(homedir(), ".miaowu-drama", "mcp-bridge.json");

function readJsonBody(request) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        request.on("data", (chunk) => chunks.push(chunk));
        request.on("end", () => {
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
            } catch (error) {
                reject(error);
            }
        });
        request.on("error", reject);
    });
}

export async function startMcpBridge({ ensureWindow, log }) {
    const token = randomBytes(24).toString("hex");
    const pending = new Map();
    const readyWebContents = new Set();
    const readyWaiters = new Set();
    let seq = 0;

    const flushReadyWaiters = () => {
        for (const resolve of readyWaiters) resolve();
        readyWaiters.clear();
    };

    ipcMain.on("mcp:ready", (event) => {
        const wc = event.sender;
        readyWebContents.add(wc.id);
        wc.once("destroyed", () => {
            readyWebContents.delete(wc.id);
            for (const [id, item] of pending) {
                if (item.webContentsId === wc.id) {
                    pending.delete(id);
                    item.reject(new Error("桌面应用窗口已关闭"));
                }
            }
        });
        wc.on("did-start-navigation", (_e, _url, isInPlace, isMainFrame) => {
            if (isMainFrame && !isInPlace) readyWebContents.delete(wc.id);
        });
        flushReadyWaiters();
    });

    ipcMain.on("mcp:reply", (_event, payload) => {
        const item = pending.get(payload?.id);
        if (!item) return;
        pending.delete(payload.id);
        if (payload.ok) item.resolve(payload.result);
        else item.reject(new Error(payload.error || "桌面端执行失败"));
    });

    const getReadyWindow = async () => {
        let win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
        if (!win) win = ensureWindow();
        if (!win || win.isDestroyed()) throw new Error("无法获取桌面应用窗口");
        if (readyWebContents.has(win.webContents.id)) return win;
        await new Promise((resolve, reject) => {
            const onDestroyed = () => {
                readyWaiters.delete(onReady);
                reject(new Error("桌面应用窗口在就绪前已关闭"));
            };
            const onReady = () => {
                win.webContents.removeListener("destroyed", onDestroyed);
                resolve();
            };
            readyWaiters.add(onReady);
            win.webContents.once("destroyed", onDestroyed);
        });
        return win;
    };

    const dispatchToRenderer = async (method, params) => {
        const win = await getReadyWindow();
        const id = `mcp-${process.pid}-${++seq}`;
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject, webContentsId: win.webContents.id });
            win.webContents.send("mcp:call", { id, method, params: params ?? {} });
        });
    };

    const server = createServer(async (request, response) => {
        const send = (status, body) => {
            response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
            response.end(JSON.stringify(body));
        };
        if (request.headers.authorization !== `Bearer ${token}`) return send(401, { ok: false, error: "未授权的本地请求" });
        if (request.method === "GET" && request.url === "/health") {
            return send(200, { ok: true, pid: process.pid, ready: readyWebContents.size > 0 });
        }
        if (request.method === "POST" && request.url === "/rpc") {
            try {
                const { method, params } = await readJsonBody(request);
                if (!method || typeof method !== "string") return send(400, { ok: false, error: "缺少 method 参数" });
                let nextParams = params && typeof params === "object" ? { ...params } : {};
                if (method === "video_reverse_save_result" && typeof nextParams.localFilePath === "string" && nextParams.localFilePath.trim()) {
                    const sourcePath = nextParams.localFilePath.trim();
                    const info = await stat(sourcePath).catch(() => null);
                    if (!info?.isFile()) return send(400, { ok: false, error: `本地视频文件不存在：${sourcePath}` });
                    const dir = join(app.getPath("userData"), "video-reverse");
                    await mkdir(dir, { recursive: true });
                    const ext = extname(sourcePath).replace(/[^a-zA-Z0-9.]/g, "") || ".mp4";
                    const cacheFileName = `mcp-${Date.now()}-${randomBytes(4).toString("hex")}${ext}`;
                    const cachedPath = join(dir, cacheFileName);
                    await copyFile(sourcePath, cachedPath);
                    nextParams = {
                        ...nextParams,
                        cacheFileName,
                        cachedFilePath: cachedPath,
                        fileName: nextParams.fileName || basename(sourcePath),
                    };
                }
                const result = await dispatchToRenderer(method, nextParams);
                return send(200, { ok: true, result });
            } catch (error) {
                return send(500, { ok: false, error: error instanceof Error ? error.message : String(error) });
            }
        }
        return send(404, { ok: false, error: "Not Found" });
    });

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });

    const { port } = server.address();
    const bridgePath = BRIDGE_FILE_PATH;
    await mkdir(dirname(bridgePath), { recursive: true });
    await writeFile(bridgePath, JSON.stringify({ port, token, pid: process.pid }, null, 2), { encoding: "utf8", mode: 0o600 });
    await chmod(bridgePath, 0o600).catch(() => undefined);
    log("[mcp-bridge]", `listening 127.0.0.1:${port}`);

    const cleanup = async () => {
        server.close();
        try {
            const raw = JSON.parse(await readFile(bridgePath, "utf8"));
            if (raw?.pid === process.pid) await unlink(bridgePath);
        } catch {}
    };
    const getStatus = () => ({ running: server.listening, windowReady: readyWebContents.size > 0, port });
    app.on("will-quit", () => void cleanup());
    return { port, cleanup, getStatus };
}

/** 返回本机 MCP 状态与免源码启动配置（绝不暴露明文 Token）。 */
export async function handleMcpInfo(getStatus) {
    const status = getStatus ? getStatus() : { running: false, windowReady: false, port: 0 };
    const packaged = app.isPackaged;
    const serverPath = packaged ? join(process.resourcesPath, "mcp", "mcp-server.cjs") : join(import.meta.dirname, "mcp-server.js");
    const [serverExists, bridgeFileExists] = await Promise.all([
        stat(serverPath).then((info) => info.isFile(), () => false),
        stat(BRIDGE_FILE_PATH).then((info) => info.isFile(), () => false),
    ]);
    return Response.json({
        serverName: "miaowu-drama",
        running: status.running,
        windowReady: status.windowReady,
        port: status.port,
        packaged,
        platform: process.platform,
        bridgeFile: BRIDGE_FILE_PATH,
        bridgeFileExists,
        serverPath,
        serverExists,
        command: process.execPath,
        args: [serverPath],
        env: { ELECTRON_RUN_AS_NODE: "1" },
    });
}
