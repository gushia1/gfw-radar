// GFW Radar — 自有优选 IP 提取 + 本地测速优选 + 节点连通性检测
// 优选数据来源：主源 776771.xyz，备用源 ipdb.api.030101.xyz，兜底内置静态快照。
// 本地测速优选不依赖第三方：候选 = 当前优选列表 + Cloudflare 官方 IP 段抽样，
// 由用户浏览器逐个计时排名（见前端 measureIp 注释）。
import { connect } from 'cloudflare:sockets';

const SOURCE_BASE = 'https://776771.xyz';
const FALLBACK_URL = 'https://ipdb.api.030101.xyz/?type=bestproxy&country=true';
const FALLBACK_NAME = 'ipdb.api.030101.xyz（备用源）';
// 静态快照：2026-12-13 抓取自 776771.xyz 各区前 5（SG 当时无数据）；两源都挂时兜底。
const SNAPSHOT_DATE = '2026-12-13';
const SNAPSHOT = [
  '43.129.73.166:443#🇭🇰 香港 · 香港 (HK) 46 ms 优',
  '8.218.219.220:443#🇭🇰 香港 · 香港 (HK) 18 ms 优',
  '42.98.74.174:443#🇭🇰 香港 · 中环 (HK) 54 ms 优',
  '42.200.230.11:443#🇭🇰 香港 · 荃湾 (HK) 16 ms 优',
  '43.128.25.55:443#🇭🇰 香港 · 香港 (HK) 39 ms 优',
  '35.236.165.92:443#🇹🇼 中華民國 · 臺北市 (TW) 33 ms 优',
  '118.166.9.114:443#🇹🇼 台湾 · 新北 (TW) 33 ms 优',
  '35.221.213.37:8444#🇹🇼 中華民國 · 臺北市 (TW) 48 ms 优',
  '61.224.82.30:8443#🇹🇼 台湾 · 半线 (TW) 56 ms 优',
  '125.230.84.240:443#🇹🇼 台湾 · 台南市 (TW) 41 ms 优',
  '138.2.41.8:443#🇯🇵 日本 · 大阪市 (JP) 77 ms',
  '152.70.86.199:443#🇯🇵 日本 · 大阪市 (JP) 51 ms 优',
  '150.230.212.247:443#🇯🇵 日本 · 印西市 (JP) 66 ms',
  '141.147.171.3:443#🇯🇵 日本 · 东京 (JP) 92 ms',
  '155.248.189.220:443#🇯🇵 日本 · 印西市 (JP) 74 ms',
  '193.123.229.104:443#🇰🇷 韩国 · 首尔特别市 (KR) 170 ms',
  '193.122.119.241:443#🇰🇷 韩国 · 首尔特别市 (KR) 195 ms',
  '152.69.224.195:443#🇰🇷 韩国 · 春川市 (KR) 47 ms 优',
  '140.238.2.201:443#🇰🇷 韩国 · 首尔特别市 (KR) 177 ms',
  '193.122.96.190:443#🇰🇷 韩国 · 首尔特别市 (KR) 101 ms',
  '43.110.49.193:443#🇺🇸 美国 · 明克勒 (US) 181 ms',
  '43.110.39.42:443#🇺🇸 美国 · 明克勒 (US) 148 ms',
  '43.172.92.231:443#🇺🇸 美国 · 圣克拉拉 (US) 174 ms',
  '43.172.94.90:443#🇺🇸 美国 · 圣克拉拉 (US) 143 ms',
  '43.172.90.175:443#🇺🇸 美国 · 圣克拉拉 (US) 151 ms',
];
const ALLOWED_REGIONS = ['hk', 'tw', 'jp', 'kr', 'sg', 'us'];
const REGION_NAMES = { HK: '香港', TW: '台湾', JP: '日本', KR: '韩国', SG: '新加坡', US: '美国' };

function normalizeRegions(input) {
  const parts = String(input || 'hk-tw-jp-kr-sg-us')
    .toLowerCase().split(/[-,]/).map((s) => s.trim()).filter(Boolean);
  const valid = [...new Set(parts.filter((r) => ALLOWED_REGIONS.includes(r)))];
  return valid.length ? valid : ALLOWED_REGIONS.slice();
}

