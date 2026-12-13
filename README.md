# GFW Radar（自有版）

类似 776771.xyz GFW Radar 的自有站点，部署在 Cloudflare Workers，单文件 `_worker.js`，无构建依赖。

## 功能

1. **优选 IP 提取页**：按地区（HK/TW/JP/KR/SG/US）筛选，每区数量可选，显示 IP:端口、地区、位置、延迟，支持单条复制、复制全部、复制订阅链接。
2. **本地测速优选**：用用户自己的浏览器当探针实测 Cloudflare IP 延迟排名，不依赖第三方测速数据源。候选 = 当前优选列表（主源/备用源/快照任一）+ Cloudflare 官方 IP 段随机抽样，去重约 70–80 个；浏览器并发 10、单 IP 超时 3 秒逐个计时，展示前 20，支持复制、复制订阅格式（`IP:443#本地测速 XXms`）、一键用作优选列表。
3. **节点连通性检测**：粘贴多行 `host:port`（最多 20 个），批量 TCP 连接检测，显示可达/不可达与延迟。

## API

| 路径 | 说明 |
|---|---|
| `GET /` | 前端页面 |
| `GET /api/preferred?regions=hk-tw-jp-kr-sg-us&count=5` | 优选 IP JSON（`regions` 逗号或连字符分隔，`count` 1–20，默认 5） |
| `GET /sub?regions=...&count=5` | 纯文本订阅格式（每行 `IP:端口#标签`） |
| `GET /api/candidates` | 本地测速候选 IP（优选列表 + CF 官方段抽样，去重约 70–80 个，`no-store` 每次重新抽样） |
| `POST /api/check` | body `{"targets":[{"host":"1.1.1.1","port":443}]}`，最多 20 个，单目标超时 5 秒 |
| `GET /api/health` | 健康检查 |

## 数据来源声明

优选 IP 数据三级来源，自动切换、站点不断：

1. **主源 776771.xyz**（`https://776771.xyz/{regions}={count}`），延迟为其采样点数据，非本站实测，也非国内三网探针数据。
2. **备用源 ipdb.api.030101.xyz**（`https://ipdb.api.030101.xyz/?type=bestproxy&country=true`，行格式 `IP#国家码`）：主源网络错误/非 200/解析 0 条时自动切换，按请求地区过滤、每区取 `count` 条、端口默认 443、延迟未知（前端显示“—”），响应 `fallback: true`。
3. **内置静态快照**（2026-12-13 抓取自 776771 各区前 5，SG 当时无数据）：两源都挂时返回，响应 `fallback: "snapshot"`。

`/api/preferred` 响应含 `source`/`fallback`/`fetchedAt`，前端显示当前数据来源（主源/备用源/快照）与更新时间；`/sub` 同样走三级切换，响应头 `X-Data-Source`/`X-Fallback` 标明来源。

使用方式：把现有 Cloudflare 节点地址换成优选 IP、端口填 443（或行内端口），Host 与 SNI 保持原节点域名不变，再在手机客户端实测延迟。

## 本地测速优选的原理与局限

- 浏览器无法做裸 TCP 计时，只能发 HTTPS 请求计时：对每个候选 IP 请求 `https://IP/favicon.ico`（`no-cors`、防缓存随机参数），以发起至返回/报错的耗时计分。
- 直连 IP 时证书 SAN 不含该 IP，TLS 握手后浏览器会以证书错误拒绝，但耗时已包含 TCP 建连 + TLS 握手，仍能反映线路 RTT；证书不匹配测不通属正常，超时（3 秒）判失败并剔除。
- 测的是当前设备到该 IP 的 HTTPS 建连耗时，不是下载速度；每 IP 单次采样，偶有抖动可重测。结果只对当前网络最准，换宽带/流量请重测；排名靠前也请在客户端里最终实测。
- 候选中的 CF 官方段抽样 IP 未经地区标注，落点机房由 Cloudflare Anycast 按线路决定。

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
node test-parse.mjs       # 主源 + 备用源解析、候选 IP 生成自测
```
