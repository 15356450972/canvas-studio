import { useContext, useMemo, useRef, useState } from "react";
import { App, Checkbox, Input, Modal } from "antd";
import { X } from "lucide-react";
import { useAssetStore, type TextAsset } from "@/stores/use-asset-store";
import { getProjectEpisodes, useComicDramaStore } from "@/stores/use-comic-drama-store";
import { MentionTextarea, type MentionTextareaHandle } from "@/pages/comic-drama/components/mention-textarea";
import { collectShotAssetIds } from "@/pages/comic-drama/comic-drama-ai";
import { CanvasDramaAssets, dramaAssetKinds, shotScript } from "./use-canvas-drama-assets";

export function CanvasTextEditor({ asset, inDrama, onClose }: { asset: TextAsset; inDrama: boolean; onClose: () => void }) {
    const { message } = App.useApp();
    const script = inDrama && !!asset.metadata?.shotId;
    const mentionRef = useRef<MentionTextareaHandle>(null);
    const materials = useContext(CanvasDramaAssets);
    const getProject = () => useComicDramaStore.getState().projects.find((project) => project.id === asset.metadata?.dramaProjectId);
    const [projectSnapshot] = useState(() => (script ? getProject() : undefined));
    const initialShot =
        projectSnapshot &&
        getProjectEpisodes(projectSnapshot)
            .find((ep) => ep.id === asset.metadata?.episodeId)
            ?.shots.find((item) => item.id === asset.metadata?.shotId);
    const [assetIds, setAssetIds] = useState(initialShot?.assetIds || []);
    const [includeRefs, setIncludeRefs] = useState(initialShot?.includeAssetRefs !== false);
    const [original] = useState(() => (inDrama && !script ? getProject()?.assets.find((item) => item.id === asset.metadata?.dramaAssetId) : undefined));
    const [title, setTitle] = useState(asset.title);
    const [description, setDescription] = useState(original?.description || "");
    const [content, setContent] = useState(inDrama && !script ? original?.prompt || "" : asset.data.content);
    const candidates = useMemo(() => {
        if (!projectSnapshot) return [];
        const covers = new Map(materials?.filter((entry) => entry.kind === "image").map((entry) => [entry.metadata?.dramaAssetId, entry.coverUrl]));
        return projectSnapshot.assets.map((item) => ({ ...item, imageUrl: covers.get(item.id) || item.imageUrl }));
    }, [projectSnapshot, materials]);
    const matchMentions = () => {
        if (!initialShot || !projectSnapshot) return;
        const matched = collectShotAssetIds(projectSnapshot, { ...initialShot, videoPrompt: content, assetIds });
        if (matched.length === assetIds.length) return message.info("没有新的唯一匹配，请输入 @ 从列表中选择");
        setAssetIds(matched);
    };
    const destination = script ? "分集视频" : inDrama ? "本剧资产库" : "我的素材";
    const save = () => {
        if (script) {
            const project = getProject();
            const episodes = project ? getProjectEpisodes(project) : [];
            const episode = episodes.find((item) => item.id === asset.metadata?.episodeId);
            const shot = episode?.shots.find((item) => item.id === asset.metadata?.shotId);
            if (
                !project ||
                !episode ||
                !shot ||
                !initialShot ||
                shotScript(shot) !== asset.data.content ||
                shot.includeAssetRefs !== initialShot.includeAssetRefs ||
                shot.assetIds.length !== initialShot.assetIds.length ||
                shot.assetIds.some((id, i) => id !== initialShot.assetIds[i]) ||
                assetIds.some((id) => !project.assets.some((item) => item.id === id))
            ) {
                return message.warning("分镜已变更，请重新打开后编辑");
            }
            if (content !== asset.data.content || assetIds !== initialShot.assetIds || includeRefs !== (initialShot.includeAssetRefs !== false)) {
                useComicDramaStore.getState().updateProject(project.id, {
                    episodes: episodes.map((ep) =>
                        ep.id !== episode.id
                            ? ep
                            : {
                                  ...ep,
                                  shots: ep.shots.map((item) => (item.id === shot.id ? { ...item, videoPrompt: content === asset.data.content ? shot.videoPrompt : content, assetIds, includeAssetRefs: includeRefs } : item)),
                              },
                    ),
                });
            }
        } else if (inDrama) {
            const project = getProject();
            const latest = project?.assets.find((item) => item.id === original?.id);
            if (!project || !original || !latest || latest.prompt !== original.prompt || latest.description !== original.description) {
                return message.warning("资产已变更，请重新打开后编辑");
            }
            useComicDramaStore.getState().updateProject(project.id, {
                assets: project.assets.map((item) => (item.id === original.id ? { ...item, description, prompt: content } : item)),
            });
        } else {
            const store = useAssetStore.getState();
            const latest = store.assets.find((item) => item.id === asset.id);
            if (latest?.kind !== "text" || latest.data.content !== asset.data.content || latest.title !== asset.title) {
                return message.warning("素材已变更，请重新打开后编辑");
            }
            store.updateAsset(asset.id, { title: title.trim(), data: { content } });
        }
        message.success(`已保存到${destination}`);
        onClose();
    };

    return (
        <Modal
            open
            centered
            width={680}
            title={script ? `编辑分镜脚本 · ${title}` : inDrama ? `编辑设定 · ${title}` : "编辑文本素材"}
            okText={`保存到${destination}`}
            cancelText="取消"
            onCancel={onClose}
            onOk={save}
            okButtonProps={{ disabled: script ? !content.trim() : inDrama ? !original : !title.trim() || !content.trim() }}
        >
            <div className="my-4 space-y-4" data-canvas-shortcuts-ignore>
                {!script && (
                    <label className="block">
                        <span className="mb-1.5 block text-sm font-medium">{inDrama ? "资产特征" : "素材名称"}</span>
                        {inDrama ? <Input.TextArea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="简要描述这项资产的特征" /> : <Input value={title} onChange={(event) => setTitle(event.target.value)} />}
                    </label>
                )}
                {script ? (
                    <>
                        <div className="flex items-center gap-2 text-xs">
                            <span className="mr-auto font-medium">镜头视频提示词</span>
                            <button type="button" onClick={() => mentionRef.current?.triggerMention()} className="rounded-md px-2 py-1 text-primary hover:bg-accent">
                                @ 引用资产
                            </button>
                            <button type="button" onClick={matchMentions} className="rounded-md px-2 py-1 hover:bg-accent" title="按脚本里的完整名称补充关联">
                                匹配已有 @
                            </button>
                        </div>
                        <div className="flex h-[36vh] flex-col rounded-xl border border-border focus-within:border-primary">
                            <MentionTextarea
                                ref={mentionRef}
                                ariaLabel="镜头视频提示词"
                                value={content}
                                onChange={setContent}
                                assets={candidates}
                                boundAssetIds={assetIds}
                                onMentionAsset={(id) => setAssetIds((ids) => (ids.includes(id) ? ids : [...ids, id]))}
                                className="text-sm leading-6"
                                placeholder="输入 @ 选择人物、场景或道具"
                            />
                        </div>
                        <div className="flex items-center justify-between text-xs">
                            <span>关联资产（{assetIds.length}）</span>
                            <Checkbox checked={includeRefs} onChange={(e) => setIncludeRefs(e.target.checked)}>
                                插入画布和生成视频时附带设定图
                            </Checkbox>
                        </div>
                        <div className="flex max-h-[18vh] flex-wrap gap-2 overflow-y-auto">
                            {assetIds.map((id) => {
                                const item = candidates.find((candidate) => candidate.id === id);
                                return (
                                    <span key={id} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-xs">
                                        {item?.imageUrl && <img src={item.imageUrl} alt="" className="size-6 rounded object-contain" />}
                                        {item && <span className="shrink-0 text-muted-foreground">{dramaAssetKinds[item.kind]}</span>}
                                        <span className="truncate">{item?.name || "资产已删除"}</span>
                                        {!item?.imageUrl && <span className="shrink-0 text-muted-foreground">无图</span>}
                                        <button type="button" aria-label={`解除关联 ${item?.name || "已删除资产"}`} onClick={() => setAssetIds((ids) => ids.filter((value) => value !== id))} className="rounded p-1 hover:bg-accent">
                                            <X size={12} />
                                        </button>
                                    </span>
                                );
                            })}
                            {!assetIds.length && <span className="text-xs text-muted-foreground">尚未关联。输入 @ 选择资产，或匹配已粘贴的脚本。</span>}
                        </div>
                    </>
                ) : (
                    <label className="block">
                        <span className="mb-1.5 block text-sm font-medium">{inDrama ? "设定图提示词" : "文本内容"}</span>
                        <Input.TextArea value={content} onChange={(event) => setContent(event.target.value)} rows={10} className="!max-h-[40vh] !leading-6" placeholder={inDrama ? "留空使用默认设定" : "输入文本内容"} />
                    </label>
                )}
                <p className="text-xs text-muted-foreground">{script ? "保存会更新该镜头的提示词和关联。移除关联不改正文，已有画布节点保持不变。" : `保存会更新${destination}中的原文，已插入画布的节点保持不变。`}</p>
            </div>
        </Modal>
    );
}
