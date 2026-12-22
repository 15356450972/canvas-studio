import { useEffect, useRef, useState } from "react";
import { App, Checkbox, Modal, Select } from "antd";
import { Check, ChevronLeft, ChevronRight, Clapperboard, ImagePlus, LoaderCircle, Pause, Play, Square, Upload } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { cn } from "@/lib/utils";
import { uploadImage } from "@/services/image-storage";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useComicDramaStore, type ComicDramaImageMedia, type ComicDramaProject, type ComicDramaShot } from "@/stores/use-comic-drama-store";

import { shotImageDescription as promptOf } from "../comic-drama-ai";
import { assetKinds } from "./studio-asset-card";

const tool = "inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40";
const primary = "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45";
const keyOf = (image: ComicDramaImageMedia) => image.storageKey || image.url;

function framesOf(shot: ComicDramaShot) {
    const versions = shot.imageHistory || [];
    if (!shot.image || versions.some((frame) => keyOf(frame) === keyOf(shot.image!))) return versions;
    return [shot.image, ...versions];
}

type Props = {
    project: ComicDramaProject;
    active: ComicDramaShot;
    batchLabel: string;
    settings: React.ReactNode;
    onPatch: (id: string, values: Partial<ComicDramaShot>) => void;
    onSelect: (id: string) => void;
    onGenerate: (shots: ComicDramaShot[]) => void;
    onStop: () => void;
    onClose: () => void;
};

