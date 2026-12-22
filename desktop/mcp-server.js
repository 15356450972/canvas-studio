#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BRIDGE_FILE = process.env.MIAOWU_BRIDGE_FILE || join(homedir(), ".miaowu-drama", "mcp-bridge.json");

async function readBridgeInfo() {
    let raw;
    try {
        raw = await readFile(BRIDGE_FILE, "utf8");
    } catch {
        throw new Error("未检测到运行中的「喵呜漫剧」桌面应用。请先启动桌面应用后再试。");
    }
    const info = JSON.parse(raw);
    if (!info?.port || !info?.token) throw new Error("桌面应用桥接配置无效，请重启「喵呜漫剧」桌面应用。");
    return info;
}

async function callDesktop(method, params = {}) {
    const { port, token } = await readBridgeInfo();
    let response;
    try {
        response = await fetch(`http://127.0.0.1:${port}/rpc`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ method, params }),
        });
    } catch {
        throw new Error("无法连接「喵呜漫剧」桌面应用（进程可能已退出），请重新启动桌面应用。");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
        throw new Error(data?.error || `桌面端返回错误 (HTTP ${response.status})`);
    }
    return data.result;
}

function asToolResult(data) {
    return {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
}

const server = new McpServer({
    name: "miaowu-drama",
    version: "1.0.0",
});

function registerRpcTool(name, description, inputSchema, method = name) {
    server.registerTool(name, { description, inputSchema }, async (args) => {
        const result = await callDesktop(method, args ?? {});
        return asToolResult(result);
    });
}

// ===== 应用状态与导航 =====
registerRpcTool("app_status", "查看「喵呜漫剧」桌面应用连接状态、当前页面路由、激活的漫剧项目与画布数量以及当前模型摘要。", {});

registerRpcTool("app_navigate", "切换桌面应用当前展示的页面路由，例如 /、/comic-drama/<id>、/video-reverse、/canvas、/canvas/<id>。", {
    path: z.string().describe("以 / 开头的目标路径，例如 /comic-drama/abc123、/video-reverse 或 /canvas"),
});

// ===== 喵呜漫剧工作台 =====
registerRpcTool("drama_list_projects", "列出「喵呜漫剧」中的所有漫剧项目及统计摘要。", {});

registerRpcTool("drama_get_project", "读取指定（或当前激活）漫剧项目的完整信息：剧本正文、角色/场景/道具设定清单、全部镜头提示词与生成状态。", {
    projectId: z.string().optional().describe("漫剧项目 ID；省略时自动读取当前激活项目"),
});

registerRpcTool("drama_create_project", "新建一个漫剧项目，可选同时写入剧本并自动打开该项目工作台。", {
    title: z.string().optional().describe("项目标题"),
    episodeCode: z.string().optional().describe("分集编号，默认 EP01"),
    genre: z.string().optional().describe("题材类型，例如 漫剧、真人短剧、国风动画、悬疑反转"),
    aspectRatio: z.enum(["9:16", "16:9", "1:1"]).optional().describe("画面比例，默认 9:16"),
    visualStyle: z.string().optional().describe("全局视觉画风描述"),
    script: z.string().optional().describe("初始剧本正文"),
    open: z.boolean().optional().describe("是否立即在桌面端切换到该项目，默认 true"),
});

registerRpcTool("drama_update_project", "更新漫剧项目的元信息、剧本正文或全局模型/视频参数。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    title: z.string().optional().describe("项目标题"),
    episodeCode: z.string().optional().describe("分集编号，如 EP01"),
    genre: z.string().optional().describe("题材类型"),
    aspectRatio: z.enum(["9:16", "16:9", "1:1"]).optional().describe("画面比例"),
    visualStyle: z.string().optional().describe("全局画风"),
    script: z.string().optional().describe("剧本正文"),
    defaultSeconds: z.string().optional().describe("默认单镜时长（秒），如 6、10、15"),
    resolution: z.string().optional().describe("默认分辨率，如 480、720、1080"),
    videoMode: z.enum(["reference", "frames"]).optional().describe("视频模式：reference（通用参考图）或 frames（首尾帧）"),
    textModel: z.string().optional().describe("编剧/文本模型名"),
    imageModel: z.string().optional().describe("生图模型名"),
    videoModel: z.string().optional().describe("视频模型名"),
});

