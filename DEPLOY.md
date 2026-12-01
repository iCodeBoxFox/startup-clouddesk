# CloudDesk 部署规则

## 硬规则

- **禁止部署到 GitHub Pages 或任何 github.io 域名。** GitHub 只存源码，不做托管；仓库的 Pages 已关闭。
- 线上只部署到创业工场登记的机器：阿里云 · 广州 `101.200.189.184`（machineId `mach-a711e14bd4ef`）。
- 工作台地址：`http://101.200.189.184/clouddesk/`
- 能力服务：`http://101.200.189.184/clouddesk-api/`（`/health` 健康检查；`/parse-requirement` 客户诉求抽取）

## 部署

```bash
# 从本地产品目录部署到机器（推荐）
startup_project action=deploy projectId=proj-47f1efeddb82 machineId=mach-a711e14bd4ef
```

静态文件目录：`/srv/startup-studio/apps/clouddesk/current/`
能力服务目录：`/srv/clouddesk-api/`，进程 `clouddesk-api.service`

## 发布后检查

1. `curl -I http://101.200.189.184/clouddesk/` 返回 200。
2. `curl http://101.200.189.184/clouddesk-api/health` 里 `llm.configured=true`。
3. 本地跑 `selftest.html` 与 `node tests/*.test.js` 全通过；线上不部署 selftest。
4. 报价引擎「上传客户诉求」能走大模型（服务器版同源 HTTP，不会被 https 拦截）。

## 正式数据边界

- 正式初始状态是空的：没有客户、报价、线索、内容台账和动作留痕；`seed.js` 不再包含演示客户，首次打开从 `empty()` 起。
- 演示夹具在 `demo.js`，只由 `selftest.html` 和单测加载；**不要**在正式页面引用 `demo.js`。
- 报价知识库 `kb-cvm-prices.js/json`、`kb.js`、`topics-pool.js` 是线上真实数据，不要删除。
- 旧浏览器里残留的演示记录（c1–c10 / q1–q5 / l1–l5 / ct1–ct3 / a1–a8）会在 `Store.load()` 时由 `cleanDemo()` 自动清掉，保留真实记录。

## 部署后清理静态目录

`startup_project deploy` 会整目录上传；部署后把开发/测试文件从线上目录移除：

```bash
ssh root@101.200.189.184 'cd /srv/startup-studio/apps/clouddesk/current && rm -rf demo.js selftest.html selftest.js tests tools topics bridge'
```

`DEPLOY.md`、`topics-pool.js`、`kb*` 保留。

## AI 报价（能力服务）

报价引擎「AI 报价」= 大模型拆需求 + 报价知识库定价：

1. 前端调用 `POST /clouddesk-api/quote`，nginx 把 `/clouddesk-api/` 反代到 `127.0.0.1:4318`（配置在 `/etc/nginx/startup-studio.d/10-clouddesk-api.conf`，单独放一个文件，因为 `startup_project deploy` 会重写 `clouddesk.conf`）。
2. 服务端文件：`/srv/clouddesk-api/server.mjs`、`quote-core.mjs`、`prompts/quote.md`、`kb-services.json`、`kb-cvm-prices.json`。
3. 更新接口或 Skill：

```bash
scp bridge/server.mjs bridge/quote-core.mjs root@101.200.189.184:/srv/clouddesk-api/
scp bridge/prompts/quote.md root@101.200.189.184:/srv/clouddesk-api/prompts/
scp kb-cvm-prices.json kb-services.json root@101.200.189.184:/srv/clouddesk-api/
ssh root@101.200.189.184 'systemctl restart clouddesk-api'
```

4. 价格只来自知识库：`kb-services.json` 里 `price=null` 的物料在报价里标「待核价」，不会猜价；改价目后重启服务或等 60 秒缓存过期。
5. 推理型模型（deepseek-flash）会先花 completion token 思考：`/quote` 和 `/generate` 的 `max_tokens` 都给到 32000（`/generate` 可用 `GENERATE_MAX_TOKENS` 覆盖）。给少了思考会把额度吃光，`content` 是空串或 JSON 被截断，页面就报「模型输出无法 JSON.parse」。`/generate` 的 AbortSignal 超时默认 150s（`GENERATE_TIMEOUT_MS`），`app-views.js` 里 `/generate` 的 timeout 必须不小于它；模型只思考不输出时，接口错误会带 `finish_reason` / `reasoning_tokens` / `max_tokens`。
6. 超时分层：前端 `app-views.js` 160s > 服务端 `GENERATE_TIMEOUT_MS` 150s；nginx `/clouddesk-api/` 的 `proxy_read_timeout` 170s > 服务端 150s。nginx 比服务端短时会先返回 504，服务端的错误原因到不了页面。nginx 配置在 `/etc/nginx/startup-studio.d/10-clouddesk-api.conf`。

