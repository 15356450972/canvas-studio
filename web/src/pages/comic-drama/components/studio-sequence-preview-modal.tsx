import { useEffect, useMemo, useRef, useState } from "react";
import { Film, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Modal } from "antd";

import { cn } from "@/lib/utils";
import type { ComicDramaShot } from "@/stores/use-comic-drama-store";

type StudioSequencePreviewModalProps = {
    open: boolean;
    onClose: () => void;
    episodeCode: string;
    projectTitle: string;
    shots: ComicDramaShot[];
};

export function StudioSequencePreviewModal({ open, onClose, episodeCode, projectTitle, shots }: StudioSequencePreviewModalProps) {
    const playable = useMemo(() => shots.filter((item) => Boolean(item.video?.url)), [shots]);
    const [index, setIndex] = useState(0);
    const [playing, setPlaying] = useState(true);
    const videoRef = useRef<HTMLVideoElement>(null);

    useEffect(() => {
        if (open) {
            setIndex(0);
            setPlaying(true);
        }
    }, [open]);

    const current = playable[index] || null;

    useEffect(() => {
        if (!open || !current) return;
        const el = videoRef.current;
        if (!el) return;
        el.currentTime = 0;
        void el.play().catch(() => setPlaying(false));
    }, [current, open]);

    const togglePlay = () => {
        const el = videoRef.current;
        if (!el) return;
        if (el.paused) {
            void el.play();
            setPlaying(true);
        } else {
            el.pause();
            setPlaying(false);
        }
    };

    return (
        <Modal
            open={open}
            onCancel={onClose}
            footer={null}
            width={960}
            centered
            destroyOnHidden
            title={
                <div className="flex items-center gap-2 text-foreground">
                    <Film className="size-4 text-primary" />
                    <span>
                        成片联播预览 · {projectTitle} ({episodeCode})
                    </span>
                    <span className="rounded bg-accent px-2 py-0.5 font-mono text-xs text-accent-foreground">
                        {playable.length ? `${index + 1} / ${playable.length}` : "0 / 0"}
                    </span>
                </div>
            }
        >
            {current?.video?.url ? (
                <div className="flex flex-col gap-3 pt-2">
                    <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-border bg-black">
                        <video
                            ref={videoRef}
                            key={current.id}
                            src={current.video.url}
                            controls
                            playsInline
                            onEnded={() => {
                                if (index < playable.length - 1) setIndex((i) => i + 1);
                                else setPlaying(false);
                            }}
                            onPlay={() => setPlaying(true)}
                            onPause={() => setPlaying(false)}
                            className="h-full w-full object-contain"
                        />
                        <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-black/70 px-2.5 py-1 text-xs font-medium text-teal-300 backdrop-blur-xs">
                            {episodeCode}-视频{current.sequence} · {current.title}
                        </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                disabled={index <= 0}
                                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border bg-card px-3 text-xs text-foreground transition hover:border-primary/50 hover:text-primary disabled:opacity-40"
                            >
                                <SkipBack className="size-3.5" />
                                <span>上一镜</span>
                            </button>
                            <button
                                type="button"
                                onClick={togglePlay}
                                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition hover:opacity-90"
                            >
                                {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                                <span>{playing ? "暂停" : "播放"}</span>
                            </button>
                            <button
                                type="button"
                                disabled={index >= playable.length - 1}
                                onClick={() => setIndex((i) => Math.min(playable.length - 1, i + 1))}
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border bg-card px-3 text-xs text-foreground transition hover:border-primary/50 hover:text-primary disabled:opacity-40"
                            >
                                <span>下一镜</span>
                                <SkipForward className="size-3.5" />
                            </button>
                        </div>

                        <div className="studio-scrollbar flex max-w-[540px] items-center gap-1.5 overflow-x-auto py-0.5">
                            {playable.map((shot, idx) => (
                                <button
                                    key={shot.id}
                                    type="button"
                                    onClick={() => {
                                        setIndex(idx);
                                        setPlaying(true);
                                    }}
                                    className={cn(
                                        "shrink-0 cursor-pointer rounded-md border px-2 py-1 font-mono text-[11px] transition",
                                        idx === index
                                            ? "border-primary bg-accent font-semibold text-primary"
                                            : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
                                    )}
                                >
                                    #{shot.sequence}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            ) : (
                <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Film className="size-8 opacity-40" />
                    <span>当前还没有已生成的分镜视频，请先生成至少一个镜头视频。</span>
                </div>
            )}
        </Modal>
    );
}
