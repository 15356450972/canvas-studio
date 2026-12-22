import { AwsV4Signer } from "aws4fetch";
import axios from "axios";
import dayjs from "dayjs";
import { nanoid } from "nanoid";

import i18n from "@/i18n";
import { fetchableMediaUrl, isEphemeralMediaUrl, isStablePublicUrl } from "@/lib/media-url";
import { imageHosts, uploadHostedImage } from "@/services/api/image-hosts";
import { desktopUploadUrl, isDesktop } from "@/services/desktop";
import { getMediaBlob } from "@/services/file-storage";
import { getImageBlob, uploadImage, type UploadedImage } from "@/services/image-storage";
import { safeUploadFileName } from "@/services/public-upload-name";
import { retryPublicUpload } from "@/services/public-upload-retry";
import { useConfigStore, withLocalProxy, type PublicUploadConfig } from "@/stores/use-config-store";
import { saveGeneratedImageToFolder } from "@/stores/use-image-folder-store";

const UGUU_UPLOAD = "https://uguu.se/upload";
const DEV_UGUU_UPLOAD = "/__uguu/upload";
const POMF_UPLOAD = "https://pomf.lain.la/upload.php";
const DEV_POMF_UPLOAD = "/__pomf/upload.php";
const SDA1_UPLOAD = "https://p.sda1.dev/api/v1/upload_external_noform";
const TEMPFILE_UPLOAD = "https://tempfile.org/api/upload/local";

const MAX_BYTES = 128 * 1024 * 1024;
const SDA1_MAX_BYTES = 5 * 1024 * 1024;
const TEMPFILE_MAX_BYTES = 100 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 25_000;
const SESSION_CACHE_TTL_MS = 30 * 60 * 1000;
const HOST_RETRIES = 1;

// 1x1 透明 PNG，用于设置页「测试上传」
const TEST_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

export type PublicUploadSource = {
    name?: string;
    type?: string;
    url?: string;
    dataUrl?: string;
    publicUrl?: string;
    storageKey?: string;
    taskId?: string;
};

type UploadOptions = { signal?: AbortSignal; force?: boolean; bypassCache?: boolean };

const apiText = (key: string, options?: Record<string, unknown>) => i18n.t(`apiErrors.${key}`, options);
const sessionUploadCache = new Map<string, { url: string; expiresAt: number }>();
const inFlightUploads = new Map<string, Promise<string>>();

export { isPublicHttpUrl, isStablePublicUrl } from "@/lib/media-url";

export function clearPublicUploadCache() {
    sessionUploadCache.clear();
}

function isAbortError(error: unknown) {
    return axios.isCancel(error) || (error instanceof DOMException && error.name === "AbortError") || (error instanceof Error && error.name === "AbortError");
}

function makeHttpError(status: number, message: string) {
    return Object.assign(new Error(message), { code: status });
}

function normalizeHttpBase(raw: string) {
    const trimmed = raw.trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function isSpaHtmlFallback(contentType: string, text: string) {
    return contentType.includes("text/html") && (text.includes('id="root"') || text.includes("/src/main.tsx"));
}

async function fetchWithTimeout(url: string, init: RequestInit, signal?: AbortSignal, timeoutMs = UPLOAD_TIMEOUT_MS): Promise<Response> {
    if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
        if (timedOut) throw new Error(`上传超时（${Math.round(timeoutMs / 1000)}s）`);
        throw error;
    } finally {
        window.clearTimeout(timer);
        signal?.removeEventListener("abort", onExternalAbort);
    }
}

/** 优先走本地代理；桌面端通过主进程 /__upload 转发以绕过 CORS；若桌面端主进程尚未重启则回退直连。 */
async function uploadTransportFetch(targetUrl: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const proxied = withLocalProxy(targetUrl);
    if (proxied !== targetUrl) return fetchWithTimeout(proxied, init, signal);
    if (isDesktop) {
        const res = await fetchWithTimeout(desktopUploadUrl(targetUrl), init, signal);
        const ct = res.headers.get("content-type") || "";
        if (res.status === 404 || res.status === 405 || ct.includes("text/html")) {
            const probe = await res.clone().text().catch(() => "");
            if (isSpaHtmlFallback(ct, probe)) {
                return fetchWithTimeout(targetUrl, init, signal);
            }
        }
        return res;
    }
    return fetchWithTimeout(targetUrl, init, signal);
}

function extractXmlMessage(text: string) {
    const match = text.match(/<Message>([^<]+)<\/Message>/i) || text.match(/<Code>([^<]+)<\/Code>/i);
    return match?.[1]?.trim() || "";
}

