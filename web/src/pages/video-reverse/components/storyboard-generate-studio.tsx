import { useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import {
    Check,
    Copy,
    LoaderCircle,
    Plus,
    RefreshCw,
    Sparkles,
    Trash2,
    Video,
} from "lucide-react";
import { App, Button, Checkbox, Empty, Modal, Popover, Segmented, Select, Tooltip } from "antd";

import { ModelPicker } from "@/components/model-picker";
import { useCopyText } from "@/hooks/use-copy-text";
import { StudioTimelineStrip } from "@/pages/comic-drama/components/studio-timeline-strip";
import { StudioVideoStage } from "@/pages/comic-drama/components/studio-video-stage";
import { isVideoTaskFailed } from "@/services/api/video";
import { formatTimestamp } from "@/services/api/video-reverse";
import { STORYBOARD_PRESET_OPTIONS, type ComicDramaShot, type ComicDramaVideoMedia, type StoryboardPreset } from "@/stores/use-comic-drama-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import {
    useVideoReverseStore,
    type VideoReverseAsset,
    type VideoReverseEpisode,
    type VideoReverseProject,
} from "@/stores/use-video-reverse-store";
import {
    composeStoryboardShotsUnderLimit,
    generateCommercialStoryboardFromScript,
    generateReverseStoryboardVideo,
    inferDramaAspectRatio,
    resumeReverseStoryboardVideo,
} from "../video-reverse-helpers";

const MAX_SECONDS_OPTIONS = [
    { value: 15, label: "≤ 15s 合镜" },
    { value: 12, label: "≤ 12s 合镜" },
    { value: 10, label: "≤ 10s 合镜" },
    { value: 6, label: "≤ 6s 合镜" },
    { value: 0, label: "1:1 原片逐镜" },
];

const DURATION_OPTIONS = Array.from({ length: 12 }, (_, idx) => String(idx + 4)).map((s) => ({
    value: s,
    label: `${s}s`,
}));

type StoryboardGenerateStudioProps = {
    project: VideoReverseProject;
    episode: VideoReverseEpisode | null;
    onGoToScript: () => void;
    onGoToShots: () => void;
};

