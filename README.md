<p align="center">
  <img src="web/public/logo.svg" width="96" alt="喵呜画布 logo">
</p>

<h1 align="center">喵呜画布</h1>

<p align="center">
  <a href="https://github.com/15356450972/miaowu-canvas"><img src="https://img.shields.io/github/stars/15356450972/miaowu-canvas?style=flat-square&logo=github" alt="GitHub stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f97316?style=flat-square" alt="License"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-7-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite"></a>
  <a href="https://reactrouter.com/"><img src="https://img.shields.io/badge/React_Router-7-ca4245?style=flat-square&logo=reactrouter&logoColor=white" alt="React Router"></a>
</p>

<p align="center">
  <a href="docs/content/docs/overview/quick-start.mdx">快速开始</a> · <a href="docs/content/docs/overview/features.mdx">功能介绍</a> · <a href="docs/content/docs/canvas/canvas-node-manual.mdx">画布节点操作手册</a> · <a href="docs/content/docs/canvas/canvas-shortcuts.mdx">画布快捷键</a> · <a href="docs/content/docs/progress/todo.mdx">待办事项</a> · <a href="canvas-agent/README.md">本地 Canvas Agent</a>
</p>

**喵呜画布（Miaowu Canvas）** 是一个面向无限画布编排、AI 生图/生视频与漫剧短剧创作的多模态工作台，提供 Web 端与 Electron 桌面端。

> [!NOTE]
> 画布项目、「我的素材」、生成记录以及 AI API Key、Base URL 均默认保存在浏览器或桌面端本地，由前端直接请求你配置的 OpenAI 兼容接口（暂不支持内置云同步）。请妥善保管本地密钥并注意数据导出备份。

## 核心功能

- **无限画布编排**：多画布项目与封面预览、自由节点拖拽缩放、连线与 `@` 引用、一键整理、小地图、撤销重做、项目导出与批量视频 ZIP 打包。
- **漫剧短剧工作台**：支持单项目多集管理、剧本拆解、角色/场景/道具资产库（含音色管理）、单镜并发多遍抽卡、整集连播与高并发批量生成。
- **多模态 AI 创作**：直连你配置的 OpenAI / Gemini 等兼容接口，支持文生图、图生图、参考图编辑、文本、音频和视频生成，并支持自定义接口调用脚本。
- **公网图床与本地落盘**：支持免费多线路图床自动主备切换、Cloudflare R2 / S3 与自定义图床配置；桌面端支持将生成图片与视频自动分类保存到本地文件夹。
- **桌面端与 MCP 桥接**：提供 Electron 桌面应用及本机 Stdio MCP 服务（`miaowu-drama`），支持通过 MCP 客户端读写项目、剧本、资产、分镜与画布节点。

完整功能说明见 [功能介绍](docs/content/docs/overview/features.mdx)。

## 快速开始

### 本地开发

```bash
git clone https://github.com/15356450972/miaowu-canvas.git
cd miaowu-canvas/web
npm install
npm run dev
```

首次打开后进入右上角「设置」，填入你的 OpenAI 兼容 `Base URL` 和 `API Key` 即可开始使用；若目标接口与标准 OpenAI 协议存在差异，可在模型配置中编写自定义调用脚本。

### 桌面应用

```bash
cd desktop
npm install
npm run dev      # 构建前端并启动桌面应用
npm run dev:hot  # 开发热重载模式（需先在 web 目录安装依赖）
npm run pack     # 打包生成桌面端产物
```

`dev:hot` 与正常启动共用同一套本地应用数据目录，且与浏览器内的数据相互独立；桌面端采用单实例模式，切换启动方式前请先退出已运行的实例。

### Docker 运行

```bash
git clone https://github.com/15356450972/miaowu-canvas.git
cd miaowu-canvas
docker compose up -d
```

默认监听端口 `3000`（`http://localhost:3000`）。注：Docker 静态资源路径与生产部署仍在持续完善中。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
