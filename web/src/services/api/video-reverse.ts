import { nanoid } from "nanoid";

import { isStablePublicUrl } from "@/lib/media-url";
import { resolvePublicHttpUrl } from "@/services/public-upload";
import { buildApiUrl, resolveModelRequestConfig, resolveModelScript, withLocalProxy, type AiConfig } from "@/stores/use-config-store";
import type { ComicDramaAssetKind } from "@/stores/use-comic-drama-store";
import { runModelPlugin } from "./model-plugin";

export type VideoReverseTransport = "auto" | "gemini_files" | "public_url" | "base64";

export type VideoReverseAssetDraft = {
    kind: ComicDramaAssetKind;
    name: string;
    description: string;
    prompt: string;
    voiceDescription?: string;
};

export type VideoReverseShot = {
    id: string;
    sequence: number;
    startTime: string;
    endTime: string;
    startSeconds: number;
    endSeconds: number;
    durationSeconds: number;
    visualSummary: string;
    scene: string;
    characters: string[];
    dialogue: string;
    shotSize: string;
    composition: string;
    cameraAngle: string;
    cameraMovement: string;
    focalAndDepth: string;
    lightingAndColor: string;
    editing: string;
    soundAndMusic: string;
    storyboardFunction: string;
    narrativeFunction: string;
    imagePrompt: string;
    videoPrompt: string;
    thumbnail?: {
        url: string;
        storageKey?: string;
        width?: number;
        height?: number;
    };
};

export type VideoReverseAnalysisResult = {
    title: string;
    genre: string;
    visualStyle: string;
    synopsis: string;
    assets: VideoReverseAssetDraft[];
    shots: VideoReverseShot[];
    rawText: string;
};

export type VideoReverseScriptResult = {
    title: string;
    genre: string;
    visualStyle: string;
    synopsis: string;
    script: string;
    rawText: string;
};

export type VideoReverseInput = {
    blob?: Blob;
    videoUrl?: string;
    storageKey?: string;
    fileName?: string;
    mimeType?: string;
    durationMs?: number;
    width?: number;
    height?: number;
    model?: string;
    transport?: VideoReverseTransport;
    customPrompt?: string;
    existingAssets?: Array<{ kind: ComicDramaAssetKind; name: string; description?: string }>;
};

export type VideoReverseCallbacks = {
    onStage?: (stage: string) => void;
    onDelta?: (text: string) => void;
    signal?: AbortSignal;
};

type GeminiFileRecord = {
    name?: string;
    uri?: string;
    mimeType?: string;
    state?: string;
    error?: { message?: string };
};

export function parseTimestampToSeconds(value: unknown): number {
    if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, value);
    const raw = String(value ?? "").trim();
    if (!raw) return 0;
    const pureNumber = raw.replace(/s$/i, "");
    if (/^\d+(?:\.\d+)?$/.test(pureNumber)) return Math.max(0, Number(pureNumber));

    const parts = raw.split(":").map((part) => Number(part.trim()));
    if (parts.some((n) => !Number.isFinite(n))) return 0;
    if (parts.length === 3) return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    if (parts.length === 2) return Math.max(0, parts[0] * 60 + parts[1]);
    return Math.max(0, parts[0] || 0);
}

export function formatTimestamp(seconds: number): string {
    const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    const totalMs = Math.round(safe * 1000);
    const ms = totalMs % 1000;
    const totalSec = Math.floor(totalMs / 1000);
    const sec = totalSec % 60;
    const totalMin = Math.floor(totalSec / 60);
    const min = totalMin % 60;
    const hour = Math.floor(totalMin / 60);
    return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

export function formatShotDuration(seconds: number): string {
    const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    return `${Math.round(safe * 10) / 10}s`;
}

function geminiBaseUrl(baseUrl: string) {
    const normalized = baseUrl.trim().replace(/\/+$/, "");
    const lower = normalized.toLowerCase();
    return lower.endsWith("/v1") || lower.endsWith("/v1beta") ? normalized : `${normalized}/v1beta`;
}

function geminiUploadOrigin(baseUrl: string) {
    const normalized = baseUrl.trim().replace(/\/+$/, "");
    return normalized.replace(/\/v1beta$/i, "").replace(/\/v1$/i, "");
}

function isOfficialGeminiBase(baseUrl: string) {
    return /generativelanguage\.googleapis\.com/i.test(baseUrl);
}

function geminiModelName(model: string) {
    return model.trim().replace(/^models\//, "");
}

function readBlobAsBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = String(reader.result || "");
            const idx = result.indexOf(",");
            resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error("读取本地视频文件失败"));
        reader.readAsDataURL(blob);
    });
}

