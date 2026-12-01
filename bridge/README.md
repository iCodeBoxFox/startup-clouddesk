# CloudDesk 能力服务

线上部署（当前）：

- 工作台：`http://101.200.189.184/clouddesk/`
- 能力 API：`http://101.200.189.184/clouddesk-api/`
- 健康检查：`http://101.200.189.184/clouddesk-api/health`
- 配置：`/srv/clouddesk-api/config.db`（SQLite，600）；启动时生成 `/run/clouddesk-api.env`（600）
- 进程：`clouddesk-config.service` + `clouddesk-api.service`，已设开机自启
- 服务端 Chrome：`/usr/bin/chromium-browser`，headless 运行在持久配置目录；平台登录用工作台里的二维码截图，扫码一次后保留登录态
- 发布：`PUBLISH_AUTO=1` 时自动填内容并点击发布；只有标题和正文都填入且平台不需要图片/视频时才点，避免空发布
- 防护：CORS 白名单、每分钟限流、每日 AI 生成额度；密钥不返回前端

# CloudDesk 本机能力服务

静态工作台负责报价、续费、台账和界面；这个服务负责三件浏览器做不了的事：

| 能力 | 实现 | 没有服务时 |
|---|---|---|
| 选题抓取 | 服务端抓 IT之家 RSS、钛媒体 RSS、Hacker News Algolia，按关键词与行业词排序 | 用内置示例选题，明确标注「非实时」 |
| 大模型生成 | 调用任意 OpenAI 兼容接口，密钥只在服务端环境变量 | 用内置模板生成，明确标注「模板生成」 |
| 真实平台发布 | 启动本机 Chrome 打开发布页，自动填入标题/正文；可选自动点击 | 记一条「模拟发布」台账，不冒充真实发布 |

浏览器静态页不能安全保存 API Key，也不能替用户登录 B站/小红书/抖音/视频号。把这三件事放到本机服务，工作台通过 `http://127.0.0.1:4318` 调它。

## 启动

要求：Node.js 22+、本机已装 Google Chrome。服务没有第三方 npm 依赖。

```bash
cd clouddesk
node bridge/server.mjs
```

启动后工作台左下角会显示「本机服务在线」。默认只监听 `127.0.0.1:4318`，不对外网开放。

## 接大模型

任何 OpenAI 兼容接口（DeepSeek、百炼兼容模式、OpenAI、本地 Ollama 等）都可以：

```bash
LLM_BASE_URL=https://api.deepseek.com/v1 \
LLM_API_KEY=sk-你的密钥 \
LLM_MODEL=deepseek-chat \
node bridge/server.mjs
```

`LLM_BASE_URL` 写到 `/v1` 这一层即可。服务会调用 `${LLM_BASE_URL}/chat/completions`。密钥不会返回给网页，也不会写进 localStorage。

提示词在 `bridge/prompts/content.md`，按十段结构写，可用：

```bash
node /Users/zhangzhimin/.agents/skills/prompt-standard/scripts/lint-prompt.mjs bridge/prompts/content.md
```

## 真实发布

点击工作台上的「真实发布」后：

1. 服务启动一个独立的 Chrome 配置目录：`~/.clouddesk/chrome-profile`（不会动你日常的 Chrome）。
2. 打开发布页：小红书 / B站 专栏 / 抖音上传 / 视频号发布。
3. 用通用选择器找标题输入框和正文编辑区，自动填入；正文同时复制到剪贴板。
4. 把完整文案另存到 `~/.clouddesk/outbox/<时间>-<平台>.txt`。
5. 回到工作台点「标记已发布」，台账才从「待确认」变成「已发布」。

第一次需要在弹出的 Chrome 里登录平台账号，登录态会保留在这个独立配置目录。

- 抖音、视频号需要视频文件，服务只帮你打开上传页、复制文案，视频要你自己选。
- 小红书、B站专栏不强制视频，但发布页结构会变；填入失败时文案已在剪贴板，手动粘贴即可。
- 自动点击发布默认关闭。可以在工作台「规则与设置 → 本机能力服务」勾选，或启动时用 `PUBLISH_AUTO=1`；它会尝试点击「发布 / 提交 / 立即发布」，风险自负。
- 工作台的自动点击开关会随每次 `/publish` 请求传 `autoPublish: true`，服务端环境变量 `PUBLISH_AUTO=1` 也会强制开启。
- 平台可能触发验证码或风控，服务不会绕过；遇到就让页面停在浏览器里人工处理。

## 配置项

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `4318` | HTTP 端口，只监听 127.0.0.1 |
| `CDP_PORT` | `9223` | Chrome 调试端口 |
| `CHROME_PATH` | 自动找 macOS / Linux Chrome | Chrome 可执行文件 |
| `CHROME_PROFILE` | `~/.clouddesk/chrome-profile` | 独立登录态目录 |
| `OUTBOX_DIR` | `~/.clouddesk/outbox` | 发布文案归档 |
| `BRIDGE_TOKEN` | 空 | 设置后工作台必须带同一个令牌 |
| `PUBLISH_AUTO` | `0` | `1` 时尝试自动点击发布 |
| `HEADLESS` | `0` | `1` 时用无头 Chrome（真实平台通常需要 headed） |
| `LLM_BASE_URL` | 空 | OpenAI 兼容接口地址 |
| `LLM_API_KEY` | 空 | 模型密钥 |
| `LLM_MODEL` | `deepseek-chat` | 模型名 |

## 接口

- `GET /health`：LLM、Chrome、发布模式、选题源状态。
- `GET /topics?q=腾讯云&limit=8&source=all|ithome|tmtpost|hn`：实时选题。
- `POST /generate`：`{topic,product,audience,points,tone,news}` → 10 段母版 + 四平台内容包。
- `POST /publish`：`{platform,title,body,tags}` → 打开真实发布页并填入内容。
- `GET /mock-publish`：本机填充测试页，不连接任何平台。

## 自测

```bash
node bridge/server.mjs            # 另开一个终端
node bridge/smoke.mjs             # health + 实时选题
node bridge/smoke.mjs --publish   # 再加浏览器填充测试（会短暂启动 Chrome）
```

## 已知限制

- 线上 GitHub Pages 是 https，浏览器可能拦截对 `http://127.0.0.1` 的请求；完整能力建议在本机用 `python3 -m http.server 4173` 打开工作台。需要在线上页用，可把本机服务放到 https 隧道并设置 `BRIDGE_TOKEN`。
- 发布选择器是通用匹配，平台改版后可能只能打开页面 + 复制文案，不能保证每次自动填满。
- 抓取只取标题、来源、摘要，不抓全文；生成时不会复制新闻原文。
- 没有用户体系，数据仍在浏览器 localStorage；服务不保存客户资料。
