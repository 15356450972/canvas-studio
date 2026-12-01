import { nanoid } from "nanoid";
import { saveAs } from "file-saver";

import { requestEdit, requestGeneration, requestImageQuestion } from "@/services/api/image";
import { createVideoGenerationTask, pollVideoGenerationTask, storeGeneratedVideo, waitForVideoGenerationTask, type VideoGenerationTask } from "@/services/api/video";
import { persistGeneratedImage } from "@/services/public-upload";
import { getMediaBlob, resolveMediaUrl, type UploadedFile } from "@/services/file-storage";
import { resolveImageUrl, type UploadedImage } from "@/services/image-storage";
import { fetchableMediaUrl } from "@/lib/media-url";
import { createZip } from "@/lib/zip";
import { fileExtension, safeFileName } from "@/lib/canvas/canvas-export";
import { createCanvasNode, imageMetadata, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import { fitNodeSize, MEDIA_NODE_DISPLAY_EDGE, nodeSizeFromRatio, videoNodeSize } from "@/lib/canvas/canvas-node-size";
import type { AiConfig } from "@/stores/use-config-store";
import type { ComicDramaAsset, ComicDramaAssetKind, ComicDramaProject, ComicDramaShot } from "@/stores/use-comic-drama-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";

type GeneratedAssetDraft = {
    kind: ComicDramaAssetKind;
    name: string;
    description: string;
    prompt: string;
};

type GeneratedShotDraft = {
    title: string;
    shotSize: string;
    cameraMove: string;
    durationSeconds: string;
    dialogue: string;
    visualDescription: string;
    imagePrompt: string;
    videoPrompt: string;
    assetNames: string[];
};

function resolveTextConfig(config: AiConfig, project: ComicDramaProject): AiConfig {
    const model = project.textModel || config.textModel || config.model;
    return { ...config, model, textModel: model };
}

function resolveImageConfig(
    config: AiConfig,
    project: ComicDramaProject,
    overrides?: { size?: string; quality?: string; count?: string; background?: string; model?: string },
): AiConfig {
    const model = overrides?.model || project.imageModel || config.imageModel || config.model;
    return {
        ...config,
        model,
        imageModel: model,
        size: overrides?.size || project.imageSize || project.aspectRatio,
        quality: overrides?.quality || project.imageQuality || config.quality || "auto",
        count: overrides?.count || project.imageCount || "1",
        background: overrides?.background ?? project.imageBackground ?? "",
    };
}

function resolveVideoConfig(
    config: AiConfig,
    project: ComicDramaProject,
    overrides?: { durationSeconds?: string; size?: string; aspectRatio?: string; resolution?: string; videoMode?: string; model?: string },
): AiConfig {
    const model = overrides?.model || project.videoModel || config.videoModel || config.model;
    return {
        ...config,
        model,
        videoModel: model,
        size: overrides?.size || overrides?.aspectRatio || project.videoSize || project.aspectRatio,
        vquality: overrides?.resolution || project.resolution || config.vquality || "720",
        videoSeconds: overrides?.durationSeconds || project.defaultSeconds || config.videoSeconds || "6",
        videoMode: overrides?.videoMode || project.videoMode || config.videoMode || "frames",
    };
}

async function runTextPrompt(config: AiConfig, systemPrompt: string, userPrompt: string, signal?: AbortSignal) {
    let text = "";
    await requestImageQuestion(
        config,
        [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
        ],
        (delta) => {
            text += delta;
        },
        { signal },
    );
    return text.trim();
}

function extractJsonBlock(raw: string): unknown {
    const trimmed = raw.trim();
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced?.[1] || trimmed).trim();
    try {
        return JSON.parse(candidate);
    } catch {
        const startObj = candidate.indexOf("{");
        const startArr = candidate.indexOf("[");
        const start = startObj === -1 ? startArr : startArr === -1 ? startObj : Math.min(startObj, startArr);
        if (start === -1) throw new Error("模型返回结果不是有效 JSON，请重试或更换文本模型");
        const end = candidate[start] === "[" ? candidate.lastIndexOf("]") : candidate.lastIndexOf("}");
        if (end <= start) throw new Error("模型返回 JSON 不完整，请重试");
        return JSON.parse(candidate.slice(start, end + 1));
    }
}

