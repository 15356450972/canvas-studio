import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { App } from "antd";
import { ArrowRight, BookOpen, ChevronRight, FileText, Film, ListTree, LoaderCircle, NotebookPen, PanelLeftClose, PanelLeftOpen, PanelRightClose, Plus, Sparkles, Upload, Users, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { getActiveEpisode, getProjectEpisodes, useComicDramaStore, type ComicDramaProject } from "@/stores/use-comic-drama-store";
import { StudioCreationAssistant } from "./studio-creation-assistant";
import { useVideoReverseStore } from "@/stores/use-video-reverse-store";
import { applyAssetNameMapping, buildDramaScriptFromEpisode } from "@/pages/video-reverse/video-reverse-helpers";
import type { ScriptTarget } from "../comic-drama-ai";

const documents = {
    storySetting: { label: "故事设定", icon: NotebookPen, hint: "故事发生在哪里？主角想得到什么，又被什么挡住？" },
    outline: { label: "分集大纲", icon: ListTree, hint: "按集写下关键事件、转折和留给下一集的悬念。" },
    script: { label: "剧本正文", icon: FileText, hint: "从第一个场景开始，写下画面、动作和对白。" },
    novelSource: { label: "小说原文", icon: BookOpen, hint: "粘贴或导入小说原文。改编后的设定会单独保存。" },
};
type Section = keyof typeof documents;
type Draft = { section: Section; episodeId?: string; text: string; origin: string };
const tabs: ScriptTarget[] = ["storySetting", "outline", "script"];
const tool = "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg p-2 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45";
const primary = "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";

function ReverseScripts({ onPick }: { onPick: (name: string, text: string) => void }) {
    const projects = useVideoReverseStore((s) => s.projects);
    const ready = useVideoReverseStore((s) => s.hydrated);
    const available = projects.flatMap((p) => p.episodes.filter((ep) => ep.script?.trim() || ep.shots.length).map((ep) => ({ p, ep })));
    return (
        <div className="space-y-3">
            <h3 className="font-semibold">参考短剧拉片</h3>
            <p className="text-xs leading-5 text-muted-foreground">选择一集预览反推文本。只导入文字，保留本集已有的资产与分镜。</p>
            <Link className={cn(tool, "text-primary")} to="/video-reverse">
                <Upload size={15} />
                去视频反推上传原片
                <ArrowRight size={14} />
            </Link>
            {!ready ? (
                <p>正在读取反推项目…</p>
            ) : !available.length ? (
                <p className="text-xs text-muted-foreground">暂无可用文本。完成剧本反推或逐镜拉片后，回到这里选择分集。</p>
            ) : (
                available.map(({ p, ep }) => {
                    const name = `${p.title} · ${ep.title}`;
                    return (
                        <button
                            key={ep.id}
                            className={cn(tool, "w-full justify-between bg-muted/60 text-left text-foreground")}
                            onClick={() => onPick(name, ep.script?.trim() ? applyAssetNameMapping(ep.script.trim(), p.assets) : buildDramaScriptFromEpisode(ep, p.assets))}
                        >
                            <span className="truncate">{name}</span>
                            <ChevronRight className="size-4 shrink-0" />
                        </button>
                    );
                })
            )}
        </div>
    );
}

type Props = {
    project: ComicDramaProject;
    visible: boolean;
    ensureTextModel: () => boolean;
    onSelectEpisode: (id: string) => void;
    onAddEpisode: () => void;
    onSplit: () => void;
    onExtract: () => void;
    extracting: boolean;
};

export function StudioScriptWorkspace({ project, visible, ensureTextModel, onSelectEpisode, onAddEpisode, onSplit, onExtract, extracting }: Props) {
    const { message, modal } = App.useApp();
    const update = useComicDramaStore((s) => s.updateProject);
    const episodes = getProjectEpisodes(project);
    const episode = getActiveEpisode(project);
    const section = project.scriptSection ?? (project.script ? "script" : "storySetting");
    const [directory, setDirectory] = useState(() => window.innerWidth >= 1100);
    const [assistant, setAssistant] = useState(() => window.innerWidth >= 900);
    const [reverse, setReverse] = useState(false);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [writing, setWriting] = useState(false);
    const [busy, setBusy] = useState(false);
    const editor = useRef<HTMLTextAreaElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const wide = window.matchMedia("(min-width: 1100px)");
        const medium = window.matchMedia("(min-width: 900px)");
        const syncDirectory = () => setDirectory(wide.matches);
        const syncAssistant = () => setAssistant(medium.matches);
        wide.addEventListener("change", syncDirectory);
        medium.addEventListener("change", syncAssistant);
        return () => {
            wide.removeEventListener("change", syncDirectory);
            medium.removeEventListener("change", syncAssistant);
        };
    }, []);
    if (!visible) return null;

    const body = project[section] ?? "";
    const novel = section === "novelSource";
    const target: ScriptTarget = section === "novelSource" ? "storySetting" : section;
    const selected = documents[section];
    const draftEpisode = episodes.find((ep) => ep.id === draft?.episodeId);
    const draftLabel = draft && (draft.section === "script" ? draftEpisode?.title || "原分集已删除" : documents[draft.section].label);
    const draftValue = draft && (draft.section === "script" ? draftEpisode?.script : project[draft.section]);
    const canApply = !!draft?.text.trim() && (!draft.episodeId || !!draftEpisode);
    const showSection = (next: Section, value?: string) => {
        update(project.id, { scriptSection: next, ...(value !== undefined && { [next]: value }) });
        setReverse(false);
        if (window.innerWidth < 1100) setDirectory(false);
        if (window.innerWidth < 900) setAssistant(false);
    };
    const preview = (next: Section, text: string, origin: string) => {
        if (!text.trim()) return message.warning("没有可用的文本内容");
        setDraft({ section: next, text, origin, episodeId: next === "script" ? episode.id : undefined });
        setReverse(false);
        setAssistant(true);
    };
    const importFile = async (file: File) => {
        setBusy(true);
        try {
            preview(section, await file.text(), file.name);
        } catch {
            message.error("无法读取文件，请重新选择文本文件");
        } finally {
            setBusy(false);
        }
    };
    const applyDraft = (append: boolean) => {
        if (!draft) return;
        const commit = () => {
            const value = append && draftValue ? draftValue + "\n\n" + draft.text : draft.text;
            if (draft.section === "script") {
                if (!draftEpisode) return;
                onSelectEpisode(draftEpisode.id);
            }
            showSection(draft.section, value);
            setDraft(null);
            message.success(`已写入${draftLabel}`);
        };
        if (!append && draftValue?.trim()) {
            modal.confirm({ title: `替换「${draftLabel}」现有内容？`, content: "替换后原文将被覆盖。", okText: "替换", cancelText: "取消", onOk: commit });
        } else commit();
    };
    return (
        <section className="relative flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden text-sm">
            {directory && (
                <aside className="flex w-[clamp(190px,15vw,246px)] shrink-0 flex-col rounded-2xl bg-card p-3 max-[1100px]:absolute max-[1100px]:inset-y-0 max-[1100px]:left-0 max-[1100px]:z-20 max-[1100px]:shadow-xl">
                    <div className="mb-4 flex items-center justify-between pl-2 font-semibold">
                        创作目录
                        <button className={tool} aria-label="收起目录" onClick={() => setDirectory(false)}>
                            <PanelLeftClose size={16} />
                        </button>
                    </div>
                    {(["storySetting", "outline", "novelSource"] as const).map((key) => {
                        if (key === "novelSource" && !project.novelSource && !novel) return null;
                        const { icon: Icon, label } = documents[key];
                        return (
                            <button key={key} onClick={() => showSection(key)} aria-pressed={section === key} className={cn(tool, "mb-1 justify-start gap-3 px-3 py-2.5 text-[13px]", section === key && "bg-accent text-primary")}>
                                <Icon size={16} />
                                {label}
                            </button>
                        );
                    })}
                    <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3 pl-2 text-xs text-muted-foreground">
                        分集正文 · {episodes.length} 集
                        <button
                            className={tool}
                            title="新增一集"
                            aria-label="新增一集"
                            onClick={() => {
                                onAddEpisode();
                                showSection("script");
                            }}
                        >
                            <Plus size={16} />
                        </button>
                    </div>
                    <div className="studio-scrollbar min-h-0 overflow-y-auto">
                        {episodes.map((ep) => (
                            <button
                                key={ep.id}
                                onClick={() => {
                                    onSelectEpisode(ep.id);
                                    showSection("script");
                                }}
                                className={cn(tool, "mt-1 w-full justify-start gap-3 px-3 py-2.5 text-[13px]", section === "script" && episode.id === ep.id && "bg-accent text-primary")}
                            >
                                <FileText className="size-4 shrink-0" />
                                <span className="truncate">{ep.title}</span>
                                {ep.script.trim() && <span className="ml-auto text-[11px] opacity-70">{ep.script.trim().length}字</span>}
                            </button>
                        ))}
                    </div>
                </aside>
            )}

            <div className="mx-auto flex min-w-0 max-w-[920px] flex-1 flex-col px-[clamp(12px,3.6vw,72px)] pt-[clamp(12px,4vh,56px)] max-lg:px-3">
                <div className="flex items-center gap-2">
                    {!directory && (
                        <button
                            className={tool}
                            aria-label="展开目录"
                            onClick={() => {
                                setDirectory(true);
                                if (window.innerWidth < 900) setAssistant(false);
                            }}
                        >
                            <PanelLeftOpen size={17} />
                        </button>
                    )}
                    <input className="min-w-0 flex-1 bg-transparent text-2xl font-semibold outline-none" aria-label="剧本项目名称" placeholder="未命名剧本" value={project.title} onChange={(e) => update(project.id, { title: e.target.value })} />
                    <button className={tool} disabled={busy || writing || !!draft} title={draft ? "请先处理待写入的草稿" : `导入到${selected.label}`} onClick={() => fileInput.current?.click()}>
                        <Upload size={15} />
                        导入文本
                    </button>
                    <input
                        hidden
                        ref={fileInput}
                        type="file"
                        accept=".txt,.md,text/plain,text/markdown"
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void importFile(file);
                            e.target.value = "";
                        }}
                    />
                    {!assistant && (
                        <button
                            className={cn(tool, "text-primary")}
                            onClick={() => {
                                setAssistant(true);
                                if (window.innerWidth < 1100) setDirectory(false);
                            }}
                        >
                            <Sparkles size={15} />
                            创作助手
                        </button>
                    )}
                </div>
                <p className="mt-2 mb-5 text-xs text-muted-foreground">
                    共 {episodes.length} 集　·　剧本正文累计 {episodes.reduce((n, ep) => n + ep.script.trim().length, 0)} 字
                </p>
                <div className="flex flex-wrap items-center gap-1 border-t border-border pt-5">
                    {[...tabs, ...(novel ? ["novelSource" as const] : [])].map((key) => (
                        <button key={key} className={cn(tool, "rounded-full px-4 text-[13px]", section === key && "bg-accent font-semibold text-primary")} aria-pressed={section === key} onClick={() => showSection(key)}>
                            {documents[key].label}
                        </button>
                    ))}
                </div>
                <div className="mt-6 mb-2 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                        {section === "script" ? episode.title : "全剧共享"}　·　{body.trim().length} 字
                    </span>
                    <span>自动保存到本地</span>
                </div>
                <div className="relative flex min-h-0 flex-1">
                    {!body && section === "storySetting" && (
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-12 text-muted-foreground/70 [@media(max-height:560px)]:hidden" aria-hidden="true">
                            <svg viewBox="0 0 112 90" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="mb-3 w-24 text-primary/55">
                                <path fill="currentColor" opacity=".09" stroke="none" d="M13 52Q11 11 58 11T99 56Q99 81 54 82T13 52Z" />
                                <path d="M31 53Q24 43 30 18L44 28Q56 25 65 28L79 18Q84 40 78 53" />
                                <path d="M42 40v3m25-3v3m-15 2q3 4 6 0M20 44l8 1m53 0 8-1" />
                                <path fill="var(--background)" d="M19 51q18-3 36 6 18-9 36-6v24q-18-3-36 5-18-8-36-5Z" />
                                <path d="M55 57v23M30 62l13 2m22 0 13-2M91 22v12m-6-6h12M19 15v8m-4-4h8" />
                            </svg>
                            <span className="text-xs">直接写下设定，或让创作助手帮你起笔</span>
                        </div>
                    )}
                    <textarea
                        key={section === "script" ? episode.id : section}
                        ref={editor}
                        aria-label={selected.label}
                        value={body}
                        onChange={(e) => update(project.id, { scriptSection: section, [section]: e.target.value })}
                        placeholder={selected.hint}
                        className="studio-scrollbar min-h-0 w-full flex-1 resize-none border-0 bg-transparent py-3 text-[15px] leading-[2] outline-none placeholder:text-muted-foreground/70"
                    />
                </div>
                <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 py-4">
                    {section === "script" ? (
                        <>
                            <button className={tool} disabled={!body.trim()} onClick={onSplit}>
                                <Film size={15} />
                                直接拆镜头
                            </button>
                            <button className={primary} disabled={extracting || !body.trim()} onClick={onExtract}>
                                {extracting ? <LoaderCircle className="size-4 animate-spin" /> : <Users size={15} />}提取角色与场景
                            </button>
                        </>
                    ) : (
                        <button className={primary} onClick={() => showSection(novel ? "storySetting" : section === "storySetting" ? "outline" : "script")}>
                            {novel ? "查看故事设定" : section === "storySetting" ? "编写分集大纲" : "编写本集正文"}
                            <ArrowRight size={14} />
                        </button>
                    )}
                </footer>
            </div>

            <aside
                className={cn(
                    assistant ? "flex" : "hidden",
                    "w-[clamp(348px,30vw,470px)] shrink-0 flex-col rounded-2xl bg-card p-3 max-[900px]:absolute max-[900px]:inset-y-0 max-[900px]:right-0 max-[900px]:z-10 max-[900px]:max-w-full max-[900px]:shadow-xl",
                )}
            >
                <header className="flex items-center gap-2 pl-2 font-semibold">
                    <Sparkles className="size-4 text-primary" />
                    创作助手
                    <button className={cn(tool, "ml-auto")} aria-label="收起助手" onClick={() => setAssistant(false)}>
                        <PanelRightClose size={16} />
                    </button>
                </header>
                {draft ? (
                    <div className="flex min-h-0 flex-1 flex-col gap-3 p-2 pt-5">
                        <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold text-primary">草稿 · {draftLabel}</span>
                            <span className="shrink-0 text-xs text-muted-foreground">尚未保存</span>
                        </div>
                        <p className="line-clamp-2 break-words text-xs leading-5 text-muted-foreground" title={draft.origin}>
                            {draft.origin}
                        </p>
                        <textarea
                            className="studio-scrollbar min-h-0 flex-1 resize-none rounded-xl bg-muted/60 p-3 text-sm leading-7 outline-none focus:ring-1 focus:ring-primary/40"
                            aria-label="草稿预览"
                            value={draft.text}
                            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                        />
                        <div className="flex items-center justify-end gap-1">
                            <button className={cn(tool, "mr-auto")} onClick={() => setDraft(null)}>
                                放弃
                            </button>
                            <button className={tool} disabled={!canApply} onClick={() => applyDraft(true)}>
                                追加
                            </button>
                            <button className={primary} disabled={!canApply} onClick={() => applyDraft(false)}>
                                {draftValue?.trim() ? "替换原文" : "写入文稿"}
                            </button>
                        </div>
                    </div>
                ) : reverse ? (
                    <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto p-2">
                        <button className={cn(tool, "mb-4")} onClick={() => setReverse(false)}>
                            <X size={14} />
                            返回创作助手
                        </button>
                        <ReverseScripts onPick={(name, text) => preview("script", text, name)} />
                    </div>
                ) : null}
                <div className={cn("min-h-0 flex-1 flex-col", draft || reverse ? "hidden" : "flex")}>
                    <StudioCreationAssistant
                        key={episode.id}
                        project={project}
                        target={target}
                        ensureTextModel={ensureTextModel}
                        onWriting={setWriting}
                        onPreview={preview}
                        onStart={(id) => {
                            if (id === "video") return setReverse(true);
                            showSection(id === "idea" ? "storySetting" : id === "novel" ? "novelSource" : "script");
                            if (id === "idea") setAssistant(true);
                            else requestAnimationFrame(() => editor.current?.focus());
                        }}
                    />
                </div>
            </aside>
        </section>
    );
}