registerRpcTool("drama_upsert_assets", "批量新增或更新漫剧项目中的人物 / 场景 / 道具设定（按 id 或同名自动合并，也支持 replace 全量替换）。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    mode: z.enum(["merge", "replace"]).optional().describe("merge（默认，按 id/名称更新或追加）或 replace（清空后写入）"),
    assets: z
        .array(
            z.object({
                id: z.string().optional().describe("已有资产 ID（更新时传入）"),
                kind: z.enum(["character", "scene", "prop"]).optional().describe("类型：character 人物 / scene 场景 / prop 道具"),
                name: z.string().describe("设定名称（用于 @名称 引用）"),
                description: z.string().optional().describe("简短外观或环境特征"),
                prompt: z.string().optional().describe("生成设定图/定妆图用的提示词"),
            }),
        )
        .min(1)
        .describe("要写入的设定资产列表"),
});

registerRpcTool("drama_delete_assets", "删除漫剧项目中的指定设定资产，并自动清理镜头里的悬空引用。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    assetIds: z.array(z.string()).min(1).describe("要删除的资产 ID 列表"),
});

registerRpcTool("drama_upsert_shots", "批量新增、更新或全量替换漫剧项目的分镜镜头；支持通过 assetNames 自动关联人物/场景参考图，也可从正文的 @名称 自动识别。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    mode: z.enum(["merge", "replace"]).optional().describe("merge（默认，按 id 或 sequence 更新/追加）或 replace（替换全部镜头）"),
    shots: z
        .array(
            z.object({
                id: z.string().optional().describe("已有镜头 ID（更新时传入）"),
                sequence: z.number().int().positive().optional().describe("镜头序号（merge 模式下可按序号定位更新）"),
                title: z.string().optional().describe("镜头短标题"),
                durationSeconds: z.string().optional().describe("时长（秒），如 6、10、15"),
                resolution: z.string().optional().describe("单镜分辨率覆盖（通常省略以跟随项目）"),
                videoPrompt: z.string().optional().describe("完整的镜头视频提示词（可直接包含 @角色名 / @场景名）"),
                assetIds: z.array(z.string()).optional().describe("显式绑定的参考图资产 ID 列表"),
                assetNames: z.array(z.string()).optional().describe("按名称绑定参考图（如 ['大公主', '皇宫金銮殿']，自动匹配资产 ID）"),
                includeAssetRefs: z.boolean().optional().describe("是否将绑定图片作为参考图传给视频模型，默认 true"),
            }),
        )
        .min(1)
        .describe("分镜镜头列表"),
});

registerRpcTool("drama_delete_shots", "删除指定的一个或多个分镜镜头并自动重新编号。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    shotIds: z.array(z.string()).min(1).describe("要删除的镜头 ID 列表"),
});

registerRpcTool("drama_generate_asset_image", "在桌面端异步触发生成角色/场景/道具的设定图（使用用户在桌面端配置好的生图模型与渠道，界面实时显示进度）。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    assetId: z.string().optional().describe("单个资产 ID"),
    assetIds: z.array(z.string()).optional().describe("多个资产 ID；若 assetId 和 assetIds 都省略，则为全部尚未生图的设定批量生图"),
});

registerRpcTool("drama_generate_shot_video", "在桌面端异步触发生成指定镜头的分镜视频（使用用户在桌面端配置好的视频模型与渠道，界面实时显示渲染进度）。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    shotId: z.string().optional().describe("单个镜头 ID"),
    shotIds: z.array(z.string()).optional().describe("多个镜头 ID；若 shotId 和 shotIds 都省略，则为全部未出视频的镜头按顺序批量生成"),
});

registerRpcTool("drama_send_to_canvas", "把指定（或当前）漫剧项目的角色设定与分镜一键转为无限画布项目，并可选自动打开该画布。", {
    projectId: z.string().optional().describe("项目 ID，省略时操作当前激活项目"),
    open: z.boolean().optional().describe("是否立即跳转到新建画布，默认 true"),
});

// ===== 无限画布 =====
registerRpcTool("canvas_list_projects", "列出所有无限画布项目及节点/连线数量。", {});

registerRpcTool("canvas_get_project", "读取指定（或当前）无限画布项目的完整节点与连线结构。", {
    projectId: z.string().optional().describe("画布项目 ID；省略时优先读取当前打开的画布或首个画布"),
});

