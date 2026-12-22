import { nanoid } from "nanoid";

import { applyCanvasAgentOps, type CanvasAgentOp } from "@/lib/canvas/canvas-agent-ops";
import { buildCanvasFromDramaProject, buildDefaultAssetPrompt, generateDramaAssetImage, generateShotVideo } from "@/pages/comic-drama/comic-drama-ai";
import {
    captureAllShotThumbnails,
    fillAssetSourceImagesFromShots,
    generateReverseAssetReplacementImage,
} from "@/pages/video-reverse/video-reverse-helpers";
import { sendDramaToCanvas } from "@/pages/comic-drama/drama-canvas";
import { router } from "@/router";
import { isVideoTaskFailed } from "@/services/api/video";
import { parseVideoReverseResult, type VideoReverseShot } from "@/services/api/video-reverse";
import { cacheVideoReverseFile, desktopVideoReverseCacheUrl, isDesktop } from "@/services/desktop";
import type { DesktopMcpCallPayload } from "@/services/desktop-drag";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile } from "@/services/file-storage";
import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import {
    createEmptyAsset,
    createEmptyShot,
    getProjectEpisodes,
    reindexShots,
    useComicDramaStore,
    type ComicDramaAspectRatio,
    type ComicDramaAsset,
    type ComicDramaAssetKind,
    type ComicDramaProject,
    type ComicDramaShot,
} from "@/stores/use-comic-drama-store";
import { useConfigStore } from "@/stores/use-config-store";
import {
    createReverseEpisode,
    formatReverseEpisodeLabel,
    getActiveReverseEpisode,
    inferDramaTitleFromFileName,
    mergeReverseAssets,
    reindexReverseEpisodes,
    useVideoReverseStore,
    type VideoReverseAsset,
    type VideoReverseEpisode,
    type VideoReverseProject,
} from "@/stores/use-video-reverse-store";
import type { CanvasNodeData } from "@/types/canvas";

type RpcParams = Record<string, unknown>;

function waitForHydrated(getHydrated: () => boolean, subscribe: (listener: () => void) => () => void) {
    if (getHydrated()) return Promise.resolve();
    return new Promise<void>((resolve) => {
        const unsub = subscribe(() => {
            if (getHydrated()) {
                unsub();
                resolve();
            }
        });
    });
}

async function ensureStoresReady() {
    await Promise.all([
        waitForHydrated(() => useComicDramaStore.getState().hydrated, useComicDramaStore.subscribe),
        waitForHydrated(() => useCanvasStore.getState().hydrated, useCanvasStore.subscribe),
        waitForHydrated(() => useVideoReverseStore.getState().hydrated, useVideoReverseStore.subscribe),
    ]);
}

function summarizeReverseEpisode(ep: VideoReverseEpisode) {
    return {
        id: ep.id,
        number: ep.number,
        title: ep.title,
        status: ep.status,
        shotCount: ep.shots.length,
        fileName: ep.video.fileName || "",
        localFilePath: ep.video.localFilePath || "",
        durationMs: ep.video.durationMs,
        width: ep.video.width,
        height: ep.video.height,
        updatedAt: ep.updatedAt,
    };
}

function summarizeReverseProject(project: VideoReverseProject) {
    return {
        id: project.id,
        title: project.title,
        genre: project.genre,
        episodeCount: project.episodes.length,
        analyzedEpisodeCount: project.episodes.filter((e) => e.shots.length > 0).length,
        totalShotCount: project.episodes.reduce((sum, e) => sum + e.shots.length, 0),
        assetCount: project.assets.length,
        activeEpisodeId: project.activeEpisodeId || project.episodes[0]?.id || "",
        episodes: project.episodes.map(summarizeReverseEpisode),
        updatedAt: project.updatedAt,
    };
}

async function ensureEpisodeLocalFilePath(projectId: string, episode: VideoReverseEpisode): Promise<VideoReverseEpisode> {
    if (!isDesktop || episode.video.localFilePath || !episode.video.storageKey) return episode;
    const blob = await getMediaBlob(episode.video.storageKey);
    if (!blob) return episode;
    try {
        const cached = await cacheVideoReverseFile(episode.id, episode.video.fileName || "video.mp4", blob);
        const nextVideo = { ...episode.video, localFilePath: cached.path, cacheFileName: cached.fileName };
        useVideoReverseStore.getState().mutateProject(projectId, (prev) => ({
            ...prev,
            episodes: prev.episodes.map((ep) => (ep.id === episode.id ? { ...ep, video: nextVideo } : ep)),
        }));
        return { ...episode, video: nextVideo };
    } catch {
        return episode;
    }
}

function resolveReverseProject(projectId?: unknown): VideoReverseProject {
    const state = useVideoReverseStore.getState();
    const id = typeof projectId === "string" && projectId.trim() ? projectId.trim() : null;
    const match = id
        ? state.projects.find((item) => item.id === id)
        : state.projects.find((item) => item.id === state.activeProjectId) || state.projects[0];
    if (!match) throw new Error(id ? `未找到视频反推项目：${id}` : "当前还没有视频反推项目，请先新建或传入 localFilePath");
    return match;
}

function resolveReverseEpisode(project: VideoReverseProject, episodeId?: unknown, episodeNumber?: unknown): VideoReverseEpisode {
    const id = typeof episodeId === "string" && episodeId.trim() ? episodeId.trim() : null;
    if (id) {
        const byId = project.episodes.find((ep) => ep.id === id);
        if (!byId) throw new Error(`未找到分集：${id}`);
        return byId;
    }
    if (typeof episodeNumber === "number" && Number.isInteger(episodeNumber) && episodeNumber > 0) {
        const byNum = project.episodes.find((ep) => ep.number === episodeNumber);
        if (!byNum) throw new Error(`未找到第 ${episodeNumber} 集`);
        return byNum;
    }
    const active = getActiveReverseEpisode(project);
    if (!active) throw new Error("当前短剧反推项目还没有分集视频");
    return active;
}

function readBatchConcurrency() {
    if (typeof window === "undefined") return 30;
    const n = Number(localStorage.getItem("miaowu-drama:batch-concurrency"));
    return Number.isInteger(n) && n >= 1 && n <= 50 ? n : 30;
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    let cursor = 0;
    await Promise.all(
        Array.from({ length: workerCount }, async () => {
            while (true) {
                const idx = cursor++;
                if (idx >= items.length) break;
                await worker(items[idx]);
            }
        }),
    );
}

