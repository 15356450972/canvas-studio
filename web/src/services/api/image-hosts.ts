import { nanoid } from "nanoid";

import { safeUploadFileName } from "@/services/public-upload-name";

export const imageHosts = {
    freebeat: "Freebeat",
    freeimage: "FreeImage.host",
    pomf2: "Pomf2",
};

type ImageHost = keyof typeof imageHosts;
type Transport = (url: string, init: RequestInit) => Promise<Response>;

async function requestJson(send: Transport, url: string, body: FormData | string) {
    const headers = typeof body === "string" ? { "Content-Type": "application/json" } : undefined;
    const response = await send(url, { method: "POST", headers, body, credentials: "omit" });
    if (!response.ok) throw Object.assign(new Error(`${new URL(url).host} 返回 HTTP ${response.status}`), { code: response.status });
    return response.json();
}

function imageUrl(value: unknown, host: ImageHost) {
    if (typeof value === "string" && /^https:\/\//i.test(value) && /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(new URL(value).pathname)) return value;
    throw new Error(`${imageHosts[host]} 未返回带图片后缀的 HTTPS 链接`);
}

export async function uploadHostedImage(host: ImageHost, blob: Blob, apiKey: string, send: Transport) {
    if (!Object.hasOwn(imageHosts, host)) throw new Error("请选择有效的图片上传渠道");
    const ext = safeUploadFileName("", blob.type).split(".").pop();
    if (!blob.type.startsWith("image/") || ext === "bin") throw new Error(`${imageHosts[host]} 不支持此文件类型`);
    const name = `${nanoid()}.${ext}`;
    if (host === "freebeat") {
        const time = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
        const key = `dance/aivideo/reference/image/${time}_${name}`;
        const result = await requestJson(send, "https://api.freebeatfit.com/api/v2/file/genUploadSignUrl",
            JSON.stringify({ reqList: [{ key, fileName: name, bucketName: "freebeat-static" }] }));
        const item = Array.isArray(result.data) ? result.data[0] : result.data;
        if (result.code !== 0 || !item?.signURL) throw new Error("Freebeat 未返回上传签名");
        const target = new URL(item.signURL);
        const url = imageUrl(item.finalStaticUrl, host);
        if (target.protocol !== "https:" || !target.hostname.endsWith(".amazonaws.com") || new URL(url).hostname !== "static.freebeat.ai") {
            throw new Error("Freebeat 返回的上传或图片地址异常");
        }
        const headers = new Headers({ "Content-Type": blob.type === "image/jpg" ? "image/jpeg" : blob.type });
        if (target.searchParams.get("X-Amz-SignedHeaders")?.split(";").includes("x-amz-acl")) headers.set("x-amz-acl", "public-read");
        const response = await send(item.signURL, { method: "PUT", headers, body: blob, credentials: "omit", redirect: "error" });
        if (!response.ok) throw Object.assign(new Error(`Freebeat 上传失败 (HTTP ${response.status})`), { code: response.status });
        return url;
    }
    const form = new FormData();
    if (host === "freeimage") {
        form.set("key", apiKey.trim());
        form.set("action", "upload");
        form.set("format", "json");
        form.set("source", blob, name);
        const result = await requestJson(send, "https://freeimage.host/api/1/upload", form);
        if (result.status_code && result.status_code !== 200) throw new Error("FreeImage.host 上传失败，请检查 API Key");
        return imageUrl(result.image?.url, host);
    }
    form.set("files[]", blob, name);
    const result = await requestJson(send, "https://pomf2.lain.la/upload.php", form);
    return imageUrl(result.success && result.files?.[0]?.url, host);
}
