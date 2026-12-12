import { useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import {
    Camera,
    ChevronDown,
    Eye,
    FolderOpen,
    LoaderCircle,
    Pencil,
    Plus,
    RotateCcw,
    Search,
    Sparkles,
    Square,
    Trash2,
    Upload,
    X,
} from "lucide-react";
import { App, Button, Checkbox, Dropdown, Empty, Image, Input, Modal, Select, Tooltip } from "antd";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { ModelPicker } from "@/components/model-picker";
import { cn } from "@/lib/utils";
import { buildDefaultAssetPrompt } from "@/pages/comic-drama/comic-drama-ai";
import { uploadImage } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { VISUAL_STYLE_PRESETS, type ComicDramaAssetKind } from "@/stores/use-comic-drama-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import {
    useVideoReverseStore,
    type VideoReverseAsset,
    type VideoReverseImageMedia,
    type VideoReverseProject,
} from "@/stores/use-video-reverse-store";
import { generateReverseAssetReplacementImage } from "../video-reverse-helpers";
import { VideoFramePickerModal } from "./video-frame-picker-modal";

const KIND_META: Record<
    ComicDramaAssetKind,
    { label: string; addText: string; searchPlaceholder: string; newNamePlaceholder: string }
> = {
    character: {
        label: "角色",
        addText: "添加角色",
        searchPlaceholder: "搜索角色",
        newNamePlaceholder: "你的角色名称",
    },
    scene: {
        label: "场景",
        addText: "添加场景",
        searchPlaceholder: "搜索场景",
        newNamePlaceholder: "你的场景名称",
    },
    prop: {
        label: "道具",
        addText: "添加道具",
        searchPlaceholder: "搜索道具",
        newNamePlaceholder: "你的道具名称",
    },
};

const IMAGE_SIZE_OPTIONS = ["1:1", "3:4", "4:3", "9:16", "16:9"];
const BATCH_CONCURRENCY_KEY = "miaowu-drama:batch-concurrency";
const DEFAULT_BATCH_CONCURRENCY = 30;

function readBatchConcurrency() {
    if (typeof window === "undefined") return DEFAULT_BATCH_CONCURRENCY;
    const n = Number(localStorage.getItem(BATCH_CONCURRENCY_KEY));
    return Number.isInteger(n) && n >= 1 && n <= 50 ? n : DEFAULT_BATCH_CONCURRENCY;
}

async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    signal: AbortSignal,
    worker: (item: T) => Promise<void>,
) {
    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    let cursor = 0;
    await Promise.all(
        Array.from({ length: workerCount }, async () => {
            while (!signal.aborted) {
                const idx = cursor++;
                if (idx >= items.length) break;
                await worker(items[idx]);
            }
        }),
    );
}

type AssetReplaceStudioProps = {
    project: VideoReverseProject;
    activeEpisodeId?: string;
};

type UploadTarget = {
    assetId: string;
    side: "source" | "target";
};

type BatchGenerateScope = "current_pending" | "all_pending" | "current_all";

