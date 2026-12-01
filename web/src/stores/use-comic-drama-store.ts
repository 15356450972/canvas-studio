import { create } from "zustand";
import { persist, type StorageValue } from "zustand/middleware";
import { nanoid } from "nanoid";

import { createProtectedStorage, localForageStorage } from "@/lib/localforage-storage";
import type { VideoGenerationTask } from "@/services/api/video";

export type ComicDramaAspectRatio = "9:16" | "16:9" | "1:1";
export type ComicDramaAssetKind = "character" | "scene" | "prop";
export type ComicDramaMediaStatus = "idle" | "loading" | "success" | "error";

export type ComicDramaAsset = {
    id: string;
    kind: ComicDramaAssetKind;
    name: string;
    description: string;
    prompt: string;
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
    imageStatus: ComicDramaMediaStatus;
    imageError?: string;
    image?: ComicDramaImageMedia;
    imageHistory?: ComicDramaImageMedia[];
    videoStatus: ComicDramaMediaStatus;
    videoError?: string;
    video?: ComicDramaVideoMedia;
    videoHistory?: ComicDramaVideoMedia[];
    videoTask?: VideoGenerationTask;
};

export type ComicDramaProject = {
    id: string;
    title: string;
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
    createProject: (patch?: Partial<Pick<ComicDramaProject, "title" | "genre" | "aspectRatio" | "visualStyle" | "script">>) => string;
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
        imageStatus: "idle",
        videoStatus: "idle",
    };
}

export function reindexShots(shots: ComicDramaShot[]): ComicDramaShot[] {
    return shots.map((shot, index) => ({ ...shot, sequence: index + 1 }));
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
                const project: ComicDramaProject = {
                    id,
                    title: patch?.title?.trim() || `未命名漫剧`,
                    genre: patch?.genre || "漫剧",
                    aspectRatio: patch?.aspectRatio || "9:16",
                    visualStyle: patch?.visualStyle ?? "",
                    defaultSeconds: "6",
                    resolution: "720",
                    textModel: "",
                    imageModel: "",
                    videoModel: "",
                    script: patch?.script || "",
                    assets: [],
                    shots: [],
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
                    projects: state.projects.map((project) => (project.id === id ? { ...project, ...patch, updatedAt: now } : project)),
                }));
            },
            mutateProject: (id, updater) => {
                comicDramaStorage.requireReady();
                const now = new Date().toISOString();
                set((state) => ({
                    projects: state.projects.map((project) => (project.id === id ? { ...updater(project), updatedAt: now } : project)),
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
                        activeProjectId: current.activeProjectId && current.projects.some((item) => item.id === current.activeProjectId) ? current.activeProjectId : current.projects[0]?.id || null,
                    }));
                    comicDramaStorage.finishHydration();
                };
            },
        },
    ),
);
