import { useMemo, useRef, useState, type DragEvent } from "react";
import {
    Check,
    ChevronDown,
    Image as ImageIcon,
    LayoutGrid,
    List,
    LoaderCircle,
    PanelLeftClose,
    Pencil,
    Plus,
    Search,
    Sparkles,
    Upload,
    Wand2,
} from "lucide-react";
import { Dropdown, Tooltip } from "antd";

import { cn } from "@/lib/utils";
import type { ComicDramaAsset, ComicDramaAssetKind, ComicDramaEpisode, ComicDramaShot } from "@/stores/use-comic-drama-store";

export const DRAMA_ASSET_DRAG_MIME = "application/x-miaowu-asset-id";

function isImageFile(file: File) {
    return file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

type AssetTabKey = "all" | ComicDramaAssetKind;

type StudioReferencePanelProps = {
    shot: ComicDramaShot | null;
    assets: ComicDramaAsset[];
    episodes?: ComicDramaEpisode[];
    onToggleAssetRef: (assetId: string) => void;
    onMatchMentions: () => void;
    onToggleIncludeAssetRefs: (checked: boolean) => void;
    onGenerateAssetImage: (assetId: string) => void;
    onQuickUploadAssets: (kind: ComicDramaAssetKind, files: File[]) => void;
    onOpenCreateAsset: (kind: ComicDramaAssetKind) => void;
    onOpenEditAsset: (asset: ComicDramaAsset) => void;
    onRenameAsset: (assetId: string, nextName: string) => void;
    onPreviewImage: (url: string, title: string) => void;
    onCollapse?: () => void;
};

const TABS: { key: AssetTabKey; label: string }[] = [
    { key: "all", label: "全部" },
    { key: "character", label: "人物" },
    { key: "scene", label: "场景" },
    { key: "prop", label: "道具" },
];

const KIND_LABEL: Record<ComicDramaAssetKind, string> = {
    character: "人物",
    scene: "场景",
    prop: "道具",
};

export function StudioReferencePanel({
    shot,
    assets,
    episodes = [],
    onToggleAssetRef,
    onMatchMentions,
    onToggleIncludeAssetRefs,
    onGenerateAssetImage,
    onQuickUploadAssets,
    onOpenCreateAsset,
    onOpenEditAsset,
    onRenameAsset,
    onPreviewImage,
    onCollapse,
}: StudioReferencePanelProps) {
    const [tab, setTab] = useState<AssetTabKey>("all");
    const [episodeFilter, setEpisodeFilter] = useState<string>("all");
    const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
    const [keyword, setKeyword] = useState("");
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editingName, setEditingName] = useState("");
    const [dragOverFiles, setDragOverFiles] = useState(false);
    const dragDepthRef = useRef(0);
    const uploadRef = useRef<HTMLInputElement>(null);

    const uploadKind: ComicDramaAssetKind = tab === "all" ? "character" : tab;

    const startRename = (asset: ComicDramaAsset) => {
        setEditingId(asset.id);
        setEditingName(asset.name);
    };

    const commitRename = (asset: ComicDramaAsset) => {
        const cleaned = editingName.trim().replace(/@+/g, "");
        setEditingId(null);
        if (cleaned && cleaned !== asset.name) {
            onRenameAsset(asset.id, cleaned);
        }
    };

    const hasExternalFiles = (event: DragEvent) =>
        event.dataTransfer?.types?.includes("Files") && !event.dataTransfer?.types?.includes(DRAMA_ASSET_DRAG_MIME);

    const handleDragEnter = (event: DragEvent<HTMLElement>) => {
        if (!hasExternalFiles(event)) return;
        event.preventDefault();
        dragDepthRef.current += 1;
        setDragOverFiles(true);
    };

    const handleDragOver = (event: DragEvent<HTMLElement>) => {
        if (!hasExternalFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
    };

    const handleDragLeave = (event: DragEvent<HTMLElement>) => {
        if (!hasExternalFiles(event)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOverFiles(false);
    };

    const handleDropFiles = (event: DragEvent<HTMLElement>) => {
        if (!hasExternalFiles(event)) return;
        event.preventDefault();
        dragDepthRef.current = 0;
        setDragOverFiles(false);
        const images = Array.from(event.dataTransfer?.files || []).filter(isImageFile);
        if (images.length) onQuickUploadAssets(uploadKind, images);
    };

    const boundSet = useMemo(() => new Set(shot?.assetIds || []), [shot?.assetIds]);
    const includeRefs = shot?.includeAssetRefs ?? true;

    const boundOrderMap = useMemo(() => {
        const map = new Map<string, number>();
        (shot?.assetIds || []).forEach((id, idx) => map.set(id, idx + 1));
        return map;
    }, [shot?.assetIds]);

    const filteredAssets = useMemo(() => {
        const q = keyword.trim().toLowerCase();
        return assets.filter((asset) => {
            if (tab !== "all" && asset.kind !== tab) return false;
            if (episodeFilter !== "all" && asset.episodeIds?.length && !asset.episodeIds.includes(episodeFilter)) return false;
            if (!q) return true;
            return asset.name.toLowerCase().includes(q) || asset.description.toLowerCase().includes(q);
        });
    }, [assets, episodeFilter, keyword, tab]);

    const selectedEpisodeLabel = useMemo(() => {
        if (episodeFilter === "all") return "全部集数";
        const found = episodes.find((ep) => ep.id === episodeFilter);
        return found ? `第 ${found.number} 集` : "全部集数";
    }, [episodeFilter, episodes]);

    const countByTab = useMemo(
        () => ({
            all: assets.length,
            character: assets.filter((a) => a.kind === "character").length,
            scene: assets.filter((a) => a.kind === "scene").length,
            prop: assets.filter((a) => a.kind === "prop").length,
        }),
        [assets],
    );

    const renderDragProps = (asset: ComicDramaAsset, isEditing: boolean) => ({
        draggable: !isEditing,
        onDragStart: (event: DragEvent<HTMLDivElement>) => {
            if (isEditing) return;
            event.dataTransfer.setData(DRAMA_ASSET_DRAG_MIME, asset.id);
            event.dataTransfer.setData("text/plain", `@${asset.name}`);
            event.dataTransfer.effectAllowed = "copy";
        },
    });

    return (
        <aside
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDropFiles}
            className="relative flex w-[272px] shrink-0 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75 select-none"
        >
            {dragOverFiles ? (
                <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-primary bg-accent/90 px-4 text-center text-primary backdrop-blur-xs">
                    <Upload className="size-6" />
                    <div className="text-xs font-semibold">松手添加到「{KIND_LABEL[uploadKind]}」</div>
                    <div className="text-[11px] opacity-80">支持一次拖入多张本地图片</div>
                </div>
            ) : null}

            {/* 顶部标题行：资产库 + 视图切换 + 折叠按钮 */}
            <header className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
                <div className="flex items-center gap-2">
                    <h3 className="m-0 text-[13.5px] font-semibold tracking-tight text-foreground">资产库</h3>
                    <div className="inline-flex items-center rounded-lg bg-muted/60 p-0.5">
                        <Tooltip title="网格视图">
                            <button
                                type="button"
                                onClick={() => setViewMode("grid")}
                                className={cn(
                                    "inline-flex size-6 cursor-pointer items-center justify-center rounded-md transition",
                                    viewMode === "grid" ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                <LayoutGrid className="size-3.5" />
                            </button>
                        </Tooltip>
                        <Tooltip title="列表视图">
                            <button
                                type="button"
                                onClick={() => setViewMode("list")}
                                className={cn(
                                    "inline-flex size-6 cursor-pointer items-center justify-center rounded-md transition",
                                    viewMode === "list" ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                <List className="size-3.5" />
                            </button>
                        </Tooltip>
                    </div>
                </div>
                {onCollapse ? (
                    <Tooltip title="收起资产库">
                        <button
                            type="button"
                            onClick={onCollapse}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            <PanelLeftClose className="size-4" />
                        </button>
                    </Tooltip>
                ) : null}
            </header>

            {/* 搜索与分类筛选行 */}
            <div className="space-y-2 px-3 pb-2.5">
                <div className="flex items-center gap-1.5">
                    <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
                        <input
                            type="text"
                            value={keyword}
                            onChange={(event) => setKeyword(event.target.value)}
                            placeholder="搜索角色、场景..."
                            className="h-8 w-full rounded-lg bg-muted/55 pl-8 pr-2.5 text-xs text-foreground outline-none transition placeholder:text-muted-foreground/65 focus:bg-muted/80 focus:ring-1 focus:ring-primary/40"
                        />
                    </div>
                    {episodes.length > 0 ? (
                        <Dropdown
                            trigger={["click"]}
                            menu={{
                                selectedKeys: [episodeFilter],
                                items: [
                                    { key: "all", label: "全部集数", onClick: () => setEpisodeFilter("all") },
                                    ...episodes.map((ep) => ({
                                        key: ep.id,
                                        label: `第 ${ep.number} 集 · ${ep.title}`,
                                        onClick: () => setEpisodeFilter(ep.id),
                                    })),
                                ],
                            }}
                        >
                            <button
                                type="button"
                                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                            >
                                <span>{selectedEpisodeLabel}</span>
                                <ChevronDown className="size-3 opacity-60" />
                            </button>
                        </Dropdown>
                    ) : null}
                </div>

                <div className="flex items-center gap-1">
                    {TABS.map((item) => {
                        const active = tab === item.key;
                        return (
                            <button
                                key={item.key}
                                type="button"
                                onClick={() => setTab(item.key)}
                                className={cn(
                                    "flex-1 cursor-pointer rounded-lg py-1 text-[11px] font-medium transition",
                                    active
                                        ? "bg-accent text-primary font-semibold"
                                        : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                                )}
                            >
                                {item.label}
                                <span className="ml-0.5 font-mono text-[10px] opacity-65">{countByTab[item.key]}</span>
                            </button>
                        );
                    })}
                </div>

                {/* 轻量联动控制：匹配正文 @ 与参考图传入开关 */}
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                    <label className="flex min-w-0 cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground">
                        <input
                            type="checkbox"
                            checked={includeRefs}
                            disabled={!shot}
                            onChange={(event) => onToggleIncludeAssetRefs(event.target.checked)}
                            className="size-3 shrink-0 cursor-pointer accent-teal-600 dark:accent-teal-400"
                        />
                        <span className="truncate">传入已选参考图</span>
                    </label>
                    <button
                        type="button"
                        disabled={!shot}
                        onClick={onMatchMentions}
                        title="自动匹配提示词正文里的 @名称"
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-primary transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <Wand2 className="size-3" />
                        <span>匹配 @</span>
                    </button>
                </div>
            </div>

            <div className="mx-3 h-px bg-border/60" />

            {/* 资产卡片流 */}
            <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
                {filteredAssets.length ? (
                    viewMode === "grid" ? (
                        <div className="grid grid-cols-2 gap-2">
                            {filteredAssets.map((asset) => {
                                const isBound = boundSet.has(asset.id);
                                const boundOrder = boundOrderMap.get(asset.id);
                                const isEditing = editingId === asset.id;
                                return (
                                    <div
                                        key={asset.id}
                                        {...renderDragProps(asset, isEditing)}
                                        title={isEditing ? undefined : "可拖拽到右侧提示词框引用，双击名称可改名"}
                                        className={cn(
                                            "group relative flex flex-col overflow-hidden rounded-xl border transition",
                                            !isEditing && "cursor-grab active:cursor-grabbing",
                                            isBound
                                                ? "border-primary/70 bg-accent/45 ring-1 ring-primary/25"
                                                : "border-border/70 bg-background/55 hover:border-primary/40",
                                        )}
                                    >
                                        <div
                                            onClick={() => {
                                                if (asset.imageUrl) onPreviewImage(asset.imageUrl, asset.name);
                                            }}
                                            className="relative aspect-[4/3] w-full cursor-pointer overflow-hidden bg-muted/60"
                                        >
                                            {asset.status === "loading" ? (
                                                <div className="flex h-full w-full items-center justify-center">
                                                    <LoaderCircle className="size-4 animate-spin text-primary" />
                                                </div>
                                            ) : asset.imageUrl ? (
                                                <img
                                                    src={asset.imageUrl}
                                                    alt={asset.name}
                                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]"
                                                />
                                            ) : (
                                                <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground/60">
                                                    <ImageIcon className="size-4" />
                                                    <button
                                                        type="button"
                                                        disabled={asset.status === "loading"}
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            onGenerateAssetImage(asset.id);
                                                        }}
                                                        className="inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-primary transition hover:bg-accent"
                                                    >
                                                        <Sparkles className="size-2.5" />
                                                        <span>生图</span>
                                                    </button>
                                                </div>
                                            )}

                                            {/* 左上角类型或引用序号 */}
                                            <span className="absolute left-1.5 top-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[9.5px] font-medium text-white backdrop-blur-xs">
                                                {boundOrder ? (asset.imageUrl ? `图${boundOrder}` : "无图") : KIND_LABEL[asset.kind]}
                                            </span>

                                            {/* 右上角一键引用按钮 */}
                                            <button
                                                type="button"
                                                disabled={!shot}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    onToggleAssetRef(asset.id);
                                                }}
                                                title={isBound ? "取消本镜引用" : "引用到当前镜头"}
                                                className={cn(
                                                    "absolute right-1.5 top-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-md transition disabled:opacity-40",
                                                    isBound
                                                        ? "bg-primary text-primary-foreground shadow-xs"
                                                        : "bg-black/50 text-white opacity-0 backdrop-blur-xs hover:bg-primary group-hover:opacity-100",
                                                )}
                                            >
                                                {isBound ? <Check className="size-3" /> : <Plus className="size-3" />}
                                            </button>
                                        </div>

                                        <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                                            {isEditing ? (
                                                <input
                                                    type="text"
                                                    autoFocus
                                                    value={editingName}
                                                    onChange={(event) => setEditingName(event.target.value)}
                                                    onBlur={() => commitRename(asset)}
                                                    onKeyDown={(event) => {
                                                        if (event.key === "Enter") commitRename(asset);
                                                        else if (event.key === "Escape") setEditingId(null);
                                                    }}
                                                    onClick={(event) => event.stopPropagation()}
                                                    maxLength={24}
                                                    className="h-5 min-w-0 flex-1 rounded border border-primary bg-background px-1 text-[11px] font-medium text-foreground outline-none"
                                                />
                                            ) : (
                                                <>
                                                    <span
                                                        onDoubleClick={() => startRename(asset)}
                                                        className={cn(
                                                            "min-w-0 flex-1 truncate text-[11.5px] font-medium",
                                                            isBound ? "text-primary" : "text-foreground",
                                                        )}
                                                    >
                                                        {asset.name}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            onOpenEditAsset(asset);
                                                        }}
                                                        title="编辑形象 / 音色 / 集数"
                                                        className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition hover:bg-black/5 hover:text-primary group-hover:opacity-100 dark:hover:bg-white/10"
                                                    >
                                                        <Pencil className="size-2.5" />
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="space-y-1.5">
                            {filteredAssets.map((asset) => {
                                const isBound = boundSet.has(asset.id);
                                const boundOrder = boundOrderMap.get(asset.id);
                                const isEditing = editingId === asset.id;
                                return (
                                    <div
                                        key={asset.id}
                                        {...renderDragProps(asset, isEditing)}
                                        title={isEditing ? undefined : "可拖拽到右侧提示词框引用，双击名称可改名"}
                                        className={cn(
                                            "group flex items-center gap-2.5 rounded-xl border p-1.5 transition",
                                            !isEditing && "cursor-grab active:cursor-grabbing",
                                            isBound
                                                ? "border-primary/65 bg-accent/55"
                                                : "border-transparent bg-background/45 hover:border-border hover:bg-background/80",
                                        )}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (asset.imageUrl) onPreviewImage(asset.imageUrl, asset.name);
                                            }}
                                            className="relative flex size-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg bg-muted"
                                        >
                                            {asset.status === "loading" ? (
                                                <LoaderCircle className="size-3.5 animate-spin text-primary" />
                                            ) : asset.imageUrl ? (
                                                <img src={asset.imageUrl} alt={asset.name} className="h-full w-full object-cover" />
                                            ) : (
                                                <ImageIcon className="size-4 text-muted-foreground/50" />
                                            )}
                                        </button>

                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center justify-between gap-1">
                                                {isEditing ? (
                                                    <input
                                                        type="text"
                                                        autoFocus
                                                        value={editingName}
                                                        onChange={(event) => setEditingName(event.target.value)}
                                                        onBlur={() => commitRename(asset)}
                                                        onKeyDown={(event) => {
                                                            if (event.key === "Enter") commitRename(asset);
                                                            else if (event.key === "Escape") setEditingId(null);
                                                        }}
                                                        onClick={(event) => event.stopPropagation()}
                                                        maxLength={24}
                                                        className="h-5 min-w-0 flex-1 rounded border border-primary bg-background px-1 text-xs font-medium text-foreground outline-none"
                                                    />
                                                ) : (
                                                    <div className="flex min-w-0 flex-1 items-center gap-1">
                                                        <span
                                                            onDoubleClick={() => startRename(asset)}
                                                            className={cn("truncate text-xs font-medium", isBound ? "text-primary" : "text-foreground")}
                                                        >
                                                            {asset.name}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                onOpenEditAsset(asset);
                                                            }}
                                                            title="编辑形象 / 音色 / 集数"
                                                            className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition hover:bg-black/5 hover:text-primary group-hover:opacity-100 dark:hover:bg-white/10"
                                                        >
                                                            <Pencil className="size-2.5" />
                                                        </button>
                                                    </div>
                                                )}
                                                {boundOrder ? (
                                                    <span className="shrink-0 font-mono text-[10px] font-semibold text-primary">
                                                        {asset.imageUrl ? `图${boundOrder}` : "无图"}
                                                    </span>
                                                ) : null}
                                            </div>

                                            <div className="mt-1 flex items-center justify-between gap-1">
                                                {!asset.imageUrl ? (
                                                    <button
                                                        type="button"
                                                        disabled={asset.status === "loading"}
                                                        onClick={() => onGenerateAssetImage(asset.id)}
                                                        className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-primary transition hover:bg-accent"
                                                    >
                                                        <Sparkles className="size-2.5" />
                                                        <span>生成设定图</span>
                                                    </button>
                                                ) : (
                                                    <span className="truncate text-[10.5px] text-muted-foreground">
                                                        {asset.description || KIND_LABEL[asset.kind]}
                                                    </span>
                                                )}

                                                <button
                                                    type="button"
                                                    disabled={!shot}
                                                    onClick={() => onToggleAssetRef(asset.id)}
                                                    className={cn(
                                                        "inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-[10px] font-medium transition disabled:opacity-40",
                                                        isBound
                                                            ? "bg-primary text-primary-foreground hover:opacity-90"
                                                            : "text-primary hover:bg-accent",
                                                    )}
                                                >
                                                    {isBound ? (
                                                        <>
                                                            <Check className="size-2.5" />
                                                            <span>已引用</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Plus className="size-2.5" />
                                                            <span>引用</span>
                                                        </>
                                                    )}
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )
                ) : (
                    <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-2.5 px-4 text-center">
                        <div className="text-sm font-medium text-muted-foreground">没有匹配的素材</div>
                        <div className="text-[11px] text-muted-foreground/75">拖入本地图片，或点击下方创建新形象</div>
                        <div className="mt-1 flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => onOpenCreateAsset(uploadKind)}
                                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                            >
                                <Plus className="size-3.5" />
                                <span>创建</span>
                            </button>
                            {(tab !== "all" || episodeFilter !== "all" || keyword.trim()) ? (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setTab("all");
                                        setEpisodeFilter("all");
                                        setKeyword("");
                                    }}
                                    className="inline-flex h-8 cursor-pointer items-center rounded-lg px-3 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                >
                                    查看全部
                                </button>
                            ) : null}
                        </div>
                    </div>
                )}
            </div>

            {/* 底部扁平创建按钮 + 快捷上传 */}
            <footer className="flex items-center gap-1 border-t border-border/60 p-2.5">
                <button
                    type="button"
                    onClick={() => onOpenCreateAsset(uploadKind)}
                    className="flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                >
                    <Plus className="size-3.5" />
                    <span>创建{tab === "all" ? "" : KIND_LABEL[uploadKind]}</span>
                </button>
                <Tooltip title={`快捷上传本地图片到「${KIND_LABEL[uploadKind]}」`}>
                    <button
                        type="button"
                        onClick={() => uploadRef.current?.click()}
                        className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                    >
                        <Upload className="size-3.5" />
                    </button>
                </Tooltip>
                <input
                    ref={uploadRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                        const files = Array.from(event.target.files || []).filter(isImageFile);
                        if (files.length) onQuickUploadAssets(uploadKind, files);
                        event.target.value = "";
                    }}
                />
            </footer>
        </aside>
    );
}
