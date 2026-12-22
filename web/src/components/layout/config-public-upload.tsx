import { App, Button, Form, Input, Select, Switch } from "antd";
import { CheckCircle2, CloudUpload, Copy, ExternalLink, Wifi } from "lucide-react";
import { useState } from "react";

import { useCopyText } from "@/hooks/use-copy-text";
import { imageHosts } from "@/services/api/image-hosts";
import { clearPublicUploadCache, testPublicUpload } from "@/services/public-upload";
import { useConfigStore, type PublicUploadConfig, type PublicUploadMode } from "@/stores/use-config-store";

export function ConfigPublicUpload() {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const publicUpload = useConfigStore((state) => state.publicUpload);
    const updatePublicUploadConfig = useConfigStore((state) => state.updatePublicUploadConfig);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<{ url: string; provider: string } | null>(null);
    const [testError, setTestError] = useState("");

    const updateField = <K extends keyof PublicUploadConfig>(key: K, value: PublicUploadConfig[K]) => {
        clearPublicUploadCache();
        setTestResult(null);
        setTestError("");
        updatePublicUploadConfig(key, value);
    };

    const runTest = async () => {
        setTesting(true);
        setTestError("");
        setTestResult(null);
        try {
            const result = await testPublicUpload(publicUpload);
            setTestResult(result);
            message.success(`测试上传成功（${result.provider}）`);
        } catch (error) {
            const msg = error instanceof Error ? error.message : "测试上传失败";
            setTestError(msg);
            message.error(msg);
        } finally {
            setTesting(false);
        }
    };

    return (
        <Form layout="vertical" requiredMark={false}>
            <section className="rounded-lg border border-border p-3.5">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                            <CloudUpload className="size-4 text-primary" />
                            <span>参考素材公网图床</span>
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                            视频/生图渠道需要公网链接作为垫图时，会自动把本地参考图上传到此图床；同图 30 分钟内并发去重并复用链接。
                        </div>
                    </div>
                </div>

                <div className="mb-4">
                    <Select<PublicUploadMode>
                        aria-label="公网图床渠道"
                        className="w-full"
                        disabled={testing}
                        value={publicUpload.mode}
                        onChange={(value) => updateField("mode", value)}
                        options={[
                            { label: "免费多线路（自动）", value: "auto" },
                            ...Object.entries(imageHosts).map(([value, label]) => ({ value, label })),
                            { label: "Cloudflare R2 / S3", value: "r2" },
                            { label: "自定义图床接口", value: "custom" },
                        ]}
                    />
                </div>

                {publicUpload.mode in imageHosts ? (
                    <div className="mb-3 space-y-3">
                        <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                            {publicUpload.mode === "freebeat" ? "Freebeat 先申请上传签名，再将图片上传到 S3。" : "图片将直接上传到所选图床。"}
                            任何获得链接的人都可以查看图片，请勿上传私密素材。音视频或不支持的格式按下方回退设置处理。
                        </div>
                        {publicUpload.mode === "freeimage" ? (
                            <Form.Item label="FreeImage.host API Key" className="!mb-0" extra="使用自己的图床密钥，保存在本地。未填写时停止上传。">
                                <Input.Password
                                    value={publicUpload.freeImageApiKey}
                                    disabled={testing}
                                    autoComplete="off"
                                    placeholder="填写 FreeImage.host API Key"
                                    onChange={(event) => updateField("freeImageApiKey", event.target.value)}
                                />
                            </Form.Item>
                        ) : null}
                    </div>
                ) : null}

                {publicUpload.mode === "auto" ? (
                    <div className="rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
                        <div className="font-medium text-foreground">默认自动主备切换顺序：</div>
                        <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                            <li>
                                <code className="text-foreground">p.sda1.dev</code>（单文件 ≤ 5 MB 优先，原图不转码，免代理直连）
                            </li>
                            <li>
                                <code className="text-foreground">pomf.lain.la</code>（老牌开源图床，支持大图、视频与音频）
                            </li>
                            <li>
                                <code className="text-foreground">tempfile.org</code>（单文件 ≤ 100 MB，24 小时自动过期）
                            </li>
                            <li>
                                <code className="text-foreground">uguu.se</code>（最后兜底）
                            </li>
                        </ol>
                        <div className="mt-2">单线路超时 25 秒、失败重试 1 次后自动切下一条。若需大批量长期 100% 稳定，推荐切换到「Cloudflare R2 / S3」。</div>
                    </div>
                ) : null}

                {publicUpload.mode === "r2" ? (
                    <>
                        <div className="mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                            Cloudflare R2 免费含 <strong className="text-foreground">10 GB/月存储 + 免费不限流量</strong>。在 R2 控制台创建存储桶并开启{" "}
                            <code className="text-foreground">R2.dev 子域</code>（或绑定自定义域名），再创建具备「对象读和写」权限的 R2 API 令牌即可填入；桌面端由主进程代发上传，无需在桶内配置 CORS。
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                            <Form.Item label="S3 API 端点 (Endpoint)" className="mb-2">
                                <Input
                                    value={publicUpload.r2Endpoint}
                                    placeholder="https://<account_id>.r2.cloudflarestorage.com"
                                    onChange={(event) => updateField("r2Endpoint", event.target.value)}
                                />
                            </Form.Item>
                            <Form.Item label="存储桶名称 (Bucket)" className="mb-2">
                                <Input
                                    value={publicUpload.r2Bucket}
                                    placeholder="miaowu-assets"
                                    onChange={(event) => updateField("r2Bucket", event.target.value)}
                                />
                            </Form.Item>
                            <Form.Item label="Access Key ID" className="mb-2">
                                <Input
                                    value={publicUpload.r2AccessKeyId}
                                    placeholder="R2 / S3 Access Key ID"
                                    autoComplete="off"
                                    onChange={(event) => updateField("r2AccessKeyId", event.target.value)}
                                />
                            </Form.Item>
                            <Form.Item label="Secret Access Key" className="mb-2">
                                <Input.Password
                                    value={publicUpload.r2SecretAccessKey}
                                    placeholder="R2 / S3 Secret Access Key"
                                    autoComplete="off"
                                    onChange={(event) => updateField("r2SecretAccessKey", event.target.value)}
                                />
                            </Form.Item>
                            <Form.Item label="公网访问域名 (Public Base URL)" extra="填 R2.dev 子域或你绑定的自定义域名，视频模型会从此地址拉图" className="mb-2">
                                <Input
                                    value={publicUpload.r2PublicBaseUrl}
                                    placeholder="https://pub-xxxx.r2.dev"
                                    onChange={(event) => updateField("r2PublicBaseUrl", event.target.value)}
                                />
                            </Form.Item>
                            <div className="grid grid-cols-2 gap-3">
                                <Form.Item label="区域 (Region)" extra="R2 填 auto" className="mb-2">
                                    <Input
                                        value={publicUpload.r2Region}
                                        placeholder="auto"
                                        onChange={(event) => updateField("r2Region", event.target.value)}
                                    />
                                </Form.Item>
                                <Form.Item label="目录前缀" extra="自动按日期归档" className="mb-2">
                                    <Input
                                        value={publicUpload.r2PathPrefix}
                                        placeholder="miaowu"
                                        onChange={(event) => updateField("r2PathPrefix", event.target.value)}
                                    />
                                </Form.Item>
                            </div>
                        </div>
                    </>
                ) : null}

                {publicUpload.mode === "custom" ? (
                    <>
                        <div className="mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                            兼容自建 Cloudflare Worker 图床、LskyPro（兰空图床）、Chevereto 等常见 <code className="text-foreground">POST multipart/form-data</code> 接口；密钥与配置仅保存在本地浏览器。
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                            <Form.Item label="上传接口地址 (POST URL)" className="mb-2">
                                <Input
                                    value={publicUpload.customUploadUrl}
                                    placeholder="https://your-worker.workers.dev/upload"
                                    onChange={(event) => updateField("customUploadUrl", event.target.value)}
                                />
                            </Form.Item>
                            <Form.Item label="文件表单字段名" className="mb-2">
                                <Input
                                    value={publicUpload.customFieldName}
                                    placeholder="file"
                                    onChange={(event) => updateField("customFieldName", event.target.value)}
                                />
                            </Form.Item>
                            <Form.Item label="鉴权请求头（可选）" extra="直接填 Bearer xxx，或填 HeaderName: Value" className="mb-2">
                                <Input.Password
                                    value={publicUpload.customAuthHeader}
                                    placeholder="Bearer your-token"
                                    autoComplete="off"
                                    onChange={(event) => updateField("customAuthHeader", event.target.value)}
                                />
                            </Form.Item>
                            <Form.Item label="返回链接字段路径（可选）" extra="留空自动识别 url / data.url / files.0.url 等" className="mb-2">
                                <Input
                                    value={publicUpload.customUrlPath}
                                    placeholder="data.url"
                                    onChange={(event) => updateField("customUrlPath", event.target.value)}
                                />
                            </Form.Item>
                        </div>
                    </>
                ) : null}

                {publicUpload.mode !== "auto" ? (
                    <div className="mt-2 flex items-center justify-between rounded-md border border-border/70 px-3 py-2 text-xs">
                        <div>
                            <div className="font-medium text-foreground">失败时自动回退到免费多线路</div>
                            <div className="text-muted-foreground">开启后，上传失败的素材会发送到其他免费图床。测试上传只使用当前所选渠道。</div>
                        </div>
                        <Switch checked={publicUpload.fallbackToFree} onChange={(checked) => updateField("fallbackToFree", checked)} />
                    </div>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                    <Button type="primary" icon={<Wifi className="size-4" />} loading={testing} onClick={() => void runTest()}>
                        测试上传
                    </Button>
                    <span className="text-xs text-muted-foreground">会上传一张 1×1 测试图并校验返回的公网链接</span>
                </div>

                {testResult ? (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                        <div className="flex min-w-0 items-center gap-1.5">
                            <CheckCircle2 className="size-4 shrink-0" />
                            <span className="shrink-0 font-medium">{testResult.provider}：</span>
                            <a href={testResult.url} target="_blank" rel="noreferrer" className="truncate underline">
                                {testResult.url}
                            </a>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                            <Button size="small" type="text" icon={<Copy className="size-3.5" />} onClick={() => copyText(testResult.url)} />
                            <Button size="small" type="text" icon={<ExternalLink className="size-3.5" />} onClick={() => window.open(testResult.url, "_blank", "noopener,noreferrer")} />
                        </div>
                    </div>
                ) : null}

                {testError ? (
                    <div className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
                        {testError}
                    </div>
                ) : null}
            </section>
        </Form>
    );
}
