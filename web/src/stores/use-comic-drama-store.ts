import { create } from "zustand";
import { persist, type StorageValue } from "zustand/middleware";
import { nanoid } from "nanoid";

import { createProtectedStorage, localForageStorage } from "@/lib/localforage-storage";
import type { ReferenceImage } from "@/types/image";
import type { VideoGenerationTask } from "@/services/api/video";

export type ComicDramaAspectRatio = "9:16" | "16:9" | "1:1";
export type ComicDramaAssetKind = "character" | "scene" | "prop";
export type ComicDramaMediaStatus = "idle" | "loading" | "success" | "error";

export type ComicDramaAssetVoiceMode = "text" | "audio";

export type ComicDramaAsset = {
    id: string;
    kind: ComicDramaAssetKind;
    name: string;
    description: string;
    prompt: string;
    episodeIds?: string[];
    referenceImages?: ReferenceImage[];
    voiceMode?: ComicDramaAssetVoiceMode;
    voiceDescription?: string;
    voiceAudioUrl?: string;
    voiceAudioStorageKey?: string;
    voiceAudioMimeType?: string;
    voiceAudioName?: string;
    status: ComicDramaMediaStatus;
    error?: string;
    imageUrl?: string;
    storageKey?: string;
    publicUrl?: string;
    width?: number;
    height?: number;
    mimeType?: string;
};

export type ComicDramaImageMedia = {
    tailFrame?: boolean;
    id?: string;
    createdAt?: string;
    url: string;
    storageKey?: string;
    publicUrl?: string;
    width?: number;
    height?: number;
    mimeType?: string;
};

export type ComicDramaVideoMedia = {
    id?: string;
    createdAt?: string;
    url: string;
    storageKey?: string;
    width?: number;
    height?: number;
    mimeType?: string;
    durationMs?: number;
};

export type ComicDramaSourceVideoRef = {
    url: string;
    storageKey?: string;
    startSeconds?: number;
    endSeconds?: number;
    estimated?: boolean;
    label?: string;
};

export type ComicDramaShot = {
    id: string;
    sequence: number;
    title: string;
    shotSize: string;
    cameraMove: string;
    durationSeconds: string;
    aspectRatio?: ComicDramaAspectRatio;
    resolution?: string;
    imageSize?: string;
    imageQuality?: string;
    imageCount?: string;
    imageBackground?: string;
    videoSize?: string;
    videoMode?: string;
    imageModel?: string;
    videoModel?: string;
    dialogue: string;
    visualDescription: string;
    imagePrompt: string;
    videoPrompt: string;
    assetIds: string[];
    includeAssetRefs?: boolean;
    usePrevLastFrame?: boolean;
    imageStatus: ComicDramaMediaStatus;
    imageError?: string;
    image?: ComicDramaImageMedia;
    imageHistory?: ComicDramaImageMedia[];
    videoStatus: ComicDramaMediaStatus;
    videoError?: string;
    video?: ComicDramaVideoMedia;
    videoHistory?: ComicDramaVideoMedia[];
    videoTask?: VideoGenerationTask;
    sourceVideo?: ComicDramaSourceVideoRef;
};

export type DramaWritingMessage = {
    threadId: string;
    turnId: string;
    itemId: string;
    role: "user" | "assistant";
    text: string;
    context?: string;
    files?: string[];
    images?: { storageKey: string }[];
    target?: "storySetting" | "outline" | "script";
};

export type ComicDramaEpisode = {
    writingMessages?: DramaWritingMessage[];
    id: string;
    number: number;
    title: string;
    script: string;
    shots: ComicDramaShot[];
    sourceVideo?: ComicDramaSourceVideoRef;
    createdAt: string;
    updatedAt: string;
};

export const STORYBOARD_PRESET_OPTIONS = [
    { value: "commercial" as const, label: "商业级", tooltip: "按商业广告画质和多段硬切拆镜" },
    { value: "quiet" as const, label: "安静指令", tooltip: "文武分镜分别编排，保留原文对白，按三档字数安排时长" },
];
export type StoryboardPreset = (typeof STORYBOARD_PRESET_OPTIONS)[number]["value"];