registerRpcTool("canvas_create_project", "新建一个空白无限画布项目并可选立即打开。", {
    title: z.string().optional().describe("画布名称"),
    open: z.boolean().optional().describe("是否立即跳转到该画布，默认 true"),
});

registerRpcTool("canvas_apply_ops", "对指定画布批量执行节点与连线操作（add_node、update_node、delete_node、connect_nodes、delete_connections、set_viewport）。", {
    projectId: z.string().optional().describe("画布项目 ID；省略时操作当前画布"),
    ops: z
        .array(
            z.object({
                type: z.enum(["add_node", "update_node", "delete_node", "connect_nodes", "delete_connections", "set_viewport"]),
                id: z.string().optional(),
                ids: z.array(z.string()).optional(),
                nodeType: z.string().optional().describe("add_node 时可用：text / image / video / audio / config 等"),
                title: z.string().optional(),
                position: z.object({ x: z.number(), y: z.number() }).optional(),
                x: z.number().optional(),
                y: z.number().optional(),
                width: z.number().optional(),
                height: z.number().optional(),
                metadata: z.record(z.string(), z.unknown()).optional(),
                patch: z.record(z.string(), z.unknown()).optional(),
                fromNodeId: z.string().optional(),
                toNodeId: z.string().optional(),
                all: z.boolean().optional(),
                viewport: z.object({ x: z.number(), y: z.number(), k: z.number() }).optional(),
            }),
        )
        .min(1)
        .describe("画布操作指令数组"),
});

// ===== 视频反推拉片（多集短剧 + 旧→新资产替换） =====
registerRpcTool("video_reverse_list", "列出「视频反推」中的所有短剧反推项目及其分集清单（含各集 id、集数、状态、镜头数与本机视频路径 localFilePath，可直接用 read_file 查看视频）。", {});

registerRpcTool("video_reverse_get", "读取指定（或当前激活）短剧反推项目的完整信息，包括全剧共享角色/场景/道具表（用于多集命名一致）以及指定分集的 localFilePath 和镜头列表。", {
    projectId: z.string().optional().describe("短剧反推项目 ID；省略时读取当前激活或最新项目"),
    episodeId: z.string().optional().describe("分集 ID；省略时读取当前激活分集"),
    episodeNumber: z.number().int().positive().optional().describe("分集序号（1 开始）；省略时读取当前激活分集"),
});

