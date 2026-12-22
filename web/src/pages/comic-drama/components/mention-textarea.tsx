import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, forwardRef, type KeyboardEvent, type UIEvent } from "react";
import { Image as ImageIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import type { ComicDramaAsset, ComicDramaAssetKind } from "@/stores/use-comic-drama-store";

const KIND_STYLE: Record<ComicDramaAssetKind, { label: string; badge: string; chipBound: string; chipUnbound: string }> = {
    character: {
        label: "人物",
        badge: "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
        chipBound: "rounded-[3px] bg-teal-500/15 text-teal-700 shadow-[0_0_0_1px_rgba(13,148,136,0.45)] dark:bg-teal-400/20 dark:text-teal-200 dark:shadow-[0_0_0_1px_rgba(45,212,191,0.55)]",
        chipUnbound: "rounded-[3px] bg-muted text-muted-foreground shadow-[0_0_0_1px_rgba(120,113,108,0.35)]",
    },
    scene: {
        label: "场景",
        badge: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
        chipBound: "rounded-[3px] bg-sky-500/15 text-sky-700 shadow-[0_0_0_1px_rgba(14,165,233,0.45)] dark:bg-sky-400/20 dark:text-sky-200 dark:shadow-[0_0_0_1px_rgba(56,189,248,0.55)]",
        chipUnbound: "rounded-[3px] bg-muted text-muted-foreground shadow-[0_0_0_1px_rgba(120,113,108,0.35)]",
    },
    prop: {
        label: "道具",
        badge: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
        chipBound: "rounded-[3px] bg-amber-500/15 text-amber-700 shadow-[0_0_0_1px_rgba(245,158,11,0.45)] dark:bg-amber-400/20 dark:text-amber-200 dark:shadow-[0_0_0_1px_rgba(251,191,36,0.55)]",
        chipUnbound: "rounded-[3px] bg-muted text-muted-foreground shadow-[0_0_0_1px_rgba(120,113,108,0.35)]",
    },
};

type MentionRange = { start: number; end: number; query: string };

export type MentionTextareaHandle = {
    triggerMention: () => void;
    insertMentions: (names: string[]) => void;
    focus: () => void;
};

type MentionTextareaProps = {
    ariaLabel?: string;
    popupAbove?: boolean;
    disabled?: boolean;
    value: string;
    onChange: (value: string) => void;
    assets: ComicDramaAsset[];
    boundAssetIds?: string[];
    onMentionAsset: (assetId: string) => void;
    onPasteFiles?: (files: File[]) => void;
    onSubmitShortcut?: () => void;
    placeholder?: string;
    className?: string;
};

function escapeRegExp(text: string) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMentionRange(text: string, caret: number): MentionRange | null {
    const before = text.slice(0, caret);
    const match = /(?:^|[^a-zA-Z0-9_@])@([^\s@，。！？、；：,.!?;:)\]}）】]{0,24})$/.exec(before);
    if (!match) return null;
    const query = match[1] || "";
    const start = caret - query.length - 1;
    return { start, end: caret, query };
}

export function extractMentionedAssetIds(text: string, assets: ComicDramaAsset[]) {
    if (!text || !assets.length) return [];
    const found: string[] = [];
    for (const asset of assets) {
        const name = asset.name.trim();
        if (name && text.includes(`@${name}`)) found.push(asset.id);
    }
    return found;
}

type TextSegment = { text: string; asset?: ComicDramaAsset };

function splitMentionSegments(text: string, assets: ComicDramaAsset[], bound: Set<string> | null): TextSegment[] {
    if (!text) return [];
    const namedAssets = assets
        .map((asset) => ({ asset, name: asset.name.trim() }))
        .filter((item) => item.name.length > 0)
        .sort((a, b) => b.name.length - a.name.length);
    if (!namedAssets.length) return [{ text }];

    const byName = new Map<string, ComicDramaAsset[]>();
    for (const item of namedAssets) {
        byName.set(item.name, [...(byName.get(item.name) || []), item.asset]);
    }
    const pattern = new RegExp(`@(${Array.from(byName.keys()).map(escapeRegExp).join("|")})`, "g");
    const segments: TextSegment[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        if (match.index > lastIndex) {
            segments.push({ text: text.slice(lastIndex, match.index) });
        }
        const matches = byName.get(match[1])!;
        const selected = matches.length === 1 ? matches : matches.filter((item) => bound?.has(item.id));
        segments.push({ text: match[0], asset: selected.length === 1 ? selected[0] : undefined });
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) {
        segments.push({ text: text.slice(lastIndex) });
    }
    return segments;
}

