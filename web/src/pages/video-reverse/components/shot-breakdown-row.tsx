import { useEffect, useRef, useState } from "react";
import {
    AlignLeft,
    AudioLines,
    Camera,
    ChevronDown,
    ChevronUp,
    Clapperboard,
    Clock,
    Copy,
    Film,
    Focus,
    Frame,
    Landmark,
    LayoutGrid,
    MessageSquareQuote,
    Pause,
    Pencil,
    Play,
    RefreshCw,
    Scissors,
    Sparkles,
    Trash2,
    Users,
    Video,
} from "lucide-react";
import { Tooltip } from "antd";

import { useCopyText } from "@/hooks/use-copy-text";
import { fetchableMediaUrl } from "@/lib/media-url";
import { cn } from "@/lib/utils";
import { formatShotDuration, type VideoReverseShot } from "@/services/api/video-reverse";

type ShotBreakdownRowProps = {
    shot: VideoReverseShot;
    videoUrl: string;
    isPlaying: boolean;
    onTogglePlay: (shotId: string) => void;
    onStopPlay: (shotId: string) => void;
    onEdit: (shot: VideoReverseShot) => void;
    onDelete: (shot: VideoReverseShot) => void;
    onRecaptureThumbnail: (shot: VideoReverseShot) => void;
};

function FieldItem({
    icon: Icon,
    label,
    value,
}: {
    icon: typeof Landmark;
    label: string;
    value?: string;
}) {
    return (
        <div className="flex items-start gap-1.5 text-xs leading-5">
            <Icon className="mt-1 size-3.5 shrink-0 text-muted-foreground/80" />
            <div className="min-w-0 flex-1 break-words text-muted-foreground">
                <span className="font-medium text-foreground/85">{label}：</span>
                <span>{value?.trim() || "—"}</span>
            </div>
        </div>
    );
}