export function AssetReplaceStudio({ project, activeEpisodeId }: AssetReplaceStudioProps) {
    const { message, modal } = App.useApp();
    const config = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addGlobalAsset = useAssetStore((state) => state.addAsset);
    const addGlobalGroup = useAssetStore((state) => state.addGroup);

    const preferredImageModel = useVideoReverseStore((state) => state.preferredImageModel);
    const setPreferredImageModel = useVideoReverseStore((state) => state.setPreferredImageModel);
    const updateProject = useVideoReverseStore((state) => state.updateProject);
    const mutateProject = useVideoReverseStore((state) => state.mutateProject);

    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const uploadTargetRef = useRef<UploadTarget | null>(null);
    const batchAbortRef = useRef<AbortController | null>(null);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const [activeKind, setActiveKind] = useState<ComicDramaAssetKind>("character");
    const [episodeScope, setEpisodeScope] = useState<"all" | "current">("all");
    const [keyword, setKeyword] = useState("");
    const [editingNameId, setEditingNameId] = useState<string | null>(null);
    const [editingNameDraft, setEditingNameDraft] = useState("");
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);

    // 视频截帧弹窗
    const [framePickerAsset, setFramePickerAsset] = useState<VideoReverseAsset | null>(null);

    // 从素材库选图
    const [assetPickerTarget, setAssetPickerTarget] = useState<UploadTarget | null>(null);

    // 定制生图弹窗
    const [genAsset, setGenAsset] = useState<VideoReverseAsset | null>(null);
    const [genPrompt, setGenPrompt] = useState("");
    const [genUseSourceRef, setGenUseSourceRef] = useState(true);
    const [genModel, setGenModel] = useState("");
    const [genSize, setGenSize] = useState("1:1");

    // 一键批量生成弹窗与进度
    const [batchModalOpen, setBatchModalOpen] = useState(false);
    const [batchScope, setBatchScope] = useState<BatchGenerateScope>("current_pending");
    const [batchModel, setBatchModel] = useState("");
    const [batchSize, setBatchSize] = useState<string>("auto");
    const [batchUseSourceRef, setBatchUseSourceRef] = useState(false);
    const [batchStyleSuffix, setBatchStyleSuffix] = useState("");
    const [batchProgressText, setBatchProgressText] = useState("");

    // 添加 / 编辑描述词弹窗
    const [assetFormModal, setAssetFormModal] = useState<{
        mode: "create" | "edit";
        asset?: VideoReverseAsset;
        name: string;
        targetName: string;
        description: string;
        voiceDescription: string;
        prompt: string;
    } | null>(null);

    const counts = useMemo(
        () => ({
            character: project.assets.filter((a) => a.kind === "character").length,
            scene: project.assets.filter((a) => a.kind === "scene").length,
            prop: project.assets.filter((a) => a.kind === "prop").length,
        }),
        [project.assets],
    );

    const filteredAssets = useMemo(() => {
        const q = keyword.trim().toLowerCase();
        return project.assets.filter((asset) => {
            if (asset.kind !== activeKind) return false;
            if (episodeScope === "current" && activeEpisodeId && asset.episodeIds?.length) {
                if (!asset.episodeIds.includes(activeEpisodeId)) return false;
            }
            if (!q) return true;
            return [asset.name, asset.targetName, asset.description, asset.prompt]
                .filter(Boolean)
                .join(" ")
                .toLowerCase()
                .includes(q);
        });
    }, [activeEpisodeId, activeKind, episodeScope, keyword, project.assets]);

    const patchAsset = (assetId: string, updater: (asset: VideoReverseAsset) => VideoReverseAsset) => {
        mutateProject(project.id, (prev) => ({
            ...prev,
            assets: prev.assets.map((item) => (item.id === assetId ? updater(item) : item)),
        }));
    };

    const triggerLocalImageUpload = (target: UploadTarget) => {
        uploadTargetRef.current = target;
        fileInputRef.current?.click();
    };

    const handleFileInputChange = async (file: File) => {
        const target = uploadTargetRef.current;
        uploadTargetRef.current = null;
        if (!target) return;
        if (!file.type.startsWith("image/")) {
            message.warning("请选择图片文件");
            return;
        }
        try {
            const uploaded = await uploadImage(file);
            const media: VideoReverseImageMedia = {
                url: uploaded.url,
                storageKey: uploaded.storageKey,
                width: uploaded.width,
                height: uploaded.height,
                mimeType: uploaded.mimeType || file.type,
            };
            patchAsset(target.assetId, (prev) =>
                target.side === "source"
                    ? { ...prev, sourceImage: media }
                    : { ...prev, targetImage: media, targetStatus: "success", targetError: undefined },
            );
            message.success(target.side === "source" ? "已更新原片参考图" : "已上传替换新图");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传图片失败");
        }
    };

    const handlePickFromGlobalAssets = async (payload: InsertAssetPayload) => {
        const target = assetPickerTarget;
        setAssetPickerTarget(null);
        if (!target) return;
        if (payload.kind !== "image") {
            message.warning("请选择图片类型的素材");
            return;
        }
        try {
            const uploaded = payload.storageKey
                ? { url: payload.dataUrl, storageKey: payload.storageKey, width: 1024, height: 1024, mimeType: "image/png" }
                : await uploadImage(payload.dataUrl);
            const media: VideoReverseImageMedia = {
                url: uploaded.url,
                storageKey: uploaded.storageKey,
                width: uploaded.width,
                height: uploaded.height,
                mimeType: uploaded.mimeType,
            };
            patchAsset(target.assetId, (prev) =>
                target.side === "source"
                    ? { ...prev, sourceImage: media }
                    : {
                          ...prev,
                          targetImage: media,
                          targetStatus: "success",
                          targetError: undefined,
                          targetName: prev.targetName || payload.title || prev.targetName,
                      },
            );
            message.success(`已选取素材「${payload.title}」`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导入素材图片失败");
        }
    };

    const resolveAssetPrompt = (asset: VideoReverseAsset) =>
        asset.targetPrompt?.trim() ||
        asset.prompt.trim() ||
        buildDefaultAssetPrompt(asset.kind, asset.targetName?.trim() || asset.name, asset.description, project.visualStyle);

    const startGenerateAsset = (
        targetAsset: VideoReverseAsset,
        options: { prompt: string; model: string; size: string; useSourceReference: boolean; signal?: AbortSignal; silentToast?: boolean },
    ) => {
        const prompt = options.prompt.trim();
        patchAsset(targetAsset.id, (prev) => ({
            ...prev,
            targetPrompt: prompt,
            targetStatus: "loading",
            targetError: undefined,
        }));
        const latestProject = useVideoReverseStore.getState().projects.find((p) => p.id === project.id) || project;
        const latestAsset = latestProject.assets.find((a) => a.id === targetAsset.id) || targetAsset;

        return generateReverseAssetReplacementImage(config, latestProject, latestAsset, {
            prompt,
            model: options.model,
            size: options.size,
            useSourceReference: options.useSourceReference,
            signal: options.signal,
        })
            .then((media) => {
                patchAsset(targetAsset.id, (prev) => ({
                    ...prev,
                    targetImage: media,
                    targetStatus: "success",
                    targetError: undefined,
                }));
                if (!options.silentToast) {
                    message.success(`「${targetAsset.targetName?.trim() || targetAsset.name}」新图已生成`);
                }
            })
            .catch((error) => {
                if (options.signal?.aborted) {
                    patchAsset(targetAsset.id, (prev) => ({ ...prev, targetStatus: "idle" }));
                    throw error;
                }
                const detail = error instanceof Error ? error.message : "生图失败";
                patchAsset(targetAsset.id, (prev) => ({
                    ...prev,
                    targetStatus: "error",
                    targetError: detail,
                }));
                if (!options.silentToast) message.error(detail);
                throw error;
            });
    };

    const openGenerateModal = (asset: VideoReverseAsset) => {
        const defaultModel = project.imageModel || preferredImageModel || config.imageModel || config.model || "";
        const defaultSize = asset.kind === "scene" ? "16:9" : project.imageSize || "1:1";
        setGenAsset(asset);
        setGenPrompt(resolveAssetPrompt(asset));
        setGenUseSourceRef(Boolean(asset.sourceImage?.url));
        setGenModel(defaultModel);
        setGenSize(defaultSize);
    };

    const handleConfirmGenerate = () => {
        if (!genAsset) return;
        const targetAsset = genAsset;
        const model = genModel || project.imageModel || config.imageModel || config.model;
        if (!model) {
            message.warning("请先选择或配置生图模型");
            openConfigDialog(false, "channels");
            return;
        }
        setPreferredImageModel(model);
        updateProject(project.id, { imageModel: model, imageSize: genSize });
        setGenAsset(null);
        void startGenerateAsset(targetAsset, {
            prompt: genPrompt,
            model,
            size: genSize,
            useSourceReference: genUseSourceRef,
        }).catch(() => undefined);
    };

    const batchTargetsByScope = useMemo(() => {
        const currentPending = filteredAssets.filter((a) => !a.targetImage?.url && a.targetStatus !== "loading");
        const allPending = project.assets.filter((a) => !a.targetImage?.url && a.targetStatus !== "loading");
        const currentAll = filteredAssets.filter((a) => a.targetStatus !== "loading");
        return {
            current_pending: currentPending,
            all_pending: allPending,
            current_all: currentAll,
        };
    }, [filteredAssets, project.assets]);

    const openBatchGenerateModal = () => {
        const defaultModel = project.imageModel || preferredImageModel || config.imageModel || config.model || "";
        setBatchModel(defaultModel);
        setBatchSize("auto");
        setBatchUseSourceRef(false);
        setBatchScope(
            batchTargetsByScope.current_pending.length
                ? "current_pending"
                : batchTargetsByScope.all_pending.length
                  ? "all_pending"
                  : "current_all",
        );
        setBatchModalOpen(true);
    };

    const handleConfirmBatchGenerate = () => {
        const targets = batchTargetsByScope[batchScope];
        if (!targets.length) {
            message.info("当前所选范围内没有待生成的资产");
            return;
        }
        const model = batchModel || project.imageModel || config.imageModel || config.model;
        if (!model) {
            message.warning("请先选择或配置生图模型");
            openConfigDialog(false, "channels");
            return;
        }
        setPreferredImageModel(model);
        updateProject(project.id, {
            imageModel: model,
            ...(batchSize !== "auto" ? { imageSize: batchSize } : {}),
        });
        setBatchModalOpen(false);

        const controller = new AbortController();
        batchAbortRef.current = controller;
        const styleSuffix = batchStyleSuffix.trim();
        const concurrency = readBatchConcurrency();
        let done = 0;
        let failed = 0;
        let running = 0;

        const syncText = () => {
            if (mountedRef.current) setBatchProgressText(`${done + failed}/${targets.length} · 并发 ${running}`);
        };
        syncText();

        void runWithConcurrency(targets, concurrency, controller.signal, async (asset) => {
            running += 1;
            syncText();
            try {
                const basePrompt = resolveAssetPrompt(asset);
                const finalPrompt =
                    styleSuffix && !basePrompt.includes(styleSuffix)
                        ? [basePrompt, styleSuffix].filter(Boolean).join("，")
                        : basePrompt;
                const size =
                    batchSize !== "auto"
                        ? batchSize
                        : asset.kind === "scene"
                          ? "16:9"
                          : project.imageSize || "1:1";
                await startGenerateAsset(asset, {
                    prompt: finalPrompt,
                    model,
                    size,
                    useSourceReference: batchUseSourceRef && Boolean(asset.sourceImage?.url),
                    signal: controller.signal,
                    silentToast: true,
                });
                done += 1;
            } catch {
                if (!controller.signal.aborted) failed += 1;
            } finally {
                running -= 1;
                syncText();
            }
        }).finally(() => {
            if (batchAbortRef.current === controller) batchAbortRef.current = null;
            if (mountedRef.current) setBatchProgressText("");
            if (controller.signal.aborted) {
                message.info(`已停止批量生成（已完成 ${done} 项）`);
            } else {
                message.success(`一键生成完成：成功 ${done} 项${failed ? `，失败 ${failed} 项` : ""}`);
            }
        });
    };

    const handleSaveToGlobalAssets = (scope: "current_kind" | "all") => {
        const list = (scope === "current_kind" ? project.assets.filter((a) => a.kind === activeKind) : project.assets).filter(
            (a) => Boolean(a.targetImage?.url || a.sourceImage?.url),
        );
        if (!list.length) {
            message.warning("当前没有带图片的可保存资产，请先截帧、上传或生图");
            return;
        }
        const groupName = project.title.trim() || "视频反推资产";
        addGlobalGroup(groupName);
        let savedCount = 0;
        list.forEach((asset) => {
            const img = asset.targetImage || asset.sourceImage;
            if (!img?.url) return;
            const title = asset.targetName?.trim() || asset.name;
            addGlobalAsset({
                kind: "image",
                title,
                coverUrl: img.url,
                tags: [KIND_META[asset.kind].label, "视频反推"],
                group: groupName,
                source: project.title,
                note: asset.description || asset.targetPrompt || asset.prompt,
                data: {
                    dataUrl: img.url,
                    storageKey: img.storageKey,
                    width: img.width || 1024,
                    height: img.height || 1024,
                    bytes: 0,
                    mimeType: img.mimeType || "image/jpeg",
                },
            });
            savedCount += 1;
        });
        message.success(`已将 ${savedCount} 项资产保存到素材库「${groupName}」分组`);
    };

    const handleDeleteAsset = (asset: VideoReverseAsset) => {
        modal.confirm({
            title: `删除${KIND_META[asset.kind].label}「${asset.name}」`,
            content: "仅从此视频反推项目的资产替换表中移除，不影响原拉片镜头。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => {
                mutateProject(project.id, (prev) => ({
                    ...prev,
                    assets: prev.assets.filter((item) => item.id !== asset.id),
                }));
            },
        });
    };

    const openEditAssetModal = (asset: VideoReverseAsset) => {
        setAssetFormModal({
            mode: "edit",
            asset,
            name: asset.name,
            targetName: asset.targetName || "",
            description: asset.description,
            voiceDescription: asset.voiceDescription || "",
            prompt: resolveAssetPrompt(asset),
        });
    };

    const handleSaveAssetForm = (generateImmediately = false) => {
        if (!assetFormModal) return;
        const name = assetFormModal.name.trim();
        if (!name) return message.warning("请输入名称");
        const targetName = assetFormModal.targetName.trim() || undefined;
        const description = assetFormModal.description.trim();
        const voiceDescription = assetFormModal.voiceDescription.trim() || undefined;
        const editedPrompt = assetFormModal.prompt.trim();

        let savedAsset: VideoReverseAsset | null = null;
        if (assetFormModal.mode === "create") {
            const created: VideoReverseAsset = {
                id: nanoid(),
                kind: activeKind,
                name,
                targetName,
                description,
                voiceDescription: activeKind === "character" ? voiceDescription : undefined,
                prompt: editedPrompt,
                targetPrompt: editedPrompt || undefined,
                episodeIds: activeEpisodeId ? [activeEpisodeId] : undefined,
                targetStatus: "idle",
            };
            savedAsset = created;
            mutateProject(project.id, (prev) => ({
                ...prev,
                assets: [...prev.assets, created],
            }));
            message.success(`已添加${KIND_META[activeKind].label}「${name}」`);
        } else if (assetFormModal.asset) {
            const targetId = assetFormModal.asset.id;
            savedAsset = {
                ...assetFormModal.asset,
                name,
                targetName,
                description,
                voiceDescription: assetFormModal.asset.kind === "character" ? voiceDescription : undefined,
                targetPrompt: editedPrompt || undefined,
            };
            patchAsset(targetId, (prev) => ({
                ...prev,
                name,
                targetName,
                description,
                voiceDescription: prev.kind === "character" ? voiceDescription : undefined,
                targetPrompt: editedPrompt || undefined,
            }));
            message.success("已保存描述词与设定");
        }
        setAssetFormModal(null);

        if (generateImmediately && savedAsset) {
            const model = project.imageModel || preferredImageModel || config.imageModel || config.model;
            if (!model) {
                message.warning("请先选择或配置生图模型");
                openConfigDialog(false, "channels");
                return;
            }
            const size = savedAsset.kind === "scene" ? "16:9" : project.imageSize || "1:1";
            void startGenerateAsset(savedAsset, {
                prompt: editedPrompt || resolveAssetPrompt(savedAsset),
                model,
                size,
                useSourceReference: false,
            }).catch(() => undefined);
        }
    };

    const commitInlineTargetName = (assetId: string) => {
        const next = editingNameDraft.trim();
        patchAsset(assetId, (prev) => ({ ...prev, targetName: next || undefined }));
        setEditingNameId(null);
    };

    const meta = KIND_META[activeKind];

    return (
        <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-4 px-5 py-4">
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleFileInputChange(file);
                }}
            />

            {/* 顶部切换栏（对齐截图布局：左侧 角色/场景/道具，右侧 存为资产 / + 添加 / 搜索） */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-1">
                        {(["character", "scene", "prop"] as ComicDramaAssetKind[]).map((kind) => {
                            const active = activeKind === kind;
                            return (
                                <button
                                    key={kind}
                                    type="button"
                                    onClick={() => setActiveKind(kind)}
                                    className={cn(
                                        "cursor-pointer rounded-lg px-3 py-1.5 text-sm transition",
                                        active
                                            ? "bg-accent font-semibold text-primary"
                                            : "font-medium text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                                    )}
                                >
                                    {KIND_META[kind].label} ({counts[kind]})
                                </button>
                            );
                        })}
                    </div>

                    {project.episodes.length > 1 && activeEpisodeId ? (
                        <div className="inline-flex items-center rounded-lg border border-border/80 bg-card/80 p-0.5 text-xs">
                            <button
                                type="button"
                                onClick={() => setEpisodeScope("all")}
                                className={cn(
                                    "cursor-pointer rounded-md px-2.5 py-1 transition",
                                    episodeScope === "all" ? "bg-accent font-medium text-primary" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                全剧共享
                            </button>
                            <button
                                type="button"
                                onClick={() => setEpisodeScope("current")}
                                className={cn(
                                    "cursor-pointer rounded-md px-2.5 py-1 transition",
                                    episodeScope === "current" ? "bg-accent font-medium text-primary" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                仅当前集
                            </button>
                        </div>
                    ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {batchProgressText ? (
                        <div className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-xs font-medium text-primary">
                            <LoaderCircle className="size-3.5 animate-spin" />
                            <span className="font-mono">{batchProgressText}</span>
                            <button
                                type="button"
                                onClick={() => batchAbortRef.current?.abort()}
                                className="ml-0.5 inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-400"
                            >
                                <Square className="size-2.5 fill-current" />
                                <span>停止</span>
                            </button>
                        </div>
                    ) : (
                        <Button
                            type="primary"
                            size="small"
                            disabled={!project.assets.length}
                            className="!h-8 !rounded-lg !px-3"
                            icon={<Sparkles className="size-3.5" />}
                            onClick={openBatchGenerateModal}
                        >
                            一键生成
                            {batchTargetsByScope.current_pending.length
                                ? ` (${batchTargetsByScope.current_pending.length})`
                                : ""}
                        </Button>
                    )}

                    <Dropdown
                        menu={{
                            items: [
                                {
                                    key: "kind",
                                    label: `保存当前「${meta.label}」图片到素材库`,
                                    onClick: () => handleSaveToGlobalAssets("current_kind"),
                                },
                                {
                                    key: "all",
                                    label: "保存全剧全部角色/场景/道具到素材库",
                                    onClick: () => handleSaveToGlobalAssets("all"),
                                },
                            ],
                        }}
                    >
                        <Button size="small" className="!h-8 !rounded-lg !px-3" icon={<FolderOpen className="size-3.5" />}>
                            <span className="inline-flex items-center gap-1">
                                存为资产
                                <ChevronDown className="size-3 opacity-70" />
                            </span>
                        </Button>
                    </Dropdown>

                    <Button
                        size="small"
                        className="!h-8 !rounded-lg !px-3"
                        icon={<Plus className="size-3.5" />}
                        onClick={() =>
                            setAssetFormModal({
                                mode: "create",
                                name: "",
                                targetName: "",
                                description: "",
                                voiceDescription: "",
                                prompt: "",
                            })
                        }
                    >
                        {meta.addText}
                    </Button>

                    <Input
                        size="small"
                        allowClear
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        prefix={<Search className="size-3.5 text-muted-foreground" />}
                        placeholder={meta.searchPlaceholder}
                        className="!h-8 !w-44 !rounded-lg"
                    />
                </div>
            </div>

            {/* 4 列「旧 → 新」映射替换卡网格 */}
            {filteredAssets.length ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {filteredAssets.map((asset, index) => {
                        const isEditingName = editingNameId === asset.id;
                        const isGenerating = asset.targetStatus === "loading";
                        return (
                            <div
                                key={asset.id}
                                className="group/card flex flex-col rounded-2xl border border-border/80 bg-card/95 p-3 transition hover:border-primary/40"
                            >
                                {/* 卡片标题行 */}
                                <div className="mb-2.5 flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-medium text-muted-foreground">
                                            {meta.label} {index + 1}
                                        </span>
                                        {asset.targetName?.trim() || asset.targetImage?.url ? (
                                            <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                                已定制
                                            </span>
                                        ) : null}
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <button
                                            type="button"
                                            title={`编辑${meta.label}描述词与生图提示词`}
                                            onClick={() => openEditAssetModal(asset)}
                                            className={cn(
                                                "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                                                asset.targetPrompt?.trim() ? "font-medium text-primary" : "text-muted-foreground",
                                            )}
                                        >
                                            <Pencil className="size-3" />
                                            <span>描述词</span>
                                        </button>
                                        <button
                                            type="button"
                                            title={`删除${meta.label}`}
                                            onClick={() => handleDeleteAsset(asset)}
                                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
                                        >
                                            <X className="size-3.5" />
                                        </button>
                                    </div>
                                </div>

                                {/* 左右双栏「旧 → 新」核心区域 */}
                                <div className="relative grid grid-cols-2 gap-2">
                                    {/* 中央悬浮「旧 → 新」胶囊 */}
                                    <span className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-border bg-card/95 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-foreground shadow-sm backdrop-blur-sm">
                                        旧 → 新
                                    </span>

                                    {/* 左侧：原片旧资产 */}
                                    <div className="group/old relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-xl border border-border/70 bg-muted/55">
                                        {asset.sourceImage?.url ? (
                                            <>
                                                <img
                                                    src={asset.sourceImage.url}
                                                    alt={asset.name}
                                                    className="absolute inset-0 size-full object-cover"
                                                />
                                                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />
                                                {/* 悬停顶部更换原图操作 */}
                                                <div className="relative z-10 flex items-center justify-between gap-1 p-1.5 opacity-0 transition group-hover/old:opacity-100">
                                                    <div className="flex items-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => triggerLocalImageUpload({ assetId: asset.id, side: "source" })}
                                                            className="cursor-pointer rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white backdrop-blur-sm hover:bg-primary"
                                                        >
                                                            上传
                                                        </button>
                                                        {project.episodes.some((ep) => ep.video.url) ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => setFramePickerAsset(asset)}
                                                                className="cursor-pointer rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white backdrop-blur-sm hover:bg-primary"
                                                            >
                                                                截帧
                                                            </button>
                                                        ) : null}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        title="放大查看"
                                                        onClick={() => setPreviewUrl(asset.sourceImage!.url)}
                                                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded bg-black/65 text-white backdrop-blur-sm hover:bg-primary"
                                                    >
                                                        <Eye className="size-3" />
                                                    </button>
                                                </div>
                                            </>
                                        ) : (
                                            <div className="flex flex-1 flex-col items-center justify-center px-2 pt-7 text-center">
                                                <span className="text-[11px] text-muted-foreground">识别有误差，可以选择</span>
                                                <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                                                    <button
                                                        type="button"
                                                        onClick={() => triggerLocalImageUpload({ assetId: asset.id, side: "source" })}
                                                        className="cursor-pointer font-medium text-foreground underline decoration-border underline-offset-2 hover:text-primary"
                                                    >
                                                        上传
                                                    </button>
                                                    <span className="text-[11px] text-muted-foreground">或</span>
                                                    <button
                                                        type="button"
                                                        disabled={!project.episodes.some((ep) => ep.video.url)}
                                                        onClick={() => setFramePickerAsset(asset)}
                                                        className="cursor-pointer font-medium text-foreground underline decoration-border underline-offset-2 hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
                                                    >
                                                        视频截帧
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        {/* 左下角：原名 + 特征描述（点击可编辑描述词） */}
                                        <button
                                            type="button"
                                            title="点击修改角色特征与生图描述词"
                                            onClick={() => openEditAssetModal(asset)}
                                            className={cn(
                                                "group/desc relative z-10 mt-auto w-full cursor-pointer p-2.5 text-left transition",
                                                asset.sourceImage?.url ? "text-white" : "text-foreground",
                                            )}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span className="truncate text-xs font-semibold">{asset.name}</span>
                                                <Pencil className="size-3 shrink-0 opacity-0 transition group-hover/desc:opacity-90" />
                                            </div>
                                            <p
                                                className={cn(
                                                    "mt-0.5 line-clamp-2 text-[11px] leading-4",
                                                    asset.sourceImage?.url ? "text-white/80" : "text-muted-foreground",
                                                )}
                                            >
                                                {asset.description || "点击补充外貌/环境描述..."}
                                            </p>
                                        </button>
                                    </div>

                                    {/* 右侧：定制新资产 */}
                                    <div className="group/new relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-xl border border-border/70 bg-muted/35">
                                        {isGenerating ? (
                                            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-2 text-center">
                                                <LoaderCircle className="size-5 animate-spin text-primary" />
                                                <span className="text-[11px] text-muted-foreground">正在生图...</span>
                                            </div>
                                        ) : asset.targetImage?.url ? (
                                            <>
                                                <img
                                                    src={asset.targetImage.url}
                                                    alt={asset.targetName || asset.name}
                                                    className="absolute inset-0 size-full object-cover"
                                                />
                                                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
                                                <div className="relative z-10 flex items-center justify-end gap-1 p-1.5 opacity-0 transition group-hover/new:opacity-100">
                                                    <Tooltip title="重新生图">
                                                        <button
                                                            type="button"
                                                            onClick={() => openGenerateModal(asset)}
                                                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded bg-black/65 text-white backdrop-blur-sm hover:bg-primary"
                                                        >
                                                            <Sparkles className="size-3" />
                                                        </button>
                                                    </Tooltip>
                                                    <Tooltip title="更换上传图片">
                                                        <button
                                                            type="button"
                                                            onClick={() => triggerLocalImageUpload({ assetId: asset.id, side: "target" })}
                                                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded bg-black/65 text-white backdrop-blur-sm hover:bg-primary"
                                                        >
                                                            <Upload className="size-3" />
                                                        </button>
                                                    </Tooltip>
                                                    <Tooltip title="放大查看">
                                                        <button
                                                            type="button"
                                                            onClick={() => setPreviewUrl(asset.targetImage!.url)}
                                                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded bg-black/65 text-white backdrop-blur-sm hover:bg-primary"
                                                        >
                                                            <Eye className="size-3" />
                                                        </button>
                                                    </Tooltip>
                                                    <Tooltip title="清除新图">
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                patchAsset(asset.id, (prev) => ({
                                                                    ...prev,
                                                                    targetImage: undefined,
                                                                    targetStatus: "idle",
                                                                }))
                                                            }
                                                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded bg-black/65 text-white backdrop-blur-sm hover:bg-rose-600"
                                                        >
                                                            <Trash2 className="size-3" />
                                                        </button>
                                                    </Tooltip>
                                                </div>
                                            </>
                                        ) : (
                                            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 pt-7">
                                                <button
                                                    type="button"
                                                    onClick={() => openGenerateModal(asset)}
                                                    className="inline-flex h-8 w-full max-w-[96px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border/90 bg-card/90 text-xs font-medium text-foreground transition hover:border-primary/60 hover:text-primary"
                                                >
                                                    <Sparkles className="size-3.5" />
                                                    <span>生图</span>
                                                </button>
                                                <Dropdown
                                                    trigger={["click"]}
                                                    menu={{
                                                        items: [
                                                            {
                                                                key: "local",
                                                                label: "从电脑上传图片",
                                                                onClick: () => triggerLocalImageUpload({ assetId: asset.id, side: "target" }),
                                                            },
                                                            {
                                                                key: "library",
                                                                label: "从我的素材库选取",
                                                                onClick: () => setAssetPickerTarget({ assetId: asset.id, side: "target" }),
                                                            },
                                                        ],
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        className="inline-flex h-8 w-full max-w-[96px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border/90 bg-card/90 text-xs font-medium text-foreground transition hover:border-primary/60 hover:text-primary"
                                                    >
                                                        <Upload className="size-3.5" />
                                                        <span>上传</span>
                                                    </button>
                                                </Dropdown>
                                                {asset.targetStatus === "error" && asset.targetError ? (
                                                    <span className="line-clamp-2 text-[10px] text-rose-500">{asset.targetError}</span>
                                                ) : null}
                                            </div>
                                        )}

                                        {/* 右下角：行内编辑「你的角色/场景/道具名称 ✎」 */}
                                        <div
                                            className={cn(
                                                "relative z-10 mt-auto border-t px-2.5 py-2",
                                                asset.targetImage?.url
                                                    ? "border-white/15 text-white"
                                                    : "border-border/50 text-muted-foreground",
                                            )}
                                        >
                                            {isEditingName ? (
                                                <input
                                                    autoFocus
                                                    value={editingNameDraft}
                                                    onChange={(e) => setEditingNameDraft(e.target.value)}
                                                    onBlur={() => commitInlineTargetName(asset.id)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === "Enter") commitInlineTargetName(asset.id);
                                                        if (e.key === "Escape") setEditingNameId(null);
                                                    }}
                                                    placeholder={meta.newNamePlaceholder}
                                                    className="w-full rounded bg-background/90 px-1.5 py-0.5 text-xs text-foreground outline-none ring-1 ring-primary"
                                                />
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setEditingNameId(asset.id);
                                                        setEditingNameDraft(asset.targetName || "");
                                                    }}
                                                    className="flex w-full cursor-pointer items-center justify-center gap-1 text-xs transition hover:opacity-100"
                                                >
                                                    <span
                                                        className={cn(
                                                            "truncate",
                                                            asset.targetName?.trim()
                                                                ? asset.targetImage?.url
                                                                    ? "font-semibold text-white"
                                                                    : "font-semibold text-foreground"
                                                                : asset.targetImage?.url
                                                                  ? "text-white/80"
                                                                  : "text-muted-foreground",
                                                        )}
                                                    >
                                                        {asset.targetName?.trim() || meta.newNamePlaceholder}
                                                    </span>
                                                    <Pencil className="size-3 shrink-0 opacity-75" />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <section className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 py-12 text-center">
                    <Empty description={`暂无${meta.label}资产`} />
                    <Button
                        type="primary"
                        size="small"
                        className="mt-3 !h-8 !rounded-lg"
                        icon={<Plus className="size-3.5" />}
                        onClick={() =>
                            setAssetFormModal({
                                mode: "create",
                                name: "",
                                targetName: "",
                                description: "",
                                voiceDescription: "",
                                prompt: "",
                            })
                        }
                    >
                        {meta.addText}
                    </Button>
                </section>
            )}

            {/* 视频截帧弹窗 */}
            <VideoFramePickerModal
                open={Boolean(framePickerAsset)}
                assetName={framePickerAsset?.name || ""}
                episodes={project.episodes}
                initialEpisodeId={framePickerAsset?.episodeIds?.[0] || activeEpisodeId}
                onCancel={() => setFramePickerAsset(null)}
                onCaptured={(media) => {
                    if (!framePickerAsset) return;
                    patchAsset(framePickerAsset.id, (prev) => ({ ...prev, sourceImage: media }));
                    setFramePickerAsset(null);
                    message.success(`已为「${framePickerAsset.name}」截取原片参考图`);
                }}
            />

            {/* 定制生图弹窗 */}
            <Modal
                title={genAsset ? `定制生图 · ${genAsset.name}${genAsset.targetName ? ` → ${genAsset.targetName}` : ""}` : "定制生图"}
                open={Boolean(genAsset)}
                onCancel={() => setGenAsset(null)}
                onOk={handleConfirmGenerate}
                okText="立即生成新图"
                cancelText="取消"
                width={560}
                destroyOnHidden
            >
                {genAsset ? (
                    <div className="space-y-3.5 pt-2">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                                <div className="text-xs font-medium text-foreground">生图模型</div>
                                <ModelPicker
                                    config={config}
                                    value={genModel}
                                    onChange={setGenModel}
                                    capability="image"
                                    fullWidth
                                    placeholder="选择生图模型"
                                    onMissingConfig={() => openConfigDialog(false, "channels")}
                                />
                            </div>
                            <div className="space-y-1">
                                <div className="text-xs font-medium text-foreground">画面比例</div>
                                <Select
                                    className="w-full"
                                    value={genSize}
                                    onChange={setGenSize}
                                    options={IMAGE_SIZE_OPTIONS.map((v) => ({ value: v, label: v }))}
                                />
                            </div>
                        </div>

                        {genAsset.sourceImage?.url ? (
                            <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-muted/35 p-2.5">
                                <img
                                    src={genAsset.sourceImage.url}
                                    alt={genAsset.name}
                                    className="size-14 shrink-0 rounded-lg object-cover"
                                />
                                <div className="min-w-0 flex-1 space-y-1">
                                    <Checkbox
                                        checked={genUseSourceRef}
                                        onChange={(e) => setGenUseSourceRef(e.target.checked)}
                                    >
                                        <span className="text-xs font-medium">参考原片旧图生成（图生图）</span>
                                    </Checkbox>
                                    <p className="text-[11px] text-muted-foreground">
                                        勾选后会把左侧原片画面作为垫图参考（适合真人转漫剧/保持构图）；取消则按提示词全新生图（适合完全换脸/换装）。
                                    </p>
                                </div>
                            </div>
                        ) : null}

                        <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-medium text-foreground">新形象生图提示词</span>
                                <div className="flex flex-wrap gap-1">
                                    {VISUAL_STYLE_PRESETS.slice(0, 4).map((preset) => (
                                        <button
                                            key={preset.label}
                                            type="button"
                                            onClick={() =>
                                                setGenPrompt((prev) =>
                                                    prev.includes(preset.value) ? prev : [prev.trim(), preset.value].filter(Boolean).join("，"),
                                                )
                                            }
                                            className="cursor-pointer rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground transition hover:bg-accent hover:text-primary"
                                        >
                                            +{preset.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <Input.TextArea
                                rows={4}
                                value={genPrompt}
                                onChange={(e) => setGenPrompt(e.target.value)}
                                placeholder="描述你想要的新角色/新场景/新道具外观、服饰、画风与光影..."
                            />
                        </div>
                    </div>
                ) : null}
            </Modal>

            {/* 一键批量生成弹窗 */}
            <Modal
                title={`一键批量生成${meta.label} / 全剧设定图`}
                open={batchModalOpen}
                onCancel={() => setBatchModalOpen(false)}
                onOk={handleConfirmBatchGenerate}
                okText={`开始生成 (${batchTargetsByScope[batchScope].length} 项)`}
                okButtonProps={{ disabled: !batchTargetsByScope[batchScope].length }}
                cancelText="取消"
                width={540}
                destroyOnHidden
            >
                <div className="space-y-3.5 pt-2">
                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-foreground">生成范围</div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                            {(
                                [
                                    {
                                        key: "current_pending",
                                        label: `当前${meta.label}未生图`,
                                        count: batchTargetsByScope.current_pending.length,
                                    },
                                    {
                                        key: "all_pending",
                                        label: "全剧未生图",
                                        count: batchTargetsByScope.all_pending.length,
                                    },
                                    {
                                        key: "current_all",
                                        label: `重绘当前全部${meta.label}`,
                                        count: batchTargetsByScope.current_all.length,
                                    },
                                ] as const
                            ).map((opt) => {
                                const active = batchScope === opt.key;
                                return (
                                    <button
                                        key={opt.key}
                                        type="button"
                                        onClick={() => setBatchScope(opt.key)}
                                        className={cn(
                                            "flex cursor-pointer flex-col items-start rounded-xl border px-3 py-2 text-left transition",
                                            active
                                                ? "border-primary bg-accent/60 text-primary"
                                                : "border-border/80 bg-card text-foreground hover:border-primary/40",
                                        )}
                                    >
                                        <span className="text-xs font-medium">{opt.label}</span>
                                        <span className="mt-0.5 font-mono text-[11px] opacity-75">{opt.count} 项</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                            <div className="text-xs font-medium text-foreground">生图模型</div>
                            <ModelPicker
                                config={config}
                                value={batchModel}
                                onChange={setBatchModel}
                                capability="image"
                                fullWidth
                                placeholder="选择生图模型"
                                onMissingConfig={() => openConfigDialog(false, "channels")}
                            />
                        </div>
                        <div className="space-y-1">
                            <div className="text-xs font-medium text-foreground">画面比例</div>
                            <Select
                                className="w-full"
                                value={batchSize}
                                onChange={setBatchSize}
                                options={[
                                    { value: "auto", label: "按类型自动（角色/道具 1:1，场景 16:9）" },
                                    ...IMAGE_SIZE_OPTIONS.map((v) => ({ value: v, label: `统一 ${v}` })),
                                ]}
                            />
                        </div>
                    </div>

                    <div className="rounded-xl border border-border/80 bg-muted/35 px-3 py-2.5">
                        <Checkbox
                            checked={batchUseSourceRef}
                            onChange={(e) => setBatchUseSourceRef(e.target.checked)}
                        >
                            <span className="text-xs font-medium">参考左侧原片旧图生成（图生图）</span>
                        </Checkbox>
                        <p className="mt-1 pl-6 text-[11px] text-muted-foreground">
                            默认关闭（直接按各卡片描述词全新生成干净设定图，避免原片自动截帧带入杂物）；若已手动精准截帧并希望保留原片构图或长相可勾选。
                        </p>
                    </div>

                    <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-foreground">统一追加画风 / 改妆描述词（可选）</span>
                            <div className="flex flex-wrap gap-1">
                                {VISUAL_STYLE_PRESETS.slice(0, 4).map((preset) => (
                                    <button
                                        key={preset.label}
                                        type="button"
                                        onClick={() =>
                                            setBatchStyleSuffix((prev) =>
                                                prev.includes(preset.value)
                                                    ? prev
                                                    : [prev.trim(), preset.value].filter(Boolean).join("，"),
                                            )
                                        }
                                        className="cursor-pointer rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground transition hover:bg-accent hover:text-primary"
                                    >
                                        +{preset.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <Input.TextArea
                            rows={2}
                            value={batchStyleSuffix}
                            onChange={(e) => setBatchStyleSuffix(e.target.value)}
                            placeholder="例如：统一为3D国漫电影画风、纯白干净背景、无文字水印（留空则直接用各卡片自身描述词）"
                        />
                    </div>
                </div>
            </Modal>

            {/* 添加 / 编辑描述词弹窗 */}
            <Modal
                title={assetFormModal?.mode === "edit" ? `编辑${meta.label}描述词 · ${assetFormModal.asset?.name || ""}` : meta.addText}
                open={Boolean(assetFormModal)}
                onCancel={() => setAssetFormModal(null)}
                footer={
                    <div className="flex items-center justify-end gap-2">
                        <Button onClick={() => setAssetFormModal(null)}>取消</Button>
                        <Button onClick={() => handleSaveAssetForm(false)}>仅保存描述词</Button>
                        <Button type="primary" icon={<Sparkles className="size-3.5" />} onClick={() => handleSaveAssetForm(true)}>
                            保存并立即生图
                        </Button>
                    </div>
                }
                width={540}
                destroyOnHidden
            >
                {assetFormModal ? (
                    <div className="space-y-3.5 pt-2">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                                <div className="text-xs font-medium text-foreground">原片{meta.label}名称</div>
                                <Input
                                    autoFocus
                                    value={assetFormModal.name}
                                    onChange={(e) => setAssetFormModal((prev) => (prev ? { ...prev, name: e.target.value } : null))}
                                    placeholder={`例如：${activeKind === "character" ? "咨询女生" : activeKind === "scene" ? "阳光复古咖啡馆" : "透明玻璃水杯"}`}
                                />
                            </div>
                            <div className="space-y-1">
                                <div className="text-xs font-medium text-foreground">替换新名称（选填，联动分镜 @名称）</div>
                                <Input
                                    value={assetFormModal.targetName}
                                    onChange={(e) => setAssetFormModal((prev) => (prev ? { ...prev, targetName: e.target.value } : null))}
                                    placeholder={meta.newNamePlaceholder}
                                />
                            </div>
                        </div>
                        <div className="space-y-1">
                            <div className="text-xs font-medium text-foreground">外观 / 特征描述（卡片摘要与分镜锚点）</div>
                            <Input.TextArea
                                rows={2}
                                value={assetFormModal.description}
                                onChange={(e) => setAssetFormModal((prev) => (prev ? { ...prev, description: e.target.value } : null))}
                                placeholder="描述衣着、肤质、发冠/发型、手部特征或空间环境，分镜提示词会自动引用防穿帮"
                            />
                        </div>
                        {(assetFormModal.asset ? assetFormModal.asset.kind : activeKind) === "character" ? (
                            <div className="space-y-1">
                                <div className="text-xs font-medium text-foreground">角色音色描述（选填，自动写入 ≤15s 分镜口型与配音引导）</div>
                                <Input
                                    value={assetFormModal.voiceDescription}
                                    onChange={(e) =>
                                        setAssetFormModal((prev) => (prev ? { ...prev, voiceDescription: e.target.value } : null))
                                    }
                                    placeholder="例如：低沉清冷、富有磁性的御姐普通话 / 明亮爽朗的年轻男声"
                                />
                            </div>
                        ) : null}
                        <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-medium text-foreground">生图描述词（单卡生图与一键生成共用）</span>
                                <div className="flex flex-wrap items-center gap-1">
                                    {VISUAL_STYLE_PRESETS.slice(0, 4).map((preset) => (
                                        <button
                                            key={preset.label}
                                            type="button"
                                            onClick={() =>
                                                setAssetFormModal((prev) =>
                                                    prev
                                                        ? {
                                                              ...prev,
                                                              prompt: prev.prompt.includes(preset.value)
                                                                  ? prev.prompt
                                                                  : [prev.prompt.trim(), preset.value].filter(Boolean).join("，"),
                                                          }
                                                        : null,
                                                )
                                            }
                                            className="cursor-pointer rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground transition hover:bg-accent hover:text-primary"
                                        >
                                            +{preset.label}
                                        </button>
                                    ))}
                                    {assetFormModal.mode === "edit" && assetFormModal.asset?.prompt ? (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setAssetFormModal((prev) =>
                                                    prev && prev.asset ? { ...prev, prompt: prev.asset.prompt } : prev,
                                                )
                                            }
                                            className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                        >
                                            <RotateCcw className="size-2.5" />
                                            <span>恢复默认</span>
                                        </button>
                                    ) : null}
                                </div>
                            </div>
                            <Input.TextArea
                                rows={4}
                                value={assetFormModal.prompt}
                                onChange={(e) => setAssetFormModal((prev) => (prev ? { ...prev, prompt: e.target.value } : null))}
                                placeholder="输入完整生图描述词（角色外貌、服饰、画风、纯白背景三视图等）"
                            />
                        </div>
                    </div>
                ) : null}
            </Modal>

            {/* 从全局素材库选取图片 */}
            <AssetPickerModal
                open={Boolean(assetPickerTarget)}
                defaultTab="image"
                onInsert={(payload) => void handlePickFromGlobalAssets(payload)}
                onClose={() => setAssetPickerTarget(null)}
            />

            {/* 大图预览 */}
            {previewUrl ? (
                <Image
                    style={{ display: "none" }}
                    preview={{
                        visible: Boolean(previewUrl),
                        src: previewUrl,
                        onVisibleChange: (vis) => {
                            if (!vis) setPreviewUrl(null);
                        },
                    }}
                />
            ) : null}
        </div>
    );
}