export function StudioStoryboardPreview({ project, active, batchLabel, settings, onPatch, onSelect, onGenerate, onStop, onClose }: Props) {
    const { message, modal } = App.useApp();
    const config = useEffectiveConfig();
    const openConfig = useConfigStore((s) => s.openConfigDialog);
    const update = useComicDramaStore((s) => s.updateProject);
    const [checked, setChecked] = useState([active.id]);
    const [playing, setPlaying] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [viewed, setViewed] = useState<Record<string, string>>({});
    const upload = useRef<HTMLInputElement>(null);
    const currentCard = useRef<HTMLDivElement>(null);
    const shots = project.shots;
    const index = shots.findIndex((shot) => shot.id === active.id);
    const selected = shots.filter((shot) => checked.includes(shot.id));
    const selectedNumbers = selected.map((shot) => shot.sequence).join("、");
    const missing = selected.filter((shot) => !promptOf(shot));
    const imageCount = selected.reduce((n, shot) => n + Number(shot.imageCount || project.imageCount || "1"), 0);
    const ready = shots.filter((shot) => framesOf(shot).length);
    const frames = framesOf(active);
    const shown = (shot: ComicDramaShot) => {
        const items = framesOf(shot);
        return items.find((frame) => keyOf(frame) === viewed[shot.id]) || shot.image || items.at(-1);
    };
    const frame = shown(active);
    const adopted = frame && active.image && keyOf(frame) === keyOf(active.image);
    const locked = Boolean(batchLabel) || uploading;
    const patch = (values: Partial<ComicDramaShot>) => onPatch(active.id, values);
    const select = (shot: ComicDramaShot) => {
        setPlaying(false);
        if (!locked && checked.length === 1 && checked[0] === active.id) setChecked([shot.id]);
        onSelect(shot.id);
    };

    useEffect(() => {
        currentCard.current?.scrollIntoView({ block: "nearest" });
    }, [active.id]);
    useEffect(() => {
        if (!playing) return;
        const timer = window.setTimeout(
            () => {
                const next = shots[index + 1];
                if (next) onSelect(next.id);
                else setPlaying(false);
            },
            Number(active.durationSeconds || project.defaultSeconds) * 1000,
        );
        return () => window.clearTimeout(timer);
    }, [active.id, active.durationSeconds, index, playing, shots, project.defaultSeconds, onSelect]);

    const adopt = () => {
        if (!frame || adopted) return;
        const commit = () => patch({ image: frame, imageHistory: frames, usePrevLastFrame: !!frame.tailFrame });
        if (!active.image) return commit();
        modal.confirm({
            title: active.usePrevLastFrame ? "替换上一镜尾帧？" : "替换当前视频参考图？",
            content: "原图仍保留在候选版本里。此操作只影响下次生成的视频。",
            okText: "采用新图",
            cancelText: "取消",
            onOk: commit,
        });
    };
    const addLocal = async (file: File) => {
        setUploading(true);
        try {
            const image = await uploadImage(file);
            patch({ imageHistory: [...frames, image], imageStatus: "success", imageError: undefined });
            setViewed((prev) => ({ ...prev, [active.id]: keyOf(image) }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取分镜图失败");
        } finally {
            setUploading(false);
        }
    };

    return (
        <Modal
            open
            centered
            footer={null}
            width="min(1180px, 96vw)"
            onCancel={onClose}
            title={
                <div className="flex items-center gap-2">
                    <Clapperboard size={18} className="text-primary" />
                    分镜预演
                    <span className="truncate text-xs font-normal text-muted-foreground">
                        {project.episodeCode}　{ready.length} / {shots.length} 镜有图　·　全片 {shots.reduce((n, s) => n + Number(s.durationSeconds || project.defaultSeconds), 0)} 秒
                    </span>
                </div>
            }
        >
            <div className="mt-4 flex flex-col gap-3 text-foreground">
                <div className="flex flex-wrap items-center gap-2 border-y border-border/70 py-2">
                    <button className={tool} disabled={locked || playing} onClick={() => setChecked(checked.length === shots.length ? [] : shots.map((shot) => shot.id))}>
                        {checked.length === shots.length ? "取消全选" : "全选"}
                    </button>
                    <button className={tool} disabled={locked || playing} onClick={() => setChecked(shots.filter((shot) => !framesOf(shot).length && promptOf(shot)).map((s) => s.id))}>
                        选缺图镜头
                    </button>
                    <span className="mr-auto max-w-56 truncate text-xs text-muted-foreground" title={selectedNumbers}>
                        已选 {selected.length} 镜{selectedNumbers && ` · ${selectedNumbers}`}
                    </span>
                    <ModelPicker
                        config={config}
                        capability="image"
                        value={project.imageModel || config.imageModel}
                        onChange={(imageModel) => update(project.id, { imageModel })}
                        onMissingConfig={() => openConfig(false, "channels")}
                        className="!h-8 !max-w-[180px] !border-0 !text-xs !shadow-none"
                    />
                    {settings}
                    {batchLabel && !batchLabel.startsWith("分镜预演") ? (
                        <span className="text-xs text-muted-foreground">{batchLabel} 进行中</span>
                    ) : batchLabel ? (
                        <button className={cn(tool, "text-destructive")} onClick={onStop}>
                            <Square size={12} />
                            {batchLabel} · 停止
                        </button>
                    ) : (
                        <button className={primary} disabled={locked || playing || !selected.length || !!missing.length} onClick={() => onGenerate(selected)}>
                            <ImagePlus size={15} />
                            生成预演图 ({imageCount} 张)
                        </button>
                    )}
                </div>
                <div className="grid h-[min(64vh,630px)] min-h-[390px] grid-cols-[minmax(250px,0.85fr)_minmax(0,1.4fr)] gap-5 max-md:grid-cols-1 max-md:overflow-y-auto">
                    <div className="studio-scrollbar grid auto-rows-min grid-cols-1 gap-3 overflow-y-auto p-1 pr-2 lg:grid-cols-2 max-md:max-h-52">
                        {shots.map((shot) => {
                            const image = shown(shot);
                            return (
                                <div key={shot.id} ref={shot.id === active.id ? currentCard : null} className={cn("relative overflow-hidden rounded-xl border border-border", shot.id === active.id && "border-primary ring-1 ring-primary")}>
                                    <div className="absolute top-2 left-2 z-10 grid place-items-center rounded bg-card/95 p-0.5">
                                        <Checkbox
                                            disabled={locked || playing}
                                            aria-label={`选择片段 ${shot.sequence}`}
                                            checked={checked.includes(shot.id)}
                                            onChange={(e) => setChecked(e.target.checked ? [...checked, shot.id] : checked.filter((id) => id !== shot.id))}
                                        />
                                    </div>
                                    <button className="flex w-full cursor-pointer flex-col text-left" onClick={() => select(shot)}>
                                        <div className="relative flex aspect-video w-full overflow-hidden items-center justify-center bg-muted/70">
                                            {image ? (
                                                <img src={image.url} alt={shot.title} className="absolute inset-0 size-full object-contain" />
                                            ) : (
                                                <span className="text-2xl font-light tabular-nums text-muted-foreground/40">{String(shot.sequence).padStart(2, "0")}</span>
                                            )}
                                            <span className="absolute right-2 bottom-2 rounded bg-card/95 px-1.5 text-[11px] text-muted-foreground">{shot.durationSeconds}s</span>
                                        </div>
                                        <div className="w-full p-2 text-xs">
                                            <div className="truncate font-medium">
                                                {shot.sequence} · {shot.title}
                                            </div>
                                            <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                                                {shot.imageStatus === "loading" ? (
                                                    <>
                                                        <LoaderCircle size={12} className="animate-spin" />
                                                        生成中
                                                    </>
                                                ) : shot.imageError ? (
                                                    <span className="text-destructive">生成失败</span>
                                                ) : shot.image ? (
                                                    <span className="text-primary">{shot.usePrevLastFrame ? "已用尾帧" : "已采用"}</span>
                                                ) : image ? (
                                                    "待选图"
                                                ) : promptOf(shot) ? (
                                                    "待生成"
                                                ) : (
                                                    "缺画面描述"
                                                )}
                                                {!!shot.imageHistory?.length && <span className="ml-auto">{framesOf(shot).length} 版</span>}
                                            </div>
                                        </div>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                    <div className="flex min-h-0 min-w-0 flex-col gap-2 max-md:min-h-[460px]">
                        <div className="flex items-center gap-1">
                            <h3 className="mr-auto truncate text-sm font-semibold">
                                片段 {active.sequence} · {active.title}
                            </h3>
                            <button className={tool} disabled={index <= 0} aria-label="上一镜" onClick={() => select(shots[index - 1])}>
                                <ChevronLeft size={16} />
                            </button>
                            <button
                                className={tool}
                                disabled={locked}
                                onClick={() => {
                                    if (!playing) onSelect(shots[0].id);
                                    setPlaying(!playing);
                                }}
                            >
                                {playing ? (
                                    <>
                                        <Pause size={14} />
                                        停止连播
                                    </>
                                ) : (
                                    <>
                                        <Play size={14} />
                                        按时长连播
                                    </>
                                )}
                            </button>
                            <button className={tool} disabled={index === shots.length - 1} aria-label="下一镜" onClick={() => select(shots[index + 1])}>
                                <ChevronRight size={16} />
                            </button>
                        </div>
                        <div className="relative flex min-h-[120px] flex-1 items-center justify-center overflow-hidden rounded-xl bg-muted/65">
                            {frame ? (
                                <img src={frame.url} alt="分镜预览" className="size-full object-contain" />
                            ) : (
                                <div className="max-w-md px-5 text-center text-sm leading-6 text-muted-foreground">
                                    <Clapperboard className="mx-auto mb-2 text-primary/70" size={26} />
                                    <p className="line-clamp-3">{promptOf(active) || "先写下画面描述，或导入本地图片"}</p>
                                </div>
                            )}
                            <span className="absolute top-3 left-3 rounded-md bg-card/90 px-2 py-1 text-xs">
                                {active.shotSize} · {active.cameraMove} · {active.durationSeconds}s
                            </span>
                            {playing && active.dialogue && <p className="absolute bottom-3 mx-4 rounded-md bg-card/90 px-3 py-1 text-sm">{active.dialogue}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="studio-scrollbar flex min-w-0 flex-1 gap-1.5 overflow-x-auto p-1">
                                {frames.map((item, i) => (
                                    <button
                                        key={keyOf(item)}
                                        aria-label={`查看第 ${i + 1} 版`}
                                        disabled={playing}
                                        onClick={() => setViewed({ ...viewed, [active.id]: keyOf(item) })}
                                        className={cn("relative h-10 w-14 shrink-0 cursor-pointer overflow-hidden rounded-lg bg-muted", frame && keyOf(frame) === keyOf(item) && "ring-2 ring-primary")}
                                    >
                                        <img src={item.url} className="size-full object-contain" alt="" />
                                        {active.image && keyOf(active.image) === keyOf(item) && <Check className="absolute right-0 bottom-0 rounded bg-primary text-primary-foreground" size={15} />}
                                    </button>
                                ))}
                            </div>
                            <input
                                hidden
                                type="file"
                                accept="image/*"
                                ref={upload}
                                onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) void addLocal(file);
                                    e.target.value = "";
                                }}
                            />
                            <button className={tool} disabled={locked || playing} onClick={() => upload.current?.click()}>
                                <Upload size={14} />
                                导入图片
                            </button>
                            <button className={cn(primary, "aria-disabled:cursor-default aria-disabled:opacity-60")} aria-disabled={!!adopted} disabled={!frame || playing || locked} onClick={adopt}>
                                {adopted ? "已用作视频参考" : "用作视频参考"}
                            </button>
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                            <span className="shrink-0 font-medium">本镜资产</span>
                            <Select
                                aria-label="本镜资产"
                                mode="multiple"
                                className="min-w-0 flex-1"
                                maxTagCount="responsive"
                                placeholder="搜索人物、场景、道具"
                                showSearch={{ optionFilterProp: "label" }}
                                disabled={locked || playing}
                                value={active.assetIds}
                                onChange={(assetIds) => patch({ assetIds })}
                                options={project.assets.map((asset) => ({ value: asset.id, label: asset.name, asset }))}
                                optionRender={({ data: { asset } }) => (
                                    <div className="flex items-center gap-2 text-xs">
                                        {asset.imageUrl && <img src={asset.imageUrl} className="size-6 rounded object-cover" alt="" />}
                                        <span className="text-muted-foreground">{assetKinds[asset.kind].label}</span>
                                        <span className="truncate">{asset.name}</span>
                                        {!asset.imageUrl && <span className="ml-auto shrink-0 text-muted-foreground">仅文字</span>}
                                    </div>
                                )}
                            />
                            <Checkbox disabled={locked || playing} checked={active.includeAssetRefs !== false} onChange={(e) => patch({ includeAssetRefs: e.target.checked })}>
                                <span className="text-xs">生图和视频附带设定图</span>
                            </Checkbox>
                        </div>
                        <span className="text-xs font-medium">画面提示词</span>
                        <textarea
                            aria-label="画面提示词"
                            rows={3}
                            value={active.imagePrompt}
                            placeholder={active.visualDescription || active.videoPrompt || "描述这个镜头的构图、动作与光线"}
                            disabled={locked || playing}
                            onChange={(event) => patch({ imagePrompt: event.target.value })}
                            className="studio-scrollbar w-full resize-none rounded-xl border border-border bg-background p-3 text-[13px] leading-5 outline-none focus:border-primary"
                        />
                        {active.imageError && (
                            <p role="alert" className="max-h-12 overflow-auto text-xs text-destructive">
                                {active.imageError}
                            </p>
                        )}
                    </div>
                </div>
                <p className="text-xs text-muted-foreground">
                    {missing.length ? `片段 ${missing.map((shot) => shot.sequence).join("、")} 缺少画面描述，请补充或取消勾选。` : "勾选的镜头分别调用生图模型，相邻镜头共享画面描述。连播仅在本地预览，采用后才会用作视频参考。"}
                </p>
            </div>
        </Modal>
    );
}