export async function expandDramaScript(config: AiConfig, project: ComicDramaProject, idea: string, signal?: AbortSignal) {
    const textConfig = resolveTextConfig(config, project);
    const systemPrompt = [
        "你是资深 AI 漫剧与短视频编剧。请把用户的创意或小说片段扩写为结构清晰、可直接拆镜头的中文剧本。",
        "要求：按【场次】划分，写明时间、地点、出场人物、画面动作与简洁有力的人物对白/旁白，节奏紧凑有情绪钩子。",
        "直接输出剧本正文，不要额外解释。",
    ].join("\n");
    const userPrompt = [
        `项目名称：${project.title}`,
        `题材类型：${project.genre}`,
        `画面比例：${project.aspectRatio}`,
        `视觉风格：${project.visualStyle || "默认"}`,
        `用户创意/原文：\n${idea}`,
    ].join("\n\n");
    return runTextPrompt(textConfig, systemPrompt, userPrompt, signal);
}

export async function extractDramaAssets(config: AiConfig, project: ComicDramaProject, signal?: AbortSignal): Promise<ComicDramaAsset[]> {
    const textConfig = resolveTextConfig(config, project);
    const systemPrompt = [
        "你是 AI 漫剧美术设定总监。请从剧本中提取核心人物、场景和关键道具，并输出严格 JSON 数组。",
        "每个元素格式：",
        '{"kind":"character|scene|prop","name":"名称","description":"简明外观/环境/特征设定","prompt":"可直接用于 AI 生图的中文设定提示词"}',
        "设定提示词规则：",
        "- character：纯白背景角色三视图设定图（正面、侧面、背面），明确发型、五官、服饰、配色、画风；",
        "- scene：不含任何人物和剧情动作的空景概念设定图，明确空间结构、光线、天气、色调、画风；",
        "- prop：纯白背景道具多视角设定图，明确材质、造型、细节、画风。",
        "只输出 JSON 数组，不要输出任何额外文字。",
    ].join("\n");
    const userPrompt = [
        `题材类型：${project.genre}`,
        `全局画风：${project.visualStyle || "国漫电影级画质"}`,
        `剧本正文：\n${project.script}`,
    ].join("\n\n");
    const raw = await runTextPrompt(textConfig, systemPrompt, userPrompt, signal);
    const parsed = extractJsonBlock(raw);
    const list = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { assets?: unknown[] })?.assets) ? (parsed as { assets: unknown[] }).assets : [];
    const drafts: GeneratedAssetDraft[] = list
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
            const rawKind = String(item.kind || "character").toLowerCase();
            const kind: ComicDramaAssetKind = rawKind === "scene" || rawKind === "prop" ? rawKind : "character";
            return {
                kind,
                name: String(item.name || "").trim(),
                description: String(item.description || "").trim(),
                prompt: String(item.prompt || "").trim(),
            };
        })
        .filter((item) => item.name);
    if (!drafts.length) throw new Error("未能从剧本中提取出有效角色或场景资产");
    return drafts.map((draft) => ({
        id: nanoid(),
        kind: draft.kind,
        name: draft.name,
        description: draft.description,
        prompt: draft.prompt || buildDefaultAssetPrompt(draft.kind, draft.name, draft.description, project.visualStyle),
        status: "idle",
    }));
}

