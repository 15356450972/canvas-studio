import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Empty, Input, Modal, Pagination, Segmented, Select, Tag, theme } from "antd";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AssetGroupSelect } from "@/components/assets/asset-group-select";
import { canvasAssetSources, useCanvasAssetSource } from "./use-canvas-drama-assets";
import { cn } from "@/lib/utils";
import { matchesAssetGroup, type Asset } from "@/stores/use-asset-store";

export type InsertAssetPayload = { kind: "text"; content: string; title: string; referenceIds?: string[] } | { kind: "image"; dataUrl: string; title: string; storageKey?: string } | { kind: "video"; url: string; title: string; storageKey?: string; width?: number; height?: number };

type Props = {
    open: boolean;
    defaultTab?: string;
    scriptFilter?: { episode?: string; keyword: string };
    onInsert: (payload: InsertAssetPayload) => void;
    onInsertMany?: (payloads: InsertAssetPayload[]) => Promise<void> | void;
    onClose: () => void;
};

export function AssetPickerModal({ open, defaultTab, scriptFilter, onInsert, onInsertMany, onClose }: Props) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [importing, setImporting] = useState(false);
    const importingRef = useRef(false);
    const insertMany = async (payloads: InsertAssetPayload[]) => {
        if (!onInsertMany || importingRef.current || !payloads.length) return;
        importingRef.current = true;
        setImporting(true);
        try {
            await onInsertMany(payloads);
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "资产导入失败，请重试");
        } finally {
            importingRef.current = false;
            setImporting(false);
        }
    };
    return (
        <Modal title={t("canvas.assetPicker.title")} open={open} onCancel={() => { if (!importingRef.current) onClose(); }} closable={!importing} keyboard={!importing} footer={null} width={860} destroyOnHidden styles={{ body: { padding: "0 24px 24px", minHeight: 480 } }}>
            <MyAssetsTab defaultTab={defaultTab} scriptFilter={scriptFilter} onInsert={onInsert} onInsertMany={onInsertMany ? insertMany : undefined} importing={importing} />
        </Modal>
    );
}

const PAGE_SIZE = 8;
const kindOptions = ["all", "text", "image", "video"];

function PickerCard({ title, kind, cover, selected, multiple, disabled, onClick }: { title: string; kind: string; cover: string; selected: boolean; multiple: boolean; disabled: boolean; onClick: () => void }) {
    const { t } = useTranslation();
    const { token } = theme.useToken();
    return (
        <button
            type="button"
            className="group relative cursor-pointer overflow-hidden rounded-lg border text-left transition disabled:cursor-wait"
            style={{ borderColor: selected ? token.colorPrimary : token.colorBorder, background: selected ? token.controlItemBgActive : token.colorBgContainer, color: token.colorText }}
            aria-pressed={multiple ? selected : undefined}
            disabled={disabled}
            onClick={onClick}
        >
            {cover ? (
                <img src={cover} alt={title} className="aspect-[4/3] w-full object-cover" />
            ) : (
                <div className="flex aspect-[4/3] items-center justify-center p-3 text-center text-xs leading-5" style={{ color: token.colorTextSecondary }}>{title}</div>
            )}
            <div className="p-2.5">
                <div className="flex items-center justify-between gap-2">
                    <span className="line-clamp-1 text-xs font-medium">{title}</span>
                    <Tag className="m-0 shrink-0 text-[10px]">{t(`assets.kinds.${kind}`)}</Tag>
                </div>
            </div>
            {multiple ? (
                <span className="pointer-events-none absolute right-2 top-2 rounded px-1.5 py-0.5 text-xs" style={{ background: token.colorBgContainer, color: selected ? token.colorPrimary : token.colorTextSecondary }}>{selected ? "已选择" : "未选择"}</span>
            ) : (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm font-medium opacity-0 transition group-hover:opacity-100" style={{ background: token.colorBgMask, color: token.colorWhite }}>{t("canvas.assetPicker.insert")}</div>
            )}
        </button>
    );
}

export function buildInsertPayload(asset: Asset): InsertAssetPayload {
    if (asset.kind === "text") {
        const ids = asset.metadata?.referenceIds;
        return { kind: "text", content: asset.data.content, title: asset.title, referenceIds: asset.metadata?.shotId && Array.isArray(ids) ? ids : undefined };
    }
    return asset.kind === "video" ? { kind: "video", url: asset.data.url, storageKey: asset.data.storageKey, title: asset.title, width: asset.data.width, height: asset.data.height } : { kind: "image", dataUrl: asset.data.dataUrl, storageKey: asset.data.storageKey, title: asset.title };
}

