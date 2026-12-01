import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { nanoid } from "nanoid";
import {
    ArrowRight,
    CheckCircle2,
    Clapperboard,
    Download,
    Expand,
    FileText,
    Film,
    FolderPlus,
    ImagePlus,
    Layers,
    LoaderCircle,
    Maximize2,
    Moon,
    Play,
    Plus,
    Settings2,
    SkipBack,
    SkipForward,
    SlidersHorizontal,
    Sparkles,
    Square,
    Sun,
    Trash2,
    Upload,
    Users,
    Wand2,
} from "lucide-react";
import { App, Button, Empty, Input, InputNumber, Modal, Segmented, Select, Switch, Tooltip } from "antd";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasImageSettingsPopover } from "@/components/canvas/canvas-image-settings-popover";
import { CanvasVideoSettingsPopover } from "@/components/canvas/canvas-video-settings-popover";
import { ModelPicker } from "@/components/model-picker";
import { cn } from "@/lib/utils";
import { uploadImage } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useConfigStore, useEffectiveConfig, type AiConfig, type ModelCapability } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import {
    createEmptyAsset,
    createEmptyShot,
    GENRE_OPTIONS,
    reindexShots,
    useComicDramaStore,
    type ComicDramaAsset,
    type ComicDramaAssetKind,
    type ComicDramaShot,
} from "@/stores/use-comic-drama-store";
import {
    buildCanvasFromDramaProject,
    buildDefaultAssetPrompt,
    expandDramaScript,
    exportDramaVideosZip,
    extractDramaAssets,
    generateDramaAssetImage,
    generateShotKeyframeImage,
    generateShotVideo,
    hydrateComicDramaProjectMedia,
    resumeShotVideoTask,
    splitScriptToShots,
} from "./comic-drama-ai";
import { ShotCard } from "./components/shot-card";

type StageKey = "script" | "assets" | "shots" | "preview";

const ASSET_KIND_META: Record<ComicDramaAssetKind, { label: string; badgeClass: string }> = {
    character: { label: "人物", badgeClass: "bg-teal-50 text-teal-700 ring-teal-200/80 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-400/25" },
    scene: { label: "场景", badgeClass: "bg-sky-50 text-sky-700 ring-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25" },
    prop: { label: "道具", badgeClass: "bg-amber-50 text-amber-700 ring-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25" },
};