function getEffectiveConfig() {
    return { ...useConfigStore.getState().config, channelMode: "local" as const };
}

function summarizeDramaProject(project: ComicDramaProject) {
    const episodes = getProjectEpisodes(project);
    return {
        id: project.id,
        title: project.title,
        episodeCode: project.episodeCode || "EP01",
        episodeCount: episodes.length,
        activeEpisodeId: project.activeEpisodeId || episodes[0]?.id,
        genre: project.genre,
        aspectRatio: project.aspectRatio,
        defaultSeconds: project.defaultSeconds,
        resolution: project.resolution,
        scriptLength: project.script.length,
        assetCount: project.assets.length,
        assetReadyCount: project.assets.filter((item) => Boolean(item.imageUrl)).length,
        shotCount: project.shots.length,
        videoReadyCount: project.shots.filter((item) => Boolean(item.video?.url)).length,
        updatedAt: project.updatedAt,
    };
}

function serializeDramaProject(project: ComicDramaProject) {
    const assetNameById = new Map(project.assets.map((item) => [item.id, item.name]));
    const episodes = getProjectEpisodes(project);
    return {
        id: project.id,
        title: project.title,
        episodeCode: project.episodeCode || "EP01",
        activeEpisodeId: project.activeEpisodeId || episodes[0]?.id,
        episodes: episodes.map((ep) => ({
            id: ep.id,
            number: ep.number,
            title: ep.title,
            shotCount: ep.shots.length,
            videoReadyCount: ep.shots.filter((item) => Boolean(item.video?.url)).length,
        })),
        genre: project.genre,
        aspectRatio: project.aspectRatio,
        visualStyle: project.visualStyle,
        defaultSeconds: project.defaultSeconds,
        resolution: project.resolution,
        videoMode: project.videoMode || "reference",
        textModel: project.textModel,
        imageModel: project.imageModel,
        videoModel: project.videoModel,
        script: project.script,
        assets: project.assets.map((asset) => ({
            id: asset.id,
            kind: asset.kind,
            name: asset.name,
            description: asset.description,
            prompt: asset.prompt,
            status: asset.status,
            hasImage: Boolean(asset.imageUrl),
            error: asset.error || null,
        })),
        shots: project.shots.map((shot) => ({
            id: shot.id,
            sequence: shot.sequence,
            title: shot.title,
            durationSeconds: shot.durationSeconds || project.defaultSeconds,
            resolution: shot.resolution || project.resolution,
            videoPrompt: shot.videoPrompt,
            assetIds: shot.assetIds,
            assetNames: shot.assetIds.map((id) => assetNameById.get(id)).filter(Boolean),
            includeAssetRefs: shot.includeAssetRefs ?? true,
            hasPrevTailFrame: Boolean(shot.usePrevLastFrame && shot.image?.url),
            videoStatus: shot.videoStatus,
            hasVideo: Boolean(shot.video?.url),
            videoVersionCount: shot.videoHistory?.length || (shot.video?.url ? 1 : 0),
            videoError: shot.videoError || null,
        })),
        updatedAt: project.updatedAt,
    };
}

function sanitizeCanvasNode(node: CanvasNodeData) {
    const meta = { ...(node.metadata || {}) } as Record<string, unknown>;
    for (const key of ["url", "dataUrl", "imageUrl", "coverUrl", "thumbnail"]) {
        if (typeof meta[key] === "string" && meta[key].startsWith("data:")) {
            meta[key] = `[data-url ${meta[key].length} chars]`;
        }
    }
    return {
        id: node.id,
        type: node.type,
        title: node.title,
        position: node.position,
        width: node.width,
        height: node.height,
        metadata: meta,
    };
}

function serializeCanvasProject(project: CanvasProject) {
    return {
        id: project.id,
        title: project.title,
        nodeCount: project.nodes.length,
        connectionCount: project.connections.length,
        viewport: project.viewport,
        nodes: project.nodes.map(sanitizeCanvasNode),
        connections: project.connections,
        updatedAt: project.updatedAt,
    };
}

function resolveDramaProject(projectId?: unknown): ComicDramaProject {
    const state = useComicDramaStore.getState();
    const id = typeof projectId === "string" && projectId.trim() ? projectId.trim() : null;
    const match = id
        ? state.projects.find((item) => item.id === id)
        : state.projects.find((item) => item.id === state.activeProjectId) || state.projects[0];
    if (!match) throw new Error(id ? `未找到漫剧项目：${id}` : "当前还没有漫剧项目，请先新建一个");
    return match;
}

function resolveCanvasProject(projectId?: unknown): CanvasProject {
    const state = useCanvasStore.getState();
    const id = typeof projectId === "string" && projectId.trim() ? projectId.trim() : null;
    const routeMatch = router.state.location.pathname.match(/^\/canvas\/([^/]+)/);
    const currentCanvasId = routeMatch?.[1] || null;
    const match = id
        ? state.projects.find((item) => item.id === id)
        : (currentCanvasId ? state.projects.find((item) => item.id === currentCanvasId) : null) || state.projects[0];
    if (!match) throw new Error(id ? `未找到画布项目：${id}` : "当前还没有画布项目，请先新建一个");
    return match;
}

function resolveAssetIdsByNames(assets: ComicDramaAsset[], explicitIds?: unknown, names?: unknown) {
    const ids = new Set<string>();
    if (Array.isArray(explicitIds)) {
        for (const raw of explicitIds) {
            if (typeof raw === "string" && assets.some((a) => a.id === raw)) ids.add(raw);
        }
    }
    if (Array.isArray(names)) {
        const lowerMap = new Map(assets.map((a) => [a.name.trim().toLowerCase(), a.id]));
        for (const raw of names) {
            const name = typeof raw === "string" ? raw.trim().replace(/^@/, "") : "";
            if (!name) continue;
            const exact = lowerMap.get(name.toLowerCase());
            if (exact) ids.add(exact);
            else {
                const fuzzy = assets.find((a) => a.name.includes(name) || name.includes(a.name));
                if (fuzzy) ids.add(fuzzy.id);
            }
        }
    }
    return Array.from(ids);
}

// 只读工具与桌面 MCP 共用同一份项目快照，创作聊天不接受模型指定的写操作。
export async function readDramaForAssistant(projectId: string) {
    return await handleRpc("drama_get_project", { projectId }) as ReturnType<typeof serializeDramaProject>;
}

