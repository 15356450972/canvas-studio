import { useEffect, useMemo, useState } from "react";
import { Check, Download, Film, Image as ImageIcon, LayoutGrid, Music, Pencil, Play, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Input, Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";
import { exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { hasAgentUrlBootstrap } from "@/lib/agent/agent-url-bootstrap";
import { fetchableMediaUrl } from "@/lib/media-url";
import { cn } from "@/lib/utils";
import { resolveMediaUrl } from "@/services/file-storage";
import { resolveImageUrl } from "@/services/image-storage";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

type PreviewCandidate = {
    id: string;
    kind: "image" | "video";
    storageKey?: string;
    fallback: string;
    title: string;
};

type ResolvedPreview = {
    id: string;
    kind: "image" | "video";
    url: string;
    title: string;
};

const MAX_COVER_ITEMS = 4;
const MAX_SCHEMATIC_NODES = 24;
const DOT_GRID_STYLE = {
    backgroundImage: "radial-gradient(color-mix(in srgb, var(--foreground) 15%, transparent) 1px, transparent 1px)",
    backgroundSize: "14px 14px",
} as const;

function isDirectUrl(value?: string) {
    return Boolean(value && (value.startsWith("data:") || value.startsWith("/") || /^https?:\/\//i.test(value)));
}

function collectPreviewCandidates(nodes: CanvasNodeData[]): { items: PreviewCandidate[]; totalMediaCount: number } {
    const items: PreviewCandidate[] = [];
    for (const node of nodes) {
        const meta = node.metadata;
        if (node.type === CanvasNodeType.Image) {
            const primary = meta?.images?.find((img) => img.id === meta.primaryImageId) || meta?.images?.find((img) => img.storageKey || img.content);
            const storageKey = meta?.storageKey || primary?.storageKey;
            const rawUrl = meta?.content || primary?.content || meta?.publicUrl || primary?.publicUrl || "";
            const fallback = isDirectUrl(rawUrl) ? rawUrl : !storageKey && rawUrl ? rawUrl : "";
            if (storageKey || fallback) items.push({ id: node.id, kind: "image", storageKey, fallback, title: node.title });
        } else if (node.type === CanvasNodeType.Video) {
            const storageKey = meta?.storageKey;
            const rawUrl = meta?.content || meta?.publicUrl || "";
            const fallback = isDirectUrl(rawUrl) ? rawUrl : !storageKey && rawUrl ? rawUrl : "";
            if (storageKey || fallback) items.push({ id: node.id, kind: "video", storageKey, fallback, title: node.title });
        }
    }
    return { items: items.slice(0, MAX_COVER_ITEMS), totalMediaCount: items.length };
}

function buildSchematicLayout(nodes: CanvasNodeData[]) {
    const visible = nodes.slice(0, MAX_SCHEMATIC_NODES);
    if (!visible.length) return [];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of visible) {
        const w = Math.max(40, node.width || 240);
        const h = Math.max(30, node.height || 160);
        minX = Math.min(minX, node.position.x);
        minY = Math.min(minY, node.position.y);
        maxX = Math.max(maxX, node.position.x + w);
        maxY = Math.max(maxY, node.position.y + h);
    }

    const spanX = Math.max(maxX - minX, 320);
    const spanY = Math.max(maxY - minY, 200);
    const pad = 10;
    const scale = Math.min((100 - pad * 2) / spanX, (100 - pad * 2) / spanY);
    const offsetX = (100 - spanX * scale) / 2;
    const offsetY = (100 - spanY * scale) / 2;

    return visible.map((node) => {
        const w = Math.max(40, node.width || 240);
        const h = Math.max(30, node.height || 160);
        const width = Math.min(72, Math.max(12, w * scale));
        const height = Math.min(68, Math.max(16, h * scale));
        const centerX = offsetX + (node.position.x + w / 2 - minX) * scale;
        const centerY = offsetY + (node.position.y + h / 2 - minY) * scale;
        const left = Math.min(96 - width, Math.max(4, centerX - width / 2));
        const top = Math.min(94 - height, Math.max(6, centerY - height / 2));
        return { node, left, top, width, height };
    });
}

function CanvasProjectCover({ project }: { project: CanvasProject }) {
    const { t } = useTranslation();
    const { items: candidates, totalMediaCount } = useMemo(() => collectPreviewCandidates(project.nodes), [project.nodes]);
    const candidateKey = useMemo(
        () => candidates.map((item) => `${item.id}:${item.kind}:${item.storageKey || ""}:${item.fallback}`).join("|"),
        [candidates],
    );
    const [resolved, setResolved] = useState<ResolvedPreview[]>([]);
    const [brokenIds, setBrokenIds] = useState<Set<string>>(() => new Set());

    useEffect(() => {
        if (!candidates.length) {
            setResolved([]);
            return;
        }
        let active = true;
        void Promise.all(
            candidates.map(async (item): Promise<ResolvedPreview | null> => {
                const directFallback = item.fallback ? fetchableMediaUrl(item.fallback) : "";
                const url =
                    item.kind === "image"
                        ? await resolveImageUrl(item.storageKey, directFallback)
                        : await resolveMediaUrl(item.storageKey, directFallback);
                return url ? { id: item.id, kind: item.kind, url, title: item.title } : null;
            }),
        ).then((results) => {
            if (!active) return;
            setResolved(results.filter((entry): entry is ResolvedPreview => Boolean(entry)));
            setBrokenIds(new Set());
        });
        return () => {
            active = false;
        };
    }, [candidateKey]);

    const visibleMedia = useMemo(() => resolved.filter((item) => !brokenIds.has(item.id)), [brokenIds, resolved]);
    const schematic = useMemo(() => (visibleMedia.length ? [] : buildSchematicLayout(project.nodes)), [project.nodes, visibleMedia.length]);
    const schematicById = useMemo(() => new Map(schematic.map((item) => [item.node.id, item])), [schematic]);

    const markBroken = (id: string) => {
        setBrokenIds((current) => {
            if (current.has(id)) return current;
            const next = new Set(current);
            next.add(id);
            return next;
        });
    };

    if (visibleMedia.length) {
        const count = visibleMedia.length;
        const extraCount = Math.max(0, totalMediaCount - MAX_COVER_ITEMS);
        const gridClass =
            count === 1
                ? "grid-cols-1"
                : count === 2
                  ? "grid-cols-2"
                  : count === 3
                    ? "grid-cols-[1.35fr_1fr] grid-rows-2"
                    : "grid-cols-2 grid-rows-2";

        return (
            <div className={cn("grid h-full w-full gap-0.5 bg-border/60", gridClass)}>
                {visibleMedia.map((item, index) => (
                    <div key={item.id} className={cn("relative overflow-hidden bg-muted/60", count === 3 && index === 0 && "row-span-2")}>
                        {item.kind === "video" ? (
                            <>
                                <video
                                    src={item.url}
                                    muted
                                    playsInline
                                    preload="metadata"
                                    onError={() => markBroken(item.id)}
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                />
                                <span className="pointer-events-none absolute bottom-1.5 left-1.5 inline-flex items-center justify-center rounded-full bg-black/55 p-1 text-white backdrop-blur-xs">
                                    <Play className="size-2.5 fill-current" />
                                </span>
                            </>
                        ) : (
                            <img
                                src={item.url}
                                alt={item.title}
                                loading="lazy"
                                onError={() => markBroken(item.id)}
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                            />
                        )}
                        {extraCount > 0 && index === count - 1 ? (
                            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 text-xs font-semibold text-white backdrop-blur-[1px]">
                                +{extraCount}
                            </div>
                        ) : null}
                    </div>
                ))}
            </div>
        );
    }

    if (schematic.length) {
        return (
            <div className="relative h-full w-full overflow-hidden bg-muted/45" style={DOT_GRID_STYLE}>
                {project.connections.length ? (
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
                        {project.connections.map((edge) => {
                            const from = schematicById.get(edge.fromNodeId);
                            const to = schematicById.get(edge.toNodeId);
                            if (!from || !to) return null;
                            return (
                                <line
                                    key={edge.id}
                                    x1={from.left + from.width / 2}
                                    y1={from.top + from.height / 2}
                                    x2={to.left + to.width / 2}
                                    y2={to.top + to.height / 2}
                                    stroke="var(--primary)"
                                    strokeOpacity="0.45"
                                    strokeWidth="0.9"
                                />
                            );
                        })}
                    </svg>
                ) : null}
                {schematic.map(({ node, left, top, width, height }) => {
                    const isGroup = node.type === CanvasNodeType.Group;
                    const textSnippet = node.type === CanvasNodeType.Text ? (node.metadata?.content || node.title || "").trim() : "";
                    return (
                        <div
                            key={node.id}
                            style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
                            className={cn(
                                "pointer-events-none absolute overflow-hidden rounded-md transition-transform duration-300 group-hover:scale-[1.01]",
                                isGroup
                                    ? "border border-dashed border-primary/35 bg-primary/[0.04]"
                                    : "flex items-center justify-center border border-border/90 bg-card/95 shadow-2xs",
                            )}
                        >
                            {isGroup ? null : textSnippet ? (
                                <p className="line-clamp-3 w-full px-1.5 py-1 text-[8px] leading-tight text-muted-foreground">{textSnippet}</p>
                            ) : node.type === CanvasNodeType.Video ? (
                                <Film className="size-3.5 text-muted-foreground/65" />
                            ) : node.type === CanvasNodeType.Audio ? (
                                <Music className="size-3.5 text-muted-foreground/65" />
                            ) : node.type === CanvasNodeType.Config ? (
                                <SlidersHorizontal className="size-3.5 text-muted-foreground/65" />
                            ) : (
                                <ImageIcon className="size-3.5 text-muted-foreground/65" />
                            )}
                        </div>
                    );
                })}
            </div>
        );
    }

    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-muted/45 text-muted-foreground/55" style={DOT_GRID_STYLE}>
            <LayoutGrid className="size-5 stroke-[1.6]" />
            <span className="text-[11px] font-medium">{t("canvas.project.emptyCanvas")}</span>
        </div>
    );
}

export function CanvasProjectCard({ project }: { project: CanvasProject }) {
    const { i18n, t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const renameProject = useCanvasStore((state) => state.renameProject);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const editingId = useCanvasUiStore((state) => state.editingProjectId);
    const editingTitle = useCanvasUiStore((state) => state.editingProjectTitle);
    const startEditing = useCanvasUiStore((state) => state.startEditingProject);
    const setEditingTitle = useCanvasUiStore((state) => state.setEditingProjectTitle);
    const stopEditing = useCanvasUiStore((state) => state.stopEditingProject);
    const toggleSelected = useCanvasUiStore((state) => state.toggleSelectedProjectId);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);
    const editing = editingId === project.id;
    const selected = selectedIds.includes(project.id);
    const hasSelection = selectedIds.length > 0;

    const open = () => {
        const agentHash = hasAgentUrlBootstrap(window.location.hash) ? window.location.hash : "";
        navigate(`/canvas/${project.id}${searchParams.toString() ? `?${searchParams.toString()}` : ""}${agentHash}`, { replace: Boolean(agentHash) });
    };
    const saveTitle = () => {
        renameProject(project.id, editingTitle);
        stopEditing();
    };

    const updatedLabel = new Date(project.updatedAt).toLocaleString(i18n.resolvedLanguage, {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
    });

    return (
        <article
            role="button"
            tabIndex={0}
            onClick={() => !editing && open()}
            onKeyDown={(event) => {
                if (editing || event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    open();
                }
            }}
            className={cn(
                "group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-card text-left transition duration-200 hover:-translate-y-0.5 hover:shadow-md",
                selected ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-primary/50",
            )}
        >
            <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-border/60">
                <CanvasProjectCover project={project} />
                <button
                    type="button"
                    aria-label={t("canvas.project.select", { name: project.title })}
                    aria-pressed={selected}
                    onClick={(event) => {
                        event.stopPropagation();
                        toggleSelected(project.id, !selected);
                    }}
                    className={cn(
                        "absolute left-2.5 top-2.5 z-10 inline-flex size-5 cursor-pointer items-center justify-center rounded-md border transition focus-visible:opacity-100",
                        selected
                            ? "border-primary bg-primary text-primary-foreground opacity-100 shadow-xs"
                            : hasSelection
                              ? "border-border bg-card/90 text-transparent opacity-100 backdrop-blur-xs hover:border-primary"
                              : "border-border bg-card/85 text-transparent opacity-0 backdrop-blur-xs group-hover:opacity-100 hover:border-primary",
                    )}
                >
                    <Check className="size-3.5 stroke-[2.5]" />
                </button>
            </div>

            <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                    {editing ? (
                        <div className="flex items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
                            <Input
                                size="small"
                                className="min-w-0 flex-1"
                                value={editingTitle}
                                onChange={(event) => setEditingTitle(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") saveTitle();
                                    if (event.key === "Escape") stopEditing();
                                }}
                                autoFocus
                            />
                            <button
                                type="button"
                                onClick={saveTitle}
                                aria-label={t("canvas.project.saveName")}
                                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-primary transition hover:bg-accent"
                            >
                                <Check className="size-3.5" />
                            </button>
                            <button
                                type="button"
                                onClick={stopEditing}
                                aria-label={t("canvas.project.cancelRename")}
                                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
                            >
                                <X className="size-3.5" />
                            </button>
                        </div>
                    ) : (
                        <h2 className="truncate text-[15px] font-semibold tracking-tight text-foreground transition-colors group-hover:text-primary">
                            {project.title}
                        </h2>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                        {t("canvas.project.stats", { nodes: project.nodes.length, connections: project.connections.length })}
                    </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                    <span className="truncate text-[11px] text-muted-foreground/85">{t("canvas.project.updated", { date: updatedLabel })}</span>
                    {!editing ? (
                        <div className="flex shrink-0 items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
                            <Tooltip title={t("canvas.project.export")}>
                                <button
                                    type="button"
                                    onClick={() => void exportCanvasProjects([project], project.title || t("canvas.title"))}
                                    aria-label={t("canvas.project.export")}
                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-primary"
                                >
                                    <Download className="size-3.5" />
                                </button>
                            </Tooltip>
                            <Tooltip title={t("canvas.project.rename")}>
                                <button
                                    type="button"
                                    onClick={() => startEditing(project.id, project.title)}
                                    aria-label={t("canvas.project.rename")}
                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-primary"
                                >
                                    <Pencil className="size-3.5" />
                                </button>
                            </Tooltip>
                            <Tooltip title={t("canvas.project.delete")}>
                                <button
                                    type="button"
                                    onClick={() => setDeleteIds([project.id])}
                                    aria-label={t("canvas.project.delete")}
                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-500"
                                >
                                    <Trash2 className="size-3.5" />
                                </button>
                            </Tooltip>
                        </div>
                    ) : null}
                </div>
            </div>
        </article>
    );
}
