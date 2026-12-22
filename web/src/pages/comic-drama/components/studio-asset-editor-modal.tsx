import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { App, Input, Modal, Popover, Segmented, Select, Tooltip } from "antd";
import {
    ArrowUp,
    ArrowLeftToLine,
    Check,
    AtSign,
    AudioWaveform,
    Expand,
    Image as ImageIcon,
    Layers,
    LoaderCircle,
    Plus,
    Trash2,
    Upload,
    X,
} from "lucide-react";
import { nanoid } from "nanoid";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasImageSettingsPopover } from "@/components/canvas/canvas-image-settings-popover";
import { ModelPicker } from "@/components/model-picker";
import { cn } from "@/lib/utils";
import { uploadMediaFile } from "@/services/file-storage";
import { uploadImage } from "@/services/image-storage";
import { useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import {
    type ComicDramaAsset,
    type ComicDramaAssetKind,
    type ComicDramaAssetVoiceMode,
    type ComicDramaEpisode,
    type ComicDramaProject,
} from "@/stores/use-comic-drama-store";
import type { ReferenceImage } from "@/types/image";
import { generateDramaAssetImage, generateDramaAssetVoice } from "../comic-drama-ai";

const KIND_COPY: Record<
    ComicDramaAssetKind,
    { createTitle: string; editTitle: string; nameLabel: string; namePlaceholder: string; promptPlaceholder: string; fallbackPrefix: string }
> = {
    character: {
        createTitle: "创建新形象",
        editTitle: "编辑形象",
        nameLabel: "形象名称",
        namePlaceholder: "输入新形象名称",
        promptPlaceholder: "描述这个角色的外貌、服装与气质，可输入 @ 引用已有资产...",
        fallbackPrefix: "新形象",
    },
    scene: {
        createTitle: "创建新场景",
        editTitle: "编辑场景",
        nameLabel: "场景名称",
        namePlaceholder: "输入新场景名称",
        promptPlaceholder: "描述这个场景的空间结构、光线与氛围，可输入 @ 引用已有资产...",
        fallbackPrefix: "新场景",
    },
    prop: {
        createTitle: "创建新道具",
        editTitle: "编辑道具",
        nameLabel: "道具名称",
        namePlaceholder: "输入新道具名称",
        promptPlaceholder: "描述这个道具的外形、材质与细节特征...",
        fallbackPrefix: "新道具",
    },
};

const MAX_REFERENCES = 6;

function imageReference(asset: ComicDramaAsset): ReferenceImage {
    return {
        id: nanoid(),
        name: asset.name,
        type: asset.mimeType || "image/png",
        dataUrl: asset.imageUrl!,
        url: asset.publicUrl || asset.imageUrl,
        publicUrl: asset.publicUrl,
        storageKey: asset.storageKey,
    };
}

function isImageFile(file: File) {
    return file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

function isAudioFile(file: File) {
    return file.type.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac|aac|webm)$/i.test(file.name);
}

type StudioAssetEditorModalProps = {
    open: boolean;
    project: ComicDramaProject;
    episodes: ComicDramaEpisode[];
    initialAsset?: ComicDramaAsset | null;
    referenceFiles?: File[];
    defaultKind?: ComicDramaAssetKind;
    onClose: () => void;
    onSave: (asset: ComicDramaAsset, isEdit: boolean) => void;
    onOpenInCanvas: (asset: ComicDramaAsset, isEdit: boolean) => void;
    onPreviewImage?: (url: string, title: string) => void;
};

export function StudioAssetEditorModal({
    open,
    project,
    episodes,
    initialAsset,
    referenceFiles,
    defaultKind = "character",
    onClose,
    onSave,
    onOpenInCanvas,
    onPreviewImage,
}: StudioAssetEditorModalProps) {
    const { message } = App.useApp();
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);

    const isEdit = Boolean(initialAsset);
    const imageEdit = referenceFiles !== undefined;
    const [readingRefs, setReadingRefs] = useState(false);
    const imageController = useRef<AbortController | null>(null);
    const [kind, setKind] = useState<ComicDramaAssetKind>(defaultKind);
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [prompt, setPrompt] = useState("");
    const [episodeIds, setEpisodeIds] = useState<string[]>([]);
    const [imageUrl, setImageUrl] = useState<string | undefined>();
    const [storageKey, setStorageKey] = useState<string | undefined>();
    const [publicUrl, setPublicUrl] = useState<string | undefined>();
    const [width, setWidth] = useState<number | undefined>();
    const [height, setHeight] = useState<number | undefined>();
    const [mimeType, setMimeType] = useState<string | undefined>();

    const [voiceMode, setVoiceMode] = useState<ComicDramaAssetVoiceMode>("text");
    const [voiceDescription, setVoiceDescription] = useState("");
    const [voiceAudioUrl, setVoiceAudioUrl] = useState<string | undefined>();
    const [voiceAudioStorageKey, setVoiceAudioStorageKey] = useState<string | undefined>();
    const [voiceAudioMimeType, setVoiceAudioMimeType] = useState<string | undefined>();
    const [voiceAudioName, setVoiceAudioName] = useState<string | undefined>();

    const [imageModel, setImageModel] = useState("");
    const [imageSize, setImageSize] = useState("");
    const [imageQuality, setImageQuality] = useState("");
    const [imageBackground, setImageBackground] = useState("");
    const [audioModel, setAudioModel] = useState("");
    const [extraRefs, setExtraRefs] = useState<ReferenceImage[]>([]);

    const [generatingImage, setGeneratingImage] = useState(false);
    const [generatingVoice, setGeneratingVoice] = useState(false);
    const [dragOverImage, setDragOverImage] = useState(false);
    const [mentionOpen, setMentionOpen] = useState(false);
    const [picker, setPicker] = useState<"image" | "refs" | null>(null);

    const sourceUploadRef = useRef<HTMLInputElement>(null);
    const extraRefUploadRef = useRef<HTMLInputElement>(null);
    const audioUploadRef = useRef<HTMLInputElement>(null);
    const promptRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (!open) return;
        if (initialAsset) {
            setKind(initialAsset.kind);
            setName(initialAsset.name);
            setDescription(initialAsset.description || "");
            setPrompt(initialAsset.prompt || "");
            setEpisodeIds(initialAsset.episodeIds || []);
            setImageUrl(imageEdit ? undefined : initialAsset.imageUrl);
            setStorageKey(initialAsset.storageKey);
            setPublicUrl(initialAsset.publicUrl);
            setWidth(initialAsset.width);
            setHeight(initialAsset.height);
            setMimeType(initialAsset.mimeType);
            setVoiceMode(initialAsset.voiceMode || (initialAsset.voiceAudioUrl ? "audio" : "text"));
            setVoiceDescription(initialAsset.voiceDescription || "");
            setVoiceAudioUrl(initialAsset.voiceAudioUrl);
            setVoiceAudioStorageKey(initialAsset.voiceAudioStorageKey);
            setVoiceAudioMimeType(initialAsset.voiceAudioMimeType);
            setVoiceAudioName(initialAsset.voiceAudioName);
        } else {
            setKind(defaultKind);
            setName("");
            setDescription("");
            setPrompt("");
            setEpisodeIds([]);
            setImageUrl(undefined);
            setStorageKey(undefined);
            setPublicUrl(undefined);
            setWidth(undefined);
            setHeight(undefined);
            setMimeType(undefined);
            setVoiceMode("text");
            setVoiceDescription("");
            setVoiceAudioUrl(undefined);
            setVoiceAudioStorageKey(undefined);
            setVoiceAudioMimeType(undefined);
            setVoiceAudioName(undefined);
        }
        setImageModel(project.imageModel || effectiveConfig.imageModel || "");
        setImageSize(project.imageSize || project.aspectRatio || effectiveConfig.size || "16:9");
        setImageQuality(project.imageQuality || effectiveConfig.quality || "auto");
        setImageBackground(project.imageBackground || "");
        setAudioModel(effectiveConfig.audioModel || "");
        const saved = initialAsset?.referenceImages ?? [];
        setExtraRefs(imageEdit && !referenceFiles?.length && initialAsset?.imageUrl && !initialAsset.referenceImages ? [imageReference(initialAsset)] : saved);
        setPicker(null);
        setReadingRefs(false);
        setDragOverImage(false);
        if (referenceFiles?.length) void handleAddExtraRefFiles(referenceFiles, saved);
        setGeneratingImage(false);
        setGeneratingVoice(false);
        setMentionOpen(false);
        return () => imageController.current?.abort();
    }, [open, initialAsset, referenceFiles, defaultKind, project.imageModel, project.imageSize, project.aspectRatio, project.imageQuality, project.imageBackground, effectiveConfig.imageModel, effectiveConfig.size, effectiveConfig.quality, effectiveConfig.audioModel]);

    const copy = KIND_COPY[kind];

    const imageSettingsConfig = useMemo<AiConfig>(
        () => ({
            ...effectiveConfig,
            model: imageModel || project.imageModel || effectiveConfig.imageModel || effectiveConfig.model,
            imageModel: imageModel || project.imageModel || effectiveConfig.imageModel || effectiveConfig.model,
            size: imageSize || project.imageSize || project.aspectRatio || effectiveConfig.size || "16:9",
            quality: imageQuality || project.imageQuality || effectiveConfig.quality || "auto",
            background: imageBackground,
            count: "1",
        }),
        [effectiveConfig, imageModel, project.imageModel, imageSize, project.imageSize, project.aspectRatio, imageQuality, project.imageQuality, imageBackground],
    );

    const mentionableAssets = useMemo(
        () => project.assets.filter((item) => item.id !== initialAsset?.id && Boolean(item.name.trim())),
        [project.assets, initialAsset?.id],
    );

    const projectImages = mentionableAssets.filter((item) => item.imageUrl);
    const episodeOptions = useMemo(
        () =>
            episodes.map((ep) => ({
                value: ep.id,
                label: `第 ${ep.number} 集 · ${ep.title}`,
            })),
        [episodes],
    );

    const buildDraftAsset = (): ComicDramaAsset => {
        const cleanedName = name.trim().replace(/@+/g, "") || `${copy.fallbackPrefix} ${project.assets.length + 1}`;
        return {
            id: initialAsset?.id || nanoid(),
            kind,
            name: cleanedName,
            description: description.trim(),
            prompt: prompt.trim(),
            episodeIds: episodeIds.length ? episodeIds : undefined,
            referenceImages: extraRefs.length || initialAsset?.referenceImages ? extraRefs : undefined,
            ...(kind === "character"
                ? {
                      voiceMode,
                      voiceDescription: voiceDescription.trim() || undefined,
                      voiceAudioUrl,
                      voiceAudioStorageKey,
                      voiceAudioMimeType,
                      voiceAudioName,
                  }
                : {}),
            status: imageUrl ? "success" : "idle",
            imageUrl,
            storageKey,
            publicUrl,
            width,
            height,
            mimeType,
        };
    };

    const handleUploadSourceImage = async (file: File) => {
        if (!isImageFile(file)) return message.warning("请选择图片文件");
        try {
            const uploaded = await uploadImage(file);
            setImageUrl(uploaded.url);
            setStorageKey(uploaded.storageKey);
            setPublicUrl(uploaded.publicUrl);
            setWidth(uploaded.width);
            setHeight(uploaded.height);
            setMimeType(uploaded.mimeType);
            if (!name.trim()) {
                const derived = file.name.replace(/\.[^.]+$/, "").replace(/[@\s]+/g, "").slice(0, 20);
                if (derived) setName(derived);
            }
            message.success("已选择设定图，保存后生效");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传源素材失败");
        }
    };

    async function handleAddExtraRefFiles(files: File[], base = extraRefs) {
        const images = files.filter(isImageFile);
        if (!images.length) return message.warning("请选择图片文件");
        const remaining = MAX_REFERENCES - base.length;
        if (images.length > remaining) message.warning("最多添加 6 张参考图，超出的图片未加入");
        if (remaining <= 0) return;
        const controller = new AbortController();
        imageController.current = controller;
        setReadingRefs(true);
        try {
            const added: ReferenceImage[] = [];
            for (const file of images.slice(0, remaining)) {
                const uploaded = await uploadImage(file, { signal: controller.signal });
                added.push({
                    id: nanoid(),
                    name: file.name,
                    type: uploaded.mimeType || file.type || "image/png",
                    dataUrl: uploaded.url,
                    url: uploaded.publicUrl || uploaded.url,
                    publicUrl: uploaded.publicUrl,
                    storageKey: uploaded.storageKey,
                });
            }
            if (!controller.signal.aborted) setExtraRefs([...base, ...added]);
        } catch (error) {
            if (!controller.signal.aborted) message.error(error instanceof Error ? error.message : "添加参考图失败");
        } finally {
            if (!controller.signal.aborted) setReadingRefs(false);
        }
    }

    const addReferences = (items: ReferenceImage[]) => {
        const seen = new Set(extraRefs.map((item) => item.storageKey || item.dataUrl));
        const next = [...extraRefs];
        for (const item of items) {
            const key = item.storageKey || item.dataUrl;
            if (seen.has(key)) continue;
            seen.add(key);
            next.push(item);
        }
        if (next.length === extraRefs.length) return message.info("这张图片已在参考图中");
        if (next.length > MAX_REFERENCES) message.warning("最多添加 6 张参考图，超出的图片未加入");
        setExtraRefs(next.slice(0, MAX_REFERENCES));
    };

    const pickReferences = (items: InsertAssetPayload[]) => {
        const refs = items.flatMap((item) => item.kind === "image" ? [{
            id: nanoid(), name: item.title, type: "image/png", dataUrl: item.dataUrl, storageKey: item.storageKey,
        }] : []);
        if (!refs.length) throw new Error("请选择图片素材");
        if (refs.length < items.length) message.info("已跳过非图片素材");
        addReferences(refs);
    };

    const handlePickFromLibrary = (payload: InsertAssetPayload) => {
        if (payload.kind !== "image") return message.warning("请选择图片类型素材");
        setImageUrl(payload.dataUrl);
        setStorageKey(payload.storageKey);
        setPublicUrl(undefined);
        setWidth(undefined);
        setHeight(undefined);
        setMimeType(undefined);
        if (!name.trim() && payload.title) setName(payload.title.replace(/@+/g, "").slice(0, 20));
        setPicker(null);
        message.success("已从我的素材加载");
    };

    const insertMention = (assetName: string) => {
        const token = `@${assetName} `;
        const el = promptRef.current;
        if (el) {
            const start = el.selectionStart ?? prompt.length;
            const end = el.selectionEnd ?? prompt.length;
            const next = `${prompt.slice(0, start)}${token}${prompt.slice(end)}`;
            setPrompt(next);
            requestAnimationFrame(() => {
                el.focus();
                const caret = start + token.length;
                el.setSelectionRange(caret, caret);
            });
        } else {
            setPrompt((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${token}`);
        }
        setMentionOpen(false);
    };

    const handleGenerateImage = async () => {
        if (generatingImage || readingRefs) return;
        if (imageEdit && !extraRefs.length) {
            message.warning("请先选择或拖入参考图");
            return;
        }
        const selectedModel = imageModel || project.imageModel || effectiveConfig.imageModel || effectiveConfig.model;
        if (!isAiConfigReady(effectiveConfig, selectedModel)) {
            message.warning("请先在「模型渠道」中配置可用的生图模型与密钥");
            openConfigDialog(false, "channels");
            return;
        }
        if (!prompt.trim() && !name.trim()) {
            message.warning("请先输入外貌描述或名称再生成");
            return;
        }
        const controller = new AbortController();
        imageController.current = controller;
        setGeneratingImage(true);
        try {
            const draft = buildDraftAsset();
            const sourceRef: ReferenceImage[] =
                imageUrl && !extraRefs.length
                    ? [
                          {
                              id: "source",
                              name: `${draft.name}.png`,
                              type: mimeType || "image/png",
                              dataUrl: imageUrl,
                              url: publicUrl || imageUrl,
                              publicUrl,
                              storageKey,
                          },
                      ]
                    : [];
            const references = extraRefs.length ? extraRefs : sourceRef;
            const uploaded = await generateDramaAssetImage(effectiveConfig, project, draft, controller.signal, {
                references,
                model: selectedModel,
                size: imageSize || undefined,
                quality: imageQuality || undefined,
                background: imageBackground || undefined,
            });
            if (controller.signal.aborted) return;
            setImageUrl(uploaded.url);
            setStorageKey(uploaded.storageKey);
            setPublicUrl(uploaded.publicUrl);
            setWidth(uploaded.width);
            setHeight(uploaded.height);
            setMimeType(uploaded.mimeType);
            message.success("设定图已生成，保存后用于分镜");
        } catch (error) {
            if (!controller.signal.aborted) message.error(error instanceof Error ? error.message : "生成设定图失败");
        } finally {
            if (!controller.signal.aborted) setGeneratingImage(false);
        }
    };

    const handleUploadAudio = async (file: File) => {
        if (!isAudioFile(file)) return message.warning("请选择音频文件（MP3 / WAV / M4A 等）");
        try {
            const uploaded = await uploadMediaFile(file, "audio");
            setVoiceAudioUrl(uploaded.url);
            setVoiceAudioStorageKey(uploaded.storageKey);
            setVoiceAudioMimeType(uploaded.mimeType);
            setVoiceAudioName(file.name);
            setVoiceMode("audio");
            message.success("已上传参考音色音频");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传音频失败");
        }
    };

    const handleGenerateVoice = async () => {
        if (generatingVoice) return;
        const selectedAudioModel = audioModel || effectiveConfig.audioModel || "";
        if (!selectedAudioModel || !isAiConfigReady(effectiveConfig, selectedAudioModel)) {
            message.warning("请先在「模型渠道」中配置可用的音频/TTS 模型与密钥");
            openConfigDialog(false, "channels");
            return;
        }
        setGeneratingVoice(true);
        try {
            const uploaded = await generateDramaAssetVoice(
                { ...effectiveConfig, audioModel: selectedAudioModel, model: selectedAudioModel },
                voiceDescription,
                name.trim() || copy.fallbackPrefix,
            );
            setVoiceAudioUrl(uploaded.url);
            setVoiceAudioStorageKey(uploaded.storageKey);
            setVoiceAudioMimeType(uploaded.mimeType);
            setVoiceAudioName(`${name.trim() || "角色"}-AI音色.mp3`);
            setVoiceMode("audio");
            message.success("AI 音色样本已生成");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "AI 生成音色失败");
        } finally {
            setGeneratingVoice(false);
        }
    };

    const handleImageDrop = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        setDragOverImage(false);
        if (generatingImage || readingRefs) return;
        if (imageEdit || event.dataTransfer.files.length > 1) return void handleAddExtraRefFiles(Array.from(event.dataTransfer.files));
        const file = Array.from(event.dataTransfer?.files || []).find(isImageFile);
        if (file) void handleUploadSourceImage(file);
    };

    const canSave = !generatingImage && !readingRefs && (imageEdit ? Boolean(imageUrl) : Boolean(name.trim() || imageUrl || prompt.trim()));
    const previewUrl = imageUrl || (imageEdit ? extraRefs[0]?.dataUrl : undefined);
    const generateLabel = imageEdit || imageUrl || extraRefs.length ? "图生图" : "文生图";

    const handleCommitSave = () => {
        if (!canSave) return message.warning("请至少填写名称、描述或上传源素材");
        onSave(buildDraftAsset(), isEdit);
        onClose();
    };

    const handleEditInCanvas = () => {
        onOpenInCanvas(buildDraftAsset(), isEdit);
        onClose();
    };

    return (
        <>
            <Modal
                open={open}
                onCancel={onClose}
                footer={null}
                centered
                width={900}
                destroyOnHidden
                title={
                    <div className="flex flex-wrap items-center gap-3 pr-8">
                        <span className="text-[15px] font-semibold text-foreground">{imageEdit ? `图生图 · ${initialAsset?.name}` : isEdit ? copy.editTitle : copy.createTitle}</span>
                        <Segmented
                            size="small"
                            value={kind}
                            onChange={(value) => setKind(value as ComicDramaAssetKind)}
                            options={[
                                { label: "人物", value: "character" },
                                { label: "场景", value: "scene" },
                                { label: "道具", value: "prop" },
                            ]}
                        />
                    </div>
                }
            >
                <div className="grid grid-cols-1 gap-5 pt-2 md:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]"
                    onPaste={(event) => {
                        const files = Array.from(event.clipboardData.files).filter(isImageFile);
                        if (!files.length) return;
                        event.preventDefault();
                        if (!readingRefs && !generatingImage) void handleAddExtraRefFiles(files);
                    }}>
                    {/* 左侧：源素材上传预览 + AI 形象生图输入区 */}
                    <div className="flex min-w-0 flex-col gap-3">
                        <div
                            onDragOver={(event) => {
                                event.preventDefault();
                                setDragOverImage(true);
                            }}
                            onDragLeave={() => setDragOverImage(false)}
                            onDrop={handleImageDrop}
                            onClick={() => {
                                if (!previewUrl && !generatingImage && !readingRefs) {
                                    (imageEdit ? extraRefUploadRef : sourceUploadRef).current?.click();
                                }
                            }}
                            className={cn(
                                "group relative flex h-[230px] w-full items-center justify-center overflow-hidden rounded-xl border transition",
                                dragOverImage
                                    ? "border-dashed border-primary bg-accent/60"
                                    : "border-border/75 bg-muted/50 hover:border-border",
                                !previewUrl && !generatingImage && !readingRefs && "cursor-pointer",
                            )}
                        >
                            {imageEdit && previewUrl && !generatingImage && !readingRefs ? (
                                <span className="absolute left-2 top-2 rounded-md bg-card/90 px-2 py-1 text-xs font-medium text-foreground">
                                    {imageUrl ? "生成结果" : "参考图预览"}
                                </span>
                            ) : null}
                            {generatingImage || readingRefs ? (
                                <div className="flex flex-col items-center gap-2 text-primary">
                                    <LoaderCircle className="size-6 animate-spin" />
                                    <span className="text-xs font-medium">{readingRefs ? "正在读取参考图..." : "正在生成设定图..."}</span>
                                </div>
                            ) : previewUrl ? (
                                <>
                                    <img
                                        src={previewUrl}
                                        alt={name || copy.fallbackPrefix}
                                        className="h-full w-full object-contain"
                                    />
                                    <div className="absolute right-2 top-2 flex items-center gap-1 rounded-lg bg-card/90 p-1 opacity-0 shadow-sm backdrop-blur-md transition group-hover:opacity-100">
                                        {onPreviewImage ? (
                                            <Tooltip title="放大预览">
                                                <button
                                                    type="button"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        onPreviewImage(previewUrl, name || copy.fallbackPrefix);
                                                    }}
                                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                                >
                                                    <Expand className="size-3.5" />
                                                </button>
                                            </Tooltip>
                                        ) : null}
                                        {!imageEdit && (
                                            <Tooltip title="替换设定图">
                                                <button type="button" onClick={() => sourceUploadRef.current?.click()}
                                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-accent">
                                                    <Upload className="size-3.5" />
                                                </button>
                                            </Tooltip>
                                        )}
                                        <Tooltip title="从我的素材选择">
                                            <button
                                                type="button"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    setPicker(imageEdit ? "refs" : "image");
                                                }}
                                                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                            >
                                                <Layers className="size-3.5" />
                                            </button>
                                        </Tooltip>
                                        <Tooltip title="移除图片">
                                            <button
                                                type="button"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    if (!imageUrl) return setExtraRefs((prev) => prev.slice(1));
                                                    setImageUrl(undefined);
                                                    setStorageKey(undefined);
                                                    setPublicUrl(undefined);
                                                }}
                                                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-rose-500 transition hover:bg-rose-500/10"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </Tooltip>
                                    </div>
                                </>
                            ) : (
                                <div className="flex flex-col items-center gap-2 text-muted-foreground">
                                    <Upload className="size-5 opacity-75" />
                                    <span className="text-xs font-medium text-foreground/80">{imageEdit ? "点击选择或拖入参考图" : "上传设定图"}</span>
                                    <button
                                        type="button"
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            setPicker(imageEdit ? "refs" : "image");
                                        }}
                                        className="mt-1 inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-primary transition hover:bg-accent"
                                    >
                                        <Layers className="size-3" />
                                        <span>从我的素材选择</span>
                                    </button>
                                </div>
                            )}
                            <input
                                ref={sourceUploadRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    if (file) void handleUploadSourceImage(file);
                                    event.target.value = "";
                                }}
                            />
                        </div>

                        {/* 左下：描述输入框 + 底部生图控制条 */}
                        <div className="flex min-h-[212px] flex-1 flex-col rounded-xl border border-border/80 bg-background/70 p-3">
                            <div
                                className="mb-2 rounded-lg border border-dashed border-border bg-muted/35 p-2"
                                onDragOver={(event) => event.preventDefault()}
                                onDrop={(event) => {
                                    event.preventDefault();
                                    if (!readingRefs && !generatingImage) void handleAddExtraRefFiles(Array.from(event.dataTransfer.files));
                                }}
                            >
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                    <span className="mr-auto font-medium text-foreground">生图参考 · {extraRefs.length}/{MAX_REFERENCES}</span>
                                    {imageEdit && initialAsset?.imageUrl && (
                                        <button disabled={readingRefs || generatingImage} onClick={() => addReferences([imageReference(initialAsset)])} className="cursor-pointer text-primary hover:underline">当前设定图</button>
                                    )}
                                    <Popover trigger="click" placement="bottomLeft" arrow={false} content={
                                        <div className="studio-scrollbar max-h-64 w-64 overflow-y-auto">
                                            {!projectImages.length && <p className="p-3 text-xs text-muted-foreground">其他资产还没有设定图</p>}
                                            {projectImages.map((item) => {
                                                const picked = extraRefs.find((ref) => (ref.storageKey || ref.dataUrl) === (item.storageKey || item.imageUrl));
                                                return (
                                                    <button key={item.id} type="button" aria-pressed={!!picked} disabled={readingRefs || generatingImage}
                                                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg p-2 text-left text-xs hover:bg-muted"
                                                        onClick={() => picked ? setExtraRefs(extraRefs.filter((ref) => ref !== picked)) : addReferences([imageReference(item)])}>
                                                        <img src={item.imageUrl} alt="" className="size-9 rounded-md bg-muted object-contain" />
                                                        <span className="truncate">{item.name}</span>
                                                        <span className="ml-auto text-muted-foreground">{item.kind === "character" ? "人物" : item.kind === "scene" ? "场景" : "道具"}</span>
                                                        {picked && <Check size={14} className="text-primary" />}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    }>
                                        <button disabled={readingRefs || generatingImage} className="cursor-pointer text-primary hover:underline">项目资产</button>
                                    </Popover>
                                    <button disabled={readingRefs || generatingImage} onClick={() => setPicker("refs")} className="cursor-pointer text-primary hover:underline">我的素材</button>
                                    <button disabled={readingRefs || generatingImage} onClick={() => extraRefUploadRef.current?.click()} className="cursor-pointer text-primary hover:underline">＋ 添加参考图</button>
                                </div>
                                {extraRefs.length ? (
                                    <div className="mt-2 flex flex-wrap gap-2">
                                        {extraRefs.map((ref, index) => (
                                            <div key={ref.id} className="group/ref relative size-12 rounded-lg border border-border bg-card">
                                                <button className="size-full cursor-zoom-in" title={ref.name} onClick={() => onPreviewImage?.(ref.dataUrl, ref.name)}>
                                                    <img src={ref.dataUrl} alt={ref.name} className="size-full rounded-lg object-contain" />
                                                </button>
                                                <span className="pointer-events-none absolute bottom-0 left-0 rounded bg-card/90 px-1 text-[10px]">{index+1}</span>
                                                {index > 0 && (
                                                    <button disabled={generatingImage || readingRefs} title="移到第一张"
                                                        onClick={() => setExtraRefs([ref, ...extraRefs.filter((item) => item.id !== ref.id)])}
                                                        className="absolute bottom-0 right-0 cursor-pointer rounded bg-card p-1 text-primary opacity-0 focus:opacity-100 group-hover/ref:opacity-100">
                                                        <ArrowLeftToLine size={12} />
                                                    </button>
                                                )}
                                                <button disabled={generatingImage || readingRefs} aria-label="移除参考图" title="移除参考图"
                                                    onClick={() => setExtraRefs(extraRefs.filter((item) => item.id !== ref.id))}
                                                    className="absolute -top-1 -right-1 cursor-pointer rounded-full bg-card p-0.5 text-muted-foreground shadow-sm hover:text-destructive">
                                                    <X size={12} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <p className="mt-1 text-[11px] text-muted-foreground">{!imageEdit && imageUrl ? "未另选参考图时，生图会使用上方设定图" : "可拖入或粘贴图片，参考图不会直接替换设定图"}</p>
                                )}
                            </div>

                            <textarea
                                ref={promptRef}
                                value={prompt}
                                onChange={(event) => setPrompt(event.target.value)}
                                onKeyDown={(event) => {
                                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                                        event.preventDefault();
                                        void handleGenerateImage();
                                    }
                                }}
                                placeholder={copy.promptPlaceholder}
                                className="studio-scrollbar min-h-[90px] w-full flex-1 resize-none bg-transparent text-[13px] leading-6 text-foreground outline-none placeholder:text-muted-foreground/65"
                            />

                            <div className="mt-2 flex items-center justify-between gap-1.5 pt-1">
                                <div className="flex min-w-0 flex-wrap items-center gap-0.5">
                                    <Tooltip title="添加参考图（图生图）">
                                        <button
                                            type="button"
                                            disabled={readingRefs || generatingImage}
                                            onClick={() => extraRefUploadRef.current?.click()}
                                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-foreground/80 transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                        >
                                            <Plus className="size-4" />
                                        </button>
                                    </Tooltip>

                                    <Popover
                                        open={mentionOpen}
                                        onOpenChange={setMentionOpen}
                                        trigger="click"
                                        placement="topLeft"
                                        arrow={false}
                                        content={
                                            <div className="w-[220px] space-y-1">
                                                <div className="px-1.5 pb-1 text-[11px] font-medium text-muted-foreground">引用已有资产</div>
                                                {mentionableAssets.length ? (
                                                    <div className="studio-scrollbar max-h-48 space-y-0.5 overflow-y-auto">
                                                        {mentionableAssets.map((item) => (
                                                            <button
                                                                key={item.id}
                                                                type="button"
                                                                onClick={() => insertMention(item.name)}
                                                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                                            >
                                                                <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded bg-muted">
                                                                    {item.imageUrl ? (
                                                                        <img src={item.imageUrl} alt={item.name} className="size-full object-cover" />
                                                                    ) : (
                                                                        <ImageIcon className="size-3.5 opacity-50" />
                                                                    )}
                                                                </span>
                                                                <span className="min-w-0 flex-1 truncate font-medium">@{item.name}</span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <div className="px-2 py-3 text-center text-xs text-muted-foreground">暂无可引用的其他资产</div>
                                                )}
                                            </div>
                                        }
                                    >
                                        <button
                                            type="button"
                                            title="输入 @ 引用已有资产"
                                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-foreground/80 transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                        >
                                            <AtSign className="size-3.5" />
                                        </button>
                                    </Popover>

                                    <ModelPicker
                                        config={effectiveConfig}
                                        capability="image"
                                        value={imageModel}
                                        onChange={setImageModel}
                                        onMissingConfig={() => openConfigDialog(false, "channels")}
                                        placeholder="生图模型"
                                        className="!h-8 !min-w-0 !max-w-[152px] !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                                    />

                                    <CanvasImageSettingsPopover
                                        config={imageSettingsConfig}
                                        compactSummary
                                        placement="topLeft"
                                        buttonClassName="!h-8 !max-w-[130px] !justify-start !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium hover:!bg-black/5 dark:hover:!bg-white/10"
                                        onConfigChange={(key, value) => {
                                            if (key === "size") setImageSize(value);
                                            else if (key === "quality") setImageQuality(value);
                                            else if (key === "background") setImageBackground(value);
                                        }}
                                        onMissingConfig={() => openConfigDialog(false, "channels")}
                                    />
                                </div>

                                <Tooltip title="AI 生成设定图 (⌘+Enter)">
                                    <button
                                        type="button"
                                        disabled={generatingImage || readingRefs || (!prompt.trim() && !name.trim()) || (imageEdit && !extraRefs.length)}
                                        onClick={() => void handleGenerateImage()}
                                        aria-label={generateLabel}
                                        className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
                                    >
                                        {generatingImage ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-3.5" />}
                                        {generateLabel}
                                    </button>
                                </Tooltip>
                            </div>
                            <input
                                ref={extraRefUploadRef}
                                type="file"
                                accept="image/*"
                                multiple
                                className="hidden"
                                onChange={(event) => {
                                    const files = Array.from(event.target.files || []);
                                    if (files.length) void handleAddExtraRefFiles(files);
                                    event.target.value = "";
                                }}
                            />
                        </div>
                    </div>

                    {/* 右侧：形象名称、出现集数、角色音色与底部操作 */}
                    <div className="flex min-w-0 flex-col gap-4">
                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-foreground">{copy.nameLabel}</label>
                            <Input
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                placeholder={copy.namePlaceholder}
                                maxLength={32}
                                className="!h-9 !rounded-lg"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-foreground">出现集数</label>
                            <Select
                                mode="multiple"
                                allowClear
                                value={episodeIds}
                                onChange={setEpisodeIds}
                                options={episodeOptions}
                                placeholder="选择剧集（不选则全剧通用）"
                                maxTagCount="responsive"
                                className="w-full"
                            />
                        </div>

                        {kind === "character" ? (
                            <div className="flex flex-1 flex-col gap-3">
                                <label className="block text-xs font-medium text-foreground">人物特征</label>
                                <Input.TextArea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} placeholder="外貌、发型、服装与辨识特征" />
                                <label className="block text-xs font-medium text-foreground">角色音色</label>

                                {/* 文本音色 */}
                                <div className="space-y-2">
                                    <Input.TextArea
                                        value={voiceDescription}
                                        onFocus={() => setVoiceMode("text")}
                                        onChange={(event) => {
                                            setVoiceDescription(event.target.value);
                                            setVoiceMode("text");
                                        }}
                                        rows={4}
                                        placeholder="请输入音色描述，例如：清冷低沉青年男声、语速平稳略带磁性..."
                                        className="!resize-none !rounded-lg !text-xs"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setVoiceMode("text")}
                                        className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground"
                                    >
                                        <span
                                            className={cn(
                                                "grid size-4 place-items-center rounded-full border transition",
                                                voiceMode === "text" ? "border-primary" : "border-border",
                                            )}
                                        >
                                            {voiceMode === "text" ? <span className="size-2 rounded-full bg-primary" /> : null}
                                        </span>
                                        <span>文本音色</span>
                                    </button>
                                </div>

                                {/* 音频音色 */}
                                <div className="space-y-2 pt-0.5">
                                    {voiceAudioUrl ? (
                                        <div className="space-y-2 rounded-lg border border-border/80 bg-muted/45 p-2.5">
                                            <div className="flex items-center justify-between gap-2 text-[11px]">
                                                <span className="truncate font-medium text-foreground">{voiceAudioName || "角色参考音频"}</span>
                                                <div className="flex shrink-0 items-center gap-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => audioUploadRef.current?.click()}
                                                        className="cursor-pointer rounded px-1.5 py-0.5 text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                                    >
                                                        替换
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={generatingVoice}
                                                        onClick={() => void handleGenerateVoice()}
                                                        className="cursor-pointer rounded px-1.5 py-0.5 text-primary transition hover:bg-accent disabled:opacity-45"
                                                    >
                                                        {generatingVoice ? "生成中..." : "重生成"}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setVoiceAudioUrl(undefined);
                                                            setVoiceAudioStorageKey(undefined);
                                                            setVoiceAudioMimeType(undefined);
                                                            setVoiceAudioName(undefined);
                                                            setVoiceMode("text");
                                                        }}
                                                        className="cursor-pointer rounded px-1 py-0.5 text-rose-500 transition hover:bg-rose-500/10"
                                                    >
                                                        移除
                                                    </button>
                                                </div>
                                            </div>
                                            <audio controls src={voiceAudioUrl} className="h-8 w-full" />
                                        </div>
                                    ) : (
                                        <div className="grid h-[58px] grid-cols-2 divide-x divide-border/75 overflow-hidden rounded-lg border border-border/75 bg-muted/45">
                                            <button
                                                type="button"
                                                onClick={() => audioUploadRef.current?.click()}
                                                className="flex cursor-pointer items-center justify-center gap-2 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                            >
                                                <Upload className="size-3.5 opacity-75" />
                                                <span>上传音频</span>
                                            </button>
                                            <button
                                                type="button"
                                                disabled={generatingVoice}
                                                onClick={() => void handleGenerateVoice()}
                                                className="flex cursor-pointer items-center justify-center gap-2 text-xs font-medium text-foreground transition hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/10"
                                            >
                                                {generatingVoice ? (
                                                    <LoaderCircle className="size-3.5 animate-spin text-primary" />
                                                ) : (
                                                    <AudioWaveform className="size-3.5 opacity-75" />
                                                )}
                                                <span>{generatingVoice ? "生成中..." : "AI 生成"}</span>
                                            </button>
                                        </div>
                                    )}

                                    <div className="flex items-center justify-between gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setVoiceMode("audio")}
                                            className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground"
                                        >
                                            <span
                                                className={cn(
                                                    "grid size-4 place-items-center rounded-full border transition",
                                                    voiceMode === "audio" ? "border-primary" : "border-border",
                                                )}
                                            >
                                                {voiceMode === "audio" ? <span className="size-2 rounded-full bg-primary" /> : null}
                                            </span>
                                            <span>音频音色</span>
                                        </button>

                                        <ModelPicker
                                            config={effectiveConfig}
                                            capability="audio"
                                            value={audioModel}
                                            onChange={setAudioModel}
                                            onMissingConfig={() => openConfigDialog(false, "channels")}
                                            placeholder="音频模型"
                                            className="!h-7 !min-w-0 !max-w-[148px] !rounded-md !border-0 !bg-transparent !px-1.5 !text-[11px] !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                                        />
                                    </div>

                                    <input
                                        ref={audioUploadRef}
                                        type="file"
                                        accept="audio/*"
                                        className="hidden"
                                        onChange={(event) => {
                                            const file = event.target.files?.[0];
                                            if (file) void handleUploadAudio(file);
                                            event.target.value = "";
                                        }}
                                    />
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-1 flex-col gap-1.5">
                                <label className="block text-xs font-medium text-foreground">设定特征备注</label>
                                <Input.TextArea
                                    value={description}
                                    onChange={(event) => setDescription(event.target.value)}
                                    rows={6}
                                    placeholder="补充简短特征标签、光线氛围、材质细节或剧情用途（可选）..."
                                    className="!resize-none !rounded-lg !text-xs"
                                />
                            </div>
                        )}

                        {/* 右下操作按钮：在画布中编辑 + 保存 */}
                        <div className="mt-auto flex flex-wrap items-center justify-end gap-2.5 pt-2">
                            {imageEdit && initialAsset && (
                                <button type="button" className="mr-auto cursor-pointer text-xs text-primary disabled:opacity-40"
                                    title="仅更新生图参考，保留原设定图与其他信息"
                                    disabled={generatingImage || readingRefs || (!extraRefs.length && !initialAsset.referenceImages?.length)}
                                    onClick={() => {
                                        onSave({ ...initialAsset, referenceImages: extraRefs }, true);
                                        onClose();
                                    }}>仅保存参考图</button>
                            )}
                            <button
                                type="button"
                                disabled={readingRefs || generatingImage || (imageEdit && !canSave)}
                                onClick={handleEditInCanvas}
                                className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-muted/55 px-4 text-xs font-medium text-foreground transition hover:bg-muted"
                            >
                                在画布中编辑
                            </button>
                            <button
                                type="button"
                                disabled={!canSave}
                                title={imageEdit && !imageUrl ? "请先点击图生图生成结果" : undefined}
                                onClick={handleCommitSave}
                                className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg bg-primary px-5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                {imageEdit ? "保存生成结果" : "保存"}
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>

            <AssetPickerModal
                open={open && Boolean(picker)}
                onInsert={handlePickFromLibrary}
                onInsertMany={picker === "refs" ? pickReferences : undefined}
                onClose={() => setPicker(null)}
            />
        </>
    );
}