async function uploadToR2(blob: Blob, name: string, cfg: PublicUploadConfig, signal?: AbortSignal): Promise<string> {
    const endpoint = normalizeHttpBase(cfg.r2Endpoint);
    const bucket = cfg.r2Bucket.trim().replace(/^\/+|\/+$/g, "");
    const accessKeyId = cfg.r2AccessKeyId.trim();
    const secretAccessKey = cfg.r2SecretAccessKey.trim();
    const publicBaseUrl = normalizeHttpBase(cfg.r2PublicBaseUrl);
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey || !publicBaseUrl) {
        throw new Error("Cloudflare R2 / S3 配置不完整，请补全 Endpoint、Bucket、Access Key、Secret Key 和公网访问域名");
    }

    const prefix = cfg.r2PathPrefix.trim().replace(/^\/+|\/+$/g, "");
    const objectKey = [prefix, dayjs().format("YYYYMMDD"), `${nanoid(10)}-${name || "file.bin"}`].filter(Boolean).join("/");
    const encodedKey = objectKey.split("/").map(encodeURIComponent).join("/");
    const putUrl = endpoint.endsWith(`/${bucket}`) ? `${endpoint}/${encodedKey}` : `${endpoint}/${encodeURIComponent(bucket)}/${encodedKey}`;

    const body = new Uint8Array(await blob.arrayBuffer());
    const contentType = blob.type || "application/octet-stream";
    const signer = new AwsV4Signer({
        method: "PUT",
        url: putUrl,
        headers: { "Content-Type": contentType },
        body,
        accessKeyId,
        secretAccessKey,
        service: "s3",
        region: cfg.r2Region.trim() || "auto",
    });
    const signed = await signer.sign();
    const headers = new Headers();
    signed.headers.forEach((value, key) => {
        if (key.toLowerCase() !== "host") headers.set(key, value);
    });

    const response = await uploadTransportFetch(signed.url.toString(), { method: "PUT", headers, body }, signal);
    if (!response.ok) {
        const text = await response.text().catch(() => "");
        const detail = extractXmlMessage(text) || text.slice(0, 140).trim();
        throw makeHttpError(response.status, `R2/S3 上传失败（HTTP ${response.status}${detail ? `：${detail}` : ""}）`);
    }
    return `${publicBaseUrl}/${encodedKey}`;
}

function readJsonPath(data: unknown, path: string): unknown {
    const tokens = path
        .trim()
        .replace(/\[(\d+)\]/g, ".$1")
        .split(".")
        .filter(Boolean);
    let current: unknown = data;
    for (const token of tokens) {
        if (current == null || typeof current !== "object") return undefined;
        current = (current as Record<string, unknown>)[token];
    }
    return current;
}

function extractUrlFromCustomResponse(rawText: string, uploadUrl: string, urlPath: string): string {
    const trimmed = rawText.trim();
    const resolveUrl = (candidate: unknown) => {
        if (typeof candidate !== "string") return "";
        const value = candidate.trim();
        if (/^https?:\/\//i.test(value)) return value;
        if (value.startsWith("/")) {
            try {
                return `${new URL(uploadUrl).origin}${value}`;
            } catch {
                return "";
            }
        }
        return "";
    };

    if (!urlPath.trim() && /^https?:\/\/\S+$/i.test(trimmed)) return trimmed;

    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        throw new Error(`自定义图床返回非 JSON 且不是有效链接：${trimmed.slice(0, 100)}`);
    }

    if (urlPath.trim()) {
        const direct = resolveUrl(readJsonPath(parsed, urlPath));
        if (direct) return direct;
        throw new Error(`未在返回 JSON 的 ${urlPath} 字段找到有效图片链接`);
    }

    const candidates = [
        readJsonPath(parsed, "url"),
        readJsonPath(parsed, "link"),
        readJsonPath(parsed, "src"),
        readJsonPath(parsed, "data.url"),
        readJsonPath(parsed, "data.link"),
        readJsonPath(parsed, "data.links.url"),
        readJsonPath(parsed, "data.src"),
        readJsonPath(parsed, "files.0.url"),
        readJsonPath(parsed, "result.url"),
        Array.isArray(parsed) ? readJsonPath(parsed, "0.url") : undefined,
        Array.isArray(parsed) ? readJsonPath(parsed, "0.src") : undefined,
    ];
    for (const item of candidates) {
        const found = resolveUrl(item);
        if (found) return found;
    }
    throw new Error("自定义图床未返回可识别的图片链接，请在设置中填写返回链接字段路径（如 data.url）");
}

