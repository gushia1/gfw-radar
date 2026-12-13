# GFW Radar（自有版）

类似 776771.xyz GFW Radar 的自有站点，部署在 Cloudflare Workers，单文件 `_worker.js`，无构建依赖。

## 功能

1. **优选 IP 提取页**：按地区（HK/TW/JP/KR/SG/US）筛选，每区数量可选，显示 IP:端口、地区、位置、延迟，支持单条复制、复制全部、复制订阅链接。
2. **节点连通性检测**：粘贴多行 `host:port`（最多 20 个），批量 TCP 连接检测，显示可达/不可达与延迟。

## API

| 路径 | 说明 |
|---|---|
| `GET /` | 前端页面 |
| `GET /api/preferred?regions=hk-tw-jp-kr-sg-us&count=5` | 优选 IP JSON（`regions` 逗号或连字符分隔，`count` 1–20，默认 5） |
| `GET /sub?regions=...&count=5` | 纯文本订阅格式（每行 `IP:端口#标签`） |
| `POST /api/check` | body `{"targets":[{"host":"1.1.1.1","port":443}]}`，最多 20 个，单目标超时 5 秒 |
| `GET /api/health` | 健康检查 |

## 数据来源声明

优选 IP 数据抓取自 **776771.xyz**（`https://776771.xyz/{regions}={count}`），延迟为其采样点数据，非本站实测，也非国内三网探针数据。本站仅做解析、转发展示，接口响应中注明来源。抓取失败时接口返回 502 与明确错误信息。

使用方式：把现有 Cloudflare 节点地址换成优选 IP、端口填 443（或行内端口），Host 与 SNI 保持原节点域名不变，再在手机客户端实测延迟。

## 连通性检测的限制

- 检测点是 Cloudflare Workers 边缘节点，不是国内电信/联通/移动探针，结果只代表从 Cloudflare 能否连通。
- Workers 使用 `cloudflare:sockets` 的 `connect()` 做 TCP 连接计时；**不能连接 Cloudflare 自身 IP 段**，因此提取出的优选 IP 在本站检测可能不通，属正常现象，请在手机上实测。

## 部署

方式一（Git 导入，推荐）：把本目录推到 GitHub 仓库，Cloudflare 控制台 → Workers 和 Pages → 创建 → 导入仓库，项目名 `gfw-radar`，部署命令 `npx wrangler deploy`。

方式二（本地 wrangler）：

```bash
npx wrangler deploy
```

部署后在 Worker → 设置 → 域和路由 → 添加自定义域：`radar.117480.cc.cd`。

## 本地验证

```bash
node --check _worker.js   # 语法检查（cloudflare:sockets 仅 Workers 可用，不在 Node 运行）
node test-parse.mjs       # 776771 样本行解析自测
```
