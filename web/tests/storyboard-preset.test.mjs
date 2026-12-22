import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Exercise both entry points with a local text model response. No browser storage or network.
function loadPageModule(path, imports) {
    const url = new URL(`../src/pages/${path}.ts`, import.meta.url);
    const { outputText } = ts.transpileModule(readFileSync(url, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    const exports = {};
    vm.runInNewContext(outputText, {
        exports,
        require(name) {
            if (name.endsWith(".md?raw")) return readFileSync(new URL(name.slice(0, -4), url), "utf8");
            if (name === "nanoid") return { nanoid: () => "shot-id" };
            return imports[name] ?? {};
        },
    });
    return exports;
}

const project = {
    title: "门铃", genre: "都市", aspectRatio: "9:16", defaultSeconds: "6", script: "阿宁：请进。",
    assets: [
        { id: "a", kind: "character", name: "阿宁", voiceDescription: "轻声" },
        { id: "b", kind: "scene", name: "门厅" },
        { id: "c", kind: "prop", name: "铜铃" },
    ],
};
const videoPrompt = "【第一部分：视觉与技术参数设定】\n叙事模式：文戏。器物与技能母体锁死：（#铜铃）是铜铃。\n空间物理布局：（$门厅）\n登场角色：（@阿宁）是阿宁。\n【第二部分：分镜音画拆解】\n[0.0s—1.2s｜文戏镜·应门]\n人声：（阿宁，轻声，平静）：「请进。」";

function harness(reply) {
    const calls = [];
    const videos = [];
    const media = {
        "@/services/image-storage": { resolveImageUrl: async (_, url) => url },
        "@/services/api/video": {
            async createVideoGenerationTask(config, prompt, refs) {
                videos.push(Array.from(refs, (ref) => ref.dataUrl));
                return { id: "task" };
            },
            async waitForVideoGenerationTask() { return {}; },
            async storeGeneratedVideo() { return { url: "blob:result" }; },
        },
    };
    const drama = loadPageModule("comic-drama/comic-drama-ai", {
        ...media,
        "@/services/api/image": {
            async requestImageQuestion(config, messages, onDelta, options) {
                calls.push({ config, system: messages[0].content, user: messages[1].content, signal: options.signal });
                onDelta(JSON.stringify(reply));
            },
        },
    });
    const reverse = loadPageModule("video-reverse/video-reverse-helpers", {
        ...media,
        "@/pages/comic-drama/comic-drama-ai": drama,
        "@/services/api/video-reverse": loadPageModule("../services/api/video-reverse", {}),
        "@/stores/use-comic-drama-store": { createEmptyEpisode: (number, _, patch) => ({ number, ...patch }) },
    });
    return { calls, videos, drama, reverse };
}

test("没有指定分镜指令的项目和显式商业级项目保持原有商业模板", async () => {
    const { calls, drama } = harness([{ title: "门厅", videoPrompt: "硬切至门厅", assetNames: ["门厅"] }]);
    for (const storyboardPreset of [undefined, "commercial"]) {
        const [shot] = await drama.splitScriptToShots({}, { ...project, storyboardPreset });
        assert.ok(Array.isArray(shot.assetIds));
        assert.deepEqual([...shot.assetIds], ["b"]);
    }
    assert.equal(calls[0].system, calls[1].system);
    assert.equal(calls[0].user, calls[1].user);
    assert.match(calls[0].system, /3-4 秒硬切/);
    assert.doesNotMatch(calls[0].system, /安静指令/);
});

test("安静指令独立发送三档对白、两部分模板和本项目参数，回填场景与道具", async () => {
    const { calls, drama } = harness([{ title: "应门", durationSeconds: "6", videoPrompt, assetNames: ["阿宁"] }]);
    const [shot] = await drama.splitScriptToShots({}, { ...project, storyboardPreset: "quiet" }, { targetCount: 2, hint: "保留雨声" });
    const { system, user } = calls[0];
    assert.ok(system.includes("安静指令"));
    for (const rule of ["1—6 字", "1.0s — 1.2s", "7—10 字", "1.5s — 1.8s", "11—15 字", "2.0s — 2.5s", "L-Cut", "武戏冲击闪切", "【第一部分：视觉与技术参数设定】", "【第二部分：分镜音画拆解】", "videoPrompt", "assetNames"]) {
        assert.ok(system.includes(rule), `缺少 ${rule}`);
    }
    assert.ok(!/商业广告级|3-4 秒|防翻车锁定/.test(system + user));
    for (const detail of ["≤ 6 秒", "9:16", "约 2 条", "保留雨声", project.script, "@阿宁", "$门厅", "#铜铃", "轻声"]) {
        assert.ok(user.includes(detail), `缺少 ${detail}`);
    }
    assert.equal(shot.videoPrompt, videoPrompt);
    assert.ok(Array.isArray(shot.assetIds));
    assert.deepEqual([...shot.assetIds].sort(), ["a", "b", "c"]);
});

test("安静指令将小数时长取整并兼容半角括号、符号前缀和首帧资产收集", async () => {
    const asciiPrompt = "【第一部分：视觉与技术参数设定】\n叙事模式：文戏。器物与技能母体锁死：(#铜铃)是铜铃。\n空间物理布局：($门厅)\n登场角色：(@阿宁)是阿宁。\n【第二部分：分镜音画拆解】\n[0.0s—14.4s｜文戏镜·应门]";
    const { drama } = harness([{ title: "应门", durationSeconds: "14.4", videoPrompt: asciiPrompt, assetNames: ["@阿宁"] }]);
    const quietProject = { ...project, defaultSeconds: "15", storyboardPreset: "quiet" };
    const [shot] = await drama.splitScriptToShots({}, quietProject);
    assert.ok(Array.isArray(shot.assetIds));
    assert.equal(shot.durationSeconds, "15");
    assert.deepEqual([...shot.assetIds].sort(), ["a", "b", "c"]);
    assert.deepEqual([...drama.collectShotAssetIds(quietProject, { ...shot, assetIds: [] })].sort(), ["a", "b", "c"]);
});

test("反推的按剧本生成复用安静指令，保留新资产名、分集上限、取消信号和原片对照", async () => {
    const { calls, reverse } = harness([{ title: "应门", durationSeconds: "10", videoPrompt, assetNames: ["阿宁", "门厅", "铜铃"] }]);
    const { signal } = new AbortController();
    const episode = { script: project.script, video: { url: "blob:episode", durationMs: 12000, width: 1920, height: 1080 } };
    const [shot] = await reverse.generateCommercialStoryboardFromScript({}, {
        ...project, model: "story-model", storyboardPreset: "quiet",
        assets: [{ ...project.assets[0], name: "旧名字", targetName: "阿宁" }, ...project.assets.slice(1)],
    }, episode, { maxSeconds: 10, signal });
    assert.ok(calls[0].system.includes("安静指令"));
    assert.ok(!calls[0].user.includes("商业广告级"));
    assert.match(calls[0].user, /≤ 10 秒/);
    assert.match(calls[0].user, /@阿宁/);
    assert.equal(calls[0].signal, signal);
    assert.equal(calls[0].config.model, "story-model");
    assert.equal(shot.sourceVideo.endSeconds, 12);
    assert.equal(shot.durationSeconds, "10");
    assert.ok(Array.isArray(shot.assetIds));
    assert.deepEqual([...shot.assetIds], ["a", "b", "c"]);
});

test("同名前缀、跨类型同名和对白内容不会误关联", async () => {
    const assets = [
        ...project.assets,
        { id: "short", name: "阿", kind: "character" },
        { id: "other", name: "门厅", kind: "prop" },
    ];
    const { drama } = harness([
        { videoPrompt: "（@阿宁）（$门厅）【第二部分】对白：@阿（#铜铃）", assetNames: ["门厅", "阿宁姐"] },
    ]);
    const [quiet] = await drama.splitScriptToShots({}, { ...project, assets, storyboardPreset: "quiet" });
    assert.deepEqual([...quiet.assetIds], ["a", "b"]);
    assert.deepEqual([...drama.collectShotAssetIds({ assets }, { ...quiet, assetIds: [] })], ["a", "b"]);
    const commercial = harness([{ videoPrompt: "@阿宁（白衣）走进门厅", assetNames: ["阿宁姐", "门厅"] }]);
    const [shot] = await commercial.drama.splitScriptToShots({}, { ...project, assets });
    assert.deepEqual([...shot.assetIds], ["a"]);
});

test("分镜预演只引用选中且相邻的描述，未采用的版本不传给视频模型", async () => {
    const { drama, videos } = harness([]);
    const shot = { sequence: 2, assetIds: [], shotSize: "中景", imagePrompt: "", visualDescription: "", videoPrompt: "阿宁开门" };
    const selected = [shot, { ...shot, sequence: 1, imagePrompt: "门铃响起" }, { ...shot, sequence: 4, imagePrompt: "空旷街道" }];
    const prompt = drama.composeShotImagePrompt(project, shot, selected);
    assert.match(prompt, /本镜：阿宁开门/);
    assert.match(prompt, /前一镜：门铃响起/);
    assert.doesNotMatch(prompt, /空旷街道/);
    assert.equal(drama.composeShotImagePrompt(project, { ...shot, videoPrompt: "" }, selected), "");
    const preview = { ...shot, imageHistory: [{ url: "blob:first" }, { url: "blob:second" }] };
    await drama.generateShotVideo({}, project, preview);
    await drama.generateShotVideo({}, project, { ...preview, image: preview.imageHistory[1] });
    assert.deepEqual(videos, [[], ["blob:second"]]);
});

test("两个工作台出片均尊重手动选择、顺序、定制图、去重和参考开关", async () => {
    const { drama, reverse, videos } = harness([{ videoPrompt, assetNames: ["阿宁", "门厅", "铜铃"] }]);
    const [shot] = await drama.splitScriptToShots({}, { ...project, storyboardPreset: "quiet" });
    const assets = project.assets.map((asset) => ({
        ...asset, sourceImage: { url: "blob:original-" + asset.id },
        targetImage: { url: "blob:" + asset.id }, imageUrl: "blob:" + asset.id,
    }));
    assets.push({ ...assets[0], id: "duplicate", name: "阿" });
    const episode = { video: { width: 1920, height: 1080 } };
    for (const assetIds of [["b", "a", "duplicate"], []]) {
        const edited = { ...shot, assetIds };
        await drama.generateShotVideo({}, { ...project, assets }, edited);
        await reverse.generateReverseStoryboardVideo({}, { ...project, assets }, episode, edited);
    }
    await drama.generateShotVideo({}, { ...project, assets }, { ...shot, includeAssetRefs: false });
    await reverse.generateReverseStoryboardVideo({}, { ...project, assets }, episode, { ...shot, includeAssetRefs: false });
    assert.deepEqual(videos, [["blob:b", "blob:a"], ["blob:b", "blob:a"], [], [], [], []]);
    await drama.generateShotVideo({}, { ...project, assets }, { ...shot, image: { url: "blob:a" } });
    assert.deepEqual(videos.at(-1), ["blob:a", "blob:b", "blob:c"]);
});

test("按剧本出片优先采用剧本时间码，其次采用逐镜时间，无法对应时按时长估算", async () => {
    const { reverse } = harness([{ videoPrompt, durationSeconds: "4" }, { videoPrompt, durationSeconds: "8" }]);
    const generate = async (script, shots = [], durationMs = 18000) => {
        const episode = { script, shots, video: { url: "blob:episode", durationMs } };
        const result = await reverse.generateCommercialStoryboardFromScript({}, project, episode);
        return Array.from(result, ({ sourceVideo: v }) => [v.startSeconds, v.endSeconds, Boolean(v.estimated)]);
    };
    const shots = [{ startSeconds: 0, endSeconds: 7 }, { startSeconds: 7, endSeconds: 18 }];
    assert.deepEqual(await generate("【第一场 00:01-00:03】应门\n【第二场 00:00:03.250 — 00:00:17.800】入内", shots),
        [[1, 3, false], [3.25, 17.8, false]]);
    assert.deepEqual(await generate("00:00-00:07 00:05-00:18", shots), [[0, 7, false], [7, 18, false]]);
    assert.deepEqual(await generate("00:00-00:07 00:07-00:20"), [[0, 6, true], [6, 18, true]]);
    assert.deepEqual(await generate("无时间信息", [], 0), [[undefined, undefined, false], [undefined, undefined, false]]);
    const episode = { id: "ep", script: "应门", shots: [], video: { url: "blob:episode", durationMs: 18000 } };
    const storyboardShots = await reverse.generateCommercialStoryboardFromScript({}, project, episode);
    const pkg = reverse.buildDramaPackageFromProject({ ...project, assets: [], episodes: [{ ...episode, storyboardShots }] });
    assert.deepEqual(pkg.episodes[0].shots[1].sourceVideo, storyboardShots[1].sourceVideo);
});

test("反推剧本原名和改名只绑定同一个角色，不直接替换原文对白", async () => {
    const { calls, reverse } = harness([{ videoPrompt: "（@阿青）【第二部分】应门", assetNames: ["阿青"] }]);
    const [shot] = await reverse.generateCommercialStoryboardFromScript({}, {
        ...project, storyboardPreset: "quiet", assets: [{ ...project.assets[0], name: "阿青", targetName: "阿宁" }],
    }, { script: "阿青：请进。", video: { url: "blob:episode" } });
    assert.match(calls[0].user, /@阿宁.*剧本原名：阿青/);
    assert.match(calls[0].user, /阿青：请进。/);
    assert.deepEqual([...shot.assetIds], ["a"]);
});

test("逐镜重拼与自动截帧只按对应类型和完整名称关联", () => {
    const { reverse } = harness([]);
    const assets = [{ id: "short", name: "阿", kind: "character" }, { id: "other", name: "门厅", kind: "character" }, ...project.assets];
    const shots = [{
        sequence: 1, startSeconds: 2, endSeconds: 7, scene: "门厅", characters: ["阿宁"],
        dialogue: "无", visualSummary: "应门", imagePrompt: "应门", thumbnail: { url: "blob:thumb" },
    }];
    const [shot] = reverse.composeStoryboardShotsUnderLimit({ ...project, assets, visualStyle: "" }, { shots, video: { url: "blob:source" } });
    assert.deepEqual([...shot.assetIds], ["a", "b"]);
    assert.deepEqual([shot.sourceVideo.startSeconds, shot.sourceVideo.endSeconds], [2, 7]);
    const filled = reverse.fillAssetSourceImagesFromShots(assets, shots);
    assert.deepEqual(filled.filter((a) => a.sourceImage).map((a) => a.id), ["a", "b"]);
});

test("创作助手仅带入当前会话，显式选择能区分同名资产", async () => {
    const { drama } = harness([]);
    const same = [...project.assets, { kind: "prop", id: "d", name: "门厅" }];
    assert.deepEqual([...drama.matchPromptAssets(same, "@门厅 @阿宁_晚装", [], false)], []);
    assert.deepEqual([...drama.matchPromptAssets(same, "@门厅 @阿宁", [], false, ["d"])], ["d", "a"]);
    const writingMessages = [
        { threadId: "other", role: "user", text: "不应发送" },
        { threadId: "current", role: "user", text: "上一问", context: "小说内容" },
        { threadId: "current", role: "assistant", text: "上一答" },
    ];
    const studio = loadPageModule("comic-drama/creative-assistant", {
        "@/stores/use-comic-drama-store": { getActiveEpisode: () => ({ writingMessages }) },
        "./comic-drama-ai": {
            async writeDramaDraft(_, __, target, prompt, { history }) {
                assert.deepEqual(Array.from(history, (item) => item.content), ["上一问\n\n小说内容", "上一答"]);
                assert.match(prompt, /人物 @阿宁/);
                assert.equal(target, "script");
                return "续写正文";
            },
            async extractDramaAssets() { return [project.assets[0], { id: "new", kind: "scene", name: "院子" }]; },
            async splitScriptToShots(_, draft) {
                assert.equal(draft.script, "续写正文");
                assert.equal(draft.assets.length, 4);
                return [{ sequence: 1, assetIds: ["a", "new"] }];
            },
        },
    });
    const { turn, plan } = await studio.runWritingTurn({
        project, threadId: "current", mode: "一键创作", target: "script", instruction: "继续", files: [],
        references: [project.assets[0]], signal: new AbortController().signal, onStage() {},
    });
    assert.equal(turn[0].turnId, turn[1].turnId);
    assert.equal(plan.assets[0].id, "new");
    assert.equal(plan.shots.length, 1);
    assert.equal(project.assets.length, 3);
    assert.equal(project.script, "阿宁：请进。");
});