async function uploadToCustomEndpoint(blob: Blob, name: string, cfg: PublicUploadConfig, signal?: AbortSignal): Promise<string> {
    const uploadUrl = normalizeHttpBase(cfg.customUploadUrl);
    if (!uploadUrl) throw new Error("请先填写自定义图床的上传接口地址");
    const form = new FormData();
    form.append(cfg.customFieldName.trim() || "file", blob, name || "file.bin");

    const headers = new Headers();
    const authRaw = cfg.customAuthHeader.trim();
    if (authRaw) {
        const colon = authRaw.indexOf(":");
        if (colon > 0 && !/\s/.test(authRaw.slice(0, colon))) {
            headers.set(authRaw.slice(0, colon).trim(), authRaw.slice(colon + 1).trim());
        } else {
            headers.set("Authorization", authRaw);
        }
    }

    const response = await uploadTransportFetch(uploadUrl, { method: "POST", headers, body: form }, signal);
    const text = await response.text().catch(() => "");
    if (!response.ok) {
        throw makeHttpError(response.status, `自定义图床返回 HTTP ${response.status}${text ? `：${text.slice(0, 120)}` : ""}`);
    }
    return extractUrlFromCustomResponse(text, uploadUrl, cfg.customUrlPath);
}

async function parseJsonOrThrow(response: Response, hostName: string) {
    const ct = response.headers.get("content-type") || "";
    const text = await response.text().catch(() => "");
    if (isSpaHtmlFallback(ct, text)) {
        throw makeHttpError(404, `${hostName} 同域转发尚未激活（重启桌面端后生效）`);
    }
    if (!response.ok) {
        throw makeHttpError(response.status, `${hostName} 返回 HTTP ${response.status}`);
    }
    try {
        return JSON.parse(text) as Record<string, unknown>;
    } catch {
        throw makeHttpError(502, `${hostName} 返回了非 JSON 响应`);
    }
}

