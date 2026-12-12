import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { nanoid } from "nanoid";
import {
    ArrowRight,
    BookOpen,
    Check,
    ChevronRight,
    Download,
    Expand,
    FileSpreadsheet,
    Film,
    FolderPlus,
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
import { App, Button, Empty, Input, InputNumber, Modal, Popover, Segmented, Select, Tooltip } from "antd";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasImageSettingsPopover } from "@/components/canvas/canvas-image-settings-popover";
import { CanvasVideoSettingsPopover } from "@/components/canvas/canvas-video-settings-popover";
import { ModelPicker } from "@/components/model-picker";
import { cn } from "@/lib/utils";
import { isVideoTaskFailed } from "@/services/api/video";
import { uploadImage } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useConfigStore, useEffectiveConfig, type AiConfig, type ModelCapability } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import {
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
    type ComicDramaVideoMedia,
} from "@/stores/use-comic-drama-store";
import {
    buildCanvasFromDramaAsset,
    buildCanvasFromDramaProject,
    collectShotAssetIds,
    expandDramaScript,
    exportDramaShotSheet,
    exportDramaVideosZip,
    extractDramaAssets,
    generateDramaAssetImage,
    generateShotVideo,
    hydrateComicDramaProjectMedia,
    resumeShotVideoTask,
    splitScriptToShots,
} from "./comic-drama-ai";
import { StudioAssetEditorModal } from "./components/studio-asset-editor-modal";
import { StudioEpisodesView } from "./components/studio-episodes-view";
import { StudioReferencePanel } from "./components/studio-reference-panel";
import { StudioSequencePreviewModal } from "./components/studio-sequence-preview-modal";
import { StudioShotInspector } from "./components/studio-shot-inspector";
import { StudioTimelineStrip } from "./components/studio-timeline-strip";
import { StudioVideoStage } from "./components/studio-video-stage";

type StageKey = "script" | "assets" | "episodes" | "shots";

