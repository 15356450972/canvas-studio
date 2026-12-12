import { useEffect, useRef, useState } from "react";
import { Camera, ChevronLeft, ChevronRight } from "lucide-react";
import { App, Button, Modal, Select } from "antd";

import { fetchableMediaUrl } from "@/lib/media-url";
import { formatTimestamp } from "@/services/api/video-reverse";
import type { VideoReverseEpisode, VideoReverseImageMedia } from "@/stores/use-video-reverse-store";
import { captureCurrentVideoElementFrame } from "../video-reverse-helpers";

type VideoFramePickerModalProps = {
    open: boolean;
    assetName: string;
    episodes: VideoReverseEpisode[];
    initialEpisodeId?: string;
    onCancel: () => void;
    onCaptured: (media: VideoReverseImageMedia) => void;
};

export function VideoFramePickerModal({
    open,
    assetName,
    episodes,
    initialEpisodeId,
    onCancel,
    onCaptured,
}: VideoFramePickerModalProps) {
    const { message } = App.useApp();
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [episodeId, setEpisodeId] = useState<string>("");
    const [currentTime, setCurrentTime] = useState(0);
    const [capturing, setCapturing] = useState(false);

    useEffect(() => {
        if (!open) return;
        const preferred = episodes.find((ep) => ep.id === initialEpisodeId && ep.video.url) || episodes.find((ep) => ep.video.url) || episodes[0];
        setEpisodeId(preferred?.id || "");
        setCurrentTime(0);
    }, [episodes, initialEpisodeId, open]);

    const currentEpisode = episodes.find((ep) => ep.id === episodeId) || episodes[0] || null;
    const videoSrc = currentEpisode?.video.url ? fetchableMediaUrl(currentEpisode.video.url) : "";

    const stepTime = (delta: number) => {
        const video = videoRef.current;
        if (!video) return;
        video.pause();
        const duration = Number.isFinite(video.duration) ? video.duration : 99999;
        const next = Math.min(Math.max(0, video.currentTime + delta), duration);
        video.currentTime = next;
        setCurrentTime(next);
    };

    const handleCapture = async () => {
        const video = videoRef.current;
        if (!video || video.readyState < 2) {
            message.warning("请先等待视频画面加载完成");
            return;
        }
        setCapturing(true);
        try {
            const media = await captureCurrentVideoElementFrame(video);
            onCaptured(media);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "视频截帧失败");
        } finally {
            setCapturing(false);
        }
    };

    return (
        <Modal
            title={`视频截帧 · ${assetName || "原片资产"}`}
            open={open}
            onCancel={onCancel}
            footer={null}
            width={780}
            destroyOnHidden
        >
            <div className="space-y-3 pt-2">
                {episodes.length > 1 ? (
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">选择来源分集</span>
                        <Select
                            size="small"
                            className="w-56"
                            value={currentEpisode?.id}
                            onChange={(val) => {
                                setEpisodeId(val);
                                setCurrentTime(0);
                            }}
                            options={episodes.map((ep) => ({
                                value: ep.id,
                                label: `第 ${ep.number} 集 · ${ep.title}`,
                            }))}
                        />
                    </div>
                ) : null}

                <div className="overflow-hidden rounded-xl border border-border bg-black">
                    {videoSrc ? (
                        <video
                            ref={videoRef}
                            key={videoSrc}
                            src={videoSrc}
                            crossOrigin="anonymous"
                            controls
                            playsInline
                            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                            className="max-h-[56vh] w-full object-contain"
                        />
                    ) : (
                        <div className="flex h-64 items-center justify-center text-xs text-white/60">当前分集没有可用视频</div>
                    )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                        <Button size="small" icon={<ChevronLeft className="size-3.5" />} onClick={() => stepTime(-1)}>
                            -1s
                        </Button>
                        <Button size="small" onClick={() => stepTime(-0.2)}>
                            -0.2s
                        </Button>
                        <span className="min-w-[92px] text-center font-mono text-xs text-muted-foreground">
                            {formatTimestamp(currentTime)}
                        </span>
                        <Button size="small" onClick={() => stepTime(0.2)}>
                            +0.2s
                        </Button>
                        <Button size="small" icon={<ChevronRight className="size-3.5" />} iconPlacement="end" onClick={() => stepTime(1)}>
                            +1s
                        </Button>
                    </div>

                    <div className="flex items-center gap-2">
                        <Button onClick={onCancel}>取消</Button>
                        <Button
                            type="primary"
                            loading={capturing}
                            disabled={!videoSrc}
                            icon={<Camera className="size-3.5" />}
                            onClick={() => void handleCapture()}
                        >
                            截取当前画面
                        </Button>
                    </div>
                </div>
            </div>
        </Modal>
    );
}