function MiaowuBrandIcon() {
    return (
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 10.5V5.5l4 3h6l4-3v5a7 7 0 0 1-14 0Z" />
                <circle cx="9.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
                <circle cx="14.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
            </svg>
        </span>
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

    const [stage, setStage] = useState<StageKey>("shots");
    const [activeShotId, setActiveShotId] = useState<string>("");
    const [assetFilter, setAssetFilter] = useState<"all" | ComicDramaAssetKind>("all");
    const [scriptLoading, setScriptLoading] = useState(false);
    const [extractLoading, setExtractLoading] = useState(false);
    const [splitModalOpen, setSplitModalOpen] = useState(false);
    const [splitLoading, setSplitLoading] = useState(false);
    const [splitHint, setSplitHint] = useState("");
    const [splitCount, setSplitCount] = useState<number | null>(null);
    const [splitMode, setSplitMode] = useState<"replace" | "append">("replace");
    const [batchLabel, setBatchLabel] = useState("");
    const [exportingZip, setExportingZip] = useState(false);
    const [previewMedia, setPreviewMedia] = useState<{ kind: "image" | "video"; url: string; title: string } | null>(null);
    const [pickerAssetId, setPickerAssetId] = useState<string | null>(null);
    const [showSubtitle, setShowSubtitle] = useState(true);
    const [playIndex, setPlayIndex] = useState(0);

    const scriptFileRef = useRef<HTMLInputElement>(null);
    const assetUploadIdRef = useRef<string | null>(null);
    const assetUploadRef = useRef<HTMLInputElement>(null);
    const batchAbortRef = useRef<AbortController | null>(null);
    const hydratedProjectsRef = useRef<Set<string>>(new Set());
    const shotRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

    const scrollToShot = (shotId: string) => {
        setActiveShotId(shotId);
        requestAnimationFrame(() => {
            shotRowRefs.current[shotId]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
    };

    // 刷新页面恢复 IndexedDB 本地媒体链接
    useEffect(() => {
        if (!hydrated || !project || hydratedProjectsRef.current.has(project.id)) return;
        hydratedProjectsRef.current.add(project.id);
        void hydrateComicDramaProjectMedia(project).then((next) => {
            if (next.assets !== project.assets || next.shots !== project.shots) {
                updateProject(project.id, { assets: next.assets, shots: next.shots });
            }
        });
    }, [hydrated, project, updateProject]);

    // 切换项目时自动定位到有效镜头；如果当前项目没有镜头但有剧本则默认进入分镜出片或剧本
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

    // 键盘 ↑ / ↓ 快速切换镜头（不干扰输入框编辑）
    useEffect(() => {
        if (stage !== "shots" || !project?.shots.length) return;
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
            if (event.key === "ArrowUp" && activeShotIndex > 0) {
                event.preventDefault();
                setActiveShotId(project.shots[activeShotIndex - 1].id);
            } else if (event.key === "ArrowDown" && activeShotIndex < project.shots.length - 1) {
                event.preventDefault();
                setActiveShotId(project.shots[activeShotIndex + 1].id);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [activeShotIndex, project?.shots, stage]);

    const playableShots = useMemo(
        () => [...(project?.shots || [])].sort((a, b) => a.sequence - b.sequence).filter((shot) => Boolean(shot.video?.url)),
        [project?.shots],
    );

    useEffect(() => {
        if (playIndex >= playableShots.length) setPlayIndex(0);
    }, [playIndex, playableShots.length]);

    const stats = useMemo(() => {
        const assets = project?.assets || [];
        const shots = project?.shots || [];
        const assetReady = assets.filter((item) => Boolean(item.imageUrl)).length;
        const keyframeReady = shots.filter((item) => Boolean(item.image?.url)).length;
        const videoReady = shots.filter((item) => Boolean(item.video?.url)).length;
        return { assetCount: assets.length, assetReady, shotCount: shots.length, keyframeReady, videoReady };
    }, [project]);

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

    const handleCreateProject = () => {
        const id = createProject({ title: `漫剧项目 ${projects.length + 1}` });
        // 新建空白漫剧默认预置 2 个空白分镜，一屏双镜结构立即可见
        const shot1 = createEmptyShot(1, "6");
        const shot2 = createEmptyShot(2, "6");
        mutateProject(id, (current) => ({ ...current, shots: [shot1, shot2] }));
        setActiveShotId(shot1.id);
        setStage("shots");
        setActiveProjectId(id);
        navigate(`/comic-drama/${id}`);
    };

    const openDramaProject = (id: string) => {
        setActiveProjectId(id);
        const target = projects.find((item) => item.id === id);
        setStage(target?.shots.length ? "shots" : "script");
        navigate(`/comic-drama/${id}`);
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
            message.error(error instanceof Error ? error.message : "剧本扩写失败");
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
            message.error(error instanceof Error ? error.message : "提取设定失败");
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
            patchAsset(projectId, assetId, {
                status: "error",
                error: error instanceof Error ? error.message : "设定图生成失败",
            });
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
        try {
            for (const asset of targets) {
                if (controller.signal.aborted) break;
                setBatchLabel(`正在绘制设定图 (${done + failed + 1}/${targets.length})：${asset.name}`);
                try {
                    await runSingleAssetImage(project.id, asset.id, controller.signal);
                    done += 1;
                } catch {
                    if (controller.signal.aborted) break;
                    failed += 1;
                }
            }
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
        if (!project.script.trim()) return message.warning("请先在「01 剧本」填写剧本正文");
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
            message.error(error instanceof Error ? error.message : "拆分分镜失败");
        } finally {
            setSplitLoading(false);
        }
    };

    const patchShot = (projectId: string, shotId: string, patch: Partial<ComicDramaShot>) => {
        mutateProject(projectId, (current) => ({
            ...current,
            shots: current.shots.map((item) => (item.id === shotId ? { ...item, ...patch } : item)),
        }));
    };

    const runSingleShotImage = async (projectId: string, shotId: string, signal?: AbortSignal) => {
        const currentProject = getLatestProject(projectId);
        const shot = currentProject?.shots.find((item) => item.id === shotId);
        if (!currentProject || !shot) return;
        patchShot(projectId, shotId, { imageStatus: "loading", imageError: undefined });
        try {
            const uploadedList = await generateShotKeyframeImage(effectiveConfig, currentProject, shot, signal);
            const now = Date.now();
            const medias = uploadedList.map((uploaded, idx) => ({
                id: nanoid(),
                createdAt: new Date(now + idx).toISOString(),
                url: uploaded.url,
                storageKey: uploaded.storageKey,
                publicUrl: uploaded.publicUrl,
                width: uploaded.width,
                height: uploaded.height,
                mimeType: uploaded.mimeType,
            }));
            const primary = medias[medias.length - 1];
            mutateProject(projectId, (current) => ({
                ...current,
                shots: current.shots.map((item) => {
                    if (item.id !== shotId) return item;
                    const baseHistory = item.imageHistory?.length ? item.imageHistory : item.image ? [item.image] : [];
                    return { ...item, imageStatus: "success", imageError: undefined, image: primary, imageHistory: [...baseHistory, ...medias] };
                }),
            }));
        } catch (error) {
            patchShot(projectId, shotId, {
                imageStatus: "error",
                imageError: error instanceof Error ? error.message : "首帧图生成失败",
            });
            throw error;
        }
    };

    const runSingleShotVideo = async (projectId: string, shotId: string, signal?: AbortSignal) => {
        const currentProject = getLatestProject(projectId);
        const shot = currentProject?.shots.find((item) => item.id === shotId);
        if (!currentProject || !shot) return;
        patchShot(projectId, shotId, { videoStatus: "loading", videoError: undefined });
        try {
            const stored = await generateShotVideo(effectiveConfig, currentProject, shot, {
                signal,
                onTaskCreated: (task) => patchShot(projectId, shotId, { videoTask: task }),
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
            mutateProject(projectId, (current) => ({
                ...current,
                shots: current.shots.map((item) => {
                    if (item.id !== shotId) return item;
                    const baseHistory = item.videoHistory?.length ? item.videoHistory : item.video ? [item.video] : [];
                    return { ...item, videoStatus: "success", videoError: undefined, videoTask: undefined, video: media, videoHistory: [...baseHistory, media] };
                }),
            }));
        } catch (error) {
            patchShot(projectId, shotId, {
                videoStatus: "error",
                videoError: error instanceof Error ? error.message : "视频生成失败",
            });
            throw error;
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
            mutateProject(project.id, (current) => ({
                ...current,
                shots: current.shots.map((item) => {
                    if (item.id !== shotId) return item;
                    const baseHistory = item.videoHistory?.length ? item.videoHistory : item.video ? [item.video] : [];
                    return { ...item, videoStatus: "success", videoError: undefined, videoTask: undefined, video: media, videoHistory: [...baseHistory, media] };
                }),
            }));
            message.success(`镜头 #${shot.sequence} 视频已取回`);
        } catch (error) {
            patchShot(project.id, shotId, {
                videoStatus: "error",
                videoError: error instanceof Error ? error.message : "查询视频任务失败",
            });
            message.error(error instanceof Error ? error.message : "查询视频任务失败");
        }
    };

    const handleUploadShotImage = async (shotId: string, file: File) => {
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
            mutateProject(project.id, (current) => ({
                ...current,
                shots: current.shots.map((item) => {
                    if (item.id !== shotId) return item;
                    const baseHistory = item.imageHistory?.length ? item.imageHistory : item.image ? [item.image] : [];
                    return { ...item, imageStatus: "success", imageError: undefined, image: media, imageHistory: [...baseHistory, media] };
                }),
            }));
            message.success("已上传图片并加入本镜结果");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传首帧图失败");
        }
    };

    const handleBatchShotImages = async () => {
        if (!project || !ensureAiReady("image")) return;
        const targets = project.shots.filter((item) => !item.image?.url);
        if (!targets.length) return message.info("所有镜头都已有首帧图");
        const controller = new AbortController();
        batchAbortRef.current = controller;
        let done = 0;
        let failed = 0;
        try {
            for (const shot of targets) {
                if (controller.signal.aborted) break;
                setActiveShotId(shot.id);
                setBatchLabel(`批量出图 (${done + failed + 1}/${targets.length}) · 镜 #${String(shot.sequence).padStart(2, "0")}`);
                try {
                    await runSingleShotImage(project.id, shot.id, controller.signal);
                    done += 1;
                } catch {
                    if (controller.signal.aborted) break;
                    failed += 1;
                }
            }
            message.success(`首帧图批量完成：成功 ${done} 个${failed ? `，失败 ${failed} 个` : ""}`);
        } finally {
            batchAbortRef.current = null;
            setBatchLabel("");
        }
    };

    const handleBatchShotVideos = async () => {
        if (!project || !ensureAiReady("video")) return;
        const targets = project.shots.filter((item) => !item.video?.url);
        if (!targets.length) return message.info("所有镜头都已出视频");
        const controller = new AbortController();
        batchAbortRef.current = controller;
        let done = 0;
        let failed = 0;
        try {
            for (const shot of targets) {
                if (controller.signal.aborted) break;
                setActiveShotId(shot.id);
                setBatchLabel(`批量出视频 (${done + failed + 1}/${targets.length}) · 镜 #${String(shot.sequence).padStart(2, "0")}`);
                try {
                    await runSingleShotVideo(project.id, shot.id, controller.signal);
                    done += 1;
                } catch {
                    if (controller.signal.aborted) break;
                    failed += 1;
                }
            }
            message.success(`视频批量出片完成：成功 ${done} 个${failed ? `，失败 ${failed} 个` : ""}`);
        } finally {
            batchAbortRef.current = null;
            setBatchLabel("");
        }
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

    const handleExportVideos = async () => {
        if (!project) return;
        setExportingZip(true);
        try {
            const { exported, failed } = await exportDramaVideosZip(project);
            if (!exported) return message.warning("当前没有可导出的已生成视频");
            if (failed.length) message.warning(`已导出 ${exported} 个视频，${failed.length} 个失败：${failed.join("、")}`);
            else message.success(`已打包导出 ${exported} 个分镜视频`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出视频失败");
        } finally {
            setExportingZip(false);
        }
    };

    const addNewShot = () => {
        if (!project) return;
        const next = createEmptyShot(project.shots.length + 1, project.defaultSeconds);
        mutateProject(project.id, (current) => ({ ...current, shots: [...current.shots, next] }));
        setStage("shots");
        scrollToShot(next.id);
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

    const filteredAssets = useMemo(() => {
        if (!project) return [];
        return assetFilter === "all" ? project.assets : project.assets.filter((item) => item.kind === assetFilter);
    }, [assetFilter, project]);

    const currentPlayingShot = playableShots[playIndex] || null;
    const isBatchBusy = Boolean(batchLabel);

    const projectImageSettingsConfig = useMemo<AiConfig>(
        () => ({
            ...effectiveConfig,
            size: project?.imageSize || project?.aspectRatio || effectiveConfig.size || "9:16",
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
            size: project?.videoSize || project?.aspectRatio || effectiveConfig.size || "9:16",
            videoSeconds: project?.defaultSeconds || effectiveConfig.videoSeconds || "6",
            videoMode: project?.videoMode || effectiveConfig.videoMode || "frames",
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
        if (key === "vquality") updateProject(project.id, { resolution: value });
        else if (key === "size") updateProject(project.id, { videoSize: value });
        else if (key === "videoMode") updateProject(project.id, { videoMode: value });
        else if (key === "videoSeconds") {
            const prevDefault = project.defaultSeconds;
            mutateProject(project.id, (current) => ({
                ...current,
                defaultSeconds: value,
                shots: current.shots.map((item) => (!item.durationSeconds || item.durationSeconds === prevDefault ? { ...item, durationSeconds: value } : item)),
            }));
        }
    };

    const steps: { key: StageKey; num: string; label: string; badge?: string; done?: boolean }[] = [
        { key: "script", num: "01", label: "剧本", done: Boolean(project?.script.trim()) },
        {
            key: "assets",
            num: "02",
            label: "角色定妆",
            badge: stats.assetCount ? `${stats.assetReady}/${stats.assetCount}` : undefined,
            done: stats.assetCount > 0 && stats.assetReady === stats.assetCount,
        },
        {
            key: "shots",
            num: "03",
            label: "分镜出片",
            badge: stats.shotCount ? `${stats.videoReady}/${stats.shotCount}` : undefined,
            done: stats.shotCount > 0 && stats.videoReady === stats.shotCount,
        },
        { key: "preview", num: "04", label: "成片连播", badge: stats.videoReady ? `${stats.videoReady}` : undefined },
    ];

    if (!hydrated) {
        return <main className="flex h-full items-center justify-center bg-background text-sm text-muted-foreground">正在加载喵呜漫剧...</main>;
    }

    // ==================== 单行 44px 融合顶栏（工具本位，释放 92% 视口） ====================
    const unifiedHeader = (
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/95 px-3.5 select-none">
            {/* 左：品牌 + 项目切换 */}
            <div className="flex min-w-0 items-center gap-2">
                <Link to="/" className="flex shrink-0 items-center gap-2 text-foreground transition hover:opacity-85">
                    <MiaowuBrandIcon />
                    <span className="text-[13px] font-semibold tracking-tight">喵呜漫剧</span>
                </Link>
                {project ? (
                    <>
                        <span className="text-border">/</span>
                        <Select
                            size="small"
                            variant="borderless"
                            value={project.id}
                            onChange={(id) => openDramaProject(id)}
                            options={projects.map((item) => ({ label: item.title, value: item.id }))}
                            className="min-w-[120px] max-w-[190px] font-medium"
                        />
                        <Tooltip title="新建漫剧项目">
                            <button
                                type="button"
                                onClick={() => handleCreateProject()}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                            >
                                <Plus className="size-3.5" />
                            </button>
                        </Tooltip>
                        <Tooltip title="删除当前项目">
                            <button
                                type="button"
                                onClick={() => handleDeleteProject()}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground/60 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                            >
                                <Trash2 className="size-3.5" />
                            </button>
                        </Tooltip>
                    </>
                ) : null}
            </div>

            {/* 中：4 步精密底线导航 */}
            {project ? (
                <nav className="flex h-full items-center gap-1 text-xs">
                    {steps.map((step) => {
                        const active = stage === step.key;
                        return (
                            <button
                                key={step.key}
                                type="button"
                                onClick={() => setStage(step.key)}
                                className={cn(
                                    "flex h-full cursor-pointer items-center gap-1.5 border-b-2 px-3 transition",
                                    active ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
                                )}
                            >
                                <span className={cn("font-mono text-[10px]", active ? "text-primary" : "opacity-60")}>{step.num}</span>
                                <span>{step.label}</span>
                                {step.badge ? (
                                    <span className={cn("rounded px-1.5 py-0.5 font-mono text-[10px] leading-none", active ? "bg-accent text-primary" : "bg-muted text-muted-foreground")}>
                                        {step.badge}
                                    </span>
                                ) : step.done ? (
                                    <span className="size-1.5 rounded-full bg-teal-500" />
                                ) : null}
                            </button>
                        );
                    })}
                </nav>
            ) : (
                <div />
            )}

            {/* 右：极简工作台切换与导出（低噪点，不抢单镜第一注意力） */}
            <div className="flex shrink-0 items-center gap-1.5 text-xs">
                {isBatchBusy ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-accent px-2 py-1 text-[11px] font-medium text-primary">
                        <LoaderCircle className="size-3 animate-spin" />
                        <span className="max-w-[180px] truncate">{batchLabel}</span>
                    </span>
                ) : null}
                <Link to="/canvas" className="rounded-md px-2.5 py-1 text-muted-foreground transition hover:bg-muted hover:text-foreground">
                    无限画布
                </Link>
                <Link to="/assets" className="rounded-md px-2.5 py-1 text-muted-foreground transition hover:bg-muted hover:text-foreground">
                    素材库
                </Link>
                <span className="mx-0.5 h-3.5 w-px bg-border" />
                {project ? (
                    <button
                        type="button"
                        disabled={exportingZip || !stats.videoReady}
                        onClick={() => void handleExportVideos()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2.5 font-medium text-foreground transition hover:border-primary/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
                    >
                        <Download className="size-3.5" />
                        <span>导出成片{stats.videoReady ? ` (${stats.videoReady})` : ""}</span>
                    </button>
                ) : null}
                <Tooltip title="模型与渠道配置">
                    <button
                        type="button"
                        onClick={() => openConfigDialog(false, "channels")}
                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    >
                        <SlidersHorizontal className="size-3.5" />
                    </button>
                </Tooltip>
                <Tooltip title="全局设置">
                    <Link
                        to="/config"
                        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    >
                        <Settings2 className="size-3.5" />
                    </Link>
                </Tooltip>
                <Tooltip title={theme === "dark" ? "切换到清新浅色" : "切换到护眼暗色"}>
                    <button
                        type="button"
                        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    >
                        {theme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                    </button>
                </Tooltip>
            </div>
        </header>
    );

    // 主页项目大厅（/ 或 /comic-drama，以及找不到项目时回落）
    if (mode === "home" || !project) {
        return (
            <main className="h-full overflow-y-auto bg-background text-foreground">
                <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8">
                    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
                        <h1 className="text-xl font-semibold tracking-tight">
                            我的漫剧项目
                            <span className="ml-2 text-sm font-normal text-muted-foreground">({projects.length})</span>
                        </h1>
                        <Button type="primary" className="!h-9 !rounded-lg !px-4" icon={<Plus className="size-4" />} onClick={() => handleCreateProject()}>
                            新建空白漫剧
                        </Button>
                    </header>

                    {projects.length ? (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {projects.map((item) => {
                                const readyVideos = item.shots.filter((shot) => Boolean(shot.video?.url)).length;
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
                                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{item.aspectRatio}</span>
                                            </div>
                                            <button
                                                type="button"
                                                title="删除项目"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    handleDeleteProject(item.id);
                                                }}
                                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground/60 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 dark:hover:bg-rose-500/15"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </div>
                                        <h3 className="mt-2.5 truncate text-base font-semibold text-foreground group-hover:text-primary">{item.title}</h3>
                                        <p className="mt-1 line-clamp-2 min-h-[36px] text-xs leading-5 text-muted-foreground">
                                            {item.script.trim() || "暂无剧本内容，点击进入继续创作"}
                                        </p>
                                        <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                                            <span>
                                                {item.assets.length} 设定 · {item.shots.length} 镜 · 成片 {readyVideos}
                                            </span>
                                            <span className="inline-flex items-center gap-0.5 font-medium text-primary">
                                                <span>打开</span>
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
                            <Button type="primary" className="mt-4 !h-9 !rounded-lg !px-5" icon={<Plus className="size-4" />} onClick={() => handleCreateProject()}>
                                新建空白漫剧
                            </Button>
                        </section>
                    )}
                </div>
            </main>
        );
    }

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            {unifiedHeader}

            {/* ==================== 阶段 03：分镜出片（左 56px 镜号轨 + 右侧可滚轮滑动的一屏双镜工位流 + 底部常驻全局按钮条） ==================== */}
            {stage === "shots" ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    <div className="flex min-h-0 flex-1 overflow-hidden">
                        {/* 左侧 56px 极窄镜号胶片轨（点击平滑定位到对应镜头） */}
                        <aside className="flex w-14 shrink-0 flex-col items-center border-r border-border bg-sidebar py-2.5 select-none">
                            <div className="mb-2 text-[10px] font-medium tracking-wider text-muted-foreground">镜号</div>
                            <div className="thin-scrollbar flex w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto px-1.5">
                                {project.shots.map((shot) => {
                                    const active = activeShot?.id === shot.id;
                                    const isLoading = shot.videoStatus === "loading" || shot.imageStatus === "loading";
                                    const hasVideo = Boolean(shot.video?.url);
                                    const hasImage = Boolean(shot.image?.url);
                                    const dotClass = isLoading
                                        ? "bg-amber-500 animate-pulse"
                                        : hasVideo
                                          ? "bg-teal-500"
                                          : hasImage
                                            ? "bg-sky-500"
                                            : "bg-border";
                                    return (
                                        <button
                                            key={shot.id}
                                            type="button"
                                            onClick={() => scrollToShot(shot.id)}
                                            title={`定位到镜 #${String(shot.sequence).padStart(2, "0")}`}
                                            className={cn(
                                                "flex h-10 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border transition",
                                                active
                                                    ? "border-primary/60 bg-card font-bold text-primary shadow-xs"
                                                    : "border-transparent text-muted-foreground hover:bg-card/70 hover:text-foreground",
                                            )}
                                        >
                                            <span className="font-mono text-[11px] leading-none">{String(shot.sequence).padStart(2, "0")}</span>
                                            <span className={cn("size-1.5 rounded-full", dotClass)} />
                                        </button>
                                    );
                                })}
                            </div>
                            <Tooltip title="新增一镜" placement="right">
                                <button
                                    type="button"
                                    onClick={addNewShot}
                                    className="mt-2 flex size-9 cursor-pointer items-center justify-center rounded-lg border border-dashed border-border text-muted-foreground transition hover:border-primary hover:bg-card hover:text-primary"
                                >
                                    <Plus className="size-4" />
                                </button>
                            </Tooltip>
                        </aside>

                        {/* 右侧可滚轮上下滑动的分镜流：一屏精确容纳 2 个完整镜头行 */}
                        {project.shots.length ? (
                            <div className="thin-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto">
                                {project.shots.map((shot, idx) => (
                                    <div
                                        key={shot.id}
                                        ref={(node) => {
                                            shotRowRefs.current[shot.id] = node;
                                        }}
                                        className="h-[50%] min-h-[340px] shrink-0"
                                    >
                                        <ShotCard
                                            project={project}
                                            shot={shot}
                                            index={idx}
                                            total={project.shots.length}
                                            active={activeShot?.id === shot.id}
                                            busy={isBatchBusy}
                                            onFocus={() => setActiveShotId(shot.id)}
                                            onUpdate={(patch) => patchShot(project.id, shot.id, patch)}
                                            onMove={(direction) => moveShot(shot.id, direction)}
                                            onDelete={() => deleteShot(shot.id)}
                                            onGenerateImage={() => {
                                                if (!ensureAiReady("image", shot.imageModel)) return;
                                                void runSingleShotImage(project.id, shot.id).catch((error) => message.error(error instanceof Error ? error.message : "首帧图生成失败"));
                                            }}
                                            onUploadImage={(file) => void handleUploadShotImage(shot.id, file)}
                                            onGenerateVideo={() => {
                                                if (!ensureAiReady("video", shot.videoModel)) return;
                                                void runSingleShotVideo(project.id, shot.id).catch((error) => message.error(error instanceof Error ? error.message : "视频生成失败"));
                                            }}
                                            onResumeVideo={() => void handleResumeShotVideo(shot.id)}
                                            onPreviewImage={(url, title) => setPreviewMedia({ kind: "image", url, title })}
                                            onPreviewVideo={(url, title) => setPreviewMedia({ kind: "video", url, title })}
                                        />
                                    </div>
                                ))}

                                {/* 仅 1 个镜头时，在下半屏提供一眼可点的快速添加第二镜占位 */}
                                {project.shots.length === 1 ? (
                                    <button
                                        type="button"
                                        onClick={addNewShot}
                                        className="flex h-[50%] min-h-[260px] shrink-0 cursor-pointer flex-col items-center justify-center gap-2 bg-background/40 text-sm text-muted-foreground transition hover:bg-accent/35 hover:text-primary"
                                    >
                                        <span className="inline-flex size-10 items-center justify-center rounded-full border border-dashed border-current">
                                            <Plus className="size-5" />
                                        </span>
                                        <span>点击添加第 2 个镜头（支持滚轮上下滑动浏览全部镜头）</span>
                                    </button>
                                ) : null}
                            </div>
                        ) : (
                            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-card p-8 text-center">
                                <Empty description="当前项目还没有分镜" />
                                <div className="flex items-center gap-2">
                                    <Button icon={<Plus className="size-4" />} onClick={addNewShot}>
                                        手动加一镜
                                    </Button>
                                    <Button
                                        type="primary"
                                        icon={<Wand2 className="size-4" />}
                                        onClick={() => {
                                            setSplitMode("replace");
                                            setSplitModalOpen(true);
                                        }}
                                    >
                                        智能拆分镜头
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 底部 44px 常驻全局操作条：批量参数/模型与所有重要批量按钮一眼可见 */}
                    <footer className="flex h-11 shrink-0 items-center justify-between gap-2 border-t border-border bg-card/95 px-3 text-xs">
                        <div className="flex shrink-0 items-center gap-1.5">
                            <button
                                type="button"
                                onClick={addNewShot}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 font-medium text-foreground transition hover:border-primary/50 hover:text-primary"
                            >
                                <Plus className="size-3.5" />
                                <span>新增一镜</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setSplitMode(project.shots.length ? "append" : "replace");
                                    setSplitModalOpen(true);
                                }}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 font-medium text-foreground transition hover:border-primary/50 hover:text-primary"
                            >
                                <Wand2 className="size-3.5" />
                                <span>智能拆镜头</span>
                            </button>
                            <span className="hidden text-[11px] text-muted-foreground 2xl:inline">
                                共 {stats.shotCount} 镜 · 图 {stats.keyframeReady} · 片 {stats.videoReady}
                            </span>
                        </div>

                        <div className="flex min-w-0 items-center gap-1.5">
                            {isBatchBusy ? (
                                <button
                                    type="button"
                                    onClick={handleStopBatch}
                                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-3 font-medium text-rose-600 transition hover:bg-rose-100"
                                >
                                    <Square className="size-3" />
                                    <span>停止批量</span>
                                </button>
                            ) : (
                                <>
                                    <div className="flex items-center gap-1 rounded-md border border-border/80 bg-background/80 p-0.5">
                                        <Tooltip title="批量生图模型">
                                            <div>
                                                <ModelPicker
                                                    config={effectiveConfig}
                                                    capability="image"
                                                    value={project.imageModel || effectiveConfig.imageModel}
                                                    onChange={(imageModel) => updateProject(project.id, { imageModel })}
                                                    onMissingConfig={() => openConfigDialog(false, "channels")}
                                                    placeholder="生图模型"
                                                    className="h-6 w-[112px] min-w-0 rounded border-0 bg-transparent px-1.5 text-[11px] shadow-none xl:w-[132px]"
                                                />
                                            </div>
                                        </Tooltip>
                                        <CanvasImageSettingsPopover
                                            config={projectImageSettingsConfig}
                                            onConfigChange={handleProjectImageConfigChange}
                                            placement="top"
                                            buttonClassName="!h-6 !max-w-[132px] !justify-start !rounded !px-1.5 !text-[11px]"
                                        />
                                        <button
                                            type="button"
                                            disabled={!project.shots.some((item) => !item.image?.url)}
                                            onClick={() => void handleBatchShotImages()}
                                            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded bg-card px-2 font-medium text-foreground ring-1 ring-border transition hover:text-primary hover:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-45"
                                        >
                                            <ImagePlus className="size-3.5 text-primary" />
                                            <span>批量出图</span>
                                        </button>
                                    </div>

                                    <div className="flex items-center gap-1 rounded-md border border-primary/35 bg-accent/55 p-0.5">
                                        <Tooltip title="批量视频模型">
                                            <div>
                                                <ModelPicker
                                                    config={effectiveConfig}
                                                    capability="video"
                                                    value={project.videoModel || effectiveConfig.videoModel}
                                                    onChange={(videoModel) => updateProject(project.id, { videoModel })}
                                                    onMissingConfig={() => openConfigDialog(false, "channels")}
                                                    placeholder="视频模型"
                                                    className="h-6 w-[112px] min-w-0 rounded border-0 bg-transparent px-1.5 text-[11px] shadow-none xl:w-[132px]"
                                                />
                                            </div>
                                        </Tooltip>
                                        <CanvasVideoSettingsPopover
                                            config={projectVideoSettingsConfig}
                                            onConfigChange={handleProjectVideoConfigChange}
                                            placement="top"
                                            buttonClassName="!h-6 !max-w-[162px] !justify-start !rounded !px-1.5 !text-[11px]"
                                        />
                                        <button
                                            type="button"
                                            disabled={!project.shots.some((item) => !item.video?.url)}
                                            onClick={() => void handleBatchShotVideos()}
                                            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded bg-primary px-2.5 font-medium text-primary-foreground transition hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-45"
                                        >
                                            <Film className="size-3.5" />
                                            <span>批量出视频</span>
                                        </button>
                                    </div>
                                </>
                            )}
                            <button
                                type="button"
                                onClick={handleSendToCanvas}
                                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 font-medium text-foreground transition hover:border-primary/50 hover:text-primary"
                            >
                                <Maximize2 className="size-3.5" />
                                <span className="hidden lg:inline">发到画布</span>
                            </button>
                        </div>
                    </footer>
                </div>
            ) : null}

            {/* ==================== 阶段 01：纯粹沉浸式剧本工位 ==================== */}
            {stage === "script" ? (
                <section className="flex min-h-0 flex-1 flex-col bg-card">
                    <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/80 px-5">
                        <div className="flex min-w-0 items-center gap-2">
                            <Input
                                value={project.title}
                                onChange={(event) => updateProject(project.id, { title: event.target.value })}
                                variant="borderless"
                                placeholder="输入漫剧名称"
                                className="!w-64 !max-w-md !px-0 !text-base font-semibold"
                            />
                            <Select
                                size="small"
                                variant="filled"
                                value={project.genre}
                                onChange={(genre) => updateProject(project.id, { genre })}
                                options={GENRE_OPTIONS.map((item) => ({ label: item, value: item }))}
                                className="w-24"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <Tooltip title="编剧 / 提取角色 / 拆镜头使用的文本模型">
                                <div>
                                    <ModelPicker
                                        config={effectiveConfig}
                                        capability="text"
                                        value={project.textModel || effectiveConfig.textModel}
                                        onChange={(textModel) => updateProject(project.id, { textModel })}
                                        onMissingConfig={() => openConfigDialog(false, "channels")}
                                        placeholder="编剧文本模型"
                                        className="h-7 w-[165px] min-w-0 rounded-md border-border bg-background px-2 text-xs shadow-none"
                                    />
                                </div>
                            </Tooltip>
                            <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => scriptFileRef.current?.click()}>
                                导入文本
                            </Button>
                            <Button size="small" loading={scriptLoading} icon={<Wand2 className="size-3.5" />} onClick={() => void handleExpandScript()}>
                                智能扩写剧本
                            </Button>
                        </div>
                    </div>

                    {/* 固定框内滑动书写剧本 */}
                    <textarea
                        value={project.script}
                        onChange={(event) => updateProject(project.id, { script: event.target.value })}
                        placeholder="在这里输入故事创意、小说片段或现成剧本正文，支持固定框内滑动编辑..."
                        className="thin-scrollbar mx-auto h-full min-h-0 w-full max-w-5xl flex-1 resize-none overflow-y-auto border-0 bg-transparent px-6 py-5 text-[15px] leading-[1.9] text-foreground outline-none placeholder:text-muted-foreground/70"
                    />

                    <div className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-t border-border bg-background/80 px-5">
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

            {/* ==================== 阶段 02：角色与场景定妆墙（生图模型与具体图片参数就地配置） ==================== */}
            {stage === "assets" ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card/80 px-4 py-1.5">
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

                        <div className="flex flex-wrap items-center gap-2">
                            <Tooltip title="角色 / 场景定妆生图模型（单张与批量均使用）">
                                <div>
                                    <ModelPicker
                                        config={effectiveConfig}
                                        capability="image"
                                        value={project.imageModel || effectiveConfig.imageModel}
                                        onChange={(imageModel) => updateProject(project.id, { imageModel })}
                                        onMissingConfig={() => openConfigDialog(false, "channels")}
                                        placeholder="定妆生图模型"
                                        className="h-7 w-[152px] min-w-0 rounded-md border-border bg-background px-2 text-xs shadow-none"
                                    />
                                </div>
                            </Tooltip>

                            <CanvasImageSettingsPopover
                                config={projectImageSettingsConfig}
                                onConfigChange={handleProjectImageConfigChange}
                                placement="bottomRight"
                                buttonClassName="!h-7 !max-w-[155px] !justify-start !rounded-md !px-2 !text-xs"
                            />

                            <Button size="small" loading={extractLoading} icon={<Sparkles className="size-3.5" />} onClick={() => void handleExtractAssets()}>
                                重新提取设定
                            </Button>
                            <Button
                                size="small"
                                icon={<Plus className="size-3.5" />}
                                onClick={() => {
                                    const kind: ComicDramaAssetKind = assetFilter === "all" ? "character" : assetFilter;
                                    const next = createEmptyAsset(kind);
                                    next.prompt = buildDefaultAssetPrompt(kind, next.name, "", project.visualStyle);
                                    mutateProject(project.id, (current) => ({ ...current, assets: [...current.assets, next] }));
                                }}
                            >
                                手动新增
                            </Button>
                            <Button
                                size="small"
                                type="primary"
                                disabled={isBatchBusy || !project.assets.some((item) => !item.imageUrl)}
                                icon={<ImagePlus className="size-3.5" />}
                                onClick={() => void handleBatchAssetImages()}
                            >
                                批量生成定妆图
                            </Button>
                            <Button
                                size="small"
                                icon={<ArrowRight className="size-3.5" />}
                                onClick={() => {
                                    setStage("shots");
                                    if (!project.shots.length && project.script.trim()) {
                                        setSplitMode("replace");
                                        setSplitModalOpen(true);
                                    }
                                }}
                            >
                                去分镜出片
                            </Button>
                        </div>
                    </div>

                    <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-5">
                        {!filteredAssets.length ? (
                            <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/70 p-8 text-center">
                                <Empty description="还没有角色或场景设定，先从剧本自动提取吧" />
                                <Button type="primary" loading={extractLoading} icon={<Sparkles className="size-4" />} onClick={() => void handleExtractAssets()}>
                                    从剧本提取角色与场景
                                </Button>
                            </div>
                        ) : (
                            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                {filteredAssets.map((asset) => {
                                    const meta = ASSET_KIND_META[asset.kind];
                                    return (
                                        <div key={asset.id} className="group flex flex-col overflow-hidden rounded-xl border border-border bg-card transition hover:border-primary/45">
                                            <div className="relative aspect-square overflow-hidden bg-muted/60">
                                                <span className={cn("absolute left-2.5 top-2.5 z-10 rounded px-2 py-0.5 text-[11px] font-medium ring-1 backdrop-blur-sm", meta.badgeClass)}>
                                                    {meta.label}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        mutateProject(project.id, (current) => ({
                                                            ...current,
                                                            assets: current.assets.filter((item) => item.id !== asset.id),
                                                            shots: current.shots.map((shot) => ({ ...shot, assetIds: shot.assetIds.filter((id) => id !== asset.id) })),
                                                        }))
                                                    }
                                                    className="absolute right-2 top-2 z-10 inline-flex size-6 cursor-pointer items-center justify-center rounded-md bg-card/85 text-muted-foreground opacity-0 backdrop-blur-sm transition hover:text-rose-600 group-hover:opacity-100"
                                                >
                                                    <Trash2 className="size-3.5" />
                                                </button>

                                                {asset.imageUrl ? (
                                                    <>
                                                        <img
                                                            src={asset.imageUrl}
                                                            alt={asset.name}
                                                            className="h-full w-full cursor-pointer object-cover transition duration-300 group-hover:scale-[1.03]"
                                                            onClick={() => setPreviewMedia({ kind: "image", url: asset.imageUrl!, title: asset.name })}
                                                        />
                                                        <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1 rounded-lg bg-card/90 px-2 py-1 opacity-0 shadow-sm backdrop-blur-md transition group-hover:opacity-100">
                                                            <div className="flex items-center gap-0.5">
                                                                <Tooltip title="放大预览">
                                                                    <Button size="small" type="text" icon={<Expand className="size-3.5" />} onClick={() => setPreviewMedia({ kind: "image", url: asset.imageUrl!, title: asset.name })} />
                                                                </Tooltip>
                                                                <Tooltip title="上传替换">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<Upload className="size-3.5" />}
                                                                        onClick={() => {
                                                                            assetUploadIdRef.current = asset.id;
                                                                            assetUploadRef.current?.click();
                                                                        }}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="从素材库选择">
                                                                    <Button size="small" type="text" icon={<Layers className="size-3.5" />} onClick={() => setPickerAssetId(asset.id)} />
                                                                </Tooltip>
                                                                <Tooltip title="收藏到素材库">
                                                                    <Button size="small" type="text" icon={<FolderPlus className="size-3.5" />} onClick={() => handleSaveAssetToLibrary(asset)} />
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
                                                    <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-primary">
                                                        <LoaderCircle className="size-6 animate-spin" />
                                                        <span>正在绘制设定图...</span>
                                                    </div>
                                                ) : (
                                                    <div className="flex h-full flex-col items-center justify-center gap-2.5 p-5 text-center">
                                                        <span className="text-xs leading-5 text-muted-foreground">
                                                            {asset.kind === "character" ? "纯白底角色三视图，锁定全剧五官与穿搭" : "空景概念参考图，锁定光影与建筑氛围"}
                                                        </span>
                                                        <div className="flex items-center gap-1.5">
                                                            <Button
                                                                size="small"
                                                                type="primary"
                                                                disabled={isBatchBusy}
                                                                icon={<ImagePlus className="size-3.5" />}
                                                                onClick={() => void handleGenerateAssetImage(asset.id)}
                                                            >
                                                                生成设定图
                                                            </Button>
                                                            <Tooltip title="上传本地图片">
                                                                <Button
                                                                    size="small"
                                                                    icon={<Upload className="size-3.5" />}
                                                                    onClick={() => {
                                                                        assetUploadIdRef.current = asset.id;
                                                                        assetUploadRef.current?.click();
                                                                    }}
                                                                />
                                                            </Tooltip>
                                                            <Tooltip title="从素材库选择">
                                                                <Button size="small" icon={<Layers className="size-3.5" />} onClick={() => setPickerAssetId(asset.id)} />
                                                            </Tooltip>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex flex-1 flex-col gap-2 p-3">
                                                <div className="flex items-center gap-2">
                                                    <Input
                                                        size="small"
                                                        variant="borderless"
                                                        value={asset.name}
                                                        onChange={(event) => patchAsset(project.id, asset.id, { name: event.target.value })}
                                                        placeholder="名称"
                                                        className="!px-0 !text-sm font-semibold"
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
                                                        className="w-16 shrink-0"
                                                    />
                                                </div>
                                                {asset.error ? <p className="m-0 text-[11px] text-rose-500">{asset.error}</p> : null}
                                                <Input
                                                    size="small"
                                                    value={asset.description}
                                                    onChange={(event) => patchAsset(project.id, asset.id, { description: event.target.value })}
                                                    placeholder="简短特征（发型/服装/光线氛围）"
                                                />
                                                <Input.TextArea
                                                    value={asset.prompt}
                                                    onChange={(event) => patchAsset(project.id, asset.id, { prompt: event.target.value })}
                                                    autoSize={{ minRows: 2, maxRows: 3 }}
                                                    placeholder="设定图生图提示词"
                                                    className="text-xs"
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

            {/* ==================== 阶段 04：成片连播影院 ==================== */}
            {stage === "preview" ? (
                !playableShots.length ? (
                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-card">
                        <Empty description="还没有生成完成的镜头视频，先去「分镜出片」渲染几个镜头吧" />
                        <Button type="primary" onClick={() => setStage("shots")}>
                            去分镜出片
                        </Button>
                    </div>
                ) : (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                        <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-[#101615] p-5">
                            <div className="relative flex h-full w-full max-w-5xl items-center justify-center overflow-hidden rounded-xl bg-black">
                                {currentPlayingShot?.video?.url ? (
                                    <video
                                        key={currentPlayingShot.id}
                                        src={currentPlayingShot.video.url}
                                        controls
                                        autoPlay
                                        playsInline
                                        className="h-full w-full object-contain"
                                        onEnded={() => {
                                            if (playIndex + 1 < playableShots.length) setPlayIndex(playIndex + 1);
                                        }}
                                    />
                                ) : null}
                                {showSubtitle && currentPlayingShot?.dialogue ? (
                                    <div className="pointer-events-none absolute inset-x-8 bottom-12 flex justify-center">
                                        <span className="rounded-lg bg-black/65 px-4 py-2 text-center text-sm font-medium text-white backdrop-blur-md">
                                            {currentPlayingShot.dialogue}
                                        </span>
                                    </div>
                                ) : null}
                            </div>
                        </div>

                        <div className="shrink-0 border-t border-border bg-card px-5 py-3">
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                    <Button size="small" disabled={playIndex <= 0} icon={<SkipBack className="size-3.5" />} onClick={() => setPlayIndex((i) => Math.max(0, i - 1))}>
                                        上一镜
                                    </Button>
                                    <Button
                                        size="small"
                                        disabled={playIndex >= playableShots.length - 1}
                                        icon={<SkipForward className="size-3.5" />}
                                        onClick={() => setPlayIndex((i) => Math.min(playableShots.length - 1, i + 1))}
                                    >
                                        下一镜
                                    </Button>
                                    <span className="ml-1 text-xs text-muted-foreground">
                                        #{String(currentPlayingShot?.sequence || 1).padStart(2, "0")} {currentPlayingShot?.title}（{playIndex + 1}/{playableShots.length}）
                                    </span>
                                </div>
                                <div className="flex items-center gap-3">
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                        <Switch size="small" checked={showSubtitle} onChange={setShowSubtitle} />
                                        <span>预览字幕</span>
                                    </label>
                                    <Button type="primary" size="small" loading={exportingZip} icon={<Download className="size-3.5" />} onClick={() => void handleExportVideos()}>
                                        打包下载全部视频
                                    </Button>
                                </div>
                            </div>

                            <div className="thin-scrollbar flex gap-2.5 overflow-x-auto pb-1">
                                {playableShots.map((shot, idx) => {
                                    const active = idx === playIndex;
                                    return (
                                        <button
                                            key={shot.id}
                                            type="button"
                                            onClick={() => setPlayIndex(idx)}
                                            className={cn(
                                                "flex w-40 shrink-0 cursor-pointer flex-col overflow-hidden rounded-lg border text-left transition",
                                                active ? "border-primary ring-2 ring-primary/25" : "border-border hover:border-primary/45",
                                            )}
                                        >
                                            <div className="relative flex aspect-video items-center justify-center overflow-hidden bg-slate-900">
                                                {shot.image?.url ? (
                                                    <img src={shot.image.url} alt={shot.title} className="h-full w-full object-cover" />
                                                ) : (
                                                    <Clapperboard className="size-5 text-white/50" />
                                                )}
                                                <span className="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white">
                                                    #{String(shot.sequence).padStart(2, "0")}
                                                </span>
                                                <span className="absolute bottom-1.5 right-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white">
                                                    {shot.durationSeconds}秒
                                                </span>
                                            </div>
                                            <div className="truncate px-2 py-1 text-xs font-medium text-foreground">{shot.title}</div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                )
            ) : null}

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
                        <div className="mb-1.5 text-xs text-muted-foreground">创作重点指示（可选）</div>
                        <Input.TextArea
                            value={splitHint}
                            onChange={(event) => setSplitHint(event.target.value)}
                            autoSize={{ minRows: 3, maxRows: 5 }}
                            placeholder="例如：节奏清新舒缓、多给光影空镜与人物眼神特写"
                        />
                    </div>
                </div>
            </Modal>

            <AssetPickerModal open={Boolean(pickerAssetId)} onClose={() => setPickerAssetId(null)} onInsert={handlePickFromMyAssets} />

            <Modal
                title={previewMedia?.title}
                open={Boolean(previewMedia)}
                footer={null}
                width={860}
                centered
                destroyOnHidden
                onCancel={() => setPreviewMedia(null)}
            >
                {previewMedia?.kind === "image" ? (
                    <img src={previewMedia.url} alt={previewMedia.title} className="max-h-[75vh] w-full rounded-xl object-contain" />
                ) : previewMedia?.kind === "video" ? (
                    <video src={previewMedia.url} controls autoPlay className="max-h-[75vh] w-full rounded-xl bg-black" />
                ) : null}
            </Modal>
        </div>
    );
}
