import { useMemo, useState } from "react";
import {
    BookOpen,
    Check,
    Copy,
    Download,
    Film,
    ListChecks,
    LoaderCircle,
    MoreHorizontal,
    Pencil,
    Play,
    Plus,
    Sparkles,
    Square,
    Trash2,
} from "lucide-react";
import { Dropdown, Input, Modal } from "antd";

import { cn } from "@/lib/utils";
import { inferVideoRatio } from "@/lib/media-size";
import type { ComicDramaAsset, ComicDramaEpisode } from "@/stores/use-comic-drama-store";

type StudioEpisodesViewProps = {
    episodes: ComicDramaEpisode[];
    activeEpisodeId: string;
    assets: ComicDramaAsset[];
    aspectRatioHint?: string;
    shotGeneratingCounts?: Record<string, number>;
    isBatchBusy: boolean;
    onAddEpisode: () => void;
    onOpenEpisodeShots: (episodeId: string) => void;
    onPreviewEpisode: (episodeId: string) => void;
    onOpenEpisodeScript: (episodeId: string) => void;
    onRenameEpisode: (episodeId: string, nextTitle: string) => void;
    onDuplicateEpisode: (episodeId: string) => void;
    onDeleteEpisodes: (episodeIds: string[]) => void;
    onBatchGenerateEpisodes: (episodeIds: string[]) => void;
    onStopBatch: () => void;
    onExportEpisodeVideos: (episodeId: string) => void;
};