const ASSET_KIND_META: Record<ComicDramaAssetKind, { label: string; badgeClass: string }> = {
    character: { label: "人物", badgeClass: "bg-teal-50 text-teal-700 ring-teal-200/80 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-400/25" },
    scene: { label: "场景", badgeClass: "bg-sky-50 text-sky-700 ring-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25" },
    prop: { label: "道具", badgeClass: "bg-amber-50 text-amber-700 ring-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25" },
};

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
    const importCanvasProject = useCanvasStore((state) => state.importProject);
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

    const [stage, setStage] = useState<StageKey>("episodes");
    const [activeShotId, setActiveShotId] = useState<string>("");
    const [assetPanelOpen, setAssetPanelOpen] = useState(true);
    const [sequencePreviewOpen, setSequencePreviewOpen] = useState(false);

    const [assetFilter, setAssetFilter] = useState<"all" | ComicDramaAssetKind>("all");
    const [scriptLoading, setScriptLoading] = useState(false);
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
    const [assetEditor, setAssetEditor] = useState<{ open: boolean; asset: ComicDramaAsset | null; defaultKind: ComicDramaAssetKind }>({
        open: false,
        asset: null,
        defaultKind: "character",
    });
    const [createModalOpen, setCreateModalOpen] = useState(false);
    const [newProjectTitle, setNewProjectTitle] = useState("");
    const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);

    const scriptFileRef = useRef<HTMLInputElement>(null);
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
        if (stage !== "shots" || !project?.shots.length) return;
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
    }, [activeShotIndex, project?.shots, stage]);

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
        const id = createProject({ title: finalTitle });
        setCreateModalOpen(false);
        setStage("episodes");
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
        setStage("episodes");
        navigate(`/comic-drama/${id}`);
    };

    const handleSelectEpisode = (episodeId: string, nextStage?: StageKey) => {
        if (!project) return;
        const target = episodes.find((ep) => ep.id === episodeId) || episodes[0];
        if (!target) return;
        mutateProject(project.id, (current) => withActiveEpisode(current, target.id));
        setActiveShotId(target.shots[0]?.id || "");
        if (nextStage) setStage(nextStage);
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

    const handleExpandScript = async () => {
        if (!project || !ensureAiReady("text")) return;
        if (!project.script.trim()) return message.warning("请先写一句灵感创意或粘贴小说片段");
        setScriptLoading(true);
        try {
            const expanded = await expandDramaScript(effectiveConfig, project, project.script);
            updateProject(project.id, { script: expanded });
            message.success("已完成剧本扩写");
        } catch (error) {
            const msg = error instanceof Error ? error.message : "剧本扩写失败";
            message.error(msg);
        } finally {
            setScriptLoading(false);
        }
    };

    const handleImportScriptFile = async (file?: File) => {
        if (!project || !file) return;
        const text = await file.text();
        updateProject(project.id, { script: text });
        message.success(`已导入剧本：${file.name}`);
    };

    const handleExtractAssets = async () => {
        if (!project || !ensureAiReady("text")) return;
        if (!project.script.trim()) return message.warning("请先填写剧本或小说内容");
        setExtractLoading(true);
        try {
            const extracted = await extractDramaAssets(effectiveConfig, project);
            mutateProject(project.id, (current) => {
                const existingNames = new Set(current.assets.map((item) => item.name.trim().toLowerCase()));
                const added = extracted.filter((item) => !existingNames.has(item.name.trim().toLowerCase()));
                return { ...current, assets: [...current.assets, ...added] };
            });
            setStage("assets");
            message.success(`已提取 ${extracted.length} 项角色与场景设定`);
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
        if (!currentProject || !asset) return;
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
        const targets = project.assets.filter((item) => !item.imageUrl);
        if (!targets.length) return message.info("所有设定都已生成参考图");
        const controller = new AbortController();
        batchAbortRef.current = controller;
        let done = 0;
        let failed = 0;
        let running = 0;
        const syncLabel = () => setBatchLabel(`定妆图 ${done + failed}/${targets.length} · 并发 ${running}`);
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
            message.success(`设定图批量完成：成功 ${done} 项${failed ? `，失败 ${failed} 项` : ""}`);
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
            message.success("已上传参考图");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传图片失败");
        }
    };

    const handleQuickUploadAssets = async (kind: ComicDramaAssetKind, files: File[]) => {
        if (!project || !files.length) return;
        try {
            const createdList: ComicDramaAsset[] = [];
            for (const file of files) {
                const uploaded = await uploadImage(file);
                const cleanName =
                    file.name.replace(/\.[^.]+$/, "").replace(/[@\s]+/g, "").slice(0, 16) ||
                    `新${ASSET_KIND_META[kind].label}${project.assets.length + createdList.length + 1}`;
                createdList.push({
                    id: nanoid(),
                    kind,
                    name: cleanName,
                    description: "本地上传参考图",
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
                shots: activeShot
                    ? current.shots.map((item) =>
                          item.id === activeShot.id
                              ? { ...item, assetIds: Array.from(new Set([...item.assetIds, ...createdList.map((a) => a.id)])) }
                              : item,
                      )
                    : current.shots,
            }));
            if (createdList.length === 1) {
                message.success(`已添加参考图「${createdList[0].name}」并关联到当前镜头`);
            } else {
                message.success(`已批量添加 ${createdList.length} 张参考图并关联到当前镜头`);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传参考图失败");
        }
    };

    const handleRenameAsset = (assetId: string, nextName: string) => {
        if (!project) return;
        const target = project.assets.find((item) => item.id === assetId);
        const cleaned = nextName.trim().replace(/@+/g, "");
        if (!target || !cleaned || cleaned === target.name) return;
        const oldMention = `@${target.name}`;
        const newMention = `@${cleaned}`;
        mutateProject(project.id, (current) => ({
            ...current,
            assets: current.assets.map((item) => (item.id === assetId ? { ...item, name: cleaned } : item)),
            episodes: getProjectEpisodes(current).map((ep) => ({
                ...ep,
                shots: ep.shots.map((shot) =>
                    shot.videoPrompt.includes(oldMention) ? { ...shot, videoPrompt: shot.videoPrompt.split(oldMention).join(newMention) } : shot,
                ),
            })),
        }));
    };

    const openCreateAssetModal = (defaultKind: ComicDramaAssetKind = "character") => {
        setAssetEditor({ open: true, asset: null, defaultKind });
    };

    const openEditAssetModal = (asset: ComicDramaAsset) => {
        setAssetEditor({ open: true, asset, defaultKind: asset.kind });
    };

    const handleSaveAssetEditor = (nextAsset: ComicDramaAsset, isEdit: boolean) => {
        if (!project) return;
        if (isEdit) {
            const previous = project.assets.find((item) => item.id === nextAsset.id);
            const renamed = Boolean(previous && previous.name !== nextAsset.name);
            const oldMention = previous ? `@${previous.name}` : "";
            const newMention = `@${nextAsset.name}`;
            mutateProject(project.id, (current) => ({
                ...current,
                assets: current.assets.map((item) => (item.id === nextAsset.id ? nextAsset : item)),
                ...(renamed && oldMention
                    ? {
                          episodes: getProjectEpisodes(current).map((ep) => ({
                              ...ep,
                              shots: ep.shots.map((shot) =>
                                  shot.videoPrompt.includes(oldMention)
                                      ? { ...shot, videoPrompt: shot.videoPrompt.split(oldMention).join(newMention) }
                                      : shot,
                              ),
                          })),
                      }
                    : {}),
            }));
            message.success(`已保存「${nextAsset.name}」`);
        } else {
            mutateProject(project.id, (current) => ({
                ...current,
                assets: [...current.assets, nextAsset],
            }));
            message.success(`已创建「${nextAsset.name}」`);
        }
    };

    const handleOpenAssetInCanvas = (draftAsset: ComicDramaAsset, isEdit: boolean) => {
        if (!project) return;
        if (draftAsset.name.trim() || draftAsset.imageUrl || draftAsset.prompt.trim()) {
            handleSaveAssetEditor(draftAsset, isEdit);
        }
        const payload = buildCanvasFromDramaAsset(project, draftAsset);
        const canvasId = importCanvasProject({ title: payload.title, nodes: payload.nodes, connections: payload.connections });
        message.success("已在无限画布打开该资产");
        navigate(`/canvas/${canvasId}`);
    };

    const handlePickFromMyAssets = (payload: InsertAssetPayload) => {
        if (!project || !pickerAssetId) return;
        if (payload.kind !== "image") return message.warning("请选择图片类型的素材");
        patchAsset(project.id, pickerAssetId, {
            status: "success",
            error: undefined,
            imageUrl: payload.dataUrl,
            storageKey: payload.storageKey,
        });
        setPickerAssetId(null);
        message.success("已从素材库关联参考图");
    };

    const handleSaveAssetToLibrary = (asset: ComicDramaAsset) => {
        if (!asset.imageUrl) return;
        addAsset({
            kind: "image",
            title: asset.name,
            coverUrl: asset.imageUrl,
            tags: ["喵呜漫剧", ASSET_KIND_META[asset.kind].label],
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

    const handleSplitShots = async () => {
        if (!project || !ensureAiReady("text")) return;
        if (!project.script.trim()) return message.warning("请先在「剧本拆解」填写剧本正文");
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
            patchShot(project.id, shotId, { image: media, usePrevLastFrame: true });
            message.success("已抓取上一镜尾帧作为本镜衔接参考");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "抓取尾帧失败");
        }
    };

    const handleClearPrevTailFrame = (shotId: string) => {
        if (!project) return;
        patchShot(project.id, shotId, { image: undefined, usePrevLastFrame: false });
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
        const payload = buildCanvasFromDramaProject(project);
        const canvasId = importCanvasProject({ title: payload.title, nodes: payload.nodes, connections: payload.connections });
        message.success("已生成画布分镜项目");
        navigate(`/canvas/${canvasId}`);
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
        if (!project) return [];
        return assetFilter === "all" ? project.assets : project.assets.filter((item) => item.kind === assetFilter);
    }, [assetFilter, project]);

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
                                            {item.script.trim() || "暂无剧本内容，点击进入继续创作"}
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

                    <Tooltip title="剧本拆解" placement="right">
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

                    <Tooltip title="无限画布" placement="right">
                        <Link
                            to="/canvas"
                            className="flex size-9 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            <LayoutGrid className="size-[17px]" />
                        </Link>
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

                        <button
                            type="button"
                            disabled={exportingZip || !stats.videoReady}
                            onClick={() => void handleExportVideos()}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <Download className="size-3.5" />
                            <span>导出成片</span>
                        </button>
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
                                                onClick={() => {
                                                    setSplitMode(project.shots.length ? "append" : "replace");
                                                    setSplitModalOpen(true);
                                                }}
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
                                                className="hidden h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground lg:inline-flex dark:hover:bg-white/10"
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
                                                className="hidden h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground xl:inline-flex disabled:opacity-35 dark:hover:bg-white/10"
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

                    {/* ==================== 阶段 01：剧本拆解 ==================== */}
                    {stage === "script" ? (
                        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75">
                            <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/70 px-5">
                                <div className="flex min-w-0 items-center gap-2">
                                    <Input
                                        value={project.title}
                                        onChange={(event) => updateProject(project.id, { title: event.target.value })}
                                        variant="borderless"
                                        placeholder="输入漫剧名称"
                                        className="!w-52 !px-0 !text-[15px] font-semibold"
                                    />
                                    {activeEpisode ? (
                                        <>
                                            <span className="text-border">/</span>
                                            <Select
                                                size="small"
                                                variant="borderless"
                                                value={activeEpisode.id}
                                                onChange={(epId) => handleSelectEpisode(epId, "script")}
                                                options={episodes.map((ep) => ({
                                                    label: `第 ${ep.number} 集 · ${ep.title}`,
                                                    value: ep.id,
                                                }))}
                                                popupMatchSelectWidth={180}
                                                className="min-w-[120px] max-w-[200px] font-medium [&_.ant-select-selection-item]:!text-xs"
                                            />
                                            <Tooltip title="新增一集剧本">
                                                <button
                                                    type="button"
                                                    onClick={() => handleAddEpisode(true)}
                                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                                >
                                                    <Plus className="size-3.5" />
                                                </button>
                                            </Tooltip>
                                        </>
                                    ) : null}
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => scriptFileRef.current?.click()}
                                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                    >
                                        <Upload className="size-3.5 text-muted-foreground" />
                                        <span>导入文本</span>
                                    </button>
                                    <button
                                        type="button"
                                        disabled={scriptLoading}
                                        onClick={() => void handleExpandScript()}
                                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-foreground transition hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                                    >
                                        {scriptLoading ? <LoaderCircle className="size-3.5 animate-spin text-primary" /> : <Wand2 className="size-3.5 text-primary" />}
                                        <span>智能扩写剧本</span>
                                    </button>
                                </div>
                            </div>

                            <textarea
                                value={project.script}
                                onChange={(event) => updateProject(project.id, { script: event.target.value })}
                                placeholder="在这里输入故事创意、小说片段或现成剧本正文，支持固定框内滑动编辑..."
                                className="studio-scrollbar mx-auto h-full min-h-0 w-full max-w-4xl flex-1 resize-none overflow-y-auto border-0 bg-transparent px-6 py-6 text-[14px] leading-[1.9] text-foreground outline-none placeholder:text-muted-foreground/65"
                            />

                            <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-t border-border/70 px-5">
                                <span className="text-xs text-muted-foreground">当前字数：{project.script.trim().length} 字</span>
                                <div className="flex items-center gap-2">
                                    <Button
                                        icon={<Film className="size-3.5" />}
                                        onClick={() => {
                                            setSplitMode(project.shots.length ? "append" : "replace");
                                            setSplitModalOpen(true);
                                        }}
                                    >
                                        直接拆镜头
                                    </Button>
                                    <Button type="primary" loading={extractLoading} icon={<Users className="size-3.5" />} onClick={() => void handleExtractAssets()}>
                                        下一步：智能提取角色与场景
                                    </Button>
                                </div>
                            </div>

                            <input
                                ref={scriptFileRef}
                                type="file"
                                accept=".txt,.md,text/plain,text/markdown"
                                className="hidden"
                                onChange={(event) => {
                                    void handleImportScriptFile(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                        </section>
                    ) : null}

                    {/* ==================== 阶段 02：角·场景图库 ==================== */}
                    {stage === "assets" ? (
                        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75">
                            <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2">
                                <Segmented
                                    size="small"
                                    value={assetFilter}
                                    onChange={(value) => setAssetFilter(value as "all" | ComicDramaAssetKind)}
                                    options={[
                                        { label: `全部 (${project.assets.length})`, value: "all" },
                                        { label: `人物 (${project.assets.filter((item) => item.kind === "character").length})`, value: "character" },
                                        { label: `场景 (${project.assets.filter((item) => item.kind === "scene").length})`, value: "scene" },
                                        { label: `道具 (${project.assets.filter((item) => item.kind === "prop").length})`, value: "prop" },
                                    ]}
                                />

                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        disabled={extractLoading}
                                        onClick={() => void handleExtractAssets()}
                                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-foreground transition hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                                    >
                                        {extractLoading ? <LoaderCircle className="size-3.5 animate-spin text-primary" /> : <Sparkles className="size-3.5 text-primary" />}
                                        <span>从剧本提取设定</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => openCreateAssetModal(assetFilter === "all" ? "character" : assetFilter)}
                                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-foreground transition hover:bg-black/5 dark:hover:bg-white/10"
                                    >
                                        <Plus className="size-3.5 text-muted-foreground" />
                                        <span>创建新形象</span>
                                    </button>
                                    {isBatchBusy ? (
                                        <Button size="small" danger type="primary" icon={<Square className="size-2.5 fill-current" />} onClick={handleStopBatch}>
                                            停止批量
                                        </Button>
                                    ) : (
                                        <Button
                                            size="small"
                                            type="primary"
                                            disabled={!project.assets.some((item) => !item.imageUrl)}
                                            icon={<ImagePlus className="size-3" />}
                                            onClick={() => void handleBatchAssetImages()}
                                        >
                                            批量生成定妆图
                                        </Button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => setStage("episodes")}
                                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-primary transition hover:bg-accent"
                                    >
                                        <span>去分集视频</span>
                                        <ArrowRight className="size-3.5" />
                                    </button>
                                </div>
                            </div>

                            <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
                                {!filteredAssets.length ? (
                                    <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/70 p-6 text-center">
                                        <Empty description="还没有角色或场景设定，先从剧本自动提取或创建新形象" />
                                        <div className="flex items-center gap-2">
                                            <Button type="primary" size="small" loading={extractLoading} icon={<Sparkles className="size-3.5" />} onClick={() => void handleExtractAssets()}>
                                                从剧本提取角色与场景
                                            </Button>
                                            <Button size="small" icon={<Plus className="size-3.5" />} onClick={() => openCreateAssetModal(assetFilter === "all" ? "character" : assetFilter)}>
                                                创建新形象
                                            </Button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-[repeat(auto-fill,minmax(244px,1fr))] gap-3.5">
                                        {filteredAssets.map((asset) => {
                                            const meta = ASSET_KIND_META[asset.kind];
                                            return (
                                                <div
                                                    key={asset.id}
                                                    className="group flex flex-col overflow-hidden rounded-lg border border-border bg-card transition hover:border-primary/50"
                                                >
                                                    <div className="relative aspect-[4/3] overflow-hidden bg-muted/60">
                                                        <span className={cn("absolute left-2 top-2 z-10 rounded px-1.5 py-0.5 text-[9.5px] font-medium ring-1 backdrop-blur-sm", meta.badgeClass)}>
                                                            {meta.label}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                mutateProject(project.id, (current) => ({
                                                                    ...current,
                                                                    assets: current.assets.filter((item) => item.id !== asset.id),
                                                                    episodes: getProjectEpisodes(current).map((ep) => ({
                                                                        ...ep,
                                                                        shots: ep.shots.map((shot) => ({
                                                                            ...shot,
                                                                            assetIds: shot.assetIds.filter((id) => id !== asset.id),
                                                                        })),
                                                                    })),
                                                                }))
                                                            }
                                                            className="absolute right-1.5 top-1.5 z-10 inline-flex size-5 cursor-pointer items-center justify-center rounded bg-card/85 text-muted-foreground opacity-0 backdrop-blur-sm transition hover:text-rose-500 group-hover:opacity-100"
                                                        >
                                                            <Trash2 className="size-3" />
                                                        </button>

                                                        {asset.imageUrl ? (
                                                            <>
                                                                <img
                                                                    src={asset.imageUrl}
                                                                    alt={asset.name}
                                                                    className="h-full w-full cursor-pointer object-cover transition duration-300 group-hover:scale-[1.03]"
                                                                    onClick={() => setPreviewMedia({ kind: "image", url: asset.imageUrl!, title: asset.name })}
                                                                />
                                                                <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1 rounded-md bg-card/90 px-1.5 py-0.5 opacity-0 shadow-sm backdrop-blur-md transition group-hover:opacity-100">
                                                                    <div className="flex items-center gap-0.5">
                                                                        <Tooltip title="编辑形象 / 音色 / 集数">
                                                                            <Button size="small" type="text" icon={<Pencil className="size-3" />} onClick={() => openEditAssetModal(asset)} />
                                                                        </Tooltip>
                                                                        <Tooltip title="放大预览">
                                                                            <Button
                                                                                size="small"
                                                                                type="text"
                                                                                icon={<Expand className="size-3" />}
                                                                                onClick={() => setPreviewMedia({ kind: "image", url: asset.imageUrl!, title: asset.name })}
                                                                            />
                                                                        </Tooltip>
                                                                        <Tooltip title="上传替换">
                                                                            <Button
                                                                                size="small"
                                                                                type="text"
                                                                                icon={<Upload className="size-3" />}
                                                                                onClick={() => {
                                                                                    assetUploadIdRef.current = asset.id;
                                                                                    assetUploadRef.current?.click();
                                                                                }}
                                                                            />
                                                                        </Tooltip>
                                                                        <Tooltip title="从素材库选择">
                                                                            <Button size="small" type="text" icon={<Layers className="size-3" />} onClick={() => setPickerAssetId(asset.id)} />
                                                                        </Tooltip>
                                                                        <Tooltip title="收藏到素材库">
                                                                            <Button size="small" type="text" icon={<FolderPlus className="size-3" />} onClick={() => handleSaveAssetToLibrary(asset)} />
                                                                        </Tooltip>
                                                                    </div>
                                                                    <Button
                                                                        size="small"
                                                                        type="primary"
                                                                        loading={asset.status === "loading"}
                                                                        disabled={isBatchBusy && asset.status !== "loading"}
                                                                        onClick={() => void handleGenerateAssetImage(asset.id)}
                                                                    >
                                                                        重绘
                                                                    </Button>
                                                                </div>
                                                            </>
                                                        ) : asset.status === "loading" ? (
                                                            <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[11px] text-primary">
                                                                <LoaderCircle className="size-5 animate-spin" />
                                                                <span>正在绘制设定图...</span>
                                                            </div>
                                                        ) : (
                                                            <div className="flex h-full flex-col items-center justify-center gap-2 px-3 py-4 text-center">
                                                                <span className="text-[10px] leading-4 text-muted-foreground">
                                                                    {asset.kind === "character" ? "白底角色三视图" : asset.kind === "scene" ? "空景概念参考图" : "道具多视角设定图"}
                                                                </span>
                                                                <div className="flex items-center gap-1">
                                                                    <Button
                                                                        size="small"
                                                                        type="primary"
                                                                        disabled={isBatchBusy}
                                                                        icon={<ImagePlus className="size-3" />}
                                                                        onClick={() => void handleGenerateAssetImage(asset.id)}
                                                                        className="!h-6 !px-2 !text-[10.5px]"
                                                                    >
                                                                        生成设定图
                                                                    </Button>
                                                                    <Tooltip title="打开创建/编辑窗口">
                                                                        <Button size="small" icon={<Pencil className="size-3" />} onClick={() => openEditAssetModal(asset)} className="!size-6 !p-0" />
                                                                    </Tooltip>
                                                                    <Tooltip title="上传本地图片">
                                                                        <Button
                                                                            size="small"
                                                                            icon={<Upload className="size-3" />}
                                                                            onClick={() => {
                                                                                assetUploadIdRef.current = asset.id;
                                                                                assetUploadRef.current?.click();
                                                                            }}
                                                                            className="!size-6 !p-0"
                                                                        />
                                                                    </Tooltip>
                                                                    <Tooltip title="从素材库选择">
                                                                        <Button size="small" icon={<Layers className="size-3" />} onClick={() => setPickerAssetId(asset.id)} className="!size-6 !p-0" />
                                                                    </Tooltip>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>

                                                    <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                                                        <div className="flex items-center gap-1">
                                                            <Input
                                                                size="small"
                                                                variant="borderless"
                                                                value={asset.name}
                                                                onChange={(event) => patchAsset(project.id, asset.id, { name: event.target.value })}
                                                                placeholder="名称"
                                                                className="!px-0 !text-[11.5px] font-semibold"
                                                            />
                                                            <Select
                                                                size="small"
                                                                variant="borderless"
                                                                value={asset.kind}
                                                                onChange={(kind) => patchAsset(project.id, asset.id, { kind })}
                                                                options={[
                                                                    { label: "人物", value: "character" },
                                                                    { label: "场景", value: "scene" },
                                                                    { label: "道具", value: "prop" },
                                                                ]}
                                                                className="w-[66px] shrink-0 [&_.ant-select-content]:!text-[10.5px] [&_.ant-select-selection-item]:!text-[10.5px]"
                                                            />
                                                        </div>
                                                        {asset.error ? <p className="m-0 text-[10px] text-rose-500">{asset.error}</p> : null}
                                                        <Input
                                                            size="small"
                                                            value={asset.description}
                                                            onChange={(event) => patchAsset(project.id, asset.id, { description: event.target.value })}
                                                            placeholder="简短特征（发型/服装/氛围）"
                                                            className="!text-[10.5px]"
                                                        />
                                                        <Input.TextArea
                                                            value={asset.prompt}
                                                            onChange={(event) => patchAsset(project.id, asset.id, { prompt: event.target.value })}
                                                            autoSize={{ minRows: 5, maxRows: 8 }}
                                                            placeholder="设定图生图提示词"
                                                            className="!text-[10.5px] !leading-[1.45]"
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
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
                        </div>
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
                    defaultKind={assetEditor.defaultKind}
                    onClose={() => setAssetEditor((prev) => ({ ...prev, open: false }))}
                    onSave={handleSaveAssetEditor}
                    onOpenInCanvas={handleOpenAssetInCanvas}
                    onPreviewImage={(url, title) => setPreviewMedia({ kind: "image", url, title })}
                />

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
