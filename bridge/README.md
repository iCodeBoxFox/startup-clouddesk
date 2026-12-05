# CloudDesk 能力服务

线上部署（当前）：

- 工作台：`http://101.200.189.184/clouddesk/`
- 能力 API：`http://101.200.189.184/clouddesk-api/`
- 健康检查：`http://101.200.189.184/clouddesk-api/health`
- 配置：`/srv/clouddesk-api/config.db`（SQLite，600）；启动时生成 `/run/clouddesk-api.env`（600）
- 进程：`clouddesk-config.service` + `clouddesk-api.service`，已设开机自启
- 防护：CORS 白名单、每分钟限流、每日 AI 额度；密钥不返回前端
- 2026-12-05 起「选题抓取 / 内容生成 / 平台发布」链路已下线：不再提供 `/topics`、`/generate`、`/publish`、`/login`，也不再启动 Chrome

# CloudDesk 本机能力服务

静态工作台负责报价、续费、线索和界面；这个服务只做浏览器做不了的两件事：

| 能力 | 实现 | 没有服务时 |
|---|---|---|
| 客户诉求抽取 | `/parse-requirement` 调大模型把询价文字拆成报价条目，密钥只在服务端 | 报价引擎改为手工选资源 |
| 腾讯云官方算价 | `/quote` 拆需求后调用腾讯云算价 API 逐行取官方价；未配置 API 才回退知识库并标 `pricingSource=kb` | 只能手工测算，官网价不保证 |

浏览器静态页不能安全保存 API Key。把这些能力放到服务端，工作台通过同源 `/clouddesk-api/` 或本机 `http://127.0.0.1:4318` 调它。

## 启动

要求：Node.js 22+。服务没有第三方 npm 依赖。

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

## 腾讯云官方算价（推荐，CAM SecretId/SecretKey）

配置 `TENCENT_SECRET_ID` / `TENCENT_SECRET_KEY` 后，`/quote` 优先走腾讯云云 API 3.0 官方询价（TC3 签名，只读询价，不下单）：

| 资源 | 官方接口 | 说明 |
|---|---|---|
| CVM | `cvm:InquiryPriceRunInstances` | 按知识库同规格里年价最低的机型询价；系统盘打包在实例价里，单独的系统盘行标 0「已含」 |
| CBS | `cbs:InquiryPriceCreateDisks` | 数据盘按容量；通用型 SSD 用 `CLOUD_BSSD` |
| MySQL | `cdb:DescribeDBPrice` | 2C8G 不可售时自动按 4C8G 询价 |
| PostgreSQL | `postgres:InquiryPriceCreateDBInstances` | 先 `DescribeClasses` 取 SpecCode，存储 `CLOUD_SSD` |
| Redis | `redis:InquiryPriceCreateInstance` | 6.2 标准架构，1主1从（副本数 2） |
| TKE | `tke:GetClusterLevelPrice` | 返回分/小时，×8760 年化 |
| CLB | `clb:InquiryPriceCreateLoadBalancer` | 按量实例费 + 1 LCU，×8760 年化 |
| NAT / CLS / COS / CDN / 流量 | 无公开询价接口 | 按定价页固定口径，`sourceTitle` 标明，不冒充接口实时价 |

官方询价按行降级：某一行失败只回退该行知识库并在 `warnings` 里说明，不整单失败。未配置 SecretId/SecretKey 时才走下面的自定义网关，再没有才回退知识库。

## 自定义算价网关（可选）

如果不想用 CAM 密钥，也可以配一个符合下面 HTTP 契约的算价网关。报价的「官网价」只认算价 API，不再用浏览器模拟点击价格计算器。`/quote` 的流程是：

1. 大模型按 `prompts/quote.md` 把客户诉求拆成资源行，并映射到 catalog / 官方资源（模型不取价）。
2. 服务端把资源行 POST 给算价 API，按返回的 `itemId` 取 `officialAmount`。
3. `quote-core.mjs` 用 API 价逐行计价，行上标 `priceSource: 'api'`；原价、返点、目标赚点、底线价都由服务端算。

配置算价 API 后：

- API 正常但缺某几行 → 返回 502 `PRICE_API_INCOMPLETE`，`missing[]` 列出缺价行的 `itemId` / `name` / `key`，不会静默用知识库补。
- API 请求失败 / 非 2xx / 返回不是合法 JSON / 没有可用价格 → 返回 502 `PRICE_API_FAILED`，`message` 带原因。
- 只有未配置 API 时才回退知识库：响应带 `pricingSource: 'kb'`，`pricing.warnings` 和顶层 `warnings` 明确写「不是实时官网价」，逐行 `priceSource: 'kb'`。
- `/health` 的 `priceApi` 只返回 `configured` / `host` / `urlValid` / `keySet` / `timeoutMs` / `reason`，不返回 key，也不返回可能带查询密钥的完整 URL。

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `TENCENT_SECRET_ID` | 空 | CAM SecretId；配置后优先走官方询价 |
| `TENCENT_SECRET_KEY` | 空 | CAM SecretKey；只放服务端 |
| `TENCENT_PRICE_MODE` | `official` | `official` 时启用官方询价 |
| `TENCENT_PRICE_API_URL` | 空 | 自定义算价网关 URL（可选，必须是 http/https） |
| `TENCENT_PRICE_API_KEY` | 空 | API Key；兼容旧名 `TENCENTCLOUD_API_KEY` |
| `TENCENT_PRICE_TIMEOUT_MS` | `20000` | 请求超时毫秒，限制在 1000–120000 |

