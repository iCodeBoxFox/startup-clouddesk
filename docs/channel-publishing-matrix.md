# 发布渠道能力矩阵与公众号图文流程（跟踪笔记）

更新：2026-12-02 · 来源：social-auto-upload（SAU）main 分支 + 本地实测

## 1. 平台能力矩阵

| 渠道 | 图文 | 视频 | 自动化方式 | 结论 |
| --- | --- | --- | --- | --- |
| 抖音 | ✅ | ✅ | SAU `sau douyin upload-note` / `upload-video`，可 `--schedule` | 可用（需 cookie） |
| 小红书 | ✅ | ✅ | SAU `sau xiaohongshu upload-note` / `upload-video` | 可用（需 cookie） |
| B站 | ⏸ | ✅ | SAU 只有 `bilibili upload-video`（biliup）；图文可走网页「动态/专栏」但 SAU 未实现 | 暂不支持图文；CloudDesk 仍可发专栏纯文字 |
| 视频号 | ❌ | ✅ | SAU 只有 `tencent upload-video`；网页助手无图文入口，图文只能在手机 App 里发 | 不支持图文；要么转视频，要么手机发 |
| 微信公众号 | ✅ | ❌ | SAU `sau wechat upload-article`（2026-11-27 合并，尚未人工验收） | 可用但最后一步需管理员扫码 |

说明：SAU 的上游 README 能力表与 main 分支一致（Bilibili/视频号「图文」为 `-`）；截至 2026-11-27 没有 B站/视频号图文的 issue 或 PR。

## 2. 微信公众号图文怎么发（SAU）

命令（`sau wechat`，CLI 已注册）：

```bash
sau wechat login  --account creator              # 可见 Chrome，管理员微信扫码，保存本地会话
sau wechat check  --account creator              # 校验登录态 + 公众号昵称绑定
sau wechat upload-article --account creator \
  --title "标题（≤64 字）" \
  --content-file article.md \
  --digest "摘要（≤120 字）" --author "署名（≤8 字）" \
  --cover cover.png \
  --originality none|original \
  [--no-broadcast] [--prepare-only] [--qr-timeout 600]
```

- 正文：UTF-8 的 HTML / Markdown / TXT；图片写在原稿对应段落，相对路径从原稿目录解析；Markdown 首次用要先 `sau article setup`。
- 封面：`--cover` 独立指定；不传走公众号默认封面策略（封面不是必填）。
- 群发：默认 **群发通知**（会推给全部粉丝）；`--no-broadcast` 只发表不群发。
- 草稿：`--prepare-only` 只填写并核对，不点发表，后台留远端草稿。
- 发表流程会依次处理：创作来源声明 → 发表方式 → 群发确认 → **管理员微信扫码验证**。扫码只能管理员本人完成，程序检测到二维码后暂停（结果状态 `awaiting_admin_qr`）。
- 结果文件在账号目录 `wechat_results/`，状态：`preparing` → `prepared` / `awaiting_admin_qr` → `submitted`；异常为 `submission_unknown` / `failed_before_submit`。
- **`submission_unknown` 时禁止自动重试**（可能已经群发），先到后台「已发表」按标题和时间核实。

## 3. 自动化程度

- 浏览器路径（SAU）：登录、填稿、草稿可自动；**公开发表必须管理员扫码**，所以是半自动，不能完全无人值守。
- 官方 API 路径（未接入，备选）：公众号 `draft/add` 建草稿 + `freepublish/submit` 发表，用 AppID/AppSecret + IP 白名单，不需要人工扫码；但要求已认证账号、相应接口权限，群发另有次数与权限限制。要走这条需要单独申请与合规评估。

## 4. 接入 CloudDesk 的建议

1. 新增平台 `wechat`（公众号），内容形态为图文：标题 ≤64、摘要 ≤120、正文用现有 content pack 的正文，封面用现有 1080×1440 封面图（公众号封面比例不同，可另出一张 2.35:1）。
2. 发布分两步：`--prepare-only` 建草稿（可自动）→ 管理员扫码后发表；台账状态先记「待确认」，核实公开后再记「已发布」。
3. `--no-broadcast` 作为默认（避免误群发），需要群发时由人显式打开。
4. 与 CloudDesk 现有 `needsLogin` 语义对齐：公众号未登录时提示先扫码，不自动重试。

## 5. 跟踪清单

- 上游 PR #313（wechat uploader）合并后仍标注「待人工验收」，关注后续 issue/PR 是否修复页面 DOM 变化。
- 公众号编辑器（UEditor/ProseMirror）与发表弹窗结构变动。
- B站动态/视频号图文动态入口若灰度开放，再评估自研 CDP 流程。
- CloudDesk 是否新增 `wechat` 平台，取决于公众号账号权限与是否接受「管理员扫码」这一步。

## 6. 证据

- 仓库：https://github.com/dreammis/social-auto-upload （MIT，2026-11-27 HEAD）
- 公众号 uploader PR：#313；Skill：`skills/wechat-upload/`
- 本地命令实测：`sau wechat upload-article --help`（参数与上文一致）
