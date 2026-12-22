import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { App } from "antd";
import { nanoid } from "nanoid";
import { ArrowUp, AtSign, BookOpen, ChevronRight, Clapperboard, FileText, Lightbulb, LoaderCircle, MessageSquarePlus, Paperclip, PlugZap, Square, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { useAgentStore } from "@/stores/use-agent-store";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { getActiveEpisode, getProjectEpisodes, useComicDramaStore, type ComicDramaProject } from "@/stores/use-comic-drama-store";
import { matchPromptAssets, type ScriptTarget } from "../comic-drama-ai";
import { buildWritingCanvas, sendDramaToCanvas } from "../drama-canvas";
import { runWritingTurn, type EpisodePlan, type WritingMode } from "../creative-assistant";
import { MentionTextarea, type MentionTextareaHandle } from "./mention-textarea";

const LocalAgentPanel = lazy(() => import("@/components/agent/local-agent-panel").then(({ LocalAgentPanel }) => ({ default: LocalAgentPanel })));
const labels = { storySetting: "故事设定", outline: "分集大纲", script: "剧本正文" };
const actions = [
    { id: "idea", icon: Lightbulb, title: "从一个点子写剧本", note: "用一句灵感梳理人物、目标与冲突" },
    { id: "novel", icon: BookOpen, title: "小说改编", note: "保留原文，先确定故事的改编方向" },
    { id: "video", icon: Clapperboard, title: "参考短剧拉片", note: "从反推项目带入场次、动作与对白" },
    { id: "script", icon: FileText, title: "剧本拆分镜", note: "粘贴或导入剧本，提取资产或直接拆镜" },
] as const;
const tool = "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg p-2 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45";
const primary = "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";

type Props = {
    project: ComicDramaProject;
    target: ScriptTarget;
    ensureTextModel: () => boolean;
    onWriting: (busy: boolean) => void;
    onPreview: (target: ScriptTarget, text: string, origin: string) => void;
    onStart: (id: (typeof actions)[number]["id"]) => void;
};

export function StudioCreationAssistant({ project, target, ensureTextModel, onWriting, onPreview, onStart }: Props) {
    const { message, modal } = App.useApp();
    const navigate = useNavigate();
    const config = useEffectiveConfig();
    const episode = getActiveEpisode(project);
    const history = episode.writingMessages || [];
    const [threadId, setThreadId] = useState(() => history.at(-1)?.threadId || nanoid());
    const turns = history.filter((item) => item.threadId === threadId);
    const [mode, setMode] = useState<WritingMode>("对话");
    const [agent, setAgent] = useState(false);
    const [input, setInput] = useState("");
    const [files, setFiles] = useState<File[]>([]);
    const [withProject, setWithProject] = useState(false);
    const [picked, setPicked] = useState<string[]>([]);
    const [stage, setStage] = useState("");
    const [stream, setStream] = useState("");
    const [plan, setPlan] = useState<EpisodePlan>();
    const request = useRef<AbortController | null>(null);
    const composer = useRef<MentionTextareaHandle>(null);
    const picker = useRef<HTMLInputElement>(null);
    const timeline = useRef<HTMLDivElement>(null);
    const busy = Boolean(stage);
    const novel = project.scriptSection === "novelSource";
    const finalTarget = mode === "一键创作" ? "script" : target;
    const references = useMemo(() => {
        const matches = new Set(matchPromptAssets(project.assets, input, [], false, picked));
        return project.assets.filter((item) => matches.has(item.id));
    }, [input, picked, project.assets]);
    useEffect(
        () => () => {
            request.current?.abort();
            onWriting(false);
        },
        [onWriting],
    );
    useEffect(() => {
        if (timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
    }, [turns.length, threadId, stream, stage, agent]);

    const resetComposer = (id: string) => {
        setThreadId(id);
        setInput("");
        setPicked([]);
        setFiles([]);
        setWithProject(false);
    };
    const addFiles = (items: File[]) => {
        if (items.some((file) => !/^(image|video)\//.test(file.type) && !/\.(txt|md)$/i.test(file.name))) {
            return message.warning("请选择图片、视频、TXT 或 Markdown 文本");
        }
        setFiles((current) => [...current, ...items]);
    };
    const send = async () => {
        if (request.current || plan) return;
        if (novel && mode === "写作" && !project.novelSource?.trim() && !files.length) return message.info("请先粘贴或添加小说原文");
        if (!input.trim() && !files.length && !withProject && (mode === "对话" || ![project.storySetting, project.outline, novel && project.novelSource, finalTarget === "script" && episode.script].some(Boolean))) {
            composer.current?.focus();
            return message.info("请写一句创作要求或添加素材");
        }
        if (!ensureTextModel()) return;
        const controller = new AbortController();
        request.current = controller;
        onWriting(true);
        setStage("正在准备素材");
        try {
            const result = await runWritingTurn({
                config,
                project,
                threadId,
                mode,
                target: finalTarget,
                instruction: input.trim(),
                files,
                references,
                withProject,
                signal: controller.signal,
                onStage: setStage,
                onDelta: setStream,
            });
            controller.signal.throwIfAborted();
            const store = useComicDramaStore.getState();
            const latest = store.projects.find((p) => p.id === project.id);
            if (!latest || getActiveEpisode(latest).id !== episode.id) return;
            store.updateProject(project.id, {
                episodes: getProjectEpisodes(latest).map((ep) => (ep.id === episode.id ? { ...ep, writingMessages: [...(ep.writingMessages || []), ...result.turn] } : ep)),
            });
            if (result.plan) setPlan(result.plan);
            else if (mode === "写作") onPreview(target, result.turn[1].text, input.trim() || labels[target]);
            resetComposer(threadId);
        } catch (error) {
            if (!controller.signal.aborted) message.error(error instanceof Error ? error.message : "创作失败，请重试");
        } finally {
            if (request.current === controller) {
                request.current = null;
                onWriting(false);
                setStream("");
                setStage("");
            }
        }
    };

    const applyPlan = () => {
        if (!plan) return;
        const commit = () => {
            const store = useComicDramaStore.getState();
            const current = store.projects.find((p) => p.id === project.id);
            const source = plan.source;
            if (
                !current ||
                getActiveEpisode(current).id !== episode.id ||
                current.outline !== source.outline ||
                current.storySetting !== source.storySetting ||
                current.script !== source.script ||
                current.shots !== source.shots ||
                current.assets !== source.assets
            ) {
                return message.warning("剧本、分镜或资产已变化，请重新生成方案");
            }
            const patch = { script: plan.script, assets: [...current.assets, ...plan.assets], shots: plan.shots, scriptSection: "script" as const };
            try {
                const canvas = buildWritingCanvas({ ...current, ...patch });
                const id = sendDramaToCanvas(current, canvas);
                store.updateProject(current.id, patch);
                navigate(`/canvas/${id}`);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "无法写入画布");
            }
        };
        if (
            episode.script.trim() ||
            episode.shots.length > 1 ||
            episode.shots.some((shot) => shot.image || shot.video || shot.videoPrompt || shot.imagePrompt || shot.visualDescription || shot.dialogue || shot.videoTask || shot.assetIds.length || shot.imageHistory?.length || shot.videoHistory?.length)
        ) {
            modal.confirm({ title: `替换「${episode.title}」的正文和分镜？`, content: "本集原有镜头及其生成结果将被替换。保留资产库、其他分集和画布已有节点。", okText: "替换并打开画布", cancelText: "取消", onOk: commit });
        } else commit();
    };

    if (plan)
        return (
            <div className="flex min-h-0 flex-1 flex-col gap-3 p-2 pt-4">
                <h3 className="text-sm font-semibold">{episode.title} · 创作预览</h3>
                <div className="studio-scrollbar min-h-0 flex-1 space-y-3 overflow-auto text-sm leading-6">
                    <p className="whitespace-pre-wrap break-words">{plan.script}</p>
                    <h4 className="border-t border-border pt-3 font-medium">新增资产 · {plan.assets.length}</h4>
                    {plan.assets.map((asset) => (
                        <p key={asset.id}>
                            <strong>{asset.name}</strong>　{asset.description}
                        </p>
                    ))}
                    <h4 className="border-t border-border pt-3 font-medium">本集分镜 · {plan.shots.length}</h4>
                    {plan.shots.map((shot) => (
                        <details key={shot.id}>
                            <summary className="cursor-pointer">
                                {shot.sequence}　{shot.title} · {shot.durationSeconds} 秒
                            </summary>
                            <p className="whitespace-pre-wrap text-xs leading-6 text-muted-foreground">{shot.videoPrompt}</p>
                        </details>
                    ))}
                </div>
                <p className="text-xs text-muted-foreground">将镜头追加到本剧画布，每镜独立连接脚本和设定图，缺图时使用文字设定。图片和视频需另行生成。</p>
                <div className="flex justify-between">
                    <button className={tool} onClick={() => setPlan(undefined)}>
                        返回对话
                    </button>
                    <button className={primary} onClick={applyPlan}>
                        写入并打开画布
                    </button>
                </div>
            </div>
        );

    if (agent)
        return (
            <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between">
                    <button className={tool} onClick={() => setAgent(false)}>
                        返回创作对话
                    </button>
                    <button
                        className={cn(tool, "text-primary")}
                        onClick={() => {
                            const state = useAgentStore.getState();
                            if (!state.connected) return message.info("请先在连接设置中连接本地 Agent");
                            const context = `当前漫剧《${project.title}》，项目 ID ${project.id}，第 ${episode.number} 集（${episode.id}）。请用 drama_get_project 读取本剧，先核对项目和分集，再处理以下要求。\n${input}`;
                            state.setAgentState({ activeTab: "chat", prompt: [state.prompt, context].filter(Boolean).join("\n") });
                        }}
                    >
                        带入本剧与要求
                    </button>
                </div>
                <p className="px-2 pb-2 text-xs leading-5 text-muted-foreground">本地 Agent 使用独立会话。连接后可选技能，MCP 工具取决于本地配置。带入后请核对再发送。</p>
                <Suspense fallback={<span className="p-4 text-sm">正在加载本地工具…</span>}>
                    <LocalAgentPanel embedded onCollapse={() => setAgent(false)} />
                </Suspense>
            </div>
        );

    const threads = new Map<string, string>();
    for (const item of history) if (!threads.has(item.threadId)) threads.set(item.threadId, item.text);
    const button = mode === "对话" ? "发送" : mode === "一键创作" ? "生成本集方案" : novel ? "提炼设定" : target === "script" ? "智能扩写剧本" : "生成" + labels[target];
    return (
        <>
            <div className="flex items-center gap-1 border-b border-border/70 py-2">
                {(["对话", "写作", "一键创作"] as const).map((name) => (
                    <button key={name} disabled={busy} aria-pressed={mode === name} className={cn(tool, mode === name && "bg-accent text-primary")} onClick={() => setMode(name)}>
                        {name}
                    </button>
                ))}
                <button className={cn(tool, "ml-auto")} disabled={busy} onClick={() => setAgent(true)}>
                    <PlugZap size={14} />
                    技能 / MCP
                </button>
            </div>
            {threads.size > 0 && (
                <div className="flex items-center gap-2 px-1 pt-2 text-xs">
                    <span className="shrink-0 text-muted-foreground">第{episode.number}集</span>
                    <select aria-label="切换创作对话" className="min-w-0 flex-1 truncate bg-background px-1 py-1" disabled={busy} value={threadId} onChange={(e) => resetComposer(e.target.value)}>
                        {!threads.has(threadId) && <option value={threadId}>新对话</option>}
                        {Array.from(threads, ([id, title]) => (
                            <option key={id} value={id}>
                                {title}
                            </option>
                        ))}
                    </select>
                    <button className={tool} disabled={busy} onClick={() => resetComposer(nanoid())}>
                        <MessageSquarePlus size={14} />
                        新对话
                    </button>
                </div>
            )}
            <div ref={timeline} className="studio-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 py-4" aria-label="创作记录">
                {!turns.length && !busy && (
                    <div className="my-auto space-y-2">
                        <h2 className="mb-4 text-center text-lg font-semibold">{mode === "一键创作" ? "从灵感到本集分镜" : "从哪里开始创作？"}</h2>
                        {mode === "一键创作" ? (
                            <p className="mx-auto max-w-64 text-center text-sm leading-7 text-muted-foreground">输入故事想法，自动编写本集剧本、提取资产并拆分镜头。确认后写入本剧，打开专属画布。</p>
                        ) : (
                            actions.map(({ id, icon: Icon, title, note }) => (
                                <button
                                    key={id}
                                    onClick={() => {
                                        setMode("写作");
                                        onStart(id);
                                        if (id === "idea") composer.current?.focus();
                                    }}
                                    className="group flex w-full items-center gap-3 rounded-xl bg-muted/70 px-4 py-3 text-left hover:bg-accent"
                                >
                                    <Icon className="size-4 shrink-0 text-primary" />
                                    <span className="min-w-0 flex-1">
                                        <span className="text-sm font-medium">{title}</span>
                                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">{note}</span>
                                    </span>
                                    <ChevronRight size={15} />
                                </button>
                            ))
                        )}
                    </div>
                )}
                {turns.map((item) =>
                    item.role === "user" ? (
                        <div key={item.itemId} className="max-w-[90%] self-end whitespace-pre-wrap break-words rounded-xl rounded-tr-sm bg-accent px-3 py-2 text-sm leading-6">
                            {item.text}
                            {item.files?.map((name, i) => (
                                <div key={i} className="text-xs text-muted-foreground">
                                    {name}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div key={item.itemId} className="break-words px-1 text-sm leading-6">
                            <p className="whitespace-pre-wrap">{item.text}</p>
                            <button disabled={busy} onClick={() => onPreview(item.target || target, item.text, "创作对话")} className={cn(tool, "mt-1 text-primary")}>
                                <FileText size={13} />
                                预览为{labels[item.target || target]}
                            </button>
                        </div>
                    ),
                )}
                {busy && (
                    <div className="space-y-2 break-words text-sm leading-6">
                        <p className="flex items-center gap-2 text-xs text-primary" role="status">
                            <LoaderCircle size={14} className="animate-spin" />
                            {stage}
                        </p>
                        <p className="whitespace-pre-wrap">{stream}</p>
                    </div>
                )}
            </div>
            <div
                className="relative rounded-2xl bg-background p-2 ring-1 ring-border/80 focus-within:ring-primary/60"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                    e.preventDefault();
                    if (!busy) addFiles(Array.from(e.dataTransfer.files));
                }}
            >
                {(files.length > 0 || references.length > 0 || withProject) && (
                    <div className="flex max-h-24 flex-wrap gap-1 overflow-auto p-1 text-xs">
                        {files.map((file, i) => (
                            <button key={i} disabled={busy} className={cn(tool, "max-w-full bg-muted p-1")} aria-label={`移除 ${file.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                                <span className="truncate">{file.name}</span>
                                <X size={12} />
                            </button>
                        ))}
                        {references.map((asset) => (
                            <span key={asset.id} className="rounded-md bg-accent px-1.5 py-1 text-primary">
                                {asset.name} · {asset.storageKey || asset.imageUrl ? "含图" : "文字"}
                            </span>
                        ))}
                        {withProject && (
                            <button className={cn(tool, "bg-accent p-1")} disabled={busy} onClick={() => setWithProject(false)}>
                                本剧资料 · MCP
                                <X size={12} />
                            </button>
                        )}
                    </div>
                )}
                <div className="flex h-24 flex-col">
                    <MentionTextarea
                        ref={composer}
                        popupAbove
                        disabled={busy}
                        ariaLabel="创作要求"
                        value={input}
                        onChange={setInput}
                        assets={project.assets}
                        boundAssetIds={references.map((a) => a.id)}
                        onMentionAsset={(id) => {
                            const name = project.assets.find((item) => item.id === id)?.name;
                            setPicked((ids) => [...ids.filter((other) => project.assets.find((item) => item.id === other)?.name !== name), id]);
                        }}
                        onPasteFiles={addFiles}
                        onSubmitShortcut={() => void send()}
                        className="px-2 text-sm leading-6"
                        placeholder={mode === "对话" ? "聊聊你的故事，输入 @ 引用本剧资产…" : mode === "一键创作" ? "一句话描述本集故事、节奏与反转…" : `输入${labels[target]}的创作要求…`}
                    />
                </div>
                <div className="flex items-center gap-0.5">
                    <input
                        type="file"
                        multiple
                        hidden
                        ref={picker}
                        accept="image/*,video/*,.txt,.md"
                        aria-label="添加创作附件"
                        onChange={(e) => {
                            addFiles(Array.from(e.target.files || []));
                            e.target.value = "";
                        }}
                    />
                    <button className={tool} title="图片、视频、TXT 或 Markdown" disabled={busy} onClick={() => picker.current?.click()}>
                        <Paperclip size={15} />
                        附件
                    </button>
                    <button className={tool} disabled={busy} aria-label="引用本剧资产" onClick={() => composer.current?.triggerMention()}>
                        <AtSign size={16} />
                    </button>
                    <button className={cn(tool, withProject && "text-primary")} disabled={busy} aria-pressed={withProject} title="发送时调用 drama_get_project，附带本剧资产与本集镜头资料" onClick={() => setWithProject(!withProject)}>
                        本剧资料
                    </button>
                    <button className={cn(primary, "ml-auto shrink-0 rounded-full")} title="⌘ / Ctrl + Enter" onClick={() => (busy ? request.current?.abort() : void send())}>
                        {busy ? (
                            <>
                                <Square size={13} />
                                停止
                            </>
                        ) : (
                            <>
                                {button}
                                <ArrowUp size={14} />
                            </>
                        )}
                    </button>
                </div>
            </div>
            <p className="px-1 pt-2 text-center text-[11px] text-muted-foreground">{mode === "一键创作" ? "分步调用模型，确认后写入 · 不自动生图或生成视频" : "同一对话会携带历史素材 · ⌘ / Ctrl + Enter 发送"}</p>
        </>
    );
}