密钥只放在服务端环境变量 / `config.db`，不要写进仓库、前端或日志。

### 请求契约

服务端向 `TENCENT_PRICE_API_URL` 发 `POST`，请求头同时带 `Authorization: Bearer <key>` 和 `X-API-Key: <key>`：

```json
{
  "items": [
    {
      "itemId": "L1",
      "key": "cvm",
      "name": "ECS 工作节点",
      "spec": "4 vCPU、8 GiB",
      "quantity": 3,
      "unit": "台",
      "billing": "prepay",
      "region": "北京",
      "term": "year"
    }
  ],
  "mapping": [{ "itemId": "L1", "key": "cvm" }],
  "currency": "CNY"
}
```

`itemId` 是本次需求的稳定行号（`L1`、`L2`…），服务端按它把官方价对回需求行。

### 响应契约

最小响应：

```json
{
  "items": [
    {
      "itemId": "L1",
      "officialAmount": 3022.86,
      "listAmount": 4723.2,
      "sourceUrl": "https://buy.cloud.tencent.com/price/cvm/overview",
      "sourceTitle": "腾讯云 CVM 价格总览",
      "capturedAt": "2026-12-02"
    }
  ]
}
```

字段：

| 字段 | 必填 | 说明 |
|---|---|---|
| `itemId` | 是 | 对应请求里的需求行 |
| `officialAmount` | 是 | 该行官网折后价（总额，人民币元，含税） |
| `listAmount` | 否 | 该行原价/标准价；不传则不推算折扣 |
| `sourceUrl` | 否 | 官方价来源页 |
| `sourceTitle` | 否 | 来源标题，默认「腾讯云算价接口」 |
| `capturedAt` | 否 | 取价日期，默认服务端收到响应的日期 |

兼容多种网关包装，以下都会被识别：

- `{ "prices": [...] }`、`{ "result": { "items": [...] } }`、`{ "data": { "items": [...] } }`、`{ "data": [...] }`；
- `items` 也可以是 `{ "L1": { "officialAmount": ... } }` 这种按 itemId 索引的对象；
- `itemId` 兼容 `item_id` / `id` / `skuId` / `resourceId`；
- 官方价兼容 `officialAmount` / `official_amount` / `officialPrice` / `price` / `amount`；原价兼容 `listAmount` / `originalAmount` / `listPrice`。

响应里的每个 `itemId` 都应由算价 API 给出官方价；缺行由服务端报 `PRICE_API_INCOMPLETE`，不会用知识库价格顶替。

### 本地验证

用任意 JSON HTTP 服务验证即可，不需要真实腾讯云接口：

```bash
TENCENT_PRICE_API_URL=http://127.0.0.1:4399/price \
TENCENT_PRICE_API_KEY=test-key \
node bridge/server.mjs
```

也可以用 `node tests/price-api.test.js` 看 mock 服务下的成功 / 缺行 / HTTP 失败 / 未配置四种行为。

## 配置项

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `4318` | HTTP 端口，只监听 127.0.0.1 |
| `BRIDGE_TOKEN` | 空 | 设置后工作台必须带同一个令牌 |
| `LLM_BASE_URL` | 空 | OpenAI 兼容接口地址 |
| `LLM_API_KEY` | 空 | 模型密钥 |
| `LLM_MODEL` | `deepseek-chat` | 模型名 |
| `TENCENT_PRICE_API_URL` | 空 | 腾讯云算价 API 完整 URL；配置后官网价走 API |
| `TENCENT_PRICE_API_KEY` | 空 | 算价 API Key；兼容 `TENCENTCLOUD_API_KEY` |
| `TENCENT_PRICE_TIMEOUT_MS` | `20000` | 算价 API 超时毫秒（1000–120000） |

## 接口

- `GET /health`：LLM、算价 API 配置状态（不泄露 key）、额度与 CORS。
- `POST /parse-requirement`：`{text}` → 拆好的报价条目。
- `POST /quote`：`{text,rebate,targetPoints,minPoints,region,term}` → 逐行官网价与报价明细。
- `GET /`：服务名与当前接口列表。

## 自测

```bash
node bridge/server.mjs   # 另开一个终端
node bridge/smoke.mjs    # health + 接口列表 + 已下线接口 404
```

## 已知限制

- 线上 GitHub Pages 是 https，浏览器可能拦截对 `http://127.0.0.1` 的请求；完整能力建议在本机用 `python3 -m http.server 4173` 打开工作台，或用线上服务器的 `/clouddesk-api/`（已配 CORS 白名单）。
- 没有用户体系，数据仍在浏览器 localStorage；服务不保存客户资料。
