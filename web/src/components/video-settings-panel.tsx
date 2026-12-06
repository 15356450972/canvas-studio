import { type ReactNode } from "react";
import { Slider } from "antd";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { ImageSettingsTheme } from "@/components/image-settings-panel";
import { type CanvasTheme } from "@/lib/canvas-theme";
import { clampVideoSeconds, computeVideoSize, inferVideoRatio, parseVideoResolution, readVideoDimensions, VIDEO_SECONDS_MAX, VIDEO_SECONDS_MIN, videoRatioOptions } from "@/lib/media-size";
import { cn } from "@/lib/utils";
import { type AiConfig } from "@/stores/use-config-store";

const resolutionOptions = [
    { value: "480", label: "480p" },
    { value: "720", label: "720p" },
    { value: "1080", label: "1080p" },
];
const videoModeOptions = [
    { value: "frames", labelKey: "frames" },
    { value: "reference", labelKey: "reference" },
];

export const videoResolutionOptions = resolutionOptions.map((item) => ({ value: item.value, label: item.label }));
export const videoSizeOptions = videoRatioOptions.map((item) => ({ value: item.value, get label() { return item.value === "auto" ? i18n.t("settingsPanels.common.auto") : item.value; } }));
export const videoSecondsRange = { min: VIDEO_SECONDS_MIN, max: VIDEO_SECONDS_MAX };

type VideoSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "vquality" | "size" | "videoSeconds" | "videoGenerateAudio" | "videoWatermark" | "videoMode", value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
};

