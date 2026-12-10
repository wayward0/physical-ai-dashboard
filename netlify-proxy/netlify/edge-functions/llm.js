/* 物理AI行业看板 · 深度分析的大模型转发（Netlify Edge Function）
 * GitHub Pages 上的看板没有服务器：浏览器把请求发到这里，由函数带上团队的百炼密钥转发到 Token Plan 接口（该接口不允许浏览器跨域直连）。
 * 用 Netlify 而不用 Cloudflare Worker：workers.dev 在国内被屏蔽，netlify.app 可以访问。
 * 密钥保存在 Netlify 的环境变量 DASHSCOPE_API_KEY 里，不在本文件、仓库和网页中。
 * 限制：只接受看板网页的来源（Origin）；模型限定白名单；单个实例每小时请求数上限；请求体大小上限。
 * 另提供 /linkcheck：日报 / 周报的来源链接能否打开（每次最多 20 个）。
 * 部署：pipeline/deploy_netlify.py。 */
const UPSTREAM = Netlify.env.get('LLM_BASE_URL') || 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
const ORIGINS = ['https://wayward0.github.io', 'http://172.18.2.2:8765'];
const MODELS = ['qwen3.8-max', 'qwen3.6-flash'];
const DEFAULT_MODEL = Netlify.env.get('LLM_MODEL_MAX') || 'qwen3.8-max';
const RATE = 300;            /* 单个实例每小时请求数（一份报告含工具调用约 5–15 次） */
const MAX_BODY = 400000;     /* 请求体上限（日报 / 周报的素材放在提示词里，约 100KB） */
let hits = [];

const cors = origin => ({
  'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin'
});
const json = (obj, status, h) => new Response(JSON.stringify(obj), { status: status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, h || {}) });
const fail = (msg, status, h) => json({ error: { message: msg } }, status, h);

async function checkUrl(u) {
  const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' };
  let last = null;
  for (const m of ['HEAD', 'GET']) {
    try {
      const r = await fetch(u, { method: m, headers: m === 'GET' ? Object.assign({ Range: 'bytes=0-1023' }, H) : H, redirect: 'follow', signal: AbortSignal.timeout(8000) });
      if (r.body) r.body.cancel();
      if (r.status < 400) return { ok: true, status: r.status };
      last = r.status;
      if (r.status === 404 || r.status === 410) return { ok: false, status: r.status };
    } catch (e) { last = e.name || 'Error'; }
  }
  return { ok: false, maybe: [401, 403, 405, 429, 451, 503].indexOf(last) > -1, status: last };
}

export default async (req) => {
  const url = new URL(req.url), origin = req.headers.get('Origin') || '';
  if (ORIGINS.indexOf(origin) < 0) return fail('只接受物理AI行业看板网页的请求', 403);
  const h = cors(origin);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  const key = Netlify.env.get('DASHSCOPE_API_KEY');

  if (url.pathname === '/v1/health') return json({ ok: !!key, model: DEFAULT_MODEL }, 200, h);

  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    const now = Date.now();
    hits = hits.filter(t => now - t < 3600e3);
    if (hits.length >= RATE) return fail('调用太频繁，请稍后再试', 429, h);
    const txt = await req.text();
    if (txt.length > MAX_BODY) return fail('请求内容太长', 413, h);
    let body;
    try { body = JSON.parse(txt); } catch (e) { return fail('请求格式不对', 400, h); }
    if (MODELS.indexOf(body.model) < 0) body.model = DEFAULT_MODEL;
    hits.push(now);
    const r = await fetch(UPSTREAM.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body)
    });
    const out = new Headers(h);
    out.set('Content-Type', r.headers.get('Content-Type') || 'application/json');
    out.set('Cache-Control', 'no-cache');
    return new Response(r.body, { status: r.status, headers: out });
  }

  if (url.pathname === '/linkcheck' && req.method === 'POST') {
    let urls;
    try { urls = (await req.json()).urls; } catch (e) { return fail('请求格式不对', 400, h); }
    urls = Array.from(new Set((Array.isArray(urls) ? urls : []).map(String))).filter(u => /^https?:\/\//.test(u)).slice(0, 20);
    const res = {};
    await Promise.all(urls.map(async u => { res[u] = await checkUrl(u); }));
    return json(res, 200, h);
  }
  return fail('没有这个接口', 404, h);
};

export const config = { path: ['/v1/*', '/linkcheck'] };
