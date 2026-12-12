import { useState } from "react";
import { Menu, Moon, SlidersHorizontal, Sun } from "lucide-react";
import { Button, Tooltip } from "antd";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { AppConfigModal } from "@/components/layout/app-config-modal";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { cn } from "@/lib/utils";
import { useConfigStore } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";

function MiaowuMark() {
    return (
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-400 text-white shadow-sm shadow-teal-500/25">
            <svg viewBox="0 0 24 24" className="size-4.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 10.5V5.5l4 3h6l4-3v5a7 7 0 0 1-14 0Z" />
                <circle cx="9.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
                <circle cx="14.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
                <path d="M10.8 14.6c.7.6 1.7.6 2.4 0" />
            </svg>
        </span>
    );
}

export function AppTopNav() {
    const { t } = useTranslation();
    const { pathname } = useLocation();
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);

    // 仅在进入具体项目工作台（/comic-drama/:id、/video-reverse/:id 或 /canvas/:id）时隐藏全局顶栏，主页（/）与列表页保持一致单行顶栏
    const hideHeader =
        /^\/comic-drama\/[^/]+/.test(pathname) ||
        /^\/video-reverse\/[^/]+/.test(pathname) ||
        /^\/canvas\/[^/]+/.test(pathname);
    const slug = pathname === "/" ? "comic-drama" : pathname.split("/").filter(Boolean)[0];
    const activeToolSlug = navigationTools.some((tool) => tool.slug === slug) ? (slug as NavigationToolSlug) : "comic-drama";

    return (
        <>
            {!hideHeader ? (
            <header className="sticky top-0 z-20 h-11 shrink-0 border-b border-border/80 bg-card/90 backdrop-blur-xl">
                <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between gap-4 px-4">
                    <div className="flex min-w-0 items-center gap-2.5">
                        <Link to="/" className="flex shrink-0 items-center gap-2 text-foreground transition hover:opacity-85">
                            <MiaowuMark />
                            <span className="text-sm font-semibold tracking-tight">喵呜漫剧</span>
                        </Link>

                        <button
                            type="button"
                            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-accent-foreground md:hidden"
                            onClick={() => setMobileNavOpen(true)}
                            aria-label={t("topNav.openMenu")}
                        >
                            <Menu className="size-4" />
                        </button>
                    </div>

                    <nav className="hidden h-full items-center gap-1 md:flex">
                        {navigationTools.map((tool) => {
                            const Icon = tool.icon;
                            const active = tool.slug === activeToolSlug;
                            const target = tool.slug === "comic-drama" ? "/" : `/${tool.slug}`;
                            return (
                                <Link
                                    key={tool.slug}
                                    to={target}
                                    className={cn(
                                        "flex h-full items-center gap-1.5 border-b-2 px-3.5 text-xs transition",
                                        active
                                            ? "border-primary font-semibold text-primary"
                                            : "border-transparent text-muted-foreground hover:text-foreground",
                                    )}
                                >
                                    <Icon className="size-3.5" />
                                    <span>{t(`navigation.${tool.slug}`)}</span>
                                </Link>
                            );
                        })}
                    </nav>

                    <div className="flex shrink-0 items-center gap-1">
                        <Tooltip title="模型与渠道配置">
                            <Button
                                size="small"
                                type="text"
                                className="text-xs text-muted-foreground hover:!text-foreground"
                                icon={<SlidersHorizontal className="size-3.5" />}
                                onClick={() => openConfigDialog(false, "channels")}
                            >
                                <span className="hidden sm:inline">模型渠道</span>
                            </Button>
                        </Tooltip>
                        <Tooltip title={theme === "dark" ? "切换到清新浅色" : "切换到护眼暗色"}>
                            <Button
                                size="small"
                                type="text"
                                shape="circle"
                                className="text-muted-foreground hover:!text-foreground"
                                icon={theme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                            />
                        </Tooltip>
                    </div>
                </div>
            </header>
            ) : null}

            <MobileNavDrawer open={mobileNavOpen} activeToolSlug={activeToolSlug} onClose={() => setMobileNavOpen(false)} />
            <AppConfigModal />
        </>
    );
}