function normalizeCount(input) {
  const n = parseInt(input, 10);
  if (!Number.isFinite(n)) return 5;
  return Math.min(20, Math.max(1, n));
}

// 解析一行：43.129.73.166:443#🇭🇰 香港 · 香港 (HK) 46 ms 优
export function parseLine(line) {
  const raw = String(line || '').trim();
  if (!raw) return null;
  const m = raw.match(/^([A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\]):(\d{1,5})(?:#(.*))?$/);
  if (!m) return null;
  const host = m[1].replace(/^\[|\]$/g, '');
  const port = parseInt(m[2], 10);
  const label = (m[3] || '').trim();
  const regionMatch = label.match(/\(([A-Z]{2})\)/);
  const region = regionMatch ? regionMatch[1] : '';
  const msMatch = label.match(/(\d+)\s*ms/i);
  const latency = msMatch ? parseInt(msMatch[1], 10) : null;
  // 地区描述：去掉国旗 emoji、(XX)、延迟和尾部“优”
  const location = label
    .replace(/\([A-Z]{2}\)/g, '')
    .replace(/\d+\s*ms/i, '')
    .replace(/优\s*$/, '')
    .replace(/^[^一-鿿A-Za-z]+/, '')
    .trim();
  return {
    ip: host,
    host,
    port,
    address: `${host}:${port}`,
    region,
    regionName: REGION_NAMES[region] || region || '未知',
    location,
    latency,
    good: /优\s*$/.test(label),
    label,
    raw,
  };
}

export function parsePreferredText(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(parseLine)
    .filter(Boolean)
    .sort((a, b) => (a.latency ?? 1e9) - (b.latency ?? 1e9));
}

async function fetchPreferred(regions, count) {
  const url = `${SOURCE_BASE}/${regions.join('-')}=${count}`;
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'gfw-radar/1.0 (+https://radar.117480.cc.cd)' },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!resp.ok) throw new Error(`上游 776771.xyz 返回 HTTP ${resp.status}`);
  const text = await resp.text();
  const items = parsePreferredText(text);
  if (!items.length) throw new Error('上游返回内容无法解析（无有效 IP 行）');
  return { url, items };
}

// 备用源行格式：8.212.14.90#HK（IP#国家码，无端口无延迟）
export function parseFallbackLine(line) {
  const raw = String(line || '').trim();
  const m = raw.match(/^([A-Za-z0-9.-]+)#([A-Z]{2})$/);
  if (!m) return null;
  const host = m[1], region = m[2], port = 443;
  const label = `${REGION_NAMES[region] || region} (${region})`;
  return {
    ip: host, host, port, address: `${host}:${port}`, region,
    regionName: REGION_NAMES[region] || region,
    location: REGION_NAMES[region] || region,
    latency: null, good: false, label,
    raw: `${host}:${port}#${label}`,
  };
}

function pickByRegion(items, regions, count) {
  const want = regions.map((r) => r.toUpperCase());
  const out = [];
  for (const code of want) {
    out.push(...items.filter((i) => i.region === code).slice(0, count));
  }
  return out;
}

async function fetchFallback(regions, count) {
  const resp = await fetch(FALLBACK_URL, {
    headers: { 'User-Agent': 'gfw-radar/1.0 (+https://radar.117480.cc.cd)' },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!resp.ok) throw new Error(`备用源返回 HTTP ${resp.status}`);
  const text = await resp.text();
  const all = text.split(/\r?\n/).map(parseFallbackLine).filter(Boolean);
  const items = pickByRegion(all, regions, count);
  if (!items.length) throw new Error('备用源无匹配地区数据');
  return { url: FALLBACK_URL, items };
}

function snapshotItems(regions, count) {
  const all = SNAPSHOT.map(parseLine).filter(Boolean);
  return pickByRegion(all, regions, count);
}

// 主源 → 备用源 → 静态快照，任一成功即返回
async function fetchPreferredAny(regions, count) {
  try {
    const { url, items } = await fetchPreferred(regions, count);
    return { source: '776771.xyz', sourceUrl: url, items, fallback: false };
  } catch (e1) {
    try {
      const { url, items } = await fetchFallback(regions, count);
      return { source: FALLBACK_NAME, sourceUrl: url, items, fallback: true, primaryError: String(e1 && e1.message || e1) };
    } catch (e2) {
      const items = snapshotItems(regions, count);
      return {
        source: `内置静态快照（${SNAPSHOT_DATE}）`, sourceUrl: '', items, fallback: 'snapshot',
        primaryError: String(e1 && e1.message || e1),
        fallbackError: String(e2 && e2.message || e2),
      };
    }
  }
}

// Cloudflare 官方 IPv4 段（cloudflare.com/ips 公布的主要段），本地测速候选抽样用。
export const CF_RANGES = [
  '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '172.68.0.0/14',
  '162.158.0.0/15', '162.159.0.0/16', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
];

export function ipToInt(ip) {
  return ip.split('.').reduce((acc, o) => ((acc << 8) + Number(o)) >>> 0, 0);
}
export function intToIp(n) {
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
}

// 每段抽 perRange 个地址（避开段首尾），rng 可注入以便自测。
export function generateRangeCandidates(perRange = 4, rng = Math.random) {
  const out = [];
  for (const cidr of CF_RANGES) {
    const [base, bitsStr] = cidr.split('/');
    const size = 2 ** (32 - Number(bitsStr));
    const baseInt = ipToInt(base);
    const seen = new Set();
    for (let i = 0; i < perRange; i++) {
      let offset = 1 + Math.floor(rng() * (size - 2));
      while (seen.has(offset)) offset = 1 + Math.floor(rng() * (size - 2));
      seen.add(offset);
      out.push({ ip: intToIp((baseInt + offset) >>> 0), port: 443, source: 'cf-range', range: cidr });
    }
  }
  return out;
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders },
  });
}

