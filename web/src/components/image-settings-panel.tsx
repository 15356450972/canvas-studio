import { type ReactNode, useState } from "react";
import { ConfigProvider, Switch } from "antd";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { type CanvasTheme } from "@/lib/canvas-theme";
import { computeMediaSize, inferMediaRatio, inferMediaScale, mediaRatioOptions, mediaScaleOptions, readMediaDimensions } from "@/lib/media-size";
import { cn } from "@/lib/utils";
import type { AiConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";

const qualityOptions = [
    { value: "auto", labelKey: "auto" },
    { value: "high", labelKey: "high" },
    { value: "medium", labelKey: "medium" },
    { value: "low", labelKey: "low" },
];
const DIMENSION_STEP = 16;

export const imageQualityOptions = qualityOptions.map((item) => ({ value: item.value, get label() { return i18n.t(`settingsPanels.common.${item.labelKey}`); } }));
export const imageAspectOptions = mediaRatioOptions.map((item) => ({ value: item.value, label: item.value === "auto" ? i18n.t("settingsPanels.common.auto") : item.value }));
export const imageScaleOptions = mediaScaleOptions.map((value) => ({ value, label: value === "auto" ? i18n.t("settingsPanels.common.auto") : value }));

type ImageSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "quality" | "size" | "count" | "background", value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
    maxCount?: number;
    quickCount?: number;
};

