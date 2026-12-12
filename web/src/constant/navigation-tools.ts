import { Clapperboard, Images, Maximize2, ScanSearch, Settings2 } from "lucide-react";

export const navigationTools = [
    {
        slug: "comic-drama",
        icon: Clapperboard,
    },
    {
        slug: "video-reverse",
        icon: ScanSearch,
    },
    {
        slug: "canvas",
        icon: Maximize2,
    },
    {
        slug: "assets",
        icon: Images,
    },
    {
        slug: "config",
        icon: Settings2,
    },
] as const;

export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];