export function VideoSettingsPanel({ config, onConfigChange, theme, showTitle = true, className = "w-[264px] space-y-2.5" }: VideoSettingsPanelProps) {
    const { t } = useTranslation();
    const seconds = Number(clampVideoSeconds(config.videoSeconds || "6"));
    const videoMode = normalizeVideoModeValue(config.videoMode);
    const resolution = parseVideoResolution(config.vquality);
    const selectedRatio = inferVideoRatio(config.size || "auto");
    const dimensions = readVideoDimensions(config.size || "auto", resolution, selectedRatio);
    const applySize = (nextResolution: string, ratio: string) => {
        onConfigChange("vquality", nextResolution);
        onConfigChange("size", computeVideoSize(nextResolution, ratio));
    };
    const selectResolution = (nextResolution: string) => {
        if (selectedRatio === "auto") onConfigChange("vquality", nextResolution);
        else applySize(nextResolution, selectedRatio);
    };

    return (
        <ImageSettingsTheme theme={theme}>
            <div className={cn("text-foreground", className)} onMouseDown={(event) => event.stopPropagation()}>
                {showTitle ? (
                    <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
                        <div className="flex items-center gap-1.5">
                            <span className="size-1.5 rounded-full bg-gradient-to-tr from-teal-500 to-cyan-400 shadow-[0_0_8px_rgba(20,184,166,0.75)]" />
                            <span className="text-xs font-semibold tracking-wide text-foreground">{t("settingsPanels.video.title")}</span>
                        </div>
                        <span className="rounded-md border border-teal-500/25 bg-teal-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-teal-700 dark:text-teal-300">
                            {resolution}p · {selectedRatio === "auto" ? t("settingsPanels.common.auto") : selectedRatio} · {seconds}s
                        </span>
                    </div>
                ) : null}

                <SettingGroup title={t("settingsPanels.video.quality")}>
                    <div className="grid grid-cols-4 gap-1.5">
                        {resolutionOptions.map((item) => (
                            <OptionPill key={item.value} selected={resolution === item.value} onClick={() => selectResolution(item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                        <ResolutionInput value={resolution} onChange={selectResolution} />
                    </div>
                </SettingGroup>

                <SettingGroup title={t("settingsPanels.video.size")}>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                        <DimensionInput prefix="W" value={dimensions.width} disabled={selectedRatio === "auto"} onChange={(value) => updateDimension("width", value, dimensions, onConfigChange)} />
                        <span className="font-mono text-xs text-teal-600/60 dark:text-teal-300/60">×</span>
                        <DimensionInput prefix="H" value={dimensions.height} disabled={selectedRatio === "auto"} onChange={(value) => updateDimension("height", value, dimensions, onConfigChange)} />
                    </div>
                </SettingGroup>

                <SettingGroup title={t("settingsPanels.video.ratio")}>
                    <div className="grid grid-cols-4 gap-1.5">
                        {videoRatioOptions.map((item) => {
                            const selected = selectedRatio === item.value;
                            return (
                                <button
                                    key={item.value}
                                    type="button"
                                    className={cn(
                                        "flex h-[44px] cursor-pointer flex-col items-center justify-center gap-1 rounded-[7px] border text-[10px] font-medium transition",
                                        selected
                                            ? "border-teal-500/80 bg-gradient-to-b from-teal-500/15 to-cyan-500/10 text-teal-700 shadow-[0_0_12px_rgba(20,184,166,0.18)] dark:border-teal-400/75 dark:from-teal-400/20 dark:to-cyan-400/10 dark:text-teal-200"
                                            : "border-border/80 bg-background/60 text-muted-foreground hover:border-teal-500/40 hover:bg-muted/70 hover:text-foreground",
                                    )}
                                    onMouseDown={(event) => event.stopPropagation()}
                                    onClick={() => applySize(resolution, item.value)}
                                >
                                    <SizePreview width={item.width} height={item.height} selected={selected} />
                                    <span className="font-mono leading-none">{item.value === "auto" ? t("settingsPanels.common.auto") : item.value}</span>
                                </button>
                            );
                        })}
                    </div>
                </SettingGroup>

                <SettingGroup title={t("settingsPanels.video.seconds")}>
                    <div className="flex items-center gap-2.5" onMouseDown={(event) => event.stopPropagation()}>
                        <Slider className="min-w-0 flex-1 !my-1" min={VIDEO_SECONDS_MIN} max={VIDEO_SECONDS_MAX} step={1} value={seconds} onChange={(value) => onConfigChange("videoSeconds", String(Array.isArray(value) ? value[0] : value))} />
                        <SecondsInput value={seconds} onCommit={(value) => onConfigChange("videoSeconds", String(value))} />
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">s</span>
                    </div>
                </SettingGroup>

                <SettingGroup title={t("settingsPanels.video.mode")}>
                    <div className="grid grid-cols-2 gap-1.5">
                        {videoModeOptions.map((item) => (
                            <OptionPill key={item.value} selected={videoMode === item.value} onClick={() => onConfigChange("videoMode", item.value)}>
                                {t(`settingsPanels.video.modes.${item.labelKey}`)}
                            </OptionPill>
                        ))}
                    </div>
                </SettingGroup>
            </div>
        </ImageSettingsTheme>
    );
}

export function videoResolutionLabel(value: string) {
    return `${parseVideoResolution(value)}p`;
}

export function videoSizeLabel(value: string) {
    const ratio = inferVideoRatio(value);
    return ratio === "auto" ? i18n.t("settingsPanels.video.adaptive") : ratio;
}

export function videoSecondsLabel(value: string) {
    if (String(value).trim() === "-1") return i18n.t("settingsPanels.video.smart");
    return `${value || "6"}s`;
}

export function videoModeLabel(value: string) {
    return i18n.t(`settingsPanels.video.modes.${normalizeVideoModeValue(value)}`);
}

export function normalizeVideoModeValue(value: string | undefined) {
    return value === "reference" ? "reference" : "frames";
}

export function normalizeVideoSizeValue(value: string, resolution = "720") {
    if (value === "auto") return "auto";
    if (/^\d+x\d+$/.test(value || "")) return value;
    const ratio = inferVideoRatio(value);
    return ratio === "auto" ? "auto" : computeVideoSize(resolution, ratio);
}

export function normalizeVideoResolutionValue(value: string) {
    return parseVideoResolution(value);
}

function updateDimension(key: "width" | "height", value: number | null, dimensions: { width: number; height: number }, onConfigChange: VideoSettingsPanelProps["onConfigChange"]) {
    const next = Math.max(1, Math.floor(value || dimensions[key] || 720));
    onConfigChange("size", `${key === "width" ? next : dimensions.width}x${key === "height" ? next : dimensions.height}`);
}

function OptionPill({ selected, disabled = false, onClick, children }: { selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            disabled={disabled}
            className={cn(
                "h-[26px] cursor-pointer rounded-[7px] border px-1.5 font-mono text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-35",
                selected
                    ? "border-teal-500/80 bg-gradient-to-r from-teal-500/15 to-cyan-500/12 text-teal-700 shadow-[0_0_10px_rgba(20,184,166,0.18)] dark:border-teal-400/75 dark:from-teal-400/20 dark:to-cyan-400/15 dark:text-teal-200"
                    : "border-border/80 bg-background/60 text-foreground/85 hover:border-teal-500/40 hover:bg-muted/70 hover:text-foreground",
            )}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function SettingGroup({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="space-y-1.5">
            <div className="text-[10.5px] font-medium tracking-wide text-muted-foreground">{title}</div>
            {children}
        </div>
    );
}

function ResolutionInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    return (
        <label className="flex h-[26px] overflow-hidden rounded-[7px] border border-border/80 bg-muted/55 font-mono text-[11px] text-foreground transition focus-within:border-teal-500/70 focus-within:bg-background">
            <input
                type="number"
                min={1}
                className="min-w-0 flex-1 bg-transparent pl-1.5 pr-0.5 text-center text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onMouseDown={(event) => event.stopPropagation()}
            />
            <span className="grid w-4 shrink-0 place-items-center pr-1 text-[10px] text-muted-foreground">p</span>
        </label>
    );
}

function SecondsInput({ value, onCommit }: { value: number; onCommit: (value: number) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = Number(clampVideoSeconds(input.value));
        input.value = String(next);
        onCommit(next);
    };

    return (
        <label className="flex h-7 w-[50px] shrink-0 overflow-hidden rounded-lg border border-border/80 bg-muted/55 font-mono text-[11px] text-foreground transition focus-within:border-teal-500/70 focus-within:bg-background">
            <input
                type="number"
                min={VIDEO_SECONDS_MIN}
                max={VIDEO_SECONDS_MAX}
                className="min-w-0 flex-1 bg-transparent px-1.5 text-center text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                defaultValue={value}
                key={value}
                onBlur={(event) => commit(event.currentTarget)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function DimensionInput({ prefix, value, disabled, onChange }: { prefix: string; value: number; disabled: boolean; onChange: (value: number | null) => void }) {
    return (
        <label
            className={cn(
                "flex h-7 overflow-hidden rounded-lg border border-border/80 bg-muted/55 font-mono text-[11px] text-foreground transition focus-within:border-teal-500/70 focus-within:bg-background",
                disabled && "opacity-45",
            )}
        >
            <span className="grid w-6 shrink-0 place-items-center bg-teal-500/8 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                {prefix}
            </span>
            <input
                type="number"
                min={1}
                disabled={disabled}
                className="min-w-0 flex-1 bg-transparent px-1.5 text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                value={value || ""}
                onChange={(event) => onChange(Number(event.target.value) || null)}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function SizePreview({ width, height, selected }: { width: number; height: number; selected: boolean }) {
    if (!width || !height) return null;
    const longSide = Math.max(width, height);
    const previewWidth = Math.max(7, Math.round((width / longSide) * 16));
    const previewHeight = Math.max(7, Math.round((height / longSide) * 16));
    return (
        <span className="grid h-4 w-5 place-items-center">
            <span
                className={cn(
                    "rounded-[2px] border-[1.5px] transition",
                    selected ? "border-teal-600 bg-teal-500/20 dark:border-teal-300 dark:bg-teal-400/20" : "border-current opacity-70",
                )}
                style={{ width: previewWidth, height: previewHeight }}
            />
        </span>
    );
}
