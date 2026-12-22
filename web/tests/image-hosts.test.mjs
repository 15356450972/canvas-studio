import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(path, imports = {}) {
    const source = readFileSync(new URL(`../src/services/${path}.ts`, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: (name) => imports[name], FormData, Headers, URL });
    return exports;
}

const { uploadHostedImage } = load("api/image-hosts", {
    nanoid: { nanoid: () => "reference" },
    "@/services/public-upload-name": load("public-upload-name"),
});
const image = new Blob(["test"], { type: "image/webp" });

test("Freebeat 使用带后缀的签名地址上传，只发送签名要求的 ACL", async () => {
    for (const acl of [true, false]) {
        const signURL = "https://freebeat-static.s3.amazonaws.com/ref.webp?X-Amz-SignedHeaders=host" + (acl ? "%3Bx-amz-acl" : "");
        const finalStaticUrl = "https://static.freebeat.ai/ref.webp";
        const calls = [];
        const url = await uploadHostedImage("freebeat", image, "unused", async (target, init) => {
            calls.push(init.method);
            assert.equal(init.credentials, "omit");
            assert.equal(new Headers(init.headers).has("authorization"), false);
            if (init.method === "POST") {
                const [item] = JSON.parse(init.body).reqList;
                assert.equal(item.bucketName, "freebeat-static");
                assert.match(item.key, /reference\.webp$/);
                const data = { signURL, finalStaticUrl };
                return Response.json({ code: 0, data: acl ? [data] : data });
            }
            assert.equal(target, signURL);
            assert.equal(init.body, image);
            assert.equal(init.headers.get("x-amz-acl"), acl ? "public-read" : null);
            return new Response(null);
        });
        assert.deepEqual(calls, ["POST", "PUT"]);
        assert.equal(url, finalStaticUrl);
    }
});

test("FreeImage.host 与 Pomf2 使用各自的文件字段和返回链接，密钥不跨渠道传递", async () => {
    for (const host of ["freeimage", "pomf2"]) {
        const url = "https://example.org/image.webp?test=1";
        const free = host === "freeimage";
        const result = await uploadHostedImage(host, image, "test-key", async (_, { body }) => {
            assert.equal(body.get(free ? "source" : "files[]").name, "reference.webp");
            assert.equal(body.get("key"), free ? "test-key" : null);
            return Response.json(free ? { status_code: 200, image: { url } } : { success: true, files: [{ url }] });
        });
        assert.equal(result, url);
    }
});

test("拒绝非图片、缺少后缀的链接和异常的签名上传目标", async () => {
    await assert.rejects(uploadHostedImage("pomf2", new Blob(["video"], { type: "video/mp4" }), "", assert.fail), /不支持/);
    await assert.rejects(uploadHostedImage("pomf2", image, "", async () =>
        Response.json({ success: true, files: [{ url: "https://example.org/download?file=x.png" }] })), /后缀/);
    await assert.rejects(uploadHostedImage("freebeat", image, "", async () =>
        Response.json({ code: 0, data: { signURL: "https://example.org/file", finalStaticUrl: "https://static.freebeat.ai/x.png" } })), /地址异常/);
});