export async function splitScriptToShots(
    config: AiConfig,
    project: ComicDramaProject,
    options?: { hint?: string; targetCount?: number; signal?: AbortSignal },
): Promise<ComicDramaShot[]> {
    const textConfig = resolveTextConfig(config, project);
    const assetGuide = project.assets.length
        ? project.assets.map((asset) => `- ${asset.name}（${asset.kind === "character" ? "人物" : asset.kind === "scene" ? "场景" : "道具"}）：${asset.description || asset.prompt}`).join("\n")
        : "暂无预设资产";
    const systemPrompt = [
        "你是 AI 漫剧分镜导演。请根据剧本和视觉资产表，将剧本拆解为可直接生成分镜图与短视频的连续镜头清单，输出严格 JSON 数组。",
        "每个镜头元素格式：",
        '{"title":"简短镜头名","shotSize":"特写|近景|中景|全景|远景","cameraMove":"固定|缓慢推进|拉远|摇镜|跟拍|环绕","durationSeconds":"5","dialogue":"该镜头对白或旁白，没有则留空","visualDescription":"镜头画面与剧情说明","imagePrompt":"用于生成该镜头首帧画面的中文提示词（融入全局画风、景别、构图、人物服装表情、场景光影，不含字幕）","videoPrompt":"用于图生视频的中文动态提示词（描述镜头运动、人物动作表情变化、环境动态与氛围，延续首帧画面）","assetNames":["本镜头出现的资产名称，必须与给定资产表名称一致"]}',
        "要求：",
        "- 镜头连贯、叙事节奏紧凑，每个镜头时长建议 4-10 秒，与画面动作量匹配；",
        "- imagePrompt 聚焦静态首帧构图与细节，videoPrompt 聚焦动态运动与表演；",
        "- 只输出 JSON 数组，不要额外解释。",
    ].join("\n");
    const userPrompt = [
        `项目名称：${project.title}`,
        `题材类型：${project.genre}`,
        `画面比例：${project.aspectRatio}`,
        `默认单镜时长参考：${project.defaultSeconds} 秒`,
        `全局画风：${project.visualStyle || "电影级画质"}`,
        options?.targetCount ? `期望镜头数量：约 ${options.targetCount} 个` : "镜头数量：请按剧本内容合理拆分",
        options?.hint?.trim() ? `创作重点指示：${options.hint.trim()}` : "",
        `可用视觉资产列表：\n${assetGuide}`,
        `剧本正文：\n${project.script}`,
    ]
        .filter(Boolean)
        .join("\n\n");
    const raw = await runTextPrompt(textConfig, systemPrompt, userPrompt, options?.signal);
    const parsed = extractJsonBlock(raw);
    const list = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { shots?: unknown[] })?.shots) ? (parsed as { shots: unknown[] }).shots : [];
    const assetIdByName = new Map(project.assets.map((asset) => [asset.name.trim().toLowerCase(), asset.id]));
    const drafts: GeneratedShotDraft[] = list
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item, index) => ({
            title: String(item.title || `镜头 ${index + 1}`).trim(),
            shotSize: String(item.shotSize || "中景").trim(),
            cameraMove: String(item.cameraMove || "缓慢推进").trim(),
            durationSeconds: String(item.durationSeconds || project.defaultSeconds || "6").replace(/[^\d.]/g, "") || project.defaultSeconds || "6",
            dialogue: String(item.dialogue || "").trim(),
            visualDescription: String(item.visualDescription || "").trim(),
            imagePrompt: String(item.imagePrompt || "").trim(),
            videoPrompt: String(item.videoPrompt || "").trim(),
            assetNames: Array.isArray(item.assetNames) ? item.assetNames.map((name) => String(name || "").trim()).filter(Boolean) : [],
        }))
        .filter((item) => item.imagePrompt || item.videoPrompt || item.visualDescription);
    if (!drafts.length) throw new Error("未能拆出有效镜头，请检查剧本内容或更换文本模型");
    return drafts.map((draft, index) => {
        const matchedIds = Array.from(
            new Set(
                draft.assetNames
                    .map((name) => {
                        const exact = assetIdByName.get(name.toLowerCase());
                        if (exact) return exact;
                        return project.assets.find((asset) => asset.name.includes(name) || name.includes(asset.name))?.id;
                    })
                    .filter((id): id is string => Boolean(id)),
            ),
        );
        return {
            id: nanoid(),
            sequence: index + 1,
            title: draft.title,
            shotSize: draft.shotSize,
            cameraMove: draft.cameraMove,
            durationSeconds: draft.durationSeconds,
            dialogue: draft.dialogue,
            visualDescription: draft.visualDescription,
            imagePrompt: draft.imagePrompt || draft.visualDescription,
            videoPrompt: draft.videoPrompt || draft.visualDescription,
            assetIds: matchedIds,
            imageStatus: "idle",
            videoStatus: "idle",
        };
    });
}

export function buildDefaultAssetPrompt(kind: ComicDramaAssetKind, name: string, description: string, visualStyle: string) {
    const prefix =
        kind === "character"
            ? `${name}，角色三视图设定图（正面、侧面、背面全身站姿），纯白背景，无文字水印`
            : kind === "scene"
              ? `${name}，空景概念场景设定图，画面中不要出现任何人物`
              : `${name}，关键道具多视角设定图，纯白背景，展示清晰材质与结构细节`;
    return [prefix, description, visualStyle].filter(Boolean).join("，");
}

