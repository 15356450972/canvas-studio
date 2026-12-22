import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { nanoid } from "nanoid";
import {
    AlertCircle,
    ArrowLeft,
    ArrowRight,
    Bot,
    Clapperboard,
    Copy,
    Download,
    FileCode2,
    FileText,
    Film,
    FolderOpen,
    Layers,
    Link2,
    LoaderCircle,
    Maximize2,
    Moon,
    Pencil,
    PlayCircle,
    Plus,
    RefreshCw,
    Search,
    SlidersHorizontal,
    Sparkles,
    Square,
    Sun,
    Trash2,
    Upload,
    Users,
    Video,
} from "lucide-react";
import { App, Button, Checkbox, Dropdown, Empty, Input, Modal, Popover, Select, Tabs, Tooltip } from "antd";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { ModelPicker } from "@/components/model-picker";
import { useCopyText } from "@/hooks/use-copy-text";
import { formatBytes, formatDuration } from "@/lib/image-utils";
import { fetchableMediaUrl } from "@/lib/media-url";
import { cn } from "@/lib/utils";
import {
    analyzeVideoReverse,
    formatShotDuration,
    formatTimestamp,
    parseVideoReverseResult,
    parseVideoReverseScriptResult,
    type VideoReverseShot,
    type VideoReverseTransport,
} from "@/services/api/video-reverse";
import { cacheVideoReverseFile, isDesktop, removeVideoReverseCacheFile } from "@/services/desktop";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile } from "@/services/file-storage";
import { resolveImageUrl } from "@/services/image-storage";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { getProjectEpisodes, useComicDramaStore } from "@/stores/use-comic-drama-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import {
    createReverseEpisode,
    formatReverseEpisodeLabel,
    getActiveReverseEpisode,
    inferDramaTitleFromFileName,
    mergeReverseAssets,
    reindexReverseEpisodes,
    sortVideoFilesNaturally,
    useVideoReverseStore,
    type VideoReverseEpisode,
    type VideoReverseProject,
} from "@/stores/use-video-reverse-store";
import { AssetReplaceStudio } from "./components/asset-replace-studio";
import { ScriptReverseStudio } from "./components/script-reverse-studio";
import { ShotBreakdownRow } from "./components/shot-breakdown-row";
import { ShotEditModal } from "./components/shot-edit-modal";
import { StoryboardGenerateStudio } from "./components/storyboard-generate-studio";
import {
    buildCanvasFromEpisode,
    buildDramaPackageFromProject,
    captureAllShotThumbnails,
    captureSingleShotThumbnail,
    exportProjectJson,
    exportProjectMarkdown,
    fillAssetSourceImagesFromShots,
    hydrateVideoReverseProjectMedia,
} from "./video-reverse-helpers";

type WorkspaceStage = "episodes" | "script" | "shots" | "assets" | "storyboard";

const TRANSPORT_OPTIONS: Array<{ value: VideoReverseTransport; label: string; desc: string }> = [
    { value: "auto", label: "自动直传", desc: "Gemini 官方用 Files API，第三方 Gemini 用 Base64，OpenAI 兼容用公网链接" },
    { value: "gemini_files", label: "Gemini Files", desc: "上传原始视频到 Gemini Files API，无 Base64 膨胀" },
    { value: "public_url", label: "公网链接", desc: "通过已配置的图床 / R2 生成直链传给模型" },
    { value: "base64", label: "Base64 直传", desc: "内联编码直接发给接口，不经过公网图床" },
];

function readRemoteVideoMeta(url: string): Promise<{ width?: number; height?: number; durationMs?: number }> {
    return new Promise((resolve) => {
        const video = document.createElement("video");
        video.crossOrigin = "anonymous";
        video.preload = "metadata";
        const done = () => {
            resolve({
                width: video.videoWidth || undefined,
                height: video.videoHeight || undefined,
                durationMs: Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration * 1000) : undefined,
            });
            video.removeAttribute("src");
            video.load();
        };
        video.onloadedmetadata = done;
        video.onerror = () => resolve({});
        video.src = fetchableMediaUrl(url);
    });
}

function defaultReverseModel(models: string[], textModel: string, fallback: string) {
    const geminiCandidate = models.find((m) => /gemini/i.test(m) && !/image|imagen|veo/i.test(m));
    return geminiCandidate || textModel || fallback || "";
}

function isVideoFile(file: File) {
    return file.type.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(file.name);
}

function buildAntigravityScriptMcpInstruction(project: VideoReverseProject, episode: VideoReverseEpisode) {
    const durationText = episode.video.durationMs ? `${(episode.video.durationMs / 1000).toFixed(2)} 秒` : "未知";
    const sizeText = episode.video.width && episode.video.height ? `${episode.video.width}×${episode.video.height}` : "未知";
    const lines = [
        `请观看并聆听短剧《${project.title}》的 ${episode.title}（第 ${episode.number} 集）完整音视频，直接反推成「可编辑拍摄剧本 + 角色/场景/道具设定（含音色与外观锚点）」，并写回「喵呜漫剧」软件：`,
        episode.video.localFilePath
            ? `- 本机视频路径：${episode.video.localFilePath}（请直接用 read_file 观看完整画面与音轨）`
            : `- 项目 ID：${project.id}，分集 ID：${episode.id}（请先调用 miaowu-drama 的 video_reverse_get 获取本机视频路径）`,
        `- 写入目标：projectId="${project.id}"，episodeId="${episode.id}"`,
        `- 视频规格：${sizeText}，时长约 ${durationText}`,
        ...(episode.customPrompt.trim() ? [`- 补充要求：${episode.customPrompt.trim()}`] : []),
        "",
        "请直接调用 miaowu-drama MCP 工具 `video_reverse_save_result`，传入：",
        `- projectId: "${project.id}"，episodeId: "${episode.id}"`,
        "- title、genre、visualStyle、synopsis",
        "- script：完整可编辑中文拍摄剧本（含【核心人物小传与音色】【主要场景】及按时间段分场的画面动作、真实台词/画外音与音效）",
        "- assets：角色/场景/道具数组（人物包含 description 外观锚点、voiceDescription 音色与纯白背景三视图 prompt）",
        "- 可选 storyboardShots：按商业广告级高清防脏 + `@角色(外观锚点)` + `0-4秒/4-8秒` 硬切口型音色模板拆好的 ≤15s 分镜数组",
    ];
    return lines.join("\n");
}

function buildAntigravityMcpInstruction(project: VideoReverseProject, episode: VideoReverseEpisode) {
    const durationText = episode.video.durationMs ? `${(episode.video.durationMs / 1000).toFixed(2)} 秒` : "未知";
    const sizeText = episode.video.width && episode.video.height ? `${episode.video.width}×${episode.video.height}` : "未知";
    const knownAssets = project.assets
        .slice(0, 40)
        .map((a) => `${a.name}（${a.kind === "character" ? "角色" : a.kind === "scene" ? "场景" : "道具"}）`)
        .join("、");
    const lines = [
        `请帮我对短剧《${project.title}》的 ${episode.title}（第 ${episode.number} 集）做专业逐镜头拉片反推，并直接写回「喵呜漫剧」软件展示：`,
        episode.video.localFilePath
            ? `- 本机视频路径：${episode.video.localFilePath}（请直接用 read_file 观看完整画面与音轨）`
            : `- 项目 ID：${project.id}，分集 ID：${episode.id}（请先调用 miaowu-drama 的 video_reverse_get 获取本机视频路径）`,
        `- 写入目标：projectId="${project.id}"，episodeId="${episode.id}"`,
        `- 视频规格：${sizeText}，时长约 ${durationText}`,
        ...(knownAssets ? [`- 本剧已有角色/场景/道具（同角色/场景请沿用精确名称保持跨集统一）：${knownAssets}`] : []),
        ...(episode.customPrompt.trim() ? [`- 补充分析要求：${episode.customPrompt.trim()}`] : []),
        "",
        "拆解完成后，请直接调用 miaowu-drama MCP 工具 `video_reverse_save_result`，传入：",
        `- projectId: "${project.id}"，episodeId: "${episode.id}"`,
        "- title、genre、visualStyle、synopsis、assets（角色/场景/道具设定与提示词）",
        "- shots（完整逐镜头数组，包含 startTime/endTime(HH:MM:SS.mmm)、visualSummary、scene、characters、dialogue、shotSize、composition、cameraAngle、cameraMovement、focalAndDepth、lightingAndColor、editing、soundAndMusic、storyboardFunction、narrativeFunction、imagePrompt、videoPrompt）",
    ];
    return lines.join("\n");
}

function buildManualJsonPrompt(project: VideoReverseProject, episode: VideoReverseEpisode) {
    const durationText = episode.video.durationMs ? `${(episode.video.durationMs / 1000).toFixed(2)} 秒` : "未知";
    const knownAssets = project.assets.slice(0, 40).map((a) => a.name).join("、");
    const lines = [
        `请观看并聆听《${project.title}》${episode.title} 完整视频，按真实镜头切点输出严格 JSON 格式的逐镜头专业拉片表（不要输出多余解释）：`,
        ...(episode.video.localFilePath ? [`视频路径：${episode.video.localFilePath}`] : []),
        `视频时长参考：约 ${durationText}`,
        ...(knownAssets ? [`本剧已有角色/场景/道具名（请沿用统一命名）：${knownAssets}`] : []),
        ...(episode.customPrompt.trim() ? [`补充分析要求：${episode.customPrompt.trim()}`] : []),
        "",
        "JSON 格式：",
        '{"title":"剧集标题","genre":"题材","visualStyle":"画风影调","synopsis":"剧情概览","assets":[{"kind":"character|scene|prop","name":"名称","description":"外观或环境特征","prompt":"设定图提示词"}],"shots":[{"sequence":1,"startTime":"00:00:00.000","endTime":"00:00:02.040","visualSummary":"画面详细描述","scene":"场景","characters":["角色"],"dialogue":"台词对白（含画外音标注；无填无）","shotSize":"景别","composition":"构图","cameraAngle":"镜头类型与机位","cameraMovement":"运镜方法","focalAndDepth":"焦距与景深","lightingAndColor":"光影与色调","editing":"剪辑与字幕文字","soundAndMusic":"音乐与音效","storyboardFunction":"分镜功能","narrativeFunction":"镜头叙事功能","imagePrompt":"生图反推提示词（无字幕）","videoPrompt":"生视频反推提示词（含@角色/@场景，无字幕）"}]}',
    ];
    return lines.join("\n");
}

