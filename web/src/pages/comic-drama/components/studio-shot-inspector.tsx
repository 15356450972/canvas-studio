import { useMemo, useRef, useState, type DragEvent } from "react";
import dayjs from "dayjs";
import { nanoid } from "nanoid";
import {
    ArrowLeft,
    ArrowRight,
    AtSign,
    Check,
    ChevronDown,
    Film,
    Image as ImageIcon,
    Link2,
    LoaderCircle,
    RefreshCw,
    Trash2,
    X,
} from "lucide-react";
import { App, Popover, Select, Tooltip } from "antd";

import { cn } from "@/lib/utils";
import { uploadImage } from "@/services/image-storage";
import {
    useComicDramaStore,
    type ComicDramaAsset,
    type ComicDramaProject,
    type ComicDramaShot,
    type ComicDramaVideoMedia,
} from "@/stores/use-comic-drama-store";
import { extractLastFrameFromVideo } from "../comic-drama-ai";
import { MentionTextarea, type MentionTextareaHandle } from "./mention-textarea";
import { DRAMA_ASSET_DRAG_MIME } from "./studio-reference-panel";

type StudioShotInspectorProps = {
    project: ComicDramaProject;
    shot: ComicDramaShot | null;
    prevShot: ComicDramaShot | null;
    shotIndex: number;
    totalShots: number;
    busy: boolean;
    generatingCount?: number;
    onUpdateShot: (patch: Partial<ComicDramaShot>) => void;
    onMoveShot: (direction: -1 | 1) => void;
    onDeleteShot: () => void;
    onSelectVideoVersion: (media: ComicDramaVideoMedia) => void;
    onDeleteVideoVersion: (media: ComicDramaVideoMedia) => void;
    onGenerateVideo: (count?: number) => void;
    onResumeVideo: () => void;
    onBindPrevTailFrame: (file: File) => void;
    onClearPrevTailFrame: () => void;
    onPreviewImage: (url: string, title: string) => void;
};

const DURATION_OPTIONS = ["4", "5", "6", "8", "10", "12", "15"].map((sec) => ({
    label: `${sec}s`,
    value: sec,
}));