export async function generateDramaAssetImage(config: AiConfig, project: ComicDramaProject, asset: ComicDramaAsset, signal?: AbortSignal): Promise<UploadedImage> {
    const size = project.imageSize || (asset.kind === "scene" ? project.aspectRatio : "1:1");
    const imageConfig = resolveImageConfig(config, project, { size, count: "1" });
    const prompt = asset.prompt.trim() || buildDefaultAssetPrompt(asset.kind, asset.name, asset.description, project.visualStyle);
    const [first] = await requestGeneration(imageConfig, prompt, { signal });
    if (!first?.dataUrl) throw new Error("模型未返回图片结果");
    return persistGeneratedImage(first.dataUrl, { signal, name: `${project.title}-${asset.name}` });
}

async function resolveAssetReferences(assets: ComicDramaAsset[], assetIds: string[]): Promise<ReferenceImage[]> {
    const selected = assetIds
        .map((id) => assets.find((asset) => asset.id === id))
        .filter((asset): asset is ComicDramaAsset => Boolean(asset && (asset.storageKey || asset.imageUrl)));
    const resolved = await Promise.all(
        selected.map(async (asset) => {
            const url = await resolveImageUrl(asset.storageKey, asset.imageUrl || "");
            if (!url) return null;
            return {
                id: asset.id,
                name: `${asset.name}.png`,
                type: asset.mimeType || "image/png",
                dataUrl: url,
                url: asset.publicUrl || url,
                publicUrl: asset.publicUrl,
                storageKey: asset.storageKey,
            } as ReferenceImage;
        }),
    );
    return resolved.filter((item): item is ReferenceImage => Boolean(item));
}

export function collectShotAssetIds(project: ComicDramaProject, shot: ComicDramaShot) {
    const ids = new Set<string>(shot.assetIds);
    const combinedText = `${shot.imagePrompt || ""}\n${shot.videoPrompt || ""}`;
    for (const asset of project.assets) {
        const name = asset.name.trim();
        if (name && combinedText.includes(`@${name}`)) ids.add(asset.id);
    }
    return Array.from(ids);
}

export function composeShotImagePrompt(project: ComicDramaProject, shot: ComicDramaShot) {
    const boundAssets = collectShotAssetIds(project, shot)
        .map((id) => project.assets.find((asset) => asset.id === id))
        .filter((asset): asset is ComicDramaAsset => Boolean(asset));
    const assetHint = boundAssets.length ? `参考设定：${boundAssets.map((asset) => `${asset.name}${asset.description ? `（${asset.description}）` : ""}`).join("；")}` : "";
    const base = shot.imagePrompt.trim() || shot.visualDescription.trim();
    return [base, `景别：${shot.shotSize}`, assetHint, project.visualStyle ? `画风：${project.visualStyle}` : ""].filter(Boolean).join("。");
}

export function composeShotVideoPrompt(project: ComicDramaProject, shot: ComicDramaShot) {
    const base = shot.videoPrompt.trim() || shot.visualDescription.trim() || shot.imagePrompt.trim();
    const parts = [base];
    if (shot.cameraMove) parts.push(`运镜：${shot.cameraMove}`);
    if (shot.dialogue) parts.push(`画面口型与情绪配合对白：${shot.dialogue}`);
    if (project.visualStyle) parts.push(`保持风格一致：${project.visualStyle}`);
    return parts.filter(Boolean).join("。");
}

export async function generateShotKeyframeImage(config: AiConfig, project: ComicDramaProject, shot: ComicDramaShot, signal?: AbortSignal): Promise<UploadedImage[]> {
    const imageConfig = resolveImageConfig(config, project, {
        size: shot.imageSize || shot.aspectRatio || project.imageSize || project.aspectRatio,
        quality: shot.imageQuality || project.imageQuality,
        count: shot.imageCount || project.imageCount || "1",
        background: shot.imageBackground ?? project.imageBackground,
        model: shot.imageModel,
    });
    const prompt = composeShotImagePrompt(project, shot);
    if (!prompt.trim()) throw new Error("请先填写镜头画面提示词");
    const references = await resolveAssetReferences(project.assets, collectShotAssetIds(project, shot));
    const results = references.length ? await requestEdit(imageConfig, prompt, references, { signal }) : await requestGeneration(imageConfig, prompt, { signal });
    const valid = results.filter((item) => Boolean(item?.dataUrl));
    if (!valid.length) throw new Error("模型未返回分镜首帧图");
    const seq = String(shot.sequence).padStart(3, "0");
    return Promise.all(
        valid.map((item, idx) =>
            persistGeneratedImage(item.dataUrl, {
                signal,
                name: valid.length > 1 ? `${project.title}-${seq}-${shot.title}-${idx + 1}` : `${project.title}-${seq}-${shot.title}`,
            }),
        ),
    );
}

