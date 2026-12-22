import { useRef, useState } from "react";
import {
    Bot,
    Clapperboard,
    Copy,
    FileText,
    Film,
    LoaderCircle,
    Sparkles,
    Square,
    Users,
    Video,
} from "lucide-react";
import { App, Button, Input, Segmented, Tooltip } from "antd";

import { useCopyText } from "@/hooks/use-copy-text";
import { analyzeVideoToScript, type VideoReverseTransport } from "@/services/api/video-reverse";
import { getMediaBlob } from "@/services/file-storage";
import { STORYBOARD_PRESET_OPTIONS, type StoryboardPreset } from "@/stores/use-comic-drama-store";
import { useEffectiveConfig } from "@/stores/use-config-store";
import {
    mergeReverseAssets,
    useVideoReverseStore,
    type VideoReverseEpisode,
    type VideoReverseProject,
} from "@/stores/use-video-reverse-store";
import {
    buildDramaScriptFromEpisode,
    extractReverseAssetsFromScript,
    generateCommercialStoryboardFromScript,
} from "../video-reverse-helpers";

type ScriptReverseStudioProps = {
    project: VideoReverseProject;
    episode: VideoReverseEpisode | null;
    selectedModel: string;
    selectedTransport: VideoReverseTransport;
    onOpenAntigravity: () => void;
    onGoToAssets: () => void;
    onGoToStoryboard: () => void;
    onImportToDrama: () => void;
};