export function StudioEpisodesView({
    episodes,
    activeEpisodeId,
    assets,
    aspectRatioHint,
    shotGeneratingCounts,
    isBatchBusy,
    onAddEpisode,
    onOpenEpisodeShots,
    onPreviewEpisode,
    onOpenEpisodeScript,
    onRenameEpisode,
    onDuplicateEpisode,
    onDeleteEpisodes,
    onBatchGenerateEpisodes,
    onStopBatch,
    onExportEpisodeVideos,
}: StudioEpisodesViewProps) {
    const [batchMode, setBatchMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [renameTarget, setRenameTarget] = useState<{ id: string; number: number; title: string } | null>(null);

    const inferredRatio = inferVideoRatio(aspectRatioHint || "9:16");
    const isPortrait = inferredRatio === "9:16" || inferredRatio === "3:4" || inferredRatio === "2:3" || inferredRatio === "9:21";

    const assetById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);

    const summary = useMemo(() => {
        const totalShots = episodes.reduce((acc, ep) => acc + ep.shots.length, 0);
        const readyVideos = episodes.reduce((acc, ep) => acc + ep.shots.filter((shot) => Boolean(shot.video?.url)).length, 0);
        const charCount = assets.filter((a) => a.kind === "character").length;
        const sceneCount = assets.filter((a) => a.kind === "scene").length;
        return { totalShots, readyVideos, charCount, sceneCount };
    }, [assets, episodes]);

    const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    const validSelectedIds = useMemo(
        () => selectedIds.filter((id) => episodes.some((ep) => ep.id === id)),
        [episodes, selectedIds],
    );

    const toggleSelect = (episodeId: string) => {
        setSelectedIds((prev) => (prev.includes(episodeId) ? prev.filter((id) => id !== episodeId) : [...prev, episodeId]));
    };

    const toggleSelectAll = () => {
        if (validSelectedIds.length === episodes.length) {
            setSelectedIds([]);
        } else {
            setSelectedIds(episodes.map((ep) => ep.id));
        }
    };

    const exitBatchMode = () => {
        setBatchMode(false);
        setSelectedIds([]);
    };

    const confirmRename = () => {
        if (!renameTarget) return;
        const cleaned = renameTarget.title.trim();
        if (cleaned) onRenameEpisode(renameTarget.id, cleaned);
        setRenameTarget(null);
    };

    return (
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75 select-none">
            <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto px-8 py-7">
                <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6">
                    {/* 顶部标题与右侧操作 */}
                    <header className="flex flex-wrap items-end justify-between gap-4">
                        <div className="space-y-1.5">
                            <h1 className="m-0 text-[22px] font-semibold tracking-tight text-foreground">分集视频</h1>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                <span>共 {episodes.length} 集</span>
                                <span className="opacity-40">|</span>
                                <span>角色 {summary.charCount}</span>
                                <span>场景 {summary.sceneCount}</span>
                                <span className="opacity-40">|</span>
                                <span>
                                    全剧分镜视频{" "}
                                    <span className="font-mono font-medium text-foreground">
                                        {summary.readyVideos}/{summary.totalShots}
                                    </span>
                                </span>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {batchMode ? (
                                <>
                                    <button
                                        type="button"
                                        onClick={toggleSelectAll}
                                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border/80 px-3 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                    >
                                        <span>{validSelectedIds.length === episodes.length ? "取消全选" : "全选"}</span>
                                        <span className="font-mono text-[11px] text-muted-foreground">
                                            ({validSelectedIds.length}/{episodes.length})
                                        </span>
                                    </button>
                                    {isBatchBusy ? (
                                        <button
                                            type="button"
                                            onClick={onStopBatch}
                                            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 text-xs font-semibold text-white transition hover:bg-rose-600"
                                        >
                                            <Square className="size-3 fill-current" />
                                            <span>停止批量</span>
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            disabled={!validSelectedIds.length}
                                            onClick={() => onBatchGenerateEpisodes(validSelectedIds)}
                                            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                                        >
                                            <Sparkles className="size-3.5" />
                                            <span>批量生成所选</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        disabled={!validSelectedIds.length || validSelectedIds.length >= episodes.length}
                                        title={validSelectedIds.length >= episodes.length ? "至少保留 1 集" : "删除所选分集"}
                                        onClick={() => {
                                            onDeleteEpisodes(validSelectedIds);
                                            setSelectedIds([]);
                                        }}
                                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-500 transition hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-35"
                                    >
                                        <Trash2 className="size-3.5" />
                                        <span>删除所选</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={exitBatchMode}
                                        className="inline-flex h-9 cursor-pointer items-center rounded-lg px-3 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                    >
                                        完成
                                    </button>
                                </>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        onClick={onAddEpisode}
                                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border/80 px-3.5 text-xs font-medium text-foreground transition hover:border-primary/45 hover:bg-black/5 dark:hover:bg-white/10"
                                    >
                                        <Plus className="size-3.5" />
                                        <span>新增一集</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setBatchMode(true)}
                                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border/80 px-3.5 text-xs font-medium text-foreground transition hover:border-primary/45 hover:bg-black/5 dark:hover:bg-white/10"
                                    >
                                        <ListChecks className="size-3.5" />
                                        <span>批量</span>
                                    </button>
                                </>
                            )}
                        </div>
                    </header>

                    {/* 分集卡片网格 */}
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
                        {episodes.map((ep) => {
                            const readyCount = ep.shots.filter((shot) => Boolean(shot.video?.url)).length;
                            const totalCount = ep.shots.length;
                            const generatingInEp = ep.shots.reduce(
                                (acc, shot) => acc + (shotGeneratingCounts?.[shot.id] || (shot.videoStatus === "loading" ? 1 : 0)),
                                0,
                            );
                            const coverShot = ep.shots.find((shot) => Boolean(shot.video?.url));
                            const frames = ep.shots.map((s) => s.image || s.imageHistory?.at(-1)).filter(Boolean);
                            const isCurrent = ep.id === activeEpisodeId;
                            const isSelected = selectedSet.has(ep.id);

                            const usedAssetIds = new Set<string>();
                            ep.shots.forEach((shot) => {
                                shot.assetIds.forEach((id) => usedAssetIds.add(id));
                            });
                            let usedCharCount = 0;
                            let usedSceneCount = 0;
                            usedAssetIds.forEach((id) => {
                                const asset = assetById.get(id);
                                if (asset?.kind === "character") usedCharCount += 1;
                                else if (asset?.kind === "scene") usedSceneCount += 1;
                            });

                            const statusBadge =
                                generatingInEp > 0
                                    ? {
                                          label: `生成中 (${generatingInEp})`,
                                          cls: "bg-accent text-primary",
                                          spinning: true,
                                      }
                                    : totalCount > 0 && readyCount === totalCount
                                      ? {
                                            label: "已完成",
                                            cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
                                            spinning: false,
                                        }
                                      : readyCount > 0
                                        ? {
                                              label: "制作中",
                                              cls: "bg-accent text-primary",
                                              spinning: false,
                                          }
                                        : {
                                              label: "待生成",
                                              cls: "bg-muted text-muted-foreground",
                                              spinning: false,
                                          };

                            return (
                                <article
                                    key={ep.id}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => {
                                        if (batchMode) toggleSelect(ep.id);
                                        else onOpenEpisodeShots(ep.id);
                                    }}
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter" || event.key === " ") {
                                            event.preventDefault();
                                            if (batchMode) toggleSelect(ep.id);
                                            else onOpenEpisodeShots(ep.id);
                                        }
                                    }}
                                    className={cn(
                                        "group relative flex cursor-pointer items-stretch gap-4 rounded-2xl border p-3.5 transition",
                                        batchMode && isSelected
                                            ? "border-primary bg-accent/35 ring-1 ring-primary/35"
                                            : isCurrent && !batchMode
                                              ? "border-primary/45 bg-background/80 hover:border-primary/70"
                                              : "border-border/75 bg-background/55 hover:border-primary/45 hover:bg-background/85",
                                    )}
                                >
                                    {/* 左侧封面缩略图 */}
                                    <div
                                        className={cn(
                                            "relative shrink-0 overflow-hidden rounded-xl bg-muted/60",
                                            isPortrait ? "h-[120px] w-[92px]" : "h-[96px] w-[132px] self-center",
                                        )}
                                    >
                                        {coverShot?.video?.url ? (
                                            <video
                                                src={coverShot.video.url}
                                                muted
                                                playsInline
                                                preload="metadata"
                                                className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                            />
                                        ) : frames[0] ? (
                                            <img src={frames[0].url} className="size-full object-cover" alt="分镜预演封面" />
                                        ) : (
                                            <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                                                <Play className="ml-0.5 size-5 fill-current" />
                                            </div>
                                        )}

                                        {batchMode ? (
                                            <span
                                                className={cn(
                                                    "absolute left-2 top-2 inline-flex size-5 items-center justify-center rounded-md border transition",
                                                    isSelected
                                                        ? "border-primary bg-primary text-primary-foreground"
                                                        : "border-white/70 bg-black/35 text-transparent backdrop-blur-xs",
                                                )}
                                            >
                                                <Check className="size-3" />
                                            </span>
                                        ) : null}
                                    </div>

                                    {/* 右侧元信息与按钮 */}
                                    <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                                        <div className="space-y-1.5">
                                            <div className="flex items-center gap-2">
                                                <span
                                                    className={cn(
                                                        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none",
                                                        statusBadge.cls,
                                                    )}
                                                >
                                                    {statusBadge.spinning ? <LoaderCircle className="size-2.5 animate-spin" /> : null}
                                                    <span>{statusBadge.label}</span>
                                                </span>
                                                {isCurrent && !batchMode ? (
                                                    <span className="text-[10.5px] text-muted-foreground/75">当前分集</span>
                                                ) : null}
                                            </div>

                                            <h3 className="m-0 truncate text-[14.5px] font-semibold text-foreground">
                                                第 {ep.number} 集：{ep.title}
                                            </h3>

                                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                                <span>角色 {usedCharCount}</span>
                                                <span>场景 {usedSceneCount}</span>
                                                <span>
                                                    分镜视频{" "}
                                                    <span className="font-mono">
                                                        {readyCount}/{totalCount}
                                                    </span>
                                                </span>
                                            </div>
                                        </div>

                                        {!batchMode ? (
                                            <div
                                                className="mt-3 flex items-center justify-end gap-1.5"
                                                onClick={(event) => event.stopPropagation()}
                                            >
                                                <button type="button" disabled={!totalCount} onClick={() => onPreviewEpisode(ep.id)}
                                                    className="mr-auto cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-primary hover:bg-accent disabled:opacity-40">
                                                    分镜预演 {frames.length}/{totalCount}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => onOpenEpisodeShots(ep.id)}
                                                    className="inline-flex h-7 cursor-pointer items-center rounded-lg border border-border/80 px-3 text-xs font-medium text-foreground transition hover:border-primary/50 hover:bg-black/5 dark:hover:bg-white/10"
                                                >
                                                    编辑
                                                </button>
                                                <Dropdown
                                                    trigger={["click"]}
                                                    placement="bottomRight"
                                                    menu={{
                                                        items: [
                                                            {
                                                                key: "shots",
                                                                icon: <Film className="size-3.5" />,
                                                                label: "进入分镜视频",
                                                                onClick: () => onOpenEpisodeShots(ep.id),
                                                            },
                                                            {
                                                                key: "script",
                                                                icon: <BookOpen className="size-3.5" />,
                                                                label: "编辑本集剧本",
                                                                onClick: () => onOpenEpisodeScript(ep.id),
                                                            },
                                                            {
                                                                key: "rename",
                                                                icon: <Pencil className="size-3.5" />,
                                                                label: "重命名分集",
                                                                onClick: () => setRenameTarget({ id: ep.id, number: ep.number, title: ep.title }),
                                                            },
                                                            {
                                                                key: "duplicate",
                                                                icon: <Copy className="size-3.5" />,
                                                                label: "复制为新一集",
                                                                onClick: () => onDuplicateEpisode(ep.id),
                                                            },
                                                            {
                                                                key: "export",
                                                                icon: <Download className="size-3.5" />,
                                                                label: "导出本集视频包",
                                                                disabled: readyCount === 0,
                                                                onClick: () => onExportEpisodeVideos(ep.id),
                                                            },
                                                            { type: "divider" },
                                                            {
                                                                key: "delete",
                                                                icon: <Trash2 className="size-3.5" />,
                                                                label: "删除本集",
                                                                danger: true,
                                                                disabled: episodes.length <= 1,
                                                                onClick: () => onDeleteEpisodes([ep.id]),
                                                            },
                                                        ],
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        aria-label="更多操作"
                                                        className="inline-flex h-7 w-9 cursor-pointer items-center justify-center rounded-lg border border-border/80 text-muted-foreground transition hover:border-primary/50 hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                                    >
                                                        <MoreHorizontal className="size-4" />
                                                    </button>
                                                </Dropdown>
                                            </div>
                                        ) : null}
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* 分集重命名弹窗 */}
            <Modal
                title={renameTarget ? `重命名第 ${renameTarget.number} 集` : "重命名分集"}
                open={Boolean(renameTarget)}
                onCancel={() => setRenameTarget(null)}
                onOk={confirmRename}
                okText="保存"
                cancelText="取消"
                width={360}
                destroyOnHidden
            >
                <div className="pt-2">
                    <Input
                        autoFocus
                        value={renameTarget?.title || ""}
                        onChange={(event) => setRenameTarget((prev) => (prev ? { ...prev, title: event.target.value } : null))}
                        onPressEnter={confirmRename}
                        placeholder="输入本集标题（如：初遇雨夜）"
                        maxLength={40}
                    />
                </div>
            </Modal>
        </section>
    );
}