export async function generateShotVideo(
    config: AiConfig,
    project: ComicDramaProject,
    shot: ComicDramaShot,
    options?: { includeAssetRefs?: boolean; onTaskCreated?: (task: VideoGenerationTask) => void; signal?: AbortSignal },
): Promise<UploadedFile> {
    const videoConfig = resolveVideoConfig(config, project, {
        durationSeconds: shot.durationSeconds,
        size: shot.videoSize,
        aspectRatio: shot.aspectRatio,
        resolution: shot.resolution,
        videoMode: shot.videoMode,
        model: shot.videoModel,
    });
    const prompt = composeShotVideoPrompt(project, shot);
    if (!prompt.trim()) throw new Error("请先填写镜头视频提示词");
    const references: ReferenceImage[] = [];
    const seenRefKeys = new Set<string>();
    if (shot.image?.storageKey || shot.image?.url) {
        const keyframeUrl = await resolveImageUrl(shot.image.storageKey, shot.image.url || "");
        if (keyframeUrl) {
            seenRefKeys.add(shot.image.storageKey || keyframeUrl);
            references.push({
                id: `${shot.id}-keyframe`,
                name: `shot-${shot.sequence}-keyframe.png`,
                type: shot.image.mimeType || "image/png",
                dataUrl: keyframeUrl,
                url: shot.image.publicUrl || keyframeUrl,
                publicUrl: shot.image.publicUrl,
                storageKey: shot.image.storageKey,
            });
        }
    }
    const assetRefs = await resolveAssetReferences(project.assets, collectShotAssetIds(project, shot));
    for (const ref of assetRefs) {
        const key = ref.storageKey || ref.dataUrl;
        if (seenRefKeys.has(key)) continue;
        seenRefKeys.add(key);
        references.push(ref);
    }
    const task = await createVideoGenerationTask(videoConfig, prompt, references, { signal: options?.signal });
    options?.onTaskCreated?.(task);
    const result = await waitForVideoGenerationTask(videoConfig, task, { signal: options?.signal });
    return storeGeneratedVideo(result);
}

export async function resumeShotVideoTask(config: AiConfig, project: ComicDramaProject, shot: ComicDramaShot, signal?: AbortSignal): Promise<UploadedFile | null> {
    if (!shot.videoTask) return null;
    const videoConfig = resolveVideoConfig(config, project, {
        durationSeconds: shot.durationSeconds,
        size: shot.videoSize,
        aspectRatio: shot.aspectRatio,
        resolution: shot.resolution,
        videoMode: shot.videoMode,
        model: shot.videoModel,
    });
    const state = await pollVideoGenerationTask(videoConfig, shot.videoTask, { signal });
    if (state.status === "failed") throw new Error(state.error);
    if (state.status === "completed") return storeGeneratedVideo(state.result);
    const result = await waitForVideoGenerationTask(videoConfig, shot.videoTask, { signal });
    return storeGeneratedVideo(result);
}

