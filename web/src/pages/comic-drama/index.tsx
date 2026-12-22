import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { nanoid } from "nanoid";
import {
    ArrowRight,
    BookOpen,
    Check,
    ChevronRight,
    Clapperboard,
    Download,
    FileSpreadsheet,
    Film,
    ImagePlus,
    Layers,
    LayoutGrid,
    LoaderCircle,
    Maximize2,
    Moon,
    Palette,
    PanelLeftOpen,
    Pencil,
    PlayCircle,
    Plus,
    ScanSearch,
    Search,
    Settings2,
    SlidersHorizontal,
    Sparkles,
    Square,
    Sun,
    Trash2,
    Upload,
    Users,
    Wand2,
} from "lucide-react";
import { App, Button, Dropdown, Empty, Input, InputNumber, Modal, Popover, Segmented, Select, Tooltip } from "antd";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasImageSettingsPopover } from "@/components/canvas/canvas-image-settings-popover";
import { CanvasVideoSettingsPopover } from "@/components/canvas/canvas-video-settings-popover";
import { ModelPicker } from "@/components/model-picker";
import { cn } from "@/lib/utils";
import { isVideoTaskFailed } from "@/services/api/video";
import { uploadImage } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { sendDramaToCanvas } from "./drama-canvas";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";
import { useConfigStore, useEffectiveConfig, type AiConfig, type ModelCapability } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import {
    STORYBOARD_PRESET_OPTIONS,
    VISUAL_STYLE_PRESETS,
    createEmptyEpisode,
    createEmptyShot,
    formatEpisodeCode,
    getActiveEpisode,
    getProjectEpisodes,
    reindexEpisodes,
    reindexShots,
    useComicDramaStore,
    withActiveEpisode,
    type ComicDramaAsset,
    type ComicDramaAssetKind,
    type ComicDramaShot,
    type ComicDramaProject,
    type ComicDramaAspectRatio,
    type ComicDramaVideoMedia,
    type StoryboardPreset,
} from "@/stores/use-comic-drama-store";
import {
    buildCanvasFromDramaAsset,
    buildCanvasFromDramaProject,
    collectShotAssetIds,
    exportDramaShotSheet,
    exportDramaVideosZip,
    extractDramaAssets,
    generateDramaAssetImage,
    generateShotKeyframeImage,
    generateShotVideo,
    hydrateComicDramaProjectMedia,
    resumeShotVideoTask,
    splitScriptToShots,
} from "./comic-drama-ai";
import { StudioAssetCard, assetKinds } from "./components/studio-asset-card";
import { StudioAssetEditorModal } from "./components/studio-asset-editor-modal";
import { newDramaAssets } from "./creative-assistant";
import { StudioScriptWorkspace } from "./components/studio-script-workspace";
import { StudioEpisodesView } from "./components/studio-episodes-view";
import { StudioReferencePanel } from "./components/studio-reference-panel";
import { StudioSequencePreviewModal } from "./components/studio-sequence-preview-modal";
import { StudioShotInspector } from "./components/studio-shot-inspector";
import { StudioStoryboardPreview } from "./components/studio-storyboard-preview";
import { StudioTimelineStrip } from "./components/studio-timeline-strip";
import { StudioVideoStage } from "./components/studio-video-stage";

type StageKey = NonNullable<ComicDramaProject["lastStage"]>;

const assetTypes = Object.keys(assetKinds) as ComicDramaAssetKind[];

const BATCH_CONCURRENCY_KEY = "miaowu-drama:batch-concurrency";
const DEFAULT_BATCH_CONCURRENCY = 30;

function readBatchConcurrency() {
    if (typeof window === "undefined") return DEFAULT_BATCH_CONCURRENCY;
    const n = Number(localStorage.getItem(BATCH_CONCURRENCY_KEY));
    return Number.isInteger(n) && n >= 1 && n <= 50 ? n : DEFAULT_BATCH_CONCURRENCY;
}

