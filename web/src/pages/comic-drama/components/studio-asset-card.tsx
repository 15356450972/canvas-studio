import { useRef, useState } from "react";
import { App, Input, Select, Tooltip } from "antd";
import { Box, FolderPlus, ImagePlus, Layers, LoaderCircle, Mountain, Pencil, RefreshCw, Sparkles, Trash2, Upload, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { getProjectEpisodes, useComicDramaStore, type ComicDramaAsset, type ComicDramaAssetKind } from "@/stores/use-comic-drama-store";

export const assetKinds = {
    character: { label: "人物", icon: UserRound, hint: "外貌、发型、服饰与气质", format: "人物十格设定图", color: "text-primary" },
    scene: { label: "场景", icon: Mountain, hint: "空间布局、光线与氛围", format: "空景概念图", color: "text-sky-600 dark:text-sky-300" },
    prop: { label: "道具", icon: Box, hint: "外形、材质与标志性细节", format: "多视角道具图", color: "text-amber-700 dark:text-amber-300" },
};
const kinds = Object.entries(assetKinds).map(([value, meta]) => ({ value, label: meta.label }));
const tool = "inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg p-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";
type Props = {
    projectId: string;
    asset: ComicDramaAsset;
    batchBusy: boolean;
    onEdit: (asset: ComicDramaAsset, files?: File[]) => void;
    onGenerate: (id: string) => void;
    onRename: (id: string, name: string) => void;
    onPreview: (url: string, title: string) => void;
    onImage: (action: "upload" | "library" | "collect") => void;
};

export function StudioAssetCard({ projectId, asset, batchBusy, onEdit, onGenerate, onRename, onPreview, onImage }: Props) {
    const { modal } = App.useApp();
    const mutate = useComicDramaStore((s) => s.mutateProject);
    const filePicker = useRef<HTMLInputElement>(null);
    const [drag, setDrag] = useState(false);
    const [name, setName] = useState<string | null>(null);
    const meta = assetKinds[asset.kind];
    const Icon = meta.icon;
    const busy = batchBusy || asset.status === "loading";
    const refs = asset.referenceImages ?? [];
    const patch = (values: Partial<ComicDramaAsset>) =>
        mutate(projectId, (current) => ({
            ...current,
            assets: current.assets.map((item) => (item.id === asset.id ? { ...item, ...values } : item)),
        }));
    const remove = () =>
        modal.confirm({
            title: `删除${meta.label}「${asset.name}」？`,
            content: "这会移除该资产及其在各集分镜中的关联，已生成的视频保留。",
            okText: "删除",
            cancelText: "取消",
            okButtonProps: { danger: true },
            onOk: () =>
                mutate(projectId, (current) => ({
                    ...current,
                    assets: current.assets.filter((item) => item.id !== asset.id),
                    episodes: getProjectEpisodes(current).map((ep) => ({
                        ...ep,
                        shots: ep.shots.map((shot) => ({ ...shot, assetIds: shot.assetIds.filter((id) => id !== asset.id) })),
                    })),
                })),
        });
    return (
        <article
            aria-label={asset.name}
            className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card transition hover:border-primary/50"
            onDragOver={(event) => {
                if (!event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = busy ? "none" : "copy";
                setDrag(!busy);
            }}
            onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag(false);
            }}
            onDrop={(event) => {
                event.preventDefault();
                setDrag(false);
                if (!busy && event.dataTransfer.files.length) onEdit(asset, Array.from(event.dataTransfer.files));
            }}
        >
            {drag && (
                <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-card/95 text-sm font-medium text-primary">
                    <ImagePlus />
                    松开添加生图参考
                </div>
            )}
            <div className="flex items-center gap-1 px-3 py-2">
                <Icon className={cn("size-4 shrink-0", meta.color)} />
                <Input
                    variant="borderless"
                    aria-label="资产名称"
                    placeholder="资产名称"
                    value={name ?? asset.name}
                    disabled={busy}
                    onChange={(e) => setName(e.target.value)}
                    onBlur={() => {
                        if (name !== null) onRename(asset.id, name);
                        setName(null);
                    }}
                    onPressEnter={(e) => e.currentTarget.blur()}
                    className="!min-w-0 !px-1 !text-sm !font-semibold"
                />
                <Select<ComicDramaAssetKind> aria-label="资产类型" variant="borderless" size="small" disabled={busy} value={asset.kind} options={kinds} onChange={(kind) => patch({ kind })} className="w-[72px] shrink-0 [&_.ant-select-content]:!text-xs" />
                <button title="编辑资产与出现集数" aria-label="编辑资产" className={tool} disabled={busy} onClick={() => onEdit(asset)}>
                    <Pencil size={14} />
                </button>
            </div>
            <div className="relative mx-3 flex aspect-[16/10] items-center justify-center overflow-hidden rounded-xl bg-muted/65">
                {asset.imageUrl ? (
                    <button className="size-full cursor-zoom-in" title="放大查看设定图" onClick={() => onPreview(asset.imageUrl!, asset.name)}>
                        <img src={asset.imageUrl} alt={asset.name} className="size-full object-contain" />
                    </button>
                ) : (
                    <button
                        disabled={busy}
                        className="flex size-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs text-muted-foreground hover:border-primary/60 hover:bg-accent"
                        onClick={() => onEdit(asset, [])}
                    >
                        <Icon className={cn("mb-1 size-7 opacity-70", meta.color)} strokeWidth={1.4} />
                        <span className="font-medium text-foreground">{meta.format}</span>
                        <span>{refs.length ? "查看已保存的参考图" : "点击或拖入参考图"}</span>
                    </button>
                )}
                {asset.status === "loading" && (
                    <span className="absolute inset-0 flex items-center justify-center gap-2 bg-card/85 text-xs text-primary">
                        <LoaderCircle className="size-4 animate-spin" />
                        正在生成设定图…
                    </span>
                )}
            </div>
            <div className="flex items-center gap-0.5 px-2 py-1">
                <button disabled={busy} className={tool} title="直接使用本地图片作为设定图" onClick={() => onImage("upload")}>
                    <Upload size={13} />
                    {asset.imageUrl ? "替换设定图" : "上传设定图"}
                </button>
                <button disabled={busy} className={tool} title="从我的素材选择设定图" onClick={() => onImage("library")}>
                    <Layers size={13} />
                    我的素材
                </button>
                <span className="flex-1" />
                {asset.imageUrl && (
                    <button className={tool} title="收藏到我的素材" aria-label="收藏到我的素材" onClick={() => onImage("collect")}>
                        <FolderPlus size={14} />
                    </button>
                )}
                <button disabled={busy} className={cn(tool, "hover:text-destructive")} title="删除资产" aria-label="删除资产" onClick={remove}>
                    <Trash2 size={14} />
                </button>
            </div>
            <div className="flex flex-1 flex-col gap-2 px-3 pb-3">
                <Input value={asset.description} aria-label="资产特征" onChange={(e) => patch({ description: e.target.value })} placeholder={meta.hint} className="!text-xs" />
                <Input.TextArea value={asset.prompt} aria-label="设定图提示词" onChange={(e) => patch({ prompt: e.target.value })} rows={3} placeholder="输入提示词，留空使用默认设定" className="!text-xs !leading-5" />
                {asset.error && <p className="break-words text-xs text-destructive">{asset.error}</p>}
                <div className="mt-auto flex items-center gap-1 pt-0.5">
                    <input hidden type="file" ref={filePicker} multiple accept="image/*" aria-label="选择生图参考" onChange={(event) => {
                        const files = Array.from(event.target.files ?? []);
                        if (files.length) onEdit(asset, files);
                        event.target.value = "";
                    }} />
                    <button disabled={busy} className="inline-flex h-8 min-w-0 cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-primary" onClick={() => refs.length ? onEdit(asset, []) : filePicker.current?.click()}>
                        {refs.length > 0 ? (
                            <>
                                <img alt="" src={refs[0].dataUrl} className="size-7 rounded-md border border-border object-cover" />
                                参考 {refs.length}
                            </>
                        ) : (
                            <>
                                <ImagePlus size={14} />
                                添加参考图
                            </>
                        )}
                    </button>
                    <span className="flex-1" />
                    <button disabled={busy} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2 text-xs hover:bg-muted disabled:opacity-50" onClick={() => onEdit(asset, [])}>
                        图生图
                    </button>
                    <Tooltip title={refs.length ? "直接使用已保存的参考图生成" : "使用提示词及其中引用的资产生成"}>
                        <button
                            disabled={busy}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45"
                            onClick={() => onGenerate(asset.id)}
                        >
                            {asset.imageUrl ? <RefreshCw size={13} /> : <Sparkles size={13} />}
                            {asset.imageUrl ? "重绘" : refs.length ? "按参考生成" : "文生图"}
                        </button>
                    </Tooltip>
                </div>
            </div>
        </article>
    );
}