export async function hydrateComicDramaProjectMedia(project: ComicDramaProject): Promise<ComicDramaProject> {
    const [assets, shots] = await Promise.all([
        Promise.all(
            project.assets.map(async (asset) => {
                if (!asset.storageKey) return asset;
                const url = await resolveImageUrl(asset.storageKey, asset.imageUrl || "");
                return url && url !== asset.imageUrl ? { ...asset, imageUrl: url } : asset;
            }),
        ),
        Promise.all(
            project.shots.map(async (shot) => {
                const hydrateImg = async (media?: ComicDramaShot["image"]) => {
                    if (!media) return media;
                    const url = media.storageKey ? await resolveImageUrl(media.storageKey, media.url) : media.url;
                    return url && url !== media.url ? { ...media, url } : media;
                };
                const hydrateVid = async (media?: ComicDramaShot["video"]) => {
                    if (!media) return media;
                    const url = media.storageKey ? await resolveMediaUrl(media.storageKey, media.url) : media.url;
                    return url && url !== media.url ? { ...media, url } : media;
                };
                const [image, video, imageHistory, videoHistory] = await Promise.all([
                    hydrateImg(shot.image),
                    hydrateVid(shot.video),
                    shot.imageHistory ? Promise.all(shot.imageHistory.map((item) => hydrateImg(item))) : undefined,
                    shot.videoHistory ? Promise.all(shot.videoHistory.map((item) => hydrateVid(item))) : undefined,
                ]);
                return {
                    ...shot,
                    ...(image ? { image } : {}),
                    ...(video ? { video } : {}),
                    ...(imageHistory ? { imageHistory: imageHistory.filter((item): item is NonNullable<typeof item> => Boolean(item)) } : {}),
                    ...(videoHistory ? { videoHistory: videoHistory.filter((item): item is NonNullable<typeof item> => Boolean(item)) } : {}),
                };
            }),
        ),
    ]);
    return { ...project, assets, shots };
}

export async function exportDramaVideosZip(project: ComicDramaProject) {
    const failed: string[] = [];
    const used = new Set<string>();
    const shots = [...project.shots].sort((a, b) => a.sequence - b.sequence).filter((shot) => Boolean(shot.video?.storageKey || shot.video?.url));
    const files: { name: string; data: Blob }[] = [];
    for (const shot of shots) {
        const label = `${String(shot.sequence).padStart(3, "0")}-${shot.title || `镜头${shot.sequence}`}`;
        try {
            let blob = shot.video?.storageKey ? await getMediaBlob(shot.video.storageKey) : null;
            if (!blob && shot.video?.url) {
                const response = await fetch(fetchableMediaUrl(shot.video.url));
                if (!response.ok) throw new Error(String(response.status));
                blob = await response.blob();
            }
            if (!blob || !blob.size) throw new Error("视频文件不可用");
            const mimeType = blob.type.startsWith("video/") ? blob.type : shot.video?.mimeType || "video/mp4";
            const ext = fileExtension(mimeType, shot.video?.storageKey || "");
            const base = safeFileName(label);
            let name = `${base}.${ext}`;
            for (let i = 2; used.has(name); i += 1) name = `${base}-${i}.${ext}`;
            used.add(name);
            files.push({ name, data: blob });
        } catch {
            failed.push(label);
        }
    }
    if (files.length) {
        saveAs(await createZip(files), `${safeFileName(project.title || "漫剧成片")}-videos.zip`);
    }
    return { exported: files.length, failed };
}

