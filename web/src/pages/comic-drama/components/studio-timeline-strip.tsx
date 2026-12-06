import { useEffect, useRef, type ReactNode, type WheelEvent } from "react";
import { AlertCircle, LoaderCircle, Play, Plus } from "lucide-react";
import { Tooltip } from "antd";

import { cn } from "@/lib/utils";
import type { ComicDramaShot } from "@/stores/use-comic-drama-store";

type StudioTimelineStripProps = {
    shots: ComicDramaShot[];
    activeShotId: string;
    shotGeneratingCounts?: Record<string, number>;
    toolbarLeft?: ReactNode;
    toolbarRight?: ReactNode;
    onSelectShot: (shotId: string) => void;
    onInsertShotAfter: (index: number) => void;
    onAddShotEnd: () => void;
};

export function StudioTimelineStrip({
    shots,
    activeShotId,
    shotGeneratingCounts,
    toolbarLeft,
    toolbarRight,
    onSelectShot,
    onInsertShotAfter,
    onAddShotEnd,
}: StudioTimelineStripProps) {
    const trackRef = useRef<HTMLDivElement>(null);
    const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

    useEffect(() => {
        if (!activeShotId) return;
        const card = cardRefs.current[activeShotId];
        card?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }, [activeShotId]);

    const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
        const el = trackRef.current;
        if (!el) return;
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
            el.scrollLeft += event.deltaY;
        }
    };

    return (
        <section className="flex h-[160px] shrink-0 flex-col border-t border-border/70 px-5 pt-2.5 pb-2 select-none">
            {/* 轨道顶部扁平无框工具条 */}
            <div className="flex h-7 shrink-0 items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-1">{toolbarLeft}</div>
                <div className="flex shrink-0 items-center gap-1">{toolbarRight}</div>
            </div>

            {/* 横向片段缩略图流 */}
            <div
                ref={trackRef}
                onWheel={handleWheel}
                className="studio-scrollbar mt-2 flex min-h-0 flex-1 items-start gap-1 overflow-x-auto overflow-y-hidden px-0.5 pt-1 pb-1"
            >
                {shots.map((shot, idx) => {
                    const active = shot.id === activeShotId;
                    const hasVideo = Boolean(shot.video?.url);
                    const versionCount = shot.videoHistory?.length ? shot.videoHistory.length : hasVideo ? 1 : 0;
                    const genCount = shotGeneratingCounts?.[shot.id] || 0;
                    const isLoading = genCount > 0 || shot.videoStatus === "loading";
                    const hasError = shot.videoStatus === "error";
                    const shotNo = String(shot.sequence).padStart(2, "0");
                    const tip = shot.title
                        ? `片段 ${shotNo} · ${shot.title}`
                        : shot.videoPrompt.trim()
                          ? `片段 ${shotNo} · ${shot.videoPrompt.trim().slice(0, 48)}`
                          : `片段 ${shotNo}`;

                    return (
                        <div key={shot.id} className="group/slot flex shrink-0 items-start gap-1">
                            <Tooltip title={tip} mouseEnterDelay={0.5}>
                                <button
                                    ref={(node) => {
                                        cardRefs.current[shot.id] = node;
                                    }}
                                    type="button"
                                    onClick={() => onSelectShot(shot.id)}
                                    className="group flex w-[124px] shrink-0 cursor-pointer flex-col text-left outline-none"
                                >
                                    {/* 上方圆角画面缩略框 */}
                                    <div
                                        className={cn(
                                            "relative h-[70px] w-full overflow-hidden rounded-lg bg-muted/55 transition",
                                            active
                                                ? "ring-2 ring-primary ring-offset-2 ring-offset-card"
                                                : "ring-1 ring-border/70 hover:ring-primary/50",
                                        )}
                                    >
                                        {hasVideo ? (
                                            <video
                                                src={shot.video?.url}
                                                muted
                                                playsInline
                                                preload="metadata"
                                                className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]"
                                            />
                                        ) : (
                                            <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                                                <Play className="ml-0.5 size-4 fill-current" />
                                            </div>
                                        )}

                                        {/* 右上角极简状态角标 */}
                                        {isLoading ? (
                                            <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-primary/90 px-1 py-0.5 font-mono text-[9.5px] font-medium text-primary-foreground backdrop-blur-xs">
                                                <LoaderCircle className="size-2.5 animate-spin" />
                                                {genCount > 1 ? <span>{genCount}</span> : null}
                                            </span>
                                        ) : hasError ? (
                                            <span className="absolute right-1.5 top-1.5 inline-flex size-4 items-center justify-center rounded-full bg-rose-500/90 text-white">
                                                <AlertCircle className="size-2.5" />
                                            </span>
                                        ) : versionCount > 1 ? (
                                            <span className="absolute right-1.5 top-1.5 rounded bg-black/60 px-1 py-0.5 font-mono text-[9.5px] font-medium text-white backdrop-blur-xs">
                                                ×{versionCount}
                                            </span>
                                        ) : null}
                                    </div>

                                    {/* 下方外置文字行：片段编号 + 时长 */}
                                    <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5 text-[11.5px] leading-tight">
                                        <span className={cn("truncate font-medium", active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground")}>
                                            片段 {shotNo}
                                        </span>
                                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                                            {shot.durationSeconds || "6"}s
                                        </span>
                                    </div>
                                </button>
                            </Tooltip>

                            {/* 片段间轻量插入按钮 */}
                            <div className="flex h-[70px] items-center">
                                <button
                                    type="button"
                                    onClick={() => onInsertShotAfter(idx)}
                                    title={`在片段 ${shotNo} 后插入新片段`}
                                    className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground/45 opacity-45 transition hover:bg-black/5 hover:text-primary hover:opacity-100 group-hover/slot:opacity-100 dark:hover:bg-white/10"
                                >
                                    <Plus className="size-3.5" />
                                </button>
                            </div>
                        </div>
                    );
                })}

                {/* 末尾新增片段卡（与缩略图等高对齐） */}
                <button
                    type="button"
                    onClick={onAddShotEnd}
                    className="flex h-[70px] w-[108px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/80 text-muted-foreground transition hover:border-primary/60 hover:bg-black/5 hover:text-primary dark:hover:bg-white/10"
                >
                    <Plus className="size-4" />
                    <span className="text-[11px] font-medium">新增片段</span>
                </button>
            </div>
        </section>
    );
}
