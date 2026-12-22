import { create } from "zustand";
import { persist, type StorageValue } from "zustand/middleware";
import { nanoid } from "nanoid";

import { createProtectedStorage, localForageStorage } from "@/lib/localforage-storage";
import type {
    VideoReverseAssetDraft,
    VideoReverseShot,
    VideoReverseTransport,
} from "@/services/api/video-reverse";
import type { ComicDramaAssetKind, ComicDramaShot, StoryboardPreset } from "@/stores/use-comic-drama-store";

export type VideoReverseStatus = "idle" | "analyzing" | "success" | "error";

export type VideoReverseImageMedia = {
    url: string;
    storageKey?: string;
    width?: number;
    height?: number;
    mimeType?: string;
};

export type VideoReverseSourceMedia = {
    url: string;
    storageKey?: string;
    publicUrl?: string;
    localFilePath?: string;
    cacheFileName?: string;
    fileName?: string;
    mimeType?: string;
    bytes?: number;
    width?: number;
    height?: number;
    durationMs?: number;
};

/** 全剧共享角色 / 场景 / 道具资产（支持「旧 → 新」替换定制） */
export type VideoReverseAsset = {
    id: string;
    kind: ComicDramaAssetKind;
    name: string;
    description: string;
    prompt: string;
    voiceDescription?: string;
    sourceImage?: VideoReverseImageMedia;
    episodeIds?: string[];
    targetName?: string;
    targetPrompt?: string;
    targetImage?: VideoReverseImageMedia;
    targetStatus?: "idle" | "loading" | "success" | "error";
    targetError?: string;
};

export type VideoReverseEpisode = {
    id: string;
    number: number;
    title: string;
    synopsis: string;
    script?: string;
    customPrompt: string;
    status: VideoReverseStatus;
    stageText?: string;
    error?: string;
    video: VideoReverseSourceMedia;
    shots: VideoReverseShot[];
    storyboardShots?: ComicDramaShot[];
    storyboardMaxSeconds?: number;
    rawText?: string;
    createdAt: string;
    updatedAt: string;
};

export type VideoReverseProject = {
    id: string;
    title: string;
    genre: string;
    visualStyle: string;
    synopsis: string;
    model: string;
    imageModel: string;
    imageSize: string;
    videoModel?: string;
    videoResolution?: string;
    videoMode?: "reference" | "frames";
    storyboardMaxSeconds?: number;
    storyboardPreset?: StoryboardPreset;
    transport: VideoReverseTransport;
    activeEpisodeId?: string;
    episodes: VideoReverseEpisode[];
    assets: VideoReverseAsset[];
    createdAt: string;
    updatedAt: string;
};

type VideoReverseStore = {
    hydrated: boolean;
    projects: VideoReverseProject[];
    activeProjectId: string | null;
    preferredModel: string;
    preferredImageModel: string;
    preferredTransport: VideoReverseTransport;
    createProject: (input?: {
        title?: string;
        genre?: string;
        visualStyle?: string;
        synopsis?: string;
        model?: string;
        imageModel?: string;
        transport?: VideoReverseTransport;
        episodes?: VideoReverseEpisode[];
        assets?: VideoReverseAsset[];
    }) => string;
    setActiveProjectId: (id: string | null) => void;
    setPreferredModel: (model: string) => void;
    setPreferredImageModel: (model: string) => void;
    setPreferredTransport: (transport: VideoReverseTransport) => void;
    updateProject: (id: string, patch: Partial<Omit<VideoReverseProject, "id" | "createdAt">>) => void;
    mutateProject: (id: string, updater: (project: VideoReverseProject) => VideoReverseProject) => void;
    deleteProject: (id: string) => void;
};

export const VIDEO_REVERSE_STORE_KEY = "infinite-canvas:video_reverse_projects";
type PersistedVideoReverseState = Pick<
    VideoReverseStore,
    "projects" | "activeProjectId" | "preferredModel" | "preferredImageModel" | "preferredTransport"
>;

const videoReverseStorage = createProtectedStorage<VideoReverseStore>(VIDEO_REVERSE_STORE_KEY, {
    hydrate: (value) => {
        if (!Array.isArray(value.state.projects)) throw new Error("视频反推本地数据格式错误，已阻止覆盖");
        return value;
    },
    write: async (name, value) => {
        await localForageStorage.setItem(name, JSON.stringify(value));
    },
});

