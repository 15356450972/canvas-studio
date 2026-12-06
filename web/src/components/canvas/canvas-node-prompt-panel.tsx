import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, AtSign, ChevronDown, LoaderCircle, Maximize2, Square } from "lucide-react";
import { App, Button, Dropdown, Modal, Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@/components/model-picker";
import { defaultConfig, resolveModelForCapability, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasPromptChipInput, type CanvasPromptChipInputHandle } from "./canvas-prompt-chip-input";
import { CanvasVideoSettingsPopover } from "./canvas-video-settings-popover";
import { CanvasTextSettingsPopover } from "./canvas-text-settings-popover";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData } from "@/types/canvas";
import { buildCanvasResourceReferences, resolveCanvasPromptMentions, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { CanvasNodeReferenceBar } from "./canvas-node-reference-bar";

export type CanvasNodeGenerationMode = CanvasGenerationMode;

const VIDEO_DURATION_OPTIONS = ["4", "5", "6", "8", "10", "12", "15"] as const;
const IMAGE_COUNT_OPTIONS = ["1", "2", "3", "4"] as const;

type CanvasNodePromptPanelProps = {
    node: CanvasNodeData;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onStop: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    nodes: CanvasNodeData[];
    connectedNodes?: CanvasNodeData[];
    onConnectReference?: (fromNodeId: string, toNodeId: string) => void;
    onDisconnectReference?: (fromNodeId: string, toNodeId: string) => void;
    onStartReferenceSelection?: (nodeId: string) => void;
    onImageSettingsOpenChange?: (open: boolean) => void;
};

export function CanvasNodePromptPanel({
    node,
    nodes,
    isRunning,
    onPromptChange,
    onConfigChange,
    onGenerate,
    onStop,
    mentionReferences = [],
    connectedNodes = [],
    onConnectReference,
    onDisconnectReference,
    onStartReferenceSelection,
    onImageSettingsOpenChange,
}: CanvasNodePromptPanelProps) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const globalConfig = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mode = defaultMode(node.type);
    const config = buildNodeConfig(globalConfig, node, mode);
    const hasTextContent = node.type === CanvasNodeType.Text && Boolean(node.metadata?.content?.trim());
    const hasImageContent = node.type === CanvasNodeType.Image && Boolean(node.metadata?.content);
    const isEditingExistingContent = hasTextContent || hasImageContent;

    const chipInputRef = useRef<CanvasPromptChipInputHandle>(null);
    const [prompt, setPrompt] = useState(node.metadata?.composerContent ?? node.metadata?.prompt ?? "");
    const [expanded, setExpanded] = useState(false);

    const availableReferences = useMemo(() => {
        const connectedIds = new Set(mentionReferences.map((reference) => reference.nodeId));
        const others = buildCanvasResourceReferences(nodes.filter((item) => item.id !== node.id && !connectedIds.has(item.id)));
        return [...mentionReferences, ...others]
            .filter((reference) => reference.nodeId !== node.id)
            .map((reference) => ({
                ...reference,
                token: `@[node:${reference.nodeId}]`,
                connected: connectedIds.has(reference.nodeId),
            }));
    }, [mentionReferences, node.id, nodes]);

    // Restore prompts only when switching nodes; preserve the current input after generation on the same node.
    useEffect(() => {
        setPrompt(node.metadata?.composerContent ?? node.metadata?.prompt ?? "");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [node.id]);

    const updatePrompt = (value: string) => {
        const previousReferences = new Set([...prompt.matchAll(/@\[node:([^\]]+)\]/g)].map((match) => match[1]));
        const nextReferences = new Set([...value.matchAll(/@\[node:([^\]]+)\]/g)].map((match) => match[1]));
        previousReferences.forEach((id) => {
            if (!nextReferences.has(id)) onDisconnectReference?.(id, node.id);
        });
        nextReferences.forEach((id) => {
            if (!previousReferences.has(id)) onConnectReference?.(id, node.id);
        });
        setPrompt(value);
        if (isEditingExistingContent) onConfigChange(node.id, { composerContent: value });
        else onPromptChange(node.id, value);
    };

    const disconnectReference = (fromNodeId: string, toNodeId: string) => {
        const source = nodes.find((item) => item.id === fromNodeId);
        const removedIds = new Set([fromNodeId, ...(source?.type === CanvasNodeType.Group ? nodes.filter((item) => item.metadata?.groupId === fromNodeId).map((item) => item.id) : [])]);
        updatePrompt(prompt.replace(/@\[node:([^\]]+)\]/g, (token, id: string) => (removedIds.has(id) ? "" : token)));
        onDisconnectReference?.(fromNodeId, toNodeId);
    };

    const submit = () => {
        const text = prompt.trim();
        if (!text || isRunning) return;
        try {
            const resolved = resolveCanvasPromptMentions(text, availableReferences);
            resolved.nodeIds.forEach((id) => onConnectReference?.(id, node.id));
            if (resolved.prompt !== text) updatePrompt(resolved.prompt);
            onGenerate(node.id, mode, resolved.prompt);
        } catch (error) {
            message.error(error instanceof Error ? error.message : String(error));
        }
    };

    const currentVideoMode = config.videoMode === "frames" ? "frames" : "reference";
    const currentSeconds = String(config.videoSeconds || "6");
    const currentImageCount = String(config.count || "1");

    return (
        <div
            data-canvas-no-zoom
            className="relative rounded-[20px] border p-3.5 shadow-2xl backdrop-blur-xl"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <Tooltip title={t("canvas.promptPanel.expandEditor")}>
                <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    aria-label={t("canvas.promptPanel.expandEditor")}
                    className="absolute right-3 top-3 z-10 grid size-7 cursor-pointer place-items-center rounded-lg opacity-55 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                    style={{ color: theme.node.text }}
                >
                    <Maximize2 className="size-3.5" />
                </button>
            </Tooltip>

            <div className="pr-8">
                <CanvasNodeReferenceBar
                    nodeId={node.id}
                    nodes={nodes}
                    connectedNodes={connectedNodes}
                    onDisconnect={disconnectReference}
                    onStartSelection={onStartReferenceSelection}
                />
            </div>

            <CanvasPromptChipInput
                ref={chipInputRef}
                value={prompt}
                references={availableReferences}
                onReferenceSelect={(reference) => onConnectReference?.(reference.nodeId, node.id)}
                onChange={updatePrompt}
                onSubmit={submit}
                className="thin-scrollbar h-28 w-full cursor-text resize-none rounded-xl px-1 py-1 text-sm leading-6 outline-none"
                style={{ background: "transparent", color: theme.node.text }}
                placeholder={t(`canvas.promptPanel.${mode === "image" && hasImageContent ? "editImage" : mode === "text" && hasTextContent ? "editText" : mode}`)}
            />

            {/* 底部单行独立参数控制栏 */}
            <div className="mt-2 flex min-w-0 items-center justify-between gap-2 pt-1">
                <div className="flex min-w-0 flex-wrap items-center gap-0.5">
                    {mode === "image" ? (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.model}
                                onChange={(model) => onConfigChange(node.id, { model })}
                                capability="image"
                                onMissingConfig={() => openConfigDialog(true)}
                                className="!h-8 !min-w-0 !max-w-[172px] !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                            />
                            <CanvasImageSettingsPopover
                                config={config}
                                compactSummary
                                placement="topLeft"
                                buttonClassName="!h-8 !max-w-[156px] !justify-start !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium hover:!bg-black/5 dark:hover:!bg-white/10"
                                onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value })}
                                onMissingConfig={() => openConfigDialog(true)}
                                onOpenChange={onImageSettingsOpenChange}
                            />
                            <Dropdown
                                trigger={["click"]}
                                placement="topLeft"
                                menu={{
                                    selectedKeys: [currentImageCount],
                                    items: IMAGE_COUNT_OPTIONS.map((count) => ({
                                        key: count,
                                        label: `${count} 张`,
                                        onClick: () => onConfigChange(node.id, { count: Number(count) }),
                                    })),
                                }}
                            >
                                <button
                                    type="button"
                                    className="inline-flex h-8 cursor-pointer items-center gap-0.5 rounded-lg px-2 text-xs font-medium transition hover:bg-black/5 dark:hover:bg-white/10"
                                    style={{ color: theme.node.text }}
                                >
                                    <span>{currentImageCount}张</span>
                                    <ChevronDown className="size-3 opacity-55" />
                                </button>
                            </Dropdown>
                        </>
                    ) : mode === "video" ? (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.model}
                                onChange={(model) => onConfigChange(node.id, { model })}
                                capability="video"
                                onMissingConfig={() => openConfigDialog(true)}
                                className="!h-8 !min-w-0 !max-w-[168px] !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                            />
                            <CanvasVideoSettingsPopover
                                config={config}
                                compactSummary
                                placement="topLeft"
                                buttonClassName="!h-8 !max-w-[152px] !justify-start !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium hover:!bg-black/5 dark:hover:!bg-white/10"
                                onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))}
                            />
                            <Dropdown
                                trigger={["click"]}
                                placement="topLeft"
                                menu={{
                                    selectedKeys: [currentVideoMode],
                                    items: [
                                        { key: "reference", label: "全能参考", onClick: () => onConfigChange(node.id, { videoMode: "reference" }) },
                                        { key: "frames", label: "首尾帧", onClick: () => onConfigChange(node.id, { videoMode: "frames" }) },
                                    ],
                                }}
                            >
                                <button
                                    type="button"
                                    className="inline-flex h-8 cursor-pointer items-center gap-0.5 rounded-lg px-2 text-xs font-medium transition hover:bg-black/5 dark:hover:bg-white/10"
                                    style={{ color: theme.node.text }}
                                >
                                    <span>{currentVideoMode === "frames" ? "首尾帧" : "全能参考"}</span>
                                    <ChevronDown className="size-3 opacity-55" />
                                </button>
                            </Dropdown>
                            <Dropdown
                                trigger={["click"]}
                                placement="topLeft"
                                menu={{
                                    selectedKeys: [currentSeconds],
                                    items: VIDEO_DURATION_OPTIONS.map((sec) => ({
                                        key: sec,
                                        label: `${sec}s`,
                                        onClick: () => onConfigChange(node.id, { seconds: sec }),
                                    })),
                                }}
                            >
                                <button
                                    type="button"
                                    className="inline-flex h-8 cursor-pointer items-center gap-0.5 rounded-lg px-2 font-mono text-xs font-medium transition hover:bg-black/5 dark:hover:bg-white/10"
                                    style={{ color: theme.node.text }}
                                >
                                    <span>{currentSeconds}s</span>
                                    <ChevronDown className="size-3 opacity-55" />
                                </button>
                            </Dropdown>
                        </>
                    ) : mode === "audio" ? (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.model}
                                onChange={(model) => onConfigChange(node.id, { model })}
                                capability="audio"
                                onMissingConfig={() => openConfigDialog(true)}
                                className="!h-8 !min-w-0 !max-w-[180px] !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                            />
                            <CanvasAudioSettingsPopover
                                config={config}
                                buttonClassName="!h-8 !max-w-[170px] !justify-start !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium hover:!bg-black/5 dark:hover:!bg-white/10"
                                onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))}
                            />
                        </>
                    ) : (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.model}
                                onChange={(model) => onConfigChange(node.id, { model })}
                                capability="text"
                                onMissingConfig={() => openConfigDialog(true)}
                                className="!h-8 !min-w-0 !max-w-[180px] !rounded-lg !border-0 !bg-transparent !px-2 !text-xs !font-medium !shadow-none hover:!bg-black/5 dark:hover:!bg-white/10"
                            />
                            <CanvasTextSettingsPopover
                                config={config}
                                count={node.metadata?.textCount || 1}
                                onConfigChange={(_, value) => onConfigChange(node.id, { reasoningEffort: value })}
                                onCountChange={(textCount) => onConfigChange(node.id, { textCount })}
                            />
                        </>
                    )}

                    <Tooltip title="输入 @ 引用画布素材">
                        <button
                            type="button"
                            onClick={() => chipInputRef.current?.triggerMention()}
                            aria-label="引用参考"
                            className="grid size-8 cursor-pointer place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10"
                            style={{ color: theme.node.text }}
                        >
                            <AtSign className="size-3.5 opacity-80" />
                        </button>
                    </Tooltip>
                </div>

                <Button
                    type="primary"
                    className={isRunning ? "!h-8 !min-w-16 shrink-0 !rounded-full !px-3" : "!h-8 !w-8 !min-w-8 shrink-0 !rounded-full !p-0"}
                    danger={isRunning}
                    disabled={!isRunning && !prompt.trim()}
                    onClick={() => (isRunning ? onStop(node.id) : submit())}
                    aria-label={t(isRunning ? "canvas.promptPanel.stopGeneration" : "canvas.promptPanel.generate")}
                >
                    <span className="flex items-center justify-center gap-1.5">
                        {isRunning ? (
                            <>
                                <LoaderCircle className="size-3.5 animate-spin" />
                                <Square className="size-3 fill-current" />
                                <span className="text-xs font-medium">{t("canvas.promptPanel.stop")}</span>
                            </>
                        ) : (
                            <ArrowUp className="size-4" />
                        )}
                    </span>
                </Button>
            </div>

            <Modal title={t("canvas.promptPanel.editorTitle")} open={expanded} centered width={760} footer={null} onCancel={() => setExpanded(false)} destroyOnHidden>
                <div data-canvas-no-zoom className="pt-2" onWheelCapture={(event) => event.stopPropagation()}>
                    <CanvasNodeReferenceBar
                        nodeId={node.id}
                        nodes={nodes}
                        connectedNodes={connectedNodes}
                        onDisconnect={disconnectReference}
                        onStartSelection={(targetId) => {
                            setExpanded(false);
                            onStartReferenceSelection?.(targetId);
                        }}
                    />
                    <CanvasPromptChipInput
                        value={prompt}
                        references={availableReferences}
                        onReferenceSelect={(reference) => onConnectReference?.(reference.nodeId, node.id)}
                        onChange={updatePrompt}
                        className="thin-scrollbar h-[52dvh] min-h-80 w-full cursor-text overflow-y-auto rounded-xl border p-4 text-[15px] leading-6 outline-none"
                        style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }}
                        placeholder={t(`canvas.promptPanel.${mode === "image" && hasImageContent ? "editImage" : mode === "text" && hasTextContent ? "editText" : mode}`)}
                    />
                </div>
            </Modal>
        </div>
    );
}

