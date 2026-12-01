import type { ThemeConfig } from "antd";
import { theme as antdTheme } from "antd";

const palette = {
    light: {
        primary: "#0d9488",
        primaryHover: "#0f766e",
        primaryText: "#ffffff",
        bgBase: "#f5faf8",
        bgContainer: "#ffffff",
        elevatedBg: "#ffffff",
        border: "#dcebe4",
        itemHoverBg: "rgba(13, 148, 136, 0.07)",
        itemSelectedBg: "rgba(13, 148, 136, 0.13)",
        itemSelectedHoverBg: "rgba(13, 148, 136, 0.18)",
        itemText: "#134e4a",
        tableSelectedBg: "rgba(13, 148, 136, 0.06)",
        tableSelectedHoverBg: "rgba(13, 148, 136, 0.1)",
    },
    dark: {
        primary: "#2dd4bf",
        primaryHover: "#5eead4",
        primaryText: "#042f2e",
        bgBase: "#0f1716",
        bgContainer: "#152120",
        elevatedBg: "#192826",
        border: "#233633",
        itemHoverBg: "rgba(45, 212, 191, 0.1)",
        itemSelectedBg: "rgba(45, 212, 191, 0.16)",
        itemSelectedHoverBg: "rgba(45, 212, 191, 0.22)",
        itemText: "#ccfbf1",
        tableSelectedBg: "rgba(45, 212, 191, 0.08)",
        tableSelectedHoverBg: "rgba(45, 212, 191, 0.14)",
    },
};

export function getAntThemeConfig(dark: boolean): ThemeConfig {
    const color = dark ? palette.dark : palette.light;

    return {
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        cssVar: { key: dark ? "infinite-canvas-dark" : "infinite-canvas-light" },
        token: {
            borderRadius: 10,
            borderRadiusLG: 14,
            borderRadiusSM: 8,
            colorPrimary: color.primary,
            colorInfo: color.primary,
            colorLink: color.primary,
            colorLinkHover: color.primaryHover,
            colorLinkActive: color.primary,
            colorTextLightSolid: color.primaryText,
            colorBgBase: color.bgBase,
            colorBgContainer: color.bgContainer,
            colorBgElevated: color.elevatedBg,
            colorBorder: color.border,
            colorBorderSecondary: color.border,
            controlItemBgHover: color.itemHoverBg,
            controlItemBgActive: color.itemSelectedBg,
            controlItemBgActiveHover: color.itemSelectedHoverBg,
        },
        components: {
            Button: {
                primaryShadow: "0 4px 12px rgba(13, 148, 136, 0.18)",
                defaultShadow: "none",
            },
            Dropdown: {
                colorBgElevated: color.elevatedBg,
                colorText: color.itemText,
                controlItemBgHover: color.itemHoverBg,
                controlItemBgActive: color.itemSelectedBg,
                controlItemBgActiveHover: color.itemSelectedHoverBg,
            },
            Menu: {
                popupBg: color.elevatedBg,
                itemActiveBg: color.itemSelectedBg,
                itemHoverBg: color.itemHoverBg,
                itemSelectedBg: color.itemSelectedBg,
                itemSelectedColor: color.itemText,
                darkPopupBg: palette.dark.elevatedBg,
                darkItemHoverBg: palette.dark.itemHoverBg,
                darkItemSelectedBg: palette.dark.itemSelectedBg,
                darkItemSelectedColor: palette.dark.itemText,
            },
            Select: {
                optionActiveBg: color.itemHoverBg,
                optionSelectedBg: color.itemSelectedBg,
                optionSelectedColor: color.itemText,
            },
            Table: {
                rowSelectedBg: color.tableSelectedBg,
                rowSelectedHoverBg: color.tableSelectedHoverBg,
            },
        },
    };
}
