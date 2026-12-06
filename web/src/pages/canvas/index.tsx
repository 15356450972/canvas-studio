import { useEffect, useMemo, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { App, Button } from "antd";
import { Download, FileUp, LayoutGrid, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { readZip } from "@/lib/zip";
import { setMediaBlob } from "@/services/file-storage";
import { setImageBlob } from "@/services/image-storage";
import { CanvasDeleteProjectsDialog } from "@/components/canvas/canvas-delete-projects-dialog";
import { CanvasProjectCard } from "@/components/canvas/canvas-project-card";
import type { CanvasExportFile } from "@/types/canvas-export";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";
import { exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { hasAgentUrlBootstrap } from "@/lib/agent/agent-url-bootstrap";

export default function CanvasPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const inputRef = useRef<HTMLInputElement>(null);
    const autoOpenRef = useRef(false);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const projects = useCanvasStore((state) => state.projects);
    const createProject = useCanvasStore((state) => state.createProject);
    const importProject = useCanvasStore((state) => state.importProject);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const removeSelectedIds = useCanvasUiStore((state) => state.removeSelectedProjectIds);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);

    const validSelectedIds = useMemo(() => {
        const projectIds = new Set(projects.map((project) => project.id));
        return selectedIds.filter((id) => projectIds.has(id));
    }, [projects, selectedIds]);

    const mode = searchParams.get("mode");
    const agentMode = mode === "new" || mode === "recent" || mode === "choose";
    const agentQuery = agentMode ? `?${searchParams.toString()}` : "";
    const enterProject = (id: string) => {
        const agentHash = hasAgentUrlBootstrap(window.location.hash) ? window.location.hash : "";
        navigate(`/canvas/${id}${agentQuery}${agentHash}`, { replace: Boolean(agentHash) });
    };
    const createAndEnter = () => enterProject(createProject(t("canvas.defaultTitle", { count: projects.length + 1 })));
    const importCanvas = async (file?: File) => {
        if (!file) return;
        try {
            const zip = await readZip(file);
            const projectFile = zip.get("projects.json");
            if (!projectFile) throw new Error("missing projects.json");
            const data = JSON.parse(await projectFile.text()) as CanvasExportFile;
            await Promise.all(
                data.projects.flatMap((project) =>
                    project.files.map(async (item) => {
                        const blob = zip.get(item.path);
                        if (!blob) return;
                        const typedBlob = blob.type ? blob : blob.slice(0, blob.size, item.mimeType);
                        await (item.storageKey.startsWith("image:") ? setImageBlob(item.storageKey, typedBlob) : setMediaBlob(item.storageKey, typedBlob));
                    }),
                ),
            );
            data.projects.forEach((item) => importProject(item.project));
            message.success(t("canvas.imported", { count: data.projects.length }));
        } catch {
            message.error(t("canvas.importFailed"));
        } finally {
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    useEffect(() => {
        if (!hydrated || autoOpenRef.current || (mode !== "new" && mode !== "recent")) return;
        autoOpenRef.current = true;
        enterProject(mode === "new" ? createProject(t("canvas.defaultTitle", { count: projects.length + 1 })) : projects[0]?.id || createProject(t("canvas.defaultTitle", { count: projects.length + 1 })));
    }, [createProject, hydrated, mode, projects, t]);

    if (hydrated && (mode === "new" || mode === "recent")) {
        return <main className="flex h-full items-center justify-center bg-background text-sm text-muted-foreground">{t("canvas.opening")}</main>;
    }

    return (
        <main className="studio-scrollbar h-full overflow-y-auto bg-background text-foreground">
            <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8">
                <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
                    <h1 className="text-xl font-semibold tracking-tight">
                        {t("canvas.title")}
                        <span className="ml-2 text-sm font-normal text-muted-foreground">({projects.length})</span>
                    </h1>
                    <div className="flex flex-wrap items-center gap-2">
                        {validSelectedIds.length ? (
                            <>
                                <span className="mr-1 text-xs text-muted-foreground">{t("canvas.sidePanel.selected", { count: validSelectedIds.length })}</span>
                                <Button
                                    disabled={!hydrated}
                                    className="!h-9 !rounded-lg"
                                    icon={<Download className="size-4" />}
                                    onClick={() =>
                                        void exportCanvasProjects(
                                            projects.filter((project) => validSelectedIds.includes(project.id)),
                                            `${t("canvas.title")}-${validSelectedIds.length}`,
                                        )
                                    }
                                >
                                    {t("canvas.exportSelected")}
                                </Button>
                                <Button disabled={!hydrated} danger className="!h-9 !rounded-lg" onClick={() => setDeleteIds(validSelectedIds)}>
                                    {t("canvas.deleteSelected")}
                                </Button>
                                <Button type="text" className="!h-9 !rounded-lg" onClick={() => removeSelectedIds(selectedIds)}>
                                    {t("canvas.project.clearSelection")}
                                </Button>
                            </>
                        ) : (
                            <>
                                {projects.length ? (
                                    <Button disabled={!hydrated} className="!h-9 !rounded-lg" onClick={() => setDeleteIds(projects.map((project) => project.id))}>
                                        {t("canvas.deleteAll")}
                                    </Button>
                                ) : null}
                                <Button disabled={!hydrated} className="!h-9 !rounded-lg" icon={<FileUp className="size-4" />} onClick={() => inputRef.current?.click()}>
                                    {t("canvas.import")}
                                </Button>
                                <Button disabled={!hydrated} type="primary" className="!h-9 !rounded-lg !px-4" icon={<Plus className="size-4" />} onClick={createAndEnter}>
                                    {t("canvas.create")}
                                </Button>
                            </>
                        )}
                    </div>
                </header>

                {!hydrated ? (
                    <section className="flex min-h-[320px] items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 text-sm text-muted-foreground">
                        {t("canvas.loading")}
                    </section>
                ) : projects.length ? (
                    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                        {projects.map((project) => (
                            <CanvasProjectCard key={project.id} project={project} />
                        ))}
                    </div>
                ) : (
                    <section className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 px-6 text-center">
                        <div className="flex size-11 items-center justify-center rounded-xl bg-accent text-primary">
                            <LayoutGrid className="size-5" />
                        </div>
                        <h2 className="mt-4 text-base font-semibold text-foreground">{t("canvas.empty")}</h2>
                        <p className="mt-1.5 text-sm text-muted-foreground">{t("canvas.emptyDescription")}</p>
                        <Button type="primary" className="mt-5 !h-9 !rounded-lg !px-5" icon={<Plus className="size-4" />} onClick={createAndEnter}>
                            {t("canvas.create")}
                        </Button>
                    </section>
                )}
            </div>

            <input ref={inputRef} type="file" accept="application/zip,.zip" className="hidden" onChange={(event) => void importCanvas(event.target.files?.[0])} />
            <CanvasDeleteProjectsDialog />
        </main>
    );
}
