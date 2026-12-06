export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";

export const canvasThemes = {
    light: {
        canvas: {
            background: "#f5f6f7",
            dot: "rgba(24,24,27,.18)",
            line: "rgba(24,24,27,.08)",
            selectionStroke: "#0d9488",
            selectionFill: "rgba(13,148,136,.08)",
        },
        node: {
            label: "#52525b",
            fill: "#eef0f2",
            panel: "#ffffff",
            stroke: "rgba(24,24,27,.10)",
            activeStroke: "#18181b",
            placeholder: "#9ca3af",
            text: "#18181b",
            muted: "#71717a",
            faint: "#a1a1aa",
        },
        toolbar: {
            panel: "rgba(255,255,255,.92)",
            border: "rgba(24,24,27,.09)",
            item: "#52525b",
            itemHover: "rgba(24,24,27,.06)",
            activeBg: "rgba(24,24,27,.09)",
            activeText: "#18181b",
        },
    },
    dark: {
        canvas: {
            background: "#0f1011",
            dot: "rgba(255,255,255,.15)",
            line: "rgba(255,255,255,.06)",
            selectionStroke: "#2dd4bf",
            selectionFill: "rgba(45,212,191,.10)",
        },
        node: {
            label: "#d4d4d8",
            fill: "#1f2023",
            panel: "#17181a",
            stroke: "rgba(255,255,255,.10)",
            activeStroke: "#f4f4f5",
            placeholder: "#71717a",
            text: "#f4f4f5",
            muted: "#a1a1aa",
            faint: "#71717a",
        },
        toolbar: {
            panel: "rgba(24,25,28,.90)",
            border: "rgba(255,255,255,.08)",
            item: "#a1a1aa",
            itemHover: "rgba(255,255,255,.08)",
            activeBg: "rgba(255,255,255,.13)",
            activeText: "#fafafa",
        },
    },
} as const;

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