async function uploadToSda1(blob: Blob, name: string, signal?: AbortSignal): Promise<string> {
    const endpoint = `${SDA1_UPLOAD}?filename=${encodeURIComponent(name || "file.png")}`;
    const response = await fetchWithTimeout(
        withLocalProxy(endpoint),
        { method: "POST", headers: { "Content-Type": blob.type || "application/octet-stream" }, body: blob },
        signal,
    );
    const data = await parseJsonOrThrow(response, "p.sda1.dev");
    const url = readJsonPath(data, "data.url");
    if (data.success && typeof url === "string" && /^https?:\/\//i.test(url)) return url;
    throw new Error(String(data.message || "p.sda1.dev 未返回有效链接"));
}

async function uploadToPomf(blob: Blob, name: string, signal?: AbortSignal): Promise<string> {
    const form = new FormData();
    form.append("files[]", blob, name || "file.bin");
    const proxied = withLocalProxy(POMF_UPLOAD);
    const url = proxied !== POMF_UPLOAD ? proxied : DEV_POMF_UPLOAD;
    const response = await fetchWithTimeout(url, { method: "POST", body: form }, signal);
    const data = await parseJsonOrThrow(response, "pomf.lain.la");
    const fileUrl = readJsonPath(data, "files.0.url");
    if (data.success && typeof fileUrl === "string" && /^https?:\/\//i.test(fileUrl)) return fileUrl;
    throw new Error(String(data.description || "pomf.lain.la 未返回有效链接"));
}

async function uploadToTempfile(blob: Blob, name: string, signal?: AbortSignal): Promise<string> {
    const form = new FormData();
    form.append("files", blob, name || "file.bin");
    form.append("expiryHours", "24");
    const response = await fetchWithTimeout(withLocalProxy(TEMPFILE_UPLOAD), { method: "POST", body: form }, signal);
    const data = await parseJsonOrThrow(response, "tempfile.org");
    const fileId = readJsonPath(data, "files.0.id");
    if (data.success && typeof fileId === "string" && fileId.trim()) {
        return `https://tempfile.org/${encodeURIComponent(fileId.trim())}/download`;
    }
    throw new Error(String(data.message || "tempfile.org 未返回有效链接"));
}

async function uploadToUguu(blob: Blob, name: string, signal?: AbortSignal): Promise<string> {
    const form = new FormData();
    form.append("files[]", blob, name || "file.bin");
    const proxied = withLocalProxy(UGUU_UPLOAD);
    const url = proxied !== UGUU_UPLOAD ? proxied : DEV_UGUU_UPLOAD;
    const response = await fetchWithTimeout(url, { method: "POST", body: form }, signal);
    const data = await parseJsonOrThrow(response, "uguu.se");
    const fileUrl = readJsonPath(data, "files.0.url");
    if (data.success && typeof fileUrl === "string" && /^https?:\/\//i.test(fileUrl)) return fileUrl;
    const failure = new Error(String(data.description || "uguu.se 未返回有效链接"));
    if (/\b(server error|bad gateway|service unavailable|gateway timeout)\b/i.test(failure.message)) Object.assign(failure, { code: 503 });
    throw failure;
}

type FreeHost = {
    name: string;
    maxBytes: number;
    upload: (blob: Blob, name: string, signal?: AbortSignal) => Promise<string>;
};

const FREE_HOSTS: FreeHost[] = [
    { name: "p.sda1.dev", maxBytes: SDA1_MAX_BYTES, upload: uploadToSda1 },
    { name: "pomf.lain.la", maxBytes: MAX_BYTES, upload: uploadToPomf },
    { name: "tempfile.org", maxBytes: TEMPFILE_MAX_BYTES, upload: uploadToTempfile },
    { name: "uguu.se", maxBytes: MAX_BYTES, upload: uploadToUguu },
];

async function runHostWithRetry(operation: () => Promise<string>, signal?: AbortSignal) {
    return retryPublicUpload(
        async () => {
            if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
            return operation();
        },
        {
            retries: HOST_RETRIES,
            delay: (ms) => new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
        },
    );
}

async function uploadToFreeHosts(blob: Blob, name: string, signal?: AbortSignal): Promise<{ url: string; provider: string }> {
    const errors: string[] = [];
    for (const host of FREE_HOSTS) {
        if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
        if (blob.size > host.maxBytes) continue;
        try {
            const url = await runHostWithRetry(() => host.upload(blob, name, signal), signal);
            return { url, provider: host.name };
        } catch (error) {
            if (isAbortError(error)) throw error;
            errors.push(`${host.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    throw new Error(errors.length ? errors.join("；") : "没有可用的免费图床线路");
}

function configFingerprint(cfg: PublicUploadConfig) {
    if (cfg.mode === "r2") return `r2:${cfg.r2Endpoint}|${cfg.r2Bucket}|${cfg.r2PublicBaseUrl}|${cfg.r2PathPrefix}|${cfg.r2AccessKeyId}`;
    if (cfg.mode === "custom") return `custom:${cfg.customUploadUrl}|${cfg.customFieldName}|${cfg.customUrlPath}`;
    return cfg.mode;
}

async function uploadWithConfig(
    blob: Blob,
    name: string,
    cfg: PublicUploadConfig,
    options?: { signal?: AbortSignal; allowFallback?: boolean },
): Promise<{ url: string; provider: string }> {
    const safeName = safeUploadFileName(name, blob.type);
    const allowFallback = options?.allowFallback ?? cfg.fallbackToFree;

    const mode = cfg.mode;
    if (mode === "auto") return uploadToFreeHosts(blob, safeName, options?.signal);
    if (mode === "freeimage" && !cfg.freeImageApiKey.trim()) throw new Error("请先填写 FreeImage.host API Key");
    try {
        const url = await runHostWithRetry(() => {
            if (mode === "r2") return uploadToR2(blob, safeName, cfg, options?.signal);
            if (mode === "custom") return uploadToCustomEndpoint(blob, safeName, cfg, options?.signal);
            return uploadHostedImage(mode, blob, cfg.freeImageApiKey, (target, init) => uploadTransportFetch(target, init, options?.signal));
        }, options?.signal);
        const provider = mode === "r2" ? "Cloudflare R2 / S3" : mode === "custom" ? "自定义图床" : imageHosts[mode];
        return { url, provider };
    } catch (error) {
        if (isAbortError(error) || !allowFallback) throw error;
        return uploadToFreeHosts(blob, safeName, options?.signal);
    }
}

/** 文件名会原样进入 multipart，非 ASCII 名会让部分图床返回 500，统一转成安全名。 */
function fileName(source: PublicUploadSource, blob: Blob) {
    return safeUploadFileName(source.name, source.type || blob.type);
}

async function loadBlob(source: PublicUploadSource, signal?: AbortSignal) {
    if (source.storageKey) {
        const stored = (await getImageBlob(source.storageKey)) || (await getMediaBlob(source.storageKey));
        if (stored) return stored;
    }
    const src = source.dataUrl || source.url;
    if (!src) throw new Error(apiText("publicUploadNoFile"));
    const response = await fetch(src.startsWith("blob:") || src.startsWith("data:") ? src : fetchableMediaUrl(src), { signal });
    if (!response.ok) throw new Error(isEphemeralMediaUrl(src) ? apiText("referenceUrlExpired") : apiText("publicUploadNoFile"));
    const blob = await response.blob();
    if (!blob.size) throw new Error(apiText("publicUploadNoFile"));
    return blob;
}

export async function uploadPublicFile(blob: Blob, name: string, options?: UploadOptions) {
    if (blob.size > MAX_BYTES) throw new Error(apiText("publicUploadTooLarge"));
    const cfg = useConfigStore.getState().publicUpload;
    try {
        const result = await uploadWithConfig(blob, name, cfg, { signal: options?.signal });
        return result.url;
    } catch (error) {
        if (isAbortError(error)) throw error;
        const detail = error instanceof Error ? error.message : String(error || "");
        throw new Error(apiText("publicUploadFailed", { message: detail ? `：${detail}` : "" }));
    }
}

/** 用于设置页「测试上传」：真实上传一张 1x1 PNG，测试自定义配置时不静默回退，便于排错。 */
export async function testPublicUpload(configOverride?: PublicUploadConfig): Promise<{ url: string; provider: string }> {
    const cfg = configOverride || useConfigStore.getState().publicUpload;
    const raw = window.atob(TEST_PNG_BASE64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    const blob = new Blob([bytes], { type: "image/png" });
    return uploadWithConfig(blob, "test-upload.png", cfg, { allowFallback: cfg.mode === "auto" });
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
    return new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
        signal.addEventListener("abort", onAbort, { once: true });
        promise.then(
            (value) => {
                signal.removeEventListener("abort", onAbort);
                resolve(value);
            },
            (error) => {
                signal.removeEventListener("abort", onAbort);
                reject(error);
            },
        );
    });
}

/** 垫图按需上传公网，并在当前会话内对同 storageKey 做 30 分钟并发去重与链接复用。 */
export async function resolvePublicHttpUrl(source: PublicUploadSource, options?: UploadOptions) {
    const local = Boolean(source.storageKey || source.dataUrl?.startsWith("data:") || source.dataUrl?.startsWith("blob:"));
    if (!options?.force && !local) {
        const existing = isStablePublicUrl(source.publicUrl) || isStablePublicUrl(source.url) || isStablePublicUrl(source.dataUrl);
        if (existing) return existing;
    }

    const cfg = useConfigStore.getState().publicUpload;
    const cacheKey = source.storageKey ? `${configFingerprint(cfg)}:${source.storageKey}` : "";

    if (cacheKey && !options?.bypassCache) {
        const cached = sessionUploadCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) return cached.url;
        const existingPromise = inFlightUploads.get(cacheKey);
        if (existingPromise) return awaitWithSignal(existingPromise, options?.signal);

        const sharedTask = (async () => {
            const blob = await loadBlob(source);
            const url = await uploadPublicFile(blob, fileName(source, blob));
            sessionUploadCache.set(cacheKey, { url, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
            return url;
        })();
        inFlightUploads.set(cacheKey, sharedTask);
        void sharedTask
            .finally(() => {
                if (inFlightUploads.get(cacheKey) === sharedTask) inFlightUploads.delete(cacheKey);
            })
            .catch(() => {});
        return awaitWithSignal(sharedTask, options?.signal);
    }

    const blob = await loadBlob(source, options?.signal);
    return uploadPublicFile(blob, fileName(source, blob), options);
}

export async function resolvePublicHttpUrls(sources: PublicUploadSource[], options?: UploadOptions) {
    return Promise.all(sources.map((source) => resolvePublicHttpUrl(source, options)));
}

/** 生成结果只落本地，不再预先上传公网；桌面应用设置了保存文件夹时再另存一份原文件，name 为文件名（不含扩展名）。 */
export async function persistGeneratedImage(input: string | Blob, options?: UploadOptions & { name?: string }): Promise<UploadedImage> {
    const stored = await uploadImage(input, options);
    const blob = stored.storageKey ? await getImageBlob(stored.storageKey) : null;
    if (blob) void saveGeneratedImageToFolder(blob, options?.name || dayjs().format("YYYYMMDD-HHmmss"));
    return stored;
}