function isImageFile(file: File) {
    return file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

export function StudioShotInspector({
    project,
    shot,
    prevShot,
    shotIndex,
    totalShots,
    busy,
    generatingCount = 0,
    onUpdateShot,
    onMoveShot,
    onDeleteShot,
    onSelectVideoVersion,
    onDeleteVideoVersion,
    onGenerateVideo,
    onResumeVideo,
    onBindPrevTailFrame,
    onClearPrevTailFrame,
    onPreviewImage,
}: StudioShotInspectorProps) {
    const { message } = App.useApp();
    const mutateProject = useComicDramaStore((state) => state.mutateProject);

    const mentionRef = useRef<MentionTextareaHandle>(null);
    const [extractingTail, setExtractingTail] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [versionsOpen, setVersionsOpen] = useState(false);

    const episodeCode = project.episodeCode || "EP01";
    const boundAssets = useMemo(() => {
        if (!shot) return [];
        return shot.assetIds
            .map((id) => project.assets.find((asset) => asset.id === id))
            .filter((asset): asset is ComicDramaAsset => Boolean(asset));
    }, [project.assets, shot]);

    if (!shot) {
        return (
            <section className="flex min-w-0 flex-1 flex-col items-center justify-center p-8 text-center text-xs text-muted-foreground">
                请先在下方片段轨道新增或选择一个镜头
            </section>
        );
    }

    const effectiveDuration = shot.durationSeconds || project.defaultSeconds || "6";
    const durationOptions = DURATION_OPTIONS.some((opt) => opt.value === effectiveDuration)
        ? DURATION_OPTIONS
        : [...DURATION_OPTIONS, { label: `${effectiveDuration}s`, value: effectiveDuration }];
    const includeRefs = shot.includeAssetRefs ?? true;
    const activeAssetRefCount = includeRefs ? boundAssets.filter((item) => Boolean(item.imageUrl)).length : 0;
    const totalRefCount = activeAssetRefCount + (shot.image?.url ? 1 : 0);
    const shotNo = String(shot.sequence).padStart(2, "0");
    const videoVersions = shot.videoHistory?.length ? shot.videoHistory : shot.video ? [shot.video] : [];
    const activeVersionIndex = shot.video
        ? Math.max(
              0,
              videoVersions.findIndex((item) => (item.id && item.id === shot.video?.id) || item.url === shot.video?.url),
          )
        : 0;

    const removeAssetRef = (assetId: string) => {
        onUpdateShot({ assetIds: shot.assetIds.filter((id) => id !== assetId) });
    };

    const addAssetRef = (assetId: string) => {
        if (shot.assetIds.includes(assetId)) return;
        onUpdateShot({ assetIds: [...shot.assetIds, assetId] });
    };

    const handleAttachFiles = async (files: File[]) => {
        const images = files.filter(isImageFile);
        if (!images.length) return;
        const createdAssets: ComicDramaAsset[] = [];
        try {
            for (const file of images) {
                const uploaded = await uploadImage(file);
                const cleanName =
                    file.name.replace(/\.[^.]+$/, "").replace(/[@\s]+/g, "").slice(0, 14) ||
                    `参考图${project.assets.length + createdAssets.length + 1}`;
                createdAssets.push({
                    id: nanoid(),
                    kind: "character",
                    name: cleanName,
                    description: "拖拽导入的参考图",
                    prompt: "",
                    status: "success",
                    imageUrl: uploaded.url,
                    storageKey: uploaded.storageKey,
                    publicUrl: uploaded.publicUrl,
                    width: uploaded.width,
                    height: uploaded.height,
                    mimeType: uploaded.mimeType,
                });
            }
            mutateProject(project.id, (current) => ({
                ...current,
                assets: [...current.assets, ...createdAssets],
                shots: current.shots.map((item) =>
                    item.id === shot.id ? { ...item, assetIds: Array.from(new Set([...item.assetIds, ...createdAssets.map((a) => a.id)])) } : item,
                ),
            }));
            mentionRef.current?.insertMentions(createdAssets.map((a) => a.name));
            message.success(`已添加 ${createdAssets.length} 张参考图并插入 @引用`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导入参考图失败");
        }
    };

    const handleDropPrompt = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        setDragOver(false);
        const draggedAssetId = event.dataTransfer?.getData(DRAMA_ASSET_DRAG_MIME);
        if (draggedAssetId) {
            const asset = project.assets.find((item) => item.id === draggedAssetId);
            if (asset) {
                addAssetRef(asset.id);
                mentionRef.current?.insertMentions([asset.name]);
            }
            return;
        }
        const files = Array.from(event.dataTransfer?.files || []);
        if (files.length) void handleAttachFiles(files);
    };

    const handleUsePrevLastFrame = async () => {
        if (!prevShot?.video?.url) {
            message.warning("上一镜头尚未生成视频，无法截取尾帧");
            return;
        }
        setExtractingTail(true);
        try {
            const file = await extractLastFrameFromVideo(prevShot.video.url, `${episodeCode}-shot${prevShot.sequence}-tail.png`);
            onBindPrevTailFrame(file);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "截取上一镜尾帧失败");
        } finally {
            setExtractingTail(false);
        }
    };

    return (
        <section className="flex min-w-0 flex-1 flex-col text-foreground">
            {/* 顶部片段标题与轻量化控制 */}
            <header className="flex items-center justify-between gap-3 px-6 pt-5 pb-3 select-none">
                <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
                    <h2 className="m-0 shrink-0 text-[19px] font-semibold tracking-tight text-foreground">
                        片段 <span className="font-mono">{shotNo}</span>
                    </h2>
                    <input
                        type="text"
                        value={shot.title}
                        onChange={(event) => onUpdateShot({ title: event.target.value })}
                        placeholder="添加镜头标题..."
                        className="min-w-[80px] max-w-[220px] rounded-md bg-transparent px-1.5 py-0.5 text-xs font-medium text-muted-foreground outline-none transition placeholder:text-muted-foreground/45 hover:bg-black/5 focus:bg-muted/60 focus:text-foreground dark:hover:bg-white/10"
                    />
                    <span className="hidden truncate text-xs text-muted-foreground/70 xl:inline">
                        输入 @ 引用资产{totalRefCount > 0 ? ` · 已选 ${totalRefCount} 张参考图` : ""}
                    </span>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
                    <Tooltip title="前移片段">
                        <button
                            type="button"
                            disabled={shotIndex <= 0}
                            onClick={() => onMoveShot(-1)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-black/5 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            <ArrowLeft className="size-3.5" />
                        </button>
                    </Tooltip>
                    <Tooltip title="后移片段">
                        <button
                            type="button"
                            disabled={shotIndex >= totalShots - 1}
                            onClick={() => onMoveShot(1)}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-black/5 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30 dark:hover:bg-white/10"
                        >
                            <ArrowRight className="size-3.5" />
                        </button>
                    </Tooltip>
                    <Tooltip title="删除本片段">
                        <button
                            type="button"
                            onClick={onDeleteShot}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-rose-500/10 hover:text-rose-500"
                        >
                            <Trash2 className="size-3.5" />
                        </button>
                    </Tooltip>
                </div>
            </header>

            {/* 分镜行：内联时长胶囊 + @引用 + 已绑定参考图标签 */}
            <div className="flex flex-wrap items-center gap-2 px-6 pb-2.5 select-none">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                    <span>分镜 {shot.sequence}</span>
                    <Select
                        size="small"
                        variant="borderless"
                        value={effectiveDuration}
                        onChange={(value) => onUpdateShot({ durationSeconds: value })}
                        options={durationOptions}
                        popupMatchSelectWidth={68}
                        className="rounded-md border border-border/80 bg-muted/45 font-mono text-xs [&_.ant-select-selector]:!h-6 [&_.ant-select-selector]:!px-1.5 [&_.ant-select-selection-item]:!text-xs [&_.ant-select-selection-item]:!leading-6"
                    />
                </div>

                <button
                    type="button"
                    onClick={() => mentionRef.current?.triggerMention()}
                    title="在光标处插入 @角色/场景"
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium text-primary transition hover:bg-accent"
                >
                    <AtSign className="size-3" />
                    <span>引用资产</span>
                </button>

                {boundAssets.map((asset) => {
                    const isChar = asset.kind === "character";
                    return (
                        <span
                            key={asset.id}
                            className={cn(
                                "inline-flex items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-2 text-[11px]",
                                isChar
                                    ? "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-200"
                                    : asset.kind === "scene"
                                      ? "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-200"
                                      : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-200",
                            )}
                        >
                            <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted">
                                {asset.imageUrl ? (
                                    <img src={asset.imageUrl} alt={asset.name} className="h-full w-full object-cover" />
                                ) : (
                                    <ImageIcon className="size-2.5 text-muted-foreground" />
                                )}
                            </span>
                            <button
                                type="button"
                                onClick={() => mentionRef.current?.insertMentions([asset.name])}
                                className="cursor-pointer font-medium hover:underline"
                                title="点击插入 @名称 到提示词"
                            >
                                {asset.name}
                            </button>
                            <button
                                type="button"
                                onClick={() => removeAssetRef(asset.id)}
                                className="cursor-pointer opacity-60 hover:opacity-100"
                                title="取消引用"
                            >
                                <X className="size-2.5" />
                            </button>
                        </span>
                    );
                })}
            </div>

            {/* 宽敞的纯提示词编辑区 */}
            <div
                onDragOver={(event) => {
                    event.preventDefault();
                    setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDropPrompt}
                className={cn(
                    "relative mx-3 flex min-h-0 flex-1 flex-col rounded-xl transition",
                    dragOver && "bg-accent/50 ring-2 ring-inset ring-primary/45",
                )}
            >
                <MentionTextarea
                    ref={mentionRef}
                    value={shot.videoPrompt}
                    onChange={(videoPrompt) => onUpdateShot({ videoPrompt })}
                    assets={project.assets}
                    boundAssetIds={shot.assetIds}
                    onMentionAsset={addAssetRef}
                    onPasteFiles={(files) => void handleAttachFiles(files)}
                    onSubmitShortcut={() => onGenerateVideo(1)}
                    placeholder={
                        "描述这个镜头的画面、人物动作与运镜。例如：深夜的雨巷，中景。@主角 撑伞转身看向镜头，霓虹倒映在积水中。\n\n• 输入 @ 引用左侧资产库的角色 / 场景 / 道具，或直接拖拽资产到此处\n• 支持直接粘贴或拖入本地参考图 · Ctrl/⌘ + Enter 快速生成"
                    }
                    className="studio-scrollbar px-3 py-2 text-[13.5px] leading-[1.8]"
                />

                {shot.videoError ? (
                    <div className="mx-3 mb-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed text-rose-600 dark:text-rose-300">
                        {shot.videoError}
                    </div>
                ) : null}
            </div>

            {/* 底部操作行：左侧轻量化尾帧衔接 + 右侧抽卡与生成主按钮 */}
            <footer className="flex flex-wrap items-center justify-between gap-2 px-6 py-3.5 select-none">
                {/* 上镜尾帧衔接 */}
                <div className="flex min-w-0 items-center gap-2 text-xs">
                    {shot.image?.url ? (
                        <div className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 py-1 pl-1.5 pr-1.5">
                            <button
                                type="button"
                                onClick={() => onPreviewImage(shot.image!.url, `${episodeCode}-片段${shotNo} 参考图`)}
                                className="flex cursor-pointer items-center gap-1.5 text-foreground hover:text-primary"
                            >
                                <img src={shot.image.url} alt="" className="size-5 shrink-0 rounded object-cover" />
                                <span className="text-[11.5px] font-medium">{shot.usePrevLastFrame ? "已附带尾帧" : "已附带分镜图"}</span>
                            </button>
                            <button
                                type="button"
                                onClick={onClearPrevTailFrame}
                                title="移除当前参考图"
                                className="inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/5 hover:text-rose-500 dark:hover:bg-white/10"
                            >
                                <X className="size-3" />
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            disabled={!prevShot?.video?.url || extractingTail}
                            onClick={() => void handleUsePrevLastFrame()}
                            title={
                                prevShot?.video?.url
                                    ? `截取上一镜 (${episodeCode}-片段${String(prevShot.sequence).padStart(2, "0")}) 尾帧作为衔接参考`
                                    : prevShot
                                      ? "上一镜头尚未生成视频"
                                      : "当前为第 1 个片段"
                            }
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/10"
                        >
                            {extractingTail ? <LoaderCircle className="size-3.5 animate-spin" /> : <Link2 className="size-3.5" />}
                            <span>衔接上镜尾帧</span>
                        </button>
                    )}
                </div>

                {/* 右侧：第几次出片切换 + 生成视频按钮 */}
                <div className="flex items-center gap-2">
                    {(() => {
                        const versionPopoverContent = (
                            <div className="w-[264px] select-none">
                                <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/70 pb-1.5">
                                    <span className="text-[11px] font-semibold text-foreground">
                                        片段 {shotNo} · 共 {videoVersions.length} 次出片
                                        {generatingCount > 0 ? `（+${generatingCount} 生成中）` : ""}
                                    </span>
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
                                                            <span className="text-[11px] font-semibold text-foreground">第 {idx + 1} 次</span>
                                                            {isCurrent ? (
                                                                <span className="inline-flex items-center gap-0.5 rounded bg-primary px-1 py-0.5 text-[9px] font-semibold leading-none text-primary-foreground">
                                                                    <Check className="size-2.5" />
                                                                    <span>当前</span>
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                        <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                                                            {[createdText, secText].filter(Boolean).join(" · ") || "点击切换预览"}
                                                        </div>
                                                    </div>

                                                    <button
                                                        type="button"
                                                        title={`删除第 ${idx + 1} 次`}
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
                                                    <div className="font-semibold">第 {videoVersions.length + idx + 1} 次</div>
                                                    <div className="text-[10px] opacity-80">正在生成中，完成后自动加入...</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );

                        if (videoVersions.length > 0 && videoVersions.length <= 4) {
                            return (
                                <div
                                    title="点击切换第几次生成的视频，点右侧箭头可预览缩略图或删除"
                                    className="inline-flex h-8 shrink-0 items-center rounded-lg bg-muted/60 p-0.5 text-[11px]"
                                >
                                    {videoVersions.map((media, idx) => {
                                        const active = idx === activeVersionIndex;
                                        return (
                                            <button
                                                key={media.id || `${media.url}-${idx}`}
                                                type="button"
                                                onClick={() => onSelectVideoVersion(media)}
                                                className={cn(
                                                    "h-full cursor-pointer rounded-md px-2 font-medium transition",
                                                    active
                                                        ? "bg-card text-foreground shadow-2xs"
                                                        : "text-muted-foreground hover:text-foreground",
                                                )}
                                            >
                                                第{idx + 1}次
                                            </button>
                                        );
                                    })}
                                    {generatingCount > 0 ? (
                                        <span className="inline-flex h-full items-center gap-1 px-1.5 font-mono text-[10.5px] text-primary">
                                            <LoaderCircle className="size-3 animate-spin" />
                                            {generatingCount > 1 ? <span>+{generatingCount}</span> : null}
                                        </span>
                                    ) : null}
                                    <Popover
                                        open={versionsOpen}
                                        onOpenChange={setVersionsOpen}
                                        trigger="click"
                                        placement="topRight"
                                        arrow={false}
                                        styles={{ container: { padding: 8 } }}
                                        content={versionPopoverContent}
                                    >
                                        <button
                                            type="button"
                                            title="展开全部版本缩略图与删除管理"
                                            className="inline-flex h-full w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:text-foreground"
                                        >
                                            <ChevronDown className={cn("size-3 transition-transform", versionsOpen && "rotate-180")} />
                                        </button>
                                    </Popover>
                                </div>
                            );
                        }

                        return (
                            <Popover
                                open={versionsOpen}
                                onOpenChange={(next) => {
                                    if (videoVersions.length === 0 && generatingCount === 0) return;
                                    setVersionsOpen(next);
                                }}
                                trigger="click"
                                placement="topRight"
                                arrow={false}
                                styles={{ container: { padding: 8 } }}
                                content={versionPopoverContent}
                            >
                                <button
                                    type="button"
                                    disabled={videoVersions.length === 0 && generatingCount === 0}
                                    title="切换本片段第几次生成的视频"
                                    className={cn(
                                        "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-muted/60 px-2.5 text-xs font-medium transition disabled:cursor-default disabled:opacity-50",
                                        versionsOpen || generatingCount > 0
                                            ? "bg-accent text-primary"
                                            : "text-foreground hover:bg-muted",
                                    )}
                                >
                                    {generatingCount > 0 ? <LoaderCircle className="size-3 animate-spin text-primary" /> : null}
                                    <span className="font-mono text-[11.5px]">
                                        {videoVersions.length > 0
                                            ? `第 ${activeVersionIndex + 1}/${videoVersions.length} 次`
                                            : generatingCount > 0
                                              ? "第 1 次生成中"
                                              : "暂无出片"}
                                    </span>
                                    {videoVersions.length > 0 ? (
                                        <ChevronDown className={cn("size-3 opacity-70 transition-transform", versionsOpen && "rotate-180")} />
                                    ) : null}
                                </button>
                            </Popover>
                        );
                    })()}

                    {shot.videoTask && shot.videoStatus !== "loading" && generatingCount === 0 && !shot.video?.url ? (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={onResumeVideo}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-white transition hover:bg-amber-600 disabled:opacity-45"
                        >
                            <RefreshCw className="size-3.5" />
                            <span>查询云端任务</span>
                        </button>
                    ) : null}

                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => onGenerateVideo(1)}
                        className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {generatingCount > 0 ? <LoaderCircle className="size-3.5 shrink-0 animate-spin" /> : <Film className="size-3.5 shrink-0" />}
                        <span>
                            {generatingCount > 0
                                ? `生成中(${generatingCount}) · 再抽一条`
                                : shot.video?.url
                                  ? "再抽一条"
                                  : "生成视频"}
                        </span>
                    </button>
                </div>
            </footer>
        </section>
    );
}
