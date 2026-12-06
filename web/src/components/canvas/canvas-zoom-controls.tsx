import type { ReactNode } from "react";
import { useState } from "react";
import { ChevronDown, Compass, Focus, Hand, HelpCircle, Minus, MousePointer2, Plus } from "lucide-react";
import { Modal, Popover, Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";

type CanvasZoomControlsProps = {
    scale: number;
    canvasTool?: "select" | "pan";
    onCanvasToolChange?: (tool: "select" | "pan") => void;
    onScaleChange: (scale: number) => void;
    onReset: () => void;
    isMiniMapOpen: boolean;
    onToggleMiniMap: () => void;
};

const ZOOM_PRESETS = [0.25, 0.5, 1, 1.5, 2] as const;

export function CanvasZoomControls({
    scale,
    canvasTool,
    onCanvasToolChange,
    onScaleChange,
    onReset,
    isMiniMapOpen,
    onToggleMiniMap,
}: CanvasZoomControlsProps) {
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const [zoomOpen, setZoomOpen] = useState(false);
    const { t } = useTranslation();
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const dockStyle = {
        background: theme.toolbar.panel,
        borderColor: theme.toolbar.border,
        color: theme.toolbar.item,
        boxShadow: colorTheme === "dark" ? "0 10px 30px rgba(0,0,0,.38)" : "0 8px 24px rgba(15,23,42,.08)",
    };
    const activeStyle = { background: theme.toolbar.activeBg, color: theme.toolbar.activeText };
    const percent = Math.round(scale * 100);

    return (
        <div
            className="absolute bottom-4 left-3 z-50"
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className="flex h-9 items-center gap-0.5 rounded-xl border px-1 backdrop-blur-md" style={dockStyle}>
                {canvasTool && onCanvasToolChange ? (
                    <>
                        <Tooltip title={t("canvas.toolbar.select")}>
                            <button
                                type="button"
                                aria-label={t("canvas.toolbar.select")}
                                onClick={() => onCanvasToolChange("select")}
                                className="grid size-7 cursor-pointer place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10"
                                style={canvasTool === "select" ? activeStyle : { color: theme.toolbar.item }}
                            >
                                <MousePointer2 className="size-3.5" />
                            </button>
                        </Tooltip>
                        <Tooltip title={t("canvas.toolbar.pan")}>
                            <button
                                type="button"
                                aria-label={t("canvas.toolbar.pan")}
                                onClick={() => onCanvasToolChange("pan")}
                                className="grid size-7 cursor-pointer place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10"
                                style={canvasTool === "pan" ? activeStyle : { color: theme.toolbar.item }}
                            >
                                <Hand className="size-3.5" />
                            </button>
                        </Tooltip>
                        <span className="mx-0.5 h-4 w-px" style={{ background: theme.toolbar.border }} />
                    </>
                ) : null}

                <Tooltip title={isMiniMapOpen ? t("canvas.miniMapClose") : t("canvas.miniMapOpen")}>
                    <button
                        type="button"
                        onClick={onToggleMiniMap}
                        aria-label={isMiniMapOpen ? t("canvas.miniMapClose") : t("canvas.miniMapOpen")}
                        className="grid size-7 cursor-pointer place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10"
                        style={isMiniMapOpen ? activeStyle : { color: theme.toolbar.item }}
                    >
                        <Compass className="size-3.5" />
                    </button>
                </Tooltip>

                <Tooltip title={t("canvas.resetView")}>
                    <button
                        type="button"
                        onClick={onReset}
                        aria-label={t("canvas.resetView")}
                        className="grid size-7 cursor-pointer place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10"
                        style={{ color: theme.toolbar.item }}
                    >
                        <Focus className="size-3.5" />
                    </button>
                </Tooltip>

                <span className="mx-0.5 h-4 w-px" style={{ background: theme.toolbar.border }} />

                <Popover
                    open={zoomOpen}
                    onOpenChange={setZoomOpen}
                    trigger="click"
                    placement="topLeft"
                    arrow={false}
                    styles={{ container: { padding: 8 } }}
                    content={
                        <div className="w-[196px] space-y-2.5 select-none">
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => onScaleChange(Math.max(0.05, +(scale - 0.1).toFixed(2)))}
                                    className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition hover:bg-black/5 dark:hover:bg-white/10"
                                >
                                    <Minus className="size-3" />
                                </button>
                                <input
                                    type="range"
                                    min="5"
                                    max="500"
                                    step="1"
                                    value={percent}
                                    className="min-w-0 flex-1"
                                    style={{ accentColor: theme.node.activeStroke }}
                                    onChange={(event) => onScaleChange(Number(event.target.value) / 100)}
                                    aria-label={t("canvas.zoom")}
                                />
                                <button
                                    type="button"
                                    onClick={() => onScaleChange(Math.min(5, +(scale + 0.1).toFixed(2)))}
                                    className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition hover:bg-black/5 dark:hover:bg-white/10"
                                >
                                    <Plus className="size-3" />
                                </button>
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                                {ZOOM_PRESETS.map((preset) => (
                                    <button
                                        key={preset}
                                        type="button"
                                        onClick={() => {
                                            onScaleChange(preset);
                                            setZoomOpen(false);
                                        }}
                                        className="h-6 cursor-pointer rounded-md font-mono text-[11px] transition hover:bg-black/5 dark:hover:bg-white/10"
                                        style={Math.abs(scale - preset) < 0.02 ? activeStyle : undefined}
                                    >
                                        {Math.round(preset * 100)}%
                                    </button>
                                ))}
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    onReset();
                                    setZoomOpen(false);
                                }}
                                className="flex h-7 w-full cursor-pointer items-center justify-center rounded-lg text-xs font-medium transition hover:bg-black/5 dark:hover:bg-white/10"
                            >
                                {t("canvas.resetView")}
                            </button>
                        </div>
                    }
                >
                    <button
                        type="button"
                        aria-label={t("canvas.zoom")}
                        className="inline-flex h-7 cursor-pointer items-center gap-0.5 rounded-lg px-2 font-mono text-[11.5px] font-medium tabular-nums transition hover:bg-black/5 dark:hover:bg-white/10"
                        style={zoomOpen ? activeStyle : { color: theme.node.text }}
                    >
                        <span>{percent}%</span>
                        <ChevronDown className="size-3 opacity-55" />
                    </button>
                </Popover>

                <Tooltip title={t("canvas.shortcuts")}>
                    <button
                        type="button"
                        onClick={() => setShortcutsOpen(true)}
                        aria-label={t("canvas.shortcuts")}
                        className="grid size-7 cursor-pointer place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10"
                        style={shortcutsOpen ? activeStyle : { color: theme.toolbar.item }}
                    >
                        <HelpCircle className="size-3.5" />
                    </button>
                </Tooltip>
            </div>

            <Modal title={t("canvas.shortcuts")} open={shortcutsOpen} onCancel={() => setShortcutsOpen(false)} footer={null} centered>
                <div className="space-y-3 border-t pt-4 text-sm" style={{ borderColor: theme.node.stroke }}>
                    <Shortcut label={`Ctrl / Space + ${t("canvas.shortcut.drag")}`} value={t("canvas.shortcut.toggleTool")} />
                    <Shortcut label={t("canvas.shortcut.wheel")} value={t("canvas.shortcut.zoom")} />
                    <Shortcut label={t("canvas.shortcut.drag")} value={t("canvas.shortcut.boxSelect")} />
                    <Shortcut label={`Shift / Cmd + ${t("canvas.shortcut.click")}`} value={t("canvas.shortcut.addSelection")} />
                    <Shortcut label="Ctrl / Cmd + C / V" value={t("canvas.shortcut.copyPasteNodes")} />
                    <Shortcut label="Ctrl / Cmd + G" value={t("canvas.shortcut.group")} />
                    <Shortcut label="Ctrl / Cmd + Shift + G" value={t("canvas.shortcut.ungroup")} />
                    <Shortcut label="Delete / Backspace" value={t("canvas.shortcut.delete")} />
                </div>
            </Modal>
        </div>
    );
}

function Shortcut({ label, value }: { label: ReactNode; value: string }) {
    return (
        <div className="flex items-center justify-between gap-4">
            <span className="text-base font-medium">{label}</span>
            <span className="opacity-60">{value}</span>
        </div>
    );
}
