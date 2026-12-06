import { useEffect, useMemo, useRef, useState } from "react";
import dayjs from "dayjs";
import {
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Download,
    GripVertical,
    Layers,
    LoaderCircle,
    Maximize2,
    Pause,
    Play,
    Plus,
    Repeat,
    SkipBack,
    SkipForward,
    Trash2,
    Volume2,
    VolumeX,
} from "lucide-react";
import { Popover, Tooltip } from "antd";
import { saveAs } from "file-saver";

import { cn } from "@/lib/utils";
import { safeFileName } from "@/lib/canvas/canvas-export";
import { inferVideoRatio } from "@/lib/media-size";
import { canDragToDesktop, dragMediaOut, prepareDragOut } from "@/services/desktop-drag";
import type { ComicDramaShot, ComicDramaVideoMedia } from "@/stores/use-comic-drama-store";

type PlayMode = "single" | "sequence";

type StudioVideoStageProps = {
    episodeCode: string;
    projectTitle: string;
    aspectRatioHint?: string;
    shots: ComicDramaShot[];
    shot: ComicDramaShot | null;
    shotIndex: number;
    generatingCount?: number;
    onSelectShot: (shotId: string) => void;
    onSelectVideoVersion: (media: ComicDramaVideoMedia) => void;
    onDeleteVideoVersion: (media: ComicDramaVideoMedia) => void;
    onGenerateVideo: (count?: number) => void;
    onResumeVideo: () => void;
    onOpenLightbox: (kind: "image" | "video", url: string, title: string) => void;
};

const PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2] as const;

