import { useLayoutEffect, useRef, useState, type ReactNode, type WheelEvent } from "react";
import { AlertCircle, ChevronsDown, LayoutGrid, LoaderCircle, Play, Plus } from "lucide-react";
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
    const [columns, setColumns] = useState(1);
    const [expanded, setExpanded] = useState(false);
    const showAll = expanded && shots.length > columns;

    useLayoutEffect(() => {
        // 按原来的 124px 缩略图和 28px 插入区估算列数，剩余宽度均分给整列。
        const observer = new ResizeObserver(([entry]) => {
            setColumns(Math.max(1, Math.round(entry.contentRect.width / 152)));
        });
        observer.observe(trackRef.current!);
        return () => observer.disconnect();
    }, []);

    useLayoutEffect(() => {
        cardRefs.current[activeShotId]?.scrollIntoView({ inline: "nearest", block: "nearest" });
    }, [activeShotId, columns, showAll, shots.length]);

    const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
            event.currentTarget.scrollBy({ left: event.deltaY, behavior: "smooth" });
        }
    };

    return (
        <section className="flex shrink-0 flex-col border-t border-border/70 px-5 pt-2.5 pb-2 select-none">
            {/* 轨道顶部扁平无框工具条 */}
            <div className="flex min-h-8 flex-wrap items-center gap-1 text-xs whitespace-nowrap">
                {toolbarLeft}
                {shots.length > columns && (
                    <button
                        type="button"
                        aria-expanded={showAll}
                        onClick={() => setExpanded(!showAll)}
                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 font-medium text-primary hover:bg-accent"
                    >
                        {showAll ? <ChevronsDown size={14} /> : <LayoutGrid size={14} />}
                        {showAll ? "收起" : "展开全部"}
                    </button>
                )}
                <div className="ml-auto flex flex-wrap items-center gap-1">{toolbarRight}</div>
            </div>

            <div
                ref={trackRef}
                onWheel={showAll ? undefined : handleWheel}
                style={showAll ? {
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                    // 每行含 70px 缩略图、6px 间距、16px 文字和 12px 行间留白。
                    maxHeight: "max(104px, round(down, 50vh, 104px))",
                } : { gridAutoColumns: `calc(100% / ${columns})` }}
                className={cn(
                    "studio-scrollbar mt-1.5 grid snap-mandatory items-start gap-y-3 scroll-py-1.5 py-1.5",
                    showAll ? "max-h-[50vh] snap-y overflow-y-auto" : "snap-x grid-flow-col overflow-x-auto overflow-y-hidden",
                )}
            >
                {shots.map((shot, idx) => {
                    const active = shot.id === activeShotId;
                    const frame = shot.image || shot.imageHistory?.at(-1);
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
                        <div key={shot.id} className="group/slot flex min-w-0 snap-start items-start gap-1 pl-1.5">
                            <Tooltip title={tip} mouseEnterDelay={0.5}>
                                <button
                                    ref={(node) => {
                                        cardRefs.current[shot.id] = node;
                                    }}
                                    type="button"
                                    aria-current={active ? "step" : undefined}
                                    onClick={() => onSelectShot(shot.id)}
                                    className="group flex min-w-0 flex-1 cursor-pointer flex-col text-left outline-none"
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
                                        ) : frame ? (
                                            <img src={frame.url} alt="分镜预演图" className="size-full object-contain" />
                                        ) : (
                                            <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                                                <Play className="ml-0.5 size-4 fill-current" />
                                            </div>
                                        )}

                                        {frame && <span className="absolute bottom-1 left-1 rounded bg-card/90 px-1 text-[10px] text-primary">{shot.image ? (shot.usePrevLastFrame ? "尾帧" : "已采用") : "待选图"}</span>}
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
                                    <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5 text-[11.5px] leading-4">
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
                    className="mx-1.5 flex h-[70px] snap-start cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/80 text-muted-foreground transition hover:border-primary/60 hover:bg-black/5 hover:text-primary dark:hover:bg-white/10"
                >
                    <Plus className="size-4" />
                    <span className="text-[11px] font-medium">新增片段</span>
                </button>
            </div>
        </section>
    );
}
