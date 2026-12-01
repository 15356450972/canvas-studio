import { useEffect, useImperativeHandle, useMemo, useRef, useState, forwardRef, type KeyboardEvent } from "react";
import { Image as ImageIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import type { ComicDramaAsset, ComicDramaAssetKind } from "@/stores/use-comic-drama-store";

const KIND_STYLE: Record<ComicDramaAssetKind, { label: string; badge: string }> = {
    character: { label: "人物", badge: "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300" },
    scene: { label: "场景", badge: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300" },
    prop: { label: "道具", badge: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
};

type MentionRange = { start: number; end: number; query: string };

export type MentionTextareaHandle = {
    triggerMention: () => void;
    insertMentions: (names: string[]) => void;
    focus: () => void;
};

type MentionTextareaProps = {
    value: string;
    onChange: (value: string) => void;
    assets: ComicDramaAsset[];
    onMentionAsset: (assetId: string) => void;
    onPasteFiles?: (files: File[]) => void;
    onSubmitShortcut?: () => void;
    placeholder?: string;
    className?: string;
};

function findMentionRange(text: string, caret: number): MentionRange | null {
    const before = text.slice(0, caret);
    const match = /(?:^|[\s，。！？、；：,.!?;:(\[（【])@([^\s@，。！？、；：,.!?;:)\]}）】]{0,24})$/.exec(before);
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

export const MentionTextarea = forwardRef<MentionTextareaHandle, MentionTextareaProps>(function MentionTextarea(
    { value, onChange, assets, onMentionAsset, onPasteFiles, onSubmitShortcut, placeholder, className },
    ref,
) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [range, setRange] = useState<MentionRange | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);

    const candidates = useMemo(() => {
        if (!range) return [];
        const keyword = range.query.trim().toLowerCase();
        return assets.filter((asset) => {
            if (!keyword) return true;
            return asset.name.toLowerCase().includes(keyword) || KIND_STYLE[asset.kind].label.includes(keyword);
        });
    }, [assets, range]);

    useEffect(() => {
        setActiveIndex(0);
    }, [range?.query, candidates.length]);

    const syncRange = (nextText: string, caret: number) => {
        setRange(findMentionRange(nextText, caret));
    };

    const insertAsset = (asset: ComicDramaAsset) => {
        const target = range ?? { start: value.length, end: value.length, query: "" };
        const inserted = `@${asset.name} `;
        const nextValue = `${value.slice(0, target.start)}${inserted}${value.slice(target.end)}`;
        const nextCaret = target.start + inserted.length;
        onChange(nextValue);
        onMentionAsset(asset.id);
        setRange(null);
        requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(nextCaret, nextCaret);
        });
    };

    const triggerMention = () => {
        const el = textareaRef.current;
        if (!el) return;
        const start = el.selectionStart ?? value.length;
        const end = el.selectionEnd ?? value.length;
        const prefix = start > 0 && !/\s/.test(value[start - 1]) ? " @" : "@";
        const nextValue = `${value.slice(0, start)}${prefix}${value.slice(end)}`;
        const nextCaret = start + prefix.length;
        onChange(nextValue);
        requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(nextCaret, nextCaret);
            syncRange(nextValue, nextCaret);
        });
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
        const nextCaret = start + inserted.length;
        onChange(nextValue);
        setRange(null);
        requestAnimationFrame(() => {
            const target = textareaRef.current;
            if (!target) return;
            target.focus();
            target.setSelectionRange(nextCaret, nextCaret);
        });
    };

    useImperativeHandle(ref, () => ({
        triggerMention,
        insertMentions,
        focus: () => textareaRef.current?.focus(),
    }));

    const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && onSubmitShortcut) {
            event.preventDefault();
            setRange(null);
            onSubmitShortcut();
            return;
        }
        if (!range || !candidates.length) return;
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
        } else if (event.key === "Escape") {
            event.preventDefault();
            setRange(null);
        }
    };

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            {/* 固定高度容器内滑动预览，保证底部核心按钮始终在第一视野内 */}
            <textarea
                ref={textareaRef}
                value={value}
                placeholder={placeholder}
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
                    extractMentionedAssetIds(value, assets).forEach(onMentionAsset);
                    window.setTimeout(() => setRange(null), 160);
                }}
                className={cn(
                    "thin-scrollbar h-full w-full flex-1 resize-none overflow-y-auto border-0 bg-transparent px-5 py-4 text-[15px] leading-[1.8] text-foreground outline-none placeholder:text-muted-foreground/70",
                    className,
                )}
            />

            {range ? (
                <div className="absolute left-5 top-12 z-30 w-72 overflow-hidden rounded-xl border border-border bg-popover p-1.5 shadow-xl">
                    <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground">选择角色 / 场景 / 道具（回车插入）</div>
                    {candidates.length ? (
                        <div className="thin-scroll max-h-56 overflow-y-auto">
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
                                            "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition",
                                            index === activeIndex ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted",
                                        )}
                                    >
                                        <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/70 bg-muted">
                                            {asset.imageUrl ? (
                                                <img src={asset.imageUrl} alt={asset.name} className="h-full w-full object-cover" />
                                            ) : (
                                                <ImageIcon className="size-3.5 text-muted-foreground/70" />
                                            )}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate font-medium">@{asset.name}</span>
                                        <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px]", style.badge)}>{style.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="px-2.5 py-3 text-center text-xs text-muted-foreground">
                            {assets.length ? "没有匹配的设定，请换个关键词" : "请先在「02 角色定妆」添加设定"}
                        </div>
                    )}
                </div>
            ) : null}
        </div>
    );
});