export const flushVideoReverseStorage = () => videoReverseStorage.flush();
export const isVideoReverseStorageReady = () => videoReverseStorage.isReady();

export function formatReverseEpisodeLabel(number: number) {
    return `第 ${Math.max(1, Math.floor(number))} 集`;
}

export function inferDramaTitleFromFileName(fileName?: string) {
    const stem = (fileName || "").replace(/\.[^.]+$/, "").trim();
    if (!stem) return "未命名短剧反推";
    const stripped = stem
        .replace(/(?:[_\-\s.]*(?:ep|e|第)?\s*\d{1,4}\s*集?)$/i, "")
        .trim();
    return stripped || stem;
}

export function sortVideoFilesNaturally(files: File[]) {
    return [...files].sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" }));
}

export function createReverseEpisode(
    number: number,
    video: VideoReverseSourceMedia,
    patch?: Partial<Pick<VideoReverseEpisode, "id" | "title" | "customPrompt" | "synopsis">>,
): VideoReverseEpisode {
    const now = new Date().toISOString();
    return {
        id: patch?.id || nanoid(),
        number,
        title: patch?.title?.trim() || formatReverseEpisodeLabel(number),
        synopsis: patch?.synopsis || "",
        customPrompt: patch?.customPrompt || "",
        status: "idle",
        video,
        shots: [],
        createdAt: now,
        updatedAt: now,
    };
}

export function reindexReverseEpisodes(episodes: VideoReverseEpisode[]): VideoReverseEpisode[] {
    return episodes.map((ep, index) => ({ ...ep, number: index + 1 }));
}

export function getActiveReverseEpisode(project: VideoReverseProject): VideoReverseEpisode | null {
    if (!project.episodes.length) return null;
    return project.episodes.find((ep) => ep.id === project.activeEpisodeId) || project.episodes[0];
}

/** 合并新反推出的角色/场景/道具到全剧共享资产库，保留用户已定制的新名称与新设定图。 */
export function mergeReverseAssets(
    existing: VideoReverseAsset[],
    drafts: VideoReverseAssetDraft[],
    episodeId?: string,
): VideoReverseAsset[] {
    const next = existing.map((item) => ({ ...item, episodeIds: item.episodeIds ? [...item.episodeIds] : undefined }));
    const indexByKey = new Map<string, number>();
    next.forEach((item, idx) => {
        indexByKey.set(`${item.kind}:${item.name.trim().toLowerCase()}`, idx);
    });

    drafts.forEach((draft) => {
        const name = draft.name.trim();
        if (!name) return;
        const key = `${draft.kind}:${name.toLowerCase()}`;
        const foundIdx = indexByKey.get(key);
        if (foundIdx !== undefined) {
            const cur = next[foundIdx];
            const epSet = new Set(cur.episodeIds || []);
            if (episodeId) epSet.add(episodeId);
            next[foundIdx] = {
                ...cur,
                description: cur.description || draft.description,
                prompt: cur.prompt || draft.prompt,
                voiceDescription: cur.voiceDescription || draft.voiceDescription,
                episodeIds: epSet.size ? Array.from(epSet) : cur.episodeIds,
            };
        } else {
            indexByKey.set(key, next.length);
            next.push({
                id: nanoid(),
                kind: draft.kind,
                name,
                description: draft.description,
                prompt: draft.prompt,
                voiceDescription: draft.voiceDescription,
                episodeIds: episodeId ? [episodeId] : undefined,
                targetStatus: "idle",
            });
        }
    });

    return next;
}

function normalizeProjectAfterPersist(project: VideoReverseProject, resetAnalyzingAsError = false): VideoReverseProject {
    return {
        ...project,
        episodes: project.episodes.map((ep) => ({
            ...ep,
            ...(ep.status === "analyzing"
                ? {
                      status: resetAnalyzingAsError ? ("error" as const) : ("idle" as const),
                      stageText: undefined,
                      ...(resetAnalyzingAsError ? { error: "页面刷新后分析已中断，请重新开始" } : {}),
                  }
                : {}),
            ...(ep.storyboardShots?.length
                ? {
                      storyboardShots: ep.storyboardShots.map((s) =>
                          s.videoStatus === "loading" ? { ...s, videoStatus: "idle" as const } : s,
                      ),
                  }
                : {}),
        })),
        assets: project.assets.map((asset) =>
            asset.targetStatus === "loading" ? { ...asset, targetStatus: "idle" } : asset,
        ),
    };
}