registerRpcTool("video_reverse_save_result", "将反重力/外部 AI 分析完成的逐镜拉片与角色/场景/道具结果写入「喵呜漫剧」视频反推工作台并自动展示（含自动抓取每镜封面与资产原片参考图）。支持写入已有项目指定分集，或传 localFilePath 自动新建短剧项目/追加分集。", {
    projectId: z.string().optional().describe("已有短剧反推项目 ID；省略且未传 localFilePath 时写入当前激活项目"),
    episodeId: z.string().optional().describe("已有分集 ID"),
    episodeNumber: z.number().int().positive().optional().describe("目标分集序号（1 开始）"),
    localFilePath: z.string().optional().describe("本机视频绝对路径（当直接反推本机视频时传入，桌面端会自动载入该视频新建项目或追加分集）"),
    title: z.string().optional().describe("短剧项目标题"),
    episodeTitle: z.string().optional().describe("分集标题，如 第 1 集"),
    genre: z.string().optional().describe("题材类型，如 古风短剧、乡村悬疑、现代都市"),
    visualStyle: z.string().optional().describe("全片视觉画风与影调概括"),
    synopsis: z.string().optional().describe("1-3 句本集或全剧剧情概览"),
    script: z.string().optional().describe("反推或改写后的完整可编辑中文拍摄剧本正文（可不传 shots 单独写入剧本）"),
    assets: z
        .array(
            z.object({
                kind: z.enum(["character", "scene", "prop"]).optional().describe("character 角色 / scene 场景 / prop 道具"),
                name: z.string().describe("名称（多集同角色/场景请沿用一致名称）"),
                description: z.string().optional().describe("外观或环境特征描述"),
                voiceDescription: z.string().optional().describe("仅角色填写：音色与说话风格描述"),
                prompt: z.string().optional().describe("设定图提示词"),
            }),
        )
        .optional()
        .describe("提取的核心人物/场景/道具资产列表（会自动合并去重到全剧共享资产库）"),
    shots: z
        .array(
            z.object({
                sequence: z.number().int().positive().optional().describe("镜头序号"),
                startTime: z.string().describe("开始时间，格式 HH:MM:SS.mmm，例如 00:00:00.000"),
                endTime: z.string().describe("结束时间，格式 HH:MM:SS.mmm，例如 00:00:02.040"),
                visualSummary: z.string().describe("镜头画面详细描述"),
                scene: z.string().optional().describe("具体场景地点"),
                characters: z.array(z.string()).optional().describe("出场角色名列表"),
                dialogue: z.string().optional().describe("台词对白（含说话人与画外音标注；无则填“无”）"),
                shotSize: z.string().optional().describe("景别，如 特写/近景/中景/全景/远景"),
                composition: z.string().optional().describe("构图描述"),
                cameraAngle: z.string().optional().describe("镜头类型与机位"),
                cameraMovement: z.string().optional().describe("运镜方法，如 固定/推进/拉远/摇镜"),
                focalAndDepth: z.string().optional().describe("焦距与景深"),
                lightingAndColor: z.string().optional().describe("光影与色调"),
                editing: z.string().optional().describe("剪辑方式与字幕/文字说明"),
                soundAndMusic: z.string().optional().describe("音乐与音效"),
                storyboardFunction: z.string().optional().describe("分镜功能"),
                narrativeFunction: z.string().optional().describe("镜头叙事功能"),
                imagePrompt: z.string().optional().describe("可直接用于 AI 生图的中文提示词（不含字幕）"),
                videoPrompt: z.string().optional().describe("可直接用于 AI 生视频的中文完整分镜提示词（不含字幕）"),
            }),
        )
        .optional()
        .describe("逐镜头拉片分析数组（仅反推剧本或只更新商业级分镜时可省略）"),
    storyboardShots: z
        .array(
            z.object({
                title: z.string().optional().describe("片段标题"),
                durationSeconds: z.string().optional().describe("时长秒数，如 15"),
                videoPrompt: z.string().describe("完整商业级 ≤15s 分镜提示词（含高清防脏头、@角色锚点与时间轴硬切）"),
                assetNames: z.array(z.string()).optional().describe("本段引用的角色/场景/道具名称"),
                startSeconds: z.number().optional().describe("对照原片起始秒数"),
                endSeconds: z.number().optional().describe("对照原片结束秒数"),
            }),
        )
        .optional()
        .describe("直接写入第 4 步「分镜出片」的 ≤15s 商业级分镜数组"),
    replaceAssets: z.boolean().optional().describe("为 true 时先清空旧资产库再用传入的 assets 完整重建，默认 false（合并）"),
    open: z.boolean().optional().describe("写入后是否立即跳转到 /video-reverse/<projectId> 展示，默认 true"),
});

registerRpcTool("video_reverse_upsert_assets", "批量新增或更新视频反推项目的角色/场景/道具设定与替换描述词（targetName/targetPrompt/voiceDescription），可选立即触发 AI 重新生图。", {
    projectId: z.string().optional().describe("短剧反推项目 ID；省略时使用当前激活项目"),
    assets: z
        .array(
            z.object({
                id: z.string().optional().describe("已有资产 ID（省略时按名称匹配）"),
                kind: z.enum(["character", "scene", "prop"]).optional().describe("character 角色 / scene 场景 / prop 道具"),
                name: z.string().optional().describe("原片资产名称"),
                description: z.string().optional().describe("外观或环境特征摘要"),
                voiceDescription: z.string().optional().describe("角色音色描述"),
                prompt: z.string().optional().describe("原默认设定图提示词"),
                targetName: z.string().optional().describe("替换后的新名称（联动后续分镜 @名称）"),
                targetPrompt: z.string().optional().describe("定制新形象生图描述词"),
            }),
        )
        .min(1)
        .describe("要更新或新增的资产列表"),
    generate: z.boolean().optional().describe("更新后是否立即为这些资产触发 AI 生成新图，默认 false"),
    useSourceReference: z.boolean().optional().describe("生图时是否参考左侧原片旧图（图生图），默认 false"),
    model: z.string().optional().describe("指定生图模型 ID；省略时沿用项目或全局默认生图模型"),
    size: z.string().optional().describe("画面比例，如 1:1、3:4、16:9；省略时角色/道具沿用项目默认，场景默认 16:9"),
});

const transport = new StdioServerTransport();
server.connect(transport).catch((error) => {
    console.error("MCP 服务启动失败", error);
    process.exitCode = 1;
});