export default function VideoReversePage({ mode = "home" }: { mode?: "home" | "workspace" }) {
    const { message, modal } = App.useApp();
    const copyText = useCopyText();
    const navigate = useNavigate();
    const { id: routeProjectId } = useParams<{ id: string }>();

    const config = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const importCanvasProject = useCanvasStore((state) => state.importProject);
    const dramaProjects = useComicDramaStore((state) => state.projects);
    const createDramaProject = useComicDramaStore((state) => state.createProject);
    const updateDramaProject = useComicDramaStore((state) => state.updateProject);
    const mutateDramaProject = useComicDramaStore((state) => state.mutateProject);

    const hydrated = useVideoReverseStore((state) => state.hydrated);
    const projects = useVideoReverseStore((state) => state.projects);
    const preferredModel = useVideoReverseStore((state) => state.preferredModel);
    const preferredTransport = useVideoReverseStore((state) => state.preferredTransport);
    const createProject = useVideoReverseStore((state) => state.createProject);
    const setActiveProjectId = useVideoReverseStore((state) => state.setActiveProjectId);
    const setPreferredModel = useVideoReverseStore((state) => state.setPreferredModel);
    const setPreferredTransport = useVideoReverseStore((state) => state.setPreferredTransport);
    const updateProject = useVideoReverseStore((state) => state.updateProject);
    const mutateProject = useVideoReverseStore((state) => state.mutateProject);
    const deleteProject = useVideoReverseStore((state) => state.deleteProject);

    const project = useMemo(
        () => (mode === "workspace" && routeProjectId ? projects.find((item) => item.id === routeProjectId) || null : null),
        [mode, projects, routeProjectId],
    );

    const activeEpisode = useMemo(() => (project ? getActiveReverseEpisode(project) : null), [project]);

    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const uploadModeRef = useRef<"create_project" | "append_episodes">("create_project");
    const abortControllerRef = useRef<AbortController | null>(null);
    const thumbAbortRef = useRef<AbortController | null>(null);

    // 大厅与新建弹窗状态
    const [projectKeyword, setProjectKeyword] = useState("");
    const [uploadModalMode, setUploadModalMode] = useState<"create_project" | "append_episodes" | null>(null);
    const [newDramaTitle, setNewDramaTitle] = useState("");
    const [dragging, setDragging] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [remoteUrlInput, setRemoteUrlInput] = useState("");
    const [draftPrompt, setDraftPrompt] = useState("");
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [renameProjectTarget, setRenameProjectTarget] = useState<{ id: string; title: string } | null>(null);
    const [renameEpisodeTarget, setRenameEpisodeTarget] = useState<{ episodeId: string; title: string } | null>(null);
    const [projectCovers, setProjectCovers] = useState<Record<string, string>>({});

    // 工作台状态
    const [stage, setStage] = useState<WorkspaceStage>("shots");
    const [streamText, setStreamText] = useState("");
    const [showStreamPreview, setShowStreamPreview] = useState(false);
    const [searchKeyword, setSearchKeyword] = useState("");
    const [playingShotId, setPlayingShotId] = useState<string | null>(null);
    const [editingShot, setEditingShot] = useState<VideoReverseShot | null>(null);
    const [capturingThumbnails, setCapturingThumbnails] = useState(false);
    const [videoPreviewOpen, setVideoPreviewOpen] = useState(false);

    // 导入到已有漫剧弹窗
    const [importDramaOpen, setImportDramaOpen] = useState(false);
    const [importScope, setImportScope] = useState<"all" | "current">("all");
    const [targetDramaId, setTargetDramaId] = useState("");
    const [importWithThumbnails, setImportWithThumbnails] = useState(true);

    // 反重力协同弹窗
    const [antigravityModalOpen, setAntigravityModalOpen] = useState(false);
    const [antigravityTab, setAntigravityTab] = useState<"mcp" | "json">("mcp");
    const [antigravityMode, setAntigravityMode] = useState<"shots" | "script">("shots");
    const [preparingCache, setPreparingCache] = useState(false);
    const [jsonImportText, setJsonImportText] = useState("");

    const selectedModel = useMemo(
        () => project?.model || preferredModel || defaultReverseModel(config.models, config.textModel, config.model),
        [config.model, config.models, config.textModel, preferredModel, project?.model],
    );

    const selectedTransport: VideoReverseTransport = project?.transport || preferredTransport || "auto";

    // 同步当前激活项目 ID
    useEffect(() => {
        if (mode === "workspace" && project) {
            setActiveProjectId(project.id);
            if (!project.episodes.length) setStage("episodes");
        }
    }, [mode, project?.id, setActiveProjectId]);

    // 恢复工作台内全部剧集视频、镜头缩略图、资产旧/新图的 IndexedDB URL
    useEffect(() => {
        if (!project) return;
        let cancelled = false;
        void hydrateVideoReverseProjectMedia(project).then(
            ({ episodeVideos, shotThumbnails, storyboardMedia, assetSourceUrls, assetTargetUrls }) => {
                if (cancelled) return;
                const episodesNeedUpdate = project.episodes.some(
                    (ep) =>
                        (episodeVideos[ep.id] && episodeVideos[ep.id] !== ep.video.url) ||
                        ep.shots.some((s) => shotThumbnails[s.id] && shotThumbnails[s.id] !== s.thumbnail?.url) ||
                        (ep.storyboardShots || []).some((sb) => {
                            const m = storyboardMedia[sb.id];
                            if (!m) return false;
                            return (
                                (m.videoUrl && m.videoUrl !== sb.video?.url) ||
                                (m.imageUrl && m.imageUrl !== sb.image?.url) ||
                                (m.sourceVideoUrl && m.sourceVideoUrl !== sb.sourceVideo?.url) ||
                                (sb.videoHistory || []).some((h) => h.storageKey && m.historyUrls[h.storageKey] && m.historyUrls[h.storageKey] !== h.url)
                            );
                        }),
                );
                const assetsNeedUpdate = project.assets.some(
                    (a) =>
                        (assetSourceUrls[a.id] && assetSourceUrls[a.id] !== a.sourceImage?.url) ||
                        (assetTargetUrls[a.id] && assetTargetUrls[a.id] !== a.targetImage?.url),
                );
                if (!episodesNeedUpdate && !assetsNeedUpdate) return;
                mutateProject(project.id, (prev) => ({
                    ...prev,
                    episodes: episodesNeedUpdate
                        ? prev.episodes.map((ep) => ({
                              ...ep,
                              video: episodeVideos[ep.id] ? { ...ep.video, url: episodeVideos[ep.id] } : ep.video,
                              shots: ep.shots.map((s) =>
                                  shotThumbnails[s.id]
                                      ? { ...s, thumbnail: { ...s.thumbnail, url: shotThumbnails[s.id] } }
                                      : s,
                              ),
                              ...(ep.storyboardShots?.length
                                  ? {
                                        storyboardShots: ep.storyboardShots.map((sb) => {
                                            const m = storyboardMedia[sb.id];
                                            if (!m) return sb;
                                            return {
                                                ...sb,
                                                ...(sb.video && m.videoUrl ? { video: { ...sb.video, url: m.videoUrl } } : {}),
                                                ...(sb.image && m.imageUrl ? { image: { ...sb.image, url: m.imageUrl } } : {}),
                                                ...(sb.sourceVideo && m.sourceVideoUrl
                                                    ? { sourceVideo: { ...sb.sourceVideo, url: m.sourceVideoUrl } }
                                                    : {}),
                                                ...(sb.videoHistory?.length
                                                    ? {
                                                          videoHistory: sb.videoHistory.map((h) =>
                                                              h.storageKey && m.historyUrls[h.storageKey]
                                                                  ? { ...h, url: m.historyUrls[h.storageKey] }
                                                                  : h,
                                                          ),
                                                      }
                                                    : {}),
                                            };
                                        }),
                                    }
                                  : {}),
                          }))
                        : prev.episodes,
                    assets: assetsNeedUpdate
                        ? prev.assets.map((a) => ({
                              ...a,
                              sourceImage:
                                  assetSourceUrls[a.id] && a.sourceImage
                                      ? { ...a.sourceImage, url: assetSourceUrls[a.id] }
                                      : a.sourceImage,
                              targetImage:
                                  assetTargetUrls[a.id] && a.targetImage
                                      ? { ...a.targetImage, url: assetTargetUrls[a.id] }
                                      : a.targetImage,
                          }))
                        : prev.assets,
                }));
            },
        );
        return () => {
            cancelled = true;
        };
    }, [project?.id, mutateProject]);

    // 恢复项目大厅各短剧卡片封面缩略图
    useEffect(() => {
        if (mode !== "home" || !projects.length) return;
        let cancelled = false;
        void Promise.all(
            projects.map(async (item) => {
                const thumb = item.episodes
                    .flatMap((ep) => ep.shots)
                    .find((s) => s.thumbnail?.storageKey || s.thumbnail?.url)?.thumbnail;
                if (!thumb) return [item.id, ""] as const;
                const url = await resolveImageUrl(thumb.storageKey, thumb.url || "");
                return [item.id, url] as const;
            }),
        ).then((pairs) => {
            if (cancelled) return;
            const next: Record<string, string> = {};
            pairs.forEach(([id, url]) => {
                if (url) next[id] = url;
            });
            setProjectCovers(next);
        });
        return () => {
            cancelled = true;
        };
    }, [mode, projects]);

    useEffect(() => {
        setPlayingShotId(null);
        setSearchKeyword("");
        setStreamText("");
    }, [project?.id, activeEpisode?.id]);

    useEffect(() => {
        return () => {
            abortControllerRef.current?.abort();
            thumbAbortRef.current?.abort();
        };
    }, []);

    const openReverseProject = (id: string, nextStage: WorkspaceStage = "shots") => {
        setActiveProjectId(id);
        setStage(nextStage);
        navigate(`/video-reverse/${id}`);
    };

    const patchEpisode = useCallback(
        (projectId: string, episodeId: string, updater: (ep: VideoReverseEpisode) => VideoReverseEpisode) => {
            mutateProject(projectId, (prev) => ({
                ...prev,
                episodes: prev.episodes.map((ep) => (ep.id === episodeId ? updater(ep) : ep)),
            }));
        },
        [mutateProject],
    );

    const handleModelChange = (model: string) => {
        setPreferredModel(model);
        if (project) updateProject(project.id, { model });
    };

    const handleTransportChange = (transport: VideoReverseTransport) => {
        setPreferredTransport(transport);
        if (project) updateProject(project.id, { transport });
    };

    const runThumbnailCapture = useCallback(
        async (projectId: string, episodeId: string, videoUrl: string, shots: VideoReverseShot[]) => {
            if (!videoUrl || !shots.length) return;
            thumbAbortRef.current?.abort();
            const controller = new AbortController();
            thumbAbortRef.current = controller;
            setCapturingThumbnails(true);
            try {
                await captureAllShotThumbnails(
                    videoUrl,
                    shots,
                    (shotId, thumbnail) => {
                        mutateProject(projectId, (prev) => {
                            let updatedShots: VideoReverseShot[] = [];
                            const episodes = prev.episodes.map((ep) => {
                                if (ep.id !== episodeId) return ep;
                                updatedShots = ep.shots.map((s) => (s.id === shotId ? { ...s, thumbnail } : s));
                                return { ...ep, shots: updatedShots };
                            });
                            return {
                                ...prev,
                                episodes,
                                assets: fillAssetSourceImagesFromShots(prev.assets, updatedShots),
                            };
                        });
                    },
                    controller.signal,
                );
            } finally {
                if (thumbAbortRef.current === controller) {
                    thumbAbortRef.current = null;
                    setCapturingThumbnails(false);
                }
            }
        },
        [mutateProject],
    );

    const handleStartAnalyze = useCallback(
        async (targetEpisode?: VideoReverseEpisode) => {
            if (!project) return;
            const episode = targetEpisode || activeEpisode;
            if (!episode) return;
            const modelToUse = project.model || selectedModel;
            if (!modelToUse) {
                message.warning("请先选择或配置支持视频理解的模型");
                openConfigDialog(false, "channels");
                return;
            }

            abortControllerRef.current?.abort();
            const controller = new AbortController();
            abortControllerRef.current = controller;
            setPlayingShotId(null);
            setStreamText("");
            updateProject(project.id, { model: modelToUse, transport: selectedTransport });
            patchEpisode(project.id, episode.id, (ep) => ({
                ...ep,
                status: "analyzing",
                stageText: "正在准备完整视频...",
                error: undefined,
            }));

            try {
                const blob = episode.video.storageKey ? (await getMediaBlob(episode.video.storageKey)) || undefined : undefined;
                const resolvedVideoUrl = await resolveMediaUrl(episode.video.storageKey, episode.video.url);
                if (!blob && !resolvedVideoUrl) {
                    throw new Error("本地视频文件已丢失，请重新上传视频");
                }

                const result = await analyzeVideoReverse(
                    config,
                    {
                        blob,
                        videoUrl: resolvedVideoUrl,
                        storageKey: episode.video.storageKey,
                        fileName: episode.video.fileName,
                        mimeType: episode.video.mimeType,
                        durationMs: episode.video.durationMs,
                        width: episode.video.width,
                        height: episode.video.height,
                        model: modelToUse,
                        transport: selectedTransport,
                        customPrompt: episode.customPrompt,
                        existingAssets: project.assets.map((a) => ({
                            kind: a.kind,
                            name: a.name,
                            description: a.description,
                        })),
                    },
                    {
                        signal: controller.signal,
                        onStage: (stageText) => patchEpisode(project.id, episode.id, (ep) => ({ ...ep, stageText })),
                        onDelta: (text) => setStreamText(text),
                    },
                );

                mutateProject(project.id, (prev) => {
                    const mergedAssets = mergeReverseAssets(prev.assets, result.assets, episode.id);
                    return {
                        ...prev,
                        genre: prev.genre && prev.genre !== "短剧" ? prev.genre : result.genre || prev.genre,
                        visualStyle: prev.visualStyle || result.visualStyle,
                        synopsis: prev.synopsis || result.synopsis,
                        assets: mergedAssets,
                        episodes: prev.episodes.map((ep) =>
                            ep.id === episode.id
                                ? {
                                      ...ep,
                                      synopsis: result.synopsis || ep.synopsis,
                                      shots: result.shots,
                                      rawText: result.rawText,
                                      status: "success",
                                      stageText: undefined,
                                      error: undefined,
                                      updatedAt: new Date().toISOString(),
                                  }
                                : ep,
                        ),
                    };
                });
                message.success(`${episode.title} 反推完成，共拆解出 ${result.shots.length} 个镜头`);

                if (resolvedVideoUrl) {
                    void runThumbnailCapture(project.id, episode.id, resolvedVideoUrl, result.shots);
                }
            } catch (error) {
                const aborted =
                    controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
                if (aborted) {
                    patchEpisode(project.id, episode.id, (ep) => ({
                        ...ep,
                        status: ep.shots.length ? "success" : "idle",
                        stageText: undefined,
                        error: undefined,
                    }));
                    message.info("已停止视频反推");
                } else {
                    const detail = error instanceof Error ? error.message : String(error || "视频反推失败");
                    patchEpisode(project.id, episode.id, (ep) => ({
                        ...ep,
                        status: "error",
                        stageText: undefined,
                        error: detail,
                    }));
                    message.error(detail);
                }
            } finally {
                if (abortControllerRef.current === controller) {
                    abortControllerRef.current = null;
                }
            }
        },
        [activeEpisode, config, message, mutateProject, openConfigDialog, patchEpisode, project, runThumbnailCapture, selectedModel, selectedTransport, updateProject],
    );

    const handleStopAnalyze = () => {
        abortControllerRef.current?.abort();
    };

    const handleVideoFilesSelected = async (rawFiles: FileList | File[], targetMode: "create_project" | "append_episodes") => {
        const videoFiles = sortVideoFilesNaturally(Array.from(rawFiles).filter(isVideoFile));
        if (!videoFiles.length) {
            message.warning("请上传视频文件（支持 MP4、MOV、WebM 等格式，可一次多选整部短剧）");
            return;
        }
        setUploading(true);
        try {
            const startNumber = targetMode === "append_episodes" && project ? project.episodes.length + 1 : 1;
            const createdEpisodes: VideoReverseEpisode[] = [];
            const cacheTasks: Array<{ episodeId: string; file: File }> = [];

            for (let i = 0; i < videoFiles.length; i += 1) {
                const file = videoFiles[i];
                const uploaded = await uploadMediaFile(file, "video-reverse");
                const epNum = startNumber + i;
                const episode = createReverseEpisode(
                    epNum,
                    {
                        url: uploaded.url,
                        storageKey: uploaded.storageKey,
                        fileName: file.name,
                        mimeType: uploaded.mimeType || file.type || "video/mp4",
                        bytes: uploaded.bytes,
                        width: uploaded.width,
                        height: uploaded.height,
                        durationMs: uploaded.durationMs,
                    },
                    {
                        title: formatReverseEpisodeLabel(epNum),
                        customPrompt: draftPrompt.trim(),
                    },
                );
                createdEpisodes.push(episode);
                cacheTasks.push({ episodeId: episode.id, file });
            }

            setDraftPrompt("");
            setUploadModalMode(null);

            let targetProjectId = "";
            if (targetMode === "append_episodes" && project) {
                targetProjectId = project.id;
                mutateProject(project.id, (prev) => {
                    const nextEpisodes = reindexReverseEpisodes([...prev.episodes, ...createdEpisodes]);
                    return {
                        ...prev,
                        episodes: nextEpisodes,
                        activeEpisodeId: prev.activeEpisodeId || createdEpisodes[0]?.id,
                    };
                });
                message.success(`已追加 ${createdEpisodes.length} 集视频`);
            } else {
                const title = newDramaTitle.trim() || inferDramaTitleFromFileName(videoFiles[0].name);
                setNewDramaTitle("");
                targetProjectId = createProject({
                    title,
                    model: selectedModel,
                    transport: selectedTransport,
                    episodes: createdEpisodes,
                });
                message.success(`已创建《${title}》（共 ${createdEpisodes.length} 集）`);
                openReverseProject(targetProjectId, createdEpisodes.length > 1 ? "episodes" : "shots");
            }

            if (isDesktop && targetProjectId) {
                const pid = targetProjectId;
                void Promise.all(
                    cacheTasks.map(async ({ episodeId, file }) => {
                        try {
                            const cached = await cacheVideoReverseFile(episodeId, file.name, file);
                            patchEpisode(pid, episodeId, (ep) => ({
                                ...ep,
                                video: { ...ep.video, localFilePath: cached.path, cacheFileName: cached.fileName },
                            }));
                        } catch {
                            // 静默忽略单条缓存失败
                        }
                    }),
                );
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "载入视频失败");
        } finally {
            setUploading(false);
        }
    };

    const handleLoadRemoteUrl = async () => {
        const url = remoteUrlInput.trim();
        if (!/^https?:\/\//i.test(url)) {
            message.warning("请输入有效的 http / https 视频链接");
            return;
        }
        const targetMode = uploadModalMode || "create_project";
        setUploading(true);
        try {
            const meta = await readRemoteVideoMeta(url);
            const guessedName = decodeURIComponent(url.split("?")[0].split("/").pop() || "在线视频.mp4");
            const epNum = targetMode === "append_episodes" && project ? project.episodes.length + 1 : 1;
            const episode = createReverseEpisode(
                epNum,
                {
                    url,
                    publicUrl: url,
                    fileName: guessedName,
                    mimeType: "video/mp4",
                    width: meta.width,
                    height: meta.height,
                    durationMs: meta.durationMs,
                },
                { title: formatReverseEpisodeLabel(epNum), customPrompt: draftPrompt.trim() },
            );
            setRemoteUrlInput("");
            setDraftPrompt("");
            setUploadModalMode(null);

            if (targetMode === "append_episodes" && project) {
                mutateProject(project.id, (prev) => ({
                    ...prev,
                    episodes: reindexReverseEpisodes([...prev.episodes, episode]),
                    activeEpisodeId: episode.id,
                }));
                message.success("已追加在线视频分集");
            } else {
                const title = newDramaTitle.trim() || inferDramaTitleFromFileName(guessedName);
                setNewDramaTitle("");
                const id = createProject({
                    title,
                    model: selectedModel,
                    transport: selectedTransport,
                    episodes: [episode],
                });
                message.success("已创建视频反推项目");
                openReverseProject(id, "shots");
            }
        } finally {
            setUploading(false);
        }
    };

    const handlePickFromAssets = async (payload: InsertAssetPayload) => {
        if (payload.kind !== "video") {
            message.warning("请选择视频类型的素材");
            return;
        }
        const targetMode = uploadModalMode || "create_project";
        setAssetPickerOpen(false);
        setUploadModalMode(null);
        const resolvedUrl = await resolveMediaUrl(payload.storageKey, payload.url);
        const meta = resolvedUrl ? await readRemoteVideoMeta(resolvedUrl) : {};
        const epNum = targetMode === "append_episodes" && project ? project.episodes.length + 1 : 1;
        const episode = createReverseEpisode(
            epNum,
            {
                url: resolvedUrl || payload.url,
                storageKey: payload.storageKey,
                fileName: `${payload.title || "asset-video"}.mp4`,
                mimeType: "video/mp4",
                width: payload.width || meta.width,
                height: payload.height || meta.height,
                durationMs: meta.durationMs,
            },
            { title: formatReverseEpisodeLabel(epNum), customPrompt: draftPrompt.trim() },
        );
        setDraftPrompt("");

        if (targetMode === "append_episodes" && project) {
            mutateProject(project.id, (prev) => ({
                ...prev,
                episodes: reindexReverseEpisodes([...prev.episodes, episode]),
                activeEpisodeId: episode.id,
            }));
            message.success(`已追加分集「${payload.title}」`);
        } else {
            const title = newDramaTitle.trim() || inferDramaTitleFromFileName(payload.title);
            setNewDramaTitle("");
            const id = createProject({
                title,
                model: selectedModel,
                transport: selectedTransport,
                episodes: [episode],
            });
            message.success(`已从素材库创建《${title}》`);
            openReverseProject(id, "shots");
        }
    };

    const handleDeleteProject = (target: VideoReverseProject) => {
        modal.confirm({
            title: "删除短剧反推项目",
            content: `确认删除《${target.title}》（共 ${target.episodes.length} 集）及其全部拉片与角色替换数据？`,
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => {
                if (project?.id === target.id) abortControllerRef.current?.abort();
                target.episodes.forEach((ep) => void removeVideoReverseCacheFile(ep.video.cacheFileName));
                deleteProject(target.id);
                message.success("已删除项目");
                if (mode === "workspace" && project?.id === target.id) {
                    navigate("/video-reverse");
                }
            },
        });
    };

    const handleDeleteEpisode = (ep: VideoReverseEpisode) => {
        if (!project) return;
        modal.confirm({
            title: `删除 ${ep.title}`,
            content: "删除后其余分集将自动重新编号。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => {
                void removeVideoReverseCacheFile(ep.video.cacheFileName);
                mutateProject(project.id, (prev) => {
                    const remaining = reindexReverseEpisodes(prev.episodes.filter((item) => item.id !== ep.id));
                    return {
                        ...prev,
                        episodes: remaining,
                        activeEpisodeId:
                            prev.activeEpisodeId === ep.id ? remaining[0]?.id : prev.activeEpisodeId,
                    };
                });
                message.success(`已删除 ${ep.title}`);
            },
        });
    };

    const handleConfirmRenameProject = () => {
        if (!renameProjectTarget) return;
        const nextTitle = renameProjectTarget.title.trim();
        if (!nextTitle) return message.warning("项目名称不能为空");
        updateProject(renameProjectTarget.id, { title: nextTitle });
        setRenameProjectTarget(null);
        message.success("已更新项目名称");
    };

    const handleConfirmRenameEpisode = () => {
        if (!project || !renameEpisodeTarget) return;
        const nextTitle = renameEpisodeTarget.title.trim();
        if (!nextTitle) return message.warning("分集名称不能为空");
        patchEpisode(project.id, renameEpisodeTarget.episodeId, (ep) => ({ ...ep, title: nextTitle }));
        setRenameEpisodeTarget(null);
        message.success("已更新分集名称");
    };

    const handleTogglePlay = useCallback((shotId: string) => {
        setPlayingShotId((prev) => (prev === shotId ? null : shotId));
    }, []);

    const handleStopPlay = useCallback((shotId: string) => {
        setPlayingShotId((prev) => (prev === shotId ? null : prev));
    }, []);

    const handleRecaptureSingleThumbnail = useCallback(
        async (shot: VideoReverseShot) => {
            if (!project || !activeEpisode?.video.url) return;
            try {
                const thumb = await captureSingleShotThumbnail(activeEpisode.video.url, shot);
                if (!thumb) return message.warning("未能截取该时间点的画面帧");
                mutateProject(project.id, (prev) => {
                    let nextShots: VideoReverseShot[] = [];
                    const episodes = prev.episodes.map((ep) => {
                        if (ep.id !== activeEpisode.id) return ep;
                        nextShots = ep.shots.map((item) => (item.id === shot.id ? { ...item, thumbnail: thumb } : item));
                        return { ...ep, shots: nextShots };
                    });
                    return { ...prev, episodes, assets: fillAssetSourceImagesFromShots(prev.assets, nextShots) };
                });
                message.success(`已更新镜头 ${shot.sequence} 封面帧`);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "截取封面帧失败");
            }
        },
        [activeEpisode, message, mutateProject, project],
    );

    const handleSaveEditedShot = (updated: VideoReverseShot, timeChanged: boolean) => {
        if (!project || !activeEpisode) return;
        patchEpisode(project.id, activeEpisode.id, (ep) => ({
            ...ep,
            shots: ep.shots.map((item) => (item.id === updated.id ? updated : item)),
        }));
        setEditingShot(null);
        message.success(`已保存镜头 ${updated.sequence}`);
        if (timeChanged && activeEpisode.video.url) {
            void handleRecaptureSingleThumbnail(updated);
        }
    };

    const handleDeleteShot = (shot: VideoReverseShot) => {
        if (!project || !activeEpisode) return;
        modal.confirm({
            title: `删除镜头 ${shot.sequence}`,
            content: "删除后其余镜头会自动重新编号。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => {
                if (playingShotId === shot.id) setPlayingShotId(null);
                patchEpisode(project.id, activeEpisode.id, (ep) => ({
                    ...ep,
                    shots: ep.shots
                        .filter((item) => item.id !== shot.id)
                        .map((item, idx) => ({ ...item, sequence: idx + 1 })),
                }));
            },
        });
    };

    const handleAddManualShot = () => {
        if (!project || !activeEpisode) return;
        const last = activeEpisode.shots[activeEpisode.shots.length - 1];
        const startSeconds = last ? last.endSeconds : 0;
        const endSeconds = startSeconds + 3;
        const newShot: VideoReverseShot = {
            id: nanoid(),
            sequence: activeEpisode.shots.length + 1,
            startTime: formatTimestamp(startSeconds),
            endTime: formatTimestamp(endSeconds),
            startSeconds,
            endSeconds,
            durationSeconds: 3,
            visualSummary: "",
            scene: last?.scene || "",
            characters: [],
            dialogue: "无",
            shotSize: "中景",
            composition: "",
            cameraAngle: "水平镜头",
            cameraMovement: "固定",
            focalAndDepth: "",
            lightingAndColor: "",
            editing: "硬切",
            soundAndMusic: "",
            storyboardFunction: "",
            narrativeFunction: "",
            imagePrompt: "",
            videoPrompt: "",
        };
        patchEpisode(project.id, activeEpisode.id, (ep) => ({
            ...ep,
            shots: [...ep.shots, newShot],
        }));
        setEditingShot(newShot);
    };

    const handleCreateDramaProjectFromReverse = (onlyCurrentEpisode = false) => {
        if (!project) return;
        const hasAnyContent = project.episodes.some(
            (ep) => ep.shots.length > 0 || (ep.storyboardShots?.length ?? 0) > 0 || Boolean(ep.script?.trim()),
        );
        if (!hasAnyContent) return message.warning("请先至少完成一集的剧本反推或逐镜拉片后再导入漫剧");

        const episodeIds = onlyCurrentEpisode && activeEpisode ? [activeEpisode.id] : undefined;
        const pkg = buildDramaPackageFromProject(project, { episodeIds, includeThumbnails: true });
        const dramaId = createDramaProject({
            title: project.title || "视频反推短剧",
            genre: project.genre || "短剧",
            aspectRatio: pkg.aspectRatio,
            visualStyle: project.visualStyle || "",
            script: pkg.episodes[0]?.script || "",
        });
        updateDramaProject(dramaId, {
            ...(project.storyboardPreset ? { storyboardPreset: project.storyboardPreset } : {}),
            assets: pkg.assets,
            episodes: pkg.episodes,
            activeEpisodeId: pkg.episodes[0]?.id,
        });
        const replacedCount = project.assets.filter((a) => a.targetName?.trim() || a.targetImage?.url).length;
        message.success(
            `已转为漫剧项目（${pkg.episodes.length} 集 · ${pkg.assets.length} 资产${replacedCount ? `，已应用 ${replacedCount} 项旧→新替换` : ""}）`,
        );
        navigate(`/comic-drama/${dramaId}`);
    };

    const openImportExistingDramaModal = (scope: "all" | "current") => {
        if (!project) return;
        if (!dramaProjects.length) {
            handleCreateDramaProjectFromReverse(scope === "current");
            return;
        }
        setImportScope(scope);
        setTargetDramaId(dramaProjects[0].id);
        setImportWithThumbnails(true);
        setImportDramaOpen(true);
    };

    const handleConfirmImportToExistingDrama = () => {
        if (!project || !targetDramaId) return;
        const target = dramaProjects.find((p) => p.id === targetDramaId);
        if (!target) return message.warning("请选择目标漫剧项目");

        const episodeIds = importScope === "current" && activeEpisode ? [activeEpisode.id] : undefined;
        const pkg = buildDramaPackageFromProject(project, {
            episodeIds,
            existingAssets: target.assets,
            includeThumbnails: importWithThumbnails,
            defaultSeconds: target.defaultSeconds || "6",
        });

        mutateDramaProject(target.id, (prev) => {
            const existingEps = getProjectEpisodes(prev);
            const appended = pkg.episodes.map((ep, idx) => ({
                ...ep,
                number: existingEps.length + idx + 1,
            }));
            return {
                ...prev,
                assets: pkg.assets,
                episodes: [...existingEps, ...appended],
                activeEpisodeId: appended[0]?.id || prev.activeEpisodeId,
            };
        });
        setImportDramaOpen(false);
        message.success(`已将 ${pkg.episodes.length} 集导入「${target.title}」`);
        navigate(`/comic-drama/${target.id}`);
    };

    const handleOpenAntigravityModal = async (initialTab: "mcp" | "json" = "mcp", mode: "shots" | "script" = "shots") => {
        if (!project || !activeEpisode) return;
        setAntigravityMode(mode);
        setAntigravityTab(initialTab);
        setAntigravityModalOpen(true);
        if (isDesktop && !activeEpisode.video.localFilePath && activeEpisode.video.storageKey) {
            setPreparingCache(true);
            try {
                const blob = await getMediaBlob(activeEpisode.video.storageKey);
                if (blob) {
                    const cached = await cacheVideoReverseFile(
                        activeEpisode.id,
                        activeEpisode.video.fileName || "video.mp4",
                        blob,
                    );
                    patchEpisode(project.id, activeEpisode.id, (ep) => ({
                        ...ep,
                        video: { ...ep.video, localFilePath: cached.path, cacheFileName: cached.fileName },
                    }));
                }
            } catch {
                // 静默回退
            } finally {
                setPreparingCache(false);
            }
        }
    };

    const handleImportReverseJson = async () => {
        if (!project || !activeEpisode) return;
        const raw = jsonImportText.trim();
        if (!raw) return message.warning("请先粘贴反重力或 AI 返回的反推内容");
        if (antigravityMode === "script") {
            try {
                const parsed = parseVideoReverseScriptResult(raw);
                mutateProject(project.id, (prev) => ({
                    ...prev,
                    title: prev.title === "未命名短剧反推" && parsed.title ? parsed.title : prev.title,
                    genre: prev.genre && prev.genre !== "短剧" ? prev.genre : parsed.genre || prev.genre,
                    visualStyle: prev.visualStyle || parsed.visualStyle,
                    synopsis: prev.synopsis || parsed.synopsis,
                    episodes: prev.episodes.map((ep) =>
                        ep.id === activeEpisode.id
                            ? { ...ep, synopsis: parsed.synopsis || ep.synopsis, script: parsed.script, updatedAt: new Date().toISOString() }
                            : ep,
                    ),
                }));
                setJsonImportText("");
                setAntigravityModalOpen(false);
                message.success("已导入剧本正文");
            } catch (error) {
                message.error(error instanceof Error ? error.message : "剧本导入失败");
            }
            return;
        }
        try {
            const result = parseVideoReverseResult(raw, activeEpisode.video.durationMs);
            mutateProject(project.id, (prev) => ({
                ...prev,
                genre: prev.genre && prev.genre !== "短剧" ? prev.genre : result.genre || prev.genre,
                visualStyle: prev.visualStyle || result.visualStyle,
                synopsis: prev.synopsis || result.synopsis,
                assets: mergeReverseAssets(prev.assets, result.assets, activeEpisode.id),
                episodes: prev.episodes.map((ep) =>
                    ep.id === activeEpisode.id
                        ? {
                              ...ep,
                              synopsis: result.synopsis || ep.synopsis,
                              shots: result.shots,
                              rawText: result.rawText,
                              status: "success",
                              stageText: undefined,
                              error: undefined,
                              updatedAt: new Date().toISOString(),
                          }
                        : ep,
                ),
            }));
            setJsonImportText("");
            setAntigravityModalOpen(false);
            message.success(`已导入 ${result.shots.length} 个拉片镜头`);
            const resolvedUrl = await resolveMediaUrl(activeEpisode.video.storageKey, activeEpisode.video.url);
            if (resolvedUrl) {
                void runThumbnailCapture(project.id, activeEpisode.id, resolvedUrl, result.shots);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "JSON 解析失败，请检查格式");
        }
    };

    const handleSendToCanvas = () => {
        if (!project || !activeEpisode || !activeEpisode.shots.length) {
            return message.warning("当前分集还没有可发到画布的拉片镜头");
        }
        const payload = buildCanvasFromEpisode(project, activeEpisode);
        const canvasId = importCanvasProject({
            title: payload.title,
            nodes: payload.nodes,
            connections: payload.connections,
        });
        message.success("已生成视频反推画布");
        navigate(`/canvas/${canvasId}`);
    };

    const filteredProjects = useMemo(() => {
        const q = projectKeyword.trim().toLowerCase();
        if (!q) return projects;
        return projects.filter((item) =>
            [item.title, item.genre, item.synopsis, ...item.episodes.map((e) => e.title)]
                .join(" ")
                .toLowerCase()
                .includes(q),
        );
    }, [projectKeyword, projects]);

    const filteredShots = useMemo(() => {
        if (!activeEpisode) return [];
        const q = searchKeyword.trim().toLowerCase();
        if (!q) return activeEpisode.shots;
        return activeEpisode.shots.filter((shot) =>
            [
                `镜头 ${shot.sequence}`,
                shot.visualSummary,
                shot.scene,
                shot.characters.join(" "),
                shot.dialogue,
                shot.shotSize,
                shot.cameraMovement,
                shot.lightingAndColor,
                shot.soundAndMusic,
                shot.narrativeFunction,
            ]
                .join(" ")
                .toLowerCase()
                .includes(q),
        );
    }, [activeEpisode, searchKeyword]);

    const totalAnalyzedDuration = useMemo(() => {
        if (!activeEpisode?.shots.length) return 0;
        return activeEpisode.shots.reduce((sum, s) => sum + (s.durationSeconds || 0), 0);
    }, [activeEpisode?.shots]);

    if (!hydrated) {
        return <main className="flex h-full items-center justify-center bg-background text-sm text-muted-foreground">正在加载视频反推...</main>;
    }

    const openUploadModal = (targetMode: "create_project" | "append_episodes") => {
        uploadModeRef.current = targetMode;
        setNewDramaTitle("");
        setDraftPrompt("");
        setRemoteUrlInput("");
        setUploadModalMode(targetMode);
    };

    // 共用弹窗与隐藏 file input
    const sharedModals = (
        <>
            <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    const files = event.target.files;
                    if (files?.length) void handleVideoFilesSelected(files, uploadModeRef.current);
                    event.target.value = "";
                }}
            />

            {/* 新建短剧项目 / 批量追加分集弹窗 */}
            <Modal
                title={uploadModalMode === "append_episodes" ? "批量追加分集视频" : "新建短剧反推项目"}
                open={Boolean(uploadModalMode)}
                onCancel={() => {
                    if (!uploading) setUploadModalMode(null);
                }}
                footer={null}
                width={580}
                destroyOnHidden
            >
                <div className="space-y-4 pt-2">
                    {uploadModalMode === "create_project" ? (
                        <div className="space-y-1">
                            <div className="text-xs font-medium text-foreground">短剧名称（留空自动从视频文件名提取）</div>
                            <Input
                                value={newDramaTitle}
                                onChange={(e) => setNewDramaTitle(e.target.value)}
                                placeholder="例如：猪圈倒了，薄荷火了"
                            />
                        </div>
                    ) : null}

                    <div
                        onDragOver={(event) => {
                            event.preventDefault();
                            setDragging(true);
                        }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={(event) => {
                            event.preventDefault();
                            setDragging(false);
                            if (event.dataTransfer.files?.length) {
                                void handleVideoFilesSelected(
                                    event.dataTransfer.files,
                                    uploadModalMode || "create_project",
                                );
                            }
                        }}
                        className={cn(
                            "flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-8 text-center transition",
                            dragging ? "border-primary bg-accent/40" : "border-border bg-muted/25 hover:border-primary/45",
                        )}
                    >
                        <div className="inline-flex size-10 items-center justify-center rounded-xl bg-accent text-primary">
                            {uploading ? <LoaderCircle className="size-5 animate-spin" /> : <Film className="size-5" />}
                        </div>
                        <p className="mt-3 text-sm font-medium text-foreground">
                            拖入单集或批量拖入整部短剧多集视频
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                            支持一次多选（如 _001.mp4 ~ _020.mp4 自动按集号排序建集），完整音视频反推无需抽帧
                        </p>
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                            <Button
                                type="primary"
                                loading={uploading}
                                icon={<Upload className="size-4" />}
                                onClick={() => {
                                    uploadModeRef.current = uploadModalMode || "create_project";
                                    fileInputRef.current?.click();
                                }}
                            >
                                选择本地视频（可多选）
                            </Button>
                            <Button icon={<FolderOpen className="size-4" />} onClick={() => setAssetPickerOpen(true)}>
                                从素材库选取
                            </Button>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <Input
                            value={remoteUrlInput}
                            onChange={(e) => setRemoteUrlInput(e.target.value)}
                            onPressEnter={() => void handleLoadRemoteUrl()}
                            prefix={<Link2 className="size-3.5 text-muted-foreground" />}
                            placeholder="或粘贴在线视频直链 URL（https://...mp4）"
                        />
                        <Button loading={uploading} onClick={() => void handleLoadRemoteUrl()}>
                            载入
                        </Button>
                    </div>

                    <Input.TextArea
                        rows={2}
                        value={draftPrompt}
                        onChange={(e) => setDraftPrompt(e.target.value)}
                        placeholder="可选：补充分析侧重点（例如：重点记录画外音和人物微表情）"
                    />
                </div>
            </Modal>

            {/* 重命名短剧项目弹窗 */}
            <Modal
                title="重命名短剧项目"
                open={Boolean(renameProjectTarget)}
                onCancel={() => setRenameProjectTarget(null)}
                onOk={handleConfirmRenameProject}
                okText="保存"
                cancelText="取消"
                width={380}
                destroyOnHidden
            >
                <div className="pt-2">
                    <Input
                        autoFocus
                        value={renameProjectTarget?.title || ""}
                        onChange={(e) =>
                            setRenameProjectTarget((prev) => (prev ? { ...prev, title: e.target.value } : null))
                        }
                        onPressEnter={handleConfirmRenameProject}
                        placeholder="输入短剧项目名称"
                    />
                </div>
            </Modal>

            {/* 重命名分集弹窗 */}
            <Modal
                title="重命名分集"
                open={Boolean(renameEpisodeTarget)}
                onCancel={() => setRenameEpisodeTarget(null)}
                onOk={handleConfirmRenameEpisode}
                okText="保存"
                cancelText="取消"
                width={380}
                destroyOnHidden
            >
                <div className="pt-2">
                    <Input
                        autoFocus
                        value={renameEpisodeTarget?.title || ""}
                        onChange={(e) =>
                            setRenameEpisodeTarget((prev) => (prev ? { ...prev, title: e.target.value } : null))
                        }
                        onPressEnter={handleConfirmRenameEpisode}
                        placeholder="输入分集名称，例如 第1集 · 猪圈风波"
                    />
                </div>
            </Modal>

            {/* 从素材库选取视频弹窗 */}
            <AssetPickerModal
                open={assetPickerOpen}
                defaultTab="video"
                onInsert={(payload) => void handlePickFromAssets(payload)}
                onClose={() => setAssetPickerOpen(false)}
            />
        </>
    );

    // ==================== 1. 短剧反推项目管理大厅（/video-reverse） ====================
    if (mode === "home" || !project) {
        return (
            <main className="h-full overflow-y-auto bg-background text-foreground">
                <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8">
                    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
                        <h1 className="text-xl font-semibold tracking-tight">
                            我的视频反推
                            <span className="ml-2 text-sm font-normal text-muted-foreground">({projects.length})</span>
                        </h1>
                        <div className="flex flex-wrap items-center gap-2">
                            {projects.length ? (
                                <Input
                                    allowClear
                                    value={projectKeyword}
                                    onChange={(e) => setProjectKeyword(e.target.value)}
                                    prefix={<Search className="size-3.5 text-muted-foreground" />}
                                    placeholder="搜索短剧项目..."
                                    className="!h-9 !w-52 !rounded-lg"
                                />
                            ) : null}
                            <Button
                                type="primary"
                                className="!h-9 !rounded-lg !px-4"
                                icon={<Plus className="size-4" />}
                                onClick={() => openUploadModal("create_project")}
                            >
                                新建反推项目
                            </Button>
                        </div>
                    </header>

                    {projects.length ? (
                        filteredProjects.length ? (
                            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                                {filteredProjects.map((item) => {
                                    const cover =
                                        projectCovers[item.id] ||
                                        item.episodes.flatMap((ep) => ep.shots).find((s) => s.thumbnail?.url)?.thumbnail?.url;
                                    const analyzedCount = item.episodes.filter((ep) => ep.shots.length > 0).length;
                                    const totalShots = item.episodes.reduce((sum, ep) => sum + ep.shots.length, 0);
                                    const replacedAssets = item.assets.filter(
                                        (a) => Boolean(a.targetName?.trim() || a.targetImage?.url),
                                    ).length;
                                    return (
                                        <div
                                            key={item.id}
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => openReverseProject(item.id, item.episodes.length > 1 && !analyzedCount ? "episodes" : "shots")}
                                            onKeyDown={(event) => {
                                                if (event.key === "Enter" || event.key === " ") {
                                                    event.preventDefault();
                                                    openReverseProject(item.id);
                                                }
                                            }}
                                            className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-card/95 text-left transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
                                        >
                                            <div className="relative aspect-video w-full overflow-hidden bg-muted/60">
                                                {cover ? (
                                                    <img
                                                        src={cover}
                                                        alt={item.title}
                                                        className="size-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                                    />
                                                ) : (
                                                    <div className="flex size-full flex-col items-center justify-center gap-1.5 text-muted-foreground/55">
                                                        <Film className="size-7" />
                                                        <span className="text-[11px]">共 {item.episodes.length} 集视频</span>
                                                    </div>
                                                )}

                                                <span className="absolute top-2.5 left-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                                                    共 {item.episodes.length} 集 · 已拆 {analyzedCount} 集
                                                </span>

                                                <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                                                    <button
                                                        type="button"
                                                        title="重命名项目"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            setRenameProjectTarget({ id: item.id, title: item.title });
                                                        }}
                                                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-sm transition hover:bg-primary hover:text-primary-foreground"
                                                    >
                                                        <Pencil className="size-3.5" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        title="删除项目"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            handleDeleteProject(item);
                                                        }}
                                                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-sm transition hover:bg-rose-600"
                                                    >
                                                        <Trash2 className="size-3.5" />
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="flex flex-1 flex-col p-4">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="rounded bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-foreground">
                                                        {item.genre || "短剧"}
                                                    </span>
                                                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                                        {totalShots} 镜
                                                    </span>
                                                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                                        {item.assets.length} 资产
                                                        {replacedAssets ? `（已换 ${replacedAssets}）` : ""}
                                                    </span>
                                                </div>

                                                <h3 className="mt-2 truncate text-base font-semibold text-foreground group-hover:text-primary">
                                                    {item.title}
                                                </h3>
                                                <p className="mt-1 line-clamp-2 min-h-[36px] text-xs leading-5 text-muted-foreground">
                                                    {item.synopsis || "点击进入管理多集视频、逐镜拉片与角色场景旧→新替换"}
                                                </p>

                                                <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                                                    <span>
                                                        {item.episodes.length} 集 · {totalShots} 镜
                                                    </span>
                                                    <span className="inline-flex items-center gap-0.5 font-medium text-primary">
                                                        <span>进入项目</span>
                                                        <ArrowRight className="size-3 transition group-hover:translate-x-0.5" />
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <section className="flex min-h-[260px] items-center justify-center rounded-xl border border-dashed border-border bg-card/40">
                                <Empty description="没有匹配的短剧反推项目" />
                            </section>
                        )
                    ) : (
                        <section className="flex min-h-[340px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 px-6 text-center">
                            <div className="flex size-11 items-center justify-center rounded-xl bg-accent text-primary">
                                <Film className="size-5" />
                            </div>
                            <h2 className="mt-4 text-base font-semibold text-foreground">还没有视频反推项目</h2>
                            <p className="mt-1.5 max-w-md text-xs leading-5 text-muted-foreground">
                                按「一部短剧」管理多集视频，支持批量导入、交给反重力免 Key 逐镜拉片、角色/场景/道具「旧 → 新」替换定制与整剧一键转漫剧。
                            </p>
                            <Button
                                type="primary"
                                className="mt-5 !h-9 !rounded-lg !px-5"
                                icon={<Plus className="size-4" />}
                                onClick={() => openUploadModal("create_project")}
                            >
                                新建反推项目
                            </Button>
                        </section>
                    )}
                </div>
                {sharedModals}
            </main>
        );
    }

    // ==================== 2. 短剧反推工作台（/video-reverse/:id） ====================
    const isAnalyzing = activeEpisode?.status === "analyzing";
    const anyEpisodeAnalyzed = project.episodes.some(
        (ep) => ep.shots.length > 0 || (ep.storyboardShots?.length ?? 0) > 0 || Boolean(ep.script?.trim()),
    );

    return (
        <main className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            {/* 极简 48px 单行工作台顶栏 */}
            <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background/95 px-4 backdrop-blur-md">
                <div className="flex min-w-0 items-center gap-1.5">
                    <button
                        type="button"
                        onClick={() => navigate("/video-reverse")}
                        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                    >
                        <ArrowLeft className="size-3.5" />
                        <span>返回</span>
                    </button>

                    <span className="h-4 w-px shrink-0 bg-border" />

                    <button
                        type="button"
                        title="点击重命名项目"
                        onClick={() => setRenameProjectTarget({ id: project.id, title: project.title })}
                        className="group inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-left transition hover:bg-black/5 dark:hover:bg-white/10"
                    >
                        <span className="max-w-[180px] truncate text-sm font-semibold text-foreground">{project.title}</span>
                        <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
                    </button>

                    <span className="h-4 w-px shrink-0 bg-border" />

                    {/* 阶段导航：分集 / 剧本 / 逐镜拉片 / 角色·场景·道具 / 分镜出片 */}
                    <nav className="flex shrink-0 items-center gap-0.5">
                        <button
                            type="button"
                            onClick={() => setStage("episodes")}
                            className={cn(
                                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs transition",
                                stage === "episodes"
                                    ? "bg-accent font-semibold text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <Layers className="size-3.5" />
                            <span>分集 ({project.episodes.length})</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setStage("script")}
                            className={cn(
                                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs transition",
                                stage === "script"
                                    ? "bg-accent font-semibold text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <FileText className="size-3.5" />
                            <span>剧本</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setStage("shots")}
                            className={cn(
                                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs transition",
                                stage === "shots"
                                    ? "bg-accent font-semibold text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <Film className="size-3.5" />
                            <span>逐镜拉片</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setStage("assets")}
                            className={cn(
                                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs transition",
                                stage === "assets"
                                    ? "bg-accent font-semibold text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <Users className="size-3.5" />
                            <span>角色·场景·道具 ({project.assets.length})</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setStage("storyboard")}
                            className={cn(
                                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs transition",
                                stage === "storyboard"
                                    ? "bg-accent font-semibold text-primary"
                                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                            )}
                        >
                            <Video className="size-3.5" />
                            <span>
                                分镜出片
                                {activeEpisode?.storyboardShots?.length
                                    ? ` (${activeEpisode.storyboardShots.length})`
                                    : ""}
                            </span>
                        </button>
                    </nav>

                    {/* 在剧本、逐镜拉片与分镜出片阶段提供快速切集下拉 */}
                    {(stage === "script" || stage === "shots" || stage === "storyboard") && activeEpisode ? (
                        <>
                            <span className="hidden h-4 w-px shrink-0 bg-border md:block" />
                            {project.episodes.length > 1 ? (
                                <Select
                                    size="small"
                                    value={activeEpisode.id}
                                    onChange={(epId) => updateProject(project.id, { activeEpisodeId: epId })}
                                    className="w-32"
                                    options={project.episodes.map((ep) => ({
                                        value: ep.id,
                                        label: `第${ep.number}集 · ${ep.shots.length ? `${ep.shots.length}镜` : "待拆"}`,
                                    }))}
                                />
                            ) : (
                                <span className="hidden font-mono text-[11px] text-muted-foreground md:inline">
                                    {activeEpisode.title}
                                    {totalAnalyzedDuration ? ` · ${formatShotDuration(totalAnalyzedDuration)}` : ""}
                                </span>
                            )}
                            {activeEpisode.video.url ? (
                                <Tooltip title="弹窗播放当前集完整原视频">
                                    <button
                                        type="button"
                                        onClick={() => setVideoPreviewOpen(true)}
                                        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                    >
                                        <PlayCircle className="size-3.5" />
                                        <span className="hidden xl:inline">原视频</span>
                                    </button>
                                </Tooltip>
                            ) : null}
                        </>
                    ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                    {stage === "episodes" ? (
                        <Button
                            type="primary"
                            size="small"
                            className="!h-8 !rounded-lg !px-3"
                            icon={<Plus className="size-3.5" />}
                            onClick={() => openUploadModal("append_episodes")}
                        >
                            批量追加分集
                        </Button>
                    ) : null}

                    {stage === "shots" && activeEpisode ? (
                        <>
                            <Popover
                                trigger="click"
                                placement="bottomRight"
                                title="反推模型与分析要求"
                                content={
                                    <div className="w-72 space-y-3">
                                        <div className="space-y-1">
                                            <div className="text-[11px] font-medium text-muted-foreground">API 直推模型</div>
                                            <ModelPicker
                                                config={config}
                                                value={selectedModel}
                                                onChange={handleModelChange}
                                                fullWidth
                                                placeholder="视频理解模型"
                                                onMissingConfig={() => openConfigDialog(false, "channels")}
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <div className="text-[11px] font-medium text-muted-foreground">API 传输方式</div>
                                            <Select<VideoReverseTransport>
                                                size="small"
                                                className="w-full"
                                                value={selectedTransport}
                                                onChange={handleTransportChange}
                                                options={TRANSPORT_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <div className="text-[11px] font-medium text-muted-foreground">本集补充分析要求（可选）</div>
                                            <Input.TextArea
                                                rows={3}
                                                value={activeEpisode.customPrompt}
                                                onChange={(e) =>
                                                    patchEpisode(project.id, activeEpisode.id, (ep) => ({
                                                        ...ep,
                                                        customPrompt: e.target.value,
                                                    }))
                                                }
                                                placeholder="例如：重点标注画外音和人物微表情..."
                                            />
                                        </div>
                                    </div>
                                }
                            >
                                <button
                                    type="button"
                                    className={cn(
                                        "inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs transition hover:bg-black/5 dark:hover:bg-white/10",
                                        activeEpisode.customPrompt.trim() ? "font-medium text-primary" : "text-muted-foreground",
                                    )}
                                >
                                    <SlidersHorizontal className="size-3.5" />
                                    <span className="hidden lg:inline">参数</span>
                                </button>
                            </Popover>

                            {isAnalyzing ? (
                                <Button
                                    danger
                                    size="small"
                                    className="!h-8 !rounded-lg !px-3"
                                    icon={<Square className="size-3 fill-current" />}
                                    onClick={handleStopAnalyze}
                                >
                                    停止分析
                                </Button>
                            ) : (
                                <>
                                    <Button
                                        type="primary"
                                        size="small"
                                        className="!h-8 !rounded-lg !px-3"
                                        icon={<Bot className="size-3.5" />}
                                        onClick={() => void handleOpenAntigravityModal("mcp")}
                                    >
                                        交给反重力反推
                                    </Button>
                                    <Button
                                        size="small"
                                        className="!h-8 !rounded-lg !px-2.5"
                                        icon={<Sparkles className="size-3.5" />}
                                        onClick={() => void handleStartAnalyze()}
                                    >
                                        {activeEpisode.shots.length ? "API 重推" : "API 直推"}
                                    </Button>
                                </>
                            )}
                        </>
                    ) : null}

                    {anyEpisodeAnalyzed ? (
                        <>
                            <Dropdown
                                menu={{
                                    items: [
                                        {
                                            key: "all-new",
                                            label: `整剧转为新漫剧项目（${project.episodes.filter((e) => e.shots.length).length} 集，含旧→新替换）`,
                                            onClick: () => handleCreateDramaProjectFromReverse(false),
                                        },
                                        ...(activeEpisode?.shots.length
                                            ? [
                                                  {
                                                      key: "cur-new",
                                                      label: `仅当前集（${activeEpisode.title}）转为新漫剧`,
                                                      onClick: () => handleCreateDramaProjectFromReverse(true),
                                                  },
                                              ]
                                            : []),
                                        { type: "divider" as const },
                                        {
                                            key: "all-append",
                                            label: "整剧导入已有漫剧项目",
                                            disabled: !dramaProjects.length,
                                            onClick: () => openImportExistingDramaModal("all"),
                                        },
                                        ...(activeEpisode?.shots.length
                                            ? [
                                                  {
                                                      key: "cur-append",
                                                      label: `当前集导入已有漫剧作为新一集`,
                                                      disabled: !dramaProjects.length,
                                                      onClick: () => openImportExistingDramaModal("current"),
                                                  },
                                              ]
                                            : []),
                                    ],
                                }}
                            >
                                <Button size="small" className="!h-8 !rounded-lg !px-2.5" icon={<Clapperboard className="size-3.5" />}>
                                    导入漫剧
                                </Button>
                            </Dropdown>

                            {stage === "shots" && activeEpisode?.shots.length ? (
                                <Button
                                    size="small"
                                    className="!h-8 !rounded-lg !px-2.5"
                                    icon={<Maximize2 className="size-3.5" />}
                                    onClick={handleSendToCanvas}
                                >
                                    发到画布
                                </Button>
                            ) : null}

                            <Dropdown
                                menu={{
                                    items: [
                                        ...(activeEpisode?.shots.length
                                            ? [
                                                  {
                                                      key: "cur-md",
                                                      label: `导出当前集 Markdown (${activeEpisode.title})`,
                                                      onClick: () => exportProjectMarkdown(project, activeEpisode),
                                                  },
                                                  {
                                                      key: "cur-json",
                                                      label: `导出当前集 JSON (${activeEpisode.title})`,
                                                      onClick: () => exportProjectJson(project, activeEpisode),
                                                  },
                                                  { type: "divider" as const },
                                              ]
                                            : []),
                                        {
                                            key: "all-md",
                                            label: "导出整剧 Markdown 拉片表",
                                            onClick: () => exportProjectMarkdown(project),
                                        },
                                        {
                                            key: "all-json",
                                            label: "导出整剧 JSON 数据",
                                            onClick: () => exportProjectJson(project),
                                        },
                                    ],
                                }}
                            >
                                <Button size="small" className="!h-8 !rounded-lg !px-2.5" icon={<Download className="size-3.5" />}>
                                    导出
                                </Button>
                            </Dropdown>
                        </>
                    ) : null}

                    <Tooltip title={theme === "dark" ? "切换到浅色主题" : "切换到暗色主题"}>
                        <button
                            type="button"
                            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                        >
                            {theme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                        </button>
                    </Tooltip>
                </div>
            </header>

            {/* 工作台主区 */}
            <div className={cn("min-h-0 flex-1", stage === "storyboard" || stage === "script" ? "overflow-hidden" : "overflow-y-auto")}>
                {/* 阶段 01：分集列表 */}
                {stage === "episodes" ? (
                    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-6">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <h2 className="text-base font-semibold text-foreground">
                                    《{project.title}》分集列表
                                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                                        共 {project.episodes.length} 集 · 已拆解{" "}
                                        {project.episodes.filter((e) => e.shots.length > 0).length} 集 · 全剧{" "}
                                        {project.assets.length} 项角色/场景/道具
                                    </span>
                                </h2>
                            </div>
                            <Button
                                type="primary"
                                size="small"
                                className="!h-8 !rounded-lg !px-3.5"
                                icon={<Plus className="size-3.5" />}
                                onClick={() => openUploadModal("append_episodes")}
                            >
                                批量追加分集视频
                            </Button>
                        </div>

                        {project.episodes.length ? (
                            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                                {project.episodes.map((ep) => {
                                    const cover = ep.shots.find((s) => s.thumbnail?.url)?.thumbnail?.url;
                                    const isCurrent = activeEpisode?.id === ep.id;
                                    return (
                                        <div
                                            key={ep.id}
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => {
                                                updateProject(project.id, { activeEpisodeId: ep.id });
                                                setStage("shots");
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter" || e.key === " ") {
                                                    e.preventDefault();
                                                    updateProject(project.id, { activeEpisodeId: ep.id });
                                                    setStage("shots");
                                                }
                                            }}
                                            className={cn(
                                                "group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card/95 transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md",
                                                isCurrent ? "border-primary/60" : "border-border",
                                            )}
                                        >
                                            <div className="relative aspect-video w-full overflow-hidden bg-muted/60">
                                                {cover ? (
                                                    <img src={cover} alt={ep.title} className="size-full object-cover" />
                                                ) : (
                                                    <div className="flex size-full flex-col items-center justify-center gap-1 text-muted-foreground/55">
                                                        <Film className="size-6" />
                                                        <span className="text-[11px]">{ep.video.fileName || ep.title}</span>
                                                    </div>
                                                )}
                                                <span
                                                    className={cn(
                                                        "absolute top-2 left-2 rounded-md px-2 py-0.5 text-[11px] font-medium backdrop-blur-sm",
                                                        ep.status === "success"
                                                            ? "bg-emerald-600/85 text-white"
                                                            : ep.status === "error"
                                                              ? "bg-rose-600/85 text-white"
                                                              : ep.status === "analyzing"
                                                                ? "bg-primary/90 text-primary-foreground"
                                                                : "bg-black/60 text-white",
                                                    )}
                                                >
                                                    {ep.status === "success"
                                                        ? `${ep.shots.length} 镜`
                                                        : ep.status === "error"
                                                          ? "分析失败"
                                                          : ep.status === "analyzing"
                                                            ? "分析中"
                                                            : "待反推"}
                                                </span>
                                                <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                                                    <button
                                                        type="button"
                                                        title="重命名分集"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setRenameEpisodeTarget({ episodeId: ep.id, title: ep.title });
                                                        }}
                                                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-sm hover:bg-primary"
                                                    >
                                                        <Pencil className="size-3.5" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        title="删除分集"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleDeleteEpisode(ep);
                                                        }}
                                                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-sm hover:bg-rose-600"
                                                    >
                                                        <Trash2 className="size-3.5" />
                                                    </button>
                                                </div>
                                                {ep.video.durationMs ? (
                                                    <span className="absolute right-2 bottom-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white">
                                                        {formatDuration(ep.video.durationMs)}
                                                    </span>
                                                ) : null}
                                            </div>
                                            <div className="flex flex-1 flex-col p-3.5">
                                                <div className="flex items-center justify-between gap-2">
                                                    <h3 className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                                                        {ep.title}
                                                    </h3>
                                                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                                        EP{String(ep.number).padStart(2, "0")}
                                                    </span>
                                                </div>
                                                <p className="mt-1 line-clamp-2 min-h-[32px] text-xs text-muted-foreground">
                                                    {ep.synopsis || ep.video.fileName || "点击进入该集逐镜拉片"}
                                                </p>
                                                <div className="mt-2.5 flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                                                    <span>
                                                        {ep.video.width && ep.video.height ? `${ep.video.width}×${ep.video.height}` : ""}
                                                        {ep.video.bytes ? ` · ${formatBytes(ep.video.bytes)}` : ""}
                                                    </span>
                                                    <span className="inline-flex items-center gap-0.5 font-medium text-primary">
                                                        <span>进入拉片</span>
                                                        <ArrowRight className="size-3" />
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <section className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 py-12 text-center">
                                <Empty description="当前短剧项目还没有分集视频" />
                                <Button
                                    type="primary"
                                    className="mt-4 !h-9 !rounded-lg !px-4"
                                    icon={<Plus className="size-4" />}
                                    onClick={() => openUploadModal("append_episodes")}
                                >
                                    导入分集视频
                                </Button>
                            </section>
                        )}
                    </div>
                ) : null}

                {/* 阶段：剧本反推与二创改写 */}
                {stage === "script" ? (
                    <ScriptReverseStudio
                        project={project}
                        episode={activeEpisode}
                        selectedModel={selectedModel}
                        selectedTransport={selectedTransport}
                        onOpenAntigravity={() => void handleOpenAntigravityModal("mcp", "script")}
                        onGoToAssets={() => setStage("assets")}
                        onGoToStoryboard={() => setStage("storyboard")}
                        onImportToDrama={() => handleCreateDramaProjectFromReverse(true)}
                    />
                ) : null}

                {/* 阶段 02：满屏逐镜头拉片表 */}
                {stage === "shots" ? (
                    <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-3 px-5 py-4">
                        {!activeEpisode ? (
                            <section className="flex min-h-[340px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 py-12 text-center">
                                <Empty description="请先在分集列表导入视频" />
                                <Button
                                    type="primary"
                                    className="mt-4 !h-9 !rounded-lg"
                                    icon={<Plus className="size-4" />}
                                    onClick={() => openUploadModal("append_episodes")}
                                >
                                    导入分集视频
                                </Button>
                            </section>
                        ) : (
                            <>
                                {isAnalyzing ? (
                                    <section className="rounded-xl border border-primary/35 bg-accent/35 p-3.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                                                <LoaderCircle className="size-4 animate-spin text-primary" />
                                                <span>{activeEpisode.stageText || "正在分析完整音视频..."}</span>
                                                {streamText.length ? (
                                                    <span className="font-mono text-[11px] text-muted-foreground">
                                                        已接收 {streamText.length} 字
                                                    </span>
                                                ) : null}
                                            </div>
                                            {streamText.length ? (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowStreamPreview((prev) => !prev)}
                                                    className="cursor-pointer text-xs text-primary hover:underline"
                                                >
                                                    {showStreamPreview ? "收起实时输出" : "查看实时输出"}
                                                </button>
                                            ) : null}
                                        </div>
                                        {showStreamPreview && streamText ? (
                                            <pre className="mt-2.5 max-h-48 overflow-auto rounded-lg border border-border/70 bg-card/80 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                                                {streamText}
                                            </pre>
                                        ) : null}
                                    </section>
                                ) : null}

                                {activeEpisode.status === "error" && activeEpisode.error ? (
                                    <section className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs">
                                        <div className="flex items-start gap-2 text-rose-600 dark:text-rose-300">
                                            <AlertCircle className="mt-0.5 size-4 shrink-0" />
                                            <div className="space-y-1">
                                                <div className="font-medium">视频反推失败：{activeEpisode.error}</div>
                                                <div className="text-[11px] opacity-85">
                                                    提示：未配置渠道 API Key 时可直接点击右侧「改用反重力反推」免 Key 完成拆解。
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <Button
                                                type="primary"
                                                size="small"
                                                icon={<Bot className="size-3.5" />}
                                                onClick={() => void handleOpenAntigravityModal("mcp")}
                                            >
                                                改用反重力反推（免 API Key）
                                            </Button>
                                            <Button size="small" onClick={() => void handleStartAnalyze()}>
                                                重试 API 直推
                                            </Button>
                                        </div>
                                    </section>
                                ) : null}

                                {activeEpisode.shots.length ? (
                                    <section className="rounded-2xl border border-border/80 bg-card/90 px-5 py-3">
                                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
                                            <div className="flex items-center gap-2">
                                                <h3 className="text-sm font-semibold text-foreground">
                                                    {activeEpisode.title} · 逐镜头拉片表
                                                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                                        ({filteredShots.length}/{activeEpisode.shots.length})
                                                    </span>
                                                </h3>
                                                {capturingThumbnails ? (
                                                    <span className="inline-flex items-center gap-1 text-[11px] text-primary">
                                                        <LoaderCircle className="size-3 animate-spin" />
                                                        正在截取镜头封面...
                                                    </span>
                                                ) : null}
                                            </div>

                                            <div className="flex flex-wrap items-center gap-2">
                                                <Input
                                                    size="small"
                                                    allowClear
                                                    value={searchKeyword}
                                                    onChange={(e) => setSearchKeyword(e.target.value)}
                                                    prefix={<Search className="size-3.5 text-muted-foreground" />}
                                                    placeholder="筛选场景、角色、台词、运镜..."
                                                    className="!w-56"
                                                />
                                                {activeEpisode.video.url ? (
                                                    <button
                                                        type="button"
                                                        disabled={capturingThumbnails}
                                                        onClick={() =>
                                                            void runThumbnailCapture(
                                                                project.id,
                                                                activeEpisode.id,
                                                                activeEpisode.video.url,
                                                                activeEpisode.shots,
                                                            )
                                                        }
                                                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-black/5 hover:text-foreground disabled:opacity-45 dark:hover:bg-white/10"
                                                    >
                                                        <RefreshCw
                                                            className={cn("size-3.5", capturingThumbnails && "animate-spin")}
                                                        />
                                                        <span>补抓封面</span>
                                                    </button>
                                                ) : null}
                                                <button
                                                    type="button"
                                                    onClick={handleAddManualShot}
                                                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                                                >
                                                    <Plus className="size-3.5" />
                                                    <span>添加镜头</span>
                                                </button>
                                            </div>
                                        </div>

                                        {filteredShots.length ? (
                                            <div>
                                                {filteredShots.map((shot) => (
                                                    <ShotBreakdownRow
                                                        key={shot.id}
                                                        shot={shot}
                                                        videoUrl={activeEpisode.video.url}
                                                        isPlaying={playingShotId === shot.id}
                                                        onTogglePlay={handleTogglePlay}
                                                        onStopPlay={handleStopPlay}
                                                        onEdit={setEditingShot}
                                                        onDelete={handleDeleteShot}
                                                        onRecaptureThumbnail={(target) =>
                                                            void handleRecaptureSingleThumbnail(target)
                                                        }
                                                    />
                                                ))}
                                            </div>
                                        ) : (
                                            <div className="py-10">
                                                <Empty description="没有匹配的镜头" />
                                            </div>
                                        )}
                                    </section>
                                ) : !isAnalyzing ? (
                                    <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-14 text-center">
                                        <Bot className="size-8 text-primary/85" />
                                        <p className="mt-3 text-sm font-medium text-foreground">
                                            {activeEpisode.title} 视频已就绪，选择反推方式
                                        </p>
                                        <p className="mt-1 max-w-lg text-xs text-muted-foreground">
                                            无需配置 API Key：点击「交给反重力反推」自动读取完整音视频并写回展示，多集反推会自动沿用全剧统一的角色与场景名。
                                        </p>
                                        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                                            <Button
                                                type="primary"
                                                className="!h-9 !rounded-lg !px-5"
                                                icon={<Bot className="size-4" />}
                                                onClick={() => void handleOpenAntigravityModal("mcp")}
                                            >
                                                交给反重力反推（免 API Key）
                                            </Button>
                                            <Button
                                                className="!h-9 !rounded-lg !px-4"
                                                icon={<FileCode2 className="size-4" />}
                                                onClick={() => void handleOpenAntigravityModal("json")}
                                            >
                                                粘贴反推 JSON
                                            </Button>
                                            <Button
                                                className="!h-9 !rounded-lg !px-4"
                                                icon={<Sparkles className="size-4" />}
                                                onClick={() => void handleStartAnalyze()}
                                            >
                                                API 直推
                                            </Button>
                                        </div>
                                    </section>
                                ) : null}
                            </>
                        )}
                    </div>
                ) : null}

                {/* 阶段 03：角色 · 场景 · 道具「旧 → 新」替换定制 */}
                {stage === "assets" ? (
                    <AssetReplaceStudio project={project} activeEpisodeId={activeEpisode?.id} />
                ) : null}

                {/* 阶段 04：≤15s 剧本式分镜描述词、单独生视频与原片对比 */}
                {stage === "storyboard" ? (
                    <StoryboardGenerateStudio
                        project={project}
                        episode={activeEpisode}
                        onGoToScript={() => setStage("script")}
                        onGoToShots={() => setStage("shots")}
                    />
                ) : null}
            </div>

            {/* 当前集原视频预览弹窗 */}
            <Modal
                title={`原视频预览 · ${project.title} ${activeEpisode?.title || ""}`}
                open={videoPreviewOpen}
                onCancel={() => setVideoPreviewOpen(false)}
                footer={null}
                width={820}
                destroyOnHidden
            >
                {activeEpisode?.video.url ? (
                    <div className="pt-2">
                        <video
                            src={fetchableMediaUrl(activeEpisode.video.url)}
                            controls
                            autoPlay
                            playsInline
                            className="max-h-[70vh] w-full rounded-xl bg-black object-contain"
                        />
                    </div>
                ) : null}
            </Modal>

            {/* 编辑单个镜头弹窗 */}
            <ShotEditModal shot={editingShot} onCancel={() => setEditingShot(null)} onSave={handleSaveEditedShot} />

            {/* 导入已有漫剧项目弹窗 */}
            <Modal
                title={importScope === "all" ? "整剧导入已有漫剧项目" : "当前集导入已有漫剧项目"}
                open={importDramaOpen}
                onCancel={() => setImportDramaOpen(false)}
                onOk={handleConfirmImportToExistingDrama}
                okText="确认导入"
                cancelText="取消"
                width={440}
                destroyOnHidden
            >
                <div className="space-y-4 pt-2">
                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-foreground">目标漫剧项目</div>
                        <Select
                            className="w-full"
                            value={targetDramaId}
                            onChange={setTargetDramaId}
                            options={dramaProjects.map((proj) => ({
                                value: proj.id,
                                label: `${proj.title}（${getProjectEpisodes(proj).length} 集）`,
                            }))}
                        />
                    </div>
                    <Checkbox checked={importWithThumbnails} onChange={(e) => setImportWithThumbnails(e.target.checked)}>
                        <span className="text-xs">将镜头封面同步导入为分镜参考图</span>
                    </Checkbox>
                    <p className="text-[11px] text-muted-foreground">
                        已定制的「旧 → 新」角色/场景/道具名称与新设定图会自动合并到漫剧资产库，并批量替换剧本与分镜提示词中的旧名称。
                    </p>
                </div>
            </Modal>

            {/* 反重力（Antigravity）协同反推弹窗 */}
            <Modal
                title={`交给反重力反推 · ${activeEpisode?.title || ""}`}
                open={antigravityModalOpen}
                onCancel={() => setAntigravityModalOpen(false)}
                footer={null}
                width={660}
                destroyOnHidden
            >
                {activeEpisode ? (
                    <Tabs
                        activeKey={antigravityTab}
                        onChange={(key) => setAntigravityTab(key as "mcp" | "json")}
                        items={[
                            {
                                key: "mcp",
                                label: "方式一：反重力 MCP 自动写回（推荐）",
                                children: (
                                    <div className="space-y-3 pt-1">
                                        <p className="text-xs leading-5 text-muted-foreground">
                                            将下方指令复制发给反重力（Antigravity），反重力会读取本集完整视频并调用{" "}
                                            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">miaowu-drama</code>{" "}
                                            MCP 工具把逐镜拉片与角色资产写回本项目展示。
                                        </p>
                                        {preparingCache ? (
                                            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                                                <LoaderCircle className="size-3.5 animate-spin text-primary" />
                                                <span>正在准备本机视频文件路径...</span>
                                            </div>
                                        ) : null}
                                        <pre className="max-h-60 overflow-auto rounded-xl border border-border/80 bg-muted/40 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/90">
                                            {antigravityMode === "script"
                                                ? buildAntigravityScriptMcpInstruction(project, activeEpisode)
                                                : buildAntigravityMcpInstruction(project, activeEpisode)}
                                        </pre>
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-[11px] text-muted-foreground">
                                                {activeEpisode.video.localFilePath
                                                    ? "已就绪本机视频路径，反重力可直接读取。"
                                                    : "提示：若尚未刷新 MCP，可先切到右侧「粘贴 JSON 立即展示」。"}
                                            </span>
                                            <Button
                                                type="primary"
                                                icon={<Copy className="size-3.5" />}
                                                onClick={() =>
                                                    copyText(
                                                        antigravityMode === "script"
                                                            ? buildAntigravityScriptMcpInstruction(project, activeEpisode)
                                                            : buildAntigravityMcpInstruction(project, activeEpisode),
                                                        "已复制指令，发给反重力即可自动反推并写回界面",
                                                    )
                                                }
                                            >
                                                复制指令给反重力
                                            </Button>
                                        </div>
                                    </div>
                                ),
                            },
                            {
                                key: "json",
                                label: "方式二：粘贴 JSON 立即展示",
                                children: (
                                    <div className="space-y-3 pt-1">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-xs text-muted-foreground">
                                                把视频与下方提示词发给反重力或任意 AI，拿到 JSON 后粘贴到这里即可立刻渲染拉片表与角色替换卡。
                                            </span>
                                            <Button
                                                size="small"
                                                icon={<Copy className="size-3.5" />}
                                                onClick={() =>
                                                    copyText(buildManualJsonPrompt(project, activeEpisode), "已复制 JSON 反推提示词")
                                                }
                                            >
                                                复制反推提示词
                                            </Button>
                                        </div>
                                        <Input.TextArea
                                            rows={9}
                                            value={jsonImportText}
                                            onChange={(e) => setJsonImportText(e.target.value)}
                                            placeholder="粘贴反重力返回的 JSON（支持直接粘贴 ```json ... ``` 代码块）"
                                            className="!font-mono !text-xs"
                                        />
                                        <div className="flex justify-end gap-2">
                                            <Button onClick={() => setAntigravityModalOpen(false)}>取消</Button>
                                            <Button type="primary" onClick={() => void handleImportReverseJson()}>
                                                解析并展示到界面
                                            </Button>
                                        </div>
                                    </div>
                                ),
                            },
                        ]}
                    />
                ) : null}
            </Modal>

            {sharedModals}
        </main>
    );
}