export const MentionTextarea = forwardRef<MentionTextareaHandle, MentionTextareaProps>(function MentionTextarea(
    { value, onChange, assets, boundAssetIds, onMentionAsset, onPasteFiles, onSubmitShortcut, placeholder, className, ariaLabel, popupAbove, disabled },
    ref,
) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const [range, setRange] = useState<MentionRange | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);
    const pendingCaret = useRef<number | null>(null);

    // 在下一次键入前恢复光标，避免连续输入 @ 时光标退回上一个引用。
    useLayoutEffect(() => {
        const el = textareaRef.current;
        const caret = pendingCaret.current;
        if (!el || caret === null) return;
        pendingCaret.current = null;
        el.focus();
        el.setSelectionRange(caret, caret);
    });

    const boundSet = useMemo(() => (boundAssetIds ? new Set(boundAssetIds) : null), [boundAssetIds]);
    const segments = useMemo(() => splitMentionSegments(value, assets, boundSet), [assets, value, boundSet]);

    const candidates = useMemo(() => {
        if (!range) return [];
        const keyword = range.query.trim().toLowerCase();
        return assets.filter((asset) => {
            if (!keyword) return true;
            return asset.name.toLowerCase().includes(keyword) || KIND_STYLE[asset.kind].label.includes(keyword) || (asset.kind === "character" && "角色".includes(keyword));
        });
    }, [assets, range]);

    useEffect(() => {
        setActiveIndex(0);
    }, [range?.query, candidates.length]);

    const syncScroll = (event: UIEvent<HTMLTextAreaElement>) => {
        if (!backdropRef.current) return;
        backdropRef.current.scrollTop = event.currentTarget.scrollTop;
        backdropRef.current.scrollLeft = event.currentTarget.scrollLeft;
    };

    const syncRange = (nextText: string, caret: number) => {
        setRange(findMentionRange(nextText, caret));
    };

    const insertAsset = (asset: ComicDramaAsset) => {
        const target = range ?? { start: value.length, end: value.length, query: "" };
        const inserted = `@${asset.name} `;
        const nextValue = `${value.slice(0, target.start)}${inserted}${value.slice(target.end)}`;
        pendingCaret.current = target.start + inserted.length;
        onChange(nextValue);
        onMentionAsset(asset.id);
        setRange(null);
    };

    const triggerMention = () => {
        const el = textareaRef.current;
        if (!el) return;
        const start = el.selectionStart ?? value.length;
        const end = el.selectionEnd ?? value.length;
        const prefix = start > 0 && !/\s/.test(value[start - 1]) ? " @" : "@";
        const nextValue = `${value.slice(0, start)}${prefix}${value.slice(end)}`;
        pendingCaret.current = start + prefix.length;
        onChange(nextValue);
        syncRange(nextValue, start + prefix.length);
    };

    const insertMentions = (names: string[]) => {
        const cleanNames = names.map((name) => name.trim()).filter(Boolean);
        if (!cleanNames.length) return;
        const el = textareaRef.current;
        const start = el ? (el.selectionStart ?? value.length) : value.length;
        const end = el ? (el.selectionEnd ?? value.length) : value.length;
        const needLeadingSpace = start > 0 && !/\s/.test(value[start - 1]);
        const inserted = `${needLeadingSpace ? " " : ""}${cleanNames.map((name) => `@${name}`).join(" ")} `;
        const nextValue = `${value.slice(0, start)}${inserted}${value.slice(end)}`;
        pendingCaret.current = start + inserted.length;
        onChange(nextValue);
        setRange(null);
    };

    useImperativeHandle(ref, () => ({
        triggerMention,
        insertMentions,
        focus: () => textareaRef.current?.focus(),
    }));

    const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.nativeEvent.isComposing) return;
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && onSubmitShortcut) {
            event.preventDefault();
            setRange(null);
            onSubmitShortcut();
            return;
        }
        if (!range) return;
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setRange(null);
            return;
        }
        if (!candidates.length) return;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            setActiveIndex((index) => (index + 1) % candidates.length);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex((index) => (index - 1 + candidates.length) % candidates.length);
        } else if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            const picked = candidates[activeIndex] || candidates[0];
            if (picked) insertAsset(picked);
        }
    };

    const sharedBoxClass = cn(
        "thin-scrollbar h-full w-full overflow-y-auto whitespace-pre-wrap break-words border-0 px-3 py-2 text-[11.5px] leading-[1.55]",
        className,
    );

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            {/* 镜像高亮层：与 textarea 像素级同步排版，给命中的 @角色/场景/道具 套上彩色方框 */}
            <div
                ref={backdropRef}
                aria-hidden="true"
                className={cn(
                    sharedBoxClass,
                    "pointer-events-none absolute inset-0 text-foreground [&::-webkit-scrollbar-thumb]:bg-transparent [&::-webkit-scrollbar-track]:bg-transparent",
                )}
            >
                {value ? (
                    <>
                        {segments.map((seg, idx) => {
                            if (!seg.asset) return <span key={idx}>{seg.text}</span>;
                            const style = KIND_STYLE[seg.asset.kind];
                            const isBound = !boundSet || boundSet.has(seg.asset.id);
                            return (
                                <span
                                    key={idx}
                                    className={isBound ? style.chipBound : style.chipUnbound}
                                    style={{ WebkitBoxDecorationBreak: "clone", boxDecorationBreak: "clone" }}
                                >
                                    {seg.text}
                                </span>
                            );
                        })}
                        {value.endsWith("\n") ? "\u200b" : null}
                    </>
                ) : placeholder ? (
                    <span className="text-muted-foreground/60">{placeholder}</span>
                ) : null}
            </div>

            {/* 原生 textarea：透明文字透出底层方框高亮，100% 保留原生中文输入法、光标、撤销与复制粘贴 */}
            <textarea
                ref={textareaRef}
                aria-label={ariaLabel}
                disabled={disabled}
                value={value}
                spellCheck={false}
                onScroll={syncScroll}
                onChange={(event) => {
                    const nextText = event.target.value;
                    onChange(nextText);
                    syncRange(nextText, event.target.selectionStart ?? nextText.length);
                }}
                onClick={(event) => syncRange(value, event.currentTarget.selectionStart ?? value.length)}
                onKeyUp={(event) => {
                    if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key)) return;
                    syncRange(value, event.currentTarget.selectionStart ?? value.length);
                }}
                onKeyDown={handleKeyDown}
                onPaste={(event) => {
                    if (!onPasteFiles) return;
                    const imageFiles = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith("image/"));
                    if (!imageFiles.length) return;
                    event.preventDefault();
                    onPasteFiles(imageFiles);
                }}
                onBlur={() => {
                    window.setTimeout(() => {
                        if (document.activeElement !== textareaRef.current) setRange(null);
                    }, 160);
                }}
                className={cn(
                    sharedBoxClass,
                    "relative z-10 flex-1 resize-none bg-transparent text-transparent caret-foreground outline-none selection:bg-teal-500/25 [-webkit-text-fill-color:transparent]",
                )}
            />

            {range && !disabled ? (
                <div className={cn("absolute left-3 z-30 w-60 overflow-hidden rounded-lg border border-border bg-popover p-1 shadow-xl", popupAbove ? "bottom-full" : "top-9")}>
                    <div className="px-2 py-0.5 text-[10px] font-medium text-muted-foreground">选择角色 / 场景 / 道具（回车插入）</div>
                    {candidates.length ? (
                        <div className="thin-scroll max-h-48 overflow-y-auto">
                            {candidates.map((asset, index) => {
                                const style = KIND_STYLE[asset.kind];
                                return (
                                    <button
                                        key={asset.id}
                                        type="button"
                                        onMouseDown={(event) => {
                                            event.preventDefault();
                                            insertAsset(asset);
                                        }}
                                        onMouseEnter={() => setActiveIndex(index)}
                                        className={cn(
                                            "flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] transition",
                                            index === activeIndex ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted",
                                        )}
                                    >
                                        <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded border border-border/70 bg-muted">
                                            {asset.imageUrl ? (
                                                <img src={asset.imageUrl} alt={asset.name} className="h-full w-full object-cover" />
                                            ) : (
                                                <ImageIcon className="size-3 text-muted-foreground/70" />
                                            )}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate font-medium">@{asset.name}</span>
                                        <span className={cn("shrink-0 rounded px-1 py-0.5 text-[9.5px]", style.badge)}>{style.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="px-2 py-2.5 text-center text-[11px] text-muted-foreground">
                            {assets.length ? "没有匹配的设定，请换个关键词" : "请先在「资产库」添加人物、场景或道具"}
                        </div>
                    )}
                </div>
            ) : null}
        </div>
    );
});