export type ComicDramaProject = {
    id: string;
    title: string;
    canvasProjectId?: string;
    lastStage?: "script" | "assets" | "episodes" | "shots";
    scriptSection?: "storySetting" | "outline" | "script" | "novelSource";
    storySetting?: string;
    outline?: string;
    novelSource?: string;
    storyboardPreset?: StoryboardPreset;
    episodeCode?: string;
    activeEpisodeId?: string;
    episodes?: ComicDramaEpisode[];
    genre: string;
    aspectRatio: ComicDramaAspectRatio;
    visualStyle: string;
    defaultSeconds: string;
    resolution: string;
    imageSize?: string;
    imageQuality?: string;
    imageCount?: string;
    imageBackground?: string;
    videoSize?: string;
    videoMode?: string;
    textModel: string;
    imageModel: string;
    videoModel: string;
    script: string;
    assets: ComicDramaAsset[];
    shots: ComicDramaShot[];
    createdAt: string;
    updatedAt: string;
};

type ComicDramaStore = {
    hydrated: boolean;
    projects: ComicDramaProject[];
    activeProjectId: string | null;
    createProject: (patch?: Partial<Pick<ComicDramaProject, "title" | "genre" | "aspectRatio" | "visualStyle" | "script" | "lastStage">>) => string;
    setActiveProjectId: (id: string | null) => void;
    updateProject: (id: string, patch: Partial<Omit<ComicDramaProject, "id" | "createdAt">>) => void;
    mutateProject: (id: string, updater: (project: ComicDramaProject) => ComicDramaProject) => void;
    deleteProject: (id: string) => void;
};

export const COMIC_DRAMA_STORE_KEY = "infinite-canvas:comic_drama_store";
type PersistedComicDramaState = Pick<ComicDramaStore, "projects" | "activeProjectId">;

const comicDramaStorage = createProtectedStorage<ComicDramaStore>(COMIC_DRAMA_STORE_KEY, {
    hydrate: (value) => {
        if (!Array.isArray(value.state.projects)) throw new Error("漫剧工作台本地数据格式错误，已阻止覆盖");
        // 生图请求无法跨刷新恢复，保留原图并允许重新生成。
        for (const project of value.state.projects) {
            for (const episode of getProjectEpisodes(project)) {
                for (const shot of episode.shots) {
                    if (shot.imageStatus === "loading") shot.imageStatus = shot.image || shot.imageHistory?.length ? "success" : "idle";
                }
            }
            project.shots = getActiveEpisode(project).shots;
            for (const asset of project.assets) {
                if (asset.status === "loading") asset.status = asset.imageUrl ? "success" : "idle";
            }
        }
        return value;
    },
    write: async (name, value) => {
        await localForageStorage.setItem(name, JSON.stringify(value));
    },
});

export const flushComicDramaStorage = () => comicDramaStorage.flush();
export const isComicDramaStorageReady = () => comicDramaStorage.isReady();

export const VISUAL_STYLE_PRESETS = [
    { label: "国漫厚涂", value: "国漫电影级厚涂质感，精细光影，人物面部清晰统一，高细节背景" },
    { label: "日漫赛璐璐", value: "高质量日系动漫赛璐璐风格，干净线条，电影感打光，柔和景深" },
    { label: "写实短剧", value: "电影级真人写实短剧画面，35mm 镜头质感，自然肤质与真实光影" },
    { label: "3D 国风动画", value: "3D 国风番剧渲染，虚幻引擎电影光影，细腻材质与体积雾" },
    { label: "古风水墨", value: "东方古风水墨工笔融合电影光影，雅致留白，飘逸衣袂" },
    { label: "赛博霓虹", value: "赛博朋克科幻动画风格，霓虹反射，冷暖强对比光影" },
] as const;

export const GENRE_OPTIONS = ["漫剧", "真人短剧", "国风动画", "悬疑反转", "科幻冒险", "广告故事"] as const;