export function StoryboardGenerateStudio({ project, episode, onGoToScript, onGoToShots }: StoryboardGenerateStudioProps) {
    const { message, modal } = App.useApp();
    const copyText = useCopyText();
    const config = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const updateProject = useVideoReverseStore((state) => state.updateProject);
    const mutateProject = useVideoReverseStore((state) => state.mutateProject);

    const [activeShotId, setActiveShotId] = useState<string>("");
    const [generatingCounts, setGeneratingCounts] = useState<Record<string, number>>({});
    const [generatingFromScript, setGeneratingFromScript] = useState(false);
    const [lightbox, setLightbox] = useState<{ kind: "image" | "video"; url: string; title: string } | null>(null);
    const promptRef = useRef<HTMLTextAreaElement | null>(null);

    const shots = episode?.storyboardShots || [];
    const maxSeconds = episode?.storyboardMaxSeconds ?? project.storyboardMaxSeconds ?? 15;
    const preset: StoryboardPreset = project.storyboardPreset ?? "commercial";
    const presetLabel = preset === "quiet" ? "安静指令" : "商业级";
    const videoModel = project.videoModel || config.videoModel || config.model || "";
    const videoResolution = project.videoResolution || config.vquality || "720";
    const videoMode = project.videoMode || "reference";
    const aspectRatio = inferDramaAspectRatio(episode?.video.width, episode?.video.height);

    // 首次进入第 4 步时，若本集已有逐镜拉片但尚未合成过 ≤15s 分镜描述词，自动一键合成
    useEffect(() => {
        if (!episode || !episode.shots.length || episode.storyboardShots?.length) return;
        const generated = composeStoryboardShotsUnderLimit(project, episode, maxSeconds);
        mutateProject(project.id, (prev) => ({
            ...prev,
            episodes: prev.episodes.map((ep) =>
                ep.id === episode.id
                    ? { ...ep, storyboardShots: generated, storyboardMaxSeconds: maxSeconds }
                    : ep,
            ),
        }));
    }, [episode?.id, episode?.shots.length, episode?.storyboardShots?.length, maxSeconds, mutateProject, project]);

    useEffect(() => {
        if (!shots.length) {
            setActiveShotId("");
            return;
        }
        if (!shots.some((s) => s.id === activeShotId)) {
            setActiveShotId(shots[0].id);
        }
    }, [activeShotId, shots]);

    const activeShotIndex = useMemo(() => shots.findIndex((s) => s.id === activeShotId), [activeShotId, shots]);
    const activeShot = activeShotIndex >= 0 ? shots[activeShotIndex] : shots[0] || null;

    const patchEpisodeShots = (updater: (list: ComicDramaShot[]) => ComicDramaShot[]) => {
        if (!episode) return;
        mutateProject(project.id, (prev) => ({
            ...prev,
            episodes: prev.episodes.map((ep) =>
                ep.id === episode.id
                    ? {
                          ...ep,
                          storyboardShots: updater(ep.storyboardShots || []).map((s, idx) => ({
                              ...s,
                              sequence: idx + 1,
                          })),
                      }
                    : ep,
            ),
        }));
    };

    const patchShot = (shotId: string, patch: Partial<ComicDramaShot> | ((prev: ComicDramaShot) => ComicDramaShot)) => {
        patchEpisodeShots((list) =>
            list.map((item) => {
                if (item.id !== shotId) return item;
                return typeof patch === "function" ? patch(item) : { ...item, ...patch };
            }),
        );
    };

    const rebuildStoryboard = (nextMaxSeconds: number, askConfirm = true) => {
        if (!episode || !episode.shots.length) return;
        const hasExistingWork = shots.some((s) => Boolean(s.video?.url));
        const run = () => {
            const nextShots = composeStoryboardShotsUnderLimit(project, episode, nextMaxSeconds);
            mutateProject(project.id, (prev) => ({
                ...prev,
                storyboardMaxSeconds: nextMaxSeconds,
                episodes: prev.episodes.map((ep) =>
                    ep.id === episode.id
                        ? { ...ep, storyboardShots: nextShots, storyboardMaxSeconds: nextMaxSeconds }
                        : ep,
                ),
            }));
            setActiveShotId(nextShots[0]?.id || "");
            message.success(
                `已按 ${nextMaxSeconds > 0 ? `≤ ${nextMaxSeconds}s` : "1:1 原片逐镜"} 合成 ${nextShots.length} 段分镜描述词（已应用角色/场景旧→新替换）`,
            );
        };

        if (askConfirm && hasExistingWork) {
            modal.confirm({
                title: "重新合成分镜描述词",
                content: "当前已有已生成的视频片段，重新合成会按最新角色替换与时长上限重置本集分镜列表。确认继续？",
                okText: "重新合成",
                okButtonProps: { danger: true },
                cancelText: "取消",
                onOk: run,
            });
        } else {
            run();
        }
    };

    const rebuildFromScript = (askConfirm = true) => {
        if (!episode?.script?.trim()) {
            message.warning("请先在「剧本」页反推或填写剧本");
            onGoToScript();
            return;
        }
        const hasExistingWork = shots.some((s) => Boolean(s.video?.url));
        const run = async () => {
            setGeneratingFromScript(true);
            try {
                const nextShots = await generateCommercialStoryboardFromScript(config, project, episode, {
                    script: episode.script,
                    maxSeconds: maxSeconds > 0 ? maxSeconds : 15,
                });
                mutateProject(project.id, (prev) => ({
                    ...prev,
                    episodes: prev.episodes.map((ep) =>
                        ep.id === episode.id
                            ? { ...ep, storyboardShots: nextShots, storyboardMaxSeconds: maxSeconds }
                            : ep,
                    ),
                }));
                setActiveShotId(nextShots[0]?.id || "");
                message.success(`已按剧本用「${presetLabel}」生成 ${nextShots.length} 段 ≤${maxSeconds || 15}s 分镜提示词`);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "按剧本生成分镜失败");
            } finally {
                setGeneratingFromScript(false);
            }
        };
        if (askConfirm && hasExistingWork) {
            modal.confirm({
                title: "按剧本重新生成分镜提示词",
                content: "当前已有已生成的视频片段，重新生成会按当前剧本与角色设定重置本集分镜列表。确认继续？",
                okText: "重新生成",
                okButtonProps: { danger: true },
                cancelText: "取消",
                onOk: () => void run(),
            });
        } else {
            void run();
        }
    };

    const addEmptyShot = (afterIndex?: number) => {
        if (!episode) return;
        const created: ComicDramaShot = {
            id: nanoid(),
            sequence: shots.length + 1,
            title: `片段 ${shots.length + 1}`,
            shotSize: "中景",
            cameraMove: "固定",
            durationSeconds: "10",
            dialogue: "",
            visualDescription: "",
            imagePrompt: "",
            videoPrompt: "",
            assetIds: [],
            includeAssetRefs: true,
            imageStatus: "idle",
            videoStatus: "idle",
            sourceVideo: episode.video.url
                ? { url: episode.video.url, storageKey: episode.video.storageKey }
                : undefined,
        };
        patchEpisodeShots((list) => {
            if (afterIndex === undefined || afterIndex < 0 || afterIndex >= list.length) return [...list, created];
            const next = [...list];
            next.splice(afterIndex + 1, 0, created);
            return next;
        });
        setActiveShotId(created.id);
    };

    const deleteShot = (shot: ComicDramaShot) => {
        modal.confirm({
            title: `删除片段 ${shot.sequence}`,
            content: "删除后其余片段会自动重新编号。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => {
                patchEpisodeShots((list) => list.filter((item) => item.id !== shot.id));
            },
        });
    };

    const insertMention = (name: string) => {
        if (!activeShot) return;
        const token = `@${name} `;
        const el = promptRef.current;
        if (el) {
            const start = el.selectionStart ?? activeShot.videoPrompt.length;
            const end = el.selectionEnd ?? activeShot.videoPrompt.length;
            const next = activeShot.videoPrompt.slice(0, start) + token + activeShot.videoPrompt.slice(end);
            patchShot(activeShot.id, { videoPrompt: next });
        } else {
            patchShot(activeShot.id, { videoPrompt: `${activeShot.videoPrompt}${activeShot.videoPrompt ? " " : ""}${token}` });
        }
    };

    const toggleShotAsset = (assetId: string) => {
        if (!activeShot) return;
        const exists = activeShot.assetIds.includes(assetId);
        const nextIds = exists
            ? activeShot.assetIds.filter((id) => id !== assetId)
            : [...activeShot.assetIds, assetId];
        patchShot(activeShot.id, { assetIds: nextIds });
    };

    const runGenerateShotVideo = (targetShot: ComicDramaShot, count = 1) => {
        if (!episode) return;
        if (!videoModel) {
            message.warning("请先选择或配置视频生成模型");
            openConfigDialog(false, "channels");
            return;
        }
        if (!targetShot.videoPrompt.trim()) {
            message.warning("请先填写本段分镜描述词");
            return;
        }

        const runCount = Math.max(1, Math.min(4, count));
        setGeneratingCounts((prev) => ({ ...prev, [targetShot.id]: (prev[targetShot.id] || 0) + runCount }));
        patchShot(targetShot.id, { videoStatus: "loading", videoError: undefined });

        Array.from({ length: runCount }).forEach(() => {
            void generateReverseStoryboardVideo(config, project, episode, targetShot, {
                model: videoModel,
                resolution: videoResolution,
                videoMode,
                onTaskCreated: (task) => patchShot(targetShot.id, { videoTask: task }),
            })
                .then((media) => {
                    patchShot(targetShot.id, (prev) => {
                        const prevHistory = prev.videoHistory?.length
                            ? prev.videoHistory
                            : prev.video
                              ? [prev.video]
                              : [];
                        const nextHistory = [media, ...prevHistory];
                        return {
                            ...prev,
                            videoStatus: "success",
                            videoError: undefined,
                            videoTask: undefined,
                            video: prev.video || media,
                            videoHistory: nextHistory,
                        };
                    });
                    message.success(`片段 ${targetShot.sequence} 视频已生成`);
                })
                .catch((error) => {
                    const detail = error instanceof Error ? error.message : "视频生成失败";
                    patchShot(targetShot.id, (prev) => ({
                        ...prev,
                        videoStatus: prev.video ? "success" : "error",
                        videoError: detail,
                        ...(isVideoTaskFailed(error) ? { videoTask: undefined } : {}),
                    }));
                    message.error(`片段 ${targetShot.sequence} 生成失败：${detail}`);
                })
                .finally(() => {
                    setGeneratingCounts((prev) => {
                        const left = Math.max(0, (prev[targetShot.id] || 1) - 1);
                        if (!left) {
                            const { [targetShot.id]: _drop, ...rest } = prev;
                            return rest;
                        }
                        return { ...prev, [targetShot.id]: left };
                    });
                });
        });
    };

    const runResumeShotVideo = (targetShot: ComicDramaShot) => {
        if (!episode || !targetShot.videoTask) return;
        setGeneratingCounts((prev) => ({ ...prev, [targetShot.id]: (prev[targetShot.id] || 0) + 1 }));
        patchShot(targetShot.id, { videoStatus: "loading", videoError: undefined });

        void resumeReverseStoryboardVideo(config, project, episode, targetShot)
            .then((media) => {
                patchShot(targetShot.id, (prev) => {
                    const prevHistory = prev.videoHistory?.length ? prev.videoHistory : prev.video ? [prev.video] : [];
                    return {
                        ...prev,
                        videoStatus: "success",
                        videoError: undefined,
                        videoTask: undefined,
                        video: media,
                        videoHistory: [media, ...prevHistory],
                    };
                });
                message.success(`片段 ${targetShot.sequence} 已取回云端视频`);
            })
            .catch((error) => {
                const detail = error instanceof Error ? error.message : "查询任务失败";
                patchShot(targetShot.id, (prev) => ({
                    ...prev,
                    videoStatus: prev.video ? "success" : "error",
                    videoError: detail,
                    ...(isVideoTaskFailed(error) ? { videoTask: undefined } : {}),
                }));
                message.error(detail);
            })
            .finally(() => {
                setGeneratingCounts((prev) => {
                    const left = Math.max(0, (prev[targetShot.id] || 1) - 1);
                    if (!left) {
                        const { [targetShot.id]: _drop, ...rest } = prev;
                        return rest;
                    }
                    return { ...prev, [targetShot.id]: left };
                });
            });
    };

    const handleSelectVideoVersion = (media: ComicDramaVideoMedia) => {
        if (!activeShot) return;
        patchShot(activeShot.id, { video: media, videoStatus: "success" });
    };

    const handleDeleteVideoVersion = (media: ComicDramaVideoMedia) => {
        if (!activeShot) return;
        patchShot(activeShot.id, (prev) => {
            const list = (prev.videoHistory?.length ? prev.videoHistory : prev.video ? [prev.video] : []).filter(
                (item) => (media.id ? item.id !== media.id : item.url !== media.url),
            );
            const activeDeleted = media.id ? prev.video?.id === media.id : prev.video?.url === media.url;
            const nextVideo = activeDeleted ? list[0] : prev.video;
            return {
                ...prev,
                video: nextVideo,
                videoHistory: list,
                videoStatus: nextVideo ? "success" : "idle",
            };
        });
    };

    if (!episode) {
        return (
            <div className="flex h-full items-center justify-center p-8">
                <Empty description="当前短剧项目还没有分集视频" />
            </div>
        );
    }

    const presetSelector = (
        <Segmented<StoryboardPreset>
            aria-label="分镜指令"
            size="small"
            disabled={generatingFromScript}
            options={STORYBOARD_PRESET_OPTIONS}
            value={preset}
            onChange={(storyboardPreset) => updateProject(project.id, { storyboardPreset })}
        />
    );

    if (!episode.shots.length && !shots.length) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
                <Empty
                    description={
                        episode.script?.trim()
                            ? `${episode.title} 已有剧本，选择分镜指令后即可生成分镜提示词`
                            : `${episode.title} 尚未反推剧本或逐镜拉片，暂无法合成分镜描述词`
                    }
                />
                {episode.script?.trim() ? presetSelector : null}
                <div className="flex flex-wrap items-center justify-center gap-2">
                    {episode.script?.trim() ? (
                        <Button
                            type="primary"
                            loading={generatingFromScript}
                            icon={<Sparkles className="size-3.5" />}
                            onClick={() => rebuildFromScript(false)}
                        >
                            按剧本生成 ≤{maxSeconds || 15}s {presetLabel}分镜
                        </Button>
                    ) : (
                        <Button type="primary" onClick={onGoToScript}>
                            前往「剧本」反推剧本
                        </Button>
                    )}
                    <Button onClick={onGoToShots}>前往「逐镜拉片」拆解</Button>
                </div>
            </div>
        );
    }

    const readyVideoCount = shots.filter((s) => Boolean(s.video?.url)).length;
    const episodeCode = `EP${String(episode.number).padStart(2, "0")}`;
    const boundAssets = activeShot
        ? activeShot.assetIds.map((id) => project.assets.find((a) => a.id === id)).filter((a): a is VideoReverseAsset => Boolean(a))
        : [];

    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background px-4 py-3">
            {/* 顶部紧凑参数栏（合镜上限 ≤15s + 重新合成 + 视频生成模型参数） */}
            <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-card/85 px-3.5 py-2">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-foreground">{episode.title} · 分镜描述词</span>
                    <Select
                        size="small"
                        value={maxSeconds}
                        onChange={(val) => rebuildStoryboard(val, true)}
                        className="w-[116px]"
                        options={MAX_SECONDS_OPTIONS}
                    />
                    {episode.shots.length ? (
                        <Tooltip title="按最新角色/场景「旧 → 新」替换、音色与商业级 15s 模板重新从拉片合镜">
                            <button
                                type="button"
                                onClick={() => rebuildStoryboard(maxSeconds, true)}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                            >
                                <RefreshCw className="size-3.5" />
                                <span>同步替换重拼</span>
                            </button>
                        </Tooltip>
                    ) : null}
                    {episode.script?.trim() ? (
                        <>
                            {presetSelector}
                            <Tooltip title={`基于「剧本」页改写后的剧本与已定制角色/音色，按「${presetLabel}」AI 生成 ≤${maxSeconds || 15}s 分镜提示词`}>
                                <button
                                    type="button"
                                    disabled={generatingFromScript}
                                    onClick={() => rebuildFromScript(true)}
                                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-primary transition hover:bg-black/5 disabled:opacity-50 dark:hover:bg-white/10"
                                >
                                    {generatingFromScript ? (
                                        <LoaderCircle className="size-3.5 animate-spin" />
                                    ) : (
                                        <Sparkles className="size-3.5" />
                                    )}
                                    <span>按剧本生成</span>
                                </button>
                            </Tooltip>
                        </>
                    ) : null}
                    <span className="font-mono text-[11px] text-muted-foreground">
                        共 {shots.length} 段 · 已出片 {readyVideoCount}/{shots.length}
                    </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="w-44">
                        <ModelPicker
                            config={config}
                            value={videoModel}
                            onChange={(val) => updateProject(project.id, { videoModel: val })}
                            capability="video"
                            fullWidth
                            placeholder="选择视频模型"
                            onMissingConfig={() => openConfigDialog(false, "channels")}
                        />
                    </div>
                    <Select
                        size="small"
                        value={videoResolution}
                        onChange={(val) => updateProject(project.id, { videoResolution: val })}
                        className="w-[78px]"
                        options={[
                            { value: "480", label: "480p" },
                            { value: "720", label: "720p" },
                            { value: "1080", label: "1080p" },
                        ]}
                    />
                    <Select
                        size="small"
                        value={videoMode}
                        onChange={(val) => updateProject(project.id, { videoMode: val })}
                        className="w-[92px]"
                        options={[
                            { value: "reference", label: "通用参考" },
                            { value: "frames", label: "首尾帧" },
                        ]}
                    />
                </div>
            </div>

            {/* 主工作台浮岛：左侧描述词编辑 + 右侧 StudioVideoStage（内置对比原片） + 底部片段轨 */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card/95">
                <div className="flex min-h-0 flex-1 overflow-hidden">
                    {/* 左侧：分镜描述词与单独生成工位 */}
                    <section className="flex min-w-0 flex-1 flex-col overflow-hidden p-5">
                        {activeShot ? (
                            <>
                                {/* 片段标题与原片区间元信息 */}
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                                    <div className="flex min-w-0 items-center gap-2">
                                        <span className="rounded-md bg-accent px-2 py-0.5 font-mono text-xs font-semibold text-primary">
                                            片段 {String(activeShot.sequence).padStart(2, "0")}
                                        </span>
                                        <input
                                            value={activeShot.title}
                                            onChange={(e) => patchShot(activeShot.id, { title: e.target.value })}
                                            className="min-w-0 flex-1 truncate bg-transparent text-sm font-semibold text-foreground outline-none focus:underline"
                                        />
                                        {activeShot.sourceVideo?.endSeconds !== undefined ? (
                                            <span className="hidden shrink-0 rounded bg-muted px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground sm:inline">
                                                原片{activeShot.sourceVideo.estimated ? "（估算）" : ""} {formatTimestamp(activeShot.sourceVideo.startSeconds || 0)}–
                                                {formatTimestamp(activeShot.sourceVideo.endSeconds)}
                                            </span>
                                        ) : null}
                                    </div>

                                    <div className="flex shrink-0 items-center gap-1.5">
                                        <Select
                                            size="small"
                                            value={activeShot.durationSeconds || "10"}
                                            onChange={(val) => patchShot(activeShot.id, { durationSeconds: val })}
                                            className="w-[68px]"
                                            options={DURATION_OPTIONS}
                                        />
                                        <Tooltip title="复制本段分镜描述词">
                                            <button
                                                type="button"
                                                onClick={() => copyText(activeShot.videoPrompt, "已复制分镜描述词")}
                                                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                            >
                                                <Copy className="size-3.5" />
                                            </button>
                                        </Tooltip>
                                        <Tooltip title="删除本片段">
                                            <button
                                                type="button"
                                                onClick={() => deleteShot(activeShot)}
                                                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-500"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </Tooltip>
                                    </div>
                                </div>

                                {/* 已绑定的旧→新参考资产条 */}
                                <div className="mb-3 flex flex-wrap items-center gap-1.5">
                                    <Checkbox
                                        checked={activeShot.includeAssetRefs !== false}
                                        onChange={(e) => patchShot(activeShot.id, { includeAssetRefs: e.target.checked })}
                                    >
                                        <span className="text-[11px] text-muted-foreground">参考资产图</span>
                                    </Checkbox>

                                    {boundAssets.map((asset) => {
                                        const displayName = asset.targetName?.trim() || asset.name;
                                        const thumb = asset.targetImage?.url || asset.sourceImage?.url;
                                        const isReplaced = Boolean(asset.targetImage?.url || asset.targetName?.trim());
                                        return (
                                            <Tooltip
                                                key={asset.id}
                                                title={`点击插入 @${displayName}${asset.targetImage?.url ? "（使用定制新图）" : asset.sourceImage?.url ? "（使用原片参考图）" : "（暂无参考图）"}`}
                                            >
                                                <button
                                                    type="button"
                                                    onClick={() => insertMention(displayName)}
                                                    className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-muted/45 pr-2 pl-1 text-[11px] text-foreground transition hover:border-primary/50 hover:text-primary"
                                                >
                                                    {thumb ? (
                                                        <img src={thumb} alt={displayName} className="size-4 rounded-full object-cover" />
                                                    ) : (
                                                        <span className="inline-flex size-4 items-center justify-center rounded-full bg-accent text-[9px] text-primary">
                                                            @
                                                        </span>
                                                    )}
                                                    <span className="max-w-[96px] truncate">{displayName}</span>
                                                    {isReplaced ? (
                                                        <span className="rounded bg-primary/15 px-1 text-[9px] font-medium text-primary">
                                                            新
                                                        </span>
                                                    ) : null}
                                                </button>
                                            </Tooltip>
                                        );
                                    })}

                                    <Popover
                                        trigger="click"
                                        placement="bottomLeft"
                                        title="勾选关联到本片段的角色 / 场景 / 道具"
                                        content={
                                            <div className="max-h-60 w-64 space-y-1 overflow-y-auto">
                                                {project.assets.length ? (
                                                    project.assets.map((asset) => {
                                                        const checked = activeShot.assetIds.includes(asset.id);
                                                        const displayName = asset.targetName?.trim() || asset.name;
                                                        return (
                                                            <button
                                                                key={asset.id}
                                                                type="button"
                                                                onClick={() => toggleShotAsset(asset.id)}
                                                                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-muted"
                                                            >
                                                                <span className="truncate">
                                                                    {displayName}
                                                                    {asset.targetName?.trim() && asset.targetName !== asset.name ? (
                                                                        <span className="ml-1 text-[10px] text-muted-foreground">
                                                                            (原:{asset.name})
                                                                        </span>
                                                                    ) : null}
                                                                </span>
                                                                {checked ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                                                            </button>
                                                        );
                                                    })
                                                ) : (
                                                    <div className="py-4 text-center text-xs text-muted-foreground">暂无资产</div>
                                                )}
                                            </div>
                                        }
                                    >
                                        <button
                                            type="button"
                                            className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-full border border-dashed border-border px-2 text-[11px] text-muted-foreground transition hover:border-primary/50 hover:text-primary"
                                        >
                                            <Plus className="size-3" />
                                            <span>关联资产</span>
                                        </button>
                                    </Popover>
                                </div>

                                {/* 剧本式分镜描述词编辑区 */}
                                <div className="flex min-h-0 flex-1 flex-col">
                                    <textarea
                                        ref={promptRef}
                                        value={activeShot.videoPrompt}
                                        onChange={(e) => patchShot(activeShot.id, { videoPrompt: e.target.value })}
                                        placeholder="在此编辑本段分镜描述词（支持 @角色名 @场景名 与时间轴分段描述）..."
                                        className="studio-scrollbar min-h-0 flex-1 rounded-xl border border-border/80 bg-muted/25 p-3.5 text-xs leading-6 text-foreground outline-none transition focus:border-primary/60"
                                    />
                                </div>

                                {activeShot.videoError ? (
                                    <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-600 dark:text-rose-300">
                                        最近一次生成失败：{activeShot.videoError}
                                    </div>
                                ) : null}

                                {/* 底部单独生成操作栏 */}
                                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                                    <span className="text-[11px] text-muted-foreground">
                                        单独生成不阻塞其它片段；右侧可随时点击「对比原片」同步核对原视频片段。
                                    </span>
                                    <div className="flex items-center gap-2">
                                        {activeShot.videoTask && !(generatingCounts[activeShot.id] > 0) ? (
                                            <Button
                                                size="small"
                                                className="!h-9 !rounded-lg"
                                                onClick={() => runResumeShotVideo(activeShot)}
                                            >
                                                继续查询任务
                                            </Button>
                                        ) : null}
                                        <Button
                                            type="primary"
                                            className="!h-9 !rounded-lg !px-4"
                                            icon={
                                                generatingCounts[activeShot.id] > 0 ? (
                                                    <LoaderCircle className="size-4 animate-spin" />
                                                ) : (
                                                    <Video className="size-4" />
                                                )
                                            }
                                            onClick={() => runGenerateShotVideo(activeShot, 1)}
                                        >
                                            {generatingCounts[activeShot.id] > 0
                                                ? `生成中 (${generatingCounts[activeShot.id]}) · 再抽一条`
                                                : activeShot.video?.url
                                                  ? "再生成一条"
                                                  : "单独生成本段视频"}
                                        </Button>
                                    </div>
                                </div>
                            </>
                        ) : (
                            <div className="flex h-full items-center justify-center">
                                <Empty description="请选择一个分镜片段" />
                            </div>
                        )}
                    </section>

                    {/* 右侧：复用 StudioVideoStage，直接自带「对比原片」按钮、多版本与拖到剪映 */}
                    <StudioVideoStage
                        episodeCode={episodeCode}
                        projectTitle={project.title}
                        aspectRatioHint={aspectRatio}
                        episodeSourceVideo={
                            episode.video.url
                                ? { url: episode.video.url, storageKey: episode.video.storageKey, label: episode.title }
                                : undefined
                        }
                        shots={shots}
                        shot={activeShot}
                        shotIndex={activeShotIndex}
                        generatingCount={activeShot ? generatingCounts[activeShot.id] || 0 : 0}
                        onSelectShot={setActiveShotId}
                        onSelectVideoVersion={handleSelectVideoVersion}
                        onDeleteVideoVersion={handleDeleteVideoVersion}
                        onGenerateVideo={(count = 1) => {
                            if (activeShot) runGenerateShotVideo(activeShot, count);
                        }}
                        onResumeVideo={() => {
                            if (activeShot) runResumeShotVideo(activeShot);
                        }}
                        onOpenLightbox={(kind, url, title) => setLightbox({ kind, url, title })}
                    />
                </div>

                {/* 底部紧凑分镜片段轨 */}
                <StudioTimelineStrip
                    shots={shots}
                    activeShotId={activeShot?.id || ""}
                    shotGeneratingCounts={generatingCounts}
                    onSelectShot={setActiveShotId}
                    onInsertShotAfter={(idx) => addEmptyShot(idx)}
                    onAddShotEnd={() => addEmptyShot()}
                    toolbarLeft={
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Sparkles className="size-3.5 text-primary" />
                            <span>片段轨道 · 点击切换编辑或单独抽卡</span>
                        </span>
                    }
                />
            </div>

            {/* 单视频放大弹窗 */}
            <Modal
                title={lightbox?.title || "预览"}
                open={Boolean(lightbox)}
                onCancel={() => setLightbox(null)}
                footer={null}
                width={900}
                destroyOnHidden
            >
                {lightbox?.kind === "video" ? (
                    <video src={lightbox.url} controls autoPlay className="mt-2 max-h-[72vh] w-full rounded-xl bg-black object-contain" />
                ) : lightbox?.kind === "image" ? (
                    <img src={lightbox.url} alt={lightbox.title} className="mt-2 max-h-[72vh] w-full rounded-xl object-contain" />
                ) : null}
            </Modal>
        </div>
    );
}
