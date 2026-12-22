import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { App } from "antd";
import { resolveMediaUrl } from "@/services/file-storage";
import { resolveImageUrl } from "@/services/image-storage";
import { useAssetStore, type Asset } from "@/stores/use-asset-store";
import { getProjectEpisodes, useComicDramaStore, type ComicDramaImageMedia, type ComicDramaProject, type ComicDramaShot } from "@/stores/use-comic-drama-store";

export const CanvasDramaAssets = createContext<Asset[] | undefined>(undefined);
export const canvasAssetSources = ["本剧素材", "分镜脚本", "我的素材"];
export const dramaAssetKinds = { character: "人物", scene: "场景", prop: "道具" };

export function shotScript(shot: ComicDramaShot) {
    if (shot.videoPrompt.trim()) return shot.videoPrompt;
    const visual = shot.visualDescription.trim() || shot.imagePrompt.trim();
    return [visual, shot.dialogue.trim() && `对白：${shot.dialogue}`].filter(Boolean).join("\n");
}

// 只为画布生成素材视图，保留原始存储键，不向「我的素材」写副本。
async function readDramaAssets(project: ComicDramaProject) {
    const items: Asset[] = [];
    const base = (id: string, title: string, tags: string[]) => ({
        id: `drama:${project.id}:${id}`, title, tags, coverUrl: "", createdAt: project.createdAt, updatedAt: project.updatedAt,
    });
    const addImage = (id: string, title: string, tags: string[], image: ComicDramaImageMedia) => {
        items.push({
            ...base(id, title, tags), kind: "image", metadata: { dramaAssetId: id },
            data: { dataUrl: image.url || image.publicUrl || "", storageKey: image.storageKey, width: image.width || 0, height: image.height || 0, mimeType: image.mimeType || "image/png", bytes: 0 },
        });
    };
    for (const asset of project.assets) {
        const kind = dramaAssetKinds[asset.kind];
        const title = asset.name || kind;
        if (asset.storageKey || asset.imageUrl) {
            addImage(asset.id, title, [kind], { ...asset, url: asset.imageUrl || "" });
        } else {
            items.push({
                ...base(asset.id, title, [kind]), kind: "text", note: asset.description,
                metadata: { dramaProjectId: project.id, dramaAssetId: asset.id },
                data: { content: asset.prompt || asset.description || title },
            });
        }
        asset.referenceImages?.forEach((ref, index) => {
            if ((ref.storageKey || ref.dataUrl) === (asset.storageKey || asset.imageUrl)) return;
            addImage(`${asset.id}:ref:${ref.id}`, `${title} · 参考图 ${index + 1}`, [kind, "参考图"], { ...ref, url: ref.dataUrl, mimeType: ref.type });
        });
    }
    const withImages = new Set(project.assets.filter((item) => item.storageKey || item.imageUrl).map((item) => item.id));
    for (const episode of getProjectEpisodes(project)) {
        for (const shot of episode.shots) {
            const title = `第${episode.number}集 · 镜${shot.sequence} ${shot.title}`;
            const id = `${episode.id}:${shot.id}`;
            const content = shotScript(shot);
            if (content) {
                items.push({
                    ...base(`${id}:script`, title, [`${shot.durationSeconds}秒`]),
                    kind: "text", group: `第${episode.number}集`, data: { content },
                    metadata: {
                        dramaProjectId: project.id, episodeId: episode.id, shotId: shot.id,
                        referenceIds: shot.includeAssetRefs === false ? [] : shot.assetIds.filter((id) => withImages.has(id)),
                    },
                });
            }
            if (shot.image) addImage(`${id}:frame`, title, [shot.usePrevLastFrame ? "尾帧" : "分镜图"], shot.image);
            if (shot.video) {
                const { url, storageKey, width, height, mimeType } = shot.video;
                items.push({ ...base(`${id}:video`, title, ["视频"]), kind: "video", data: { url, storageKey, width: width || 0, height: height || 0, mimeType: mimeType || "video/mp4", bytes: 0 } });
            }
        }
    }
    await Promise.all(items.map(async (item) => {
        if (item.kind === "image") item.coverUrl = item.data.dataUrl = await resolveImageUrl(item.data.storageKey, item.data.dataUrl);
        if (item.kind === "video") item.data.url = await resolveMediaUrl(item.data.storageKey, item.data.url);
    }));
    return items;
}

export function useCanvasDramaAssets(canvasId: string) {
    const { message } = App.useApp();
    const project = useComicDramaStore((state) => state.projects.find((p) => p.canvasProjectId === canvasId));
    const [result, setResult] = useState<{ id: string; items: Asset[] }>();
    useEffect(() => {
        if (!project) return;
        let current = true;
        readDramaAssets(project).then(
            (items) => { if (current) setResult({ id: project.id, items }); },
            () => { if (current) message.error("本剧素材读取失败，请重新打开画布"); },
        );
        return () => { current = false; };
    }, [project, message]);
    if (!project) return undefined;
    return result?.id === project.id ? result.items : [];
}

export function useCanvasAssetSource(defaultTab = "本剧素材") {
    const dramaAssets = useContext(CanvasDramaAssets);
    const library = useAssetStore((s) => s.assets);
    const [source, setSource] = useState(defaultTab);
    const inDrama = !!dramaAssets && source !== "我的素材";
    const scripts = inDrama && source === "分镜脚本";
    const assets = useMemo(
        () => inDrama ? dramaAssets.filter((item) => Boolean(item.metadata?.shotId) === scripts) : library,
        [dramaAssets, inDrama, scripts, library],
    );
    const episodes = useMemo(() => {
        if (!scripts) return [];
        const names = new Set(assets.flatMap((item) => item.group ? [item.group] : []));
        return Array.from(names, (value) => ({ value, label: value }));
    }, [assets, scripts]);
    return { assets, inDrama, scripts, episodes, source: dramaAssets ? source : undefined, setSource };
}