export function ShotBreakdownRow({
    shot,
    videoUrl,
    isPlaying,
    onTogglePlay,
    onStopPlay,
    onEdit,
    onDelete,
    onRecaptureThumbnail,
}: ShotBreakdownRowProps) {
    const copyText = useCopyText();
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [progress, setProgress] = useState(0);
    const [promptsOpen, setPromptsOpen] = useState(false);

    useEffect(() => {
        const video = videoRef.current;
        if (!isPlaying || !video || !videoUrl) {
            setProgress(0);
            return;
        }

        const start = Math.max(0, shot.startSeconds);
        const end = Math.max(start + 0.1, shot.endSeconds);
        let cancelled = false;

        const playSegment = async () => {
            try {
                if (video.readyState < 1) {
                    await new Promise<void>((resolve, reject) => {
                        const onLoaded = () => {
                            video.removeEventListener("loadedmetadata", onLoaded);
                            video.removeEventListener("error", onErr);
                            resolve();
                        };
                        const onErr = () => {
                            video.removeEventListener("loadedmetadata", onLoaded);
                            video.removeEventListener("error", onErr);
                            reject(new Error("视频加载失败"));
                        };
                        video.addEventListener("loadedmetadata", onLoaded, { once: true });
                        video.addEventListener("error", onErr, { once: true });
                    });
                }
                if (cancelled) return;
                video.currentTime = start;
                await video.play();
            } catch {
                if (!cancelled) onStopPlay(shot.id);
            }
        };

        const handleTimeUpdate = () => {
            const current = video.currentTime;
            const span = Math.max(0.1, end - start);
            setProgress(Math.min(100, Math.max(0, ((current - start) / span) * 100)));
            if (current >= end) {
                video.pause();
                setProgress(0);
                onStopPlay(shot.id);
            }
        };

        const handleEnded = () => {
            setProgress(0);
            onStopPlay(shot.id);
        };

        video.addEventListener("timeupdate", handleTimeUpdate);
        video.addEventListener("ended", handleEnded);
        void playSegment();

        return () => {
            cancelled = true;
            video.pause();
            video.removeEventListener("timeupdate", handleTimeUpdate);
            video.removeEventListener("ended", handleEnded);
        };
    }, [isPlaying, onStopPlay, shot.endSeconds, shot.id, shot.startSeconds, videoUrl]);

    const playableSrc = videoUrl ? fetchableMediaUrl(videoUrl) : "";
    const hasPrompts = Boolean(shot.imagePrompt || shot.videoPrompt);

    return (
        <article className="group border-b border-border/70 py-5 last:border-b-0">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-[232px_minmax(175px,1.15fr)_148px_minmax(215px,1.35fr)_minmax(215px,1.35fr)_minmax(195px,1.25fr)]">
                {/* 1. 左侧镜头缩略图卡片 + 区间播放 */}
                <div className="flex flex-col rounded-xl border border-border/70 bg-muted/45 p-2.5 transition group-hover:border-primary/35">
                    <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black/85">
                        {isPlaying && playableSrc ? (
                            <video
                                ref={videoRef}
                                src={playableSrc}
                                playsInline
                                preload="auto"
                                className="size-full object-contain"
                                onClick={() => onTogglePlay(shot.id)}
                            />
                        ) : shot.thumbnail?.url ? (
                            <img
                                src={shot.thumbnail.url}
                                alt={`镜头 ${shot.sequence}`}
                                className="size-full object-cover transition duration-300 group-hover:scale-[1.02]"
                            />
                        ) : (
                            <div className="flex size-full flex-col items-center justify-center gap-1 text-white/45">
                                <Film className="size-6" />
                                <span className="text-[11px]">镜头 {shot.sequence}</span>
                            </div>
                        )}

                        {playableSrc ? (
                            <button
                                type="button"
                                onClick={() => onTogglePlay(shot.id)}
                                title={isPlaying ? "暂停片段" : `播放镜头 ${shot.sequence}`}
                                className={cn(
                                    "absolute bottom-2 left-2 inline-flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/65 text-white backdrop-blur-sm transition hover:bg-primary hover:text-primary-foreground",
                                    isPlaying && "bg-primary text-primary-foreground",
                                )}
                            >
                                {isPlaying ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 translate-x-0.5 fill-current" />}
                            </button>
                        ) : null}

                        <span className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-white/90 backdrop-blur-sm">
                            {formatShotDuration(shot.durationSeconds)}
                        </span>

                        {isPlaying ? (
                            <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                                <div className="h-full bg-primary transition-[width] duration-75" style={{ width: `${progress}%` }} />
                            </div>
                        ) : null}
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold tracking-tight text-foreground">镜头 {shot.sequence}</span>
                        <div className="flex items-center gap-0.5 opacity-80 transition group-hover:opacity-100">
                            {playableSrc ? (
                                <Tooltip title="重新截取封面帧">
                                    <button
                                        type="button"
                                        onClick={() => onRecaptureThumbnail(shot)}
                                        className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                    >
                                        <RefreshCw className="size-3" />
                                    </button>
                                </Tooltip>
                            ) : null}
                            <Tooltip title="编辑该镜头">
                                <button
                                    type="button"
                                    onClick={() => onEdit(shot)}
                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                >
                                    <Pencil className="size-3" />
                                </button>
                            </Tooltip>
                            <Tooltip title="删除该镜头">
                                <button
                                    type="button"
                                    onClick={() => onDelete(shot)}
                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-500"
                                >
                                    <Trash2 className="size-3" />
                                </button>
                            </Tooltip>
                        </div>
                    </div>

                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                        {shot.visualSummary || "暂无画面描述"}
                    </p>
                </div>

                {/* 2. 叙事要素 */}
                <div className="flex flex-col gap-2.5">
                    <h4 className="text-sm font-semibold text-foreground">叙事要素</h4>
                    <FieldItem icon={Landmark} label="场景" value={shot.scene} />
                    <FieldItem icon={Users} label="角色" value={shot.characters.length ? shot.characters.join("、") : "无"} />
                    <FieldItem icon={MessageSquareQuote} label="台词对白" value={shot.dialogue || "无"} />
                </div>

                {/* 3. 时间 */}
                <div className="flex flex-col gap-2.5">
                    <h4 className="text-sm font-semibold text-foreground">时间</h4>
                    <div className="text-xs font-medium text-foreground/85">时长 {formatShotDuration(shot.durationSeconds)}</div>
                    <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted/70 px-2 py-0.5 text-[11px] font-medium text-foreground/85">
                                <Clock className="size-3 text-muted-foreground" />
                                开始
                            </span>
                            <span className="font-mono text-xs text-muted-foreground">{shot.startTime}</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted/70 px-2 py-0.5 text-[11px] font-medium text-foreground/85">
                                <Clock className="size-3 text-muted-foreground" />
                                结束
                            </span>
                            <span className="font-mono text-xs text-muted-foreground">{shot.endTime}</span>
                        </div>
                    </div>
                </div>

                {/* 4. 镜头语言 */}
                <div className="flex flex-col gap-2.5">
                    <h4 className="text-sm font-semibold text-foreground">镜头语言</h4>
                    <FieldItem icon={Frame} label="景别" value={shot.shotSize} />
                    <FieldItem icon={LayoutGrid} label="构图" value={shot.composition} />
                    <FieldItem icon={Video} label="镜头类型" value={shot.cameraAngle} />
                    <FieldItem icon={Camera} label="运镜方法" value={shot.cameraMovement} />
                    <FieldItem icon={Focus} label="焦距与景深" value={shot.focalAndDepth} />
                </div>

                {/* 5. 影像处理 */}
                <div className="flex flex-col gap-2.5">
                    <h4 className="text-sm font-semibold text-foreground">影像处理</h4>
                    <FieldItem icon={Sparkles} label="光影与色调" value={shot.lightingAndColor} />
                    <FieldItem icon={Scissors} label="剪辑" value={shot.editing} />
                </div>

                {/* 6. 声音与功能 */}
                <div className="flex flex-col gap-2.5">
                    <h4 className="text-sm font-semibold text-foreground">声音</h4>
                    <FieldItem icon={AudioLines} label="音乐与音效" value={shot.soundAndMusic} />
                    <FieldItem icon={Clapperboard} label="分镜功能" value={shot.storyboardFunction} />
                    <FieldItem icon={AlignLeft} label="镜头叙事功能" value={shot.narrativeFunction} />
                </div>
            </div>

            {/* 可折叠的反推生图/生视频提示词栏 */}
            {hasPrompts ? (
                <div className="mt-3 flex flex-col gap-2 xl:pl-[252px]">
                    <div className="flex flex-wrap items-center gap-3">
                        <button
                            type="button"
                            onClick={() => setPromptsOpen((prev) => !prev)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            {promptsOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                            <span>反推生图 / 生视频提示词</span>
                        </button>
                        {shot.videoPrompt ? (
                            <button
                                type="button"
                                onClick={() => copyText(shot.videoPrompt, "已复制生视频提示词")}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-primary transition hover:bg-black/5 dark:hover:bg-white/10"
                            >
                                <Copy className="size-3" />
                                <span>复制视频提示词</span>
                            </button>
                        ) : null}
                        {shot.imagePrompt ? (
                            <button
                                type="button"
                                onClick={() => copyText(shot.imagePrompt, "已复制生图提示词")}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                            >
                                <Copy className="size-3" />
                                <span>复制生图提示词</span>
                            </button>
                        ) : null}
                    </div>

                    {promptsOpen ? (
                        <div className="grid gap-3 rounded-xl border border-border/70 bg-muted/35 p-3 md:grid-cols-2">
                            <div className="space-y-1">
                                <div className="flex items-center justify-between text-[11px] font-medium text-foreground/80">
                                    <span>生图反推提示词</span>
                                    {shot.imagePrompt ? (
                                        <button
                                            type="button"
                                            onClick={() => copyText(shot.imagePrompt, "已复制生图提示词")}
                                            className="cursor-pointer text-primary hover:underline"
                                        >
                                            复制
                                        </button>
                                    ) : null}
                                </div>
                                <p className="text-xs leading-relaxed text-muted-foreground">{shot.imagePrompt || "—"}</p>
                            </div>
                            <div className="space-y-1">
                                <div className="flex items-center justify-between text-[11px] font-medium text-foreground/80">
                                    <span>生视频反推提示词</span>
                                    {shot.videoPrompt ? (
                                        <button
                                            type="button"
                                            onClick={() => copyText(shot.videoPrompt, "已复制生视频提示词")}
                                            className="cursor-pointer text-primary hover:underline"
                                        >
                                            复制
                                        </button>
                                    ) : null}
                                </div>
                                <p className="text-xs leading-relaxed text-muted-foreground">{shot.videoPrompt || "—"}</p>
                            </div>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </article>
    );
}
