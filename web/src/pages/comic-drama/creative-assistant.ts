import { nanoid } from "nanoid";
import type { AiTextMessage } from "@/services/api/image";
import { analyzeVideoToScript } from "@/services/api/video-reverse";
import { readFileAsDataUrl } from "@/lib/image-utils";
import { imageToDataUrl, setImageBlob } from "@/services/image-storage";
import type { AiConfig } from "@/stores/use-config-store";
import { getActiveEpisode, type ComicDramaAsset, type ComicDramaProject, type DramaWritingMessage } from "@/stores/use-comic-drama-store";
import { extractDramaAssets, splitScriptToShots, writeDramaDraft, type ScriptTarget } from "./comic-drama-ai";

export type WritingMode = "对话" | "写作" | "一键创作";
export type EpisodePlan = Pick<ComicDramaProject, "script" | "assets" | "shots"> & { source: ComicDramaProject };

export function newDramaAssets(existing: ComicDramaAsset[], extracted: ComicDramaAsset[]) {
    const key = (asset: ComicDramaAsset) => `${asset.kind}:${asset.name.trim().toLowerCase()}`;
    const seen = new Set(existing.map(key));
    return extracted.filter((asset) => {
        if (seen.has(key(asset))) return false;
        seen.add(key(asset));
        return true;
    });
}

async function historyEntry(item: DramaWritingMessage, signal: AbortSignal): Promise<AiTextMessage> {
    const text = [item.text, item.context].filter(Boolean).join("\n\n");
    if (!item.images?.length) return { role: item.role, content: text };
    const images = await Promise.all(item.images.map((image) => imageToDataUrl(image, { signal })));
    return { role: item.role, content: [{ type: "text", text }, ...images.filter(Boolean).map((url) => ({ type: "image_url" as const, image_url: { url } }))] };
}

type WritingRequest = {
    project: ComicDramaProject;
    config: AiConfig;
    threadId: string;
    mode: WritingMode;
    target: ScriptTarget;
    instruction: string;
    files: File[];
    references: ComicDramaAsset[];
    withProject: boolean;
    signal: AbortSignal;
    onStage: (label: string) => void;
    onDelta: (text: string) => void;
};

export async function runWritingTurn({ project, config, threadId, mode, target, instruction, files, references, withProject, signal, onStage, onDelta }: WritingRequest) {
    const episode = getActiveEpisode(project);
    const messages = (episode.writingMessages || []).filter((item) => item.threadId === threadId);
    const context: string[] = [];
    const images: string[] = [];
    const stored: { storageKey: string }[] = [];
    const uploads = new Map<string, Blob>();
    const kinds = { character: "人物", scene: "场景", prop: "道具" };
    if (withProject) {
        onStage("读取本剧资料");
        const { readDramaForAssistant } = await import("@/services/desktop-mcp-bridge");
        const snapshot = await readDramaForAssistant(project.id);
        if (snapshot.activeEpisodeId !== episode.id) throw new Error("当前分集已变化，请重新发送");
        context.push(
            "本剧资料（drama_get_project）\n" +
                JSON.stringify({
                    episodes: snapshot.episodes.map(({ title, shotCount }) => ({ title, shotCount })),
                    assets: snapshot.assets.map(({ kind, name, description }) => ({ kind, name, description })),
                    shots: snapshot.shots.map(({ sequence, title, videoPrompt, assetNames }) => ({ sequence, title, videoPrompt, assetNames })),
                }),
        );
    }
    for (const asset of references) {
        signal.throwIfAborted();
        if (asset.storageKey || asset.imageUrl) {
            const url = await imageToDataUrl({ storageKey: asset.storageKey, url: asset.imageUrl }, { signal });
            if (!url) throw new Error(`无法读取「${asset.name}」的设定图`);
            images.push(url);
            if (asset.storageKey) stored.push({ storageKey: asset.storageKey });
        }
        context.push(`${kinds[asset.kind]} @${asset.name}${asset.storageKey || asset.imageUrl ? `（图${images.length}）` : ""}：${asset.description || asset.prompt}`);
    }
    for (const file of files) {
        signal.throwIfAborted();
        if (file.type.startsWith("image/")) {
            const storageKey = `image:${nanoid()}`;
            stored.push({ storageKey });
            uploads.set(storageKey, file);
            images.push(await readFileAsDataUrl(file));
            context.push(`图${images.length}：${file.name}`);
        } else if (file.type.startsWith("video/")) {
            onStage("正在反推视频");
            const result = await analyzeVideoToScript(
                config,
                {
                    blob: file,
                    fileName: file.name,
                    mimeType: file.type,
                    transport: "base64",
                    model: project.textModel || config.textModel || config.model,
                },
                { signal, onStage },
            );
            context.push(`视频《${file.name}》的反推剧本\n${result.script}`);
        } else {
            const text = (await file.text()).trim();
            if (!text) throw new Error(`「${file.name}」没有可用文本`);
            context.push(`文本《${file.name}》\n${text}`);
        }
    }
    signal.throwIfAborted();
    const turnId = nanoid();
    const user: DramaWritingMessage = {
        threadId,
        turnId,
        itemId: nanoid(),
        role: "user",
        text: instruction || (mode === "对话" ? "请分析这些创作素材" : "根据已有内容创作"),
        context: context.join("\n\n"),
        files: files.map((file) => file.name),
        images: stored,
    };
    const history = await Promise.all(messages.map((item) => historyEntry(item, signal)));
    signal.throwIfAborted();
    onStage(mode === "一键创作" ? "正在编写本集剧本" : "正在创作");
    const text = await writeDramaDraft(config, project, target, [user.text, user.context].filter(Boolean).join("\n\n"), {
        adaptNovel: project.scriptSection === "novelSource",
        chat: mode === "对话",
        history,
        images,
        signal,
        onDelta,
    });
    const reply: DramaWritingMessage = { threadId, turnId, itemId: nanoid(), role: "assistant", text, target };
    const turn = [user, reply];
    signal.throwIfAborted();
    let plan: EpisodePlan | undefined;
    if (mode === "一键创作") {
        const draft = { ...project, script: text };
        onStage("正在提取人物、场景和道具");
        const assets = newDramaAssets(project.assets, await extractDramaAssets(config, draft, signal));
        signal.throwIfAborted();
        onStage("正在拆分镜头");
        const shots = await splitScriptToShots(config, { ...draft, assets: [...project.assets, ...assets] }, { signal });
        signal.throwIfAborted();
        plan = { source: project, script: text, assets, shots };
    }
    await Promise.all(Array.from(uploads, ([key, blob]) => setImageBlob(key, blob)));
    return { turn, plan };
}