export function buildCanvasFromDramaProject(project: ComicDramaProject): { title: string; nodes: CanvasNodeData[]; connections: CanvasConnection[] } {
    const nodes: CanvasNodeData[] = [];
    const connections: CanvasConnection[] = [];
    const assetNodeIdById = new Map<string, string>();
    const assetStartX = 80;
    const assetStartY = 80;
    const assetGapX = 360;

    project.assets.forEach((asset, index) => {
        if (!asset.storageKey && !asset.imageUrl) return;
        const size = fitNodeSize(asset.width || 1024, asset.height || 1024, 300);
        const node = createCanvasNode(
            CanvasNodeType.Image,
            { x: assetStartX + index * assetGapX + size.width / 2, y: assetStartY + size.height / 2 },
            imageMetadata({
                url: asset.imageUrl || "",
                storageKey: asset.storageKey,
                publicUrl: asset.publicUrl,
                width: asset.width || 1024,
                height: asset.height || 1024,
                bytes: 0,
                mimeType: asset.mimeType || "image/png",
            }),
        );
        node.title = asset.name;
        node.width = size.width;
        node.height = size.height;
        node.metadata = { ...node.metadata, prompt: asset.prompt };
        nodes.push(node);
        assetNodeIdById.set(asset.id, node.id);
    });

    const shotBaseY = nodes.length ? 520 : 80;
    const rowGap = 460;
    const sortedShots = [...project.shots].sort((a, b) => a.sequence - b.sequence);

    sortedShots.forEach((shot, index) => {
        const rowY = shotBaseY + index * rowGap;
        const seq = String(shot.sequence).padStart(3, "0");

        const promptText = [
            `【镜头 ${seq} · ${shot.title}】${shot.shotSize} / ${shot.cameraMove} / ${shot.durationSeconds}s`,
            shot.dialogue ? `对白：${shot.dialogue}` : "",
            shot.imagePrompt ? `首帧提示词：${shot.imagePrompt}` : "",
            shot.videoPrompt ? `视频提示词：${shot.videoPrompt}` : "",
        ]
            .filter(Boolean)
            .join("\n");

        const textNode = createCanvasNode(CanvasNodeType.Text, { x: 240, y: rowY + 140 }, { content: promptText, status: "success" });
        textNode.title = `${seq} ${shot.title}`;
        textNode.width = 320;
        textNode.height = 240;
        nodes.push(textNode);

        let keyframeNodeId: string | null = null;
        if (shot.image?.storageKey || shot.image?.url) {
            const imgSize = fitNodeSize(shot.image.width || 1024, shot.image.height || 1024, 340);
            const imageNode = createCanvasNode(
                CanvasNodeType.Image,
                { x: 640 + imgSize.width / 2, y: rowY + imgSize.height / 2 },
                imageMetadata({
                    url: shot.image.url,
                    storageKey: shot.image.storageKey,
                    publicUrl: shot.image.publicUrl,
                    width: shot.image.width || 1024,
                    height: shot.image.height || 1024,
                    bytes: 0,
                    mimeType: shot.image.mimeType || "image/png",
                }),
            );
            imageNode.title = `${seq}-${shot.title}-首帧`;
            imageNode.width = imgSize.width;
            imageNode.height = imgSize.height;
            imageNode.metadata = { ...imageNode.metadata, prompt: composeShotImagePrompt(project, shot), shotSequence: seq };
            nodes.push(imageNode);
            keyframeNodeId = imageNode.id;

            connections.push({ id: nanoid(), fromNodeId: textNode.id, toNodeId: imageNode.id });
            shot.assetIds.forEach((assetId) => {
                const assetNodeId = assetNodeIdById.get(assetId);
                if (assetNodeId) connections.push({ id: nanoid(), fromNodeId: assetNodeId, toNodeId: imageNode.id });
            });
        }

        const defaultVideoBox = nodeSizeFromRatio(project.aspectRatio, MEDIA_NODE_DISPLAY_EDGE, MEDIA_NODE_DISPLAY_EDGE);
        const vSize = shot.video?.width && shot.video?.height ? videoNodeSize(shot.video.width, shot.video.height, MEDIA_NODE_DISPLAY_EDGE) : defaultVideoBox;
        const videoNode = createCanvasNode(
            CanvasNodeType.Video,
            { x: 1120 + vSize.width / 2, y: rowY + vSize.height / 2 },
            shot.video?.storageKey || shot.video?.url
                ? {
                      ...videoMetadata({
                          url: shot.video.url,
                          storageKey: shot.video.storageKey || "",
                          bytes: 0,
                          mimeType: shot.video.mimeType || "video/mp4",
                          width: shot.video.width,
                          height: shot.video.height,
                          durationMs: shot.video.durationMs,
                      }),
                      prompt: composeShotVideoPrompt(project, shot),
                      shotSequence: seq,
                      seconds: shot.durationSeconds,
                      size: project.aspectRatio,
                      vquality: project.resolution,
                  }
                : {
                      status: "idle",
                      prompt: composeShotVideoPrompt(project, shot),
                      shotSequence: seq,
                      seconds: shot.durationSeconds,
                      size: project.aspectRatio,
                      vquality: project.resolution,
                  },
        );
        videoNode.title = `${seq}-${shot.title}`;
        videoNode.width = vSize.width;
        videoNode.height = vSize.height;
        nodes.push(videoNode);

        if (keyframeNodeId) {
            connections.push({ id: nanoid(), fromNodeId: keyframeNodeId, toNodeId: videoNode.id });
        } else {
            connections.push({ id: nanoid(), fromNodeId: textNode.id, toNodeId: videoNode.id });
        }
    });

    return {
        title: `${project.title || "漫剧"} · 画布分镜`,
        nodes,
        connections,
    };
}
