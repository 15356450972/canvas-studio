import { Button, Input } from "antd";
import { AlertCircle, CheckCircle2, Copy, Plug, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useCopyText } from "@/hooks/use-copy-text";
import { isDesktop, readDesktopMcpInfo, type DesktopMcpInfo } from "@/services/desktop";

function platformLabel(platform: string) {
    if (platform === "darwin") return "macOS";
    if (platform === "win32") return "Windows";
    if (platform === "linux") return "Linux";
    return platform || "未知系统";
}

function buildMcpConfigJson(info: DesktopMcpInfo) {
    return JSON.stringify(
        {
            mcpServers: {
                [info.serverName]: {
                    command: info.command,
                    args: info.args,
                    env: info.env,
                },
            },
        },
        null,
        2,
    );
}

function buildAiConnectPrompt(info: DesktopMcpInfo, configJson: string) {
    return [
        `请帮我检测并连接本机「喵呜漫剧」桌面应用的 MCP 工具（\`${info.serverName}\`，当前系统：${platformLabel(info.platform)}）。不需要源码，也不依赖系统 Node.js（已通过应用内置运行时 \`ELECTRON_RUN_AS_NODE=1\` 启动）。`,
        "",
        "请按以下步骤依次执行：",
        "1. **检测环境与桥接状态**：",
        `   - 检查可执行文件是否存在：\`${info.command}\``,
        `   - 检查 MCP 服务文件是否存在：\`${info.serverPath}\``,
        `   - 检查运行中桥接文件是否存在：\`${info.bridgeFile}\`（若不存在，请提醒我先打开「喵呜漫剧」桌面应用）`,
        "   - 用内置运行时读取桥接文件中的 `port` 与 `token` 并请求 `GET http://127.0.0.1:<port>/health`，确认返回 `ok: true` 且 `ready: true`（注意：**严禁在回复中输出或泄露明文 token**）。",
        `2. **合并写入 MCP 配置**：识别你当前所在的 AI 客户端（如 Antigravity、Claude Code、Codex、Cursor、Windsurf、Cline 等），找到对应的 MCP 配置文件，**保留已有其他配置**，仅新增或更新 \`${info.serverName}\`：`,
        "```json",
        configJson,
        "```",
        "   - 若移动过桌面应用安装位置，请重新打开「设置 → MCP 连接」复制最新路径。",
        "3. **生效与重载**：若当前客户端需要刷新或重启才能加载新 MCP 工具，请明确告诉我操作步骤。",
        `4. **连通性验收**：配置生效后调用 \`${info.serverName}\` 的 \`app_status\` 工具确认 \`connected: true\`，并简明汇报当前项目数量与默认模型；若任一步失败，请直接给出原因并帮我修复。`,
    ].join("\n");
}

export function ConfigMcpConnect({ active }: { active: boolean }) {
    const copyText = useCopyText();
    const [loading, setLoading] = useState(false);
    const [info, setInfo] = useState<DesktopMcpInfo | null>(null);
    const [error, setError] = useState("");
    const [showJson, setShowJson] = useState(false);

    const refresh = useCallback(async () => {
        if (!isDesktop) return;
        setLoading(true);
        setError("");
        try {
            setInfo(await readDesktopMcpInfo());
        } catch (err) {
            setError(err instanceof Error ? err.message : "无法读取 MCP 状态，请重启桌面应用后再试");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (active && isDesktop) void refresh();
    }, [active, refresh]);

    const configJson = useMemo(() => (info ? buildMcpConfigJson(info) : ""), [info]);
    const aiPrompt = useMemo(() => (info ? buildAiConnectPrompt(info, configJson) : ""), [info, configJson]);
    const ready = Boolean(info?.running && info.windowReady && info.serverExists && info.bridgeFileExists);

    if (!isDesktop) {
        return (
            <section className="rounded-lg border border-border p-4 text-xs leading-relaxed text-muted-foreground">
                <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Plug className="size-4 text-primary" />
                    <span>MCP 本地连接</span>
                </div>
                当前为浏览器网页访问模式，浏览器无法监听本机桥接端口。请使用「喵呜漫剧」桌面应用打开此页面，即可一键复制指令让外部 AI 自动检测并连接。
            </section>
        );
    }

    return (
        <section className="space-y-3 rounded-lg border border-border p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <Plug className="size-4 text-primary" />
                        <span>连接 AI 客户端（MCP）</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                        无需源代码、无需单独安装 Node.js。点击下方按钮把指令发给 Antigravity、Claude Code、Cursor、Codex 等支持本地 MCP 的 AI，即可自动检测并完成配置。
                    </div>
                </div>
                <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void refresh()}>
                    重新检测
                </Button>
            </div>

            {error ? (
                <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{error}</span>
                </div>
            ) : info ? (
                <>
                    <div className="grid gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs sm:grid-cols-3">
                        <StatusItem ok={info.running && info.windowReady} label="本机桥接服务" detail={info.running ? `127.0.0.1:${info.port}` : "未启动"} />
                        <StatusItem
                            ok={info.serverExists}
                            label="MCP 启动入口"
                            detail={info.serverExists ? (info.packaged ? "已内置（免源码）" : "开发模式脚本") : "缺少 mcp-server.cjs，请重新打包"}
                        />
                        <StatusItem ok={info.bridgeFileExists} label="本机凭据文件" detail={info.bridgeFileExists ? "已就绪（仅本机可读）" : "未生成"} />
                    </div>

                    {!ready ? (
                        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
                            当前检测到部分检查项未就绪：若刚更新代码请先重启或重新打包桌面端（<code className="font-mono">npm run pack</code>），再点「重新检测」。
                        </div>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            type="primary"
                            icon={<Sparkles className="size-3.5" />}
                            onClick={() => copyText(aiPrompt, "已复制连接指令，直接粘贴发给 AI 即可")}
                        >
                            复制给 AI 的检测与连接指令
                        </Button>
                        <Button icon={<Copy className="size-3.5" />} onClick={() => copyText(configJson, "已复制 MCP JSON 配置")}>
                            仅复制 JSON 配置
                        </Button>
                        <Button type="text" size="small" onClick={() => setShowJson((value) => !value)}>
                            {showJson ? "查看 AI 指令" : "查看 JSON 配置"}
                        </Button>
                    </div>

                    <Input.TextArea
                        readOnly
                        rows={showJson ? 11 : 10}
                        value={showJson ? configJson : aiPrompt}
                        className="!font-mono !text-[11.5px] !leading-relaxed"
                    />

                    <div className="text-[11.5px] leading-relaxed text-muted-foreground">
                        安全说明：复制的指令与配置均<strong className="text-foreground">不包含明文 Token</strong>，MCP 启动时会自动读取权限为 <code className="text-foreground">600</code> 的{" "}
                        <code className="text-foreground">{info.bridgeFile}</code>；应用重启后端口与密钥会自动刷新，无需重新配置。若将软件移动到了其他目录，重新复制一次即可。
                    </div>
                </>
            ) : (
                <div className="rounded-md border border-border bg-muted/40 px-3 py-4 text-center text-xs text-muted-foreground">正在检测桌面端 MCP 状态...</div>
            )}
        </section>
    );
}

function StatusItem({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
    return (
        <div className="flex items-start gap-2">
            {ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" /> : <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />}
            <div className="min-w-0">
                <div className="font-medium text-foreground">{label}</div>
                <div className="truncate text-[11px] text-muted-foreground" title={detail}>
                    {detail}
                </div>
            </div>
        </div>
    );
}
