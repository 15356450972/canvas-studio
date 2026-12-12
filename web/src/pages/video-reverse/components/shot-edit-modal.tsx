import { useEffect } from "react";
import { Form, Input, Modal } from "antd";

import {
    formatTimestamp,
    parseTimestampToSeconds,
    type VideoReverseShot,
} from "@/services/api/video-reverse";

type ShotEditFormValues = {
    startTime: string;
    endTime: string;
    visualSummary: string;
    scene: string;
    charactersText: string;
    dialogue: string;
    shotSize: string;
    composition: string;
    cameraAngle: string;
    cameraMovement: string;
    focalAndDepth: string;
    lightingAndColor: string;
    editing: string;
    soundAndMusic: string;
    storyboardFunction: string;
    narrativeFunction: string;
    imagePrompt: string;
    videoPrompt: string;
};

type ShotEditModalProps = {
    shot: VideoReverseShot | null;
    onCancel: () => void;
    onSave: (updated: VideoReverseShot, timeChanged: boolean) => void;
};

export function ShotEditModal({ shot, onCancel, onSave }: ShotEditModalProps) {
    const [form] = Form.useForm<ShotEditFormValues>();

    useEffect(() => {
        if (!shot) return;
        form.setFieldsValue({
            startTime: shot.startTime,
            endTime: shot.endTime,
            visualSummary: shot.visualSummary,
            scene: shot.scene,
            charactersText: shot.characters.join("、"),
            dialogue: shot.dialogue,
            shotSize: shot.shotSize,
            composition: shot.composition,
            cameraAngle: shot.cameraAngle,
            cameraMovement: shot.cameraMovement,
            focalAndDepth: shot.focalAndDepth,
            lightingAndColor: shot.lightingAndColor,
            editing: shot.editing,
            soundAndMusic: shot.soundAndMusic,
            storyboardFunction: shot.storyboardFunction,
            narrativeFunction: shot.narrativeFunction,
            imagePrompt: shot.imagePrompt,
            videoPrompt: shot.videoPrompt,
        });
    }, [form, shot]);

    const handleOk = async () => {
        if (!shot) return;
        const values = await form.validateFields();
        const startSeconds = parseTimestampToSeconds(values.startTime);
        const rawEnd = parseTimestampToSeconds(values.endTime);
        const endSeconds = rawEnd > startSeconds ? rawEnd : startSeconds + 1;
        const durationSeconds = Math.max(0.1, Math.round((endSeconds - startSeconds) * 1000) / 1000);
        const characters = values.charactersText
            .split(/[、,，/]+/)
            .map((item) => item.trim())
            .filter((item) => item && item !== "无");
        const timeChanged =
            Math.abs(startSeconds - shot.startSeconds) > 0.05 ||
            Math.abs(endSeconds - shot.endSeconds) > 0.05;

        onSave(
            {
                ...shot,
                startSeconds,
                endSeconds,
                durationSeconds,
                startTime: formatTimestamp(startSeconds),
                endTime: formatTimestamp(endSeconds),
                visualSummary: values.visualSummary.trim(),
                scene: values.scene.trim(),
                characters,
                dialogue: values.dialogue.trim() || "无",
                shotSize: values.shotSize.trim(),
                composition: values.composition.trim(),
                cameraAngle: values.cameraAngle.trim(),
                cameraMovement: values.cameraMovement.trim(),
                focalAndDepth: values.focalAndDepth.trim(),
                lightingAndColor: values.lightingAndColor.trim(),
                editing: values.editing.trim(),
                soundAndMusic: values.soundAndMusic.trim(),
                storyboardFunction: values.storyboardFunction.trim(),
                narrativeFunction: values.narrativeFunction.trim(),
                imagePrompt: values.imagePrompt.trim(),
                videoPrompt: values.videoPrompt.trim(),
            },
            timeChanged,
        );
    };

    return (
        <Modal
            title={shot ? `编辑镜头 ${shot.sequence}` : "编辑镜头"}
            open={Boolean(shot)}
            onCancel={onCancel}
            onOk={() => void handleOk()}
            okText="保存修改"
            cancelText="取消"
            width={780}
            destroyOnHidden
        >
            <Form form={form} layout="vertical" size="small" className="mt-3 max-h-[68vh] overflow-y-auto pr-1">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Form.Item name="startTime" label="开始时间 (HH:MM:SS.mmm)" rules={[{ required: true }]}>
                        <Input placeholder="00:00:00.000" />
                    </Form.Item>
                    <Form.Item name="endTime" label="结束时间 (HH:MM:SS.mmm)" rules={[{ required: true }]}>
                        <Input placeholder="00:00:02.040" />
                    </Form.Item>
                    <Form.Item name="scene" label="场景">
                        <Input placeholder="具体场景地点" />
                    </Form.Item>
                    <Form.Item name="charactersText" label="角色（顿号分隔）">
                        <Input placeholder="角色A、角色B" />
                    </Form.Item>
                </div>

                <Form.Item name="visualSummary" label="画面描述">
                    <Input.TextArea rows={2} />
                </Form.Item>

                <Form.Item name="dialogue" label="台词对白">
                    <Input.TextArea rows={2} placeholder="无" />
                </Form.Item>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Form.Item name="shotSize" label="景别">
                        <Input placeholder="中景 / 全景 / 特写" />
                    </Form.Item>
                    <Form.Item name="cameraAngle" label="镜头类型">
                        <Input placeholder="水平镜头 / 俯拍 / 仰拍" />
                    </Form.Item>
                    <Form.Item name="cameraMovement" label="运镜方法">
                        <Input placeholder="固定 / 缓慢推进" />
                    </Form.Item>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Form.Item name="composition" label="构图">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                    <Form.Item name="focalAndDepth" label="焦距与景深">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Form.Item name="lightingAndColor" label="光影与色调">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                    <Form.Item name="editing" label="剪辑">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Form.Item name="soundAndMusic" label="音乐与音效">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                    <Form.Item name="storyboardFunction" label="分镜功能">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                    <Form.Item name="narrativeFunction" label="镜头叙事功能">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Form.Item name="imagePrompt" label="生图反推提示词">
                        <Input.TextArea rows={3} />
                    </Form.Item>
                    <Form.Item name="videoPrompt" label="生视频反推提示词">
                        <Input.TextArea rows={3} />
                    </Form.Item>
                </div>
            </Form>
        </Modal>
    );
}
