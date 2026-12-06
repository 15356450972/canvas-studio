import { desktopMediaUrl, isDesktop } from "@/services/desktop";
import { OIIOII_HOST, withLocalProxy } from "@/stores/use-config-store";

const EPHEMERAL_MEDIA_HOST = /(\.volces\.com|\.volcengine\.com)$/i;

export function isPublicHttpUrl(value?: string) {
    if (!value || !/^https?:\/\//i.test(value)) return "";
    try {
        const hostname = new URL(value).hostname;
        if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0" || hostname === "[::1]") return "";
        return value;
    } catch {
        return "";
    }
}

export function isEphemeralMediaUrl(value?: string) {
    const url = isPublicHttpUrl(value);
    if (!url) return "";
    try {
        return EPHEMERAL_MEDIA_HOST.test(new URL(url).hostname) ? url : "";
    } catch {
        return "";
    }
}

export function isOiioiiMediaUrl(value?: string) {
    const url = isPublicHttpUrl(value);
    if (!url) return "";
    try {
        return new URL(url).hostname === OIIOII_HOST ? url : "";
    } catch {
        return "";
    }
}

// 临时图床链接会过期（uguu 约 3 小时、tempfile 24 小时），不能当稳定地址长期复用。
function isTemporaryUploadHost(url: string) {
    try {
        return /(^|\.)(uguu\.se|tempfile\.org)$/i.test(new URL(url).hostname);
    } catch {
        return false;
    }
}

export function isStablePublicUrl(value?: string) {
    const url = isPublicHttpUrl(value);
    return url && !isEphemeralMediaUrl(url) && !isOiioiiMediaUrl(url) && !isTemporaryUploadHost(url) ? url : "";
}

export function sameOriginMediaUrl(value: string) {
    const ephemeral = isEphemeralMediaUrl(value);
    if (!ephemeral) return value;
    const parsed = new URL(ephemeral);
    return `/__tos/${parsed.hostname}${parsed.pathname}${parsed.search}`;
}

export function fetchableMediaUrl(value: string) {
    if (!value || value.startsWith("blob:") || value.startsWith("data:") || value.startsWith("/")) return value;
    const rewritten = sameOriginMediaUrl(value);
    if (rewritten !== value) return rewritten;
    const proxied = withLocalProxy(value);
    // 用户配置的本地代理优先；桌面应用里其余 http(s) 地址交给主进程下载。
    return proxied === value && isDesktop && /^https?:\/\//i.test(value) ? desktopMediaUrl(value) : proxied;
}