export function ImageSettingsPanel({ config, onConfigChange, theme, showTitle = true, className = "w-[264px] space-y-2.5", maxCount = 15, quickCount = 10 }: ImageSettingsPanelProps) {
    const { t } = useTranslation();
    const [snapDimensionToStep, setSnapDimensionToStep] = useState(true);
    const quality = config.quality || "auto";
    const count = Math.max(1, Math.min(maxCount, Math.floor(Math.abs(Number(config.count)) || 1)));
    const activeSize = config.size || "auto";
    const transparentBackground = config.background === "transparent";
    const selectedScale = inferMediaScale(activeSize);
    const selectedRatio = inferMediaRatio(activeSize);
    const dimensions = readMediaDimensions(activeSize, selectedScale, selectedRatio);
    const applySize = (scale: string, ratio: string) => onConfigChange("size", computeMediaSize(scale, ratio));
    const selectScale = (scale: string) => applySize(scale, selectedRatio === "auto" ? "1:1" : selectedRatio);
    const selectRatio = (ratio: string) => applySize(selectedScale, ratio);
    const updateDimension = (key: "width" | "height", value: number | null) => {
        const next = Math.max(1, Math.floor(value || dimensions[key] || 1024));
        const width = key === "width" ? next : dimensions.width;
        const height = key === "height" ? next : dimensions.height;
        onConfigChange("size", `${alignDimension(width, snapDimensionToStep)}x${alignDimension(height, snapDimensionToStep)}`);
    };

    return (
        <ImageSettingsTheme theme={theme}>
            <div
                className={cn("text-foreground", className)}
                onMouseDown={(event) => {
                    event.stopPropagation();
                    if (event.target instanceof HTMLInputElement) return;
                    if (document.activeElement instanceof HTMLInputElement && event.currentTarget.contains(document.activeElement)) document.activeElement.blur();
                }}
            >
                {showTitle ? (
                    <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
                        <div className="flex items-center gap-1.5">
                            <span className="size-1.5 rounded-full bg-gradient-to-tr from-teal-500 to-cyan-400 shadow-[0_0_8px_rgba(20,184,166,0.75)]" />
                            <span className="text-xs font-semibold tracking-wide text-foreground">{t("settingsPanels.image.title")}</span>
                        </div>
                        <span className="rounded-md border border-teal-500/25 bg-teal-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-teal-700 dark:text-teal-300">
                            {imageSizeLabel(activeSize)} · {count}张
                        </span>
                    </div>
                ) : null}

                <div className="space-y-1.5">
                    <SettingTitle>{t("settingsPanels.image.quality")}</SettingTitle>
                    <div className="grid grid-cols-4 gap-1.5">
                        {qualityOptions.map((item) => (
                            <OptionPill key={item.value} selected={quality === item.value} onClick={() => onConfigChange("quality", item.value)}>
                                {t(`settingsPanels.common.${item.labelKey}`)}
                            </OptionPill>
                        ))}
                    </div>
                </div>

                <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                        <SettingTitle>{t("settingsPanels.image.size")}</SettingTitle>
                        <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-muted-foreground">{t("settingsPanels.image.align16")}</span>
                            <span title={t("settingsPanels.image.align16Hint")} onMouseDown={(event) => event.stopPropagation()}>
                                <Switch size="small" checked={snapDimensionToStep} onChange={setSnapDimensionToStep} />
                            </span>
                        </div>
                    </div>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                        <DimensionInput prefix="W" value={dimensions.width} disabled={selectedRatio === "auto"} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("width", value)} />
                        <span className="font-mono text-xs text-teal-600/60 dark:text-teal-300/60">×</span>
                        <DimensionInput prefix="H" value={dimensions.height} disabled={selectedRatio === "auto"} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("height", value)} />
                    </div>
                </div>

                <div className="space-y-1.5">
                    <SettingTitle>{t("settingsPanels.image.resolution")}</SettingTitle>
                    <div className="grid grid-cols-4 gap-1.5">
                        {mediaScaleOptions.map((value) => (
                            <OptionPill key={value} selected={selectedScale === value} onClick={() => selectScale(value)}>
                                {value === "auto" ? t("settingsPanels.common.auto") : value}
                            </OptionPill>
                        ))}
                    </div>
                </div>

                <div className="space-y-1.5">
                    <SettingTitle>{t("settingsPanels.image.aspectRatio")}</SettingTitle>
                    <div className="grid grid-cols-4 gap-1.5">
                        {mediaRatioOptions.map((item) => {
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
                                    onClick={() => selectRatio(item.value)}
                                >
                                    <AspectIcon width={item.width} height={item.height} selected={selected} />
                                    <span className="font-mono leading-none">{item.value === "auto" ? t("settingsPanels.common.auto") : item.value}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5">
                    <div className="min-w-0">
                        <div className="text-[10.5px] font-medium text-foreground">{t("settingsPanels.image.transparent")}</div>
                        <div className="truncate text-[9.5px] text-muted-foreground">{t("settingsPanels.image.transparentHint")}</div>
                    </div>
                    <span className="shrink-0" onMouseDown={(event) => event.stopPropagation()}>
                        <Switch size="small" checked={transparentBackground} onChange={(checked) => onConfigChange("background", checked ? "transparent" : "")} />
                    </span>
                </div>

                <div className="space-y-1.5">
                    <SettingTitle>{t("settingsPanels.image.count")}</SettingTitle>
                    <div className="grid grid-cols-4 gap-1.5">
                        {Array.from({ length: quickCount }, (_, index) => index + 1).map((value) => (
                            <OptionPill key={value} selected={count === value} onClick={() => onConfigChange("count", String(value))}>
                                {t("settingsPanels.image.images", { count: value })}
                            </OptionPill>
                        ))}
                        <CountInput value={count} max={maxCount} onChange={(value) => onConfigChange("count", String(value || 1))} />
                    </div>
                </div>
            </div>
        </ImageSettingsTheme>
    );
}

export function ImageSettingsTheme({ theme, children }: { theme: CanvasTheme; children: ReactNode }) {
    const colorMode = useThemeStore((state) => state.theme);
    const isDark = colorMode === "dark";
    const accent = isDark ? "#2dd4bf" : "#0d9488";
    const accentHover = isDark ? "#5eead4" : "#14b8a6";
    const rail = isDark ? "rgba(148, 224, 210, 0.16)" : "rgba(13, 148, 136, 0.16)";

    return (
        <ConfigProvider
            theme={{
                token: {
                    colorBgContainer: theme.toolbar.panel,
                    colorBgElevated: theme.toolbar.panel,
                    colorBorder: theme.node.stroke,
                    colorPrimary: accent,
                    colorText: theme.node.text,
                    colorTextLightSolid: isDark ? "#042f2e" : "#ffffff",
                },
                components: {
                    Button: { defaultBg: theme.toolbar.panel, defaultBorderColor: theme.node.stroke, defaultColor: theme.node.text },
                    Slider: {
                        railBg: rail,
                        railHoverBg: rail,
                        trackBg: accent,
                        trackHoverBg: accentHover,
                        handleColor: accent,
                        handleActiveColor: accentHover,
                        dotActiveBorderColor: accent,
                    },
                },
            }}
        >
            {children}
        </ConfigProvider>
    );
}

export function imageQualityLabel(value: string) {
    return (["auto", "high", "medium", "low"].includes(value) ? i18n.t(`settingsPanels.common.${value}`) : value);
}

export function imageSizeLabel(size: string) {
    const scale = inferMediaScale(size);
    const ratio = inferMediaRatio(size);
    if (ratio === "auto" || size === "auto") return i18n.t("settingsPanels.common.auto");
    if (scale === "auto") return ratio;
    return `${scale} · ${ratio}`;
}

function OptionPill({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            className={cn(
                "h-[26px] cursor-pointer rounded-[7px] border px-1.5 text-[11px] font-medium transition",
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

function DimensionInput({ prefix, value, disabled, alignToStep, onChange }: { prefix: string; value: number; disabled: boolean; alignToStep: boolean; onChange: (value: number | null) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = alignDimension(Math.max(1, Math.floor(Number(input.value) || value || 1024)), alignToStep);
        input.value = String(next);
        onChange(next);
    };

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
                defaultValue={value || ""}
                key={`${prefix}-${value}`}
                onBlur={(event) => commit(event.currentTarget)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function CountInput({ value, max, onChange }: { value: number; max: number; onChange: (value: number | null) => void }) {
    return (
        <label className="col-span-2 flex h-[26px] overflow-hidden rounded-[7px] border border-border/80 bg-muted/55 font-mono text-[11px] text-foreground transition focus-within:border-teal-500/70 focus-within:bg-background">
            <input
                type="number"
                min={1}
                max={max}
                className="min-w-0 flex-1 bg-transparent px-2 text-center text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                value={value || ""}
                onChange={(event) => onChange(Number(event.target.value) || null)}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function AspectIcon({ width, height, selected }: { width: number; height: number; selected: boolean }) {
    if (!width || !height) return null;
    const ratio = width / height;
    const boxWidth = ratio >= 1 ? 16 : Math.max(7, Math.round(16 * ratio));
    const boxHeight = ratio >= 1 ? Math.max(7, Math.round(16 / ratio)) : 16;
    return (
        <span className="grid h-4 w-5 place-items-center">
            <span
                className={cn(
                    "rounded-[2px] border-[1.5px] transition",
                    selected ? "border-teal-600 bg-teal-500/20 dark:border-teal-300 dark:bg-teal-400/20" : "border-current opacity-70",
                )}
                style={{ width: boxWidth, height: boxHeight }}
            />
        </span>
    );
}

function SettingTitle({ children }: { children: string }) {
    return <div className="text-[10.5px] font-medium tracking-wide text-muted-foreground">{children}</div>;
}

function alignDimension(value: number, enabled: boolean) {
    return enabled ? Math.ceil(value / DIMENSION_STEP) * DIMENSION_STEP : value;
}
