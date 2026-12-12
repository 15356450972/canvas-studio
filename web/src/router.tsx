import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";

import UserLayout from "@/layouts/user-layout";
import AssetsPage from "@/pages/assets";
import CanvasPage from "@/pages/canvas";
import CanvasProjectPage from "@/pages/canvas/project";
import ComicDramaPage from "@/pages/comic-drama";
import ConfigPage from "@/pages/config";
import VideoReversePage from "@/pages/video-reverse";

export const router = createBrowserRouter([
    {
        element: (
            <UserLayout>
                <Outlet />
            </UserLayout>
        ),
        children: [
            { path: "/", element: <ComicDramaPage mode="home" /> },
            { path: "/comic-drama", element: <ComicDramaPage mode="home" /> },
            { path: "/comic-drama/:id", element: <ComicDramaPage mode="workspace" /> },
            { path: "/video-reverse", element: <VideoReversePage mode="home" /> },
            { path: "/video-reverse/:id", element: <VideoReversePage mode="workspace" /> },
            { path: "/canvas", element: <CanvasPage /> },
            { path: "/canvas/:id", element: <CanvasProjectPage /> },
            { path: "/assets", element: <AssetsPage /> },
            { path: "/config", element: <ConfigPage /> },
        ],
    },
    { path: "*", element: <Navigate to="/" replace /> },
]);