function delay(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
        const timer = window.setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            window.clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

function readErrorMessage(rawText: string, status: number): string {
    if (!rawText) return `请求失败（HTTP ${status}）`;
    try {
        const parsed = JSON.parse(rawText) as { error?: { message?: string } | string; message?: string; msg?: string };
        const msg =
            (typeof parsed.error === "string" ? parsed.error : parsed.error?.message) ||
            parsed.message ||
            parsed.msg;
        if (msg) return msg;
    } catch {
        // fallback to plain text
    }
    return rawText.slice(0, 320);
}

async function uploadToGeminiFiles(
    config: AiConfig,
    blob: Blob,
    mimeType: string,
    displayName: string,
    callbacks?: VideoReverseCallbacks,
): Promise<{ uri: string; mimeType: string }> {
    callbacks?.onStage?.("正在上传完整视频到 Gemini Files API...");
    const boundary = `miaowu_video_${nanoid(12)}`;
    const metadataPart = JSON.stringify({ file: { display_name: displayName || "video.mp4" } });
    const body = new Blob(
        [
            `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n`,
            `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
            blob,
            `\r\n--${boundary}--\r\n`,
        ],
        { type: `multipart/related; boundary=${boundary}` },
    );

    const uploadUrl = withLocalProxy(`${geminiUploadOrigin(config.baseUrl)}/upload/v1beta/files?uploadType=multipart`);
    const uploadRes = await fetch(uploadUrl, {
        method: "POST",
        headers: {
            "x-goog-api-key": config.apiKey,
            "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
        signal: callbacks?.signal,
    });
    if (!uploadRes.ok) {
        const detail = readErrorMessage(await uploadRes.text(), uploadRes.status);
        throw new Error(`Gemini Files API 上传失败：${detail}`);
    }

    const payload = (await uploadRes.json()) as { file?: GeminiFileRecord } & GeminiFileRecord;
    let file = payload.file || payload;
    if (!file.uri) throw new Error("Gemini Files API 未返回文件 URI");

    while (file.state === "PROCESSING") {
        callbacks?.onStage?.("云端正在处理音视频轨道...");
        await delay(2000, callbacks?.signal);
        const fileName = (file.name || "").replace(/^\/+/, "");
        if (!fileName) break;
        const pollUrl = withLocalProxy(`${geminiBaseUrl(config.baseUrl)}/${fileName}`);
        const pollRes = await fetch(pollUrl, {
            method: "GET",
            headers: { "x-goog-api-key": config.apiKey },
            signal: callbacks?.signal,
        });
        if (!pollRes.ok) {
            throw new Error(`查询 Gemini 视频处理状态失败：${readErrorMessage(await pollRes.text(), pollRes.status)}`);
        }
        const pollPayload = (await pollRes.json()) as { file?: GeminiFileRecord } & GeminiFileRecord;
        file = pollPayload.file || pollPayload;
    }

    if (file.state === "FAILED") {
        throw new Error(file.error?.message || "云端处理视频失败");
    }

    return { uri: file.uri!, mimeType: file.mimeType || mimeType };
}

function buildVideoReversePrompts(input: VideoReverseInput) {
    const systemPrompt = [
        "你是资深电影拉片导演、分镜师与 AI 漫剧提示词专家。请结合视频的完整画面、动作变化、场景切换以及音轨中的台词对白、画外音、音乐与音效，按真实镜头切点把整段视频拆解为专业逐镜头拉片表，并输出严格 JSON。",
        "严格按照以下 JSON 结构输出，不要输出 Markdown 说明或其他多余文字：",
        "{",
        '  "title": "视频或剧集标题（无明确片名时根据剧情拟定简短标题）",',
        '  "genre": "题材类型（如 都市短剧 / 乡村悬疑 / 古风漫剧 / 广告短片）",',
        '  "visualStyle": "全片视觉画风与影调概括",',
        '  "synopsis": "1-3 句全片剧情与节奏概览",',
        '  "assets": [',
        '    {"kind": "character|scene|prop", "name": "名称", "description": "外观/服饰/空间特征描述", "prompt": "可直接用于 AI 生成设定图的中文提示词（人物为纯白背景三视图，场景为空景无人物，道具为纯白背景多视角）"}',
        "  ],",
        '  "shots": [',
        "    {",
        '      "sequence": 1,',
        '      "startTime": "00:00:00.000",',
        '      "endTime": "00:00:02.040",',
        '      "visualSummary": "详细描述本镜头画面内容：人物外观穿搭、肢体动作、视线方向、空间位置与背景细节",',
        '      "scene": "具体场景地点名称",',
        '      "characters": ["出场角色名1", "出场角色名2"],',
        '      "dialogue": "完整台词对白，标注说话人与是否画外音/旁白（如：许流年（画外音）：“……”）；无台词填“无”",',
        '      "shotSize": "景别（大特写/特写/近景/中近景/中景/中全景/全景/远景）",',
        '      "composition": "构图方式、主体位置比例、前景框架与视线引导",',
        '      "cameraAngle": "镜头类型与机位（如：水平镜头，机位位于主体左前侧平视 / 俯拍 / 仰拍 / 过肩）",',
        '      "cameraMovement": "运镜方法（如：固定 / 缓慢推进 / 拉远 / 横摇 / 跟拍 / 手持微晃）",',
        '      "focalAndDepth": "焦距倾向与景深层次（如：中焦，主体清晰，背景浅景深虚化）",',
        '      "lightingAndColor": "光影与色调（配色关系、暗部/中间调/高光质感、光质方向、对比度与画面质感）",',
        '      "editing": "剪辑特征（切镜方式如硬切/叠化，以及画面字幕、花字、竖排文字说明）",',
        '      "soundAndMusic": "音乐与音效（背景音乐风格情绪、环境音、关键音效细节）",',
        '      "storyboardFunction": "分镜功能（如：建立环境 / 引入对立人物 / 情绪升级 / 视角转换）",',
        '      "narrativeFunction": "镜头叙事功能（该镜头在剧情推进、人物关系与心理表达上的具体作用）",',
        '      "imagePrompt": "可直接用于 AI 生图复刻该镜关键帧的中文提示词（不含任何字幕与文字水印）",',
        '      "videoPrompt": "可直接用于 AI 生视频复刻该镜头的中文完整分镜提示词（包含景别、运镜、用 @角色名 @场景名 标出主体、动作表情、对白声画情绪与光影，不含字幕）"',
        "    }",
        "  ]",
        "}",
        "拆解要求：",
        "1. 必须按真实镜头切分覆盖从开头到结尾的完整视频，相邻镜头时间紧密衔接，不要合并多个明显切换的镜头。",
        "2. 仔细听辨音轨中的真实台词、画外音、背景音乐与音效，切勿凭空编造未出现的台词。",
        "3. assets 中汇总全片出现的核心人物、场景与关键道具，其 name 与每个镜头的 characters / scene 保持命名一致，便于直接导入漫剧工作台。",
        "4. 所有字段均用专业、精炼的中文表达。",
    ].join("\n");

    const metaParts: string[] = [];
    if (input.fileName) metaParts.push(`文件名：${input.fileName}`);
    if (input.durationMs && input.durationMs > 0) {
        const seconds = input.durationMs / 1000;
        metaParts.push(`视频总时长：约 ${seconds.toFixed(2)} 秒（${formatTimestamp(seconds)}）`);
    }
    if (input.width && input.height) {
        metaParts.push(`视频分辨率：${input.width} × ${input.height}`);
    }
    if (input.existingAssets?.length) {
        const list = input.existingAssets
            .map((a) => `- [${a.kind === "character" ? "角色" : a.kind === "scene" ? "场景" : "道具"}] ${a.name}${a.description ? `：${a.description}` : ""}`)
            .join("\n");
        metaParts.push(`本短剧已有角色/场景/道具表（同角色或同场景必须沿用以下精确名称，不要重新起名）：\n${list}`);
    }
    if (input.customPrompt?.trim()) {
        metaParts.push(`用户补充分析要求：\n${input.customPrompt.trim()}`);
    }

    const userPrompt = [
        "请观看并聆听这段完整视频，按镜头切点输出完整的专业拉片分析 JSON。",
        metaParts.join("\n"),
    ]
        .filter(Boolean)
        .join("\n\n");

    return { systemPrompt, userPrompt };
}

function extractGeminiDeltaText(payload: unknown): string {
    if (!payload || typeof payload !== "object") return "";
    const record = payload as {
        error?: { message?: string };
        promptFeedback?: { blockReason?: string };
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    if (record.error?.message) throw new Error(record.error.message);
    if (record.promptFeedback?.blockReason) throw new Error(`模型拒绝返回内容：${record.promptFeedback.blockReason}`);
    return (record.candidates || [])
        .flatMap((c) => c.content?.parts || [])
        .filter((part) => !part.thought)
        .map((part) => part.text || "")
        .join("");
}

function extractOpenAiDeltaText(payload: unknown): string {
    if (!payload || typeof payload !== "object") return "";
    const record = payload as {
        error?: { message?: string } | string;
        choices?: Array<{
            delta?: { content?: string | Array<{ type?: string; text?: string }> };
            message?: { content?: string | Array<{ type?: string; text?: string }> };
        }>;
    };
    if (record.error) {
        throw new Error(typeof record.error === "string" ? record.error : record.error.message || "模型请求失败");
    }
    const choice = record.choices?.[0];
    const content = choice?.delta?.content ?? choice?.message?.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
        return content.map((part) => (part && typeof part.text === "string" ? part.text : "")).join("");
    }
    return "";
}

async function readStreamResponse(
    response: Response,
    extractChunk: (parsed: unknown) => string,
    onDelta?: (text: string) => void,
): Promise<string> {
    if (!response.ok) {
        throw new Error(readErrorMessage(await response.text(), response.status));
    }
    const contentType = response.headers.get("content-type") || "";
    if (!response.body || contentType.includes("application/json")) {
        const raw = await response.text();
        if (!raw.trim()) return "";
        const parsed = JSON.parse(raw) as unknown;
        const text = Array.isArray(parsed)
            ? parsed.map((item) => extractChunk(item)).join("")
            : extractChunk(parsed);
        if (text) onDelta?.(text);
        return text;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    const consumeBlock = (block: string) => {
        const data = block
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).replace(/^ /, ""))
            .join("\n")
            .trim();
        if (!data || data === "[DONE]") return;
        let parsed: unknown;
        try {
            parsed = JSON.parse(data);
        } catch {
            return;
        }
        const delta = extractChunk(parsed);
        if (delta) {
            fullText += delta;
            onDelta?.(fullText);
        }
    };

    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        for (;;) {
            const match = buffer.match(/\r?\n\r?\n/);
            if (!match) break;
            const index = match.index ?? 0;
            consumeBlock(buffer.slice(0, index));
            buffer = buffer.slice(index + match[0].length);
        }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
        if (buffer.includes("data:")) {
            consumeBlock(buffer);
        } else {
            try {
                const parsed = JSON.parse(buffer) as unknown;
                const delta = Array.isArray(parsed)
                    ? parsed.map((item) => extractChunk(item)).join("")
                    : extractChunk(parsed);
                if (delta) {
                    fullText += delta;
                    onDelta?.(fullText);
                }
            } catch {
                // ignore trailing partial whitespace
            }
        }
    }
    return fullText;
}

function extractJsonFromText(raw: string): unknown {
    const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced?.[1] || cleaned).trim();
    try {
        return JSON.parse(candidate);
    } catch {
        const startObj = candidate.indexOf("{");
        const startArr = candidate.indexOf("[");
        const start = startObj === -1 ? startArr : startArr === -1 ? startObj : Math.min(startObj, startArr);
        if (start === -1) throw new Error("模型未返回有效 JSON，请重试或更换支持视频理解的模型");
        const end = candidate[start] === "[" ? candidate.lastIndexOf("]") : candidate.lastIndexOf("}");
        if (end <= start) throw new Error("模型返回的 JSON 不完整，请重试");
        return JSON.parse(candidate.slice(start, end + 1));
    }
}

function stringList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return Array.from(
            new Set(
                value
                    .map((item) => String(item ?? "").trim())
                    .filter((item) => item && item !== "无" && item !== "无角色"),
            ),
        );
    }
    const text = String(value ?? "").trim();
    if (!text || text === "无" || text === "无角色") return [];
    return Array.from(
        new Set(
            text
                .split(/[、,，/]+/)
                .map((item) => item.trim())
                .filter(Boolean),
        ),
    );
}

export function parseVideoReverseResult(rawText: string, fallbackDurationMs?: number): VideoReverseAnalysisResult {
    const parsed = extractJsonFromText(rawText);
    const root = Array.isArray(parsed) ? { shots: parsed } : (parsed as Record<string, unknown>);
    const rawShots = Array.isArray(root.shots) ? root.shots : [];
    const maxSeconds = fallbackDurationMs && fallbackDurationMs > 0 ? fallbackDurationMs / 1000 : undefined;

    const shots: VideoReverseShot[] = rawShots
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item, index) => {
            const rawStart = parseTimestampToSeconds(item.startTime ?? item.start_time ?? item.start);
            const rawEnd = parseTimestampToSeconds(item.endTime ?? item.end_time ?? item.end);
            const rawDur = parseTimestampToSeconds(item.durationSeconds ?? item.duration_seconds ?? item.duration);
            const startSeconds = maxSeconds ? Math.min(rawStart, maxSeconds) : rawStart;
            let endSeconds = rawEnd > startSeconds ? rawEnd : rawDur > 0 ? startSeconds + rawDur : startSeconds + 2;
            if (maxSeconds && endSeconds > maxSeconds) endSeconds = maxSeconds;
            const durationSeconds = Math.max(0.1, Math.round((endSeconds - startSeconds) * 1000) / 1000);
            const visualSummary = String(item.visualSummary ?? item.visual_summary ?? item.description ?? "").trim();
            const dialogue = String(item.dialogue ?? "").trim();
            return {
                id: nanoid(),
                sequence: index + 1,
                startTime: formatTimestamp(startSeconds),
                endTime: formatTimestamp(endSeconds),
                startSeconds,
                endSeconds,
                durationSeconds,
                visualSummary,
                scene: String(item.scene ?? "").trim(),
                characters: stringList(item.characters),
                dialogue: dialogue || "无",
                shotSize: String(item.shotSize ?? item.shot_size ?? "").trim(),
                composition: String(item.composition ?? "").trim(),
                cameraAngle: String(item.cameraAngle ?? item.camera_angle ?? item.lensType ?? "").trim(),
                cameraMovement: String(item.cameraMovement ?? item.camera_movement ?? "").trim(),
                focalAndDepth: String(item.focalAndDepth ?? item.focal_and_depth ?? "").trim(),
                lightingAndColor: String(item.lightingAndColor ?? item.lighting_and_color ?? "").trim(),
                editing: String(item.editing ?? "").trim(),
                soundAndMusic: String(item.soundAndMusic ?? item.sound_and_music ?? "").trim(),
                storyboardFunction: String(item.storyboardFunction ?? item.storyboard_function ?? "").trim(),
                narrativeFunction: String(item.narrativeFunction ?? item.narrative_function ?? "").trim(),
                imagePrompt: String(item.imagePrompt ?? item.image_prompt ?? visualSummary).trim(),
                videoPrompt: String(item.videoPrompt ?? item.video_prompt ?? visualSummary).trim(),
            };
        });

    if (!shots.length) {
        throw new Error("模型未拆解出有效镜头，请确认所选模型支持视频理解后重试");
    }

    const rawAssets = Array.isArray(root.assets) ? root.assets : [];
    const seenAssets = new Set<string>();
    const assets: VideoReverseAssetDraft[] = [];
    for (const item of rawAssets) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const rawKind = String(rec.kind || "character").toLowerCase();
        const kind: ComicDramaAssetKind = rawKind === "scene" || rawKind === "prop" ? rawKind : "character";
        const name = String(rec.name || "").trim();
        if (!name) continue;
        const dedupeKey = `${kind}:${name.toLowerCase()}`;
        if (seenAssets.has(dedupeKey)) continue;
        seenAssets.add(dedupeKey);
        assets.push({
            kind,
            name,
            description: String(rec.description || "").trim(),
            prompt: String(rec.prompt || "").trim(),
            ...(kind === "character" && String(rec.voiceDescription || rec.voice_description || "").trim()
                ? { voiceDescription: String(rec.voiceDescription || rec.voice_description || "").trim() }
                : {}),
        });
    }

    // 若模型未返回顶层 assets，自动从逐镜字符与场景中补齐
    if (!assets.length) {
        shots.forEach((shot) => {
            if (shot.scene) {
                const key = `scene:${shot.scene.toLowerCase()}`;
                if (!seenAssets.has(key)) {
                    seenAssets.add(key);
                    assets.push({ kind: "scene", name: shot.scene, description: shot.lightingAndColor, prompt: "" });
                }
            }
            shot.characters.forEach((name) => {
                const key = `character:${name.toLowerCase()}`;
                if (!seenAssets.has(key)) {
                    seenAssets.add(key);
                    assets.push({ kind: "character", name, description: "", prompt: "" });
                }
            });
        });
    }

    return {
        title: String(root.title || "").trim(),
        genre: String(root.genre || "短剧").trim(),
        visualStyle: String(root.visualStyle || root.visual_style || "").trim(),
        synopsis: String(root.synopsis || "").trim(),
        assets,
        shots,
        rawText,
    };
}

function buildVideoToScriptPrompts(input: VideoReverseInput) {
    const systemPrompt = [
        "你是资深爆款短视频与 AI 漫剧编剧。请观看并聆听完整视频（包含真实语音、画外音、画面动作与情绪节奏），直接将视频反推成结构清晰、可直接二次改写与拆镜头的中文拍摄剧本，输出严格 JSON（不要输出代码块以外的多余解释）。",
        "JSON 格式如下：",
        "{",
        '  "title": "作品标题（无明确片名时按内容拟定）",',
        '  "genre": "题材类型（如 情感认知短片 / 科幻科普短片 / 都市爽剧 / 悬疑反转）",',
        '  "visualStyle": "全片画面风格、光学质感与色彩影调概括",',
        '  "synopsis": "1-3 句全片核心钩子、冲突与情绪结构概览",',
        '  "script": "完整可编辑拍摄剧本正文（纯文本，用 \\n 换行）"',
        "}",
        "script 写作要求：",
        "1. 开头用简短段落交代【核心人物小传与音色】（列出主要角色的称呼、性格、典型外观特征与说话音色）与【主要场景】。",
        "2. 正文按【场次 / 时间段（如 第一场 00:00-00:15 · 咖啡馆）】完整还原全片剧情，每场写清：环境光线、人物站位动作与关键视觉隐喻/转场、完整真实台词（标注说话人与是否画外音）以及关键音效情绪。",
        "3. 忠实听辨原片真实台词，不漏掉核心金句与反转节奏，语言精炼、有画面感，方便用户直接在此基础上改词、换题材或提取角色与生成 15 秒商业级分镜。",
    ].join("\n");

    const metaParts: string[] = [];
    if (input.fileName) metaParts.push(`文件名：${input.fileName}`);
    if (input.durationMs && input.durationMs > 0) {
        const seconds = input.durationMs / 1000;
        metaParts.push(`视频总时长：约 ${seconds.toFixed(2)} 秒（${formatTimestamp(seconds)}）`);
    }
    if (input.width && input.height) metaParts.push(`视频分辨率：${input.width} × ${input.height}`);
    if (input.customPrompt?.trim()) metaParts.push(`用户补充反推要求：\n${input.customPrompt.trim()}`);

    const userPrompt = ["请观看并聆听这段完整视频，反推输出结构化剧本 JSON。", metaParts.join("\n")]
        .filter(Boolean)
        .join("\n\n");

    return { systemPrompt, userPrompt };
}

export function parseVideoReverseScriptResult(rawText: string): VideoReverseScriptResult {
    const trimmed = rawText.trim();
    if (!trimmed) throw new Error("剧本内容为空");
    try {
        const parsed = extractJsonBlock(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const root = parsed as Record<string, unknown>;
            const script = String(root.script || root.content || "").trim();
            if (script) {
                return {
                    title: String(root.title || "").trim(),
                    genre: String(root.genre || "").trim(),
                    visualStyle: String(root.visualStyle || root.visual_style || "").trim(),
                    synopsis: String(root.synopsis || "").trim(),
                    script,
                    rawText,
                };
            }
        }
    } catch {
        // 允许直接粘贴纯文本 / Markdown 剧本
    }
    return { title: "", genre: "", visualStyle: "", synopsis: "", script: trimmed, rawText };
}

async function runMultimodalVideoPrompt(
    config: AiConfig,
    input: VideoReverseInput,
    prompts: { systemPrompt: string; userPrompt: string },
    stageLabel: string,
    callbacks?: VideoReverseCallbacks,
): Promise<string> {
    const selectedModel = (input.model || config.textModel || config.model || "").trim();
    const requestConfig = resolveModelRequestConfig(config, selectedModel);
    if (!requestConfig.model.trim()) throw new Error("请先选择支持视频理解的模型");
    if (!requestConfig.baseUrl.trim()) throw new Error("请先在设置中配置渠道 Base URL");
    if (!requestConfig.apiKey.trim()) throw new Error("请先在设置中配置渠道 API Key");

    const mimeType = input.mimeType || input.blob?.type || "video/mp4";
    const transport = input.transport || "auto";
    const { systemPrompt, userPrompt } = prompts;
    const script = resolveModelScript(config, selectedModel);

    if (script) {
        callbacks?.onStage?.("正在通过自定义模型脚本分析视频...");
        const videoFile = input.blob
            ? new File([input.blob], input.fileName || "video.mp4", { type: mimeType })
            : undefined;
        let publicVideoUrl = isStablePublicUrl(input.videoUrl) || "";
        if (!publicVideoUrl && input.blob && (transport === "auto" || transport === "public_url")) {
            callbacks?.onStage?.("正在上传视频获取公网链接...");
            publicVideoUrl = await resolvePublicHttpUrl(
                { storageKey: input.storageKey, name: input.fileName || "video.mp4", type: mimeType, url: input.videoUrl },
                { signal: callbacks?.signal },
            );
        }
        const answer = await runModelPlugin<string>({
            capability: "text",
            script,
            config: requestConfig,
            prompt: userPrompt,
            videos: videoFile ? [videoFile] : [],
            messages: [
                { role: "system", content: systemPrompt },
                {
                    role: "user",
                    content: [
                        ...(publicVideoUrl ? [{ type: "video_url", video_url: { url: publicVideoUrl } }] : []),
                        { type: "text", text: userPrompt },
                    ],
                },
            ],
            params: { systemPrompt, videoUrl: publicVideoUrl },
            signal: callbacks?.signal,
            onDelta: callbacks?.onDelta,
        });
        return String(answer ?? "");
    }

    if (requestConfig.apiFormat === "gemini") {
        let videoPart: Record<string, unknown>;
        if (!input.blob && input.videoUrl) {
            videoPart = { fileData: { mimeType, fileUri: input.videoUrl } };
        } else if (transport === "gemini_files" || (transport === "auto" && isOfficialGeminiBase(requestConfig.baseUrl))) {
            if (!input.blob) throw new Error("未找到本地视频文件");
            const uploaded = await uploadToGeminiFiles(requestConfig, input.blob, mimeType, input.fileName || "video.mp4", callbacks);
            videoPart = { fileData: { mimeType: uploaded.mimeType, fileUri: uploaded.uri } };
        } else if (transport === "public_url") {
            callbacks?.onStage?.("正在上传视频获取公网链接...");
            const url = await resolvePublicHttpUrl(
                { storageKey: input.storageKey, name: input.fileName || "video.mp4", type: mimeType, url: input.videoUrl },
                { signal: callbacks?.signal },
            );
            videoPart = { fileData: { mimeType, fileUri: url } };
        } else {
            if (!input.blob) throw new Error("未找到本地视频文件");
            callbacks?.onStage?.("正在编码完整视频数据...");
            const base64 = await readBlobAsBase64(input.blob);
            videoPart = { inlineData: { mimeType, data: base64 } };
        }

        callbacks?.onStage?.(stageLabel);
        const endpoint = withLocalProxy(
            `${geminiBaseUrl(requestConfig.baseUrl)}/models/${encodeURIComponent(geminiModelName(requestConfig.model))}:streamGenerateContent?alt=sse`,
        );
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                "x-goog-api-key": requestConfig.apiKey,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{ role: "user", parts: [videoPart, { text: userPrompt }] }],
                generationConfig: { responseMimeType: "application/json" },
            }),
            signal: callbacks?.signal,
        });
        return readStreamResponse(response, extractGeminiDeltaText, callbacks?.onDelta);
    }

    let resolvedVideoUrl = "";
    if (transport === "base64") {
        if (!input.blob) throw new Error("当前为外部链接，无法以 Base64 直传，请切回「自动」或「公网链接」");
        callbacks?.onStage?.("正在编码完整视频数据...");
        const base64 = await readBlobAsBase64(input.blob);
        resolvedVideoUrl = `data:${mimeType};base64,${base64}`;
    } else if (!input.blob && input.videoUrl) {
        resolvedVideoUrl = input.videoUrl;
    } else if (isStablePublicUrl(input.videoUrl) && transport === "auto") {
        resolvedVideoUrl = input.videoUrl!;
    } else {
        callbacks?.onStage?.("正在上传视频获取公网链接...");
        resolvedVideoUrl = await resolvePublicHttpUrl(
            { storageKey: input.storageKey, name: input.fileName || "video.mp4", type: mimeType, url: input.videoUrl },
            { signal: callbacks?.signal },
        );
    }

    callbacks?.onStage?.(stageLabel);
    const endpoint = buildApiUrl(requestConfig.baseUrl, "/chat/completions");
    const response = await fetch(endpoint, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${requestConfig.apiKey}`,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
        },
        body: JSON.stringify({
            model: requestConfig.model,
            stream: true,
            messages: [
                { role: "system", content: systemPrompt },
                {
                    role: "user",
                    content: [
                        { type: "video_url", video_url: { url: resolvedVideoUrl } },
                        { type: "text", text: userPrompt },
                    ],
                },
            ],
        }),
        signal: callbacks?.signal,
    });
    return readStreamResponse(response, extractOpenAiDeltaText, callbacks?.onDelta);
}

export async function analyzeVideoReverse(
    config: AiConfig,
    input: VideoReverseInput,
    callbacks?: VideoReverseCallbacks,
): Promise<VideoReverseAnalysisResult> {
    const rawText = await runMultimodalVideoPrompt(
        config,
        input,
        buildVideoReversePrompts(input),
        "模型正在观看并分析音视频分镜...",
        callbacks,
    );
    return parseVideoReverseResult(rawText, input.durationMs);
}

export async function analyzeVideoToScript(
    config: AiConfig,
    input: VideoReverseInput,
    callbacks?: VideoReverseCallbacks,
): Promise<VideoReverseScriptResult> {
    const rawText = await runMultimodalVideoPrompt(
        config,
        input,
        buildVideoToScriptPrompts(input),
        "模型正在观看完整音视频并反推剧本...",
        callbacks,
    );
    return parseVideoReverseScriptResult(rawText);
}
