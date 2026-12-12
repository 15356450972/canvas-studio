/** 桌面应用用 app:// 加载页面，并由主进程提供 /__media、/__desktop 同域路由；浏览器里这些路由不存在。 */
export const isDesktop = typeof window !== "undefined" && window.location.protocol === "app:";

/** 由主进程代为下载，绕开图床不允许网页跨域读取的限制。 */
export function desktopMediaUrl(url: string) {
    return `/__media/${encodeURIComponent(url)}`;
}

/** 由主进程代为上传（仅 POST/PUT），绕开 Cloudflare R2/S3 及自定义图床的浏览器 CORS 限制。 */
export function desktopUploadUrl(url: string) {
    return `/__upload/${encodeURIComponent(url)}`;
}

async function imageFolder(path: string, init?: RequestInit, kind: "image" | "video" = "image") {
    const response = await fetch(`/__desktop/${kind}-folder${path}`, init);
    const data = (await response.json()) as { path?: string; error?: string };
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data.path || "";
}

/** 返回当前保存文件夹的路径，未设置时为空字符串。 */
export const readVideoFolder = () => imageFolder("", undefined, "video");
export const pickVideoFolder = () => imageFolder("/pick", { method: "POST" }, "video");
export const clearVideoFolder = () => imageFolder("/clear", { method: "POST" }, "video");
export const writeVideoFile = async (name: string, blob: Blob) => imageFolder(`/files/${encodeURIComponent(name)}`, { method: "POST", body: await blob.arrayBuffer() }, "video");

export const readImageFolder = () => imageFolder("");
export const pickImageFolder = () => imageFolder("/pick", { method: "POST" });
export const clearImageFolder = () => imageFolder("/clear", { method: "POST" });
/** 写入保存文件夹，返回实际落盘路径；同名文件不会被覆盖，会自动加序号。 */
export const writeImageFile = async (name: string, blob: Blob) => imageFolder(`/files/${encodeURIComponent(name)}`, { method: "POST", body: await blob.arrayBuffer() });

export type DesktopMcpInfo = {
    serverName: string;
    running: boolean;
    windowReady: boolean;
    port: number;
    packaged: boolean;
    platform: string;
    bridgeFile: string;
    bridgeFileExists: boolean;
    serverPath: string;
    serverExists: boolean;
    command: string;
    args: string[];
    env: Record<string, string>;
};

/** 读取桌面端内置 MCP 服务状态与免源码启动配置（不含明文 Token）。 */
export async function readDesktopMcpInfo(): Promise<DesktopMcpInfo> {
    const response = await fetch("/__desktop/mcp-info");
    if (!response.ok) throw new Error(`读取 MCP 状态失败 (HTTP ${response.status})`);
    return (await response.json()) as DesktopMcpInfo;
}

/** 将视频反推的本地视频缓存一份真实文件到桌面端 userData/video-reverse，便于反重力（Antigravity）直接读取。 */
export async function cacheVideoReverseFile(recordId: string, fileName: string, blob: Blob): Promise<{ path: string; fileName: string }> {
    const ext = fileName.match(/\.[a-zA-Z0-9]+$/)?.[0] || (blob.type.includes("webm") ? ".webm" : blob.type.includes("quicktime") ? ".mov" : ".mp4");
    const safeFileName = `${recordId.replace(/[^a-zA-Z0-9_-]/g, "")}${ext}`;
    const response = await fetch(`/__desktop/video-reverse-cache/${encodeURIComponent(safeFileName)}`, {
        method: "POST",
        body: await blob.arrayBuffer(),
    });
    const data = (await response.json().catch(() => ({}))) as { path?: string; fileName?: string; error?: string };
    if (!response.ok || !data.path) throw new Error(data.error || `写入视频缓存失败 (HTTP ${response.status})`);
    return { path: data.path, fileName: data.fileName || safeFileName };
}

export async function removeVideoReverseCacheFile(cacheFileName?: string): Promise<void> {
    if (!isDesktop || !cacheFileName) return;
    await fetch(`/__desktop/video-reverse-cache/${encodeURIComponent(cacheFileName)}`, { method: "DELETE" }).catch(() => undefined);
}

export function desktopVideoReverseCacheUrl(cacheFileName: string) {
    return `/__desktop/video-reverse-cache/${encodeURIComponent(cacheFileName)}`;
}