const CN_NUMS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

export function formatEpisodeCode(number: number) {
    return `EP${String(Math.max(1, Math.floor(number))).padStart(2, "0")}`;
}

export function formatEpisodeDefaultTitle(number: number) {
    const n = Math.max(1, Math.floor(number));
    if (n <= 10) return `第${CN_NUMS[n]}集`;
    return `第 ${n} 集`;
}

export function createEmptyAsset(kind: ComicDramaAssetKind = "character"): ComicDramaAsset {
    return {
        id: nanoid(),
        kind,
        name: kind === "character" ? "新角色" : kind === "scene" ? "新场景" : "新道具",
        description: "",
        prompt: "",
        status: "idle",
    };
}

export function createEmptyShot(sequence: number, defaultSeconds = "6"): ComicDramaShot {
    return {
        id: nanoid(),
        sequence,
        title: `镜头 ${sequence}`,
        shotSize: "中景",
        cameraMove: "缓慢推进",
        durationSeconds: defaultSeconds,
        dialogue: "",
        visualDescription: "",
        imagePrompt: "",
        videoPrompt: "",
        assetIds: [],
        includeAssetRefs: true,
        imageStatus: "idle",
        videoStatus: "idle",
    };
}

export function reindexShots(shots: ComicDramaShot[]): ComicDramaShot[] {
    return shots.map((shot, index) => ({ ...shot, sequence: index + 1 }));
}

export function createEmptyEpisode(
    number: number,
    defaultSeconds = "6",
    patch?: Partial<Pick<ComicDramaEpisode, "id" | "title" | "script" | "shots">>,
): ComicDramaEpisode {
    const now = new Date().toISOString();
    return {
        id: patch?.id || nanoid(),
        number,
        title: patch?.title?.trim() || formatEpisodeDefaultTitle(number),
        script: patch?.script ?? "",
        shots: patch?.shots ?? [createEmptyShot(1, defaultSeconds)],
        createdAt: now,
        updatedAt: now,
    };
}

export function reindexEpisodes(episodes: ComicDramaEpisode[]): ComicDramaEpisode[] {
    return episodes.map((ep, index) => ({ ...ep, number: index + 1 }));
}

export function getProjectEpisodes(project: ComicDramaProject): ComicDramaEpisode[] {
    if (project.episodes && project.episodes.length > 0) return project.episodes;
    return [
        {
            id: project.activeEpisodeId || `ep-${project.id}-1`,
            number: 1,
            title: formatEpisodeDefaultTitle(1),
            script: project.script || "",
            shots: project.shots || [],
            createdAt: project.createdAt,
            updatedAt: project.updatedAt,
        },
    ];
}

export function getActiveEpisode(project: ComicDramaProject): ComicDramaEpisode {
    const episodes = getProjectEpisodes(project);
    return episodes.find((ep) => ep.id === project.activeEpisodeId) || episodes[0];
}

export function withActiveEpisode(project: ComicDramaProject, episodeId: string): ComicDramaProject {
    const episodes = getProjectEpisodes(project);
    const target = episodes.find((ep) => ep.id === episodeId) || episodes[0];
    return {
        ...project,
        episodes,
        activeEpisodeId: target.id,
        episodeCode: formatEpisodeCode(target.number),
        script: target.script,
        shots: target.shots,
    };
}

