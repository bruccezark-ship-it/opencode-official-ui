# 尚网

从 [OpenCode](https://github.com/anomalyco/opencode) 独立提取的 Web UI，用于连接 `opencode serve` 后端。

## 项目结构

```
openweb_ui/
├── packages/
│   ├── app/            # Web UI 主应用（Vite + SolidJS）
│   ├── ui/             # 基础 UI 组件库
│   ├── session-ui/     # 会话/消息 UI 组件
│   ├── sdk/js/         # OpenCode HTTP/SSE 客户端 SDK
│   ├── core/           # 精简工具模块（encode、path 等）
│   └── schema/         # 共享 Schema 定义
├── patches/            # 依赖补丁
└── package.json        # Monorepo 根配置
```

## 前置要求

- [Bun](https://bun.sh) >= 1.3.14
- 已安装并运行的 [OpenCode](https://opencode.ai) CLI（`opencode serve`）

## 快速开始

### 1. 安装依赖

```bash
bun install
```

### 2. 启动 opencode 后端

在另一个终端中启动 opencode serve：

```bash
opencode serve --port 4096
```

若前端与后端不同端口，需允许 CORS：

```bash
opencode serve --port 4096 --cors http://localhost:3000
```

### 3. 启动 Web UI 开发服务器

```bash
bun run dev
```

浏览器打开 [http://localhost:3000](http://localhost:3000)。

## 环境变量

复制 `.env.example` 为 `packages/app/.env`（或仓库根 `.env`）并按需修改：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `VITE_OPENCODE_SERVER_HOST` | `localhost` | 仅开发模式：opencode serve 主机 |
| `VITE_OPENCODE_SERVER_PORT` | `4096` | 仅开发模式：opencode serve 端口 |
| `VITE_GITHUB_CLIENT_ID` | — | 可选：GitHub OAuth App Client ID（设备登录；也可用 PAT） |

开发模式连接 `http://<HOST>:<PORT>`。生产构建默认连接同域（`location.origin`），由 Nginx 等反向代理把 API 转到 `opencode serve`。

## 可用命令

| 命令 | 说明 |
|------|------|
| `bun run dev` | 启动 Vite 开发服务器（端口 3000） |
| `bun run build` | 构建生产版本到 `packages/app/dist/` |
| `bun run serve` | 预览生产构建 |

## 生产部署（Nginx 反代）

```bash
bun run build
```

将 `packages/app/dist/` 交给 Nginx，并在**同一域名**上把 API/SSE/WebSocket 反代到本机 `opencode serve`（默认 `127.0.0.1:4096`）。生产产物会请求 `location.origin`，不会直连浏览器侧的 `localhost:4096`。

示例：

```nginx
server {
  listen 80;
  server_name your.domain;

  root /path/to/packages/app/dist;
  index index.html;

  # 静态资源 + SPA
  location / {
    try_files $uri $uri/ /index.html;
  }

  # opencode serve：REST / SSE / WebSocket（生产 UI 请求同域 location.origin）
  location ~ ^/(agent|api|auth|command|config|event|experimental|file|find|formatter|global|instance|log|lsp|mcp|path|permission|project|provider|pty|question|session|skill|sync|tui|vcs)(/|$) {
    proxy_pass http://127.0.0.1:4096;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_buffering off;
    proxy_read_timeout 3600s;
  }
}

# http 块中需有（WebSocket）：
# map $http_upgrade $connection_upgrade {
#   default upgrade;
#   ''      close;
# }
```

后端只监听本机即可（无需对公网开 CORS）：

```bash
opencode serve --port 4096 --hostname 127.0.0.1
```

部署后请在浏览器打开：

`https://你的域名/global/health`

应返回 JSON（类似 `{"healthy":true,...}`）。若变成整页 HTML，说明 Nginx **没有把 API 反代到 4096**，自动连接会失败并停在访客页。

若 UI 与 API **不同源**（未用同域反代），才需要 CORS，例如本地 `bun run serve` 预览：

```bash
opencode serve --port 4096 --cors http://localhost:4173
```
## 连接方式

Web UI 通过 `@opencode-ai/sdk` 与 opencode serve 通信：

- **REST API**：会话、项目、配置等
- **SSE**：`/global/event` 实时事件流
- **WebSocket**：`/pty/*/connect` 终端连接

认证可通过环境变量 `OPENCODE_SERVER_PASSWORD` 配置，或在 URL 中使用 `?auth_token=<base64>` 参数。

## 许可证

MIT（与原 OpenCode 项目一致）
