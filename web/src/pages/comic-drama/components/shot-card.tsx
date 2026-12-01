import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { nanoid } from "nanoid";
import {
    ArrowDown,
    ArrowUp,
    AtSign,
    Check,
    Download,
    Expand,
    Film,
    GripVertical,
    Image as ImageIcon,
    ImagePlus,
    LoaderCircle,
    Play,
    RefreshCw,
    Trash2,
    Upload,
    Video,
    X,
} from "lucide-react";
import { App, Select, Tooltip } from "antd";
import { saveAs } from "file-saver";

import { CanvasImageSettingsPopover } from "@/components/canvas/canvas-image-settings-popover";
import { CanvasVideoSettingsPopover } from "@/components/canvas/canvas-video-settings-popover";
import { ModelPicker } from "@/components/model-picker";
import { cn } from "@/lib/utils";
import { canDragToDesktop, dragMediaOut, prepareDragOut } from "@/services/desktop-drag";
import { uploadImage } from "@/services/image-storage";
import { safeFileName } from "@/lib/canvas/canvas-export";
import { useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import {
    useComicDramaStore,
    type ComicDramaAsset,
    type ComicDramaImageMedia,
    type ComicDramaProject,
    type ComicDramaShot,
    type ComicDramaVideoMedia,
} from "@/stores/use-comic-drama-store";
import { MentionTextarea, type MentionTextareaHandle } from "./mention-textarea";

const DRAMA_IMAGE_DRAG_MIME = "application/x-miaowu-drama-image";

type DraggedDramaImage = {
    name: string;
    url: string;
    storageKey?: string;
    publicUrl?: string;
    width?: number;
    height?: number;
    mimeType?: string;
};

function isImageFile(file: File) {
    return file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

function normalizeDroppedImageName(rawName: string, existingNames: Set<string>, fallbackPrefix = "参考图") {
    const stripped = rawName
        .replace(/\.[^./\\]+$/, "")
        .replace(/[@\s，。！？、；：,.!?;:()（）[\]【】]+/g, "")
        .trim()
        .slice(0, 16);
    const base = stripped || fallbackPrefix;
    if (!existingNames.has(base.toLowerCase())) {
        existingNames.add(base.toLowerCase());
        return base;
    }
    let idx = 2;
    while (existingNames.has(`${base}${idx}`.toLowerCase())) idx += 1;
    const unique = `${base}${idx}`;
    existingNames.add(unique.toLowerCase());
    return unique;
}

type GalleryItem =
    | { key: string; kind: "image"; media: ComicDramaImageMedia; isPrimary: boolean; createdAt: string }
    | { key: string; kind: "video"; media: ComicDramaVideoMedia; isPrimary: boolean; createdAt: string };

type ShotRowProps = {
    project: ComicDramaProject;
    shot: ComicDramaShot;
    index: number;
    total: number;
    active?: boolean;
    busy: boolean;
    onFocus?: () => void;
    onUpdate: (patch: Partial<ComicDramaShot>) => void;
    onMove: (direction: -1 | 1) => void;
    onDelete: () => void;
    onGenerateImage: () => void;
    onUploadImage: (file: File) => void;
    onGenerateVideo: () => void;
    onResumeVideo: () => void;
    onPreviewImage: (url: string, title: string) => void;
    onPreviewVideo: (url: string, title: string) => void;
};

function mediaKey(media: { id?: string; storageKey?: string; url: string }) {
    return media.id || media.storageKey || media.url;
}

export function ShotCard({
    project,
    shot,
    index,
    total,
    active = false,
    busy,
    onFocus,
    onUpdate,
    onMove,
    onDelete,
    onGenerateImage,
    onUploadImage,
    onGenerateVideo,
    onResumeVideo,
    onPreviewImage,
    onPreviewVideo,
}: ShotRowProps) {
    const projectId = project.id;
    const assets = project.assets;
    const { message } = App.useApp();
    const effectiveConfig = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const mutateProject = useComicDramaStore((state) => state.mutateProject);
    const uploadRef = useRef<HTMLInputElement>(null);
    const mentionRef = useRef<MentionTextareaHandle>(null);
    const dragDepthRef = useRef(0);
    const [isDragOverPrompt, setIsDragOverPrompt] = useState(false);
    const [attachingDrop, setAttachingDrop] = useState(false);
    const [promptTab, setPromptTab] = useState<"image" | "video">("image");
    const [galleryFilter, setGalleryFilter] = useState<"all" | "image" | "video">("all");
    const [selectedKey, setSelectedKey] = useState<string>("");
    const seq = String(shot.sequence).padStart(2, "0");
    const desktopDrag = canDragToDesktop();

    const effectiveImageModel = shot.imageModel || project.imageModel || effectiveConfig.imageModel;
    const effectiveVideoModel = shot.videoModel || project.videoModel || effectiveConfig.videoModel;

    const shotImageSettingsConfig = useMemo<AiConfig>(
        () => ({
            ...effectiveConfig,
            size: shot.imageSize || shot.aspectRatio || project.imageSize || project.aspectRatio,
            quality: shot.imageQuality || project.imageQuality || effectiveConfig.quality || "auto",
            count: shot.imageCount || project.imageCount || "1",
            background: shot.imageBackground ?? project.imageBackground ?? "",
        }),
        [effectiveConfig, project.aspectRatio, project.imageBackground, project.imageCount, project.imageQuality, project.imageSize, shot.aspectRatio, shot.imageBackground, shot.imageCount, shot.imageQuality, shot.imageSize],
    );

    const shotVideoSettingsConfig = useMemo<AiConfig>(
        () => ({
            ...effectiveConfig,
            vquality: shot.resolution || project.resolution || effectiveConfig.vquality || "720",
            size: shot.videoSize || shot.aspectRatio || project.videoSize || project.aspectRatio,
            videoSeconds: shot.durationSeconds || project.defaultSeconds || effectiveConfig.videoSeconds || "6",
            videoMode: shot.videoMode || project.videoMode || effectiveConfig.videoMode || "frames",
        }),
        [effectiveConfig, project.aspectRatio, project.defaultSeconds, project.resolution, project.videoMode, project.videoSize, shot.aspectRatio, shot.durationSeconds, shot.resolution, shot.videoMode, shot.videoSize],
    );

    const handleShotImageConfigChange = (key: keyof AiConfig, value: string) => {
        if (key === "size") onUpdate({ imageSize: value });
        else if (key === "quality") onUpdate({ imageQuality: value });
        else if (key === "count") onUpdate({ imageCount: value });
        else if (key === "background") onUpdate({ imageBackground: value });
    };

    const handleShotVideoConfigChange = (key: keyof AiConfig, value: string) => {
        if (key === "vquality") onUpdate({ resolution: value });
        else if (key === "size") onUpdate({ videoSize: value });
        else if (key === "videoSeconds") onUpdate({ durationSeconds: value });
        else if (key === "videoMode") onUpdate({ videoMode: value });
    };

    const galleryItems = useMemo<GalleryItem[]>(() => {
        const primaryImgKey = shot.image ? mediaKey(shot.image) : "";
        const primaryVidKey = shot.video ? mediaKey(shot.video) : "";

        const images: ComicDramaImageMedia[] = [];
        const seenImg = new Set<string>();
        const pushImg = (item?: ComicDramaImageMedia) => {
            if (!item?.url) return;
            const k = mediaKey(item);
            if (seenImg.has(k)) return;
            seenImg.add(k);
            images.push(item);
        };
        (shot.imageHistory || []).forEach(pushImg);
        pushImg(shot.image);

        const videos: ComicDramaVideoMedia[] = [];
        const seenVid = new Set<string>();
        const pushVid = (item?: ComicDramaVideoMedia) => {
            if (!item?.url) return;
            const k = mediaKey(item);
            if (seenVid.has(k)) return;
            seenVid.add(k);
            videos.push(item);
        };
        (shot.videoHistory || []).forEach(pushVid);
        pushVid(shot.video);

        const combined: GalleryItem[] = [
            ...videos.map((media, idx) => ({
                key: `video:${mediaKey(media)}`,
                kind: "video" as const,
                media,
                isPrimary: mediaKey(media) === primaryVidKey,
                createdAt: media.createdAt || `2000-01-01T00:01:${String(idx).padStart(2, "0")}Z`,
            })),
            ...images.map((media, idx) => ({
                key: `image:${mediaKey(media)}`,
                kind: "image" as const,
                media,
                isPrimary: mediaKey(media) === primaryImgKey,
                createdAt: media.createdAt || `2000-01-01T00:00:${String(idx).padStart(2, "0")}Z`,
            })),
        ];

        return combined.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }, [shot.image, shot.imageHistory, shot.video, shot.videoHistory]);

    const filteredGallery = useMemo(
        () => (galleryFilter === "all" ? galleryItems : galleryItems.filter((item) => item.kind === galleryFilter)),
        [galleryFilter, galleryItems],
    );

    const prevCountRef = useRef(galleryItems.length);
    useEffect(() => {
        if (galleryItems.length > prevCountRef.current && galleryItems[0]) {
            setSelectedKey(galleryItems[0].key);
        }
        prevCountRef.current = galleryItems.length;
    }, [galleryItems]);

    const activePreview = useMemo(() => {
        if (selectedKey) {
            const matched = galleryItems.find((item) => item.key === selectedKey);
            if (matched) return matched;
        }
        return galleryItems.find((item) => item.kind === "video" && item.isPrimary) || galleryItems.find((item) => item.kind === "image" && item.isPrimary) || galleryItems[0] || null;
    }, [galleryItems, selectedKey]);

    const boundAssets = shot.assetIds
        .map((id) => assets.find((asset) => asset.id === id))
        .filter((asset): asset is ComicDramaAsset => Boolean(asset));

    const bindAssetId = (assetId: string) => {
        if (shot.assetIds.includes(assetId)) return;
        onUpdate({ assetIds: [...shot.assetIds, assetId] });
    };

    const unbindAssetId = (assetId: string) => {
        onUpdate({ assetIds: shot.assetIds.filter((id) => id !== assetId) });
    };

    const setAsPrimary = (item: GalleryItem) => {
        if (item.kind === "image") onUpdate({ image: item.media });
        else onUpdate({ video: item.media });
        setSelectedKey(item.key);
    };

    const removeGalleryItem = (item: GalleryItem) => {
        if (item.kind === "image") {
            const targetKey = mediaKey(item.media);
            const nextHistory = (shot.imageHistory || (shot.image ? [shot.image] : [])).filter((entry) => mediaKey(entry) !== targetKey);
            const nextPrimary = shot.image && mediaKey(shot.image) === targetKey ? nextHistory[nextHistory.length - 1] : shot.image;
            onUpdate({ imageHistory: nextHistory, image: nextPrimary });
        } else {
            const targetKey = mediaKey(item.media);
            const nextHistory = (shot.videoHistory || (shot.video ? [shot.video] : [])).filter((entry) => mediaKey(entry) !== targetKey);
            const nextPrimary = shot.video && mediaKey(shot.video) === targetKey ? nextHistory[nextHistory.length - 1] : shot.video;
            onUpdate({ videoHistory: nextHistory, video: nextPrimary });
        }
    };

    const downloadActive = () => {
        if (!activePreview) return;
        const ext = activePreview.kind === "video" ? "mp4" : "png";
        saveAs(activePreview.media.url, `${safeFileName(`${seq}-${shot.title || `镜头${shot.sequence}`}`)}.${ext}`);
    };

    const triggerShortcutGenerate = () => {
        if (busy) return;
        if (promptTab === "image") onGenerateImage();
        else onGenerateVideo();
    };

    const attachDroppedFiles = async (files: File[]) => {
        const imageFiles = files.filter(isImageFile);
        if (!imageFiles.length) return;
        setAttachingDrop(true);
        try {
            const uploadedItems = await Promise.all(
                imageFiles.map(async (file) => ({
                    rawName: file.name,
                    uploaded: await uploadImage(file),
                })),
            );
            const currentProject = useComicDramaStore.getState().projects.find((item) => item.id === projectId);
            const existingNames = new Set((currentProject?.assets || assets).map((item) => item.name.trim().toLowerCase()));
            const newAssets: ComicDramaAsset[] = uploadedItems.map(({ rawName, uploaded }) => ({
                id: nanoid(),
                kind: "character",
                name: normalizeDroppedImageName(rawName, existingNames, "参考图"),
                description: "",
                prompt: "",
                status: "success",
                imageUrl: uploaded.url,
                storageKey: uploaded.storageKey,
                publicUrl: uploaded.publicUrl,
                width: uploaded.width,
                height: uploaded.height,
                mimeType: uploaded.mimeType,
            }));
            mutateProject(projectId, (current) => ({
                ...current,
                assets: [...current.assets, ...newAssets],
                shots: current.shots.map((item) =>
                    item.id === shot.id
                        ? { ...item, assetIds: Array.from(new Set([...item.assetIds, ...newAssets.map((asset) => asset.id)])) }
                        : item,
                ),
            }));
            mentionRef.current?.insertMentions(newAssets.map((asset) => asset.name));
            message.success(`已添加 ${newAssets.map((asset) => `@${asset.name}`).join("、")} 作为参考`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "拖入参考图失败");
        } finally {
            setAttachingDrop(false);
        }
    };

    const attachDraggedDramaImage = (payload: DraggedDramaImage) => {
        const currentProject = useComicDramaStore.getState().projects.find((item) => item.id === projectId);
        const currentAssets = currentProject?.assets || assets;
        const matched = currentAssets.find(
            (asset) => (payload.storageKey && asset.storageKey === payload.storageKey) || (payload.url && asset.imageUrl === payload.url),
        );
        if (matched) {
            bindAssetId(matched.id);
            mentionRef.current?.insertMentions([matched.name]);
            message.success(`已引用 @${matched.name}`);
            return;
        }
        const existingNames = new Set(currentAssets.map((item) => item.name.trim().toLowerCase()));
        const created: ComicDramaAsset = {
            id: nanoid(),
            kind: "scene",
            name: normalizeDroppedImageName(payload.name, existingNames, "参考图"),
            description: "",
            prompt: "",
            status: "success",
            imageUrl: payload.url,
            storageKey: payload.storageKey,
            publicUrl: payload.publicUrl,
            width: payload.width,
            height: payload.height,
            mimeType: payload.mimeType,
        };
        mutateProject(projectId, (current) => ({
            ...current,
            assets: [...current.assets, created],
            shots: current.shots.map((item) =>
                item.id === shot.id ? { ...item, assetIds: Array.from(new Set([...item.assetIds, created.id])) } : item,
            ),
        }));
        mentionRef.current?.insertMentions([created.name]);
        message.success(`已添加 @${created.name} 作为参考`);
    };

    const canAcceptPromptDrop = (event: DragEvent) => {
        const types = Array.from(event.dataTransfer?.types || []);
        return types.includes("Files") || types.includes(DRAMA_IMAGE_DRAG_MIME);
    };

    const handlePromptDragEnter = (event: DragEvent) => {
        if (!canAcceptPromptDrop(event)) return;
        event.preventDefault();
        dragDepthRef.current += 1;
        setIsDragOverPrompt(true);
    };

    const handlePromptDragOver = (event: DragEvent) => {
        if (!canAcceptPromptDrop(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
    };

    const handlePromptDragLeave = (event: DragEvent) => {
        if (!canAcceptPromptDrop(event)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragOverPrompt(false);
    };

    const handlePromptDrop = (event: DragEvent) => {
        dragDepthRef.current = 0;
        setIsDragOverPrompt(false);
        const dramaRaw = event.dataTransfer?.getData(DRAMA_IMAGE_DRAG_MIME);
        if (dramaRaw) {
            event.preventDefault();
            try {
                const parsed = JSON.parse(dramaRaw) as DraggedDramaImage;
                if (parsed?.url) attachDraggedDramaImage(parsed);
            } catch {
                // ignore invalid drag payload
            }
            return;
        }
        const files = Array.from(event.dataTransfer?.files || []).filter(isImageFile);
        if (!files.length) return;
        event.preventDefault();
        void attachDroppedFiles(files);
    };

    const startDramaImageDrag = (event: DragEvent, media: ComicDramaImageMedia, suggestedName: string) => {
        const payload: DraggedDramaImage = {
            name: suggestedName,
            url: media.url,
            storageKey: media.storageKey,
            publicUrl: media.publicUrl,
            width: media.width,
            height: media.height,
            mimeType: media.mimeType,
        };
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData(DRAMA_IMAGE_DRAG_MIME, JSON.stringify(payload));
        event.dataTransfer.setData("text/plain", `@${suggestedName}`);
    };

    return (
        <article
            onMouseDown={onFocus}
            className={cn(
                // 占满外层半屏高（一屏展示 2 个镜头），滚轮上下顺滑切换
                "group/row grid h-full min-h-0 grid-cols-1 divide-y divide-border border-b border-border lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] lg:divide-x lg:divide-y-0",
                active ? "ring-1 ring-inset ring-primary/25" : "",
            )}
        >
            {/* ==================== 左栏（50%）：固定框提示词工位 ==================== */}
            <section
                onDragEnter={handlePromptDragEnter}
                onDragOver={handlePromptDragOver}
                onDragLeave={handlePromptDragLeave}
                onDrop={handlePromptDrop}
                className="relative flex min-h-0 flex-col bg-card"
            >
                {isDragOverPrompt || attachingDrop ? (
                    <div className="pointer-events-none absolute inset-2 z-40 flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-primary bg-card/90 text-xs font-medium text-primary backdrop-blur-xs">
                        {attachingDrop ? (
                            <>
                                <LoaderCircle className="size-5 animate-spin" />
                                <span>正在添加为 @参考图...</span>
                            </>
                        ) : (
                            <>
                                <ImagePlus className="size-5" />
                                <span>松开鼠标，直接作为 @参考图 插入提示词</span>
                            </>
                        )}
                    </div>
                ) : null}
                {/* 36px 基准线顶槽 */}
                <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/80 px-3.5">
                    <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400">镜 #{seq}</span>
                        <span className="h-3 w-px bg-border" />
                        <div className="inline-flex rounded-md bg-muted/90 p-0.5 text-xs">
                            <button
                                type="button"
                                onClick={() => setPromptTab("image")}
                                className={cn(
                                    "cursor-pointer rounded px-2.5 py-0.5 font-medium transition",
                                    promptTab === "image" ? "bg-card text-primary shadow-xs" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                图片提示词
                            </button>
                            <button
                                type="button"
                                onClick={() => setPromptTab("video")}
                                className={cn(
                                    "cursor-pointer rounded px-2.5 py-0.5 font-medium transition",
                                    promptTab === "video" ? "bg-card text-primary shadow-xs" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                视频提示词
                            </button>
                        </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => mentionRef.current?.triggerMention()}
                            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-border bg-background/70 px-2 text-[11px] font-medium text-primary transition hover:border-primary/50 hover:bg-accent"
                        >
                            <AtSign className="size-3" />
                            <span>引用角色</span>
                        </button>
                        <div className="flex items-center gap-0.5 opacity-35 transition group-hover/row:opacity-100">
                            <Tooltip title="上移镜头">
                                <button
                                    type="button"
                                    disabled={index === 0}
                                    onClick={() => onMove(-1)}
                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                                >
                                    <ArrowUp className="size-3.5" />
                                </button>
                            </Tooltip>
                            <Tooltip title="下移镜头">
                                <button
                                    type="button"
                                    disabled={index === total - 1}
                                    onClick={() => onMove(1)}
                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                                >
                                    <ArrowDown className="size-3.5" />
                                </button>
                            </Tooltip>
                            <Tooltip title="删除本镜">
                                <button
                                    type="button"
                                    onClick={onDelete}
                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                                >
                                    <Trash2 className="size-3.5" />
                                </button>
                            </Tooltip>
                        </div>
                    </div>
                </div>

                {/* 本镜参考条 */}
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border/60 bg-background/45 px-3.5 py-1.5">
                    <span className="text-[11px] font-medium text-muted-foreground">参考</span>
                    {boundAssets.map((asset) => (
                        <span
                            key={asset.id}
                            className="inline-flex items-center gap-1 rounded border border-border bg-card py-0.5 pl-1 pr-1.5 text-[11px] font-medium text-foreground"
                        >
                            <button
                                type="button"
                                onClick={() => asset.imageUrl && onPreviewImage(asset.imageUrl, `@${asset.name}`)}
                                className={cn("inline-flex items-center gap-1", asset.imageUrl ? "cursor-pointer hover:text-primary" : "cursor-default")}
                            >
                                {asset.imageUrl ? (
                                    <img src={asset.imageUrl} alt={asset.name} className="size-3.5 rounded object-cover" />
                                ) : (
                                    <span className="inline-block size-2 rounded-full bg-primary" />
                                )}
                                <span className="max-w-[90px] truncate">@{asset.name}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => unbindAssetId(asset.id)}
                                className="inline-flex cursor-pointer items-center justify-center text-muted-foreground hover:text-rose-500"
                            >
                                <X className="size-3" />
                            </button>
                        </span>
                    ))}
                    {assets.length > boundAssets.length ? (
                        <Select
                            size="small"
                            variant="borderless"
                            value={null}
                            placeholder="+ 绑定设定"
                            onChange={(id) => id && bindAssetId(id)}
                            options={assets
                                .filter((asset) => !shot.assetIds.includes(asset.id))
                                .map((asset) => ({
                                    value: asset.id,
                                    label: `${asset.kind === "character" ? "人物" : asset.kind === "scene" ? "场景" : "道具"} · ${asset.name}`,
                                }))}
                            className="w-24 text-xs"
                        />
                    ) : !boundAssets.length ? (
                        <span className="text-[11px] text-muted-foreground/75">输入 @ 或直接拖入图片作为参考</span>
                    ) : null}
                </div>

                {/* 固定高度提示词框（内部平滑滑动预览，支持直接拖入或粘贴图片转为 @参考） */}
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
                    <MentionTextarea
                        ref={mentionRef}
                        value={promptTab === "image" ? shot.imagePrompt : shot.videoPrompt}
                        onChange={(value) => onUpdate(promptTab === "image" ? { imagePrompt: value } : { videoPrompt: value })}
                        assets={assets}
                        onMentionAsset={bindAssetId}
                        onPasteFiles={(files) => void attachDroppedFiles(files)}
                        onSubmitShortcut={triggerShortcutGenerate}
                        className="!px-4 !py-3 !text-sm !leading-7"
                        placeholder={
                            promptTab === "image"
                                ? "输入本镜头画面提示词，键入 @ 或直接拖入图片作为参考（超出高度可滑动）..."
                                : "输入本镜头视频动态提示词，键入 @ 或直接拖入图片作为参考..."
                        }
                    />
                    {shot.imageError || shot.videoError ? (
                        <div className="shrink-0 border-t border-rose-200/70 bg-rose-50/70 px-3.5 py-1 text-[11px] text-rose-600 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-300">
                            {shot.imageError ? <span className="mr-3">出图失败：{shot.imageError}</span> : null}
                            {shot.videoError ? <span>出视频失败：{shot.videoError}</span> : null}
                        </div>
                    ) : null}
                </div>

                {/* 44px 单镜控制底槽（直接选模型、比例/画质/时长与上传图，紧邻生成按钮） */}
                <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-t border-border/80 bg-background/70 px-3">
                    <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Tooltip title={promptTab === "image" ? "本镜生图模型（切到视频提示词可切视频模型）" : "本镜视频模型（切到图片提示词可切生图模型）"}>
                            <div className="min-w-0">
                                {promptTab === "image" ? (
                                    <ModelPicker
                                        config={effectiveConfig}
                                        capability="image"
                                        value={effectiveImageModel}
                                        onChange={(imageModel) => onUpdate({ imageModel })}
                                        onMissingConfig={() => openConfigDialog(false, "channels")}
                                        placeholder="生图模型"
                                        className="h-7 w-[132px] min-w-0 rounded-md border-border bg-card px-2 text-[11px] shadow-none xl:w-[156px]"
                                    />
                                ) : (
                                    <ModelPicker
                                        config={effectiveConfig}
                                        capability="video"
                                        value={effectiveVideoModel}
                                        onChange={(videoModel) => onUpdate({ videoModel })}
                                        onMissingConfig={() => openConfigDialog(false, "channels")}
                                        placeholder="视频模型"
                                        className="h-7 w-[132px] min-w-0 rounded-md border-border bg-card px-2 text-[11px] shadow-none xl:w-[156px]"
                                    />
                                )}
                            </div>
                        </Tooltip>

                        {promptTab === "image" ? (
                            <CanvasImageSettingsPopover
                                config={shotImageSettingsConfig}
                                onConfigChange={handleShotImageConfigChange}
                                placement="topLeft"
                                buttonClassName="!h-7 !max-w-[160px] !justify-start !rounded-md !px-2 !text-[11px]"
                            />
                        ) : (
                            <CanvasVideoSettingsPopover
                                config={shotVideoSettingsConfig}
                                onConfigChange={handleShotVideoConfigChange}
                                placement="topLeft"
                                buttonClassName="!h-7 !max-w-[185px] !justify-start !rounded-md !px-2 !text-[11px]"
                            />
                        )}

                        <Tooltip title="上传本地图片到本镜">
                            <button
                                type="button"
                                onClick={() => uploadRef.current?.click()}
                                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-foreground transition hover:border-primary/50 hover:text-primary"
                            >
                                <Upload className="size-3" />
                                <span className="hidden xl:inline">上传图</span>
                            </button>
                        </Tooltip>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                        <button
                            type="button"
                            disabled={busy && shot.imageStatus !== "loading"}
                            onClick={onGenerateImage}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-primary/35 bg-card px-2.5 text-xs font-medium text-foreground transition hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {shot.imageStatus === "loading" ? <LoaderCircle className="size-3.5 animate-spin text-primary" /> : <ImagePlus className="size-3.5 text-primary" />}
                            <span>{shot.imageStatus === "loading" ? "绘图中..." : "生成图片"}</span>
                        </button>
                        <button
                            type="button"
                            disabled={busy && shot.videoStatus !== "loading"}
                            onClick={onGenerateVideo}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs shadow-teal-600/20 transition hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-55"
                        >
                            {shot.videoStatus === "loading" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Video className="size-3.5" />}
                            <span>{shot.videoStatus === "loading" ? "出片中..." : "生成视频"}</span>
                        </button>
                    </div>

                    <input
                        ref={uploadRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) onUploadImage(file);
                            event.target.value = "";
                        }}
                    />
                </div>
            </section>

            {/* ==================== 中栏（25%）：中性暗房监视器 ==================== */}
            <section className="flex min-h-0 flex-col bg-background/55">
                <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-card/70 px-3">
                    <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-foreground">主预览</span>
                        {activePreview ? (
                            <span
                                className={cn(
                                    "rounded px-1.5 py-0.5 text-[10px] font-medium",
                                    activePreview.isPrimary
                                        ? "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300"
                                        : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
                                )}
                            >
                                {activePreview.kind === "video" ? "视频" : "图片"}
                                {activePreview.isPrimary ? " · 采用中" : " · 候选"}
                            </span>
                        ) : (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">待生成</span>
                        )}
                    </div>

                    <div className="flex items-center gap-1">
                        {activePreview && !activePreview.isPrimary ? (
                            <button
                                type="button"
                                onClick={() => setAsPrimary(activePreview)}
                                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground"
                            >
                                <Check className="size-3" />
                                <span>采用</span>
                            </button>
                        ) : null}
                        {activePreview ? (
                            <Tooltip title="放大全屏预览">
                                <button
                                    type="button"
                                    onClick={() =>
                                        activePreview.kind === "video"
                                            ? onPreviewVideo(activePreview.media.url, `#${seq} ${shot.title}`)
                                            : onPreviewImage(activePreview.media.url, `#${seq} ${shot.title}`)
                                    }
                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                                >
                                    <Expand className="size-3.5" />
                                </button>
                            </Tooltip>
                        ) : null}
                    </div>
                </div>

                <div className="flex min-h-0 flex-1 items-center justify-center p-2.5">
                    <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-lg bg-[#131a19] ring-1 ring-black/10 dark:ring-white/10">
                        {activePreview?.kind === "video" ? (
                            <video
                                key={activePreview.key}
                                src={activePreview.media.url}
                                controls
                                playsInline
                                className="h-full w-full object-contain"
                                onDoubleClick={() => onPreviewVideo(activePreview.media.url, `#${seq} ${shot.title}`)}
                            />
                        ) : activePreview?.kind === "image" ? (
                            <img
                                key={activePreview.key}
                                src={activePreview.media.url}
                                alt={shot.title}
                                draggable
                                onDragStart={(event) => startDramaImageDrag(event, activePreview.media, `镜${seq}图`)}
                                className="h-full w-full cursor-pointer object-contain"
                                onClick={() => onPreviewImage(activePreview.media.url, `#${seq} ${shot.title}`)}
                            />
                        ) : shot.videoStatus === "loading" || shot.imageStatus === "loading" ? (
                            <div className="flex flex-col items-center gap-1.5 text-xs text-teal-300">
                                <LoaderCircle className="size-5 animate-spin" />
                                <span>{shot.videoStatus === "loading" ? "渲染视频中..." : "绘制首帧中..."}</span>
                            </div>
                        ) : (
                            <div className="flex flex-col items-center gap-1.5 px-4 text-center text-xs text-white/50">
                                <Play className="size-5 opacity-50" />
                                <span>图片 / 视频主预览</span>
                            </div>
                        )}
                    </div>
                </div>

                <div className="flex h-11 shrink-0 items-center justify-between gap-1.5 border-t border-border/80 bg-background/70 px-3 text-[11px]">
                    <span className="truncate text-muted-foreground">{activePreview ? (activePreview.kind === "video" ? "可双击放大" : "点击放大") : "等待出片"}</span>
                    <div className="flex items-center gap-1">
                        {shot.videoTask && shot.videoStatus !== "loading" ? (
                            <button
                                type="button"
                                onClick={onResumeVideo}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-foreground hover:border-primary/50 hover:text-primary"
                            >
                                <RefreshCw className="size-3" />
                                <span>续查</span>
                            </button>
                        ) : null}
                        {activePreview ? (
                            <button
                                type="button"
                                onClick={downloadActive}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-foreground hover:border-primary/50 hover:text-primary"
                            >
                                <Download className="size-3" />
                                <span>下载</span>
                            </button>
                        ) : null}
                        {activePreview?.kind === "video" && desktopDrag ? (
                            <Tooltip title="按住拖进剪映或访达">
                                <span
                                    draggable
                                    onMouseEnter={() => prepareDragOut(activePreview.media.url)}
                                    onDragStart={(event) => {
                                        event.preventDefault();
                                        void dragMediaOut(activePreview.media.url, `${safeFileName(`${seq}-${shot.title || `shot-${shot.sequence}`}`)}.mp4`);
                                    }}
                                    className="inline-flex h-7 cursor-grab items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-foreground hover:border-primary/50 hover:text-primary"
                                >
                                    <GripVertical className="size-3" />
                                    <span>拖剪映</span>
                                </span>
                            </Tooltip>
                        ) : null}
                    </div>
                </div>
            </section>

            {/* ==================== 右栏（25%）：2×N 印样选片灯箱（独立滑动） ==================== */}
            <section className="flex min-h-0 flex-col bg-background/80">
                <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-card/70 px-3">
                    <span className="text-xs font-semibold text-foreground">已生成 ({galleryItems.length})</span>
                    <div className="inline-flex rounded-md bg-muted/90 p-0.5 text-[11px]">
                        {(
                            [
                                { key: "all", label: "全部" },
                                { key: "image", label: "图" },
                                { key: "video", label: "视频" },
                            ] as const
                        ).map((tab) => (
                            <button
                                key={tab.key}
                                type="button"
                                onClick={() => setGalleryFilter(tab.key)}
                                className={cn(
                                    "cursor-pointer rounded px-2 py-0.5 transition",
                                    galleryFilter === tab.key ? "bg-card font-medium text-primary shadow-xs" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-2.5">
                    {filteredGallery.length || shot.imageStatus === "loading" || shot.videoStatus === "loading" ? (
                        <div className="grid grid-cols-2 gap-2">
                            {shot.videoStatus === "loading" ? (
                                <div className="flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-primary/50 bg-accent/40 text-[11px] text-primary">
                                    <LoaderCircle className="size-4 animate-spin" />
                                    <span>出视频中</span>
                                </div>
                            ) : null}
                            {shot.imageStatus === "loading" ? (
                                <div className="flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-primary/50 bg-accent/40 text-[11px] text-primary">
                                    <LoaderCircle className="size-4 animate-spin" />
                                    <span>出图中</span>
                                </div>
                            ) : null}

                            {filteredGallery.map((item) => {
                                const selected = activePreview?.key === item.key;
                                return (
                                    <div
                                        key={item.key}
                                        role="button"
                                        tabIndex={0}
                                        draggable={item.kind === "image"}
                                        onDragStart={(event) => {
                                            if (item.kind === "image") startDramaImageDrag(event, item.media, `镜${seq}图`);
                                        }}
                                        onClick={() => setSelectedKey(item.key)}
                                        onKeyDown={(event) => {
                                            if (event.key === "Enter" || event.key === " ") {
                                                event.preventDefault();
                                                setSelectedKey(item.key);
                                            }
                                        }}
                                        className={cn(
                                            "group/tile relative aspect-[4/3] cursor-pointer overflow-hidden rounded-lg border bg-[#141c1b] transition",
                                            selected ? "border-primary ring-2 ring-primary/30" : "border-border hover:border-primary/50",
                                        )}
                                    >
                                        {item.kind === "video" ? (
                                            <>
                                                <video src={item.media.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                                                <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
                                                    <span className="inline-flex size-6 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-xs">
                                                        <Play className="ml-0.5 size-3 fill-current" />
                                                    </span>
                                                </span>
                                            </>
                                        ) : (
                                            <img src={item.media.url} alt={shot.title} className="h-full w-full object-cover" />
                                        )}

                                        <div className="pointer-events-none absolute left-1 top-1 flex items-center gap-1">
                                            <span className="inline-flex items-center gap-0.5 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-medium text-white">
                                                {item.kind === "video" ? <Film className="size-2.5" /> : <ImageIcon className="size-2.5" />}
                                                {item.kind === "video" ? "视频" : "图"}
                                            </span>
                                            {item.isPrimary ? <span className="rounded bg-teal-500 px-1 py-0.5 text-[9px] font-semibold text-white">主</span> : null}
                                        </div>

                                        <div className="absolute right-1 top-1 flex items-center gap-0.5 opacity-0 transition group-hover/tile:opacity-100">
                                            {!item.isPrimary ? (
                                                <Tooltip title="设为采用">
                                                    <button
                                                        type="button"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            setAsPrimary(item);
                                                        }}
                                                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded bg-black/65 text-white hover:bg-primary"
                                                    >
                                                        <Check className="size-3" />
                                                    </button>
                                                </Tooltip>
                                            ) : null}
                                            <Tooltip title="移除">
                                                <button
                                                    type="button"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        removeGalleryItem(item);
                                                    }}
                                                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded bg-black/65 text-white hover:bg-rose-500"
                                                >
                                                    <X className="size-3" />
                                                </button>
                                            </Tooltip>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="flex h-full min-h-[120px] items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
                            2×N 候选结果区
                        </div>
                    )}
                </div>

                <div className="flex h-11 shrink-0 items-center justify-between border-t border-border/80 bg-background/70 px-3 text-[11px] text-muted-foreground">
                    <span>点击切主预览 · 悬停采用</span>
                    <span className="font-mono text-primary">2×N</span>
                </div>
            </section>
        </article>
    );
}
