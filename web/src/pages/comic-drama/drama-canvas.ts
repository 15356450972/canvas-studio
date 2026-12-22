import { arrangeDramaScripts } from "@/lib/canvas/canvas-drama-scripts";
import { createCanvasNode } from "@/lib/canvas/canvas-node-factory";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { buildCanvasFromDramaAsset } from "./comic-drama-ai";
import { nodeBounds } from "@/lib/canvas/canvas-node-geometry";
import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { getActiveEpisode, useComicDramaStore, type ComicDramaProject } from "@/stores/use-comic-drama-store";

export function sendDramaToCanvas(project: ComicDramaProject, content?: Pick<CanvasProject, "nodes" | "connections">) {
    const canvas = useCanvasStore.getState();
    if (!canvas.hydrated) throw new Error("画布数据尚未就绪，请稍后重试");
    const linked = project.canvasProjectId && canvas.openProject(project.canvasProjectId);
    if (!linked) {
        const id = canvas.importProject({
            title: `${project.title || "未命名漫剧"} · 无限画布`,
            nodes: content?.nodes,
            connections: content?.connections,
            viewport: content && { x: 80, y: 100, k: 1 },
        });
        useComicDramaStore.getState().updateProject(project.id, { canvasProjectId: id });
        return id;
    }
    if (content?.nodes.length) {
        // 只在主动发送时追加到已有内容右侧，保留原节点、连线和手动排版。
        const incoming = nodeBounds(content.nodes);
        const left = linked.nodes.length ? nodeBounds(linked.nodes).right + 120 : 80;
        const added = content.nodes.map((node) => ({
            ...node,
            position: { x: left + node.position.x - incoming.left, y: 100 + node.position.y - incoming.top },
        }));
        canvas.updateProject(linked.id, {
            nodes: [...linked.nodes, ...added],
            connections: [...linked.connections, ...content.connections],
            viewport: { x: 80 - left, y: 0, k: 1 },
        });
    }
    return linked.id;
}

// 一键创作的镜头还没有首帧或成片。复用画布的分镜排版，把已有图片和文字设定接入本镜。
export function buildWritingCanvas(project: ComicDramaProject) {
    const episode = getActiveEpisode(project);
    const assets = new Map(project.assets.map((item) => [item.id, item]));
    const byId = new Map<string, CanvasNodeData>();
    const origin = { x: 0, y: 0 };
    const scripts = project.shots.map((shot) => ({
        ...createCanvasNode(CanvasNodeType.Text, origin, { content: shot.videoPrompt || shot.imagePrompt, status: "success", dramaScript: true }),
        title: `第${episode.number}集 · 镜${shot.sequence} ${shot.title}`,
    }));
    const references = project.shots.map((shot) =>
        shot.includeAssetRefs === false
            ? []
            : shot.assetIds.flatMap((id) => {
                  const asset = assets.get(id);
                  if (!asset) return [];
                  if (!byId.has(id)) {
                      const node = asset.imageUrl || asset.storageKey ? buildCanvasFromDramaAsset(project, asset).nodes[0] : createCanvasNode(CanvasNodeType.Text, origin, { content: asset.description || asset.prompt || asset.name, status: "success" });
                      byId.set(id, { ...node, title: asset.name });
                  }
                  return [byId.get(id)!];
              }),
    );
    return arrangeDramaScripts(scripts, references, { model: project.imageModel || undefined, size: project.imageSize || project.aspectRatio }, true);
}