export function ScriptReverseStudio({
    project,
    episode,
    selectedModel,
    selectedTransport,
    onOpenAntigravity,
    onGoToAssets,
    onGoToStoryboard,
    onImportToDrama,
}: ScriptReverseStudioProps) {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const config = useEffectiveConfig();
    const updateProject = useVideoReverseStore((state) => state.updateProject);
    const mutateProject = useVideoReverseStore((state) => state.mutateProject);

    const abortRef = useRef<AbortController | null>(null);
    const [busyStage, setBusyStage] = useState<string>("");
    const [hintText, setHintText] = useState("");

    if (!episode) {
        return (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                请先在「分集」页添加视频后再反推剧本
            </div>
        );
    }

    const scriptValue = episode.script ?? "";
    const hasScript = Boolean(scriptValue.trim());
    const hasShots = episode.shots.length > 0;
    const maxSeconds = episode.storyboardMaxSeconds ?? project.storyboardMaxSeconds ?? 15;
    const preset: StoryboardPreset = project.storyboardPreset ?? "commercial";
    const presetLabel = preset === "quiet" ? "安静指令" : "商业级";

    const updateScript = (nextScript: string) => {
        mutateProject(project.id, (prev) => ({
            ...prev,
            episodes: prev.episodes.map((ep) =>
                ep.id === episode.id ? { ...ep, script: nextScript, updatedAt: new Date().toISOString() } : ep,
            ),
        }));
    };

    const handleReverseScriptFromVideo = async () => {
        if (!episode.video.url && !episode.video.storageKey) {
            message.warning("当前分集尚未绑定视频文件");
            return;
        }
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setBusyStage("正在读取视频并反推剧本...");
        try {
            const blob = episode.video.storageKey ? await getMediaBlob(episode.video.storageKey) : null;
            const result = await analyzeVideoToScript(
                config,
                {
                    blob: blob || undefined,
                    videoUrl: episode.video.publicUrl || episode.video.url,
                    storageKey: episode.video.storageKey,
                    fileName: episode.video.fileName,
                    mimeType: episode.video.mimeType,
                    durationMs: episode.video.durationMs,
                    width: episode.video.width,
                    height: episode.video.height,
                    model: selectedModel,
                    transport: selectedTransport,
                    customPrompt: hintText.trim() || episode.customPrompt,
                },
                {
                    signal: controller.signal,
                    onStage: (text) => setBusyStage(text),
                },
            );
            mutateProject(project.id, (prev) => ({
                ...prev,
                title: prev.title === "未命名短剧反推" && result.title ? result.title : prev.title,
                genre: prev.genre && prev.genre !== "短剧" ? prev.genre : result.genre || prev.genre,
                visualStyle: prev.visualStyle || result.visualStyle,
                synopsis: prev.synopsis || result.synopsis,
                episodes: prev.episodes.map((ep) =>
                    ep.id === episode.id
                        ? {
                              ...ep,
                              synopsis: result.synopsis || ep.synopsis,
                              script: result.script,
                              updatedAt: new Date().toISOString(),
                          }
                        : ep,
                ),
            }));
            message.success("已从完整视频反推出剧本，可直接编辑改写或提取角色场景");
        } catch (error) {
            if (!controller.signal.aborted) {
                message.error(error instanceof Error ? error.message : "反推剧本失败");
            }
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setBusyStage("");
        }
    };

    const handleSyncScriptFromShots = () => {
        if (!hasShots) return;
        const built = buildDramaScriptFromEpisode(episode, project.assets);
        updateScript(built);
        message.success("已从当前逐镜拉片汇总为可编辑剧本");
    };

    const handleExtractAssetsFromScript = async () => {
        const text = scriptValue.trim();
        if (!text) return message.warning("请先反推或填写剧本正文");
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setBusyStage("正在按剧本提取角色、场景与音色设定...");
        try {
            const drafts = await extractReverseAssetsFromScript(config, project, episode, text, controller.signal);
            mutateProject(project.id, (prev) => ({
                ...prev,
                assets: mergeReverseAssets(prev.assets, drafts, episode.id),
            }));
            message.success(`已从剧本提取并合并 ${drafts.length} 项角色/场景/道具，正在跳转定妆页`);
            onGoToAssets();
        } catch (error) {
            if (!controller.signal.aborted) {
                message.error(error instanceof Error ? error.message : "提取角色场景失败");
            }
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setBusyStage("");
        }
    };

    const handleGenerateStoryboardFromScript = async () => {
        const text = scriptValue.trim();
        if (!text) return message.warning("请先反推或填写剧本正文");
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setBusyStage(`正在按剧本用「${presetLabel}」生成 ≤${maxSeconds || 15}s 分镜提示词...`);
        try {
            const shots = await generateCommercialStoryboardFromScript(config, project, episode, {
                script: text,
                maxSeconds,
                hint: hintText.trim() || undefined,
                signal: controller.signal,
            });
            mutateProject(project.id, (prev) => ({
                ...prev,
                episodes: prev.episodes.map((ep) =>
                    ep.id === episode.id
                        ? { ...ep, storyboardShots: shots, storyboardMaxSeconds: maxSeconds }
                        : ep,
                ),
            }));
            message.success(`已按剧本用「${presetLabel}」生成 ${shots.length} 条 ≤${maxSeconds || 15}s 分镜提示词`);
            onGoToStoryboard();
        } catch (error) {
            if (!controller.signal.aborted) {
                message.error(error instanceof Error ? error.message : "按剧本生成分镜失败");
            }
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setBusyStage("");
        }
    };

    return (
        <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-3 px-5 py-4">
            {/* 顶部流转操作栏：视频反推剧本 -> 改写 -> 提取角色场景 -> 生成 15s 商业级分镜 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    {busyStage ? (
                        <div className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-primary">
                            <LoaderCircle className="size-3.5 animate-spin" />
                            <span>{busyStage}</span>
                            <button
                                type="button"
                                onClick={() => abortRef.current?.abort()}
                                className="ml-1 inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-400"
                            >
                                <Square className="size-2.5 fill-current" />
                                <span>停止</span>
                            </button>
                        </div>
                    ) : (
                        <>
                            <Button
                                type="primary"
                                size="small"
                                className="!h-8 !rounded-lg !px-3"
                                icon={<Bot className="size-3.5" />}
                                onClick={onOpenAntigravity}
                            >
                                反重力免 Key 反推剧本
                            </Button>
                            <Button
                                size="small"
                                className="!h-8 !rounded-lg !px-3"
                                icon={<Sparkles className="size-3.5" />}
                                onClick={() => void handleReverseScriptFromVideo()}
                            >
                                API 直接反推剧本
                            </Button>
                            {hasShots ? (
                                <Tooltip title="把「逐镜拉片」里的台词与画面汇总成可自由改写的剧本">
                                    <Button
                                        size="small"
                                        className="!h-8 !rounded-lg !px-3"
                                        icon={<Film className="size-3.5" />}
                                        onClick={handleSyncScriptFromShots}
                                    >
                                        从拉片汇总剧本
                                    </Button>
                                </Tooltip>
                            ) : null}
                        </>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {hasScript ? (
                        <button
                            type="button"
                            onClick={() => void copyText(scriptValue, "已复制剧本正文")}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            <Copy className="size-3.5" />
                            <span>复制</span>
                        </button>
                    ) : null}
                    <Button
                        size="small"
                        disabled={!hasScript || Boolean(busyStage)}
                        className="!h-8 !rounded-lg !px-3"
                        icon={<Users className="size-3.5" />}
                        onClick={() => void handleExtractAssetsFromScript()}
                    >
                        从剧本提取角色·场景
                    </Button>
                    <Segmented<StoryboardPreset>
                        aria-label="分镜指令"
                        size="small"
                        disabled={Boolean(busyStage)}
                        options={STORYBOARD_PRESET_OPTIONS}
                        value={preset}
                        onChange={(storyboardPreset) => updateProject(project.id, { storyboardPreset })}
                    />
                    <Button
                        type="primary"
                        ghost
                        size="small"
                        disabled={!hasScript || Boolean(busyStage)}
                        className="!h-8 !rounded-lg !px-3"
                        icon={<Video className="size-3.5" />}
                        onClick={() => void handleGenerateStoryboardFromScript()}
                    >
                        生成 ≤{maxSeconds || 15}s {presetLabel}分镜
                    </Button>
                    <Tooltip title="带着当前改好的剧本与原视频对照，直接进入「喵呜漫剧」完整工作台">
                        <Button
                            size="small"
                            disabled={!hasScript || Boolean(busyStage)}
                            className="!h-8 !rounded-lg !px-3"
                            icon={<Clapperboard className="size-3.5" />}
                            onClick={onImportToDrama}
                        >
                            转入漫剧
                        </Button>
                    </Tooltip>
                </div>
            </div>

            {/* 可选改写/风格指示条 */}
            <div className="flex items-center gap-2">
                <Input
                    size="small"
                    value={hintText}
                    onChange={(e) => setHintText(e.target.value)}
                    placeholder="可选：补充反推或改写要求（例如：保留原片节奏，把主角设定为高贵冷蓝灰瓷肤外星女观察者，全片改为商业广告级高清实拍）"
                    className="!h-8 !rounded-lg"
                />
            </div>

            {/* 主剧本编辑卡片 */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card/95">
                <div className="flex items-center justify-between border-b border-border/70 px-4 py-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <FileText className="size-3.5 text-primary" />
                        <span>{episode.title} · 拍摄剧本</span>
                        <span className="font-normal text-muted-foreground">（可直接改台词、换题材或调整节奏）</span>
                    </span>
                    <span className="font-mono text-[11px]">{scriptValue.length} 字</span>
                </div>
                <textarea
                    value={scriptValue}
                    onChange={(e) => updateScript(e.target.value)}
                    placeholder={
                        hasShots
                            ? "点击上方「从拉片汇总剧本」一键生成，或直接输入/粘贴你的二创剧本；编辑完成后点「从剧本提取角色·场景」→「生成 ≤15s 商业级分镜」。"
                            : "点击上方「反重力免 Key 反推剧本」或「API 直接反推剧本」从原视频直接提取剧本；你也可以直接在这里撰写或改写剧本，再一键提取角色/场景并生成商业广告级 ≤15s 分镜提示词。"
                    }
                    className="min-h-0 flex-1 resize-none bg-transparent p-4 text-sm leading-7 text-foreground outline-none placeholder:text-muted-foreground/60"
                />
            </div>
        </div>
    );
}
