# CloudDesk 选题池

每日发布计划只从选题池取题。池分两部分：

| 来源 | 文件 | 说明 |
|---|---|---|
| 底池 | `topics/content-topics.csv` | 216 条 = 6 人群 × 6 痛点 × 6 类型，来自内容工厂矩阵 |
| Skill 扩张 | `topics/expanded.json` | `last30days` 拉到的真实讨论，转成候选选题 |

## 池的结构

```json
{
  "id": "T001",
  "audience": "50人电商公司",
  "pain": "云账单虚高",
  "type": "案例",
  "title": "帮50人电商公司把云账单砍掉三成，我只动了4个地方",
  "hook": "你公司云账单，至少两成是白花的",
  "platform": "小红书",
  "platformKey": "xhs",
  "status": "active",
  "fingerprint": "50人电商公司-云账单虚高-案例",
  "source": "content-topics.csv",
  "points": ["...", "...", "..."],
  "evidence": []
}
```

- `fingerprint` 是去重键；新增选题必须唯一，否则导入时跳过。
- `status`：`candidate`（Skill 新扩张，待确认）/ `active`（可排期）/ `used`（已发布）/ `disabled`（停用）。
- 每日计划优先取 `active` 和 `candidate`，按日期做跳跃取题，避免同一人群/痛点的题连续出现。

## 用 last30days 扩张

1. 跑 Skill（查询用客户焦虑，不是产品名）：

   ```bash
   cd ~/.agents/skills/last30days
   python3 scripts/last30days.py "SaaS renewal pricing" --emit=json --quick --days 45 --auto-resolve --save-dir=""
   python3 scripts/last30days.py "AI agents for small business" --emit=json --quick --days 30 --auto-resolve --save-dir=""
   ```

2. 把结果里的真实讨论转成选题，写进 `topics/expanded.json`（字段同上，`source` 写 `last30days`，`evidence` 放原文链接）。

3. 重建静态池：

   ```bash
   node tools/build-topic-pool.mjs
   ```

4. 导入线上池（服务端 API）：

   ```bash
   node tools/import-topics.mjs topics/expanded.json
   # 或指定：CLOUDDESK_API=http://127.0.0.1:4318 node tools/import-topics.mjs
   ```

5. 打开内容页「选题池」，候选会排在最前；确认角度后启用，再进「每日发布计划」。

## 服务端接口

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/topics/pool?status=&q=&limit=` | 读池与统计 |
| POST | `/topics/pool` | 导入 `{ items: [...], source }`，按指纹去重 |
| POST | `/topics/pool/status` | 改状态 `{ id 或 fingerprint, status }` |

池数据存 `/srv/clouddesk-api/topic-pool.json`，重启服务不丢。

## 注意

- GitHub Pages 是 https，浏览器会拦截对 http 能力服务的请求，所以 Pages 版只能用静态 `topics-pool.js` 查看/排期；实时抓取和新扩张写入要用服务器版 `http://101.200.189.184/clouddesk/`。
- 官方价格、平台政策会变，选题里的数字要回到原文核对后再发。