function defaultMode(type: CanvasNodeData["type"]): CanvasNodeGenerationMode {
    return type === CanvasNodeType.Text ? "text" : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : "image";
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasNodeGenerationMode): AiConfig {
    return {
        ...globalConfig,
        model: resolveModelForCapability(globalConfig, node.metadata?.model, mode),
        reasoningEffort: node.metadata?.reasoningEffort || globalConfig.reasoningEffort || defaultConfig.reasoningEffort,
        quality: node.metadata?.quality || globalConfig.quality || defaultConfig.quality,
        size: node.metadata?.size || globalConfig.size || defaultConfig.size,
        background: node.metadata?.background ?? globalConfig.background ?? defaultConfig.background,
        videoSeconds: node.metadata?.seconds || globalConfig.videoSeconds || defaultConfig.videoSeconds,
        vquality: node.metadata?.vquality || globalConfig.vquality || defaultConfig.vquality,
        videoGenerateAudio: node.metadata?.generateAudio || globalConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoWatermark: node.metadata?.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark,
        videoMode: node.metadata?.videoMode || globalConfig.videoMode || defaultConfig.videoMode,
        audioVoice: node.metadata?.audioVoice || globalConfig.audioVoice || defaultConfig.audioVoice,
        audioFormat: node.metadata?.audioFormat || globalConfig.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node.metadata?.audioSpeed || globalConfig.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node.metadata?.audioInstructions || globalConfig.audioInstructions || defaultConfig.audioInstructions,
        count: String(node.metadata?.count || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
    };
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "videoMode") return { videoMode: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    return { [key]: value };
}