async function runWithConcurrency<T>(items: T[], concurrency: number, signal: AbortSignal, worker: (item: T) => Promise<void>) {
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

export default function ComicDramaPage({ mode = "home" }: { mode?: "home" | "workspace" }) {
    const { message, modal } = App.useApp();
    const navigate = useNavigate();
    const { id: routeProjectId } = useParams<{ id: string }>();
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);

    const hydrated = useComicDramaStore((state) => state.hydrated);
    const projects = useComicDramaStore((state) => state.projects);
    const activeProjectId = useComicDramaStore((state) => state.activeProjectId);
    const createProject = useComicDramaStore((state) => state.createProject);
    const setActiveProjectId = useComicDramaStore((state) => state.setActiveProjectId);
    const updateProject = useComicDramaStore((state) => state.updateProject);
    const mutateProject = useComicDramaStore((state) => state.mutateProject);
    const deleteProject = useComicDramaStore((state) => state.deleteProject);

    const project = useMemo(() => {
        if (routeProjectId) return projects.find((item) => item.id === routeProjectId) || null;
        return projects.find((item) => item.id === activeProjectId) || projects[0] || null;
    }, [activeProjectId, projects, routeProjectId]);

    const stage = project?.lastStage ?? "episodes";
    const setStage = (lastStage: StageKey) => {
        if (project && lastStage !== stage) updateProject(project.id, { lastStage });
    };
    const [activeShotId, setActiveShotId] = useState<string>("");
    const [assetPanelOpen, setAssetPanelOpen] = useState(true);
    const [storyboardOpen, setStoryboardOpen] = useState(false);
    const [sequencePreviewOpen, setSequencePreviewOpen] = useState(false);

    const [assetFilter, setAssetFilter] = useState<"all" | ComicDramaAssetKind>("all");
    const [extractLoading, setExtractLoading] = useState(false);
    const [splitModalOpen, setSplitModalOpen] = useState(false);
    const [splitLoading, setSplitLoading] = useState(false);
    const [splitHint, setSplitHint] = useState("");
    const [splitCount, setSplitCount] = useState<number | null>(null);
    const [splitMode, setSplitMode] = useState<"replace" | "append">("replace");
    const [batchLabel, setBatchLabel] = useState("");
    const [batchConcurrency, setBatchConcurrency] = useState<number>(readBatchConcurrency);
    const [shotGeneratingCounts, setShotGeneratingCounts] = useState<Record<string, number>>({});
    const [exportingZip, setExportingZip] = useState(false);

    const updateBatchConcurrency = (value: number | null) => {
        const next = Math.max(1, Math.min(50, Math.floor(Number(value) || DEFAULT_BATCH_CONCURRENCY)));
        setBatchConcurrency(next);
        try {
            localStorage.setItem(BATCH_CONCURRENCY_KEY, String(next));
        } catch {}
    };
    const [previewMedia, setPreviewMedia] = useState<{ kind: "image" | "video"; url: string; title: string } | null>(null);
    const [pickerAssetId, setPickerAssetId] = useState<string | null>(null);
    const [assetEditor, setAssetEditor] = useState<{ open: boolean; asset: ComicDramaAsset | null; defaultKind: ComicDramaAssetKind; referenceFiles?: File[] }>({
        open: false,
        asset: null,
        defaultKind: "character",
    });
    const [assetSearch, setAssetSearch] = useState("");
    const [assetEpisode, setAssetEpisode] = useState("all");
    const [assetStatus, setAssetStatus] = useState("all");
    const importKind = useRef<ComicDramaAssetKind>("character");
    const importImages = useRef<HTMLInputElement>(null);

    const resetAssetFilters = () => {
        setAssetSearch("");
        setAssetEpisode("all");
        setAssetStatus("all");
        setAssetFilter("all");
    };
    useEffect(resetAssetFilters, [project?.id]);
    const [createModalOpen, setCreateModalOpen] = useState(false);
    const [newProjectTitle, setNewProjectTitle] = useState("");
    const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);

    const assetUploadIdRef = useRef<string | null>(null);
    const assetUploadRef = useRef<HTMLInputElement>(null);
    const batchAbortRef = useRef<AbortController | null>(null);
    const shotGeneratingCountsRef = useRef<Record<string, number>>({});
    const hydratedProjectsRef = useRef<Set<string>>(new Set());

    const adjustShotGenerating = (shotId: string, delta: number) => {
        const next = Math.max(0, (shotGeneratingCountsRef.current[shotId] || 0) + delta);
        if (next === 0) delete shotGeneratingCountsRef.current[shotId];
        else shotGeneratingCountsRef.current[shotId] = next;
        setShotGeneratingCounts({ ...shotGeneratingCountsRef.current });
        return next;
    };

    // 刷新页面恢复 IndexedDB 本地媒体链接（全部分集）
    useEffect(() => {
        if (!hydrated || !project || hydratedProjectsRef.current.has(project.id)) return;
        hydratedProjectsRef.current.add(project.id);
        void hydrateComicDramaProjectMedia(project).then((next) => {
            if (next.assets !== project.assets || next.episodes !== project.episodes || next.shots !== project.shots) {
                updateProject(project.id, { assets: next.assets, episodes: next.episodes, activeEpisodeId: next.activeEpisodeId });
            }
        });
    }, [hydrated, project, updateProject]);

    // 切换项目时自动定位到有效镜头
    useEffect(() => {
        if (!project) return;
        if (project.shots.length) {
            if (!project.shots.some((item) => item.id === activeShotId)) {
                setActiveShotId(project.shots[0].id);
            }
        } else {
            setActiveShotId("");
        }
    }, [activeShotId, project]);

    const activeShotIndex = useMemo(() => {
        if (!project?.shots.length) return -1;
        const idx = project.shots.findIndex((item) => item.id === activeShotId);
        return idx >= 0 ? idx : 0;
    }, [activeShotId, project?.shots]);

    const activeShot = activeShotIndex >= 0 && project ? project.shots[activeShotIndex] : null;
    const prevShot = activeShotIndex > 0 && project ? project.shots[activeShotIndex - 1] : null;

    // 键盘 ← / → 切换镜头（不干扰输入框编辑）
    useEffect(() => {
        if (stage !== "shots" || !project?.shots.length || storyboardOpen || sequencePreviewOpen) return;
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
            if (event.key === "ArrowLeft" && activeShotIndex > 0) {
                event.preventDefault();
                setActiveShotId(project.shots[activeShotIndex - 1].id);
            } else if (event.key === "ArrowRight" && activeShotIndex < project.shots.length - 1) {
                event.preventDefault();
                setActiveShotId(project.shots[activeShotIndex + 1].id);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [activeShotIndex, project?.shots, stage, storyboardOpen, sequencePreviewOpen]);

    const stats = useMemo(() => {
        const assets = project?.assets || [];
        const shots = project?.shots || [];
        const assetReady = assets.filter((item) => Boolean(item.imageUrl)).length;
        const keyframeReady = shots.filter((item) => Boolean(item.image?.url)).length;
        const videoReady = shots.filter((item) => Boolean(item.video?.url)).length;
        return { assetCount: assets.length, assetReady, shotCount: shots.length, keyframeReady, videoReady };
    }, [project]);

    const episodes = useMemo(() => (project ? getProjectEpisodes(project) : []), [project]);
    const activeEpisode = useMemo(() => (project ? getActiveEpisode(project) : null), [project]);
    const episodeCode = activeEpisode ? formatEpisodeCode(activeEpisode.number) : project?.episodeCode || "EP01";

    const ensureAiReady = (capability: ModelCapability, modelOverride?: string) => {
        const selected =
            modelOverride ||
            (capability === "text"
                ? project?.textModel || effectiveConfig.textModel || effectiveConfig.model
                : capability === "image"
                  ? project?.imageModel || effectiveConfig.imageModel || effectiveConfig.model
                  : project?.videoModel || effectiveConfig.videoModel || effectiveConfig.model);
        if (isAiConfigReady(effectiveConfig, selected)) return true;
        const label = capability === "text" ? "文本" : capability === "image" ? "生图" : "视频";
        message.warning(`请先在「模型渠道」中配置可用的${label}模型和接口密钥`);
        openConfigDialog(false, "channels");
        return false;
    };

    const getLatestProject = (projectId: string) => useComicDramaStore.getState().projects.find((item) => item.id === projectId);

    const openCreateModal = () => {
        setNewProjectTitle("");
        setCreateModalOpen(true);
    };

    const handleCreateProject = () => {
        const finalTitle = newProjectTitle.trim() || `漫剧项目 ${projects.length + 1}`;
        const id = createProject({ title: finalTitle, lastStage: "script" });
        setCreateModalOpen(false);
        setActiveProjectId(id);
        navigate(`/comic-drama/${id}`);
    };

    const handleConfirmRename = () => {
        if (!renameTarget) return;
        const nextTitle = renameTarget.title.trim();
        if (!nextTitle) return message.warning("请输入项目名称");
        updateProject(renameTarget.id, { title: nextTitle });
        setRenameTarget(null);
        message.success("已更新项目名称");
    };

    const openDramaProject = (id: string) => {
        setActiveProjectId(id);
        navigate(`/comic-drama/${id}`);
    };

    const handleSelectEpisode = (episodeId: string, nextStage?: StageKey) => {
        if (!project) return;
        const target = episodes.find((ep) => ep.id === episodeId) || episodes[0];
        if (!target) return;
        mutateProject(project.id, (current) => ({
            ...withActiveEpisode(current, target.id),
            ...(nextStage && { lastStage: nextStage }),
            ...(nextStage === "script" && { scriptSection: "script" as const }),
        }));
        setActiveShotId(target.shots[0]?.id || "");
    };

    const handleAddEpisode = (openAfter = false) => {
        if (!project) return;
        const nextNum = episodes.length + 1;
        const created = createEmptyEpisode(nextNum, project.defaultSeconds);
        mutateProject(project.id, (current) => {
            const nextList = reindexEpisodes([...getProjectEpisodes(current), created]);
            return {
                ...current,
                episodes: nextList,
                activeEpisodeId: openAfter ? created.id : current.activeEpisodeId || nextList[0].id,
            };
        });
        if (openAfter) {
            setActiveShotId(created.shots[0]?.id || "");
        }
        message.success(`已新增第 ${nextNum} 集`);
    };

    const handleRenameEpisode = (episodeId: string, nextTitle: string) => {
        if (!project) return;
        const cleaned = nextTitle.trim();
        if (!cleaned) return;
        mutateProject(project.id, (current) => ({
            ...current,
            episodes: getProjectEpisodes(current).map((ep) => (ep.id === episodeId ? { ...ep, title: cleaned } : ep)),
        }));
        message.success("已更新分集名称");
    };

    const handleDuplicateEpisode = (episodeId: string) => {
        if (!project) return;
        const source = episodes.find((ep) => ep.id === episodeId);
        if (!source) return;
        const nextNum = episodes.length + 1;
        const copiedShots = reindexShots(
            source.shots.map((shot) => ({
                ...shot,
                id: nanoid(),
                video: undefined,
                videoHistory: undefined,
                videoTask: undefined,
                videoStatus: "idle",
                videoError: undefined,
            })),
        );
        const created = createEmptyEpisode(nextNum, project.defaultSeconds, {
            title: `${source.title} 副本`,
            script: source.script,
            shots: copiedShots.length ? copiedShots : [createEmptyShot(1, project.defaultSeconds)],
        });
        mutateProject(project.id, (current) => ({
            ...current,
            episodes: reindexEpisodes([...getProjectEpisodes(current), created]),
        }));
        message.success(`已复制为第 ${nextNum} 集`);
    };

    const handleDeleteEpisodes = (episodeIds: string[]) => {
        if (!project || !episodeIds.length) return;
        const idSet = new Set(episodeIds);
        const remaining = episodes.filter((ep) => !idSet.has(ep.id));
        if (!remaining.length) {
            message.warning("一个项目至少需要保留 1 集");
            return;
        }
        modal.confirm({
            title: episodeIds.length === 1 ? "删除当前分集？" : `删除选中的 ${episodeIds.length} 个分集？`,
            content: "删除后所选分集的剧本与分镜视频记录将被移除，不影响项目共享角色与场景资产库。",
            okText: "删除",
            okButtonProps: { danger: true },
            onOk: () => {
                mutateProject(project.id, (current) => {
                    const kept = reindexEpisodes(getProjectEpisodes(current).filter((ep) => !idSet.has(ep.id)));
                    const nextActiveId = kept.some((ep) => ep.id === current.activeEpisodeId) ? current.activeEpisodeId : kept[0]?.id;
                    return {
                        ...current,
                        episodes: kept,
                        assets: current.assets.map((asset) => asset.episodeIds?.length ? { ...asset, episodeIds: asset.episodeIds.filter((id) => !idSet.has(id)) } : asset),
                        activeEpisodeId: nextActiveId,
                    };
                });
                message.success(`已删除 ${episodeIds.length} 个分集`);
            },
        });
    };

    const handleDeleteProject = (targetId?: string) => {
        const target = targetId ? projects.find((item) => item.id === targetId) : project;
        if (!target) return;
        modal.confirm({
            title: "删除当前漫剧项目？",
            content: `确定删除「${target.title}」吗？项目内的剧本、角色设定与分镜记录将被移除。`,
            okText: "删除",
            okButtonProps: { danger: true },
            onOk: () => {
                deleteProject(target.id);
                message.success("已删除项目");
                if (mode === "workspace" && target.id === project?.id) navigate("/");
            },
        });
    };

    const handleExtractAssets = async () => {
        if (!project || !ensureAiReady("text")) return;
        if (!project.script.trim()) return message.warning("请先填写剧本或小说内容");
        setExtractLoading(true);
        try {
            const extracted = await extractDramaAssets(effectiveConfig, project);
            const added = newDramaAssets(getLatestProject(project.id)?.assets || [], extracted);
            if (added.length) mutateProject(project.id, (current) => ({ ...current, assets: [...current.assets, ...added] }));
            resetAssetFilters();
            setStage("assets");
            if (added.length) message.success(`已新增 ${added.length} 项资产`);
            else message.info("提取到的资产都已存在");
        } catch (error) {
            const msg = error instanceof Error ? error.message : "提取设定失败";
            message.error(msg);
        } finally {
            setExtractLoading(false);
        }
    };

    const patchAsset = (projectId: string, assetId: string, patch: Partial<ComicDramaAsset>) => {
        mutateProject(projectId, (current) => ({
            ...current,
            assets: current.assets.map((item) => (item.id === assetId ? { ...item, ...patch } : item)),
        }));
    };

    const runSingleAssetImage = async (projectId: string, assetId: string, signal?: AbortSignal) => {
        const currentProject = getLatestProject(projectId);
        const asset = currentProject?.assets.find((item) => item.id === assetId);
        if (!currentProject || !asset || asset.status === "loading") return;
        patchAsset(projectId, assetId, { status: "loading", error: undefined });
        try {
            const uploaded = await generateDramaAssetImage(effectiveConfig, currentProject, asset, signal);
            patchAsset(projectId, assetId, {
                status: "success",
                error: undefined,
                imageUrl: uploaded.url,
                storageKey: uploaded.storageKey,
                publicUrl: uploaded.publicUrl,
                width: uploaded.width,
                height: uploaded.height,
                mimeType: uploaded.mimeType,
            });
        } catch (error) {
            if (signal?.aborted) {
                patchAsset(projectId, assetId, {status: asset.imageUrl ? "success" : "idle", error: undefined});
                throw error;
            }
            const msg = error instanceof Error ? error.message : "设定图生成失败";
            patchAsset(projectId, assetId, { status: "error", error: msg });
            throw error;
        }
    };

    const handleGenerateAssetImage = async (assetId: string) => {
        if (!project || !ensureAiReady("image")) return;
        try {
            await runSingleAssetImage(project.id, assetId);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "设定图生成失败");
        }
    };

    const handleBatchAssetImages = async () => {
        if (!project || !ensureAiReady("image")) return;
        const targets = pendingAssets;
        if (!targets.length) return message.info("当前筛选下没有需要生成的设定图");
        const controller = new AbortController();
        batchAbortRef.current = controller;
        let done = 0;
        let failed = 0;
        let running = 0;
        const syncLabel = () => setBatchLabel(`设定图 ${done + failed}/${targets.length} · 并发 ${running}`);
        syncLabel();
        try {
            await runWithConcurrency(targets, batchConcurrency, controller.signal, async (asset) => {
                running += 1;
                syncLabel();
                try {
                    await runSingleAssetImage(project.id, asset.id, controller.signal);
                    done += 1;
                } catch {
                    if (!controller.signal.aborted) failed += 1;
                } finally {
                    running -= 1;
                    syncLabel();
                }
            });
            message.success(`设定图批量${controller.signal.aborted ? "已停止" : "完成"}：成功 ${done} 项${failed ? `，失败 ${failed} 项` : ""}`);
        } finally {
            batchAbortRef.current = null;
            setBatchLabel("");
        }
    };

    const handleUploadAssetFile = async (assetId: string, file: File) => {
        if (!project) return;
        try {
            const uploaded = await uploadImage(file);
            patchAsset(project.id, assetId, {
                status: "success",
                error: undefined,
                imageUrl: uploaded.url,
                storageKey: uploaded.storageKey,
                publicUrl: uploaded.publicUrl,
                width: uploaded.width,
                height: uploaded.height,
                mimeType: uploaded.mimeType,
            });
            message.success("已更新设定图");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传图片失败");
        }
    };

    const handleQuickUploadAssets = async (kind: ComicDramaAssetKind, files: File[]) => {
        if (!project || !files.length) return;
        const shotId = stage === "shots" ? activeShot?.id : undefined;
        try {
            const createdList: ComicDramaAsset[] = [];
            const names = new Set(project.assets.filter((a) => a.kind === kind).map((a) => a.name.toLowerCase()));
            for (const file of files) {
                const uploaded = await uploadImage(file);
                const cleanName =
                    file.name.replace(/\.[^.]+$/, "").replace(/[@\s]+/g, "").slice(0, 16) ||
                    `新${assetKinds[kind].label}${project.assets.length + createdList.length + 1}`;
                let name = cleanName;
                for (let i = 2; names.has(name.toLowerCase()); i++) name = `${cleanName}_${i}`;
                names.add(name.toLowerCase());
                createdList.push({
                    id: nanoid(),
                    kind,
                    name,
                    description: "",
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
                assets: [...current.assets, ...createdList],
                shots: shotId
                    ? current.shots.map((item) => item.id === shotId ? { ...item, assetIds: [...item.assetIds, ...createdList.map((a) => a.id)] } : item)
                    : current.shots,
            }));
            if (stage === "assets") {
                resetAssetFilters();
                setAssetFilter(kind);
            }
            message.success(`已添加 ${createdList.length} 项${assetKinds[kind].label}资产${shotId ? "并关联到当前镜头" : ""}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传参考图失败");
        }
    };

    const handleRenameAsset = (assetId: string, nextName: string) => {
        if (!project) return;
        const target = project.assets.find((item) => item.id === assetId);
        const cleaned = nextName.trim().replace(/@+/g, "");
        if (!target || !cleaned || cleaned === target.name) return;
        handleSaveAssetEditor({ ...target, name: cleaned }, true);
    };

    const openCreateAssetModal = (defaultKind: ComicDramaAssetKind = "character") => {
        setAssetEditor({ open: true, asset: null, defaultKind });
    };

    const openEditAssetModal = (asset: ComicDramaAsset, referenceFiles?: File[]) => {
        setAssetEditor({ open: true, asset, defaultKind: asset.kind, referenceFiles });
    };

    const handleSaveAssetEditor = (nextAsset: ComicDramaAsset, isEdit: boolean) => {
        if (!project) return;
        if (isEdit) {
            const previous = project.assets.find((item) => item.id === nextAsset.id);
            if (!previous) return;
            const rename = (text: string) => text.replace(/([@$#])([^\s@$#，。！？、；：,.!?;:()（）【】「」“”/]+)/g, (token, marker, name) => {
                if (name !== previous.name) return token;
                if ((marker === "$" && previous.kind !== "scene") || (marker === "#" && previous.kind !== "prop")) return token;
                if (marker === "@" && project.assets.some((a) => a.id !== previous.id && a.name === name)) return token;
                return marker + nextAsset.name;
            });
            const renamed = previous.name !== nextAsset.name;
            mutateProject(project.id, (current) => ({
                ...current,
                assets: current.assets.map((item) => item.id === nextAsset.id ? nextAsset : renamed ? { ...item, prompt: rename(item.prompt) } : item),
                ...(renamed && {
                    episodes: getProjectEpisodes(current).map((ep) => ({
                        ...ep,
                        shots: ep.shots.map((shot) => ({ ...shot, videoPrompt: rename(shot.videoPrompt), imagePrompt: rename(shot.imagePrompt) })),
                    })),
                }),
            }));

            message.success(`已保存「${nextAsset.name}」`);
        } else {
            mutateProject(project.id, (current) => ({
                ...current,
                assets: [...current.assets, nextAsset],
            }));
            resetAssetFilters();
            if (assetFilter !== "all") setAssetFilter(nextAsset.kind);
            message.success(`已创建「${nextAsset.name}」`);
        }
    };

    const openDramaCanvas = (content?: Pick<CanvasProject, "nodes" | "connections">) => {
        if (!project) return;
        try {
            navigate(`/canvas/${sendDramaToCanvas(project, content)}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "打开画布失败");
        }
    };

    const handleOpenAssetInCanvas = (draftAsset: ComicDramaAsset, isEdit: boolean) => {
        if (!project) return;
        if (draftAsset.name.trim() || draftAsset.imageUrl || draftAsset.prompt.trim()) {
            handleSaveAssetEditor(draftAsset, isEdit);
        }
        openDramaCanvas(buildCanvasFromDramaAsset(project, draftAsset));
    };

    const handlePickFromMyAssets = (payload: InsertAssetPayload) => {
        if (!project || !pickerAssetId) return;
        if (payload.kind !== "image") return message.warning("请选择图片类型的素材");
        patchAsset(project.id, pickerAssetId, {
            status: "success",
            error: undefined,
            imageUrl: payload.dataUrl,
            storageKey: payload.storageKey,
            publicUrl: undefined,
            width: undefined,
            height: undefined,
            mimeType: undefined,
        });
        setPickerAssetId(null);
        message.success("已从素材库更新设定图");
    };

    const handleSaveAssetToLibrary = (asset: ComicDramaAsset) => {
        if (!asset.imageUrl) return;
        addAsset({
            kind: "image",
            title: asset.name,
            coverUrl: asset.imageUrl,
            tags: ["喵呜漫剧", assetKinds[asset.kind].label],
            source: "comic-drama",
            note: asset.prompt || asset.description,
            data: {
                dataUrl: asset.imageUrl,
                storageKey: asset.storageKey,
                width: asset.width || 1024,
                height: asset.height || 1024,
                bytes: 0,
                mimeType: asset.mimeType || "image/png",
            },
        });
        message.success(`已收藏「${asset.name}」到素材库`);
    };

    const openSplitDialog = () => {
        if (!project) return;
        const [shot] = project.shots;
        // 只替换完全未编辑的初始占位镜头，保留用户调整过的镜头和生成记录。
        const untouched = project.shots.length === 1 && JSON.stringify(shot) === JSON.stringify({ ...createEmptyShot(1, project.defaultSeconds), id: shot.id });
        setSplitMode(project.shots.length && !untouched ? "append" : "replace");
        setSplitModalOpen(true);
    };

    const handleSplitShots = async () => {
        if (!project || !ensureAiReady("text")) return;
        if (!project.script.trim()) return message.warning("请先在「剧本创作」填写剧本正文");
        setSplitLoading(true);
        try {
            const created = await splitScriptToShots(effectiveConfig, project, {
                hint: splitHint,
                targetCount: splitCount || undefined,
            });
            mutateProject(project.id, (current) => ({
                ...current,
                shots: splitMode === "append" ? reindexShots([...current.shots, ...created]) : reindexShots(created),
            }));
            if (created[0]) setActiveShotId(created[0].id);
            setSplitModalOpen(false);
            setStage("shots");
            message.success(`已生成 ${created.length} 个分镜`);
        } catch (error) {
            const msg = error instanceof Error ? error.message : "拆分分镜失败";
            message.error(msg);
        } finally {
            setSplitLoading(false);
        }
    };

    const mutateShotById = (projectId: string, shotId: string, updater: (shot: ComicDramaShot) => ComicDramaShot) => {
        mutateProject(projectId, (current) => ({
            ...current,
            episodes: getProjectEpisodes(current).map((ep) =>
                ep.shots.some((item) => item.id === shotId)
                    ? { ...ep, shots: ep.shots.map((item) => (item.id === shotId ? updater(item) : item)) }
                    : ep,
            ),
        }));
    };

    const patchShot = (projectId: string, shotId: string, patch: Partial<ComicDramaShot>) => {
        mutateShotById(projectId, shotId, (item) => ({ ...item, ...patch }));
    };

    const runSingleShotVideo = async (projectId: string, shotId: string, signal?: AbortSignal) => {
        const currentProject = getLatestProject(projectId);
        const shot = currentProject
            ? getProjectEpisodes(currentProject)
                  .flatMap((ep) => ep.shots)
                  .find((item) => item.id === shotId)
            : undefined;
        if (!currentProject || !shot) return;
        adjustShotGenerating(shotId, 1);
        patchShot(projectId, shotId, { videoStatus: "loading", videoError: undefined });
        try {
            const stored = await generateShotVideo(effectiveConfig, currentProject, shot, {
                signal,
                onTaskCreated: (task) => {
                    mutateShotById(projectId, shotId, (item) => (!item.video?.url && !item.videoTask ? { ...item, videoTask: task } : item));
                },
            });
            const media = {
                id: nanoid(),
                createdAt: new Date().toISOString(),
                url: stored.url,
                storageKey: stored.storageKey,
                width: stored.width,
                height: stored.height,
                mimeType: stored.mimeType,
                durationMs: stored.durationMs,
            };
            const remaining = adjustShotGenerating(shotId, -1);
            mutateShotById(projectId, shotId, (item) => {
                const baseHistory = item.videoHistory?.length ? item.videoHistory : item.video ? [item.video] : [];
                return {
                    ...item,
                    videoStatus: remaining > 0 ? "loading" : "success",
                    videoError: undefined,
                    videoTask: undefined,
                    // 已有成片时保持当前正在看的版本不动，不打断预览；还没有成片时自动采用第一条出好的视频
                    video: item.video?.url ? item.video : media,
                    videoHistory: [...baseHistory, media],
                };
            });
        } catch (error) {
            const remaining = adjustShotGenerating(shotId, -1);
            const msg = error instanceof Error ? error.message : "视频生成失败";
            mutateShotById(projectId, shotId, (item) => ({
                ...item,
                videoStatus: remaining > 0 ? "loading" : item.video?.url ? "success" : "error",
                videoError: msg,
                ...(isVideoTaskFailed(error) ? { videoTask: undefined } : {}),
            }));
            throw error;
        }
    };

    const handleGenerateShotVideos = (shotId: string, count = 1) => {
        if (!project) return;
        const shot = project.shots.find((item) => item.id === shotId);
        if (!shot || !ensureAiReady("video", shot.videoModel)) return;
        const total = Math.max(1, Math.min(4, Math.floor(count) || 1));
        for (let i = 0; i < total; i += 1) {
            void runSingleShotVideo(project.id, shot.id).catch((error) =>
                message.error(error instanceof Error ? error.message : "视频生成失败"),
            );
        }
        if (total > 1) {
            message.info(`已为 ${episodeCode}-视频${shot.sequence} 同时发起 ${total} 条生成任务`);
        }
    };

    const handleResumeShotVideo = async (shotId: string) => {
        if (!project || !ensureAiReady("video")) return;
        const shot = project.shots.find((item) => item.id === shotId);
        if (!shot?.videoTask) return;
        patchShot(project.id, shotId, { videoStatus: "loading", videoError: undefined });
        try {
            const stored = await resumeShotVideoTask(effectiveConfig, project, shot);
            if (!stored) return;
            const media = {
                id: nanoid(),
                createdAt: new Date().toISOString(),
                url: stored.url,
                storageKey: stored.storageKey,
                width: stored.width,
                height: stored.height,
                mimeType: stored.mimeType,
                durationMs: stored.durationMs,
            };
            mutateShotById(project.id, shotId, (item) => {
                const baseHistory = item.videoHistory?.length ? item.videoHistory : item.video ? [item.video] : [];
                return { ...item, videoStatus: "success", videoError: undefined, videoTask: undefined, video: media, videoHistory: [...baseHistory, media] };
            });
            message.success(`镜头 #${shot.sequence} 视频已取回`);
        } catch (error) {
            const msg = error instanceof Error ? error.message : "查询视频任务失败";
            patchShot(project.id, shotId, {
                videoStatus: "error",
                videoError: msg,
                ...(isVideoTaskFailed(error) ? { videoTask: undefined } : {}),
            });
            message.error(msg);
        }
    };

    const handleBindPrevTailFrame = async (shotId: string, file: File) => {
        if (!project) return;
        try {
            const uploaded = await uploadImage(file);
            const media = {
                id: nanoid(),
                createdAt: new Date().toISOString(),
                url: uploaded.url,
                storageKey: uploaded.storageKey,
                publicUrl: uploaded.publicUrl,
                width: uploaded.width,
                height: uploaded.height,
                mimeType: uploaded.mimeType,
            };
            patchShot(project.id, shotId, { image: { ...media, tailFrame: true }, usePrevLastFrame: true });
            message.success("已抓取上一镜尾帧作为本镜衔接参考");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "抓取尾帧失败");
        }
    };

    const handleClearPrevTailFrame = (shotId: string) => {
        if (!project) return;
        patchShot(project.id, shotId, { image: undefined, usePrevLastFrame: false });
    };

    const generateStoryboard = async (targets: ComicDramaShot[]) => {
        if (!project || batchAbortRef.current || !targets.length) return;
        for (const model of new Set(targets.map((shot) => shot.imageModel))) {
            if (!ensureAiReady("image", model)) return;
        }
        const controller = new AbortController();
        batchAbortRef.current = controller;
        let completed = 0;
        let failed = 0;
        const progress = () => setBatchLabel(`分镜预演 ${completed}/${targets.length}`);
        progress();
        try {
            await runWithConcurrency(targets, batchConcurrency, controller.signal, async (shot) => {
                patchShot(project.id, shot.id, { imageStatus: "loading", imageError: undefined });
                try {
                    const images = await generateShotKeyframeImage(effectiveConfig, project, shot, controller.signal, targets);
                    controller.signal.throwIfAborted();
                    const versions = images.map((image) => ({ ...image, id: nanoid(), createdAt: new Date().toISOString() }));
                    mutateShotById(project.id, shot.id, (current) => ({
                        ...current,
                        imageStatus: "success",
                        imageHistory: [...(current.imageHistory || []), ...versions],
                    }));
                } catch (error) {
                    if (controller.signal.aborted) {
                        patchShot(project.id, shot.id, { imageStatus: shot.image || shot.imageHistory?.length ? "success" : "idle" });
                        return;
                    }
                    failed++;
                    patchShot(project.id, shot.id, { imageStatus: "error", imageError: error instanceof Error ? error.message : "预演图生成失败" });
                }
                completed++;
                progress();
            });
            if (controller.signal.aborted) message.info("已停止预演，已完成的候选图已保留");
            else if (failed) message.warning(`${failed} 个片段未能生成，请查看对应片段的提示`);
            else message.success(`${completed} 个片段的预演图已就绪，请选图后采用`);
        } finally {
            batchAbortRef.current = null;
            setBatchLabel("");
        }
    };

    const runBatchShotTargets = async (targets: ComicDramaShot[]) => {
        if (!project || !ensureAiReady("video")) return;
        if (!targets.length) return message.info("所选分镜均已生成视频");
        const controller = new AbortController();
        batchAbortRef.current = controller;
        let done = 0;
        let failed = 0;
        let running = 0;
        const syncLabel = () => setBatchLabel(`批量视频 ${done + failed}/${targets.length} · 并发 ${running}`);
        syncLabel();
        try {
            await runWithConcurrency(targets, batchConcurrency, controller.signal, async (shot) => {
                running += 1;
                syncLabel();
                try {
                    await runSingleShotVideo(project.id, shot.id, controller.signal);
                    done += 1;
                } catch {
                    if (!controller.signal.aborted) failed += 1;
                } finally {
                    running -= 1;
                    syncLabel();
                }
            });
            message.success(`视频批量出片完成：成功 ${done} 个${failed ? `，失败 ${failed} 个` : ""}`);
        } finally {
            batchAbortRef.current = null;
            setBatchLabel("");
        }
    };

    const handleBatchShotVideos = async () => {
        if (!project) return;
        const targets = project.shots.filter((item) => !item.video?.url);
        await runBatchShotTargets(targets);
    };

    const handleBatchGenerateEpisodes = async (episodeIds: string[]) => {
        if (!project || !episodeIds.length) return;
        const idSet = new Set(episodeIds);
        const targets = episodes.filter((ep) => idSet.has(ep.id)).flatMap((ep) => ep.shots.filter((shot) => !shot.video?.url));
        await runBatchShotTargets(targets);
    };

    const handleStopBatch = () => {
        batchAbortRef.current?.abort();
        message.info("已请求停止批量任务");
    };

    const handleSendToCanvas = () => {
        if (!project) return;
        if (!project.shots.length && !project.assets.some((item) => item.imageUrl)) {
            return message.warning("当前项目还没有可发到画布的设定图或分镜");
        }
        openDramaCanvas(buildCanvasFromDramaProject(project));
    };

    const handleExportVideos = async (episodeId?: string) => {
        if (!project) return;
        setExportingZip(true);
        try {
            const targetProject = episodeId ? withActiveEpisode(project, episodeId) : project;
            const { exported, failed } = await exportDramaVideosZip(targetProject);
            if (!exported) return message.warning("当前分集没有可导出的已生成视频");
            if (failed.length) {
                message.warning(`已导出 ${exported} 个视频，${failed.length} 个失败：${failed.join("、")}`);
            } else {
                message.success(`已打包导出 ${exported} 个分镜视频`);
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : "导出视频失败";
            message.error(msg);
        } finally {
            setExportingZip(false);
        }
    };

    const addNewShot = (insertAfterIndex?: number) => {
        if (!project) return;
        const next = createEmptyShot(project.shots.length + 1, project.defaultSeconds);
        mutateProject(project.id, (current) => {
            const copy = [...current.shots];
            if (typeof insertAfterIndex === "number" && insertAfterIndex >= 0 && insertAfterIndex < copy.length) {
                copy.splice(insertAfterIndex + 1, 0, next);
            } else {
                copy.push(next);
            }
            return { ...current, shots: reindexShots(copy) };
        });
        setStage("shots");
        setActiveShotId(next.id);
    };

    const moveShot = (shotId: string, direction: -1 | 1) => {
        if (!project) return;
        mutateProject(project.id, (current) => {
            const index = current.shots.findIndex((item) => item.id === shotId);
            const nextIndex = index + direction;
            if (index === -1 || nextIndex < 0 || nextIndex >= current.shots.length) return current;
            const copy = [...current.shots];
            const [item] = copy.splice(index, 1);
            copy.splice(nextIndex, 0, item);
            return { ...current, shots: reindexShots(copy) };
        });
    };

    const deleteShot = (shotId: string) => {
        if (!project) return;
        const idx = project.shots.findIndex((item) => item.id === shotId);
        const nextShots = reindexShots(project.shots.filter((item) => item.id !== shotId));
        mutateProject(project.id, (current) => ({ ...current, shots: nextShots }));
        if (activeShotId === shotId) {
            setActiveShotId(nextShots[Math.max(0, idx - 1)]?.id || nextShots[0]?.id || "");
        }
    };

    const handleToggleAssetRefForActiveShot = (assetId: string) => {
        if (!project || !activeShot) return;
        const exists = activeShot.assetIds.includes(assetId);
        const asset = project.assets.find((a) => a.id === assetId);
        const nextAssetIds = exists ? activeShot.assetIds.filter((id) => id !== assetId) : [...activeShot.assetIds, assetId];
        let nextVideoPrompt = activeShot.videoPrompt;
        if (!exists && asset?.name && !nextVideoPrompt.includes(`@${asset.name}`)) {
            nextVideoPrompt = nextVideoPrompt ? `${nextVideoPrompt.trimEnd()} @${asset.name}` : `@${asset.name} `;
        }
        patchShot(project.id, activeShot.id, { assetIds: nextAssetIds, videoPrompt: nextVideoPrompt });
    };

    const handleMatchMentionsForActiveShot = () => {
        if (!project || !activeShot) return;
        const matched = collectShotAssetIds(project, activeShot);
        const addedCount = matched.filter((id) => !activeShot.assetIds.includes(id)).length;
        patchShot(project.id, activeShot.id, { assetIds: matched });
        if (addedCount > 0) {
            message.success(`已自动匹配并关联 ${addedCount} 个正文 @ 角色/场景`);
        } else {
            message.info(`正文中的 @ 角色/场景已全部关联（当前共 ${matched.length} 项）`);
        }
    };

    const handleSelectVideoVersion = (media: ComicDramaVideoMedia) => {
        if (!project || !activeShot) return;
        patchShot(project.id, activeShot.id, { video: media });
    };

    const handleDeleteVideoVersion = (media: ComicDramaVideoMedia) => {
        if (!project || !activeShot) return;
        mutateProject(project.id, (current) => ({
            ...current,
            shots: current.shots.map((item) => {
                if (item.id !== activeShot.id) return item;
                const baseHistory = item.videoHistory?.length ? item.videoHistory : item.video ? [item.video] : [];
                const targetIdx = baseHistory.findIndex((entry) => (entry.id && media.id ? entry.id === media.id : entry.url === media.url));
                if (targetIdx === -1) return item;
                const nextHistory = baseHistory.filter((_, idx) => idx !== targetIdx);
                const removingCurrent = Boolean(item.video && (item.video.id && media.id ? item.video.id === media.id : item.video.url === media.url));
                const nextVideo = removingCurrent ? nextHistory[Math.min(targetIdx, nextHistory.length - 1)] : item.video;
                return {
                    ...item,
                    video: nextVideo,
                    videoHistory: nextHistory,
                    videoStatus: nextVideo ? "success" : item.videoStatus === "loading" ? "loading" : "idle",
                };
            }),
        }));
    };

    const filteredAssets = useMemo(() => {
        const query = assetSearch.trim().toLowerCase();
        return project?.assets.filter((asset) => {
            if (assetFilter !== "all" && asset.kind !== assetFilter) return false;
            if (assetEpisode !== "all" && asset.episodeIds?.length && !asset.episodeIds.includes(assetEpisode)) return false;
            if (assetStatus === "missing" && asset.imageUrl) return false;
            if (assetStatus === "ready" && !asset.imageUrl) return false;
            if (assetStatus === "refs" && !asset.referenceImages?.length) return false;
            return !query || [asset.name, asset.description].some((value) => value.toLowerCase().includes(query));
        }) ?? [];
    }, [assetFilter, assetSearch, assetStatus, assetEpisode, project?.assets]);
    const pendingAssets = filteredAssets.filter((asset) => !asset.imageUrl && asset.status !== "loading");
    const createKind = assetFilter === "all" ? "character" : assetFilter;
    const createLabel = assetFilter === "all" ? "新建资产" : `新建${assetKinds[assetFilter].label}`;

    const isBatchBusy = Boolean(batchLabel);

    const projectImageSettingsConfig = useMemo<AiConfig>(
        () => ({
            ...effectiveConfig,
            size: project?.imageSize || project?.aspectRatio || effectiveConfig.size || "16:9",
            quality: project?.imageQuality || effectiveConfig.quality || "auto",
            count: project?.imageCount || "1",
            background: project?.imageBackground ?? "",
        }),
        [effectiveConfig, project?.aspectRatio, project?.imageBackground, project?.imageCount, project?.imageQuality, project?.imageSize],
    );

    const projectVideoSettingsConfig = useMemo<AiConfig>(
        () => ({
            ...effectiveConfig,
            vquality: project?.resolution || effectiveConfig.vquality || "720",
            size: project?.videoSize || project?.aspectRatio || effectiveConfig.size || "16:9",
            videoSeconds: project?.defaultSeconds || effectiveConfig.videoSeconds || "6",
            videoMode: project?.videoMode || "reference",
        }),
        [effectiveConfig, project?.aspectRatio, project?.defaultSeconds, project?.resolution, project?.videoMode, project?.videoSize],
    );

    const handleProjectImageConfigChange = (key: keyof AiConfig, value: string) => {
        if (!project) return;
        if (key === "size") updateProject(project.id, { imageSize: value });
        else if (key === "quality") updateProject(project.id, { imageQuality: value });
        else if (key === "count") updateProject(project.id, { imageCount: value });
        else if (key === "background") updateProject(project.id, { imageBackground: value });
    };

    const handleProjectVideoConfigChange = (key: keyof AiConfig, value: string) => {
        if (!project) return;
        if (key === "vquality") {
            mutateProject(project.id, (current) => ({
                ...current,
                resolution: value,
                episodes: getProjectEpisodes(current).map((ep) => ({
                    ...ep,
                    shots: ep.shots.map((item) => (item.resolution ? { ...item, resolution: undefined } : item)),
                })),
            }));
        } else if (key === "size") updateProject(project.id, { videoSize: value });
        else if (key === "videoMode") updateProject(project.id, { videoMode: value });
        else if (key === "videoSeconds") {
            mutateProject(project.id, (current) => ({
                ...current,
                defaultSeconds: value,
                episodes: getProjectEpisodes(current).map((ep) => ({
                    ...ep,
                    shots: ep.shots.map((item) => ({ ...item, durationSeconds: value })),
                })),
            }));
        }
    };

    if (!hydrated) {
        return <main className="flex h-full items-center justify-center bg-background text-sm text-muted-foreground">正在加载喵呜漫剧...</main>;
    }

    // ==================== 主页项目大厅（/ 或 /comic-drama） ====================
    if (mode === "home" || !project) {
        return (
            <main className="h-full overflow-y-auto bg-background text-foreground">
                <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8">
                    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
                        <h1 className="text-xl font-semibold tracking-tight">
                            我的漫剧项目
                            <span className="ml-2 text-sm font-normal text-muted-foreground">({projects.length})</span>
                        </h1>
                        <div className="flex items-center gap-2">
                            <Button
                                className="!h-9 !rounded-lg !px-4"
                                icon={<ScanSearch className="size-4" />}
                                onClick={() => navigate("/video-reverse")}
                            >
                                从视频反推
                            </Button>
                            <Button type="primary" className="!h-9 !rounded-lg !px-4" icon={<Plus className="size-4" />} onClick={openCreateModal}>
                                新建漫剧项目
                            </Button>
                        </div>
                    </header>

                    {projects.length ? (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {projects.map((item) => {
                                const epList = getProjectEpisodes(item);
                                const totalShots = epList.reduce((acc, ep) => acc + ep.shots.length, 0);
                                const readyVideos = epList.reduce(
                                    (acc, ep) => acc + ep.shots.filter((shot) => Boolean(shot.video?.url)).length,
                                    0,
                                );
                                return (
                                    <div
                                        key={item.id}
                                        role="button"
                                        tabIndex={0}
                                        onClick={() => openDramaProject(item.id)}
                                        onKeyDown={(event) => {
                                            if (event.key === "Enter" || event.key === " ") {
                                                event.preventDefault();
                                                openDramaProject(item.id);
                                            }
                                        }}
                                        className="group relative flex cursor-pointer flex-col rounded-xl border border-border bg-card/95 p-4 text-left transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-center gap-1.5">
                                                <span className="rounded bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-foreground">{item.genre}</span>
                                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">共 {epList.length} 集</span>
                                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{item.aspectRatio}</span>
                                            </div>
                                            <div className="flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                                                <button
                                                    type="button"
                                                    title="重命名项目"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setRenameTarget({ id: item.id, title: item.title });
                                                    }}
                                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground/70 transition hover:bg-accent hover:text-primary"
                                                >
                                                    <Pencil className="size-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    title="删除项目"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        handleDeleteProject(item.id);
                                                    }}
                                                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground/70 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                                                >
                                                    <Trash2 className="size-3.5" />
                                                </button>
                                            </div>
                                        </div>
                                        <h3 className="mt-2.5 truncate text-base font-semibold text-foreground group-hover:text-primary">{item.title}</h3>
                                        <p className="mt-1 line-clamp-2 min-h-[36px] text-xs leading-5 text-muted-foreground">
                                            {item.script.trim() || item.outline?.trim() || item.storySetting?.trim() || "暂无剧本内容，点击进入继续创作"}
                                        </p>
                                        <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                                            <span>
                                                {epList.length} 集 · {item.assets.length} 设定 · {totalShots} 镜 · 成片 {readyVideos}
                                            </span>
                                            <span className="inline-flex items-center gap-0.5 font-medium text-primary">
                                                <span>打开工作台</span>
                                                <ArrowRight className="size-3 transition group-hover:translate-x-0.5" />
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <section className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/40 text-center">
                            <p className="text-sm text-muted-foreground">还没有漫剧项目</p>
                            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                                <Button
                                    className="!h-9 !rounded-lg !px-4"
                                    icon={<ScanSearch className="size-4" />}
                                    onClick={() => navigate("/video-reverse")}
                                >
                                    从视频反推
                                </Button>
                                <Button type="primary" className="!h-9 !rounded-lg !px-5" icon={<Plus className="size-4" />} onClick={openCreateModal}>
                                    新建漫剧项目
                                </Button>
                            </div>
                        </section>
                    )}
                </div>

                {/* 新建项目弹窗 */}
                <Modal
                    title="新建漫剧项目"
                    open={createModalOpen}
                    onCancel={() => setCreateModalOpen(false)}
                    onOk={handleCreateProject}
                    okText="创建并进入"
                    cancelText="取消"
                    width={380}
                    destroyOnHidden
                >
                    <div className="pt-2">
                        <Input
                            autoFocus
                            value={newProjectTitle}
                            onChange={(event) => setNewProjectTitle(event.target.value)}
                            onPressEnter={handleCreateProject}
                            placeholder={`输入项目名称（默认：漫剧项目 ${projects.length + 1}）`}
                            maxLength={60}
                        />
                    </div>
                </Modal>

                {/* 重命名项目弹窗 */}
                <Modal
                    title="重命名项目"
                    open={Boolean(renameTarget)}
                    onCancel={() => setRenameTarget(null)}
                    onOk={handleConfirmRename}
                    okText="保存"
                    cancelText="取消"
                    width={380}
                    destroyOnHidden
                >
                    <div className="pt-2">
                        <Input
                            autoFocus
                            value={renameTarget?.title || ""}
                            onChange={(event) => setRenameTarget((prev) => (prev ? { ...prev, title: event.target.value } : null))}
                            onPressEnter={handleConfirmRename}
                            placeholder="请输入新的项目名称"
                            maxLength={60}
                        />
                    </div>
                </Modal>
            </main>
        );
    }

    const matchedStylePreset = VISUAL_STYLE_PRESETS.find((item) => item.value === project.visualStyle);

    // ==================== 漫剧专业分镜视频工作台（浮岛双层表面 + 极简单行顶栏 + 浅深双主题） ====================
    return (
        <div className="flex h-full w-full overflow-hidden bg-background text-foreground">
            {/* 最左侧 52px 扁平图标导航轨 */}
            <aside className="flex w-[52px] shrink-0 flex-col items-center justify-between border-r border-border/50 py-2.5 select-none">
                <div className="flex flex-col items-center gap-1.5">
                    <Tooltip title="返回项目列表" placement="right">
                        <Link
                            to="/"
                            className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-500 text-white shadow-sm shadow-teal-500/25 transition hover:opacity-90"
                        >
                            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M5 10.5V5.5l4 3h6l4-3v5a7 7 0 0 1-14 0Z" />
                                <circle cx="9.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
                                <circle cx="14.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
                            </svg>
                        </Link>
                    </Tooltip>

                    <div className="my-1.5 h-px w-5 bg-border/70" />

                    <Tooltip title="剧本创作" placement="right">
                        <button
                            type="button"
                            onClick={() => setStage("script")}
                            className={cn(
                                "flex size-9 cursor-pointer items-center justify-center rounded-xl transition",
                                stage === "script"
                                    ? "bg-accent text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <BookOpen className="size-[17px]" />
                        </button>
                    </Tooltip>

                    <Tooltip title="角色与场景图库" placement="right">
                        <button
                            type="button"
                            onClick={() => setStage("assets")}
                            className={cn(
                                "flex size-9 cursor-pointer items-center justify-center rounded-xl transition",
                                stage === "assets"
                                    ? "bg-accent text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <Users className="size-[17px]" />
                        </button>
                    </Tooltip>

                    <Tooltip title="分集视频" placement="right">
                        <button
                            type="button"
                            onClick={() => setStage("episodes")}
                            className={cn(
                                "flex size-9 cursor-pointer items-center justify-center rounded-xl transition",
                                stage === "episodes" || stage === "shots"
                                    ? "bg-accent text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <Film className="size-[17px]" />
                        </button>
                    </Tooltip>

                    <div className="my-1.5 h-px w-5 bg-border/70" />

                    <Tooltip title="本项目的无限画布" placement="right">
                        <button
                            type="button"
                            aria-label="本项目的无限画布"
                            onClick={() => openDramaCanvas()}
                            className="flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            <LayoutGrid className="size-[17px]" />
                        </button>
                    </Tooltip>

                    <Tooltip title="我的素材库" placement="right">
                        <Link
                            to="/assets"
                            className="flex size-9 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            <Layers className="size-[17px]" />
                        </Link>
                    </Tooltip>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                    <Tooltip title="模型与渠道配置" placement="right">
                        <button
                            type="button"
                            onClick={() => openConfigDialog(false, "channels")}
                            className="flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            <SlidersHorizontal className="size-[17px]" />
                        </button>
                    </Tooltip>
                    <Tooltip title="全局设置" placement="right">
                        <Link
                            to="/config"
                            className="flex size-9 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            <Settings2 className="size-[17px]" />
                        </Link>
                    </Tooltip>
                    <Tooltip title={theme === "dark" ? "切换到清新浅色" : "切换到护眼暗色"} placement="right">
                        <button
                            type="button"
                            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                            className="flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            {theme === "dark" ? <Sun className="size-[17px]" /> : <Moon className="size-[17px]" />}
                        </button>
                    </Tooltip>
                </div>
            </aside>

            {/* 右侧主容器：单行极简顶栏 + 浮岛工作区 */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                {/* ===== 单行 48px 极简扁平顶栏（无边框、融入底色） ===== */}
                <header className="flex h-12 shrink-0 items-center justify-between gap-3 px-3 select-none">
                    {/* 左侧：展开资产库 + 面包屑阶段切换 + 项目 / 分集 */}
                    <div className="flex min-w-0 items-center gap-1 text-xs">
                        {stage === "shots" && !assetPanelOpen ? (
                            <Tooltip title="展开资产库">
                                <button
                                    type="button"
                                    onClick={() => setAssetPanelOpen(true)}
                                    className="mr-1 inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                >
                                    <PanelLeftOpen className="size-4" />
                                </button>
                            </Tooltip>
                        ) : null}

                        <nav className="flex items-center gap-0.5">
                            <button
                                type="button"
                                onClick={() => setStage("script")}
                                className={cn(
                                    "inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 font-medium transition",
                                    stage === "script"
                                        ? "bg-accent text-primary font-semibold"
                                        : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                                )}
                            >
                                <span>剧本</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setStage("assets")}
                                className={cn(
                                    "inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 font-medium transition",
                                    stage === "assets"
                                        ? "bg-accent text-primary font-semibold"
                                        : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                                )}
                            >
                                <span>资产库</span>
                                {stats.assetCount > 0 ? (
                                    <span className="font-mono text-[10.5px] opacity-65">
                                        {stats.assetReady}/{stats.assetCount}
                                    </span>
                                ) : null}
                            </button>
                            <button
                                type="button"
                                onClick={() => setStage("episodes")}
                                className={cn(
                                    "inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 font-medium transition",
                                    stage === "episodes"
                                        ? "bg-accent text-primary font-semibold"
                                        : stage === "shots"
                                          ? "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                          : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                                )}
                            >
                                <span>分集视频</span>
                                <span className="font-mono text-[10.5px] opacity-65">{episodes.length}集</span>
                            </button>
                        </nav>

                        {stage === "shots" && activeEpisode ? (
                            <>
                                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
                                <Select
                                    size="small"
                                    variant="borderless"
                                    value={activeEpisode.id}
                                    onChange={(epId) => handleSelectEpisode(epId, "shots")}
                                    options={episodes.map((ep) => ({
                                        label: `第 ${ep.number} 集 · ${ep.title}`,
                                        value: ep.id,
                                    }))}
                                    popupMatchSelectWidth={180}
                                    className="min-w-[120px] max-w-[210px] font-semibold [&_.ant-select-selection-item]:!text-xs"
                                />
                                <Tooltip title="新增一集">
                                    <button
                                        type="button"
                                        onClick={() => handleAddEpisode(true)}
                                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                    >
                                        <Plus className="size-3.5" />
                                    </button>
                                </Tooltip>
                            </>
                        ) : (
                            <>
                                <span className="mx-1 text-border">/</span>
                                <Select
                                    size="small"
                                    variant="borderless"
                                    value={project.id}
                                    onChange={(id) => openDramaProject(id)}
                                    options={projects.map((item) => ({ label: item.title, value: item.id }))}
                                    className="min-w-[100px] max-w-[200px] font-medium [&_.ant-select-selection-item]:!text-xs"
                                />
                            </>
                        )}
                    </div>

                    {/* 右侧：当前阶段核心扁平参数 + 风格库 + 更多模型设置 + 主操作 */}
                    <div className="flex shrink-0 items-center gap-1 text-xs">
                        {isBatchBusy ? (
                            <span className="mr-1 inline-flex h-7 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-[11px] font-medium text-primary">
                                <LoaderCircle className="size-3 animate-spin" />
                                <span className="max-w-[180px] truncate">{batchLabel}</span>
                            </span>
                        ) : null}

                        {stage === "shots" || stage === "episodes" ? (
                            <>
                                <ModelPicker
                                    config={effectiveConfig}
                                    capability="video"
                                    value={project.videoModel || effectiveConfig.videoModel}
                                    onChange={(videoModel) =>
                                        mutateProject(project.id, (current) => ({
                                            ...current,
                                            videoModel,
                                            episodes: getProjectEpisodes(current).map((ep) => ({
                                                ...ep,
                                                shots: ep.shots.map((item) => (item.videoModel ? { ...item, videoModel: undefined } : item)),
                                            })),
                                        }))
                                    }
                                    onMissingConfig={() => openConfigDialog(false, "channels")}
                                    placeholder="选择视频模型"
                                    className="!h-8 !min-w-0 !max-w-[172px] !rounded-lg !border-0 !bg-transparent !px-2.5 !text-xs !font-medium !text-foreground !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                                />
                                <CanvasVideoSettingsPopover
                                    config={projectVideoSettingsConfig}
                                    onConfigChange={handleProjectVideoConfigChange}
                                    placement="bottomRight"
                                    buttonClassName="!h-8 !max-w-[210px] !justify-start !rounded-lg !border-0 !bg-transparent !px-2.5 !text-xs !font-medium !text-foreground hover:!bg-black/5 dark:hover:!bg-white/10"
                                />
                            </>
                        ) : stage === "assets" ? (
                            <>
                                <ModelPicker
                                    config={effectiveConfig}
                                    capability="image"
                                    value={project.imageModel || effectiveConfig.imageModel}
                                    onChange={(imageModel) => updateProject(project.id, { imageModel })}
                                    onMissingConfig={() => openConfigDialog(false, "channels")}
                                    placeholder="选择生图模型"
                                    className="!h-8 !min-w-0 !max-w-[172px] !rounded-lg !border-0 !bg-transparent !px-2.5 !text-xs !font-medium !text-foreground !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                                />
                                <CanvasImageSettingsPopover
                                    config={projectImageSettingsConfig}
                                    onConfigChange={handleProjectImageConfigChange}
                                    placement="bottomRight"
                                    buttonClassName="!h-8 !max-w-[170px] !justify-start !rounded-lg !border-0 !bg-transparent !px-2.5 !text-xs !font-medium !text-foreground hover:!bg-black/5 dark:hover:!bg-white/10"
                                />
                            </>
                        ) : (
                            <ModelPicker
                                config={effectiveConfig}
                                capability="text"
                                value={project.textModel || effectiveConfig.textModel}
                                onChange={(textModel) => updateProject(project.id, { textModel })}
                                onMissingConfig={() => openConfigDialog(false, "channels")}
                                placeholder="选择编剧模型"
                                className="!h-8 !min-w-0 !max-w-[180px] !rounded-lg !border-0 !bg-transparent !px-2.5 !text-xs !font-medium !text-foreground !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                            />
                        )}

                        {/* 风格库 Popover */}
                        <Popover
                            trigger="click"
                            placement="bottomRight"
                            arrow={false}
                            content={
                                <div className="w-[260px] space-y-2.5 p-1">
                                    <div className="text-xs font-semibold text-foreground">画面风格库</div>
                                    <div className="grid grid-cols-2 gap-1.5">
                                        {VISUAL_STYLE_PRESETS.map((preset) => {
                                            const selected = project.visualStyle === preset.value;
                                            return (
                                                <button
                                                    key={preset.label}
                                                    type="button"
                                                    onClick={() => updateProject(project.id, { visualStyle: preset.value })}
                                                    className={cn(
                                                        "flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition",
                                                        selected
                                                            ? "border-primary bg-accent font-medium text-primary"
                                                            : "border-border/70 text-foreground hover:border-primary/40 hover:bg-muted/50",
                                                    )}
                                                >
                                                    <span className="truncate">{preset.label}</span>
                                                    {selected ? <Check className="size-3 shrink-0" /> : null}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <Input.TextArea
                                        rows={2}
                                        value={project.visualStyle}
                                        onChange={(event) => updateProject(project.id, { visualStyle: event.target.value })}
                                        placeholder="自定义画面风格描述..."
                                        className="!text-xs"
                                    />
                                </div>
                            }
                        >
                            <button
                                type="button"
                                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                            >
                                <Palette className="size-3.5 text-muted-foreground" />
                                <span>{matchedStylePreset ? matchedStylePreset.label : "风格库"}</span>
                            </button>
                        </Popover>

                        {/* 全部模型与并发设置 Popover */}
                        <Popover
                            trigger="click"
                            placement="bottomRight"
                            arrow={false}
                            content={
                                <div className="w-[300px] space-y-3 p-1 text-xs">
                                    <div className="flex items-center justify-between">
                                        <span className="font-semibold text-foreground">项目模型与全局配置</span>
                                        <button
                                            type="button"
                                            onClick={() => openConfigDialog(false, "channels")}
                                            className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                                        >
                                            管理渠道
                                        </button>
                                    </div>

                                    <div className="space-y-1.5">
                                        <div className="text-[11px] text-muted-foreground">生图模型与规格</div>
                                        <div className="flex items-center gap-1.5">
                                            <ModelPicker
                                                fullWidth
                                                config={effectiveConfig}
                                                capability="image"
                                                value={project.imageModel || effectiveConfig.imageModel}
                                                onChange={(imageModel) => updateProject(project.id, { imageModel })}
                                                onMissingConfig={() => openConfigDialog(false, "channels")}
                                                placeholder="选择生图模型"
                                                className="!h-7 !rounded-lg !text-xs"
                                            />
                                            <CanvasImageSettingsPopover
                                                config={projectImageSettingsConfig}
                                                onConfigChange={handleProjectImageConfigChange}
                                                placement="bottomRight"
                                                buttonClassName="!h-7 !max-w-[116px] !shrink-0 !rounded-lg !border !border-border !bg-background !px-2 !text-[11px] !text-foreground"
                                            />
                                        </div>
                                    </div>

                                    <div className="space-y-1.5">
                                        <div className="text-[11px] text-muted-foreground">生视频模型与规格</div>
                                        <div className="flex items-center gap-1.5">
                                            <ModelPicker
                                                fullWidth
                                                config={effectiveConfig}
                                                capability="video"
                                                value={project.videoModel || effectiveConfig.videoModel}
                                                onChange={(videoModel) =>
                                                    mutateProject(project.id, (current) => ({
                                                        ...current,
                                                        videoModel,
                                                        episodes: getProjectEpisodes(current).map((ep) => ({
                                                            ...ep,
                                                            shots: ep.shots.map((item) => (item.videoModel ? { ...item, videoModel: undefined } : item)),
                                                        })),
                                                    }))
                                                }
                                                onMissingConfig={() => openConfigDialog(false, "channels")}
                                                placeholder="选择视频模型"
                                                className="!h-7 !rounded-lg !text-xs"
                                            />
                                            <CanvasVideoSettingsPopover
                                                config={projectVideoSettingsConfig}
                                                onConfigChange={handleProjectVideoConfigChange}
                                                placement="bottomRight"
                                                buttonClassName="!h-7 !max-w-[116px] !shrink-0 !rounded-lg !border !border-border !bg-background !px-2 !text-[11px] !text-foreground"
                                            />
                                        </div>
                                    </div>

                                    <div className="space-y-1.5">
                                        <div className="text-[11px] text-muted-foreground">编剧 / 拆镜文本模型</div>
                                        <ModelPicker
                                            fullWidth
                                            config={effectiveConfig}
                                            capability="text"
                                            value={project.textModel || effectiveConfig.textModel}
                                            onChange={(textModel) => updateProject(project.id, { textModel })}
                                            onMissingConfig={() => openConfigDialog(false, "channels")}
                                            placeholder="选择文本模型"
                                            className="!h-7 !rounded-lg !text-xs"
                                        />
                                    </div>

                                    <div className="flex items-center justify-between border-t border-border/70 pt-2.5">
                                        <span className="text-[11px] text-muted-foreground">批量任务最大并发数</span>
                                        <InputNumber
                                            size="small"
                                            min={1}
                                            max={50}
                                            precision={0}
                                            value={batchConcurrency}
                                            onChange={updateBatchConcurrency}
                                            className="!w-20"
                                        />
                                    </div>
                                </div>
                            }
                        >
                            <Tooltip title="全部模型与并发设置">
                                <button
                                    type="button"
                                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                >
                                    <SlidersHorizontal className="size-3.5" />
                                </button>
                            </Tooltip>
                        </Popover>

                        <div className="mx-1 h-4 w-px bg-border/70" />

                        {stage === "script" ? (
                            <Select<ComicDramaAspectRatio>
                                aria-label="项目默认画面比例"
                                variant="borderless"
                                size="small"
                                value={project.aspectRatio}
                                options={["9:16", "16:9", "1:1"].map((value) => ({ value, label: value }))}
                                onChange={(aspectRatio) => updateProject(project.id, { aspectRatio })}
                                className="min-w-[78px] [&_.ant-select-selection-item]:!text-xs"
                            />
                        ) : (
                            <button
                                type="button"
                                disabled={exportingZip || !stats.videoReady}
                                onClick={() => void handleExportVideos()}
                                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                <Download className="size-3.5" />
                                <span>导出成片</span>
                            </button>
                        )}
                    </div>
                </header>

                {/* ===== 浮岛工作区容器 ===== */}
                <div className="flex min-h-0 flex-1 gap-2 overflow-hidden px-2 pb-2">
                    {/* ==================== 分集视频列表页 ==================== */}
                    {stage === "episodes" && activeEpisode ? (
                        <StudioEpisodesView
                            episodes={episodes}
                            activeEpisodeId={activeEpisode.id}
                            assets={project.assets}
                            aspectRatioHint={project.videoSize || project.aspectRatio}
                            shotGeneratingCounts={shotGeneratingCounts}
                            isBatchBusy={isBatchBusy}
                            onAddEpisode={() => handleAddEpisode(false)}
                            onOpenEpisodeShots={(epId) => handleSelectEpisode(epId, "shots")}
                            onPreviewEpisode={(epId) => {
                                handleSelectEpisode(epId, "shots");
                                setStoryboardOpen(true);
                            }}
                            onOpenEpisodeScript={(epId) => handleSelectEpisode(epId, "script")}
                            onRenameEpisode={handleRenameEpisode}
                            onDuplicateEpisode={handleDuplicateEpisode}
                            onDeleteEpisodes={handleDeleteEpisodes}
                            onBatchGenerateEpisodes={(ids) => void handleBatchGenerateEpisodes(ids)}
                            onStopBatch={handleStopBatch}
                            onExportEpisodeVideos={(epId) => void handleExportVideos(epId)}
                        />
                    ) : null}

                    {/* ==================== 阶段 03：单集分镜视频剪辑台 ==================== */}
                    {stage === "shots" ? (
                        <>
                            {/* 左侧：可折叠资产库浮岛 */}
                            {assetPanelOpen ? (
                                <StudioReferencePanel
                                    shot={activeShot}
                                    assets={project.assets}
                                    episodes={episodes}
                                    onToggleAssetRef={handleToggleAssetRefForActiveShot}
                                    onMatchMentions={handleMatchMentionsForActiveShot}
                                    onToggleIncludeAssetRefs={(checked) => {
                                        if (activeShot) patchShot(project.id, activeShot.id, { includeAssetRefs: checked });
                                    }}
                                    onGenerateAssetImage={(assetId) => void handleGenerateAssetImage(assetId)}
                                    onQuickUploadAssets={(kind, files) => void handleQuickUploadAssets(kind, files)}
                                    onOpenCreateAsset={openCreateAssetModal}
                                    onOpenEditAsset={openEditAssetModal}
                                    onRenameAsset={handleRenameAsset}
                                    onPreviewImage={(url, title) => setPreviewMedia({ kind: "image", url, title })}
                                    onCollapse={() => setAssetPanelOpen(false)}
                                />
                            ) : null}

                            {/* 右侧：主工作台浮岛（上方左编右看 + 下方片段轨道） */}
                            <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75">
                                <div className="flex min-h-0 flex-1 overflow-hidden">
                                    <StudioShotInspector
                                        project={project}
                                        shot={activeShot}
                                        prevShot={prevShot}
                                        shotIndex={activeShotIndex}
                                        totalShots={project.shots.length}
                                        busy={isBatchBusy}
                                        generatingCount={activeShot ? shotGeneratingCounts[activeShot.id] || 0 : 0}
                                        onUpdateShot={(patch) => {
                                            if (activeShot) patchShot(project.id, activeShot.id, patch);
                                        }}
                                        onMoveShot={(direction) => {
                                            if (activeShot) moveShot(activeShot.id, direction);
                                        }}
                                        onDeleteShot={() => {
                                            if (activeShot) deleteShot(activeShot.id);
                                        }}
                                        onSelectVideoVersion={handleSelectVideoVersion}
                                        onDeleteVideoVersion={handleDeleteVideoVersion}
                                        onGenerateVideo={(count = 1) => {
                                            if (activeShot) handleGenerateShotVideos(activeShot.id, count);
                                        }}
                                        onResumeVideo={() => {
                                            if (activeShot) void handleResumeShotVideo(activeShot.id);
                                        }}
                                        onBindPrevTailFrame={(file) => {
                                            if (activeShot) void handleBindPrevTailFrame(activeShot.id, file);
                                        }}
                                        onClearPrevTailFrame={() => {
                                            if (activeShot) handleClearPrevTailFrame(activeShot.id);
                                        }}
                                        onPreviewImage={(url, title) => setPreviewMedia({ kind: "image", url, title })}
                                    />

                                    <StudioVideoStage
                                        episodeCode={episodeCode}
                                        projectTitle={project.title}
                                        aspectRatioHint={project.videoSize || project.aspectRatio}
                                        episodeSourceVideo={activeEpisode?.sourceVideo}
                                        shots={project.shots}
                                        shot={activeShot}
                                        shotIndex={activeShotIndex}
                                        generatingCount={activeShot ? shotGeneratingCounts[activeShot.id] || 0 : 0}
                                        onSelectShot={setActiveShotId}
                                        onSelectVideoVersion={handleSelectVideoVersion}
                                        onDeleteVideoVersion={handleDeleteVideoVersion}
                                        onGenerateVideo={(count = 1) => {
                                            if (activeShot) handleGenerateShotVideos(activeShot.id, count);
                                        }}
                                        onResumeVideo={() => {
                                            if (activeShot) void handleResumeShotVideo(activeShot.id);
                                        }}
                                        onOpenLightbox={(kind, url, title) => setPreviewMedia({ kind, url, title })}
                                    />
                                </div>

                                <StudioTimelineStrip
                                    shots={project.shots}
                                    activeShotId={activeShot?.id || ""}
                                    shotGeneratingCounts={shotGeneratingCounts}
                                    onSelectShot={setActiveShotId}
                                    onInsertShotAfter={(idx) => addNewShot(idx)}
                                    onAddShotEnd={() => addNewShot()}
                                    toolbarLeft={
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => setStoryboardOpen(true)}
                                                disabled={!activeShot}
                                                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-primary hover:bg-accent disabled:opacity-40"
                                            >
                                                <Clapperboard size={15} />分镜预演
                                            </button>
                                            {isBatchBusy ? (
                                                <button
                                                    type="button"
                                                    onClick={handleStopBatch}
                                                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-rose-500 transition hover:bg-rose-500/10"
                                                >
                                                    <Square className="size-3 fill-current" />
                                                    <span>停止批量</span>
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    disabled={!project.shots.some((item) => !item.video?.url)}
                                                    onClick={() => void handleBatchShotVideos()}
                                                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-foreground transition hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/10"
                                                >
                                                    <Sparkles className="size-3.5 text-primary" />
                                                    <span>批量生成</span>
                                                </button>
                                            )}

                                            <button
                                                type="button"
                                                disabled={!stats.videoReady}
                                                onClick={() => setSequencePreviewOpen(true)}
                                                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-foreground transition hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/10"
                                            >
                                                <PlayCircle className="size-3.5 text-muted-foreground" />
                                                <span>成片预览</span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={openSplitDialog}
                                                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                            >
                                                <Wand2 className="size-3.5 text-muted-foreground" />
                                                <span>智能拆镜</span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => addNewShot()}
                                                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                            >
                                                <Plus className="size-3.5 text-muted-foreground" />
                                                <span>新增片段</span>
                                            </button>
                                        </>
                                    }
                                    toolbarRight={
                                        <>
                                            <span className="mr-1.5 font-mono text-[11px] text-muted-foreground">
                                                已生成{" "}
                                                <strong
                                                    className={cn(
                                                        "font-semibold",
                                                        stats.videoReady === stats.shotCount && stats.shotCount > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-primary",
                                                    )}
                                                >
                                                    {stats.videoReady}/{stats.shotCount}
                                                </strong>
                                            </span>

                                            <button
                                                type="button"
                                                onClick={handleSendToCanvas}
                                                title="将本集分镜和设定图追加到本项目的无限画布"
                                                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                            >
                                                <Maximize2 className="size-3.5" />
                                                <span>发到画布</span>
                                            </button>

                                            <button
                                                type="button"
                                                disabled={!project.shots.length}
                                                onClick={() => {
                                                    exportDramaShotSheet(project);
                                                    message.success("已导出分镜任务表 (.md)");
                                                }}
                                                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground disabled:opacity-35 dark:hover:bg-white/10"
                                            >
                                                <FileSpreadsheet className="size-3.5" />
                                                <span>导出任务表</span>
                                            </button>

                                            <button
                                                type="button"
                                                disabled={exportingZip || !stats.videoReady}
                                                onClick={() => void handleExportVideos()}
                                                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/10"
                                            >
                                                <Download className="size-3.5" />
                                                <span>导出视频包</span>
                                            </button>
                                        </>
                                    }
                                />
                            </div>
                        </>
                    ) : null}

                    <StudioScriptWorkspace
                        key={project.id}
                        project={project}
                        visible={stage === "script"}
                        ensureTextModel={() => ensureAiReady("text")}
                        onSelectEpisode={handleSelectEpisode}
                        onAddEpisode={() => handleAddEpisode(true)}
                        onSplit={openSplitDialog}
                        onExtract={handleExtractAssets}
                        extracting={extractLoading}
                    />

                    {stage === "assets" ? (
                        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75">
                            <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
                                <Segmented
                                    value={assetFilter}
                                    onChange={(value) => setAssetFilter(value as "all" | ComicDramaAssetKind)}
                                    options={[
                                        { label: `全部 (${project.assets.length})`, value: "all" },
                                        ...assetTypes.map((kind) => ({label: `${assetKinds[kind].label} (${project.assets.filter((item) => item.kind === kind).length})`, value: kind})),
                                    ]}
                                />
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <Button type="text" loading={extractLoading} icon={<Sparkles className="size-4 text-primary"/>} onClick={handleExtractAssets}>从剧本提取</Button>
                                    <Dropdown trigger={["click"]} menu={{
                                        items: assetTypes.map((kind) => ({key:kind, label:`导入为${assetKinds[kind].label}（每张图一项）`})),
                                        onClick: ({key}) => { importKind.current = key as ComicDramaAssetKind; importImages.current?.click(); },
                                    }}>
                                        <Button type="text" icon={<Upload size={15}/>}>批量导入</Button>
                                    </Dropdown>
                                    <input ref={importImages} hidden type="file" multiple accept="image/*" aria-label="批量导入设定图" onChange={(event) => {
                                        const files = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith("image/"));
                                        if (files.length) void handleQuickUploadAssets(importKind.current,files);
                                        else message.warning("请选择图片文件");
                                        event.target.value = "";
                                    }}/>
                                    <Button icon={<Plus size={15}/>} onClick={() => openCreateAssetModal(createKind)}>{createLabel}</Button>
                                    {isBatchBusy ? (
                                        <Button danger type="primary" icon={<Square className="size-3 fill-current" />} onClick={handleStopBatch}>停止批量</Button>
                                    ) : (
                                        <Button type="primary" disabled={!pendingAssets.length} title="只生成当前筛选范围内缺少设定图的资产" icon={<ImagePlus size={15}/>} onClick={handleBatchAssetImages}>
                                            批量生成设定图 ({pendingAssets.length})
                                        </Button>
                                    )}
                                    <Button type="text" onClick={() => setStage("episodes")} className="!text-primary">去分集视频<ArrowRight size={14}/></Button>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-5 py-3 text-xs text-muted-foreground">
                                <Input allowClear prefix={<Search size={14} className="mr-1 text-muted-foreground"/>} value={assetSearch} onChange={(e) => setAssetSearch(e.target.value)}
                                    placeholder="搜索名称、特征" className="!w-52 !text-xs"/>
                                <Select aria-label="按集数筛选" className="min-w-32 max-w-48" value={assetEpisode} onChange={setAssetEpisode}
                                    options={[{value:"all",label:"全部集数"}, ...episodes.map((ep) => ({value:ep.id,label:ep.title}))]} />
                                <Select aria-label="按图片筛选" className="min-w-32" value={assetStatus} onChange={setAssetStatus}
                                    options={[{value:"all",label:"全部状态"},{value:"missing",label:"缺设定图"},{value:"ready",label:"已有设定图"},{value:"refs",label:"有生图参考"}]} />
                                <span className="ml-1">共 {filteredAssets.length} 项 · 已有设定图 {filteredAssets.filter((a) => a.imageUrl).length} 项</span>
                                {(assetEpisode !== "all" || assetStatus !== "all" || assetSearch || assetFilter !== "all") && <button className="cursor-pointer text-primary" onClick={resetAssetFilters}>清空筛选</button>}
                                <span className="ml-auto hidden xl:inline">设定图用于分镜，拖图到卡片可添加生图参考</span>
                            </div>

                            <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
                                {!filteredAssets.length ? (
                                    <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-4 text-center">
                                        <Empty description={project.assets.length ? "当前筛选下没有资产" : "从本集剧本提取人物、场景与关键道具，也可以上传图片或手动创建"} />
                                        <div className="flex items-center gap-2">
                                            {project.assets.length ? <Button onClick={resetAssetFilters}>清空筛选</Button> : <Button loading={extractLoading} onClick={handleExtractAssets}>从剧本提取</Button>}
                                            <Button type="primary" icon={<Plus size={15} />} onClick={() => openCreateAssetModal(createKind)}>{createLabel}</Button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4">
                                        {filteredAssets.map((asset) => (
                                            <StudioAssetCard
                                                key={asset.id}
                                                projectId={project.id}
                                                asset={asset}
                                                batchBusy={isBatchBusy}
                                                onEdit={openEditAssetModal}
                                                onGenerate={handleGenerateAssetImage}
                                                onRename={handleRenameAsset}
                                                onPreview={(url,title) => setPreviewMedia({kind:"image",url,title})}
                                                onImage={(action) => {
                                                    if (action === "collect") return handleSaveAssetToLibrary(asset);
                                                    if (action === "library") return setPickerAssetId(asset.id);
                                                    assetUploadIdRef.current = asset.id;
                                                    assetUploadRef.current?.click();
                                                }}
                                            />
                                        ))}
                                    </div>
                                )}
                            </div>

                            <input
                                ref={assetUploadRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    if (file && assetUploadIdRef.current) void handleUploadAssetFile(assetUploadIdRef.current, file);
                                    event.target.value = "";
                                }}
                            />
                        </section>
                    ) : null}
                </div>
            </div>

            {/* 智能拆镜头弹窗 */}
                <Modal
                    title="智能拆分镜头"
                    open={splitModalOpen}
                    onCancel={() => !splitLoading && setSplitModalOpen(false)}
                    onOk={() => void handleSplitShots()}
                    okText="开始拆分"
                    confirmLoading={splitLoading}
                >
                    <div className="space-y-4 pt-2">
                        <div>
                            <div className="mb-1.5 text-xs text-muted-foreground">拆镜文本模型</div>
                            <ModelPicker
                                fullWidth
                                config={effectiveConfig}
                                capability="text"
                                value={project.textModel || effectiveConfig.textModel}
                                onChange={(textModel) => updateProject(project.id, { textModel })}
                                onMissingConfig={() => openConfigDialog(false, "channels")}
                            />
                        </div>
                        <div>
                            <div className="mb-1.5 text-xs text-muted-foreground">分镜指令</div>
                            <Segmented<StoryboardPreset>
                                aria-label="分镜指令"
                                block
                                disabled={splitLoading}
                                options={STORYBOARD_PRESET_OPTIONS}
                                value={project.storyboardPreset ?? "commercial"}
                                onChange={(storyboardPreset) => updateProject(project.id, { storyboardPreset })}
                            />
                            {project.storyboardPreset === "quiet" ? (
                                <p className="mt-1.5 text-xs text-muted-foreground">每条包含视觉设定和分镜音画拆解。保留原对白，按字数分三档安排时长。</p>
                            ) : null}
                        </div>
                        <div>
                            <div className="mb-1.5 text-xs text-muted-foreground">期望镜头数量（留空则按剧情节奏自动决定）</div>
                            <InputNumber min={1} max={50} value={splitCount} onChange={(value) => setSplitCount(value)} placeholder="自动" className="w-full" />
                        </div>
                        {project.shots.length ? (
                            <div>
                                <div className="mb-1.5 text-xs text-muted-foreground">写入方式</div>
                                <Segmented
                                    block
                                    value={splitMode}
                                    onChange={(value) => setSplitMode(value as "replace" | "append")}
                                    options={[
                                        { label: "追加到现有镜头之后", value: "append" },
                                        { label: "替换当前全部镜头", value: "replace" },
                                    ]}
                                />
                            </div>
                        ) : null}
                        <div>
                            <div className="mb-1.5 text-xs text-muted-foreground">导演要求（可选）</div>
                            <Input.TextArea
                                rows={3}
                                value={splitHint}
                                onChange={(event) => setSplitHint(event.target.value)}
                                placeholder="例如：前两镜快速冲突拉满悬念、重点给女主特写、结尾留反转钩子..."
                            />
                        </div>
                    </div>
                </Modal>

                {/* 创建 / 编辑新形象资产弹窗 */}
                <StudioAssetEditorModal
                    open={assetEditor.open}
                    project={project}
                    episodes={episodes}
                    initialAsset={assetEditor.asset}
                    referenceFiles={assetEditor.referenceFiles}
                    defaultKind={assetEditor.defaultKind}
                    onClose={() => setAssetEditor((prev) => ({ ...prev, open: false, referenceFiles: undefined }))}
                    onSave={handleSaveAssetEditor}
                    onOpenInCanvas={handleOpenAssetInCanvas}
                    onPreviewImage={(url, title) => setPreviewMedia({ kind: "image", url, title })}
                />

                {storyboardOpen && stage === "shots" && activeShot && (
                    <StudioStoryboardPreview
                        key={activeEpisode?.id}
                        project={project}
                        active={activeShot}
                        onSelect={setActiveShotId}
                        onPatch={(shotId, values) => patchShot(project.id, shotId, values)}
                        batchLabel={batchLabel}
                        onGenerate={generateStoryboard}
                        onStop={handleStopBatch}
                        onClose={() => setStoryboardOpen(false)}
                        settings={<CanvasImageSettingsPopover config={projectImageSettingsConfig} onConfigChange={handleProjectImageConfigChange} placement="bottomRight"
                            buttonClassName="!h-8 !max-w-[184px] !border-0 !bg-transparent !text-xs" />}
                    />
                )}

                {/* 成片联播预览弹窗 */}
                <StudioSequencePreviewModal
                    open={sequencePreviewOpen}
                    onClose={() => setSequencePreviewOpen(false)}
                    episodeCode={episodeCode}
                    projectTitle={project.title}
                    shots={project.shots}
                />

                {/* 素材库选择器 */}
                <AssetPickerModal open={Boolean(pickerAssetId)} onClose={() => setPickerAssetId(null)} onInsert={handlePickFromMyAssets} />

                {/* 媒体大图 / 视频灯箱预览 */}
                <Modal open={Boolean(previewMedia)} onCancel={() => setPreviewMedia(null)} footer={null} width={900} centered title={previewMedia?.title} destroyOnHidden>
                    {previewMedia ? (
                        <div className="flex max-h-[75vh] items-center justify-center overflow-hidden rounded-xl bg-black">
                            {previewMedia.kind === "image" ? (
                                <img src={previewMedia.url} alt={previewMedia.title} className="max-h-[72vh] w-auto object-contain" />
                            ) : (
                                <video src={previewMedia.url} controls autoPlay className="max-h-[72vh] w-full" />
                            )}
                        </div>
                    ) : null}
                </Modal>
            </div>
    );
}