function syncProjectEpisodes(prev: ComicDramaProject, next: ComicDramaProject, now: string): ComicDramaProject {
    const prevEpisodes = getProjectEpisodes(prev);
    const episodesExplicitlyUpdated = next.episodes !== prev.episodes && Array.isArray(next.episodes) && next.episodes.length > 0;
    const activeSwitched = Boolean(next.activeEpisodeId && next.activeEpisodeId !== prev.activeEpisodeId);

    if (episodesExplicitlyUpdated || activeSwitched) {
        const baseList = episodesExplicitlyUpdated ? reindexEpisodes(next.episodes!) : prevEpisodes;
        const target = baseList.find((ep) => ep.id === next.activeEpisodeId) || baseList[0];
        return {
            ...next,
            episodes: baseList,
            activeEpisodeId: target.id,
            episodeCode: formatEpisodeCode(target.number),
            script: target.script,
            shots: target.shots,
            updatedAt: now,
        };
    }

    const active = prevEpisodes.find((ep) => ep.id === (next.activeEpisodeId || prev.activeEpisodeId)) || prevEpisodes[0];
    const scriptChanged = next.script !== prev.script;
    const shotsChanged = next.shots !== prev.shots;
    const episodes =
        scriptChanged || shotsChanged
            ? prevEpisodes.map((ep) =>
                  ep.id === active.id
                      ? { ...ep, script: next.script, shots: next.shots, updatedAt: now }
                      : ep,
              )
            : prevEpisodes;
    return {
        ...next,
        episodes,
        activeEpisodeId: active.id,
        episodeCode: next.episodeCode || formatEpisodeCode(active.number),
        updatedAt: now,
    };
}

export const useComicDramaStore = create<ComicDramaStore>()(
    persist(
        (set) => ({
            hydrated: false,
            projects: [],
            activeProjectId: null,
            createProject: (patch) => {
                comicDramaStorage.requireReady();
                const now = new Date().toISOString();
                const id = nanoid();
                const firstEpisode = createEmptyEpisode(1, "6", {
                    script: patch?.script || "",
                    shots: [createEmptyShot(1, "6")],
                });
                const project: ComicDramaProject = {
                    id,
                    title: patch?.title?.trim() || "未命名漫剧",
                    lastStage: patch?.lastStage,
                    episodeCode: formatEpisodeCode(1),
                    activeEpisodeId: firstEpisode.id,
                    episodes: [firstEpisode],
                    genre: patch?.genre || "漫剧",
                    aspectRatio: patch?.aspectRatio || "9:16",
                    visualStyle: patch?.visualStyle ?? "",
                    defaultSeconds: "6",
                    resolution: "720",
                    textModel: "",
                    imageModel: "",
                    videoModel: "",
                    script: firstEpisode.script,
                    assets: [],
                    shots: firstEpisode.shots,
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
            updateProject: (id, patch) => {
                comicDramaStorage.requireReady();
                const now = new Date().toISOString();
                set((state) => ({
                    projects: state.projects.map((project) =>
                        project.id === id ? syncProjectEpisodes(project, { ...project, ...patch }, now) : project,
                    ),
                }));
            },
            mutateProject: (id, updater) => {
                comicDramaStorage.requireReady();
                const now = new Date().toISOString();
                set((state) => ({
                    projects: state.projects.map((project) =>
                        project.id === id ? syncProjectEpisodes(project, updater(project), now) : project,
                    ),
                }));
            },
            deleteProject: (id) => {
                comicDramaStorage.requireReady();
                set((state) => {
                    const next = state.projects.filter((project) => project.id !== id);
                    return {
                        projects: next,
                        activeProjectId: state.activeProjectId === id ? next[0]?.id || null : state.activeProjectId,
                    };
                });
            },
        }),
        {
            name: COMIC_DRAMA_STORE_KEY,
            storage: comicDramaStorage.storage,
            partialize: (state) => ({ projects: state.projects, activeProjectId: state.activeProjectId }) as StorageValue<ComicDramaStore>["state"],
            onRehydrateStorage: (state) => {
                comicDramaStorage.beginHydration();
                if (state.hydrated) useComicDramaStore.setState({ hydrated: false });
                return (_state, error) => {
                    if (error) return comicDramaStorage.finishHydration(error);
                    useComicDramaStore.setState((current) => ({
                        hydrated: true,
                        activeProjectId:
                            current.activeProjectId && current.projects.some((item) => item.id === current.activeProjectId)
                                ? current.activeProjectId
                                : current.projects[0]?.id || null,
                    }));
                    comicDramaStorage.finishHydration();
                };
            },
        },
    ),
);
