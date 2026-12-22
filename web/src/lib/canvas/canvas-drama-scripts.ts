import { nanoid } from "nanoid";
import { getNodeSpec } from "@/constant/canvas";
import { createCanvasNode } from "./canvas-node-factory";
import { fitNodeSize } from "./canvas-node-size";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";

export function dramaComposerContent(script: CanvasNodeData, images: CanvasNodeData[]) {
    return [`@[node:${script.id}]`, ...images.map((image) => `${image.title} 对应 @[node:${image.id}]`)].join("\n");
}

// 左侧放脚本和设定图，右侧每镜一个生成配置。共用图片只排一次，连线按镜头分别建立。
export function arrangeDramaScripts(scripts: CanvasNodeData[], imagesByShot: CanvasNodeData[][], defaults: CanvasNodeMetadata, includeTextOnly = false) {
    const nodes: CanvasNodeData[] = [];
    const connections: CanvasConnection[] = [];
    const placed = new Set<string>();
    const spec = getNodeSpec(CanvasNodeType.Config);
    let y = 0;
    scripts.forEach((script, index) => {
        const top = y;
        const images = imagesByShot[index];
        const inputs = [script, ...images];
        for (const input of inputs) {
            if (placed.has(input.id)) continue;
            placed.add(input.id);
            const { width, height } = fitNodeSize(input.width, input.height, script.width, script.height);
            nodes.push({ ...input, width, height, position: { x: script.width - width, y } });
            y += height + 64;
        }
        if (!images.length && !includeTextOnly) return;
        const config = createCanvasNode(
            CanvasNodeType.Config,
            { x: script.width + 96 + spec.width / 2, y: (top + y - 64) / 2 },
            { ...defaults, composerContent: dramaComposerContent(script, images) },
        );
        config.title = `${script.title} · ${config.title}`;
        nodes.push(config);
        for (const input of inputs) connections.push({ id: nanoid(), fromNodeId: input.id, toNodeId: config.id });
    });
    return { nodes, connections };
}