async function handlePreferred(url) {
  const regions = normalizeRegions(url.searchParams.get('regions'));
  const count = normalizeCount(url.searchParams.get('count'));
  const r = await fetchPreferredAny(regions, count);
  return json(
    {
      ok: true,
      source: r.source,
      sourceUrl: r.sourceUrl,
      fallback: r.fallback,
      ...(r.primaryError ? { primaryError: r.primaryError } : {}),
      ...(r.fallbackError ? { fallbackError: r.fallbackError } : {}),
      regions,
      count,
      total: r.items.length,
      fetchedAt: new Date().toISOString(),
      items: r.items,
    },
    200,
    { 'Cache-Control': r.fallback ? 'public, max-age=60' : 'public, max-age=300' },
  );
}

async function handleSub(url) {
  const regions = normalizeRegions(url.searchParams.get('regions'));
  const count = normalizeCount(url.searchParams.get('count'));
  const r = await fetchPreferredAny(regions, count);
  const body = r.items.map((i) => i.raw).join('\n') + '\n';
  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': r.fallback ? 'public, max-age=60' : 'public, max-age=300',
      'X-Data-Source': encodeURIComponent(r.source),
      'X-Fallback': String(r.fallback),
    },
  });
}

// 本地测速候选：当前优选列表（主源/备用源/快照任一）+ CF 官方段抽样，去重后约 70-80 个。
async function handleCandidates() {
  const r = await fetchPreferredAny(ALLOWED_REGIONS, 5);
  const byIp = new Map();
  for (const i of r.items) {
    if (!byIp.has(i.ip)) {
      byIp.set(i.ip, { ip: i.ip, port: 443, source: 'preferred', region: i.region, location: i.location });
    }
  }
  for (const c of generateRangeCandidates(4)) {
    if (!byIp.has(c.ip)) byIp.set(c.ip, c);
  }
  const candidates = [...byIp.values()];
  return json(
    {
      ok: true,
      total: candidates.length,
      preferredSource: r.source,
      fallback: r.fallback,
      note: '候选 = 当前优选列表 + Cloudflare 官方 IP 段随机抽样；延迟由用户浏览器本地实测排名，不依赖第三方测速数据。',
      generatedAt: new Date().toISOString(),
      candidates,
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

function validTarget(t) {
  if (!t || typeof t.host !== 'string') return false;
  const host = t.host.trim();
  const port = Number(t.port);
  if (!host || host.length > 253) return false;
  if (!/^[A-Za-z0-9.-]+$/.test(host) && !/^[0-9a-fA-F:]+$/.test(host)) return false;
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

async function checkOne(target) {
  const host = String(target.host).trim();
  const port = Number(target.port);
  const start = Date.now();
  let socket;
  try {
    socket = connect({ hostname: host, port });
    await Promise.race([
      socket.opened,
      new Promise((_, reject) => setTimeout(() => reject(new Error('超时（5 秒）')), 5000)),
    ]);
    const ms = Date.now() - start;
    try { await socket.close(); } catch {}
    return { host, port, address: `${host}:${port}`, ok: true, ms };
  } catch (e) {
    try { if (socket) await socket.close(); } catch {}
    return {
      host,
      port,
      address: `${host}:${port}`,
      ok: false,
      ms: Date.now() - start,
      error: String(e && e.message || e),
    };
  }
}

async function handleCheck(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: '请求体不是合法 JSON' }, 400);
  }
  const targets = Array.isArray(body && body.targets) ? body.targets : [];
  if (!targets.length) return json({ ok: false, error: 'targets 为空' }, 400);
  if (targets.length > 20) return json({ ok: false, error: '最多检测 20 个目标' }, 400);
  const invalid = targets.filter((t) => !validTarget(t));
  if (invalid.length) {
    return json({ ok: false, error: '存在不合法的 host/port', invalid }, 400);
  }
  const results = await Promise.all(targets.map(checkOne));
  return json({
    ok: true,
    note: '检测点为 Cloudflare Workers 边缘节点，非国内三网探针；Workers 不能连接 Cloudflare 自身 IP 段，优选 IP 可能测不通属正常。',
    checkedAt: new Date().toISOString(),
    results,
  });
}

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>GFW Radar · 优选 IP 与节点检测</title>
<style>
:root{--bg:#080c15;--card:rgba(24,34,54,.72);--border:rgba(255,255,255,.13);--text:#e2e8f0;--muted:#94a3b8;--accent:#3888ff;--cyan:#38bdf8;--ok:#10b981;--bad:#f43f5e;--warn:#e69539}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;padding:20px 14px 60px}
.wrap{max-width:960px;margin:0 auto}
h1{font-size:26px;margin-bottom:6px}
.sub{color:var(--muted);font-size:13px;margin-bottom:20px;line-height:1.6}
.card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:18px;margin-bottom:18px}
.card h2{font-size:17px;margin-bottom:12px}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
.chip{border:1px solid var(--border);background:transparent;color:var(--muted);border-radius:999px;padding:6px 14px;cursor:pointer;font-size:13px}
.chip.on{background:var(--accent);color:#fff;border-color:var(--accent)}
select,input,textarea{background:rgba(8,12,21,.7);border:1px solid var(--border);color:var(--text);border-radius:8px;padding:8px 10px;font-size:14px}
textarea{width:100%;min-height:110px;font-family:ui-monospace,Menlo,monospace;resize:vertical}
.btn{background:var(--accent);color:#fff;border:0;border-radius:8px;padding:9px 18px;cursor:pointer;font-size:14px}
.btn.ghost{background:transparent;border:1px solid var(--border);color:var(--text)}
.btn:disabled{opacity:.5;cursor:wait}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:8px 6px;border-bottom:1px solid rgba(255,255,255,.07);text-align:left;word-break:break-all}
th{color:var(--muted);font-weight:500}
.mono{font-family:ui-monospace,Menlo,monospace}
.ms{color:var(--cyan);font-family:ui-monospace,Menlo,monospace}
.good{color:var(--ok)}
.ok{color:var(--ok)}.fail{color:var(--bad)}
.copy{background:transparent;border:1px solid var(--border);color:var(--muted);border-radius:6px;padding:3px 10px;cursor:pointer;font-size:12px}
.copy:hover{color:#fff;border-color:var(--accent)}
.note{color:var(--warn);font-size:12px;line-height:1.7;margin-top:10px}
.status{color:var(--muted);font-size:13px}
.bar{height:8px;background:rgba(255,255,255,.08);border-radius:99px;overflow:hidden;margin:10px 0;display:none}
.bar>div{height:100%;width:0;background:linear-gradient(90deg,var(--accent),var(--cyan));transition:width .2s}
@media(max-width:640px){.hide-m{display:none}}
</style>
</head>
<body>
<div class="wrap">
<h1>🛰️ GFW Radar</h1>
<p class="sub">优选 IP 提取 + 节点连通性检测 · 优选数据主源 <a href="https://776771.xyz" target="_blank" rel="noopener" style="color:var(--cyan)">776771.xyz</a>，主源故障自动切备用源/内置快照，延迟为采样点数据，非本地实测；把现有 CF 节点地址换成优选 IP、端口 443、Host/SNI 保持原域名，再在手机上实测。</p>

<div class="card">
<h2>⚡ 优选 IP 提取</h2>
<div class="row" id="regions"></div>
<div class="row">
<label class="status">每区数量</label>
<select id="count"><option>3</option><option selected>5</option><option>10</option><option>20</option></select>
<button class="btn" id="load">提取优选 IP</button>
<button class="btn ghost" id="copySub">复制订阅链接</button>
<button class="btn ghost" id="copyAll">复制全部</button>
<span class="status" id="prefStatus"></span>
</div>
<div id="prefTable"></div>
</div>

<div class="card">
<h2>📍 本地测速优选（用当前设备当探针）</h2>
<p class="sub" style="margin-bottom:10px">从当前优选列表 + Cloudflare 官方 IP 段抽样约 70-80 个候选，在本机浏览器逐个实测 HTTPS 建连耗时并排名，不依赖任何第三方测速数据。结果只对当前网络（这条宽带/流量）最准，换网络请重测。</p>
<div class="row">
<button class="btn" id="speed">开始本地测速</button>
<button class="btn ghost" id="speedCopySub" disabled>复制订阅格式</button>
<button class="btn ghost" id="speedUse" disabled>用作优选列表</button>
<span class="status" id="speedStatus"></span>
</div>
<div class="bar" id="speedBar"><div></div></div>
<div id="speedTable"></div>
<p class="note">⚠️ 测的是当前设备到该 IP 的 HTTPS 建连耗时（含 TCP+TLS），不是下载速度；每个 IP 只测一次，偶有抖动可重测。直连 IP 时证书与 IP 不匹配，浏览器会报错拦截——本站以报错返回的耗时计时，仍能反映线路快慢；个别 IP 测不通/超时属正常，已自动剔除。排名靠前也请在客户端里最终实测。</p>
</div>

<div class="card">
<h2>🔍 节点连通性检测</h2>
<p class="sub" style="margin-bottom:10px">每行一个 host:port（域名或 IP），最多 20 个。例如 8.8.8.8:443</p>
<textarea id="targets" placeholder="example.com:443&#10;1.1.1.1:443"></textarea>
<div class="row" style="margin-top:12px">
<button class="btn" id="check">开始检测</button>
<span class="status" id="checkStatus"></span>
</div>
<div id="checkTable"></div>
<p class="note">⚠️ 检测点是 Cloudflare Workers 边缘节点，不是国内电信/联通/移动探针，结果只代表“从 Cloudflare 能否连通 + 大致延迟”。另外 Workers 不能连接 Cloudflare 自身 IP 段，上面提取的优选 IP 在这里测不通是正常现象，请在手机客户端里实测延迟。</p>
</div>
</div>
<script>
const REGIONS=[['hk','🇭🇰 香港'],['tw','🇹🇼 台湾'],['jp','🇯🇵 日本'],['kr','🇰🇷 韩国'],['sg','🇸🇬 新加坡'],['us','🇺🇸 美国']];
const selected=new Set(REGIONS.map(r=>r[0]));
const regionsEl=document.getElementById('regions');
REGIONS.forEach(([code,name])=>{
  const b=document.createElement('button');b.className='chip on';b.textContent=name;
  b.onclick=()=>{selected.has(code)?selected.delete(code):selected.add(code);b.classList.toggle('on')};
  regionsEl.appendChild(b);
});
let items=[];
function params(){return 'regions='+[...selected].join('-')+'&count='+document.getElementById('count').value}
async function copyText(t,btn){try{await navigator.clipboard.writeText(t);const o=btn.textContent;btn.textContent='已复制 ✓';setTimeout(()=>btn.textContent=o,1200)}catch{prompt('复制失败，请手动复制：',t)}}
function renderPreferred(){
  document.getElementById('prefTable').innerHTML='<table><tr><th>IP:端口</th><th>地区</th><th class="hide-m">位置</th><th>延迟</th><th></th></tr>'+
    items.map(i=>'<tr><td class="mono">'+i.address+'</td><td>'+i.regionName+(i.region?' ('+i.region+')':'')+'</td><td class="hide-m">'+i.location+'</td><td class="ms">'+(i.latency==null?'—':i.latency+' ms')+' '+(i.good?'<span class="good">优</span>':'')+'</td><td><button class="copy" data-addr="'+i.address+'">复制</button></td></tr>').join('')+'</table>';
  document.querySelectorAll('#prefTable .copy').forEach(b=>b.onclick=()=>copyText(b.dataset.addr,b));
}
document.getElementById('copySub').onclick=e=>copyText(location.origin+'/sub?'+params(),e.target);
document.getElementById('copyAll').onclick=e=>copyText(items.map(i=>i.raw).join('\\n'),e.target);
document.getElementById('load').onclick=async e=>{
  const btn=e.target,st=document.getElementById('prefStatus');
  if(!selected.size){st.textContent='请至少选一个地区';return}
  btn.disabled=true;st.textContent='提取中…';
  try{
    const r=await fetch('/api/preferred?'+params());const d=await r.json();
    if(!d.ok)throw new Error(d.error||'提取失败');
    items=d.items;
    st.textContent='共 '+d.total+' 条 · 数据来源：'+(d.fallback==='snapshot'?'内置快照':d.fallback?'备用源':'主源')+'（'+d.source+'）· 更新 '+new Date(d.fetchedAt).toLocaleString();
    renderPreferred();
  }catch(err){st.textContent='❌ '+err.message}
  btn.disabled=false;
};
// 本地测速原理与局限：浏览器无法做裸 TCP 计时，只能发 HTTPS 请求计时。
// 直连 IP 时证书 SAN 不含该 IP，TLS 握手后浏览器会以证书错误拒绝，
// 但从发起到报错的耗时已包含 DNS(无)+TCP 建连+TLS 握手，仍能反映线路 RTT，
// 故 catch 后也以耗时计分；只有超时(3s)或耗时异常才判失败。
// no-cors 避免跨域拦截提前短路；加随机参数防缓存。单次采样有抖动，结果供参考。
let speedResults=[];
async function measureIp(ip){
  const ctrl=new AbortController();let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;ctrl.abort()},3000);
  const start=performance.now();
  try{await fetch('https://'+ip+'/favicon.ico?r='+Math.random(),{mode:'no-cors',cache:'no-store',signal:ctrl.signal})}catch(err){}
  clearTimeout(timer);
  const ms=Math.round(performance.now()-start);
  return {ip,ms,ok:!timedOut&&ms<3000};
}
document.getElementById('speed').onclick=async e=>{
  const btn=e.target,st=document.getElementById('speedStatus'),bar=document.getElementById('speedBar');
  btn.disabled=true;document.getElementById('speedCopySub').disabled=true;document.getElementById('speedUse').disabled=true;
  st.textContent='获取候选 IP…';
  try{
    const r=await fetch('/api/candidates');const d=await r.json();
    if(!d.ok)throw new Error(d.error||'获取候选失败');
    const cands=d.candidates;let done=0,next=0;const results=[];
    bar.style.display='block';bar.firstElementChild.style.width='0%';
    st.textContent='测速中 0/'+cands.length+'（并发 10，单 IP 超时 3 秒）';
    async function worker(){
      while(next<cands.length){
        const c=cands[next++];
        const res=await measureIp(c.ip);
        results.push(Object.assign({},c,res));done++;
        bar.firstElementChild.style.width=Math.round(done/cands.length*100)+'%';
        st.textContent='测速中 '+done+'/'+cands.length;
      }
    }
    await Promise.all(Array.from({length:10},worker));
    speedResults=results.filter(x=>x.ok).sort((a,b)=>a.ms-b.ms).slice(0,20);
    const failed=results.length-results.filter(x=>x.ok).length;
    st.textContent='测速完成 · 成功 '+(results.length-failed)+' / 失败 '+failed+' · '+new Date().toLocaleTimeString()+'（当前网络实测）';
    document.getElementById('speedTable').innerHTML=speedResults.length?
      '<table><tr><th>排名</th><th>IP:端口</th><th>本地耗时</th><th class="hide-m">来源</th><th></th></tr>'+
      speedResults.map((x,idx)=>'<tr><td>'+(idx+1)+'</td><td class="mono">'+x.ip+':443</td><td class="ms">'+x.ms+' ms</td><td class="hide-m">'+(x.source==='preferred'?'优选列表'+(x.location?' · '+x.location:''):'CF 官方段抽样')+'</td><td><button class="copy" data-addr="'+x.ip+':443">复制</button></td></tr>').join('')+'</table>'
      :'<p class="status">全部候选测速失败，可能是当前网络拦截直连 IP，请换网络重试。</p>';
    document.querySelectorAll('#speedTable .copy').forEach(b=>b.onclick=()=>copyText(b.dataset.addr,b));
    document.getElementById('speedCopySub').disabled=!speedResults.length;
    document.getElementById('speedUse').disabled=!speedResults.length;
  }catch(err){st.textContent='❌ '+err.message}
  btn.disabled=false;
};
document.getElementById('speedCopySub').onclick=e=>copyText(speedResults.map(x=>x.ip+':443#本地测速 '+x.ms+'ms').join('\\n'),e.target);
document.getElementById('speedUse').onclick=()=>{
  items=speedResults.map((x,idx)=>({ip:x.ip,host:x.ip,port:443,address:x.ip+':443',region:'',regionName:'本地测速',location:'当前网络实测',latency:x.ms,good:idx<3,label:'本地测速 '+x.ms+'ms',raw:x.ip+':443#本地测速 '+x.ms+'ms'}));
  renderPreferred();
  document.getElementById('prefStatus').textContent='已切换为本地测速结果（共 '+items.length+' 条，当前网络实测）';
  document.getElementById('prefTable').scrollIntoView({behavior:'smooth'});
};
document.getElementById('check').onclick=async e=>{
  const btn=e.target,st=document.getElementById('checkStatus');
  const lines=document.getElementById('targets').value.split(/\\r?\\n/).map(s=>s.trim()).filter(Boolean);
  const targets=[];
  for(const line of lines){
    const clean=line.split('#')[0].trim();
    const m=clean.match(/^(.+):(\\d{1,5})$/);
    if(!m){st.textContent='❌ 格式不对：'+line;return}
    targets.push({host:m[1].replace(/^\\[|\\]$/g,''),port:+m[2]});
  }
  if(!targets.length){st.textContent='请先输入节点';return}
  if(targets.length>20){st.textContent='❌ 最多 20 个';return}
  btn.disabled=true;st.textContent='检测中…';
  try{
    const r=await fetch('/api/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({targets})});
    const d=await r.json();
    if(!d.ok)throw new Error(d.error||'检测失败');
    st.textContent='检测完成 · '+new Date(d.checkedAt).toLocaleTimeString();
    document.getElementById('checkTable').innerHTML='<table><tr><th>节点</th><th>结果</th><th>延迟</th><th class="hide-m">说明</th></tr>'+
      d.results.map(x=>'<tr><td class="mono">'+x.address+'</td><td class="'+(x.ok?'ok':'fail')+'">'+(x.ok?'✅ 可达':'❌ 不可达')+'</td><td class="ms">'+x.ms+' ms</td><td class="hide-m">'+(x.error||'')+'</td></tr>').join('')+'</table>';
  }catch(err){st.textContent='❌ '+err.message}
  btn.disabled=false;
};
document.getElementById('load').click();
</script>
</body>
</html>`;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(PAGE, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
      });
    }
    if (url.pathname === '/api/preferred') return handlePreferred(url);
    if (url.pathname === '/api/candidates') return handleCandidates();
    if (url.pathname === '/sub') return handleSub(url);
    if (url.pathname === '/api/check') {
      if (request.method !== 'POST') return json({ ok: false, error: '请用 POST' }, 405);
      return handleCheck(request);
    }
    if (url.pathname === '/api/health') return json({ ok: true, service: 'gfw-radar' });
    return json({ ok: false, error: 'Not Found' }, 404);
  },
};
