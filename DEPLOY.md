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
3. 打开工作台，跑 `selftest.html` 全通过。
4. 报价引擎「上传客户诉求」能走大模型（服务器版同源 HTTP，不会被 https 拦截）。