function formatTime(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
    const total = Math.floor(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function StudioVideoStage({
    episodeCode,
    projectTitle,
    aspectRatioHint,
    shots,
    shot,
    shotIndex,
    generatingCount = 0,
    onSelectShot,
    onSelectVideoVersion,
    onDeleteVideoVersion,
    onGenerateVideo,
    onResumeVideo,
    onOpenLightbox,
}: StudioVideoStageProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const autoPlayNextRef = useRef(false);
    const pendingSeekRef = useRef<number | null>(null);
    const togglePlayRef = useRef<() => void>(() => {});
    const [playMode, setPlayMode] = useState<PlayMode>("single");
    const [versionsOpen, setVersionsOpen] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [muted, setMuted] = useState(false);
    const [loop, setLoop] = useState(true);
    const [rateIndex, setRateIndex] = useState(1);
    const desktopDrag = canDragToDesktop();

    const inferredRatio = inferVideoRatio(aspectRatioHint || "16:9");
    const isPortrait = inferredRatio === "9:16" || inferredRatio === "3:4" || inferredRatio === "2:3" || inferredRatio === "9:21";

    const videoUrl = shot?.video?.url || "";
    const showVideo = Boolean(videoUrl);
    const isGeneratingVideo = shot?.videoStatus === "loading";

    const playableShots = useMemo(() => shots.filter((item) => Boolean(item.video?.url)), [shots]);
    const currentPlayableIndex = useMemo(
        () => (shot ? playableShots.findIndex((item) => item.id === shot.id) : -1),
        [playableShots, shot],
    );

    const sequenceSegments = useMemo(() => {
        let offset = 0;
        return playableShots.map((item) => {
            const segDuration =
                item.id === shot?.id && duration > 0
                    ? duration
                    : item.video?.durationMs && item.video.durationMs > 0
                      ? item.video.durationMs / 1000
                      : Number(item.durationSeconds || 6) || 6;
            const seg = { shot: item, start: offset, duration: segDuration, end: offset + segDuration };
            offset += segDuration;
            return seg;
        });
    }, [duration, playableShots, shot?.id]);

    const sequenceTotalDuration = sequenceSegments.length ? sequenceSegments[sequenceSegments.length - 1].end : 0;
    const currentSegment = currentPlayableIndex >= 0 ? sequenceSegments[currentPlayableIndex] : null;
    const isSequenceMode = playMode === "sequence";
    const canPlay = showVideo || (isSequenceMode && playableShots.length > 0);

    const prevTarget = useMemo(() => {
        if (!isSequenceMode) return shotIndex > 0 ? shots[shotIndex - 1] : null;
        if (currentPlayableIndex > 0) return playableShots[currentPlayableIndex - 1];
        if (currentPlayableIndex === -1 && shotIndex > 0) {
            return [...shots.slice(0, shotIndex)].reverse().find((item) => Boolean(item.video?.url)) || null;
        }
        return null;
    }, [currentPlayableIndex, isSequenceMode, playableShots, shotIndex, shots]);

    const nextTarget = useMemo(() => {
        if (!isSequenceMode) return shotIndex >= 0 && shotIndex < shots.length - 1 ? shots[shotIndex + 1] : null;
        if (currentPlayableIndex >= 0 && currentPlayableIndex < playableShots.length - 1) return playableShots[currentPlayableIndex + 1];
        if (currentPlayableIndex === -1) {
            return shots.slice(Math.max(0, shotIndex + 1)).find((item) => Boolean(item.video?.url)) || playableShots[0] || null;
        }
        return null;
    }, [currentPlayableIndex, isSequenceMode, playableShots, shotIndex, shots]);

    const videoVersions = shot?.videoHistory?.length ? shot.videoHistory : shot?.video ? [shot.video] : [];
    const activeVideoVersionIndex = shot?.video
        ? Math.max(
              0,
              videoVersions.findIndex((item) => (item.id && item.id === shot.video?.id) || item.url === shot.video?.url),
          )
        : 0;

    useEffect(() => {
        setCurrentTime(pendingSeekRef.current ?? 0);
        setDuration(0);
        if (!autoPlayNextRef.current) setPlaying(false);
    }, [shot?.id, videoUrl]);

    useEffect(() => {
        if (!desktopDrag || !showVideo || !videoUrl) return;
        prepareDragOut(videoUrl);
    }, [desktopDrag, showVideo, videoUrl]);

    const togglePlay = () => {
        if (!showVideo) {
            if (!isSequenceMode || !playableShots.length) return;
            const nextAfterCurrent = shots.slice(Math.max(0, shotIndex + 1)).find((item) => Boolean(item.video?.url));
            const target = nextAfterCurrent || playableShots[0];
            autoPlayNextRef.current = true;
            onSelectShot(target.id);
            return;
        }
        const el = videoRef.current;
        if (!el) return;
        if (el.paused) {
            if (
                isSequenceMode &&
                playableShots.length > 0 &&
                currentPlayableIndex === playableShots.length - 1 &&
                (el.ended || (el.duration > 0 && el.currentTime >= el.duration - 0.05))
            ) {
                const first = playableShots[0];
                if (first.id !== shot?.id) {
                    autoPlayNextRef.current = true;
                    onSelectShot(first.id);
                    return;
                }
                el.currentTime = 0;
            }
            void el.play().catch(() => setPlaying(false));
        } else {
            el.pause();
        }
    };
    togglePlayRef.current = togglePlay;

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.code !== "Space" || !canPlay) return;
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable || target.tagName === "BUTTON")) return;
            event.preventDefault();
            togglePlayRef.current();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [canPlay]);

    const handleVideoEnded = () => {
        if (!isSequenceMode || !playableShots.length) {
            setPlaying(false);
            return;
        }
        const nextIdx = currentPlayableIndex + 1;
        if (nextIdx < playableShots.length) {
            autoPlayNextRef.current = true;
            onSelectShot(playableShots[nextIdx].id);
            return;
        }
        if (loop) {
            const first = playableShots[0];
            if (first.id === shot?.id) {
                const el = videoRef.current;
                if (el) {
                    el.currentTime = 0;
                    void el.play().catch(() => setPlaying(false));
                }
            } else {
                autoPlayNextRef.current = true;
                onSelectShot(first.id);
            }
            return;
        }
        setPlaying(false);
    };

    const handleStepShot = (target: ComicDramaShot | null) => {
        if (!target) return;
        autoPlayNextRef.current = isSequenceMode && playing;
        onSelectShot(target.id);
    };

    const stepFrame = (deltaSeconds: number) => {
        const el = videoRef.current;
        if (!el) return;
        el.pause();
        const next = Math.max(0, Math.min(el.duration || 0, el.currentTime + deltaSeconds));
        el.currentTime = next;
        setCurrentTime(next);
    };

    const cyclePlaybackRate = () => {
        const nextIdx = (rateIndex + 1) % PLAYBACK_RATES.length;
        setRateIndex(nextIdx);
        if (videoRef.current) videoRef.current.playbackRate = PLAYBACK_RATES[nextIdx];
    };

    const toggleFullscreen = () => {
        const el = videoRef.current || stageRef.current;
        if (!el) return;
        if (document.fullscreenElement) void document.exitFullscreen();
        else void el.requestFullscreen?.();
    };

    const handleDownloadCurrent = () => {
        if (!shot || !videoUrl) return;
        const base = safeFileName(`${projectTitle}-${episodeCode}-视频${shot.sequence}`);
        saveAs(videoUrl, `${base}.mp4`);
    };

    const singleDuration = duration || Number(shot?.durationSeconds || 6) || 6;
    const displayTotalDuration = isSequenceMode ? sequenceTotalDuration : singleDuration;
    const displayCurrentTime = isSequenceMode ? (currentSegment ? currentSegment.start + Math.min(currentTime, currentSegment.duration) : 0) : currentTime;
    const progressPercent = displayTotalDuration > 0 ? Math.min(100, (displayCurrentTime / displayTotalDuration) * 100) : 0;

    const handleSeek = (nextValue: number) => {
        if (!isSequenceMode) {
            setCurrentTime(nextValue);
            if (videoRef.current) videoRef.current.currentTime = nextValue;
            return;
        }
        if (!sequenceSegments.length) return;
        const seg = sequenceSegments.find((item) => nextValue <= item.end) || sequenceSegments[sequenceSegments.length - 1];
        const localTime = Math.max(0, Math.min(seg.duration, nextValue - seg.start));
        if (seg.shot.id === shot?.id) {
            setCurrentTime(localTime);
            if (videoRef.current) videoRef.current.currentTime = localTime;
        } else {
            pendingSeekRef.current = localTime;
            autoPlayNextRef.current = playing;
            onSelectShot(seg.shot.id);
        }
    };

    return (
        <aside
            ref={stageRef}
            className={cn(
                "relative flex shrink-0 flex-col border-l border-border/60 px-5 pt-4 pb-3.5 select-none",
                isPortrait ? "w-[332px] xl:w-[376px] 2xl:w-[410px]" : "w-[400px] xl:w-[476px] 2xl:w-[540px]",
            )}
        >
            {/* 顶部轻信息栏：版本切换器 + 拖到剪映/下载/放大 */}
            <div className="flex h-7 shrink-0 items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-1.5">
                    {shot ? (
                        <Popover
                            open={versionsOpen}
                            onOpenChange={setVersionsOpen}
                            trigger="click"
                            placement="bottomLeft"
                            arrow={false}
                            styles={{ container: { padding: 8 } }}
                            content={
                                <div className="w-[264px] select-none">
                                    <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/70 pb-1.5">
                                        <span className="text-[11px] font-semibold text-foreground">
                                            片段 {String(shot.sequence).padStart(2, "0")} · 共 {videoVersions.length} 条
                                            {generatingCount > 0 ? `（+${generatingCount} 生成中）` : ""}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setVersionsOpen(false);
                                                onGenerateVideo(1);
                                            }}
                                            className="inline-flex h-5 cursor-pointer items-center gap-0.5 rounded bg-accent px-1.5 text-[10px] font-medium text-primary transition hover:bg-primary hover:text-primary-foreground"
                                        >
                                            <Plus className="size-2.5" />
                                            <span>再抽一条</span>
                                        </button>
                                    </div>

                                    {videoVersions.length === 0 && generatingCount === 0 ? (
                                        <div className="py-5 text-center text-[11px] text-muted-foreground">当前片段还没有生成的视频</div>
                                    ) : (
                                        <div className="studio-scrollbar max-h-[260px] space-y-1.5 overflow-y-auto pr-0.5">
                                            {videoVersions.map((media, idx) => {
                                                const isCurrent =
                                                    shot.video?.url === media.url && (!shot.video.id || !media.id || shot.video.id === media.id);
                                                const createdText = media.createdAt ? dayjs(media.createdAt).format("HH:mm:ss") : "";
                                                const secText = media.durationMs ? `${Math.round(media.durationMs / 1000)}s` : "";
                                                return (
                                                    <div
                                                        key={media.id || `${media.url}-${idx}`}
                                                        onClick={() => {
                                                            onSelectVideoVersion(media);
                                                            setVersionsOpen(false);
                                                        }}
                                                        className={cn(
                                                            "group flex cursor-pointer items-center gap-2 rounded-lg border p-1.5 transition",
                                                            isCurrent
                                                                ? "border-primary bg-accent/70 ring-1 ring-primary/25"
                                                                : "border-border bg-background/60 hover:border-primary/45 hover:bg-accent/35",
                                                        )}
                                                    >
                                                        <div className="relative h-10 w-16 shrink-0 overflow-hidden rounded bg-[#0b1211]">
                                                            <video
                                                                src={media.url}
                                                                muted
                                                                playsInline
                                                                preload="metadata"
                                                                className="h-full w-full object-cover"
                                                            />
                                                            <span className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 font-mono text-[9px] font-semibold text-white">
                                                                #{idx + 1}
                                                            </span>
                                                        </div>

                                                        <div className="min-w-0 flex-1">
                                                            <div className="flex items-center gap-1.5">
                                                                <span className="text-[11px] font-semibold text-foreground">第 {idx + 1} 条</span>
                                                                {isCurrent ? (
                                                                    <span className="inline-flex items-center gap-0.5 rounded bg-primary px-1 py-0.5 text-[9px] font-semibold leading-none text-primary-foreground">
                                                                        <Check className="size-2.5" />
                                                                        <span>采用中</span>
                                                                    </span>
                                                                ) : null}
                                                            </div>
                                                            <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                                                                {[createdText, secText].filter(Boolean).join(" · ") || "点击切换预览并采用"}
                                                            </div>
                                                        </div>

                                                        <button
                                                            type="button"
                                                            title={`删除第 ${idx + 1} 条`}
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                onDeleteVideoVersion(media);
                                                            }}
                                                            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-60 transition hover:bg-rose-500/10 hover:text-rose-500 hover:opacity-100"
                                                        >
                                                            <Trash2 className="size-3" />
                                                        </button>
                                                    </div>
                                                );
                                            })}

                                            {Array.from({ length: generatingCount }).map((_, idx) => (
                                                <div
                                                    key={`pending-take-${idx}`}
                                                    className="flex items-center gap-2 rounded-lg border border-dashed border-primary/40 bg-accent/40 p-1.5 text-[11px] text-primary"
                                                >
                                                    <div className="flex h-10 w-16 shrink-0 items-center justify-center rounded bg-muted/70">
                                                        <LoaderCircle className="size-4 animate-spin text-primary" />
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-semibold">第 {videoVersions.length + idx + 1} 条</div>
                                                        <div className="text-[10px] opacity-80">正在生成中，完成后自动加入...</div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            }
                        >
                            <button
                                type="button"
                                title="切换本片段的历史生成版本"
                                className={cn(
                                    "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition",
                                    versionsOpen || generatingCount > 0
                                        ? "bg-accent text-primary"
                                        : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                                )}
                            >
                                {generatingCount > 0 ? (
                                    <LoaderCircle className="size-3.5 animate-spin text-primary" />
                                ) : (
                                    <Layers className="size-3.5" />
                                )}
                                <span className="font-mono text-[11.5px]">
                                    {videoVersions.length > 0
                                        ? `第 ${activeVideoVersionIndex + 1}/${videoVersions.length} 条`
                                        : generatingCount > 0
                                          ? `生成中 ${generatingCount}`
                                          : "预览"}
                                </span>
                                {videoVersions.length > 0 && generatingCount > 0 ? (
                                    <span className="rounded bg-primary px-1 py-0.5 font-mono text-[9.5px] font-semibold leading-none text-primary-foreground">
                                        +{generatingCount}
                                    </span>
                                ) : null}
                                <ChevronDown className={cn("size-3 opacity-70 transition-transform", versionsOpen && "rotate-180")} />
                            </button>
                        </Popover>
                    ) : null}

                    {isSequenceMode ? (
                        <span className="rounded-md bg-accent px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary">
                            连播 {currentPlayableIndex >= 0 ? currentPlayableIndex + 1 : 0}/{playableShots.length}
                        </span>
                    ) : null}
                </div>

                <div className="flex items-center gap-0.5 text-muted-foreground">
                    {shot && showVideo ? (
                        <>
                            {desktopDrag ? (
                                <Tooltip title="按住拖到剪映 / Finder">
                                    <span
                                        draggable
                                        onDragStart={(event) => {
                                            event.preventDefault();
                                            const label = `${episodeCode}-视频${shot.sequence}`;
                                            void dragMediaOut(videoUrl, `${safeFileName(`${projectTitle}-${label}`)}.mp4`);
                                        }}
                                        className="inline-flex h-7 cursor-grab items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground active:cursor-grabbing dark:hover:bg-white/10"
                                    >
                                        <GripVertical className="size-3" />
                                        <span>拖到剪映</span>
                                    </span>
                                </Tooltip>
                            ) : null}
                            <Tooltip title="下载当前视频">
                                <button
                                    type="button"
                                    onClick={handleDownloadCurrent}
                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                >
                                    <Download className="size-3.5" />
                                </button>
                            </Tooltip>
                            <Tooltip title="放大预览">
                                <button
                                    type="button"
                                    onClick={() => onOpenLightbox("video", videoUrl, `${episodeCode}-视频${shot.sequence}`)}
                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                >
                                    <Maximize2 className="size-3.5" />
                                </button>
                            </Tooltip>
                        </>
                    ) : null}
                </div>
            </div>

            {/* 中央圆角预览画框 */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center py-3">
                {shot ? (
                    <div
                        className={cn(
                            "relative flex items-center justify-center overflow-hidden rounded-xl transition",
                            showVideo
                                ? "h-full max-h-full w-full bg-[#0b1211]"
                                : isPortrait
                                  ? "h-full max-h-full aspect-[9/16] max-w-full bg-muted/45"
                                  : "w-full max-h-full aspect-video bg-muted/45",
                        )}
                    >
                        {showVideo ? (
                            <video
                                key={`${shot.id}:${videoUrl}`}
                                ref={videoRef}
                                src={videoUrl}
                                loop={!isSequenceMode && loop}
                                muted={muted}
                                playsInline
                                onClick={togglePlay}
                                onPlay={() => setPlaying(true)}
                                onPause={() => setPlaying(false)}
                                onEnded={handleVideoEnded}
                                onError={() => {
                                    autoPlayNextRef.current = false;
                                    pendingSeekRef.current = null;
                                    setPlaying(false);
                                }}
                                onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                                onLoadedMetadata={(event) => {
                                    const el = event.currentTarget;
                                    setDuration(el.duration || 0);
                                    el.playbackRate = PLAYBACK_RATES[rateIndex];
                                    if (pendingSeekRef.current !== null) {
                                        const seek = Math.max(0, Math.min(el.duration || pendingSeekRef.current, pendingSeekRef.current));
                                        el.currentTime = seek;
                                        setCurrentTime(seek);
                                        pendingSeekRef.current = null;
                                    }
                                    if (autoPlayNextRef.current) {
                                        autoPlayNextRef.current = false;
                                        void el.play().catch(() => setPlaying(false));
                                    }
                                }}
                                className="max-h-full max-w-full cursor-pointer object-contain"
                            />
                        ) : (
                            <div className="flex flex-col items-center justify-center gap-2.5 px-5 text-center">
                                <div className="flex size-10 items-center justify-center rounded-xl bg-foreground/8 text-muted-foreground">
                                    <Play className="ml-0.5 size-4 fill-current opacity-65" />
                                </div>
                                <div className="text-xs font-medium text-muted-foreground">未生成内容</div>
                                <div className="flex items-center gap-2 pt-0.5 text-xs">
                                    <button
                                        type="button"
                                        onClick={() => onGenerateVideo(1)}
                                        className="cursor-pointer rounded-md px-2.5 py-1 font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                    >
                                        立即生成
                                    </button>
                                    {shot.videoTask && !isGeneratingVideo && generatingCount === 0 ? (
                                        <>
                                            <span className="h-3 w-px bg-border" />
                                            <button
                                                type="button"
                                                onClick={onResumeVideo}
                                                className="cursor-pointer rounded-md px-2.5 py-1 font-medium text-amber-600 transition hover:bg-amber-500/10 dark:text-amber-300"
                                            >
                                                查询任务
                                            </button>
                                        </>
                                    ) : null}
                                </div>
                            </div>
                        )}

                        {!showVideo && (isGeneratingVideo || generatingCount > 0) ? (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/85 backdrop-blur-xs">
                                <LoaderCircle className="size-7 animate-spin text-primary" />
                                <div className="text-xs font-medium text-foreground">
                                    {generatingCount > 1 ? `正在并发生成 ${generatingCount} 条视频...` : "正在生成本片段视频..."}
                                </div>
                            </div>
                        ) : null}
                    </div>
                ) : (
                    <div className="text-xs text-muted-foreground">未选择片段</div>
                )}
            </div>

            {/* 底部紧凑播控区（适配右侧栏宽度） */}
            <div className="shrink-0 space-y-1.5 rounded-xl bg-muted/40 px-3 py-2">
                {/* 第一行：主播放控制 + 进度条 + 时间码 */}
                <div className="flex items-center gap-2">
                    <div className="flex shrink-0 items-center gap-0.5">
                        <button
                            type="button"
                            disabled={!prevTarget}
                            onClick={() => handleStepShot(prevTarget)}
                            title={isSequenceMode ? "上一已生成片段" : "上一片段"}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            <SkipBack className="size-3" />
                        </button>
                        <button
                            type="button"
                            disabled={!canPlay}
                            onClick={togglePlay}
                            title={playing ? "暂停 (Space)" : isSequenceMode ? "整集连播 (Space)" : "播放 (Space)"}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg bg-primary text-primary-foreground transition hover:opacity-90 disabled:opacity-35"
                        >
                            {playing ? <Pause className="size-3.5 fill-current" /> : <Play className="ml-0.5 size-3.5 fill-current" />}
                        </button>
                        <button
                            type="button"
                            disabled={!nextTarget}
                            onClick={() => handleStepShot(nextTarget)}
                            title={isSequenceMode ? "下一已生成片段" : "下一片段"}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            <SkipForward className="size-3" />
                        </button>
                    </div>

                    <div className="relative flex min-w-0 flex-1 items-center">
                        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-border/80">
                            <div className="h-full rounded-full bg-primary transition-[width] duration-75" style={{ width: `${progressPercent}%` }} />
                            {isSequenceMode && sequenceSegments.length > 1 && displayTotalDuration > 0
                                ? sequenceSegments.slice(1).map((seg) => (
                                      <span
                                          key={seg.shot.id}
                                          className="pointer-events-none absolute top-0 bottom-0 w-px bg-card/80"
                                          style={{ left: `${(seg.start / displayTotalDuration) * 100}%` }}
                                      />
                                  ))
                                : null}
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={displayTotalDuration || 1}
                            step={0.05}
                            value={Math.min(displayCurrentTime, displayTotalDuration || 1)}
                            disabled={!canPlay || displayTotalDuration <= 0}
                            onChange={(event) => handleSeek(Number(event.target.value))}
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                            aria-label="播放进度"
                        />
                    </div>

                    <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                        {formatTime(displayCurrentTime)}/{formatTime(displayTotalDuration)}
                    </span>
                </div>

                {/* 第二行：单镜/连播 + 逐帧/音量/循环/倍速/全屏 */}
                <div className="flex items-center justify-between gap-2 text-muted-foreground">
                    <div className="inline-flex h-6 items-center rounded-md bg-background/70 p-0.5 text-[10.5px]">
                        <button
                            type="button"
                            onClick={() => setPlayMode("single")}
                            className={cn(
                                "h-full cursor-pointer rounded px-2 font-medium transition",
                                !isSequenceMode ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
                            )}
                        >
                            单镜
                        </button>
                        <button
                            type="button"
                            onClick={() => setPlayMode("sequence")}
                            title={`按顺序连播全部已生成片段 (${playableShots.length}/${shots.length})`}
                            className={cn(
                                "h-full cursor-pointer rounded px-2 font-medium transition",
                                isSequenceMode ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
                            )}
                        >
                            连播
                        </button>
                    </div>

                    <div className="flex items-center gap-0.5">
                        <button
                            type="button"
                            disabled={!showVideo}
                            onClick={() => stepFrame(-0.1)}
                            title="后退一帧"
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md hover:bg-black/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            <ChevronLeft className="size-3.5" />
                        </button>
                        <button
                            type="button"
                            disabled={!showVideo}
                            onClick={() => stepFrame(0.1)}
                            title="前进一帧"
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md hover:bg-black/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            <ChevronRight className="size-3.5" />
                        </button>
                        <button
                            type="button"
                            disabled={!canPlay}
                            onClick={() => setMuted((prev) => !prev)}
                            title={muted ? "取消静音" : "静音"}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md hover:bg-black/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            {muted ? <VolumeX className="size-3.5 text-rose-500" /> : <Volume2 className="size-3.5" />}
                        </button>
                        <button
                            type="button"
                            disabled={!canPlay}
                            onClick={() => setLoop((prev) => !prev)}
                            title={loop ? "循环已开启" : "开启循环"}
                            className={cn(
                                "inline-flex size-6 cursor-pointer items-center justify-center rounded-md hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10",
                                loop ? "text-primary" : "text-muted-foreground hover:text-foreground",
                            )}
                        >
                            <Repeat className="size-3.5" />
                        </button>
                        <button
                            type="button"
                            disabled={!canPlay}
                            onClick={cyclePlaybackRate}
                            title="切换倍速"
                            className="inline-flex h-6 min-w-[32px] cursor-pointer items-center justify-center rounded-md px-1 font-mono text-[10.5px] transition hover:bg-black/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            {PLAYBACK_RATES[rateIndex].toFixed(1)}x
                        </button>
                        <button
                            type="button"
                            disabled={!showVideo}
                            onClick={toggleFullscreen}
                            title="全屏"
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md hover:bg-black/5 hover:text-foreground disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            <Maximize2 className="size-3.5" />
                        </button>
                    </div>
                </div>
            </div>
        </aside>
    );
}