## 台账发布：图文（不需要视频）

抖音 / 小红书 / 视频号的发布页是「先有图片才出现标题正文」，而且未登录时整页是登录墙。`POST /publish` 现在的流程：

1. 打开平台发布页，先判断登录墙：命中就返回 `needsLogin=true`，台账记「未登录：先扫码登录，再点「重试发布」」，不再误报「请先选择视频或图片」。
2. 图文平台自动用服务端 Chrome 渲染一张 1080×1440 封面图（标题 + 选题 + 三个支点 + 品牌），存 `~/.clouddesk/outbox/<时间>-<平台>-cover.png`。
3. 通过 CDP 把封面图设进页面的 `input[type=file]`（必要时先点「发布图文」页签），等标题/正文输入框出现后填入，`PUBLISH_AUTO=1` 时点发布并检测成功页。
4. 返回 `needsLogin / uploaded / published / coverFile / cover`（cover 是给页面预览的 data URL），台账按结果记「待确认」或「失败」；失败的记录在台账有「重试发布」，会先删掉失败记录再去重发。
5. 本地自测页 `http://127.0.0.1:4318/mock-media` 模拟「先选图才出现输入框」，`/mock-login` 模拟登录墙；`node tests/publish-image-text.test.js` 会真开 headless Chrome 跑一遍（没有 Chrome 会显式跳过）。

**登录是前提**：服务端 Chrome 的账号在 `/root/.clouddesk/chrome-profile`，工作台里点「先登录平台」出二维码，用手机扫码；登录态跨重启保留。四个平台各自登录一次，之后台账发布才能落库为「待确认/已发布」。



## 部署已知问题（2026-12-01）

`startup_project deploy` 有两次把 `current` 软链指向了并不存在的 `releases/<新版本>`，健康检查 500
（nginx `rewrite or internal redirection cycle`）。恢复：

```bash
ssh root@101.200.189.184 'cd /srv/startup-studio/apps/clouddesk && ls releases/ && ln -sfn releases/<存在的版本> current && curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1/clouddesk/'
```

确认 200 后，再把本次改动同步进该 release（`rsync` 或 `scp` 改动文件），避免整站再次 500。

## 发布：服务器浏览器 vs 本机（2026-12-02）

服务器是 2 核 896MB（阿里云广州）。headless Chrome 打开抖音登录页要 2–3 分钟才渲染出二维码，CDP 也会超时；`/login` 会复用当前页面已渲染的二维码，但首次仍可能很慢。所以：

- **推荐：能力服务跑在本机**（macOS）：`node bridge/server.mjs`（默认带界面，不设 `HEADLESS`）。在本机 Chrome 里正常登录抖音 / 小红书 / 视频号 / B站，工作台「规则与设置 → 服务地址」改成 `http://127.0.0.1:4318`，点「保存并检测」。之后台账发布用本机 Chrome，文案与封面图仍由页面生成。
- 线上页面（公网 IP）调 `127.0.0.1` 会被 Chrome 的 Private Network Access 拦；本机服务已回 `Access-Control-Allow-Private-Network: true`。公网页面连本机服务时建议 `BRIDGE_TOKEN=...` 启动并把令牌填到设置里（本机服务默认只监听 127.0.0.1）。
- Cookie 存在各自机器的 Chrome profile：服务器 `/root/.clouddesk/chrome-profile`，本机 `~/.clouddesk/chrome-profile`；重启服务和机器都在。登录态失效时重新登录一次即可。
- 无人值守定时发布（关掉浏览器也能发）需要服务端发布队列 + 本机 worker（launchd 定时拉取文案/封面，发布后回写台账），当前版本未实现。