async function handleRpc(method: string, params: RpcParams): Promise<unknown> {
    await ensureStoresReady();
    const dramaStore = useComicDramaStore.getState();
    const canvasStore = useCanvasStore.getState();
    const reverseStore = useVideoReverseStore.getState();
    const configStore = useConfigStore.getState();
    const effectiveConfig = getEffectiveConfig();

    switch (method) {
        case "app_status": {
            const activeDrama = dramaStore.projects.find((p) => p.id === dramaStore.activeProjectId) || dramaStore.projects[0] || null;
            return {
                connected: true,
                pathname: router.state.location.pathname,
                activeDramaProject: activeDrama ? summarizeDramaProject(activeDrama) : null,
                dramaProjectCount: dramaStore.projects.length,
                canvasProjectCount: canvasStore.projects.length,
                videoReverseProjectCount: reverseStore.projects.length,
                activeVideoReverseProjectId: reverseStore.activeProjectId,
                models: {
                    textModel: effectiveConfig.textModel || effectiveConfig.model || "",
                    imageModel: effectiveConfig.imageModel || effectiveConfig.model || "",
                    videoModel: effectiveConfig.videoModel || effectiveConfig.model || "",
                },
            };
        }

        case "app_navigate": {
            const target = typeof params.path === "string" ? params.path.trim() : "";
            if (!target.startsWith("/")) throw new Error("path 必须以 / 开头，例如 /、/comic-drama/<id>、/canvas/<id>");
            const dramaMatch = target.match(/^\/comic-drama\/([^/]+)/);
            if (dramaMatch) dramaStore.setActiveProjectId(dramaMatch[1]);
            const reverseMatch = target.match(/^\/video-reverse\/([^/]+)/);
            if (reverseMatch) reverseStore.setActiveProjectId(reverseMatch[1]);
            await router.navigate(target);
            return { navigated: true, pathname: router.state.location.pathname };
        }

        case "drama_list_projects": {
            return {
                activeProjectId: dramaStore.activeProjectId,
                projects: dramaStore.projects.map(summarizeDramaProject),
            };
        }

        case "drama_get_project": {
            const project = resolveDramaProject(params.projectId);
            return serializeDramaProject(project);
        }

        case "drama_create_project": {
            const title = typeof params.title === "string" && params.title.trim() ? params.title.trim() : `漫剧项目 ${dramaStore.projects.length + 1}`;
            const aspectRatio = (["9:16", "16:9", "1:1"].includes(String(params.aspectRatio)) ? params.aspectRatio : "9:16") as ComicDramaAspectRatio;
            const id = dramaStore.createProject({
                title,
                genre: typeof params.genre === "string" ? params.genre : undefined,
                aspectRatio,
                visualStyle: typeof params.visualStyle === "string" ? params.visualStyle : undefined,
                script: typeof params.script === "string" ? params.script : undefined,
            });
            const episodeCode = typeof params.episodeCode === "string" && params.episodeCode.trim() ? params.episodeCode.trim() : "EP01";
            dramaStore.updateProject(id, { episodeCode });
            if (params.open !== false) {
                dramaStore.setActiveProjectId(id);
                await router.navigate(`/comic-drama/${id}`);
            }
            return serializeDramaProject(resolveDramaProject(id));
        }

        case "drama_update_project": {
            const project = resolveDramaProject(params.projectId);
            const patch: Partial<ComicDramaProject> = {};
            if (typeof params.title === "string") patch.title = params.title.trim() || project.title;
            if (typeof params.episodeCode === "string") patch.episodeCode = params.episodeCode.trim() || "EP01";
            if (typeof params.genre === "string") patch.genre = params.genre;
            if (["9:16", "16:9", "1:1"].includes(String(params.aspectRatio))) patch.aspectRatio = params.aspectRatio as ComicDramaAspectRatio;
            if (typeof params.visualStyle === "string") patch.visualStyle = params.visualStyle;
            if (typeof params.script === "string") patch.script = params.script;
            if (typeof params.defaultSeconds === "string") patch.defaultSeconds = params.defaultSeconds;
            if (typeof params.resolution === "string") patch.resolution = params.resolution;
            if (typeof params.textModel === "string") patch.textModel = params.textModel;
            if (typeof params.imageModel === "string") patch.imageModel = params.imageModel;
            if (typeof params.videoModel === "string") patch.videoModel = params.videoModel;
            if (params.videoMode === "reference" || params.videoMode === "frames") patch.videoMode = params.videoMode;
            dramaStore.updateProject(project.id, patch);
            return serializeDramaProject(resolveDramaProject(project.id));
        }

        case "drama_upsert_assets": {
            const project = resolveDramaProject(params.projectId);
            const mode = params.mode === "replace" ? "replace" : "merge";
            const items = Array.isArray(params.assets) ? params.assets : [];
            if (!items.length) throw new Error("assets 不能为空数组");
            dramaStore.mutateProject(project.id, (current) => {
                const nextList: ComicDramaAsset[] = mode === "replace" ? [] : [...current.assets];
                for (const raw of items) {
                    if (!raw || typeof raw !== "object") continue;
                    const record = raw as Record<string, unknown>;
                    const kind: ComicDramaAssetKind = record.kind === "scene" || record.kind === "prop" ? record.kind : "character";
                    const name = typeof record.name === "string" ? record.name.trim() : "";
                    const id = typeof record.id === "string" ? record.id.trim() : "";
                    const existingIndex = id
                        ? nextList.findIndex((a) => a.id === id)
                        : name
                          ? nextList.findIndex((a) => a.name.trim().toLowerCase() === name.toLowerCase())
                          : -1;
                    if (existingIndex >= 0) {
                        const prev = nextList[existingIndex];
                        nextList[existingIndex] = {
                            ...prev,
                            kind: record.kind === "character" || record.kind === "scene" || record.kind === "prop" ? record.kind : prev.kind,
                            name: name || prev.name,
                            description: typeof record.description === "string" ? record.description : prev.description,
                            prompt: typeof record.prompt === "string" ? record.prompt : prev.prompt,
                        };
                    } else {
                        const created = createEmptyAsset(kind);
                        const finalName = name || created.name;
                        const description = typeof record.description === "string" ? record.description.trim() : "";
                        const prompt =
                            typeof record.prompt === "string" && record.prompt.trim()
                                ? record.prompt.trim()
                                : buildDefaultAssetPrompt(kind, finalName, description, current.visualStyle);
                        nextList.push({ ...created, name: finalName, description, prompt });
                    }
                }
                return { ...current, assets: nextList };
            });
            return serializeDramaProject(resolveDramaProject(project.id));
        }

        case "drama_delete_assets": {
            const project = resolveDramaProject(params.projectId);
            const ids = new Set(Array.isArray(params.assetIds) ? params.assetIds.filter((v): v is string => typeof v === "string") : []);
            if (!ids.size) throw new Error("assetIds 不能为空");
            dramaStore.mutateProject(project.id, (current) => ({
                ...current,
                assets: current.assets.filter((item) => !ids.has(item.id)),
                episodes: getProjectEpisodes(current).map((ep) => ({
                    ...ep,
                    shots: ep.shots.map((shot) => ({ ...shot, assetIds: shot.assetIds.filter((id) => !ids.has(id)) })),
                })),
            }));
            return serializeDramaProject(resolveDramaProject(project.id));
        }

        case "drama_upsert_shots": {
            const project = resolveDramaProject(params.projectId);
            const mode = params.mode === "replace" ? "replace" : "merge";
            const items = Array.isArray(params.shots) ? params.shots : [];
            if (!items.length) throw new Error("shots 不能为空数组");
            dramaStore.mutateProject(project.id, (current) => {
                const nextList: ComicDramaShot[] = mode === "replace" ? [] : [...current.shots];
                for (const raw of items) {
                    if (!raw || typeof raw !== "object") continue;
                    const record = raw as Record<string, unknown>;
                    const id = typeof record.id === "string" ? record.id.trim() : "";
                    const seq = typeof record.sequence === "number" ? record.sequence : null;
                    const existingIndex = id
                        ? nextList.findIndex((s) => s.id === id)
                        : mode === "merge" && seq !== null
                          ? nextList.findIndex((s) => s.sequence === seq)
                          : -1;
                    const hasRefOverride = record.assetIds !== undefined || record.assetNames !== undefined;
                    const resolvedAssetIds = hasRefOverride ? resolveAssetIdsByNames(current.assets, record.assetIds, record.assetNames) : undefined;
                    const promptText = typeof record.videoPrompt === "string" ? record.videoPrompt : undefined;
                    const autoMentionIds =
                        !hasRefOverride && promptText
                            ? current.assets.filter((a) => a.name.trim() && promptText.includes(`@${a.name.trim()}`)).map((a) => a.id)
                            : undefined;

                    if (existingIndex >= 0) {
                        const prev = nextList[existingIndex];
                        nextList[existingIndex] = {
                            ...prev,
                            title: typeof record.title === "string" ? record.title : prev.title,
                            durationSeconds: typeof record.durationSeconds === "string" ? record.durationSeconds : prev.durationSeconds,
                            resolution: typeof record.resolution === "string" ? record.resolution : prev.resolution,
                            videoPrompt: promptText !== undefined ? promptText : prev.videoPrompt,
                            assetIds:
                                resolvedAssetIds !== undefined
                                    ? resolvedAssetIds
                                    : autoMentionIds?.length
                                      ? Array.from(new Set([...prev.assetIds, ...autoMentionIds]))
                                      : prev.assetIds,
                            includeAssetRefs: typeof record.includeAssetRefs === "boolean" ? record.includeAssetRefs : prev.includeAssetRefs,
                        };
                    } else {
                        const created = createEmptyShot(nextList.length + 1, typeof record.durationSeconds === "string" ? record.durationSeconds : current.defaultSeconds);
                        nextList.push({
                            ...created,
                            title: typeof record.title === "string" && record.title.trim() ? record.title.trim() : created.title,
                            resolution: typeof record.resolution === "string" ? record.resolution : undefined,
                            videoPrompt: promptText || "",
                            assetIds: resolvedAssetIds ?? autoMentionIds ?? [],
                            includeAssetRefs: typeof record.includeAssetRefs === "boolean" ? record.includeAssetRefs : true,
                        });
                    }
                }
                return { ...current, shots: reindexShots(nextList) };
            });
            return serializeDramaProject(resolveDramaProject(project.id));
        }

        case "drama_delete_shots": {
            const project = resolveDramaProject(params.projectId);
            const ids = new Set(Array.isArray(params.shotIds) ? params.shotIds.filter((v): v is string => typeof v === "string") : []);
            if (!ids.size) throw new Error("shotIds 不能为空");
            dramaStore.mutateProject(project.id, (current) => ({
                ...current,
                shots: reindexShots(current.shots.filter((item) => !ids.has(item.id))),
            }));
            return serializeDramaProject(resolveDramaProject(project.id));
        }

        case "drama_generate_asset_image": {
            const project = resolveDramaProject(params.projectId);
            const assetIds = Array.isArray(params.assetIds)
                ? params.assetIds.filter((v): v is string => typeof v === "string")
                : typeof params.assetId === "string"
                  ? [params.assetId]
                  : project.assets.filter((item) => !item.imageUrl).map((item) => item.id);
            const targets = assetIds.map((id) => project.assets.find((item) => item.id === id)).filter((item): item is ComicDramaAsset => Boolean(item));
            if (!targets.length) throw new Error("未找到需要生成设定图的资产");
            const selectedModel = project.imageModel || effectiveConfig.imageModel || effectiveConfig.model;
            if (!configStore.isAiConfigReady(effectiveConfig, selectedModel)) {
                throw new Error("请先在桌面软件「模型渠道」中配置可用的生图模型与密钥");
            }
            const run = () =>
                runPool(targets, readBatchConcurrency(), async (target) => {
                    const latest = resolveDramaProject(project.id);
                    const asset = latest.assets.find((item) => item.id === target.id);
                    if (!asset) return;
                    useComicDramaStore.getState().mutateProject(project.id, (cur) => ({
                        ...cur,
                        assets: cur.assets.map((item) => (item.id === asset.id ? { ...item, status: "loading", error: undefined } : item)),
                    }));
                    try {
                        const uploaded = await generateDramaAssetImage(getEffectiveConfig(), latest, asset);
                        useComicDramaStore.getState().mutateProject(project.id, (cur) => ({
                            ...cur,
                            assets: cur.assets.map((item) =>
                                item.id === asset.id
                                    ? {
                                          ...item,
                                          status: "success",
                                          error: undefined,
                                          imageUrl: uploaded.url,
                                          storageKey: uploaded.storageKey,
                                          publicUrl: uploaded.publicUrl,
                                          width: uploaded.width,
                                          height: uploaded.height,
                                          mimeType: uploaded.mimeType,
                                      }
                                    : item,
                            ),
                        }));
                    } catch (error) {
                        const msg = error instanceof Error ? error.message : "设定图生成失败";
                        useComicDramaStore.getState().mutateProject(project.id, (cur) => ({
                            ...cur,
                            assets: cur.assets.map((item) => (item.id === asset.id ? { ...item, status: "error", error: msg } : item)),
                        }));
                    }
                });
            void run();
            return {
                started: true,
                projectId: project.id,
                assetIds: targets.map((t) => t.id),
                message: `已启动 ${targets.length} 项设定图生成任务，可在桌面端实时查看进度或调用 drama_get_project 查询结果`,
            };
        }

        case "drama_generate_shot_video": {
            const project = resolveDramaProject(params.projectId);
            const shotIds = Array.isArray(params.shotIds)
                ? params.shotIds.filter((v): v is string => typeof v === "string")
                : typeof params.shotId === "string"
                  ? [params.shotId]
                  : project.shots.filter((item) => !item.video?.url).map((item) => item.id);
            const targets = shotIds.map((id) => project.shots.find((item) => item.id === id)).filter((item): item is ComicDramaShot => Boolean(item));
            if (!targets.length) throw new Error("未找到需要生成视频的镜头");
            const selectedModel = project.videoModel || effectiveConfig.videoModel || effectiveConfig.model;
            if (!configStore.isAiConfigReady(effectiveConfig, selectedModel)) {
                throw new Error("请先在桌面软件「模型渠道」中配置可用的视频模型与密钥");
            }
            const run = () =>
                runPool(targets, readBatchConcurrency(), async (target) => {
                    const latest = resolveDramaProject(project.id);
                    const shot = latest.shots.find((item) => item.id === target.id);
                    if (!shot) return;
                    useComicDramaStore.getState().mutateProject(project.id, (cur) => ({
                        ...cur,
                        shots: cur.shots.map((item) => (item.id === shot.id ? { ...item, videoStatus: "loading", videoError: undefined } : item)),
                    }));
                    try {
                        const stored = await generateShotVideo(getEffectiveConfig(), latest, shot, {
                            onTaskCreated: (task) => {
                                useComicDramaStore.getState().mutateProject(project.id, (cur) => ({
                                    ...cur,
                                    shots: cur.shots.map((item) => (item.id === shot.id ? { ...item, videoTask: task } : item)),
                                }));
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
                        useComicDramaStore.getState().mutateProject(project.id, (cur) => ({
                            ...cur,
                            shots: cur.shots.map((item) => {
                                if (item.id !== shot.id) return item;
                                const baseHistory = item.videoHistory?.length ? item.videoHistory : item.video ? [item.video] : [];
                                return { ...item, videoStatus: "success", videoError: undefined, videoTask: undefined, video: media, videoHistory: [...baseHistory, media] };
                            }),
                        }));
                    } catch (error) {
                        const msg = error instanceof Error ? error.message : "视频生成失败";
                        useComicDramaStore.getState().mutateProject(project.id, (cur) => ({
                            ...cur,
                            shots: cur.shots.map((item) =>
                                item.id === shot.id
                                    ? { ...item, videoStatus: "error", videoError: msg, ...(isVideoTaskFailed(error) ? { videoTask: undefined } : {}) }
                                    : item,
                            ),
                        }));
                    }
                });
            void run();
            return {
                started: true,
                projectId: project.id,
                shotIds: targets.map((t) => t.id),
                message: `已启动 ${targets.length} 个镜头的视频生成队列，可在桌面端实时查看或调用 drama_get_project 查询状态`,
            };
        }

        case "drama_send_to_canvas": {
            const project = resolveDramaProject(params.projectId);
            const payload = buildCanvasFromDramaProject(project);
            const canvasId = sendDramaToCanvas(project, payload);
            if (params.open !== false) await router.navigate(`/canvas/${canvasId}`);
            return { canvasId, title: canvasStore.openProject(canvasId)?.title, nodeCount: payload.nodes.length, connectionCount: payload.connections.length };
        }

        case "canvas_list_projects": {
            return {
                projects: canvasStore.projects.map((p) => ({
                    id: p.id,
                    title: p.title,
                    nodeCount: p.nodes.length,
                    connectionCount: p.connections.length,
                    updatedAt: p.updatedAt,
                })),
            };
        }

        case "canvas_get_project": {
            const project = resolveCanvasProject(params.projectId);
            return serializeCanvasProject(project);
        }

        case "canvas_create_project": {
            const title = typeof params.title === "string" && params.title.trim() ? params.title.trim() : undefined;
            const id = canvasStore.createProject(title);
            if (params.open !== false) await router.navigate(`/canvas/${id}`);
            return serializeCanvasProject(resolveCanvasProject(id));
        }

        case "canvas_apply_ops": {
            const project = resolveCanvasProject(params.projectId);
            const ops = Array.isArray(params.ops) ? (params.ops as CanvasAgentOp[]) : [];
            if (!ops.length) throw new Error("ops 不能为空数组");
            const next = applyCanvasAgentOps(
                {
                    projectId: project.id,
                    title: project.title,
                    nodes: project.nodes,
                    connections: project.connections,
                    selectedNodeIds: [],
                    viewport: project.viewport,
                },
                ops,
            );
            canvasStore.updateProject(project.id, {
                nodes: next.nodes,
                connections: next.connections,
                viewport: next.viewport,
            });
            return serializeCanvasProject(resolveCanvasProject(project.id));
        }

        case "video_reverse_list": {
            const projects = await Promise.all(
                reverseStore.projects.map(async (proj) => {
                    const hydratedEpisodes = await Promise.all(
                        proj.episodes.map((ep) => ensureEpisodeLocalFilePath(proj.id, ep)),
                    );
                    return summarizeReverseProject({ ...proj, episodes: hydratedEpisodes });
                }),
            );
            return {
                activeProjectId: reverseStore.activeProjectId,
                projects,
            };
        }

        case "video_reverse_get": {
            const project = resolveReverseProject(params.projectId);
            const episode = await ensureEpisodeLocalFilePath(
                project.id,
                resolveReverseEpisode(project, params.episodeId, params.episodeNumber),
            );
            return {
                project: {
                    id: project.id,
                    title: project.title,
                    genre: project.genre,
                    visualStyle: project.visualStyle,
                    synopsis: project.synopsis,
                    episodeCount: project.episodes.length,
                    assets: project.assets.map(({ sourceImage: _s, targetImage: _t, ...rest }) => rest),
                },
                episode: {
                    ...summarizeReverseEpisode(episode),
                    synopsis: episode.synopsis,
                    script: episode.script || "",
                    customPrompt: episode.customPrompt,
                    shots: episode.shots.map(({ thumbnail: _thumb, ...rest }) => rest),
                    storyboardShotCount: episode.storyboardShots?.length || 0,
                },
            };
        }

        case "video_reverse_save_result": {
            const cacheFileName = typeof params.cacheFileName === "string" ? params.cacheFileName.trim() : "";
            const cachedFilePath = typeof params.cachedFilePath === "string" ? params.cachedFilePath.trim() : "";
            const rawLocalPath = typeof params.localFilePath === "string" ? params.localFilePath.trim() : "";
            let projectId = typeof params.projectId === "string" && params.projectId.trim() ? params.projectId.trim() : "";
            let episodeId = typeof params.episodeId === "string" && params.episodeId.trim() ? params.episodeId.trim() : "";

            // 若传入本机视频路径：无 projectId 则新建短剧反推项目；有 projectId 但无 episodeId 则追加新一集
            if (cacheFileName && (!projectId || !episodeId)) {
                const fileName = typeof params.fileName === "string" && params.fileName.trim() ? params.fileName.trim() : cacheFileName;
                const uploaded = await uploadMediaFile(desktopVideoReverseCacheUrl(cacheFileName), "video-reverse");
                const videoMedia = {
                    url: uploaded.url,
                    storageKey: uploaded.storageKey,
                    localFilePath: rawLocalPath || cachedFilePath,
                    cacheFileName,
                    fileName,
                    mimeType: uploaded.mimeType || "video/mp4",
                    bytes: uploaded.bytes,
                    width: uploaded.width,
                    height: uploaded.height,
                    durationMs: uploaded.durationMs,
                };
                if (!projectId) {
                    const epNum = typeof params.episodeNumber === "number" && params.episodeNumber > 0 ? params.episodeNumber : 1;
                    const ep = createReverseEpisode(epNum, videoMedia, {
                        title: typeof params.episodeTitle === "string" && params.episodeTitle.trim() ? params.episodeTitle.trim() : formatReverseEpisodeLabel(epNum),
                    });
                    projectId = reverseStore.createProject({
                        title:
                            typeof params.title === "string" && params.title.trim()
                                ? params.title.trim()
                                : inferDramaTitleFromFileName(fileName),
                        genre: typeof params.genre === "string" && params.genre.trim() ? params.genre.trim() : "短剧",
                        episodes: [ep],
                    });
                    episodeId = ep.id;
                } else {
                    const existingProj = resolveReverseProject(projectId);
                    const epNum = existingProj.episodes.length + 1;
                    const ep = createReverseEpisode(epNum, videoMedia, {
                        title: typeof params.episodeTitle === "string" && params.episodeTitle.trim() ? params.episodeTitle.trim() : formatReverseEpisodeLabel(epNum),
                    });
                    reverseStore.mutateProject(existingProj.id, (prev) => ({
                        ...prev,
                        episodes: reindexReverseEpisodes([...prev.episodes, ep]),
                        activeEpisodeId: ep.id,
                    }));
                    episodeId = ep.id;
                }
            }

            const targetProject = resolveReverseProject(projectId || undefined);
            const targetEpisode = resolveReverseEpisode(targetProject, episodeId || undefined, params.episodeNumber);
            const incomingShots = Array.isArray(params.shots) && params.shots.length ? params.shots : null;
            const incomingScript = typeof params.script === "string" && params.script.trim() ? params.script.trim() : "";
            const incomingStoryboard =
                Array.isArray(params.storyboardShots) && params.storyboardShots.length ? params.storyboardShots : null;
            const rawAssetItems = Array.isArray(params.assets) ? params.assets : [];

            if (!incomingShots && !incomingScript && !incomingStoryboard && !rawAssetItems.length) {
                throw new Error("请至少提供 shots、script、assets 或 storyboardShots 中的一项");
            }

            const normalized = incomingShots
                ? parseVideoReverseResult(
                      JSON.stringify({
                          title: params.title ?? targetProject.title,
                          genre: params.genre ?? targetProject.genre,
                          visualStyle: params.visualStyle ?? targetProject.visualStyle,
                          synopsis: params.synopsis ?? targetEpisode.synopsis,
                          assets: rawAssetItems,
                          shots: incomingShots,
                      }),
                      targetEpisode.video.durationMs,
                  )
                : null;

            const directAssets = !normalized
                ? rawAssetItems
                      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
                      .map((rec) => {
                          const rawKind = String(rec.kind || "character").toLowerCase();
                          const kind: ComicDramaAssetKind =
                              rawKind === "scene" || rawKind === "prop" ? rawKind : "character";
                          return {
                              kind,
                              name: String(rec.name || "").trim(),
                              description: String(rec.description || "").trim(),
                              prompt: String(rec.prompt || "").trim(),
                              ...(kind === "character" && String(rec.voiceDescription || "").trim()
                                  ? { voiceDescription: String(rec.voiceDescription || "").trim() }
                                  : {}),
                          };
                      })
                      .filter((a) => a.name)
                : normalized.assets;

            reverseStore.mutateProject(targetProject.id, (prev) => {
                const baseAssets = params.replaceAssets === true ? [] : prev.assets;
                const mergedAssets =
                    params.replaceAssets === true || directAssets.length
                        ? mergeReverseAssets(baseAssets, directAssets, targetEpisode.id)
                        : prev.assets;
                const currentEp = prev.episodes.find((ep) => ep.id === targetEpisode.id);
                const refShots = normalized?.shots || currentEp?.shots || [];
                const nextAssets = refShots.length ? fillAssetSourceImagesFromShots(mergedAssets, refShots) : mergedAssets;
                const matchIds = (names: unknown, promptText: string) => {
                    const ids = new Set<string>();
                    const list = Array.isArray(names)
                        ? names.filter((n): n is string => typeof n === "string" && Boolean(n.trim()))
                        : [];
                    for (const rawName of list) {
                        const clean = rawName.trim().replace(/^@/, "").toLowerCase();
                        const hit = nextAssets.find(
                            (a) =>
                                a.name.trim().toLowerCase() === clean ||
                                a.targetName?.trim().toLowerCase() === clean ||
                                a.name.trim().toLowerCase().includes(clean),
                        );
                        if (hit) ids.add(hit.id);
                    }
                    nextAssets.forEach((a) => {
                        const dn = (a.targetName?.trim() || a.name.trim());
                        if (dn && (promptText.includes(`@${dn}`) || promptText.includes(`@${a.name.trim()}`))) {
                            ids.add(a.id);
                        }
                    });
                    return Array.from(ids);
                };
                const nextStoryboardShots: ComicDramaShot[] | undefined = incomingStoryboard
                    ? incomingStoryboard
                          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
                          .map((rec, idx) => {
                              const promptText = String(rec.videoPrompt || "").trim();
                              return {
                                  id: nanoid(),
                                  sequence: idx + 1,
                                  title: String(rec.title || `片段 ${idx + 1}`).trim(),
                                  shotSize: "中景",
                                  cameraMove: "固定",
                                  durationSeconds: String(rec.durationSeconds || "15").replace(/[^\d.]/g, "") || "15",
                                  dialogue: "",
                                  visualDescription: promptText,
                                  imagePrompt: "",
                                  videoPrompt: promptText,
                                  assetIds: matchIds(rec.assetNames, promptText),
                                  includeAssetRefs: true,
                                  imageStatus: "idle",
                                  videoStatus: "idle",
                                  sourceVideo: targetEpisode.video.url
                                      ? {
                                            url: targetEpisode.video.url,
                                            storageKey: targetEpisode.video.storageKey,
                                            ...(typeof rec.startSeconds === "number" ? { startSeconds: rec.startSeconds } : {}),
                                            ...(typeof rec.endSeconds === "number" ? { endSeconds: rec.endSeconds } : {}),
                                            label: String(rec.title || `片段 ${idx + 1}`).trim(),
                                        }
                                      : undefined,
                              };
                          })
                          .filter((s) => s.videoPrompt)
                    : undefined;

                return {
                    ...prev,
                    title: typeof params.title === "string" && params.title.trim() ? params.title.trim() : prev.title,
                    genre:
                        normalized?.genre ||
                        (typeof params.genre === "string" && params.genre.trim() ? params.genre.trim() : prev.genre),
                    visualStyle:
                        normalized?.visualStyle ||
                        (typeof params.visualStyle === "string" && params.visualStyle.trim()
                            ? params.visualStyle.trim()
                            : prev.visualStyle),
                    synopsis:
                        prev.synopsis ||
                        normalized?.synopsis ||
                        (typeof params.synopsis === "string" ? params.synopsis.trim() : ""),
                    activeEpisodeId: targetEpisode.id,
                    assets: nextAssets,
                    episodes: prev.episodes.map((ep) =>
                        ep.id === targetEpisode.id
                            ? {
                                  ...ep,
                                  title:
                                      typeof params.episodeTitle === "string" && params.episodeTitle.trim()
                                          ? params.episodeTitle.trim()
                                          : ep.title,
                                  synopsis:
                                      normalized?.synopsis ||
                                      (typeof params.synopsis === "string" && params.synopsis.trim()
                                          ? params.synopsis.trim()
                                          : ep.synopsis),
                                  ...(incomingScript ? { script: incomingScript } : {}),
                                  ...(normalized ? { shots: normalized.shots, rawText: normalized.rawText } : {}),
                                  ...(nextStoryboardShots?.length ? { storyboardShots: nextStoryboardShots } : {}),
                                  status: "success",
                                  stageText: undefined,
                                  error: undefined,
                                  updatedAt: new Date().toISOString(),
                              }
                            : ep,
                    ),
                };
            });
            reverseStore.setActiveProjectId(targetProject.id);

            const resolvedVideoUrl = await resolveMediaUrl(targetEpisode.video.storageKey, targetEpisode.video.url);
            if (resolvedVideoUrl && normalized?.shots.length) {
                void captureAllShotThumbnails(resolvedVideoUrl, normalized.shots, (shotId, thumbnail) => {
                    useVideoReverseStore.getState().mutateProject(targetProject.id, (prev) => {
                        let nextShots: VideoReverseShot[] = [];
                        const episodes = prev.episodes.map((ep) => {
                            if (ep.id !== targetEpisode.id) return ep;
                            nextShots = ep.shots.map((shot) => (shot.id === shotId ? { ...shot, thumbnail } : shot));
                            return { ...ep, shots: nextShots };
                        });
                        return {
                            ...prev,
                            episodes,
                            assets: fillAssetSourceImagesFromShots(prev.assets, nextShots),
                        };
                    });
                }).catch(() => undefined);
            }

            if (params.open !== false) await router.navigate(`/video-reverse/${targetProject.id}`);
            const latestProject = resolveReverseProject(targetProject.id);
            const latestEpisode = resolveReverseEpisode(latestProject, targetEpisode.id);
            return {
                projectId: latestProject.id,
                episodeId: latestEpisode.id,
                title: latestProject.title,
                episodeTitle: latestEpisode.title,
                scriptLength: latestEpisode.script?.length || 0,
                shotCount: latestEpisode.shots.length,
                storyboardShotCount: latestEpisode.storyboardShots?.length || 0,
                assetCount: latestProject.assets.length,
                message: `已写入《${latestProject.title}》${latestEpisode.title}（剧本 ${latestEpisode.script?.length || 0} 字 · 拉片 ${latestEpisode.shots.length} 镜 · 分镜 ${latestEpisode.storyboardShots?.length || 0} 段 · 资产 ${latestProject.assets.length} 项）`,
            };
        }

        case "video_reverse_upsert_assets": {
            const project = resolveReverseProject(params.projectId);
            const items = Array.isArray(params.assets) ? params.assets : [];
            if (!items.length) throw new Error("assets 不能为空数组");
            const touchedIds: string[] = [];

            reverseStore.mutateProject(project.id, (prev) => {
                const nextAssets: VideoReverseAsset[] = [...prev.assets];
                for (const raw of items) {
                    if (!raw || typeof raw !== "object") continue;
                    const record = raw as Record<string, unknown>;
                    const id = typeof record.id === "string" ? record.id.trim() : "";
                    const name = typeof record.name === "string" ? record.name.trim() : "";
                    const kind =
                        record.kind === "character" || record.kind === "scene" || record.kind === "prop"
                            ? record.kind
                            : undefined;
                    const existingIndex = id
                        ? nextAssets.findIndex((a) => a.id === id)
                        : name
                          ? nextAssets.findIndex(
                                (a) =>
                                    a.name.trim().toLowerCase() === name.toLowerCase() &&
                                    (!kind || a.kind === kind),
                            )
                          : -1;
                    if (existingIndex >= 0) {
                        const cur = nextAssets[existingIndex];
                        const updated: VideoReverseAsset = {
                            ...cur,
                            kind: kind || cur.kind,
                            name: name || cur.name,
                            description: typeof record.description === "string" ? record.description.trim() : cur.description,
                            voiceDescription:
                                typeof record.voiceDescription === "string"
                                    ? record.voiceDescription.trim() || undefined
                                    : cur.voiceDescription,
                            prompt: typeof record.prompt === "string" ? record.prompt.trim() : cur.prompt,
                            targetName:
                                typeof record.targetName === "string"
                                    ? record.targetName.trim() || undefined
                                    : cur.targetName,
                            targetPrompt:
                                typeof record.targetPrompt === "string"
                                    ? record.targetPrompt.trim() || undefined
                                    : cur.targetPrompt,
                        };
                        nextAssets[existingIndex] = updated;
                        touchedIds.push(updated.id);
                    } else if (name) {
                        const created: VideoReverseAsset = {
                            id: nanoid(),
                            kind: kind || "character",
                            name,
                            description: typeof record.description === "string" ? record.description.trim() : "",
                            voiceDescription:
                                typeof record.voiceDescription === "string"
                                    ? record.voiceDescription.trim() || undefined
                                    : undefined,
                            prompt: typeof record.prompt === "string" ? record.prompt.trim() : "",
                            targetName:
                                typeof record.targetName === "string" ? record.targetName.trim() || undefined : undefined,
                            targetPrompt:
                                typeof record.targetPrompt === "string" ? record.targetPrompt.trim() || undefined : undefined,
                            targetStatus: "idle",
                        };
                        nextAssets.push(created);
                        touchedIds.push(created.id);
                    }
                }
                return { ...prev, assets: nextAssets };
            });

            const uniqueIds = Array.from(new Set(touchedIds));
            const shouldGenerate = params.generate === true && uniqueIds.length > 0;
            if (shouldGenerate) {
                const selectedModel =
                    (typeof params.model === "string" && params.model.trim()) ||
                    project.imageModel ||
                    reverseStore.preferredImageModel ||
                    effectiveConfig.imageModel ||
                    effectiveConfig.model;
                if (!configStore.isAiConfigReady(effectiveConfig, selectedModel)) {
                    throw new Error("描述词已更新，但请先在桌面软件「模型渠道」中配置可用的生图模型与密钥");
                }
                const useSourceReference = params.useSourceReference === true;
                const explicitSize = typeof params.size === "string" && params.size.trim() ? params.size.trim() : "";
                const run = () =>
                    runPool(uniqueIds, readBatchConcurrency(), async (assetId) => {
                        const latest = resolveReverseProject(project.id);
                        const target = latest.assets.find((a) => a.id === assetId);
                        if (!target) return;
                        const promptText =
                            target.targetPrompt?.trim() ||
                            target.prompt.trim() ||
                            buildDefaultAssetPrompt(
                                target.kind,
                                target.targetName?.trim() || target.name,
                                target.description,
                                latest.visualStyle,
                            );
                        const size = explicitSize || (target.kind === "scene" ? "16:9" : latest.imageSize || "1:1");
                        useVideoReverseStore.getState().mutateProject(project.id, (cur) => ({
                            ...cur,
                            assets: cur.assets.map((a) =>
                                a.id === assetId ? { ...a, targetStatus: "loading", targetError: undefined } : a,
                            ),
                        }));
                        try {
                            const media = await generateReverseAssetReplacementImage(getEffectiveConfig(), latest, target, {
                                prompt: promptText,
                                model: selectedModel,
                                size,
                                useSourceReference,
                            });
                            useVideoReverseStore.getState().mutateProject(project.id, (cur) => ({
                                ...cur,
                                assets: cur.assets.map((a) =>
                                    a.id === assetId
                                        ? { ...a, targetImage: media, targetStatus: "success", targetError: undefined }
                                        : a,
                                ),
                            }));
                        } catch (error) {
                            const msg = error instanceof Error ? error.message : "生图失败";
                            useVideoReverseStore.getState().mutateProject(project.id, (cur) => ({
                                ...cur,
                                assets: cur.assets.map((a) =>
                                    a.id === assetId ? { ...a, targetStatus: "error", targetError: msg } : a,
                                ),
                            }));
                        }
                    });
                void run();
            }

            const updatedProject = resolveReverseProject(project.id);
            return {
                projectId: updatedProject.id,
                updatedAssetIds: uniqueIds,
                generating: shouldGenerate,
                message: shouldGenerate
                    ? `已更新 ${uniqueIds.length} 项资产描述词并启动重新生图，请在软件「角色·场景·道具」中查看生成进度`
                    : `已更新 ${uniqueIds.length} 项资产描述词`,
            };
        }

        default:
            throw new Error(`未知的桌面 MCP 方法：${method}`);
    }
}

const MCP_DISPOSE_KEY = "__miaowuDesktopMcpDispose";

export function attachDesktopMcpBridge() {
    const bridge = typeof window !== "undefined" ? window.canvasDesktop : undefined;
    if (!bridge?.onMcpCall || !bridge?.replyMcpCall) return () => undefined;
    const host = window as Window & { [MCP_DISPOSE_KEY]?: () => void };
    host[MCP_DISPOSE_KEY]?.();
    const dispose = bridge.onMcpCall((payload: DesktopMcpCallPayload) => {
        void handleRpc(payload.method, payload.params || {})
            .then((result) => bridge.replyMcpCall?.({ id: payload.id, ok: true, result }))
            .catch((error) => bridge.replyMcpCall?.({ id: payload.id, ok: false, error: error instanceof Error ? error.message : String(error) }));
    });
    host[MCP_DISPOSE_KEY] = dispose;
    bridge.notifyMcpReady?.();
    return () => {
        dispose();
        if (host[MCP_DISPOSE_KEY] === dispose) delete host[MCP_DISPOSE_KEY];
    };
}

// 避免 dev 热更新复制 Zustand store 后 MCP 桥与页面各持一份实例，桥接或其依赖的 store 变更时整页刷新。
if (import.meta.hot) {
    import.meta.hot.accept(() => {
        window.location.reload();
    });
}
