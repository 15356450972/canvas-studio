import { nanoid } from "nanoid";
import { saveAs } from "file-saver";

import { safeFileName } from "@/lib/canvas/canvas-export";
import { createCanvasNode, imageMetadata, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import { fitNodeSize, MEDIA_NODE_DISPLAY_EDGE, videoNodeSize } from "@/lib/canvas/canvas-node-size";
import { fetchableMediaUrl } from "@/lib/media-url";
import { requestEdit, requestGeneration } from "@/services/api/image";
import { createVideoGenerationTask, storeGeneratedVideo, waitForVideoGenerationTask } from "@/services/api/video";
import { formatShotDuration, type VideoReverseShot } from "@/services/api/video-reverse";
import { resolveMediaUrl } from "@/services/file-storage";
import { imageToDataUrl, resolveImageUrl, uploadImage } from "@/services/image-storage";
import { persistGeneratedImage } from "@/services/public-upload";
import { buildDefaultAssetPrompt, extractDramaAssets, splitScriptToShots } from "@/pages/comic-drama/comic-drama-ai";
import type { AiConfig } from "@/stores/use-config-store";
import {
    createEmptyEpisode,
    type ComicDramaAspectRatio,
    type ComicDramaAsset,
    type ComicDramaEpisode,
    type ComicDramaProject,
    type ComicDramaShot,
    type ComicDramaVideoMedia,
} from "@/stores/use-comic-drama-store";
import type { VideoReverseAssetDraft } from "@/services/api/video-reverse";
import type {
    VideoReverseAsset,
    VideoReverseEpisode,
    VideoReverseImageMedia,
    VideoReverseProject,
} from "@/stores/use-video-reverse-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";

export type CapturedShotThumbnail = NonNullable<VideoReverseShot["thumbnail"]>;

export async function hydrateVideoReverseProjectMedia(project: VideoReverseProject): Promise<{
    episodeVideos: Record<string, string>;
    shotThumbnails: Record<string, string>;
    storyboardMedia: Record<string, { videoUrl?: string; imageUrl?: string; sourceVideoUrl?: string; historyUrls: Record<string, string> }>;
    assetSourceUrls: Record<string, string>;
    assetTargetUrls: Record<string, string>;
}> {
    const episodeVideos: Record<string, string> = {};
    const shotThumbnails: Record<string, string> = {};
    const storyboardMedia: Record<string, { videoUrl?: string; imageUrl?: string; sourceVideoUrl?: string; historyUrls: Record<string, string> }> = {};
    const assetSourceUrls: Record<string, string> = {};
    const assetTargetUrls: Record<string, string> = {};

    await Promise.all([
        ...project.episodes.map(async (ep) => {
            const url = await resolveMediaUrl(ep.video.storageKey, ep.video.url);
            if (url) episodeVideos[ep.id] = url;
            await Promise.all([
                ...ep.shots.map(async (shot) => {
                    if (!shot.thumbnail?.storageKey) return;
                    const thumbUrl = await resolveImageUrl(shot.thumbnail.storageKey, shot.thumbnail.url || "");
                    if (thumbUrl) shotThumbnails[shot.id] = thumbUrl;
                }),
                ...(ep.storyboardShots || []).map(async (shot) => {
                    const historyUrls: Record<string, string> = {};
                    const [videoUrl, imageUrl, sourceVideoUrl] = await Promise.all([
                        shot.video?.storageKey ? resolveMediaUrl(shot.video.storageKey, shot.video.url) : Promise.resolve(shot.video?.url),
                        shot.image?.storageKey ? resolveImageUrl(shot.image.storageKey, shot.image.url) : Promise.resolve(shot.image?.url),
                        shot.sourceVideo?.storageKey ? resolveMediaUrl(shot.sourceVideo.storageKey, shot.sourceVideo.url) : Promise.resolve(shot.sourceVideo?.url || url),
                        ...(shot.videoHistory || []).map(async (item) => {
                            if (!item.storageKey) return;
                            const resolved = await resolveMediaUrl(item.storageKey, item.url);
                            if (resolved) historyUrls[item.storageKey] = resolved;
                        }),
                    ]);
                    storyboardMedia[shot.id] = {
                        videoUrl: videoUrl || undefined,
                        imageUrl: imageUrl || undefined,
                        sourceVideoUrl: sourceVideoUrl || undefined,
                        historyUrls,
                    };
                }),
            ]);
        }),
        ...project.assets.map(async (asset) => {
            if (asset.sourceImage?.storageKey) {
                const url = await resolveImageUrl(asset.sourceImage.storageKey, asset.sourceImage.url || "");
                if (url) assetSourceUrls[asset.id] = url;
            }
            if (asset.targetImage?.storageKey) {
                const url = await resolveImageUrl(asset.targetImage.storageKey, asset.targetImage.url || "");
                if (url) assetTargetUrls[asset.id] = url;
            }
        }),
    ]);

    return { episodeVideos, shotThumbnails, storyboardMedia, assetSourceUrls, assetTargetUrls };
}

function waitVideoEvent(video: HTMLVideoElement, event: "loadedmetadata" | "seeked", signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
        const onSuccess = () => {
            cleanup();
            resolve();
        };
        const onError = () => {
            cleanup();
            reject(new Error("读取视频帧失败"));
        };
        const onAbort = () => {
            cleanup();
            reject(new DOMException("Aborted", "AbortError"));
        };
        const cleanup = () => {
            video.removeEventListener(event, onSuccess);
            video.removeEventListener("error", onError);
            signal?.removeEventListener("abort", onAbort);
        };
        video.addEventListener(event, onSuccess, { once: true });
        video.addEventListener("error", onError, { once: true });
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

async function captureFrameOnVideo(
    video: HTMLVideoElement,
    targetSeconds: number,
    maxEdge = 480,
    signal?: AbortSignal,
): Promise<CapturedShotThumbnail | null> {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const clamped = duration > 0 ? Math.min(Math.max(0, targetSeconds), Math.max(0, duration - 0.05)) : Math.max(0, targetSeconds);

    if (Math.abs(video.currentTime - clamped) > 0.02 || video.readyState < 2) {
        const seeking = waitVideoEvent(video, "seeked", signal);
        video.currentTime = clamped;
        await seeking;
    }

    const srcWidth = video.videoWidth || 1280;
    const srcHeight = video.videoHeight || 720;
    const scale = Math.min(1, maxEdge / Math.max(srcWidth, srcHeight));
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!blob) return null;
    const uploaded = await uploadImage(blob, { signal });
    return {
        url: uploaded.url,
        storageKey: uploaded.storageKey,
        width: uploaded.width,
        height: uploaded.height,
    };
}

export async function captureCurrentVideoElementFrame(video: HTMLVideoElement): Promise<VideoReverseImageMedia> {
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("画布初始化失败");
    ctx.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("视频截帧失败");
    const uploaded = await uploadImage(blob);
    return {
        url: uploaded.url,
        storageKey: uploaded.storageKey,
        width: uploaded.width,
        height: uploaded.height,
        mimeType: "image/jpeg",
    };
}

function safeShotSampleTime(shot: VideoReverseShot) {
    const span = Math.max(0, shot.endSeconds - shot.startSeconds);
    return shot.startSeconds + Math.min(span * 0.35, 0.8);
}

export async function captureSingleShotThumbnail(
    videoUrl: string,
    shot: VideoReverseShot,
    signal?: AbortSignal,
): Promise<CapturedShotThumbnail | null> {
    if (!videoUrl) return null;
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    try {
        const metaReady = waitVideoEvent(video, "loadedmetadata", signal);
        video.src = fetchableMediaUrl(videoUrl);
        await metaReady;
        return await captureFrameOnVideo(video, safeShotSampleTime(shot), 480, signal);
    } finally {
        video.pause();
        video.removeAttribute("src");
        video.load();
    }
}

export async function captureAllShotThumbnails(
    videoUrl: string,
    shots: VideoReverseShot[],
    onCaptured: (shotId: string, thumbnail: CapturedShotThumbnail) => void,
    signal?: AbortSignal,
): Promise<void> {
    if (!videoUrl || !shots.length) return;
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    try {
        const metaReady = waitVideoEvent(video, "loadedmetadata", signal);
        video.src = fetchableMediaUrl(videoUrl);
        await metaReady;
        for (const shot of shots) {
            if (signal?.aborted) break;
            try {
                const thumb = await captureFrameOnVideo(video, safeShotSampleTime(shot), 480, signal);
                if (thumb) onCaptured(shot.id, thumb);
            } catch {
                // 单镜抓帧失败不阻断后续镜头
            }
        }
    } finally {
        video.pause();
        video.removeAttribute("src");
        video.load();
    }
}

/** 根据已抓取的镜头封面，为尚未设置原片参考图的资产自动填充首次出场画面。 */
export function fillAssetSourceImagesFromShots(
    assets: VideoReverseAsset[],
    shots: VideoReverseShot[],
): VideoReverseAsset[] {
    let changed = false;
    const next = assets.map((asset) => {
        if (asset.sourceImage?.url) return asset;
        const lower = asset.name.trim().toLowerCase();
        if (!lower) return asset;
        const matchedShot = shots.find((shot) => {
            if (!shot.thumbnail?.url) return false;
            if (asset.kind === "character") {
                return shot.characters.some((c) => {
                    const cl = c.trim().toLowerCase();
                    return cl === lower || cl.includes(lower) || lower.includes(cl);
                });
            }
            if (asset.kind === "scene") {
                const sl = shot.scene.trim().toLowerCase();
                return Boolean(sl) && (sl === lower || sl.includes(lower) || lower.includes(sl));
            }
            return (
                shot.visualSummary.toLowerCase().includes(lower) ||
                shot.imagePrompt.toLowerCase().includes(lower)
            );
        });
        if (!matchedShot?.thumbnail?.url) return asset;
        changed = true;
        return {
            ...asset,
            sourceImage: {
                url: matchedShot.thumbnail.url,
                storageKey: matchedShot.thumbnail.storageKey,
                width: matchedShot.thumbnail.width,
                height: matchedShot.thumbnail.height,
                mimeType: "image/jpeg",
            },
        };
    });
    return changed ? next : assets;
}

export async function generateReverseAssetReplacementImage(
    config: AiConfig,
    project: VideoReverseProject,
    asset: VideoReverseAsset,
    options: {
        prompt: string;
        model?: string;
        size?: string;
        useSourceReference?: boolean;
        signal?: AbortSignal;
    },
): Promise<VideoReverseImageMedia> {
    const model = options.model || project.imageModel || config.imageModel || config.model;
    const imageConfig: AiConfig = {
        ...config,
        model,
        imageModel: model,
        size: options.size || project.imageSize || config.size || "1:1",
        count: "1",
    };

    const references: ReferenceImage[] = [];
    if (options.useSourceReference && asset.sourceImage) {
        const dataUrl = await imageToDataUrl(asset.sourceImage, { signal: options.signal });
        if (dataUrl) {
            references.push({
                id: nanoid(),
                name: `${asset.name}.jpg`,
                type: asset.sourceImage.mimeType || "image/jpeg",
                dataUrl,
                storageKey: asset.sourceImage.storageKey,
            });
        }
    }

    const prompt =
        options.prompt.trim() ||
        asset.targetPrompt?.trim() ||
        asset.prompt.trim() ||
        buildDefaultAssetPrompt(asset.kind, asset.targetName?.trim() || asset.name, asset.description, project.visualStyle);

    const [first] = references.length
        ? await requestEdit(imageConfig, prompt, references, { signal: options.signal })
        : await requestGeneration(imageConfig, prompt, { signal: options.signal });

    if (!first?.dataUrl) throw new Error("模型未返回图片结果");
    const saved = await persistGeneratedImage(first.dataUrl, {
        signal: options.signal,
        name: `${project.title}-${asset.targetName?.trim() || asset.name}`,
    });
    return {
        url: saved.url,
        storageKey: saved.storageKey,
        width: saved.width,
        height: saved.height,
        mimeType: saved.mimeType,
    };
}

export function inferDramaAspectRatio(width?: number, height?: number): ComicDramaAspectRatio {
    if (!width || !height) return "16:9";
    const ratio = width / height;
    if (ratio < 0.8) return "9:16";
    if (ratio > 1.2) return "16:9";
    return "1:1";
}

function escapeRegExp(str: string) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 应用「旧名称 → 新名称」替换映射，按名称从长到短替换避免子串误伤。 */
export function applyAssetNameMapping(text: string, assets: VideoReverseAsset[]): string {
    if (!text) return text;
    const pairs = assets
        .map((a) => ({ from: a.name.trim(), to: a.targetName?.trim() || "" }))
        .filter((p) => p.from && p.to && p.from !== p.to)
        .sort((a, b) => b.from.length - a.from.length);
    if (!pairs.length) return text;
    let output = text;
    for (const pair of pairs) {
        output = output.replace(new RegExp(escapeRegExp(pair.from), "g"), pair.to);
    }
    return output;
}

export function buildDramaScriptFromEpisode(episode: VideoReverseEpisode, assets: VideoReverseAsset[]): string {
    const lines: string[] = [];
    if (episode.synopsis.trim()) {
        lines.push(`【本集概览】\n${applyAssetNameMapping(episode.synopsis.trim(), assets)}`);
    }
    episode.shots.forEach((shot) => {
        const sceneName = applyAssetNameMapping(shot.scene || "未标明场景", assets);
        const header = `【镜头 ${shot.sequence}｜${sceneName}｜${shot.startTime} - ${shot.endTime}】`;
        const body: string[] = [header];
        if (shot.characters.length) {
            body.push(`人物：${shot.characters.map((c) => applyAssetNameMapping(c, assets)).join("、")}`);
        }
        if (shot.visualSummary) body.push(`画面：${applyAssetNameMapping(shot.visualSummary, assets)}`);
        if (shot.dialogue && shot.dialogue !== "无") body.push(`台词：${applyAssetNameMapping(shot.dialogue, assets)}`);
        if (shot.soundAndMusic) body.push(`声音：${shot.soundAndMusic}`);
        lines.push(body.join("\n"));
    });
    return lines.join("\n\n");
}

export function buildDramaAssetsFromProject(
    project: VideoReverseProject,
    existingAssets: ComicDramaAsset[] = [],
    episodeIdMap?: Map<string, string>,
): { merged: ComicDramaAsset[]; added: ComicDramaAsset[]; idByReverseAssetId: Map<string, string> } {
    const idByReverseAssetId = new Map<string, string>();
    const existingByKey = new Map(existingAssets.map((a) => [`${a.kind}:${a.name.trim().toLowerCase()}`, a]));
    const added: ComicDramaAsset[] = [];

    project.assets.forEach((asset) => {
        const displayName = asset.targetName?.trim() || asset.name.trim();
        if (!displayName) return;
        const key = `${asset.kind}:${displayName.toLowerCase()}`;
        const existing = existingByKey.get(key);
        if (existing) {
            idByReverseAssetId.set(asset.id, existing.id);
            return;
        }
        const chosenImage = asset.targetImage || asset.sourceImage;
        const mappedEpisodeIds =
            episodeIdMap && asset.episodeIds?.length
                ? asset.episodeIds.map((oldId) => episodeIdMap.get(oldId)).filter((id): id is string => Boolean(id))
                : undefined;

        const created: ComicDramaAsset = {
            id: nanoid(),
            kind: asset.kind,
            name: displayName,
            description: asset.description,
            ...(asset.voiceDescription?.trim() ? { voiceDescription: asset.voiceDescription.trim() } : {}),
            prompt:
                asset.targetPrompt?.trim() ||
                applyAssetNameMapping(asset.prompt, project.assets) ||
                buildDefaultAssetPrompt(asset.kind, displayName, asset.description, project.visualStyle),
            ...(mappedEpisodeIds?.length ? { episodeIds: mappedEpisodeIds } : {}),
            status: chosenImage?.url ? "success" : "idle",
            ...(chosenImage?.url
                ? {
                      imageUrl: chosenImage.url,
                      storageKey: chosenImage.storageKey,
                      width: chosenImage.width,
                      height: chosenImage.height,
                      mimeType: chosenImage.mimeType || "image/jpeg",
                  }
                : {}),
        };
        existingByKey.set(key, created);
        added.push(created);
        idByReverseAssetId.set(asset.id, created.id);
    });

    return { merged: [...existingAssets, ...added], added, idByReverseAssetId };
}

export function buildDramaShotsFromEpisode(
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
    dramaAssets: ComicDramaAsset[],
    idByReverseAssetId: Map<string, string>,
    includeThumbnails = true,
): ComicDramaShot[] {
    const findAssetIds = (shot: VideoReverseShot) => {
        const names = [...shot.characters, ...(shot.scene ? [shot.scene] : [])].map((n) => n.trim()).filter(Boolean);
        const ids = new Set<string>();
        names.forEach((rawName) => {
            const lower = rawName.toLowerCase();
            const reverseMatch =
                project.assets.find((a) => a.name.trim().toLowerCase() === lower) ||
                project.assets.find((a) => a.name.trim().toLowerCase().includes(lower) || lower.includes(a.name.trim().toLowerCase()));
            if (reverseMatch) {
                const mapped = idByReverseAssetId.get(reverseMatch.id);
                if (mapped) {
                    ids.add(mapped);
                    return;
                }
            }
            const replacedName = applyAssetNameMapping(rawName, project.assets).toLowerCase();
            const dramaMatch =
                dramaAssets.find((a) => a.name.trim().toLowerCase() === replacedName) ||
                dramaAssets.find((a) => a.name.trim().toLowerCase().includes(replacedName));
            if (dramaMatch) ids.add(dramaMatch.id);
        });
        return Array.from(ids);
    };

    return episode.shots.map((shot, index) => {
        const seconds = String(Math.max(1, Math.min(30, Math.round(shot.durationSeconds) || 4)));
        const visualDescription = applyAssetNameMapping(shot.visualSummary, project.assets);
        const dialogue = shot.dialogue === "无" ? "" : applyAssetNameMapping(shot.dialogue, project.assets);
        const sceneName = applyAssetNameMapping(shot.scene, project.assets);
        const fallbackVideoPrompt = [
            shot.shotSize,
            shot.cameraMovement && `运镜：${shot.cameraMovement}`,
            visualDescription,
            dialogue ? `台词：${dialogue}` : "",
            shot.lightingAndColor ? `光影色调：${shot.lightingAndColor}` : "",
            shot.soundAndMusic ? `声音：${shot.soundAndMusic}` : "",
        ]
            .filter(Boolean)
            .join("；");

        return {
            id: nanoid(),
            sequence: index + 1,
            title: sceneName ? `${sceneName} · 镜头${index + 1}` : `镜头 ${index + 1}`,
            shotSize: shot.shotSize || "中景",
            cameraMove: shot.cameraMovement || "固定",
            durationSeconds: seconds,
            dialogue,
            visualDescription,
            imagePrompt: applyAssetNameMapping(shot.imagePrompt, project.assets) || visualDescription,
            videoPrompt: applyAssetNameMapping(shot.videoPrompt, project.assets) || fallbackVideoPrompt,
            assetIds: findAssetIds(shot),
            includeAssetRefs: true,
            imageStatus: includeThumbnails && shot.thumbnail?.url ? "success" : "idle",
            ...(includeThumbnails && shot.thumbnail?.url
                ? {
                      image: {
                          id: nanoid(),
                          url: shot.thumbnail.url,
                          storageKey: shot.thumbnail.storageKey,
                          width: shot.thumbnail.width,
                          height: shot.thumbnail.height,
                          mimeType: "image/jpeg",
                      },
                  }
                : {}),
            videoStatus: "idle",
        };
    });
}

/** 将原片拆解镜头按 <= maxSeconds（默认 15s；0 表示 1:1 不合并）合镜生成剧本式分镜描述词，同时绑定旧→新资产与原片对照区间。 */
export function composeStoryboardShotsUnderLimit(
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
    maxSeconds = 15,
): ComicDramaShot[] {
    if (!episode.shots.length) return [];
    const groups: VideoReverseShot[][] = [];

    if (maxSeconds <= 0) {
        episode.shots.forEach((shot) => groups.push([shot]));
    } else {
        let currentGroup: VideoReverseShot[] = [];
        for (const shot of episode.shots) {
            if (!currentGroup.length) {
                currentGroup = [shot];
                continue;
            }
            const candidateSpan = Math.max(0.1, shot.endSeconds - currentGroup[0].startSeconds);
            if (candidateSpan <= maxSeconds) {
                currentGroup.push(shot);
            } else {
                groups.push(currentGroup);
                currentGroup = [shot];
            }
        }
        if (currentGroup.length) groups.push(currentGroup);
    }

    const matchReverseAssetIds = (group: VideoReverseShot[]) => {
        const ids = new Set<string>();
        const names = new Set<string>();
        group.forEach((shot) => {
            shot.characters.forEach((c) => {
                if (c.trim()) names.add(c.trim());
            });
            if (shot.scene.trim()) names.add(shot.scene.trim());
        });
        names.forEach((rawName) => {
            const lower = rawName.toLowerCase();
            const matched =
                project.assets.find((a) => a.name.trim().toLowerCase() === lower) ||
                project.assets.find(
                    (a) => a.name.trim().toLowerCase().includes(lower) || lower.includes(a.name.trim().toLowerCase()),
                );
            if (matched) ids.add(matched.id);
        });
        return Array.from(ids);
    };

    const assetDisplayName = (asset: VideoReverseAsset) => asset.targetName?.trim() || asset.name.trim();
    const compactAnchor = (asset: VideoReverseAsset) => {
        const raw = (asset.targetPrompt?.trim() || asset.description?.trim() || asset.prompt?.trim() || "")
            .replace(/纯白背景[^，。；]*|角色三视图[^，。；]*|空景概念[^，。；]*|无文字水印|无字幕/g, "")
            .replace(/[，、\s]+/g, "，")
            .replace(/^，+|，+$/g, "");
        return raw.length > 52 ? `${raw.slice(0, 52)}...` : raw;
    };

    const formatRelSec = (val: number) => {
        const rounded = Math.round(Math.max(0, val) * 10) / 10;
        return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
    };

    const aspectRatio = inferDramaAspectRatio(episode.video.width, episode.video.height);
    const aspectLabel = aspectRatio === "9:16" ? "9:16竖屏" : aspectRatio === "1:1" ? "1:1方画幅" : "16:9横屏";

    return groups.map((group, index) => {
        const first = group[0];
        const last = group[group.length - 1];
        const startSeconds = Math.max(0, first.startSeconds);
        const endSeconds = Math.max(startSeconds + 0.5, last.endSeconds);
        const rawSpan = Math.max(1, endSeconds - startSeconds);
        const targetCap = maxSeconds > 0 ? maxSeconds : 15;
        const durationSeconds = String(Math.max(4, Math.min(targetCap, Math.round(rawSpan))));
        const assetIds = matchReverseAssetIds(group);
        const assetRefs = assetIds
            .map((id) => project.assets.find((a) => a.id === id))
            .filter((a): a is VideoReverseAsset => Boolean(a));
        const scenes = Array.from(
            new Set(group.map((s) => applyAssetNameMapping(s.scene, project.assets)).filter(Boolean)),
        );
        const headerLabel =
            group.length === 1 ? `镜头 ${first.sequence}` : `镜头 ${first.sequence}-${last.sequence}`;
        const lighting = group.find((s) => s.lightingAndColor)?.lightingAndColor || "";
        const styleLead =
            project.visualStyle.trim() || "高清晰度商业广告级实拍短片";

        // 顶层商业广告级画质 + 防脏约束 + 外观强锚点锁定
        const appearanceLocks = assetRefs
            .filter((a) => a.kind === "character" || a.kind === "prop")
            .map((a) => {
                const anchor = compactAnchor(a);
                return anchor ? `@${assetDisplayName(a)}（${anchor}）` : `@${assetDisplayName(a)}`;
            });
        const sceneAnchors = assetRefs
            .filter((a) => a.kind === "scene")
            .map((a) => `@${assetDisplayName(a)}`);

        const headerParts = [
            `${styleLead}，${aspectLabel}，通透明亮、极高锐度与纯净色彩，ARRI Alexa 35mm高解析镜头`,
            scenes.length ? `场景为${sceneAnchors.length ? sceneAnchors.join("、") : scenes.join("、")}` : "",
            lighting ? lighting.replace(/[。.]$/, "") : "",
            "空气清澈通透（严禁灰蒙蒙雾气、严禁面部噪点暗斑或胶片颗粒）。全程无字幕、无文字、无水印。",
            appearanceLocks.length ? `严格保持 ${appearanceLocks.join(" 与 ")} 外观完全一致。` : "",
        ].filter(Boolean);

        const promptParagraphs: string[] = [headerParts.join("，").replace(/。，/g, "。")];

        const formatDialogueCue = (rawDialogue: string) => {
            const mapped = applyAssetNameMapping(rawDialogue, project.assets).trim();
            if (!mapped || mapped === "无") return "";
            const isVoiceover = /画外音|旁白/.test(mapped);
            const speaker = assetRefs.find(
                (a) => a.kind === "character" && mapped.includes(assetDisplayName(a)),
            );
            const voiceHint = speaker?.voiceDescription?.trim();
            if (isVoiceover) {
                return voiceHint ? `伴随清晰画外音（${voiceHint}）：${mapped}` : `伴随清晰画外音：${mapped}`;
            }
            return voiceHint
                ? `人物嘴唇自然清晰开合，用${voiceHint}说道：${mapped}`
                : `人物嘴唇自然清晰开合清晰说道：${mapped}`;
        };

        if (group.length === 1) {
            const s = first;
            const cam = [s.shotSize, s.cameraMovement && s.cameraMovement !== "固定" ? s.cameraMovement : ""]
                .filter(Boolean)
                .join("，");
            const desc = applyAssetNameMapping(s.visualSummary || s.videoPrompt, project.assets).replace(/[。.]$/, "");
            const parts = [
                `0-${durationSeconds}秒：清晰明亮${cam ? `${cam}，` : ""}${desc}。`,
                formatDialogueCue(s.dialogue) ? `${formatDialogueCue(s.dialogue)}。` : "",
                s.soundAndMusic ? `背景伴随${s.soundAndMusic.replace(/[。.]$/, "")}。` : "",
            ].filter(Boolean);
            promptParagraphs.push(parts.join(""));
        } else {
            group.forEach((s, idx) => {
                const relStart = formatRelSec(s.startSeconds - startSeconds);
                const relEnd = formatRelSec(s.endSeconds - startSeconds);
                const cutPrefix = idx === 0 ? "清晰明亮" : "硬切至清晰明亮";
                const cam = [s.shotSize, s.cameraMovement && s.cameraMovement !== "固定" ? s.cameraMovement : ""]
                    .filter(Boolean)
                    .join("，");
                const desc = applyAssetNameMapping(s.visualSummary || s.videoPrompt, project.assets).replace(/[。.]$/, "");
                const parts = [
                    `${relStart}-${relEnd}秒：${cutPrefix}${cam ? `${cam}，` : ""}${desc}。`,
                    formatDialogueCue(s.dialogue) ? `${formatDialogueCue(s.dialogue)}。` : "",
                    s.soundAndMusic ? `背景伴随${s.soundAndMusic.replace(/[。.]$/, "")}。` : "",
                ].filter(Boolean);
                promptParagraphs.push(parts.join(""));
            });
        }

        const mergedDialogues = group
            .map((s) => (s.dialogue && s.dialogue !== "无" ? applyAssetNameMapping(s.dialogue, project.assets) : ""))
            .filter(Boolean)
            .join("\n");
        const firstThumb = group.find((s) => s.thumbnail?.url)?.thumbnail;

        return {
            id: nanoid(),
            sequence: index + 1,
            title: scenes.length ? `${scenes[0]} · ${headerLabel}` : `片段 ${index + 1} (${headerLabel})`,
            shotSize: first.shotSize || "中景",
            cameraMove: first.cameraMovement || "固定",
            durationSeconds,
            dialogue: mergedDialogues,
            visualDescription: group.map((s) => applyAssetNameMapping(s.visualSummary, project.assets)).join(" "),
            imagePrompt: applyAssetNameMapping(first.imagePrompt || first.visualSummary, project.assets),
            videoPrompt: promptParagraphs.join("\n\n"),
            assetIds,
            includeAssetRefs: true,
            imageStatus: firstThumb?.url ? "success" : "idle",
            ...(firstThumb?.url
                ? {
                      image: {
                          id: nanoid(),
                          url: firstThumb.url,
                          storageKey: firstThumb.storageKey,
                          width: firstThumb.width,
                          height: firstThumb.height,
                          mimeType: "image/jpeg",
                      },
                  }
                : {}),
            videoStatus: "idle",
            sourceVideo: {
                url: episode.video.url,
                storageKey: episode.video.storageKey,
                startSeconds,
                endSeconds,
                label: headerLabel,
            },
        };
    });
}

function buildReverseScriptAdapterProject(
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
    scriptText: string,
    maxSeconds = 15,
): ComicDramaProject {
    const now = new Date().toISOString();
    const aspectRatio = inferDramaAspectRatio(episode.video.width, episode.video.height);
    return {
        id: project.id,
        title: project.title,
        genre: project.genre || "短剧",
        aspectRatio,
        visualStyle: project.visualStyle || "高清晰度商业广告级实拍画质，通透明亮、极高锐度与纯净色彩",
        defaultSeconds: String(maxSeconds > 0 ? maxSeconds : 15),
        resolution: project.videoResolution || "720",
        textModel: project.model || "",
        imageModel: project.imageModel || "",
        videoModel: project.videoModel || "",
        script: scriptText,
        assets: project.assets.map((a) => ({
            id: a.id,
            kind: a.kind,
            name: a.targetName?.trim() || a.name.trim(),
            description: a.targetPrompt?.trim() || a.description || a.prompt,
            voiceDescription: a.voiceDescription,
            prompt: a.targetPrompt?.trim() || a.prompt,
            status: a.targetImage?.url || a.sourceImage?.url ? "success" : "idle",
        })),
        shots: [],
        createdAt: now,
        updatedAt: now,
    };
}

/** 从可编辑剧本中提取角色 / 场景 / 道具（含外观锚点与音色设定）。 */
export async function extractReverseAssetsFromScript(
    config: AiConfig,
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
    scriptText: string,
    signal?: AbortSignal,
): Promise<VideoReverseAssetDraft[]> {
    const adapter = buildReverseScriptAdapterProject(project, episode, scriptText);
    const extracted = await extractDramaAssets(config, adapter, signal);
    return extracted.map((item) => ({
        kind: item.kind,
        name: item.name,
        description: item.description,
        prompt: item.prompt,
        ...(item.voiceDescription ? { voiceDescription: item.voiceDescription } : {}),
    }));
}

/** 直接按当前剧本与已定制资产生成商业广告级 ≤15s 分镜提示词（自动保留原视频对照与资产关联）。 */
export async function generateCommercialStoryboardFromScript(
    config: AiConfig,
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
    options?: { script?: string; maxSeconds?: number; hint?: string; signal?: AbortSignal },
): Promise<ComicDramaShot[]> {
    const scriptText = (options?.script ?? episode.script ?? "").trim() || buildDramaScriptFromEpisode(episode, project.assets);
    if (!scriptText) throw new Error("请先反推或填写剧本正文");
    const capSeconds = options?.maxSeconds && options.maxSeconds > 0 ? options.maxSeconds : 15;
    const adapter = buildReverseScriptAdapterProject(project, episode, scriptText, capSeconds);
    const generated = await splitScriptToShots(config, adapter, {
        maxSeconds: capSeconds,
        hint: options?.hint,
        signal: options?.signal,
    });
    const totalSec = episode.video.durationMs ? episode.video.durationMs / 1000 : 0;
    const slice = generated.length && totalSec > 0 ? totalSec / generated.length : 0;
    return generated.map((shot, idx) => ({
        ...shot,
        sourceVideo: episode.video.url
            ? {
                  url: episode.video.url,
                  storageKey: episode.video.storageKey,
                  ...(slice > 0
                      ? {
                            startSeconds: Math.round(idx * slice * 10) / 10,
                            endSeconds: Math.round(Math.min(totalSec, (idx + 1) * slice) * 10) / 10,
                        }
                      : {}),
                  label: `剧本片段 ${idx + 1}`,
              }
            : undefined,
    }));
}

async function resolveReverseAssetReferences(project: VideoReverseProject, shot: ComicDramaShot): Promise<ReferenceImage[]> {
    const ids = new Set<string>(shot.assetIds || []);
    const promptText = shot.videoPrompt || "";
    project.assets.forEach((asset) => {
        const newName = asset.targetName?.trim();
        const oldName = asset.name.trim();
        if ((newName && promptText.includes(`@${newName}`)) || (oldName && promptText.includes(`@${oldName}`))) {
            ids.add(asset.id);
        }
    });

    const refs: ReferenceImage[] = [];
    for (const id of ids) {
        const asset = project.assets.find((a) => a.id === id);
        if (!asset) continue;
        const chosen = asset.targetImage || asset.sourceImage;
        if (!chosen?.url && !chosen?.storageKey) continue;
        const dataUrl = await imageToDataUrl(chosen);
        if (!dataUrl) continue;
        refs.push({
            id: asset.id,
            name: `${asset.targetName?.trim() || asset.name}.jpg`,
            type: chosen.mimeType || "image/jpeg",
            dataUrl,
            storageKey: chosen.storageKey,
        });
    }
    return refs;
}

export async function generateReverseStoryboardVideo(
    config: AiConfig,
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
    shot: ComicDramaShot,
    options?: {
        model?: string;
        resolution?: string;
        videoMode?: "reference" | "frames";
        signal?: AbortSignal;
        onTaskCreated?: (task: NonNullable<ComicDramaShot["videoTask"]>) => void;
    },
): Promise<ComicDramaVideoMedia> {
    const aspectRatio = inferDramaAspectRatio(episode.video.width, episode.video.height);
    const model = options?.model || shot.videoModel || project.videoModel || config.videoModel || config.model;
    const videoConfig: AiConfig = {
        ...config,
        model,
        videoModel: model,
        size: shot.videoSize || shot.aspectRatio || aspectRatio,
        vquality: options?.resolution || shot.resolution || project.videoResolution || config.vquality || "720",
        videoSeconds: shot.durationSeconds || "10",
        videoMode: options?.videoMode || shot.videoMode || project.videoMode || "reference",
    };

    const references = shot.includeAssetRefs === false ? [] : await resolveReverseAssetReferences(project, shot);
    const prompt = shot.videoPrompt.trim() || shot.visualDescription.trim();
    if (!prompt) throw new Error("请先填写本段分镜描述词");

    const task = await createVideoGenerationTask(videoConfig, prompt, references, { signal: options?.signal });
    options?.onTaskCreated?.(task);
    const result = await waitForVideoGenerationTask(videoConfig, task, { signal: options?.signal });
    const stored = await storeGeneratedVideo(result, { name: `${project.title}-${episode.title}-片段${shot.sequence}` });
    return {
        id: nanoid(),
        createdAt: new Date().toISOString(),
        url: stored.url,
        storageKey: stored.storageKey,
        width: stored.width,
        height: stored.height,
        mimeType: stored.mimeType,
        durationMs: stored.durationMs,
    };
}

export async function resumeReverseStoryboardVideo(
    config: AiConfig,
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
    shot: ComicDramaShot,
    options?: { signal?: AbortSignal },
): Promise<ComicDramaVideoMedia> {
    if (!shot.videoTask) throw new Error("当前片段没有可恢复的云端任务");
    const videoConfig: AiConfig = {
        ...config,
        model: shot.videoTask.model,
        videoModel: shot.videoTask.model,
    };
    const result = await waitForVideoGenerationTask(videoConfig, shot.videoTask, { signal: options?.signal });
    const stored = await storeGeneratedVideo(result, { name: `${project.title}-${episode.title}-片段${shot.sequence}` });
    return {
        id: nanoid(),
        createdAt: new Date().toISOString(),
        url: stored.url,
        storageKey: stored.storageKey,
        width: stored.width,
        height: stored.height,
        mimeType: stored.mimeType,
        durationMs: stored.durationMs,
    };
}

export function buildDramaPackageFromProject(
    project: VideoReverseProject,
    options?: { episodeIds?: string[]; existingAssets?: ComicDramaAsset[]; includeThumbnails?: boolean; defaultSeconds?: string },
): {
    assets: ComicDramaAsset[];
    episodes: ComicDramaEpisode[];
    aspectRatio: ComicDramaAspectRatio;
} {
    const targetEpisodes = options?.episodeIds?.length
        ? project.episodes.filter((ep) => options.episodeIds!.includes(ep.id))
        : project.episodes.filter((ep) => ep.shots.length > 0 || (ep.storyboardShots?.length ?? 0) > 0 || Boolean(ep.script?.trim()));
    const chosenEpisodes = targetEpisodes.length ? targetEpisodes : project.episodes.slice(0, 1);

    const episodeIdMap = new Map<string, string>();
    chosenEpisodes.forEach((ep) => episodeIdMap.set(ep.id, nanoid()));

    const { merged, idByReverseAssetId } = buildDramaAssetsFromProject(
        project,
        options?.existingAssets || [],
        episodeIdMap,
    );

    const dramaEpisodes: ComicDramaEpisode[] = chosenEpisodes.map((ep, idx) => {
        const preparedShots = ep.storyboardShots?.length
            ? ep.storyboardShots.map((shot, sIdx) => ({
                  ...shot,
                  id: nanoid(),
                  sequence: sIdx + 1,
                  assetIds: Array.from(
                      new Set(
                          shot.assetIds
                              .map((oldId) => idByReverseAssetId.get(oldId))
                              .filter((id): id is string => Boolean(id)),
                      ),
                  ),
                  ...(options?.includeThumbnails === false ? { image: undefined, imageStatus: "idle" as const } : {}),
                  sourceVideo: shot.sourceVideo || {
                      url: ep.video.url,
                      storageKey: ep.video.storageKey,
                  },
              }))
            : composeStoryboardShotsUnderLimit(project, ep, ep.storyboardMaxSeconds ?? project.storyboardMaxSeconds ?? 15).map(
                  (shot) => ({
                      ...shot,
                      assetIds: Array.from(
                          new Set(
                              shot.assetIds
                                  .map((oldId) => idByReverseAssetId.get(oldId))
                                  .filter((id): id is string => Boolean(id)),
                          ),
                      ),
                      ...(options?.includeThumbnails === false ? { image: undefined, imageStatus: "idle" as const } : {}),
                  }),
              );

        return {
            ...createEmptyEpisode(idx + 1, options?.defaultSeconds || "12", {
                id: episodeIdMap.get(ep.id),
                title: ep.title || `第 ${ep.number} 集`,
                script: ep.script?.trim()
                    ? applyAssetNameMapping(ep.script.trim(), project.assets)
                    : buildDramaScriptFromEpisode(ep, project.assets),
                shots: preparedShots,
            }),
            sourceVideo: {
                url: ep.video.url,
                storageKey: ep.video.storageKey,
                label: ep.title,
            },
        };
    });

    const sampleVideo = chosenEpisodes[0]?.video || project.episodes[0]?.video;
    return {
        assets: merged,
        episodes: dramaEpisodes,
        aspectRatio: inferDramaAspectRatio(sampleVideo?.width, sampleVideo?.height),
    };
}

export function buildCanvasFromEpisode(
    project: VideoReverseProject,
    episode: VideoReverseEpisode,
): {
    title: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
} {
    const nodes: CanvasNodeData[] = [];
    const connections: CanvasConnection[] = [];

    const sourceSize = videoNodeSize(episode.video.width || 1280, episode.video.height || 720, MEDIA_NODE_DISPLAY_EDGE);
    const sourceNode = createCanvasNode(
        CanvasNodeType.Video,
        { x: 100 + sourceSize.width / 2, y: 80 + sourceSize.height / 2 },
        videoMetadata({
            url: episode.video.url,
            storageKey: episode.video.storageKey || "",
            bytes: episode.video.bytes || 0,
            mimeType: episode.video.mimeType || "video/mp4",
            width: episode.video.width,
            height: episode.video.height,
            durationMs: episode.video.durationMs,
        }),
    );
    sourceNode.title = `原视频 · ${project.title} ${episode.title}`;
    sourceNode.width = sourceSize.width;
    sourceNode.height = sourceSize.height;
    nodes.push(sourceNode);

    const startY = 80 + sourceSize.height + 100;
    const rowHeight = 360;

    episode.shots.forEach((shot, index) => {
        const y = startY + index * rowHeight;
        let thumbNodeId: string | null = null;

        if (shot.thumbnail?.url) {
            const imgSize = fitNodeSize(shot.thumbnail.width || 640, shot.thumbnail.height || 360, 320);
            const imgNode = createCanvasNode(
                CanvasNodeType.Image,
                { x: 100 + imgSize.width / 2, y: y + imgSize.height / 2 },
                imageMetadata({
                    url: shot.thumbnail.url,
                    storageKey: shot.thumbnail.storageKey,
                    width: shot.thumbnail.width || 640,
                    height: shot.thumbnail.height || 360,
                    bytes: 0,
                    mimeType: "image/jpeg",
                }),
            );
            imgNode.title = `镜头 ${shot.sequence} 关键帧`;
            imgNode.width = imgSize.width;
            imgNode.height = imgSize.height;
            nodes.push(imgNode);
            thumbNodeId = imgNode.id;
            connections.push({ id: nanoid(), fromNodeId: sourceNode.id, toNodeId: imgNode.id });
        }

        const textLines = [
            `# 镜头 ${shot.sequence}（${shot.startTime} - ${shot.endTime} · ${formatShotDuration(shot.durationSeconds)}）`,
            "",
            `**画面描述**：${applyAssetNameMapping(shot.visualSummary, project.assets)}`,
            `**叙事要素**：场景「${applyAssetNameMapping(shot.scene || "—", project.assets)}」｜角色「${shot.characters.map((c) => applyAssetNameMapping(c, project.assets)).join("、") || "无"}」｜台词：${applyAssetNameMapping(shot.dialogue || "无", project.assets)}`,
            `**镜头语言**：景别 ${shot.shotSize || "—"}｜运镜 ${shot.cameraMovement || "—"}｜镜头类型 ${shot.cameraAngle || "—"}`,
            shot.composition ? `**构图**：${shot.composition}` : "",
            shot.focalAndDepth ? `**焦距与景深**：${shot.focalAndDepth}` : "",
            shot.lightingAndColor ? `**光影与色调**：${shot.lightingAndColor}` : "",
            shot.editing ? `**剪辑**：${shot.editing}` : "",
            shot.soundAndMusic ? `**音乐与音效**：${shot.soundAndMusic}` : "",
            shot.storyboardFunction ? `**分镜功能**：${shot.storyboardFunction}` : "",
            shot.narrativeFunction ? `**叙事功能**：${shot.narrativeFunction}` : "",
            "",
            shot.videoPrompt ? `**反推视频提示词**：\n${applyAssetNameMapping(shot.videoPrompt, project.assets)}` : "",
        ]
            .filter(Boolean)
            .join("\n");

        const textNode = createCanvasNode(CanvasNodeType.Text, { x: 640, y: y + 140 }, { content: textLines, status: "success" });
        textNode.title = `镜头 ${shot.sequence} 拉片分析`;
        textNode.width = 460;
        textNode.height = 280;
        nodes.push(textNode);

        connections.push({
            id: nanoid(),
            fromNodeId: thumbNodeId || sourceNode.id,
            toNodeId: textNode.id,
        });
    });

    return {
        title: `${project.title} · ${episode.title} 拉片`,
        nodes,
        connections,
    };
}

export function exportProjectMarkdown(project: VideoReverseProject, onlyEpisode?: VideoReverseEpisode) {
    const episodes = onlyEpisode ? [onlyEpisode] : project.episodes;
    const lines: string[] = [
        `# ${project.title}${onlyEpisode ? ` · ${onlyEpisode.title}` : ""} 拉片反推表`,
        "",
        `- 题材：${project.genre || "短剧"}`,
        ...(project.visualStyle ? [`- 全局画风：${project.visualStyle}`] : []),
        ...(project.synopsis ? [`- 剧集概览：${project.synopsis}`] : []),
        `- 导出集数：${episodes.length} 集`,
        "",
    ];

    if (project.assets.length) {
        lines.push("## 全剧角色 · 场景 · 道具（含旧 → 新替换映射）", "");
        project.assets.forEach((asset) => {
            const label = asset.kind === "character" ? "角色" : asset.kind === "scene" ? "场景" : "道具";
            const mapped = asset.targetName?.trim() ? ` → **${asset.targetName.trim()}**` : "";
            lines.push(`- **${asset.name}**${mapped}（${label}）：${asset.description || asset.prompt}`);
        });
        lines.push("");
    }

    episodes.forEach((ep) => {
        lines.push(`## ${ep.title}（共 ${ep.shots.length} 镜）`, "");
        ep.shots.forEach((shot) => {
            lines.push(`### 镜头 ${shot.sequence}（${shot.startTime} - ${shot.endTime}｜时长 ${formatShotDuration(shot.durationSeconds)}）`);
            lines.push("");
            if (shot.visualSummary) lines.push(`> ${shot.visualSummary}`, "");
            lines.push(`- **场景**：${shot.scene || "—"}`);
            lines.push(`- **角色**：${shot.characters.join("、") || "无"}`);
            lines.push(`- **台词对白**：${shot.dialogue || "无"}`);
            lines.push(`- **景别**：${shot.shotSize || "—"} ｜ **运镜**：${shot.cameraMovement || "—"} ｜ **镜头类型**：${shot.cameraAngle || "—"}`);
            if (shot.composition) lines.push(`- **构图**：${shot.composition}`);
            if (shot.focalAndDepth) lines.push(`- **焦距与景深**：${shot.focalAndDepth}`);
            if (shot.lightingAndColor) lines.push(`- **光影与色调**：${shot.lightingAndColor}`);
            if (shot.editing) lines.push(`- **剪辑**：${shot.editing}`);
            if (shot.soundAndMusic) lines.push(`- **音乐与音效**：${shot.soundAndMusic}`);
            if (shot.storyboardFunction) lines.push(`- **分镜功能**：${shot.storyboardFunction}`);
            if (shot.narrativeFunction) lines.push(`- **镜头叙事功能**：${shot.narrativeFunction}`);
            if (shot.imagePrompt) lines.push(`- **生图提示词**：${shot.imagePrompt}`);
            if (shot.videoPrompt) lines.push(`- **生视频提示词**：${shot.videoPrompt}`);
            lines.push("");
        });
    });

    const suffix = onlyEpisode ? `${project.title}-${onlyEpisode.title}-拉片` : `${project.title}-整剧拉片`;
    saveAs(new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }), `${safeFileName(suffix)}.md`);
}

export function exportProjectJson(project: VideoReverseProject, onlyEpisode?: VideoReverseEpisode) {
    const episodes = (onlyEpisode ? [onlyEpisode] : project.episodes).map((ep) => ({
        number: ep.number,
        title: ep.title,
        synopsis: ep.synopsis,
        shots: ep.shots.map(({ thumbnail: _thumb, ...rest }) => rest),
    }));
    const payload = {
        title: project.title,
        genre: project.genre,
        visualStyle: project.visualStyle,
        synopsis: project.synopsis,
        assets: project.assets.map(({ sourceImage: _s, targetImage: _t, ...rest }) => rest),
        episodes,
    };
    const suffix = onlyEpisode ? `${project.title}-${onlyEpisode.title}` : `${project.title}-整剧`;
    saveAs(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }), `${safeFileName(suffix)}.json`);
}