function MyAssetsTab({ defaultTab, scriptFilter, onInsert, onInsertMany, importing }: Pick<Props, "defaultTab" | "scriptFilter" | "onInsert" | "onInsertMany"> & { importing: boolean }) {
    const { t } = useTranslation();
    const { token } = theme.useToken();
    const { assets, inDrama, scripts, episodes, source, setSource } = useCanvasAssetSource(defaultTab);
    const [keyword, setKeyword] = useState(scriptFilter?.keyword || "");
    const [kindFilter, setKindFilter] = useState("all");
    const [groupFilter, setGroupFilter] = useState(scriptFilter?.episode);
    const [page, setPage] = useState(1);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

    const filtered = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return assets
            .filter((a) => a.kind === "text" || a.kind === "image" || a.kind === "video")
            .filter((a) => matchesAssetGroup(a, groupFilter) && (kindFilter === "all" || a.kind === kindFilter))
            .filter((a) => !query || [a.title, ...(a.tags || []), a.kind === "text" ? a.data.content : "", a.note].join(" ").toLowerCase().includes(query));
    }, [assets, keyword, kindFilter, groupFilter]);

    const visible = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);
    const selected = useMemo(() => filtered.filter((asset) => selectedIds.has(asset.id)), [filtered, selectedIds]);
    const allSelected = filtered.length > 0 && selected.length === filtered.length;

    useEffect(() => {
        const maxPage = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        setPage((v) => Math.min(v, maxPage));
    }, [filtered.length]);

    const handleInsert = (asset: Asset) => {
        if (!onInsertMany) return onInsert(buildInsertPayload(asset));
        setSelectedIds((current) => {
            const next = new Set(current);
            if (next.has(asset.id)) next.delete(asset.id);
            else next.add(asset.id);
            return next;
        });
    };

    return (
        <div className="space-y-4">
            {source && (
                <Segmented value={source} options={canvasAssetSources} disabled={importing} onChange={(next) => {
                    setSource(next);
                    setGroupFilter(undefined);
                    setKeyword("");
                    setKindFilter("all");
                    setPage(1);
                    setSelectedIds(new Set());
                }} />
            )}
            <div className="flex flex-wrap items-center gap-3">
                <Input
                    className="w-56"
                    size="small"
                    disabled={importing}
                    prefix={<Search className="size-3.5" style={{ color: token.colorTextPlaceholder }} />}
                    placeholder={scripts ? "搜索镜号、标题或台词" : t("canvas.assetPicker.search")}
                    value={keyword}
                    allowClear
                    onChange={(e) => {
                        setPage(1);
                        setSelectedIds(new Set());
                        setKeyword(e.target.value);
                    }}
                />
                {!inDrama && <AssetGroupSelect className="w-40" size="small" disabled={importing} allowAll value={groupFilter} onChange={(value) => { setGroupFilter(value); setPage(1); setSelectedIds(new Set()); }} />}
                {scripts ? (
                    <Select className="w-40" size="small" aria-label="筛选分集" placeholder="全部分集" allowClear disabled={importing} value={groupFilter} options={episodes} onChange={(value) => { setGroupFilter(value); setPage(1); setSelectedIds(new Set()); }} />
                ) : <div className="flex gap-1.5">
                    {kindOptions.map((option) => (
                        <Tag.CheckableTag
                            key={option}
                            checked={kindFilter === option}
                            className={cn("prompt-filter-tag", kindFilter === option && "is-active")}
                            onChange={() => {
                                if (importing) return;
                                setPage(1);
                                setSelectedIds(new Set());
                                setKindFilter(option);
                            }}
                        >
                            {option === "all" ? t("common.all") : t(`assets.kinds.${option}`)}
                        </Tag.CheckableTag>
                    ))}
                </div>}
            </div>

            {onInsertMany && (
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <Checkbox checked={allSelected} indeterminate={selected.length > 0 && !allSelected} disabled={importing || !filtered.length} onChange={(e) => setSelectedIds(new Set(e.target.checked ? filtered.map((asset) => asset.id) : []))}>
                        {allSelected ? "取消全选" : "全选"}（筛选结果全部 {filtered.length} 项，含所有页）
                    </Checkbox>
                    <span style={{ color: token.colorTextSecondary }}>已选择 {selected.length} / {filtered.length} 项</span>
                </div>
            )}

            {scripts && visible.length ? (
                <div className="grid gap-1">
                    {visible.map((asset) => (
                        <button key={asset.id} type="button" disabled={importing} aria-pressed={selectedIds.has(asset.id)}
                            onClick={() => handleInsert(asset)}
                            className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-black/5 aria-pressed:bg-accent dark:hover:bg-white/10">
                            <span className="shrink-0 text-xs text-primary">{selectedIds.has(asset.id) ? "已选" : asset.tags[0]}</span>
                            <span className="min-w-0">
                                <span className="block truncate text-sm font-medium">{asset.title}</span>
                                <span className="block truncate text-xs text-muted-foreground">{asset.kind === "text" && asset.data.content}</span>
                            </span>
                        </button>
                    ))}
                </div>
            ) : visible.length ? (
                <div className="grid grid-cols-4 gap-3">
                    {visible.map((asset) => (
                        <PickerCard key={asset.id} title={asset.title} kind={asset.kind} cover={asset.coverUrl || (asset.kind === "image" ? asset.data.dataUrl : "")} selected={selectedIds.has(asset.id)} multiple={!!onInsertMany} disabled={importing} onClick={() => handleInsert(asset)} />
                    ))}
                </div>
            ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("canvas.assetPicker.empty")} className="py-12" />
            )}

            {filtered.length > PAGE_SIZE && (
                <div className="flex justify-center">
                    <Pagination disabled={importing} size="small" current={page} pageSize={PAGE_SIZE} total={filtered.length} onChange={setPage} showSizeChanger={false} />
                </div>
            )}
            {onInsertMany && (
                <div className="flex justify-end">
                    <Button type="text" loading={importing} disabled={!selected.length} onClick={() => void onInsertMany(selected.map(buildInsertPayload))}>{importing ? "正在导入" : `导入所选（${selected.length}）`}</Button>
                </div>
            )}
        </div>
    );
}