export const useVideoReverseStore = create<VideoReverseStore>()(
    persist(
        (set) => ({
            hydrated: false,
            projects: [],
            activeProjectId: null,
            preferredModel: "",
            preferredImageModel: "",
            preferredTransport: "auto",
            createProject: (input) => {
                videoReverseStorage.requireReady();
                const now = new Date().toISOString();
                const id = nanoid();
                const episodes = input?.episodes ? reindexReverseEpisodes(input.episodes) : [];
                const project: VideoReverseProject = {
                    id,
                    title: input?.title?.trim() || "未命名短剧反推",
                    genre: input?.genre || "短剧",
                    visualStyle: input?.visualStyle || "",
                    synopsis: input?.synopsis || "",
                    model: input?.model || "",
                    imageModel: input?.imageModel || "",
                    imageSize: "1:1",
                    videoModel: "",
                    videoResolution: "720",
                    videoMode: "reference",
                    storyboardMaxSeconds: 15,
                    transport: input?.transport || "auto",
                    activeEpisodeId: episodes[0]?.id,
                    episodes,
                    assets: input?.assets || [],
                    createdAt: now,
                    updatedAt: now,
                };
                set((state) => ({
                    projects: [project, ...state.projects],
                    activeProjectId: id,
                }));
                return id;
            },
            setActiveProjectId: (id) => set({ activeProjectId: id }),
            setPreferredModel: (preferredModel) => set({ preferredModel }),
            setPreferredImageModel: (preferredImageModel) => set({ preferredImageModel }),
            setPreferredTransport: (preferredTransport) => set({ preferredTransport }),
            updateProject: (id, patch) => {
                videoReverseStorage.requireReady();
                const now = new Date().toISOString();
                set((state) => ({
                    projects: state.projects.map((item) =>
                        item.id === id ? { ...item, ...patch, updatedAt: now } : item,
                    ),
                }));
            },
            mutateProject: (id, updater) => {
                videoReverseStorage.requireReady();
                const now = new Date().toISOString();
                set((state) => ({
                    projects: state.projects.map((item) =>
                        item.id === id ? { ...updater(item), updatedAt: now } : item,
                    ),
                }));
            },
            deleteProject: (id) => {
                videoReverseStorage.requireReady();
                set((state) => {
                    const next = state.projects.filter((item) => item.id !== id);
                    return {
                        projects: next,
                        activeProjectId: state.activeProjectId === id ? next[0]?.id || null : state.activeProjectId,
                    };
                });
            },
        }),
        {
            name: VIDEO_REVERSE_STORE_KEY,
            storage: videoReverseStorage.storage,
            partialize: (state) => {
                const persisted: PersistedVideoReverseState = {
                    projects: state.projects.map((p) => normalizeProjectAfterPersist(p, false)),
                    activeProjectId: state.activeProjectId,
                    preferredModel: state.preferredModel,
                    preferredImageModel: state.preferredImageModel,
                    preferredTransport: state.preferredTransport,
                };
                return persisted as StorageValue<VideoReverseStore>["state"];
            },
            onRehydrateStorage: (state) => {
                videoReverseStorage.beginHydration();
                if (state.hydrated) useVideoReverseStore.setState({ hydrated: false });
                return (_state, error) => {
                    if (error) return videoReverseStorage.finishHydration(error);
                    useVideoReverseStore.setState((current) => ({
                        hydrated: true,
                        projects: current.projects.map((p) => normalizeProjectAfterPersist(p, true)),
                        activeProjectId:
                            current.activeProjectId && current.projects.some((item) => item.id === current.activeProjectId)
                                ? current.activeProjectId
                                : current.projects[0]?.id || null,
                    }));
                    videoReverseStorage.finishHydration();
                };
            },
        },
    ),
);
