/* 物理AI行业看板 · 深度分析
 * 默认用团队接口：在内网地址打开时，请求发给看板服务器的 /api/llm，由服务器带上团队的百炼密钥转发（密钥不下发到浏览器）。
 * 连不上团队接口时（例如 GitHub Pages），改用自己的 API key，浏览器直接调用 OpenAI 兼容接口。
 * 报告类型：深度（公司 / 行业，可选突出重点）、快报（公司 / 行业）、入池报告（公司）、日报、周报。
 * 提示词分两层：系统提示词（硬性规则 + 来源规则，所有报告共用）+ 用户提示词（按报告类型生成）。
 * 模型可调用的“工具”是对看板数据（window.LIVE）的本地查询，不访问外部数据源。
 * 日报 / 周报：素材只有新闻、公司公告和事件（不含券商研报），每段附来源链接；生成后只保留看板素材里的链接，并由内网服务器（/api/linkcheck）检查能否打开。
 * 自己的 API key 只保存在本机浏览器（localStorage），只发送给用户填写的接口地址。
 * 由 app.js 在初始化时调用 window.PAI_DEEP(api)。
 */
window.PAI_DEEP = function (api) {
  'use strict';
  const { L, esc, card, pageHead, seg, store, pct } = api;
  const noteOf = p => (api.note ? api.note(p) : null);
  const $ = (s, r) => (r || document).querySelector(s);

  /* ───────────── 接口设置 ───────────── */
  const CFG_KEY = 'pai.llm', CACHE_KEY = 'pai.deep';
  /* 只走团队接口（内网服务器 / Cloudflare / Netlify 转发到百炼 Token Plan），不再支持浏览器里自填密钥直连 */
  try { localStorage.removeItem(CFG_KEY); } catch (e) { /* 无痕模式等 */ }
  /* 团队接口：null = 还在检测，false = 连不上，{model, chat, link} = 可用。
   * 内网地址走看板服务器的 /api/llm；GitHub Pages 等没有服务器的地方走公网转发，密钥都只在服务端：
   * 优先 Cloudflare Worker（worker/，不限时长，但 workers.dev 在国内要开 VPN 才能访问），
   * 连不上再用 Netlify Edge Function（netlify-proxy/，国内直连可用，但约 60 秒断开一次，靠自动续写接上）。 */
  const CF = 'https://pai-llm.physical-ai-dash.workers.dev';
  const PROXY = 'https://physical-ai-llm.netlify.app';
  let team = null;
  const useTeam = () => !!team;
  async function probe(url, ms) {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms || 8000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
      return r.ok && /json/.test(r.headers.get('content-type') || '') ? await r.json() : null;
    } catch (e) { return null; } finally { clearTimeout(tm); }
  }
  async function detectTeam() {
    let j = location.protocol === 'file:' ? null : await probe('api/llm');
    if (j && j.ok) team = { model: j.model, chat: 'api/llm/chat/completions', link: 'api/linkcheck', via: '团队接口' };
    else {
      const [c, n] = await Promise.all([probe(CF + '/v1/health', 6000), probe(PROXY + '/v1/health')]);
      if (c && c.ok) team = { model: c.model, chat: CF + '/v1/chat/completions', link: CF + '/linkcheck', via: '团队接口 · Cloudflare 转发' };
      else if (n && n.ok) team = { model: n.model, chat: PROXY + '/v1/chat/completions', link: PROXY + '/linkcheck', via: '团队接口 · Netlify 转发', cut: true };
      else team = false;
    }
    if (root && st.err && /团队接口/.test(st.err)) { st.err = ''; drawOut(); }
  }

  /* ───────────── 看板数据查询 ───────────── */
  const r1 = v => (v == null ? null : Math.round(v * 10) / 10);
  const pp = v => (v == null ? '—' : pct(v));
  const findCo = q => {
    q = String(q || '').trim();
    if (!q) return -1;
    let i = L.pool.findIndex(p => p.c === q || p.n === q);
    if (i < 0) i = L.pool.findIndex(p => p.n.indexOf(q) > -1 || q.indexOf(p.n) > -1 || p.c.replace(/\.\w+$/, '') === q.replace(/\.\w+$/, ''));
    return i;
  };
  const member = (p, theme) => { const b = L.board.find(x => x.theme === theme && x.market === p.m); return b && b.members ? b.members.find(m => m.c === p.c) : null; };
  const valRow = p => (L.val && L.val.ok ? L.val.rows.find(r => r.c === p.c && r.m === p.m) : null);
  const finRow = p => (L.fin && L.fin.ok ? L.fin.rows.find(r => r.c === p.c && r.m === p.m) : null);
  const purRow = p => (L.purity && L.purity.rows ? L.purity.rows.find(r => r.c === p.c) : null);
  const median = xs => { xs = xs.filter(v => v != null).sort((a, b) => a - b); return xs.length ? (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2) : null; };

  function company(i) {
    const p = L.pool[i];
    const v = valRow(p), f = finRow(p), u = purRow(p);
    const hist = v && v.hist ? v.hist.map(h => h[1]).filter(x => x != null) : [];
    const idx = p.themes.map(t => {
      const b = L.board.find(x => x.theme === t && x.market === p.m);
      if (!b || b.level == null) return null;
      const mem = member(p, t);
      const ranked = b.members.slice().sort((a, c) => (c.m1 == null ? -1e9 : c.m1) - (a.m1 == null ? -1e9 : a.m1));
      const sm = L.val && L.val.summary ? L.val.summary.find(x => x.theme === t && x.market === p.m) : null;
      return {
        指数: b.name, 成分数: b.n, 指数日涨跌: b.day, 指数近一月: b.m1, 指数年初至今: b.ytd,
        该公司近一月: mem ? mem.m1 : null, 该公司年初至今: mem ? mem.ytd : null,
        该公司近一月涨幅排名: mem ? (ranked.indexOf(mem) + 1) + ' / ' + b.n : null,
        成分市销率分位中位数: sm ? sm.medPct : null, 成分市销率中位数: sm ? sm.medPs : null, 成分预测市盈率中位数: sm ? sm.medFpe : null
      };
    }).filter(Boolean);
    const events = L.events.map((e, k) => {
      const c = L.cells[k] && L.cells[k][i];
      return c ? { 事件: e.name, 日期: e.d, 来源: e.origin, 类型: e.type, '1D超额%': c.d1, '5D超额%': c.d5, '20D超额%': c.d20, '当日涨跌%': c.raw, 量比: c.vol, 一字板: c.flag || undefined } : null;
    }).filter(Boolean);
    const news = L.news.filter(n => (n.tk || []).indexOf(p.n) > -1 || n.title.indexOf(p.n) > -1).map(n => ({ 时间: n.t, 标题: n.title, 类别: n.tag, 地区: n.region }));
    return {
      公司: p.n, 代码: p.c, 市场: p.m, 产业链环节: p.l, 指数分层: ({ core: '核心指数成分', watch: '观察池（相关但暂不计入指数）', control: '对照组' }[p.tier] || '—'), 分层理由: p.control ? p.note : p.why,
      所属指数: p.themes.length ? p.themes : (p.watch && p.watch.length ? '观察池主题：' + p.watch.join('、') : '无'), 来源: p.off, 研报分类: p.control ? p.note : p.cats,
      最新交易日: p.last ? { 日期: p.last.d, '涨跌%': p.last.chg } : null,
      估值: v ? {
        取数日: L.val.asOf, 总市值亿: v.cap, 币种: v.cur, '市盈率TTM': v.pe, '市销率TTM': v.ps, '预测市盈率2026E': v.fpe1, '预测市盈率2027E': v.fpe2, 覆盖机构家数: v.nA,
        采用的倍数: v.main, 采用倍数取值: v.mainV, 近三年市销率分位: v.pct,
        近三年市销率区间: hist.length ? { 最低: r1(Math.min.apply(null, hist)), 中位: r1(median(hist)), 最高: r1(Math.max.apply(null, hist)) } : null,
        说明: '市盈率为负表示亏损；港股、美股没有一致预期'
      } : '看板暂无估值数据',
      财务: f ? { 报告期: f.period, 币种: f.cur, 营业收入亿: f.rev, '营收同比%': f.revYoy, '毛利率%': f.gm, 归母净利润亿: f.np, 研发费用亿: f.rd, '研发占营收%': f.rdr,
        经营现金流净额亿: f.ocf, '现金含量(经营现金流/归母净利)': f.ocfr, 合同负债亿: f.cl, 存货亿: f.inv, '资产负债率%': f.dar,
        近4季单季: (f.q || []).map(x => ({ 季度末: x[0], 单季营收亿: x[1], '单季毛利率%': x[2] })),
        说明: 'A股为前三季度累计，港股为中报，美股为最新财报期；经营现金流、合同负债、存货、资产负债率和单季数据只有 A 股核心成分有，其余为空' } : '看板暂无财务数据',
      业务纯度: u ? { 状态: u.status, '物理AI相关收入占比%': u.share, 相关收入亿: u.rel, 纯度档位: u.tier, 计入的分部: (u.segs || []).filter(x => x[2]).map(x => x[0] + ' ' + x[1] + '亿'), 分部报告期: u.period, 说明: u.note, 档位口径: '5档≥50%，4档20–50%，3档5–20%，2档<5%，1档分部中没有相关业务，0档已公告澄清' }
        : (p.m === 'A股' ? '看板暂无该公司的分部数据' : '港股、美股看板没有分部数据'),
      所属指数表现: idx,
      事件后反应: events.length ? events : '看板事件库中没有该公司的有效样本',
      近7天相关新闻: news.length ? news : '近 7 天入选新闻中没有直接提到该公司',
      分析师标注: noteOf(p) ? noteOf(p).text + '（' + (noteOf(p).author || '分析师') + '，' + noteOf(p).at + '）' : '无'
    };
  }
  function indexInfo(theme, market) {
    const b = L.board.find(x => x.theme === theme && x.market === market);
    if (!b) return { 错误: '没有这个指数。主题可选 世界模型 / 物理AI / 机器人，市场可选 A股 / 港股 / 美股 / 全球' };
    if (b.level == null) return {
      指数: market + theme + '指数', 状态: market === '全球' ? '暂不编制：有指数的分市场不足两个' : '暂不编制：核心成分不足 3 只',
      现有核心成分: b.core || [], 观察池: (b.watch || []).slice(0, 20).map(w => ({ 公司: w.n, 代码: w.c, 未计入原因: w.why }))
    };
    const sm = L.val && L.val.summary ? L.val.summary.find(x => x.theme === theme && x.market === market) : null;
    return {
      指数: b.name, 截至: b.asOf, 点位: b.level, '日涨跌%': b.day, '近一月%': b.m1, '年初至今%': b.ytd,
      基准: b.bench ? b.bench.name : null,
      估值位置: sm ? { 成分市销率三年分位中位数: sm.medPct, 成分市销率中位数: sm.medPs, 成分预测市盈率中位数: sm.medFpe, 有预测市盈率的成分数: sm.nFpe } : null,
      成分: b.members.slice(0, 40).map(m => ({ 公司: m.n, 代码: m.c, '权重%': m.w, 分类: m.cat, '近一月%': m.m1, '年初至今%': m.ytd, 采用的倍数: m.main ? m.main + ' ' + m.mainV : undefined, 市销率三年分位: m.pct })),
      观察池: (b.watch || []).slice(0, 30).map(w => w.n + '（' + w.why + '）')
    };
  }
  function eventType(type, origin) {
    const rows = L.types.filter(t => t.kind === 'type' && (!type || t.type === type) && (!origin || t.origin === origin));
    if (!rows.length) return { 错误: '没有这类事件。可选类型：' + L.types.filter(t => t.kind === 'type').map(t => t.origin + t.type).join('、') };
    return rows.map(t => ({
      类型: t.type, 来源: t.origin, 次数: t.n,
      各市场物理AI指数成分平均超额: t.n >= 5 ? ['A股', '港股', '美股'].reduce((o, m) => (o[m] = { '1D%': t.markets[m].d1, '5D%': t.markets[m].d5, '20D%': t.markets[m].d20, 次日上涨次数: t.markets[m].up + '/' + t.markets[m].n }, o), {}) : '不足 5 次，只看逐次结果',
      逐次结果_A股成分次日平均超额: t.evs, 反应最大的标的: t.top
    })).concat([{ 说明: '只统计通过筛选（对股价有明显影响）的事件，平均值会偏大；国内事件通过筛选的比例明显低于海外' }]);
  }
  function searchNews(kw) {
    kw = String(kw || '').trim();
    const hit = s => !kw || String(s).toLowerCase().indexOf(kw.toLowerCase()) > -1;
    return {
      新闻: L.news.filter(n => hit(n.title) || (n.tk || []).some(hit)).slice(0, 20).map(n => ({ 时间: n.t, 标题: n.title, 类别: n.tag, 地区: n.region, 关联标的: n.tk })),
      催化日历: L.calendar.filter(c => hit(c.title) || hit(c.type)).map(c => ({ 时间: c.label, 地区: c.region, 类型: c.type, 内容: c.title })),
      说明: '只有近 7 天的入选新闻；没有研报和公告原文'
    };
  }
  /* 以下查询供深度 / 快报 / 入池报告使用：公告、技术链、行业、近期事件；日报周报的素材见 sources() */
  const bjYmd = n => new Date(Date.now() + 8 * 36e5 - (n || 0) * 864e5).toISOString().slice(0, 10);
  const shiftDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const SEGS = ['算力', '数据', '仿真', '传感器', '本体', '应用'];
  const NOTICES = () => (L.research && L.research.notices) || [];
  function notices(name) {
    const i = findCo(name), n = i < 0 ? String(name || '') : L.pool[i].n;
    const xs = NOTICES().filter(x => x.co === n || x.title.indexOf(n) > -1);
    return xs.length ? xs.map(x => ({ 时间: x.t.slice(0, 10), 公司: x.co, 类型: x.kind, 标题: x.title, 相关段落: x.summary }))
      : { 结果: '看板近 90 天的公告与调研纪要里没有提到' + n + '的物理AI相关段落（看板只收录提到物理AI主题的段落）' };
  }
  const techCo = q => {
    q = String(q || '').trim();
    if (!q) return null;
    return ((L.tech && L.tech.companies) || []).find(c => c.co === q || q.indexOf(c.co) > -1 || (c.full || '').toLowerCase().indexOf(q.toLowerCase()) > -1);
  };
  function tech(name) {
    const i = findCo(name), p = i < 0 ? null : L.pool[i], c = techCo(p ? p.n : name);
    if (!c) return {
      结果: '看板技术链只整理了重点公司（' + ((L.tech && L.tech.companies) || []).map(x => x.co).join('、') + '）的技术节点，没有' + (p ? p.n : name) + '。',
      看板里的业务描述: p ? p.why : undefined, 股票池分类: p ? p.segs : undefined
    };
    return {
      公司: c.full || c.co, 产品线: c.products, 技术路线: c.routes, 产品形态: c.product, 产业链布局: c.chain, 合作方: c.partners,
      关键节点: (c.nodes || []).slice(-25).map(n => ({ 日期: n.d, 节点: n.n, 路线: n.route, 阶段: n.stage, 要点: n.p, 出处: n.src }))
    };
  }
  function techRoutes() {
    const t = L.tech || { routes: [], stages: [], companies: [] };
    return {
      技术路线: t.routes, 阶段划分: t.stages,
      重点公司布局: t.companies.map(c => ({ 公司: c.co, 地区: c.region, 路线: c.routes, 阶段: c.product && c.product.stage, 开源: c.product && c.product.open, 商业模式: c.product && c.product.money,
        近一年节点: (c.nodes || []).filter(n => n.d >= bjYmd(365)).map(n => n.d + ' ' + n.n + '（' + n.stage + '）') }))
    };
  }
  function industry(name) {
    name = String(name || '').replace(/（.*?）|\(.*?\)/g, '').replace(/^产业链\s*·\s*/, '').trim();
    if (['世界模型', '物理AI', '机器人'].indexOf(name) > -1) return {
      主题: name,
      各市场指数: ['A股', '港股', '美股', '全球'].map(m => { const y = Object.assign({}, indexInfo(name, m)); if (y.成分) y.成分 = y.成分.slice(0, 15); delete y.观察池; return y; })
    };
    if (SEGS.indexOf(name) > -1) {
      const ps = L.pool.filter(p => p.l === name);
      return {
        产业链环节: name, 标的数: ps.length, 核心成分数: ps.filter(p => p.tier === 'core').length,
        代表标的: ps.filter(p => p.tier === 'core' || p.show).slice(0, 25).map(p => ({ 公司: p.n, 代码: p.c, 市场: p.m, 分层: p.tier === 'core' ? '核心' : '观察池',
          '最新涨跌%': p.last ? p.last.chg : null, '近一月%': p.last ? p.last.m1 : null, '年初至今%': p.last ? p.last.ytd : null, 业务: p.why })),
        重点公司布局: ((L.tech && L.tech.companies) || []).filter(c => c.chain && c.chain[name]).map(c => ({ 公司: c.co, 布局: c.chain[name] }))
      };
    }
    return { 错误: '可选：物理AI / 世界模型 / 机器人，或产业链环节 ' + SEGS.join(' / ') };
  }
  function recent(days, kw) {
    const from = bjYmd(days || 90), hit = s => !kw || String(s || '').indexOf(kw) > -1;
    const evs = L.events.map(e => ({ e: e, pass: true })).concat((L.evx || []).map(e => ({ e: e, pass: false })))
      .filter(x => x.e.d >= from && (hit(x.e.name) || hit(x.e.co))).sort((a, b) => (a.e.d < b.e.d ? 1 : -1));
    return {
      事件: evs.slice(0, 30).map(x => ({ 日期: x.e.d, 事件: x.e.name, 发起方: x.e.co, 类型: x.e.type, 级别: x.e.grade, 市场反应: x.pass ? '明显（通过筛选）' : '不明显' })),
      催化日历: L.calendar.filter(c => hit(c.title) || hit(c.co)).map(c => ({ 时间: c.label, 地区: c.region, 类型: c.type, 内容: c.title })),
      近7天新闻: L.news.filter(n => hit(n.title) || (n.tk || []).some(hit)).slice(0, 20).map(n => ({ 时间: n.t, 标题: n.title, 来源: n.src }))
    };
  }
  /* 日报 / 周报的素材：只有新闻、公司公告和事件，带原文链接；不含任何券商研报 */
  const NOT_NEWS = n => /F10/.test(n.src || '') || /basic\.10jqka\.com\.cn/.test(n.url || '');   /* 同花顺 F10 是资料页，不是新闻 */
  const BROKER = x => /证券|证券股份有限公司|核查意见|保荐|研究所/.test(x.title || '');           /* 券商出具的文件不作为素材 */
  const ANNC = () => L.annc || [];
  function sources(from, to, daily) {
    const inR = t => t.slice(0, 10) >= from && t.slice(0, 10) <= to;
    const T = L.tape && L.tape.ok ? L.tape : null, td = T && (T.asOf === to ? T.today : T.days && T.days[to] && T.days[to].today);
    const news = r => L.news.filter(n => inR(n.t) && n.url && !NOT_NEWS(n) && n.region === r)
      .map(n => ({ 时间: n.t, 标题: n.title, 中文标题: n.zh || undefined, 正文摘要: n.sum || undefined, 媒体: n.src, 关联标的: n.tk && n.tk.length ? n.tk : undefined, 链接: n.url }));
    const annc = ANNC().filter(x => inR(x.d)).map(x => ({ 公告日期: x.d, 公司: x.n, 代码: x.c, 公告类型: x.kind, 标题: x.title, 正文摘录: x.text || '（未取到正文）', 链接: x.url }));
    if (daily) return {
      日期: to,
      海外新闻: news('海外'),
      国内新闻: news('国内'),
      公司公告: annc,
      说明: '只能引用以上条目；引用时附该条目的“链接”原样。公司公告是标的池内 A 股公司当天发布的公告（已按类型初筛），“正文摘录”是公告里涉及金额、业绩、股份变动的句子。'
    };
    return {
      时间范围: from === to ? from : from + ' 至 ' + to,
      新闻: news('海外').map(x => Object.assign({ 地区: '海外' }, x)).concat(news('国内').map(x => Object.assign({ 地区: '国内' }, x))),
      公司公告: annc,
      物理AI相关公告与调研段落: NOTICES().filter(x => inR(x.t) && x.url && !BROKER(x)).map(x => ({ 时间: x.t.slice(0, 10), 公司: x.co, 类型: x.kind, 标题: x.title, 相关段落: x.summary, 链接: x.url })),
      事件: L.events.concat(L.evx || []).filter(e => e.d >= from && e.d <= to).map(e => ({ 日期: e.d, 事件: e.name, 发起方: e.co, 类型: e.type, 链接: e.url || '（无链接，不能作为引用来源）' })),
      看板行情: {
        说明: '看板计算的行情数据，引用时注明（数据：看板行情），不需要链接',
        指数: L.board.filter(b => b.level != null).map(b => ({ 指数: b.name, '最新日涨跌%': b.day, '近一月%': b.m1, '年初至今%': b.ytd, 截至: b.asOf })),
        候选池A股当日盘面: td ? { 日期: to, 上涨: td.adv, 下跌: td.dec, '平均涨跌%': td.avg, 涨停: td.zt, 炸板: td.zb, 跌停: td.dt, 情绪: td.label, 情绪分: td.score } : '该日没有盘面数据'
      },
      接下来的催化: L.calendar.filter(c => c.when >= to).slice(0, 8).map(c => ({ 时间: c.label, 地区: c.region, 类型: c.type, 内容: c.title, 是否确定: c.sure ? '确定' : '预计' })),
      说明: '只能引用以上条目；引用新闻、公告、事件时必须附它的“链接”原样；没有链接的内容不能作为引用来源。看板没有咨询机构报告原文。'
    };
  }
  const TOOLS = [
    { type: 'function', function: { name: 'query_company', description: '查询看板标的池里一家公司的全部数据：估值、财务、物理AI业务纯度、所属指数表现、历史事件后的反应、近 7 天相关新闻。也可用来查同业公司做对比。', parameters: { type: 'object', properties: { name: { type: 'string', description: '公司名或代码，如 宇树科技、688017、NVDA、02432' } }, required: ['name'] } } },
    { type: 'function', function: { name: 'query_index', description: '查询看板的一个指数：点位与涨跌、估值位置、全部成分的涨跌和估值。用于判断板块强弱和同业对比。', parameters: { type: 'object', properties: { theme: { type: 'string', enum: ['世界模型', '物理AI', '机器人'] }, market: { type: 'string', enum: ['A股', '港股', '美股', '全球'] } }, required: ['theme', 'market'] } } },
    { type: 'function', function: { name: 'query_event_type', description: '查询历史同类事件发生后，各市场物理AI指数成分的平均超额收益和逐次结果。', parameters: { type: 'object', properties: { type: { type: 'string', description: '事件类型，如 模型发布、车端量产或推送、行业大会、融资并购' }, origin: { type: 'string', enum: ['国内', '海外'] } } } } },
    { type: 'function', function: { name: 'search_news', description: '按关键词检索看板近 7 天入选的行业新闻和催化日历。', parameters: { type: 'object', properties: { keyword: { type: 'string' } }, required: ['keyword'] } } },
    { type: 'function', function: { name: 'query_notices', description: '查询一家公司近 90 天公告与调研纪要里提到物理AI主题的段落。', parameters: { type: 'object', properties: { name: { type: 'string', description: '公司名或代码' } }, required: ['name'] } } },
    { type: 'function', function: { name: 'query_tech', description: '查询一家公司的技术路线、产品线、产品阶段、产业链布局和关键技术节点（带出处）；看板只整理了重点公司。', parameters: { type: 'object', properties: { name: { type: 'string', description: '公司名，如 英伟达、特斯拉、宇树科技' } }, required: ['name'] } } },
    { type: 'function', function: { name: 'query_tech_routes', description: '查询物理AI的主要技术路线、阶段划分，以及重点公司在各路线上的布局和近一年节点。', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'query_industry', description: '查询一个主题（物理AI / 世界模型 / 机器人：各市场指数表现、估值与主要成分）或一个产业链环节（算力 / 数据 / 仿真 / 传感器 / 本体 / 应用：代表标的、表现和重点公司布局）。', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } },
    { type: 'function', function: { name: 'query_recent', description: '查询近 N 天（默认 90）的事件库事件（含市场反应是否明显）、催化日历和近 7 天新闻，可按关键词过滤。', parameters: { type: 'object', properties: { days: { type: 'number' }, keyword: { type: 'string' } } } } }
  ];
  function runTool(name, a) {
    a = a || {};
    if (name === 'query_company') { const i = findCo(a.name); return i < 0 ? { 错误: '标的池里没有“' + a.name + '”。看板只覆盖研报提及的物理AI相关公司，共 ' + L.pool.length + ' 只。' } : company(i); }
    if (name === 'query_index') return indexInfo(a.theme, a.market);
    if (name === 'query_event_type') return eventType(a.type, a.origin);
    if (name === 'search_news') return searchNews(a.keyword);
    if (name === 'query_notices') return notices(a.name);
    if (name === 'query_tech') return tech(a.name);
    if (name === 'query_tech_routes') return techRoutes();
    if (name === 'query_industry') return industry(a.name);
    if (name === 'query_recent') return recent(a.days, a.keyword);
    return { 错误: '没有这个工具' };
  }
  const toolLabel = (name, a) => ({ query_company: '公司数据', query_index: '指数', query_event_type: '历史同类事件', search_news: '新闻检索', query_notices: '公告', query_tech: '技术链', query_tech_routes: '技术路线', query_industry: '行业', query_recent: '近期事件' }[name] || name) + '：' + Object.values(a || {}).join(' ');

  /* ───────────── 提示词 ─────────────
   * 系统提示词所有报告共用（来源规则分两种：深度 / 快报 / 入池不输出网址；日报 / 周报每段附来源链接）；用户提示词按报告类型生成 */
  const SYSTEM = '你是「物理AI行业看板」里的投研助理。你可以调用工具查询看板里的客观数据来支撑回答（各工具的用途见工具说明）。\n' +
    '看板数据范围：候选池 {poolN} 只（分析师整理的股票池，分为核心指数成分与观察池），行情截至 {asOf}，估值与财务来自 iFinD，新闻只有近 7 天，公告与调研纪要为近 90 天里提到物理AI主题的段落。' +
    '工具查不到的数据（如资金流向、融资融券、股东户数、研报原文；港股美股的现金流和负债）一律写“看板暂无该数据”，不要补全或编造。\n' +
    '硬性规则（务必遵守）：\n' +
    '- 只做信息整理、数据解读与多视角分析；不推荐任何具体买卖、不预测涨跌与价位、不给买卖时机、不承诺收益、不打分排名。\n' +
    '- 需要数据时先调工具拿客观数据，再基于数据回答；不要编造数字。\n' +
    '- 涉及个股时用工具查到的真实数据；讲清多空两面与风险，让用户自己判断。\n' +
    '{linkRule}' +
    '- 用简洁中文回答。\n' +
    '当前页面上下文：{context}';
  const LINK_NO = '- 不输出任何网址或超链接。\n';
  const LINK_SRC = '- 来源规则：文章内容只能来自提供给你的新闻、公司公告和事件条目（以及咨询机构公开报告，如有提供）；禁止引用或转述任何券商研究报告的观点、数据和结论；用自己的话重新组织成文，不要整段照抄原文。\n' +
    '- 每一段末尾用 Markdown 链接注明这一段引用的来源，格式为「（来源：[媒体名](链接)）」，多个来源用顿号隔开；链接必须原样使用素材里给出的“链接”字段，不得自己拼写、修改或编造网址；没有链接的条目不能作为引用来源。' +
    '看板行情数字注明「（数据：看板行情）」即可，不需要链接。\n';
  const FRAME = '【投研分析框架】按下面五个维度依次组织，每维用一两句讲清数据事实与相对位置，最后只做客观归纳、不给买卖结论：\n' +
    '1. 估值：PE / PS 的绝对水平 + 近三年市销率分位（高 / 中 / 低位）+ 与所属指数成分中位数对比 + 机构一致预期的前向估值。\n' +
    '2. 财报质量：营收与归母净利增速是否匹配 + 毛利率与单季毛利率趋势 + 经营现金流含金量 + 合同负债（在手订单的替代指标）与存货 + 资产负债率 + 研发投入强度；数据缺失时直接说明。\n' +
    '3. 收入兑现：物理AI相关分部收入占比与纯度档位，区分“已有收入兑现”和“主要是概念”；港股、美股没有分部数据时说明。\n' +
    '4. 行业景气：所属指数与产业链环节 + 指数近期强弱 + 该公司在指数内的相对排名 + 相关事件后板块的历史反应。\n' +
    '5. 事件催化与风险：近期新闻 + 催化日历 + 历史事件后的反应，客观分列「催化」与「风险」两栏。\n' +
    '输出组织（像专业研报那样排版）：结论先行，开头一句话客观概括现状，再附「关键数据速览」；每个维度用「**加粗小标题** + 一小段展开」；有对比就上小表格；末尾分列「关键观察」与「风险点」。\n';
  const RULES = '个股层面只陈述已经发生的客观数据与事实，方向与强弱判断做到板块层面为止：\n' +
    '不预测个股涨跌、不给个股参与倾向、不推荐任何标的、不构成投资建议。\n' +
    '输出用纯 Markdown（不要在表格或正文里使用 <br> 等 HTML 标签）。';
  const QUICK = '这是一份快报：总长度控制在 600 字以内，不写长段落、不套五维框架。格式：\n' +
    '第一行 **标题**（一句话概括）；\n第二行 **要点**：一句话结论；\n然后 3–5 条要点，每条一句话事实 + 关键数字；\n最后一行「风险提示：……」。\n';
  const FOCUS_CO = {
    财务: '本次突出重点：财务。把「财报质量」放在最前面并展开最多：收入与利润增速、毛利率与近 4 季单季趋势、经营现金流含金量、合同负债与存货、资产负债率、研发投入；有对比就用表格，数据缺失直接写明。其余维度简写。\n',
    技术: '本次突出重点：技术。先调用 query_tech 查询这家公司的技术路线、产品和关键节点，把「技术与产品」作为第一部分展开：所处技术路线、产品所处阶段（研究 / 预览 / 公开 / 商用 / 量产）、关键里程碑与出处、与同路线公司的对比；看板没有该公司技术节点时，根据业务描述说明并写明数据有限。其余维度简写。\n',
    近期公告: '本次突出重点：近期公告。先调用 query_notices 查询近 90 天的公告与调研纪要，把「近期公告」作为第一部分：按时间列出要点，说明与物理AI业务的关系；看板没有相关公告时直接写明，再转向近期新闻与事件。其余维度简写。\n'
  };
  const FOCUS_IND = {
    技术: '本次突出重点：技术。先调用 query_tech_routes 查看技术路线与重点公司布局，把「技术路线与进展」作为第一部分展开：主要路线、各路线的代表公司与所处阶段、近一年的关键进展；其余部分简写。\n',
    近期事件: '本次突出重点：近期事件。先调用 query_recent 查询近 90 天的事件、催化日历和近 7 天新闻，把「近期事件」作为第一部分：按时间梳理，说明每件事对该行业的影响和市场反应（有无明显反应）；其余部分简写。\n'
  };
  const fill = (tpl, o) => tpl.replace(/\{(\w+)\}/g, (m, k) => (o[k] == null ? m : o[k]));
  const amt = (v, cur) => (v == null ? '—' : v + ' 亿' + (cur && cur !== '人民币' ? cur : '元'));

  function systemPrompt(context, withLinks) { return fill(SYSTEM, { poolN: L.pool.length, asOf: L.asOf, context: context, linkRule: withLinks ? LINK_SRC : LINK_NO }); }
  /* 公司的客观数据摘要（各类报告共用的开头） */
  function companyFacts(i) {
    const p = L.pool[i], v = valRow(p), f = finRow(p), u = purRow(p);
    const mem = p.themes.map(t => member(p, t)).find(Boolean);
    const pur = u ? (u.share != null ? u.share.toFixed(1) + '%（纯度 ' + u.tier + ' 档）' : ({ none: '分部中没有可识别的相关业务（1 档）', clarified: '公司已公告澄清无相关收入（0 档）' }[u.status] || '暂无法识别'))
      : (p.m === 'A股' ? '（暂缺，需要自查）' : '（港股、美股暂无分部数据）');
    return L.asOf + '（行情截至该日）' + p.m + '「' + p.n + '（' + p.c + '）」在看板里的客观数据：\n' +
      '指数分层：' + ({ core: '核心指数成分', watch: '观察池', control: '对照组' }[p.tier] || '—') + '（' + (p.control ? p.note : p.why) + '）；所属指数 ' + (p.themes.join('、') || '无') + '，产业链环节 ' + (p.l || '—') + '，研报分类：' + (p.control ? p.note : p.cats.join('；')) + '；\n' +
      '最新一日涨跌 ' + (p.last ? pp(p.last.chg) : '—') + '，近一月 ' + (mem ? pp(mem.m1) : '—') + '，年初至今 ' + (mem ? pp(mem.ytd) : '—') + '；\n' +
      (v ? '总市值 ' + amt(v.cap, v.cur) + '，采用的倍数 ' + (v.main || '—') + ' ' + (v.mainV == null ? '—' : v.mainV) + '，近三年市销率分位 ' + (v.pct == null ? '—' : Math.round(v.pct)) + '；\n' : '估值：（暂缺）；\n') +
      (f ? '最新报告期（' + f.period + '）营业收入 ' + amt(f.rev, f.cur) + '（同比 ' + pp(f.revYoy) + '），归母净利润 ' + amt(f.np, f.cur) + '，毛利率 ' + (f.gm == null ? '—' : f.gm.toFixed(1) + '%') + '；\n' : '财务：（暂缺）；\n') +
      '物理AI相关收入占比：' + pur + '。\n';
  }
  function eventFacts(e, i) {
    const ev = L.events[e], p = L.pool[i], c = L.cells[e][i];
    const t = L.types.find(x => x.kind === 'type' && x.type === ev.type && x.origin === ev.origin);
    const self = t && t.evs.some(x => x.name === ev.name) ? '（含本次）' : '';
    const hist = !t ? '（暂无）' : (t.n >= 5
      ? t.n + ' 次，A 股物理AI指数成分次日平均超额 ' + pp(t.markets['A股'].d1) + '，美股 ' + pp(t.markets['美股'].d1) + '，港股 ' + pp(t.markets['港股'].d1)
      : t.n + ' 次，逐次 A 股成分次日平均超额：' + t.evs.map(x => x.name + ' ' + pp(x.a1)).join('；')) + self;
    return ev.origin + '事件「' + ev.name + '」（' + ev.d + '，' + ev.type + '）发生后，' + p.m + '「' + p.n + '（' + p.c + '）」的客观数据：\n' +
      '按 ' + c.t0 + ' 计，当日涨跌 ' + pp(c.raw) + '，1D 超额 ' + pp(c.d1) + '、5D 超额 ' + pp(c.d5) + '、20D 超额 ' + pp(c.d20) + '（基准 ' + ((L.bench[p.m] || {}).name || '—') + '），' +
      '当日成交量为前 20 日均量的 ' + (c.vol == null ? '—' : c.vol + ' 倍') + (c.flag ? '，当日' + c.flag : '') + '；\n' +
      '历史同类' + ev.origin + '事件：' + hist + '。\n';
  }
  const indLabel = k => (INDS.find(x => x[0] === k) || [k, k])[1];
  const isTheme = k => ['物理AI', '世界模型', '机器人'].indexOf(k) > -1;

  function deepCompanyPrompt(i, focus) {
    return companyFacts(i) + '请写一份这家公司的深度分析：先调用工具查询这家公司的完整数据和所属指数，说清物理AI业务对公司收入的实际贡献（已有收入兑现 / 主要是概念），以及估值处在什么位置；' +
      '就它所在的指数和产业链环节整体说清景气强弱与所处阶段（只讲板块层面，不要由此推断这家公司接下来会怎样）。\n' + FRAME + (FOCUS_CO[focus] || '') + RULES;
  }
  function deepIndustryPrompt(k, focus) {
    return '请写一份「' + indLabel(k) + '」的行业深度分析。先调用 query_industry 查询该' + (isTheme(k) ? '主题各市场指数的表现、估值与成分' : '产业链环节的标的、表现和重点公司布局') + '，必要时用 query_company 查代表公司。\n' +
      '按以下结构组织：1. 行业概况与在物理AI产业链中的位置；2. 指数 / 板块表现与估值位置；3. 代表公司与竞争格局（用表格）；4. 近期催化与事件；5. 关键观察与风险。\n' +
      '像专业研报那样排版：结论先行，每部分用「**加粗小标题** + 一小段展开」，有对比就上小表格。\n' + (FOCUS_IND[focus] || '') + RULES;
  }
  function quickCompanyPrompt(i, e) {
    return (e != null ? eventFacts(e, i) + '请写一份这只股票对这次事件反应的快报：先调用 query_company 了解公司，说明反应最可能的驱动（事件直接受益 / 题材联动 / 资金面）以及这类事件对板块的历史影响。\n'
      : companyFacts(i) + '请写一份这家公司的快报：先调用 query_company 和 query_recent（关键词用公司名）了解最新数据、事件和新闻。\n') + QUICK + RULES;
  }
  function quickIndustryPrompt(k) {
    return '请写一份「' + indLabel(k) + '」的行业快报：先调用 query_industry 和 query_recent 了解最新表现、事件和新闻。\n' + QUICK + RULES;
  }
  function poolPrompt(i) {
    return companyFacts(i) + '请写一份入池评估报告（内部研究用：对照看板标的池的入池标准，客观评估这家公司是否符合；只陈述事实，不构成买入建议）。先调用 query_company、query_notices、query_tech。\n' +
      '看板的入池与分层规则：' + ((L.universe && L.universe.rule) || L.rule || '') + '\n' +
      '结构：\n1. 公司概况与物理AI相关业务（业务描述、所属产业链环节）；\n' +
      '2. 入池标准对照表：| 标准 | 看板数据 | 是否符合 |，标准包括物理AI业务相关性、物理AI相关收入占比、上市满 60 个交易日、近 60 个交易日日均成交额门槛（A 股 1 亿元、港股 3000 万港元、美股 5000 万美元）、研报或官方指数覆盖；看板没有的数据写“看板暂无”，是否符合写“待核实”；\n' +
      '3. 当前在看板中的分层（核心指数成分 / 观察池）及理由；\n4. 估值与财务速览（小表格）；\n5. 主要风险与待核实事项。\n' + RULES;
  }
  /* 日报：按团队日报要求（找新闻 + 找公告两步）；素材直接放进提示词，保证链接原样可查 */
  const DAILY = '【结构】\n# 物理AI日报 {day}\n## 海外行业要闻\n## 国内行业要闻\n## 公司公告\n' +
    '【选新闻】\n' +
    '- 方向：物理AI产业链——世界模型、具身智能与人形机器人、智能驾驶、仿真与数字孪生、传感器、算力与芯片、工业软件与AI应用等。海外重点关注英伟达、特斯拉、Google、Meta、Microsoft、Amazon、OpenAI 等巨头的相关动态；国内重点关注百度、腾讯、阿里、京东、华为、小米等大厂和产业链公司。\n' +
    '- 尽量不放：手机 / 消费电子、新能源汽车 / 电池、通信等与物理AI相隔较远的新闻；只有直接涉及智驾、机器人、AI 能力时才收录（智能驾驶算智能化，新能源车本身是电动化）。\n' +
    '- 海外和国内各至少 3 条，按重要性排序；同一件事只写一次。素材不足 3 条时有几条写几条，并在该小节末尾写「（当日素材仅 N 条）」，不要编造。\n' +
    '- 同一件事有多个来源时，优先引用 TechWeb、36氪、IT之家、钛媒体、财联社等媒体。\n' +
    '【写新闻】\n' +
    '- 每条两行：第一行「► **新闻标题**」（自己提炼的一句话标题）；第二行一段简明扼要的正文，概括主要内容和关键数字，60–150 字，用自己的话写，不要整段照抄；段末「（来源：[媒体名](链接)）」。\n' +
    '- 不要出现“据××报道”“据报道”“据悉”等模糊用词；不要在段首加“×月×日消息”“×月×日讯”，日期只在必要时出现。\n' +
    '- 素材只有标题、没有正文摘要时，只写标题能确定的事实，不要补充细节；也不要写“素材未披露”“暂无更多信息”之类的说明。\n' +
    '【选公告】\n' +
    '- 核心原则：该公告反映了公司股价的变化，或可能影响投资者对公司的判断。只用“公司公告”素材，公告日期都是当天。\n' +
    '- 需要的类型：定期报告（一季报、半年报、三季报、年报）、业绩预告 / 快报、重组并购、定增、股东或高管增减持、重大合作（项目）、对外投资、奖励和处罚、政府补贴、重大人员变化、回购等。\n' +
    '- 不需要的类型：工商变更、闲置资金使用（现金管理、理财）、监事会、法律意见书、股东大会资料、银行授信、担保、制度修订等。\n' +
    '- 至少 2–3 条，按重要性排序；符合条件的不足时如实写「（当日池内公司无符合条件的公告）」。\n' +
    '【写公告】\n' +
    '- 每条两行：第一行「► **公司简称：一句话概括**」；第二行一段正文，段末「（来源：[公司公告](链接)）」。\n' +
    '- 定期报告、业绩预告 / 快报：写营收、营收增速、归母净利润、归母净利润增速。\n' +
    '- 增减持：写哪位股东、计划或已经增减持多少股、占总股本的比例、在什么期间。\n' +
    '- 其他公告写清金额、对象、比例、期限等关键要素；“正文摘录”里没有的数字不要写。\n' +
    '- 优先选有正文摘录的公告；只有标题时，正文只写一句标题能确定的事实，不要写“摘录未提供”“以公告原文为准”之类的说明。\n';
  function newsReportPrompt(kind, from, to) {
    if (kind === '日报') return '请根据下面提供的素材，写一份物理AI行业日报（' + to + '）。\n' + fill(DAILY, { day: to }) +
      '【素材】（JSON，只能引用其中的条目，引用时附该条目的“链接”原样）：\n' + JSON.stringify(sources(to, to, true)) + '\n' + RULES;
    const span = from + ' 至 ' + to, w = '本周';
    return '请根据下面提供的素材，写一份物理AI行业' + kind + '（' + span + '）。\n' +
      '【格式】（正式格式稍后补充，暂按以下结构）：\n# 标题\n## ' + w + '要点（3 条，每条一句话）\n## 行业动态（按 产品与技术 / 资本与公司 / 政策与产业 分小节；每段写一件事，段末附来源链接）\n' +
      '## 市场表现（只用素材里的看板行情数据）\n## 接下来关注（素材里的催化日历）\n' +
      '【素材】（JSON，只能引用其中的条目，引用时附该条目的“链接”原样）：\n' + JSON.stringify(sources(from, to)) + '\n' + RULES;
  }

  /* ───────────── Markdown → HTML（先转义，模型输出不信任）─────────────
   * 默认去掉所有链接；日报周报传入 lk（网址 → ok / warn / bad / wait），只有看板素材里的链接渲染成可点的 <a> */
  function mdHtml(src, lk) {
    const unesc = u => u.replace(/&amp;/g, '&');
    const link = (t, u) => {
      const s = lk(unesc(u));
      return s === 'bad' && !ALLOWED.has(unesc(u)) ? t + '<sup class="lk-flag" title="这个链接不在看板素材里，已去掉">未核实</sup>'
        : '<a class="lk-' + s + '" href="' + u + '" target="_blank" rel="noopener noreferrer">' + t + '</a>' + (s === 'bad' ? '<sup class="lk-flag" title="链接打不开">打不开</sup>' : '');
    };
    const inline = s => {
      let h = esc(s).replace(/&lt;br\s*\/?&gt;/gi, ' ').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
      if (lk) return h.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => link(t, u));
      return h.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/[^\s)）]+/g, '');
    };
    const lines = String(src || '').replace(/\r/g, '').split('\n');
    const isTableSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
    const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
    const isBlock = (l, n) => /^\s*►/.test(l) || /^(#{1,6})\s/.test(l) || /^\s*[-*+]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l) || /^>\s?/.test(l) || (/^\s*\|/.test(l) && n != null && isTableSep(n));
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      let m;
      if (!l.trim()) { i++; continue; }
      if ((m = l.match(/^(#{1,6})\s+(.*)/))) { const lv = Math.min(5, m[1].length + 2); out.push('<h' + lv + '>' + inline(m[2].replace(/#+\s*$/, '')) + '</h' + lv + '>'); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
      if (/^\s*►/.test(l)) { out.push('<p class="dp-item">' + inline(l.trim()) + '</p>'); i++; continue; }   /* 日报每条的标题单独一行 */
      if (/^\s*\|/.test(l) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = cells(l); i += 2;
        const body = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) { body.push(cells(lines[i])); i++; }
        out.push('<div class="tbl-wrap"><table class="tbl"><thead><tr>' + head.map(h => '<th scope="col">' + inline(h) + '</th>').join('') + '</tr></thead><tbody>' +
          body.map(r => '<tr>' + head.map((h, k) => '<td>' + inline(r[k] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
        continue;
      }
      if (/^\s*[-*+]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)) {
        const ordered = /^\s*\d+[.)]\s+/.test(l), re = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/;
        const items = [];
        while (i < lines.length && (re.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
          if (re.test(lines[i])) items.push(lines[i].replace(re, '')); else items[items.length - 1] += ' ' + lines[i].trim();
          i++;
        }
        out.push((ordered ? '<ol>' : '<ul>') + items.map(x => '<li>' + inline(x.replace(/^\s*[-*+]\s+/, '')) + '</li>').join('') + (ordered ? '</ol>' : '</ul>'));
        continue;
      }
      if (/^>\s?/.test(l)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) { q.push(lines[i].replace(/^>\s?/, '')); i++; }
        out.push('<blockquote>' + inline(q.join(' ')) + '</blockquote>');
        continue;
      }
      const para = [l];
      i++;
      while (i < lines.length && lines[i].trim() && !isBlock(lines[i], lines[i + 1])) { para.push(lines[i]); i++; }
      out.push('<p>' + inline(para.join(' ')) + '</p>');
    }
    return out.join('');
  }

  /* ───────────── 调用大模型（流式，支持工具调用） ───────────── */
  async function chat(messages, tools, onText, onThink, signal, noThink) {
    const tm = useTeam();
    if (!tm) throw new Error('连不上团队大模型接口');
    const body = { model: team.model, messages: messages, temperature: 0.3, stream: true };
    if (tools && tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
    if (noThink) body.enable_thinking = false;   /* 续写时关掉思考阶段：公网转发单次响应约 60 秒上限，要尽快开始输出 */
    let res;
    try {
      res = await fetch(team.chat, {
        method: 'POST', signal: signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    } catch (e) {
      /* 公网转发约 40 秒内没开始响应会断开：交回去重试 */
      if (e.name !== 'AbortError' && tm && team.cut) return { content: '', calls: [], cut: true };
      throw e;
    }
    if (!res.ok) {
      const t = await res.text();
      let msg = t.slice(0, 200);
      try { const j = JSON.parse(t); msg = (j.error && (j.error.message || j.error.code)) || j.message || msg; } catch (e) { /* 不是 JSON */ }
      throw new Error('接口返回 ' + res.status + '：' + msg);
    }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', content = '', fin = false;
    const calls = [];
    for (;;) {
      let r;
      try { r = await reader.read(); } catch (e) {
        /* 连接中途被断开（公网转发的时长上限）：已有内容就交回去续写，没有内容照常报错 */
        if (e.name !== 'AbortError' && tm && team.cut) return { content: content, calls: calls.filter(Boolean), cut: true };
        throw e;
      }
      if (r.done) {
        /* 流结束但没收到 finish_reason：也是被转发截断了 */
        if (!fin && tm && team.cut) return { content: content, calls: calls.filter(Boolean), cut: true };
        break;
      }
      buf += dec.decode(r.value, { stream: true });
      let k;
      while ((k = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, k).trim();
        buf = buf.slice(k + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let j;
        try { j = JSON.parse(data); } catch (e) { continue; }
        if (j.choices && j.choices[0] && j.choices[0].finish_reason) fin = true;
        const d = j.choices && j.choices[0] && j.choices[0].delta;
        if (!d) continue;
        if (d.reasoning_content) onThink(d.reasoning_content);
        if (d.content) { content += d.content; onText(content); }
        (d.tool_calls || []).forEach(tc => {
          const x = calls[tc.index || 0] = calls[tc.index || 0] || { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) x.id = tc.id;
          if (tc.function) {
            if (tc.function.name && !x.function.name) x.function.name = tc.function.name;
            if (tc.function.arguments) x.function.arguments += tc.function.arguments;
          }
        });
      }
    }
    return { content: content, calls: calls.filter(Boolean) };
  }

  /* ───────────── 页面状态 ───────────── */
  const TYPES = ['深度', '快报', '入池报告', '日报', '周报'];
  const OBJS = { 深度: ['公司', '行业'], 快报: ['公司', '行业'], 入池报告: ['公司'], 日报: [], 周报: [] };
  const FOCUS = { 公司: ['无', '财务', '技术', '近期公告'], 行业: ['无', '技术', '近期事件'] };
  const INDS = [['物理AI', '物理AI（整体）'], ['世界模型', '世界模型'], ['机器人', '机器人']].concat(SEGS.map(s => [s, '产业链 · ' + s]));
  const DESC = {
    深度: '完整的研究报告。公司按估值、财报质量、收入兑现、行业景气、催化与风险五个维度组织；行业按概况、表现与估值、竞争格局、催化、风险组织。选了突出重点时，该部分放在最前面并展开最多。',
    快报: '600 字以内的要点速览：一句话结论 + 3–5 条关键事实 + 风险提示。',
    入池报告: '对照看板的入池标准（业务相关性、收入占比、上市时间、流动性、研报覆盖）逐项列出是否符合，附当前分层、估值财务速览和待核实事项。',
    日报: '分海外行业要闻、国内行业要闻（各至少 3 条）和池内公司当日公告（2–3 条）；内容只来自新闻和公司公告，不引用券商研报，重新撰写，每条附来源链接，生成后自动校验链接能否打开。',
    周报: '按团队周报模板生成 Word + 文字图片底稿 + 数据底稿。每周五收盘后自动更新第 3 部分行情数据（申万计算机）并给出 3 个专题候选；选定专题后，模型检索公开资料，撰写专题上下篇、投资建议和本周观点，每段正文都对应底稿里的“链接 + 原文截图”；第 4、5 部分汇总本周日报的公告和新闻。只在内网生成和下载。'
  };
  const newsDays = () => Array.from(new Set(L.news.map(n => n.t.slice(0, 10)))).sort().reverse();
  const defCo = Math.max(0, findCo('宇树科技'));
  const st = { type: '深度', obj: '公司', co: defCo, ind: '物理AI', focus: { 公司: '无', 行业: '无' }, ev: null, day: newsDays()[0] || L.asOf,
    running: false, ctrl: null, log: [], md: '', err: '', meta: '', think: false, links: null,
    phase: '', reach: 0, t0: 0, thinkText: '', thinkOpen: null };
  let root = null;
  const cacheAll = () => store.get(CACHE_KEY, {});
  const isNews = t => t === '日报' || t === '周报';
  /* 当前选择归一化：对象、突出重点、关联事件、时间范围 */
  function spec() {
    const t = st.type, os = OBJS[t], o = os.length ? (os.indexOf(st.obj) > -1 ? st.obj : os[0]) : '';
    const f = t === '深度' && o ? st.focus[o] : '无';
    const ev = t === '快报' && o === '公司' && st.ev != null && L.cells[st.ev] && L.cells[st.ev][st.co] ? st.ev : null;
    const to = st.day, from = t === '周报' ? shiftDay(to, -6) : to;
    const p = L.pool[st.co];
    const label = o === '公司' ? p.n + '（' + p.c + '）' : o === '行业' ? indLabel(st.ind) : (t === '日报' ? to : from + ' 至 ' + to);
    return { t: t, o: o, f: f, ev: ev, from: from, to: to, label: label };
  }
  const curKey = s => [s.t, s.o, s.o === '公司' ? L.pool[st.co].c : s.o === '行业' ? st.ind : '', s.f, s.ev != null ? L.events[s.ev].name : '', isNews(s.t) ? s.from + '~' + s.to : '', L.asOf].join('|');
  function context(s) {
    return '深度分析 · ' + s.t + (s.o ? ' · ' + s.o : '') + ' · ' + s.label + (s.f !== '无' ? ' · 突出' + s.f : '') + (s.ev != null ? ' · 关联事件 ' + L.events[s.ev].name : '');
  }
  function userPrompt(s) {
    if (s.t === '深度') return s.o === '公司' ? deepCompanyPrompt(st.co, s.f) : deepIndustryPrompt(st.ind, s.f);
    if (s.t === '快报') return s.o === '公司' ? quickCompanyPrompt(st.co, s.ev) : quickIndustryPrompt(st.ind);
    if (s.t === '入池报告') return poolPrompt(st.co);
    return newsReportPrompt(s.t, s.from, s.to);
  }
  /* 日报周报不给工具：素材（含看板行情）已在提示词里，避免模型去查研报分类等二手观点，也省掉多轮调用 */
  const toolsFor = s => (isNews(s.t) ? null : TOOLS);

  /* ───────────── 来源链接：只认看板素材里的链接，再由内网服务器逐个检查能否打开 ───────────── */
  const ALLOWED = new Set([].concat(L.news.map(n => n.url), NOTICES().map(x => x.url), ANNC().map(x => x.url), L.events.map(e => e.url), (L.evx || []).map(e => e.url)).filter(Boolean));
  function linksIn(md) {
    const out = [];
    String(md || '').replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => { if (out.indexOf(u) < 0) out.push(u); return m; });
    return out;
  }
  async function checkLinks(key) {
    const us = linksIn(st.md);
    st.links = us.map(u => (ALLOWED.has(u) ? { u: u, s: 'wait', why: '检查中…' } : { u: u, s: 'bad', why: '不在看板素材里，可能是模型编造的，已去掉链接' }));
    drawOut();
    const good = us.filter(u => ALLOWED.has(u));
    if (good.length) {
      if (!team) st.links.forEach(x => { if (x.s === 'wait') { x.s = 'warn'; x.why = '来自看板素材；这里连不上内网服务器，未能检查能否打开'; } });
      else {
        try {
          const j = {};
          for (let i = 0; i < good.length; i += 20) {   /* 公网转发每次最多查 20 个 */
            const r = await fetch(team.link, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urls: good.slice(i, i + 20) }) });
            if (r.ok) Object.assign(j, await r.json());
          }
          st.links.forEach(x => {
            const v = j[x.u];
            if (x.s !== 'wait') return;
            if (!v) { x.s = 'warn'; x.why = '未能检查'; return; }
            x.s = v.ok ? 'ok' : v.maybe ? 'warn' : 'bad';
            x.why = v.ok ? '可以打开' : v.maybe ? '网站拒绝自动访问（' + v.status + '），请在浏览器里点开确认' : '打不开（' + v.status + '）';
          });
        } catch (e) { st.links.forEach(x => { if (x.s === 'wait') { x.s = 'warn'; x.why = '检查失败，请手动点开确认'; } }); }
      }
    }
    const all = cacheAll();
    if (all[key]) { all[key].links = st.links; store.set(CACHE_KEY, all); }
    drawOut();
  }
  const linkState = u => { const x = (st.links || []).find(y => y.u === u); return x ? x.s : ALLOWED.has(u) ? 'wait' : 'bad'; };

  async function generate() {
    if (st.running) return;
    if (!useTeam()) {
      st.err = team === null ? '正在检测团队接口，请稍候再点。' : '连不上大模型转发服务：内网请用 http://172.18.2.2:8765 打开；在公网（GitHub Pages）上，转发服务的地址在国内网络可能无法访问，可换内网地址或稍后再试。';
      draw(); return;
    }
    const s = spec();
    if (isNews(s.t) && !L.news.some(n => n.t.slice(0, 10) >= s.from && n.t.slice(0, 10) <= s.to)) { st.err = s.label + ' 没有入选新闻，换一个日期。'; draw(); return; }
    st.running = true; st.err = ''; st.md = ''; st.log = []; st.think = false; st.meta = ''; st.links = null;
    st.phase = 'req'; st.reach = 0; st.t0 = Date.now(); st.thinkText = ''; st.thinkOpen = null;
    st.ctrl = new AbortController();
    const key = curKey(s), up = userPrompt(s), tools = toolsFor(s);
    const messages = [{ role: 'system', content: systemPrompt(context(s), isNews(s.t)) }, { role: 'user', content: up }];
    draw();
    let pending = false;
    const paint = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; drawOut(); }); } };
    const onText = t => { st.md = t; st.think = false; st.phase = 'write'; paint(); };
    const onThink = t => { st.think = true; st.phase = 'think'; if (t) st.thinkText = (st.thinkText + t).slice(-20000); paint(); };
    try {
      let final = '';
      let prefix = '', more = 0, retry = 0;
      for (let round = 0; round < 6; round++) {
        const last = round === 5;
        const r = await chat(messages, last || prefix ? null : tools, prefix ? t => onText(prefix + t) : onText, onThink, st.ctrl.signal, !!prefix || retry >= 2);
        if (r.cut) {
          /* 思考或工具调用阶段被断开：整轮重来（第二次重试起关掉思考）；正文被断开：把已写部分交给模型，让它从断点接着写 */
          if (r.calls.length || !r.content) { if (++retry > 3) throw new Error('连接多次中断，请稍后重试'); round--; continue; }
          if (++more > 12) { final = prefix + r.content; break; }
          prefix += r.content;
          messages.push({ role: 'assistant', content: r.content });
          messages.push({ role: 'user', content: '上一条回答因网络中断停在了这里。请从中断处直接接着写，第一个字紧接上文最后一个字，不要重复已写内容，不要加任何说明。' });
          round--; continue;
        }
        if (prefix) { final = prefix + r.content; break; }
        if (r.calls.length && !last) {
          messages.push({ role: 'assistant', content: r.content || '', tool_calls: r.calls });
          r.calls.forEach(c => {
            let a = {};
            try { a = JSON.parse(c.function.arguments || '{}'); } catch (e) { /* 参数不是 JSON */ }
            st.log.push(toolLabel(c.function.name, a));
            st.phase = 'tools';
            messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(runTool(c.function.name, a)) });
          });
          st.md = '';
          drawOut();
          continue;
        }
        final = r.content;
        break;
      }
      st.md = final;
      st.meta = new Date().toLocaleString('zh-CN', { hour12: false }) + ' · ' + team.model + '（' + team.via + '）';
      if (final) {
        const all = cacheAll();
        all[key] = { md: final, meta: st.meta, log: st.log, sp: { type: s.t, obj: s.o, co: s.o === '公司' ? L.pool[st.co].c : '', ind: st.ind, focus: s.f, ev: s.ev != null ? L.events[s.ev].name : '', day: st.day, label: s.label, at: Date.now() } };
        const keys = Object.keys(all);
        if (keys.length > 30) keys.slice(0, keys.length - 30).forEach(k => delete all[k]);
        store.set(CACHE_KEY, all);
      } else st.err = '模型没有返回内容。';
    } catch (e) {
      st.err = e.name === 'AbortError' ? '已停止。' : (e.message || String(e)) + (/Failed to fetch|NetworkError/.test(e.message || '') ? '（网络不通或接口地址不对）' : '');
    }
    st.running = false; st.ctrl = null;
    st.phase = st.md && isNews(s.t) && !st.err ? 'check' : '';
    draw();
    if (st.phase === 'check') { await checkLinks(key); st.phase = ''; draw(); }
  }
  function loadCached() {
    const c = cacheAll()[curKey(spec())];
    st.md = c ? c.md : ''; st.meta = c ? c.meta + ' · 已保存的结果' : ''; st.log = c ? c.log || [] : []; st.links = c ? c.links || null : null; st.err = '';
  }
  function download() {
    const s = spec();
    const name = s.t + '-' + s.label.replace(/（.*?）/g, '') + (s.f !== '无' ? '-' + s.f : '') + '-' + L.asOf + '.md';
    const blob = new Blob([st.md + '\n\n---\n本文由大模型根据物理AI行业看板数据生成（' + st.meta + '），仅为信息整理，不构成投资建议。\n'], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ───────────── 渲染 ───────────── */
  /* 布局：左栏选报告类型 + 本机已保存的报告；右栏是当前类型的参数、生成过程（步骤、思考、正文实时输出）和结果 */
  const TYPE_META = {
    深度: ['完整研究报告', '公司 / 行业 · 可选突出重点', '网页 · Markdown'],
    快报: ['600 字要点速览', '公司 / 行业 · 可关联事件', '网页 · Markdown'],
    入池报告: ['对照入池标准逐项核对', '公司', '网页 · Markdown'],
    日报: ['当日海外 / 国内要闻 + 公司公告', '每条附来源，自动校验链接', '网页 · Markdown'],
    周报: ['团队周报模板全套', 'Word + 文字图片底稿 + 数据底稿', '内网生成 · 下载']
  };
  const coOptions = sel => ['A股', '港股', '美股'].map(m => '<optgroup label="' + m + '">' +
    L.pool.map((p, i) => (p.m === m ? '<option value="' + i + '"' + (i === sel ? ' selected' : '') + '>' + esc(p.n) + '　' + esc(p.c) + (p.control ? '（对照组）' : '') + '</option>' : '')).join('') + '</optgroup>').join('');
  const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const nfmt = n => n.toLocaleString('en-US');
  const zhLen = t => String(t || '').replace(/\s|[#*>\-|()[\]]/g, '').length;
  /* 步骤条：steps = [[key, 名称]]，cur = 当前 key，reached = 已经走到过的最远位置 */
  function stepsHtml(names, cur, reached, failed) {
    return '<ol class="dp-steps">' + names.map((n, k) => {
      const cls = k === cur ? (failed ? 'is-err' : 'is-on') : k <= reached ? 'is-done' : '';
      return '<li class="' + cls + '"><i aria-hidden="true">' + (k < cur || (k <= reached && k !== cur) ? '✓' : k + 1) + '</i><span>' + esc(n) + '</span></li>';
    }).join('') + '</ol>';
  }
  const RUN_STEPS = s => isNews(s.t) ? [['req', '整理当日素材'], ['think', '分析与构思'], ['write', '撰写日报'], ['check', '校验来源链接']]
    : [['req', '连接模型'], ['tools', '查询看板数据'], ['think', '分析与构思'], ['write', '撰写' + (s.t === '入池报告' ? '入池报告' : s.t === '快报' ? '快报' : '报告')]];

  function drawRail() {
    const box = $('#dp-rail', root);
    if (!box) return;
    const all = cacheAll();
    const recent = Object.keys(all).filter(k => all[k].sp).map(k => Object.assign({ k: k }, all[k])).sort((a, b) => b.sp.at - a.sp.at).slice(0, 8);
    box.innerHTML = '<div class="dp-rail-h">报告类型</div><div class="dp-types" role="group" aria-label="报告类型">' + TYPES.map(t =>
      '<button type="button" class="dp-type" data-type="' + t + '" aria-pressed="' + (st.type === t) + '"' + (st.running && st.type !== t ? ' disabled' : '') + '>' +
      '<b>' + t + '</b><span>' + esc(TYPE_META[t][0]) + '</span><em>' + esc(TYPE_META[t][2]) + '</em></button>').join('') + '</div>' +
      (recent.length ? '<div class="dp-rail-h">本机已保存</div><ul class="dp-recent">' + recent.map(r =>
        '<li><button type="button" data-recent="' + esc(r.k) + '"' + (st.running ? ' disabled' : '') + '><b>' + esc(r.sp.type) + '</b><span>' + esc(r.sp.label) + '</span><em>' + esc(String(r.meta || '').split(' · ')[0]) + '</em></button></li>').join('') + '</ul>' : '');
  }
  function drawPick() {
    const box = $('#dp-pick', root), s = spec();
    const grp = (l, h) => '<div class="f-group"><span class="f-label">' + l + '</span>' + h + '</div>';
    let h = '<div class="dp-head"><h3>' + esc(s.t) + '<span class="tag">' + esc(TYPE_META[s.t][2]) + '</span></h3><p class="dp-desc">' + esc(DESC[s.t]) + '</p></div>';
    if (s.t === '周报') { box.innerHTML = h; return; }
    h += '<div class="filters dp-form-row">';
    if (OBJS[s.t].length > 1) h += grp('对象', seg('dpObj', OBJS[s.t], s.o, '对象'));
    if (s.o === '公司') h += '<label class="f-group"><span class="f-label">公司</span><select class="dp-sel" id="dp-co"' + (st.running ? ' disabled' : '') + '>' + coOptions(st.co) + '</select></label>';
    if (s.o === '行业') h += '<label class="f-group"><span class="f-label">行业</span><select class="dp-sel" id="dp-ind"' + (st.running ? ' disabled' : '') + '>' + INDS.map(x => '<option value="' + x[0] + '"' + (x[0] === st.ind ? ' selected' : '') + '>' + esc(x[1]) + '</option>').join('') + '</select></label>';
    if (s.t === '深度') h += grp('突出重点', seg('dpFocus', FOCUS[s.o], s.f, '突出重点'));
    if (s.t === '日报') h += '<label class="f-group"><span class="f-label">日期</span><select class="dp-sel" id="dp-day"' + (st.running ? ' disabled' : '') + '>' +
      newsDays().map(d => '<option value="' + d + '"' + (d === st.day ? ' selected' : '') + '>' + d + '</option>').join('') + '</select></label>';
    if (s.ev != null) h += '<span class="chip dp-ev">关联事件：' + esc(L.events[s.ev].name) + ' <button type="button" class="btn-link" data-dp="unev" aria-label="取消关联事件">×</button></span>';
    h += '<div class="f-group dp-go">' + (st.running ? '<button type="button" class="btn-more" data-dp="stop">停止</button>' : '<button type="button" class="btn-primary" data-dp="go">' + (st.md ? '重新生成' : '生成报告') + '</button>') + '</div></div>';
    box.innerHTML = h;
  }
  /* 生成过程：步骤条 + 用时 / 字数 + 实时思考过程 */
  function runHtml(s) {
    const names = RUN_STEPS(s), keys = names.map(x => x[0]);
    const cur = Math.max(0, keys.indexOf(st.phase));
    st.reach = Math.max(st.reach || 0, cur);
    const n = zhLen(st.md);
    const meter = '<div class="dp-meter"><span class="dp-clock" data-t0="' + st.t0 + '">' + mmss(Date.now() - st.t0) + '</span>' +
      (st.log.length ? '<span>已查询 ' + st.log.length + ' 项数据</span>' : '') + (n ? '<span>已写 ' + nfmt(n) + ' 字</span>' : '') +
      '<span class="dp-pulse">' + esc({ req: isNews(s.t) ? '素材已放进提示词，等待模型响应…' : '等待模型响应…', tools: '模型正在查询看板数据…', think: '模型正在思考，下面是实时思考过程', write: '正在撰写，正文实时显示在下面', check: '正在逐个检查来源链接能否打开…' }[st.phase] || '') + '</span></div>';
    return '<div class="dp-run">' + stepsHtml(names.map(x => x[1]), cur, st.reach) + meter + '</div>';
  }
  function thinkHtml() {
    if (!st.thinkText) return '';
    const open = st.thinkOpen != null ? st.thinkOpen : st.phase === 'think';
    return '<details class="dp-think" data-think' + (open ? ' open' : '') + '><summary>思考过程<span class="muted">　' + nfmt(st.thinkText.length) + ' 字' + (st.phase === 'think' ? '，实时' : '') + '</span></summary><pre>' + esc(st.thinkText.slice(-3000)) + '</pre></details>';
  }
  function drawOut() {
    const box = $('#dp-out', root);
    if (!box) return;
    if (st.type === '周报') return drawWeekly(box);
    const s = spec(), withLinks = isNews(s.t);
    const busy = st.running || st.phase === 'check';
    const log = st.log.length ? '<div class="dp-log">已查询：' + st.log.map(x => '<span class="chip">' + esc(x) + '</span>').join('') + '</div>' : '';
    const err = st.err ? '<p class="dp-err">' + esc(st.err) + '</p>' : '';
    const body = st.md ? '<article class="dp-md' + (st.running ? ' is-live' : '') + '">' + mdHtml(st.md, withLinks ? linkState : null) + '</article>'
      : (!busy && !st.err ? '<div class="dp-empty"><b>还没有生成</b><span>选好参数后点“生成报告”。生成时这里实时显示进度、模型的思考过程和正在写的正文；结果保存在这台电脑的浏览器里，左栏“本机已保存”可以随时打开。</span></div>' : '');
    const lk = withLinks && st.links && !st.running ? (() => {
      const n = k => st.links.filter(x => x.s === k).length;
      return '<div class="dp-links"><div class="block-h">来源链接校验<span class="muted">　共 ' + st.links.length + ' 个：可打开 ' + n('ok') + '，需手动确认 ' + n('warn') + '，有问题 ' + n('bad') + (n('wait') ? '，检查中 ' + n('wait') : '') + '</span></div>' +
        (st.links.length ? '<ul>' + st.links.map(x => '<li class="lk-' + x.s + '"><i aria-hidden="true">' + ({ ok: '✓', warn: '!', bad: '✕', wait: '…' }[x.s]) + '</i>' +
          (x.s === 'bad' && !ALLOWED.has(x.u) ? '<span class="lk-u">' + esc(x.u) + '</span>' : '<a href="' + esc(x.u) + '" target="_blank" rel="noopener noreferrer">' + esc(x.u) + '</a>') +
          '<span class="muted">' + esc(x.why) + '</span></li>').join('') + '</ul>' : '<p class="note">正文里没有来源链接，不符合日报的要求，建议重新生成。</p>') + '</div>';
    })() : '';
    const tail = st.md && !st.running ? '<div class="dp-tail"><span class="muted">' + esc(st.meta) + (zhLen(st.md) ? ' · ' + nfmt(zhLen(st.md)) + ' 字' : '') + '</span><button type="button" class="btn-more" data-dp="dl">下载 Markdown</button></div>' +
      '<p class="note">由大模型根据看板数据生成，仅为信息整理，可能有错漏，引用前请核对；不构成投资建议。</p>' : '';
    const pre = box.querySelector('.dp-think pre'), keep = pre && pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
    box.innerHTML = (busy ? runHtml(s) : '') + err + log + thinkHtml() + body + lk + tail;
    const np = box.querySelector('.dp-think pre');
    if (np && (keep || !pre)) np.scrollTop = np.scrollHeight;   /* 思考过程跟着滚到底，用户往上翻时不打扰 */
  }
  function draw() { if (!root) return; drawRail(); drawPick(); drawOut(); }
  /* 每秒刷新用时（不重绘整块，避免打断阅读和选择） */
  setInterval(() => { if (!root) return; root.querySelectorAll('.dp-clock[data-t0]').forEach(x => { x.textContent = mmss(Date.now() - +x.dataset.t0); }); }, 1000);

  /* ───────────── 周报：内网服务器生成 Word 和两份底稿，这里选专题、看实时进度、下载 ───────────── */
  const wk = { list: null, err: '', sel: null, pick: 0, custom: '', timer: 0, busy: false, live: null, thinkOpen: null };
  const WK_RUN = ['propose', 'write'];
  async function wkLoad() {
    try {
      const r = await fetch('/api/weekly', { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      wk.list = await r.json(); wk.err = '';
      if (!wk.sel || !wk.list.some(w => w.date === wk.sel)) wk.sel = wk.list.length ? wk.list[0].date : null;
    } catch (e) { wk.list = null; wk.err = 'off'; }
    clearTimeout(wk.timer);
    const run = wk.list && wk.list.find(w => w.running);
    if (run) { wk.sel = run.date; wkPoll(); } else wk.live = null;
    if (st.type === '周报') drawOut();
  }
  /* 任务运行时每 2 秒取一次进度、日志和模型正在写的内容，只重绘实时区域 */
  async function wkPoll() {
    clearTimeout(wk.timer);
    if (st.type !== '周报' || !wk.sel) return;
    try {
      const r = await fetch('/api/weekly/live?d=' + wk.sel, { cache: 'no-store' });
      wk.live = await r.json();
    } catch (e) { /* 下次再试 */ }
    const stg = wk.live && wk.live.status && wk.live.status.stage;
    if (wk.live && !WK_RUN.includes(stg)) { wk.live = null; return wkLoad(); }
    const box = $('#wk-live', root);
    if (box) wkLiveDraw(box); else drawOut();
    wk.timer = setTimeout(wkPoll, 2000);
  }
  function lastFri() {
    const d = new Date(), w = d.getDay(), back = w === 6 ? 1 : w === 0 ? 2 : 0;   /* 与 weekly_theme.py 一致：工作日取当天，周末取周五 */
    d.setDate(d.getDate() - back);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  /* 主题候选的日期：本周已有目录（行情脚本按本周最后一个交易日命名）就用它 */
  function wkDate() {
    const d0 = lastFri(), t = new Date(d0), mon = new Date(t); mon.setDate(t.getDate() - ((t.getDay() + 6) % 7));
    const m = mon.toISOString().slice(0, 10), have = (wk.list || []).map(w => w.date).filter(x => x >= m && x <= d0).sort();
    return have.length ? have[have.length - 1] : d0;
  }
  async function wkRun(body) {
    wk.busy = true; drawOut();
    try {
      const r = await fetch('/api/weekly/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) alert(j.error || '提交失败');
    } catch (e) { alert('提交失败：' + e.message); }
    wk.busy = false; wk.thinkOpen = null;
    wkLoad();
  }
  /* 模型输出的是 JSON：边写边把标题、导语、要点和段落抽出来，按文章样子显示 */
  function draftHtml(text) {
    /* 专题正文用逐行格式（标题：/导语：/## 小节/要点：/段落[引用]：/图[编号｜来源]：），候选、提纲等用 JSON */
    if (!/^\s*(```(json)?\s*)?[{\[]/.test(text)) {
      const ls = String(text).split('\n'), n = ls.length;
      return ls.map((l, k) => {
        l = l.trim(); if (!l) return '';
        const caret = k === n - 1 ? '<span class="dp-caret"></span>' : '';
        let m;
        if ((m = l.match(/^标题\s*[：:]\s*(.*)/))) return '<h4>' + esc(m[1]) + caret + '</h4>';
        if ((m = l.match(/^导语\s*[：:]\s*(.*)/))) return '<p><b>' + esc(m[1]) + '</b>' + caret + '</p>';
        if (/^#/.test(l)) return '<h5>' + esc(l.replace(/^#+\s*/, '')) + caret + '</h5>';
        if ((m = l.match(/^要点\s*[：:]\s*(.*)/))) return '<p><b>' + esc(m[1]) + '</b>' + caret + '</p>';
        if (/^图/.test(l)) return '<p class="dp-fig">［图］' + esc(l.replace(/[\[［][^\]］]*[\]］]\s*[：:]?/g, '').replace(/^图\s*/, '').replace(/‖/g, ' ／ ')) + caret + '</p>';
        if ((m = l.match(/^段落\s*[\[［]([^\]］]*)[\]］]?\s*[：:]?\s*(.*)/))) return '<p>' + esc(m[2]) + ' <sup class="muted">' + esc(m[1].trim().split(/\s+/).length + ' 处引用') + '</sup>' + caret + '</p>';
        return '<p>' + esc(l) + caret + '</p>';
      }).join('');
    }
    const out = [], re = /"(type|title|lead|text|head|why|s21|s22|invest_text)"\s*:\s*"((?:[^"\\]|\\.)*)("?)/g;
    let m, type = '';
    const dec = s => { try { return JSON.parse('"' + s.replace(/\\$/, '') + '"'); } catch (e) { return s; } };
    while ((m = re.exec(text))) {
      const k = m[1], v = dec(m[2]), open = !m[3];
      if (k === 'type') { type = v; continue; }
      const caret = open ? '<span class="dp-caret"></span>' : '';
      if (k === 'title') out.push(type === 'figure' ? '<p class="dp-fig">［图］' + esc(v) + caret + '</p>' : /^\d\.\d\.\d/.test(v) ? '<h5>' + esc(v) + caret + '</h5>' : '<h4>' + esc(v) + caret + '</h4>');
      else if (k === 'lead' || k === 'head' || (k === 'text' && type === 'point')) out.push('<p><b>' + esc(v) + '</b>' + caret + '</p>');
      else if (k === 's21' || k === 's22') out.push('<p class="muted">' + (k === 's21' ? '上篇：' : '下篇：') + esc(v) + caret + '</p>');
      else out.push('<p>' + esc(v) + caret + '</p>');
      if (k === 'text') type = '';
    }
    return out.join('');
  }
  function wkLiveDraw(box) {
    const lv = wk.live || {}, s = lv.status || {}, steps = s.steps || [];
    const t0 = s.t0 ? new Date(s.t0.replace(' ', 'T')).getTime() : 0;
    const pre = box.querySelector('.dp-think pre'), keepT = pre && pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
    const con = box.querySelector('.dp-console'), keepC = !con || con.scrollHeight - con.scrollTop - con.clientHeight < 40;
    const L0 = lv.live && (!lv.live.done || Date.now() / 1000 - lv.live.t < 30) ? lv.live : null;
    const streams = L0 ? (L0.streams && L0.streams.length ? L0.streams : [L0]).filter(x => x.think || x.text) : [];
    const words = x => zhLen(draftHtml(x.text || '').replace(/<[^>]+>/g, ''));
    let h = '<div class="dp-run">' + (steps.length ? stepsHtml(steps, Math.min(s.step || 0, steps.length - 1), s.step || 0) : '') +
      '<div class="dp-meter">' + (t0 ? '<span class="dp-clock" data-t0="' + t0 + '">' + mmss(Date.now() - t0) + '</span>' : '') +
      streams.filter(x => x.text).map(x => '<span>' + esc(x.tag || '') + ' 已写 ' + nfmt(words(x)) + ' 字</span>').join('') +
      '<span class="dp-pulse">' + esc(s.msg || '进行中') + '</span></div></div>';
    if (lv.log && lv.log.length) h += '<details class="dp-logbox" open><summary>运行日志</summary><pre class="dp-console">' + esc(lv.log.slice(-14).join('\n')) + '</pre></details>';
    if (streams.length) {
      h += '<div class="dp-streams' + (streams.length > 1 ? ' is-multi' : '') + '">' + streams.map((x, k) => {
        const open = wk.thinkOpen != null ? wk.thinkOpen : !x.text;
        return '<div class="dp-draft"><div class="block-h">' + (x.done ? '已完成' : x.text ? '正在撰写' : '正在构思') + (x.tag ? '：' + esc(x.tag) : '') +
          (x.done ? '' : '<span class="dp-pulse"></span>') + '</div>' +
          (x.think ? '<details class="dp-think" data-wkthink' + (open ? ' open' : '') + '><summary>思考过程<span class="muted">　' + nfmt(x.think.length) + ' 字</span></summary><pre data-k="' + k + '">' + esc(x.think.slice(-3000)) + '</pre></details>' : '') +
          (x.text ? '<article class="dp-md' + (x.done ? '' : ' is-live') + '">' + draftHtml(x.text) + '</article>' : '') + '</div>';
      }).join('') + '</div><p class="note">模型输出实时显示；引用编号和原文截图在写完后自动整理进底稿。</p>';
    }
    box.innerHTML = h;
    if (keepT || !pre) box.querySelectorAll('.dp-think pre, .dp-streams .dp-md.is-live').forEach(x => { x.scrollTop = x.scrollHeight; });   /* 跟着最新输出滚动 */
    const nc = box.querySelector('.dp-console'); if (nc && keepC) nc.scrollTop = nc.scrollHeight;
  }
  const FILE_META = f => /数据底稿/.test(f) ? ['XLSX', '数据底稿', '第 3 部分行情数据，Excel 原生图表'] : /底稿/.test(f) ? ['XLSX', '文字图片底稿', '专题上下篇引用的公开资料，按引用顺序“链接 + 原文截图”；另附本周日报截图'] : ['DOCX', 'Word 周报', '团队模板：封面、目录、正文 1–7 部分'];
  const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  function drawWeekly(box) {
    if (wk.err === 'off') {
      box.innerHTML = '<div class="dp-empty"><b>周报只在内网生成和下载</b><span>Word 和底稿含第三方网页截图，不放到公网。请用 http://172.18.2.2:8765/#deep 打开。</span></div>';
      return;
    }
    if (!wk.list) { box.innerHTML = '<p class="dp-status">正在读取周报状态…</p>'; wkLoad(); return; }
    const w = wk.list.find(x => x.date === wk.sel);
    const running = wk.list.some(x => x.running);
    const st0 = (w && w.status) || {};
    const sec = (no, title, body, extra) => '<section class="wk-sec"><div class="wk-sec-h"><i>' + no + '</i><b>' + title + '</b>' + (extra || '') + '</div>' + body + '</section>';
    let h = '<div class="filters dp-form-row">';
    if (wk.list.length) h += '<label class="f-group"><span class="f-label">周</span><select class="dp-sel" id="wk-sel">' +
      wk.list.map(x => '<option value="' + x.date + '"' + (x.date === wk.sel ? ' selected' : '') + '>' + (x.week && x.week.length ? x.week[0].slice(5) + ' 至 ' + x.week[x.week.length - 1].slice(5) : x.date) + (x.running ? '（进行中）' : '') + '</option>').join('') + '</select></label>';
    h += '</div>';
    // 1 行情与素材
    h += sec('1', '本周行情与素材', w && w.market && w.market.length ? '<div class="wk-market">' + w.market.map(t => '<p>' + esc(t) + '</p>').join('') + '</div>'
      : '<p class="note">每周五 16:30 收盘数据更新后，自动生成第 3 部分行情图表和数据底稿；第 4、5 部分取本周每天的日报存档。</p>');
    // 2 专题
    const themes = w ? w.themes : [];
    const pBtn = '<button type="button" class="btn-link" data-wk="propose"' + (running || wk.busy ? ' disabled' : '') + '>' + (themes.length ? '重新生成候选' : '现在生成候选') + '</button>';
    let tb = '';
    if (themes.length) {
      tb = '<div class="wk-themes">' + themes.map((t, i) => '<label class="wk-theme' + (wk.pick === i + 1 ? ' on' : '') + '"><input type="radio" name="wk-pick" value="' + (i + 1) + '"' + (wk.pick === i + 1 ? ' checked' : '') + (running ? ' disabled' : '') + '>' +
        '<b>' + esc(t.title) + '</b><span>' + esc(t.why) + '</span><span class="muted">上篇：' + esc(String(t.s21).replace(/^\s*2\.1[\s:：、]*/, '')) + '<br>下篇：' + esc(String(t.s22).replace(/^\s*2\.2[\s:：、]*/, '')) + '</span>' +
        (t.stocks && t.stocks.length ? '<span class="wk-stocks">' + t.stocks.map(x => '<em>' + esc(x) + '</em>').join('') + '</span>' : '') + '</label>').join('') +
        '<label class="wk-theme wk-custom' + (wk.pick === -1 ? ' on' : '') + '"><input type="radio" name="wk-pick" value="-1"' + (wk.pick === -1 ? ' checked' : '') + (running ? ' disabled' : '') + '><b>自定义专题</b>' +
        '<span class="muted">输入题目，模型拟定提纲和检索词后照常撰写</span><input type="text" class="dp-sel" id="wk-custom" maxlength="40" placeholder="例如：具身智能数据，采集训练两端发力" value="' + esc(wk.custom) + '"></label></div>';
    } else tb = '<p class="note">' + (running && st0.stage === 'propose' ? '模型正在根据本周日报、新闻和公告提出 3 个专题候选…' : '还没有专题候选。每周五收盘后自动生成，也可以点右侧按钮现在生成。') + '</p>';
    h += sec('2', '选择本周专题', tb, pBtn);
    // 3 生成与下载
    let gb = '<div class="filters"><div class="f-group"><button type="button" class="btn-primary" data-wk="write"' + (running || wk.busy || !wk.pick || !themes.length ? ' disabled' : '') + '>' + (w && w.files.some(f => /docx$/.test(f.name)) ? '按所选专题重新生成' : '按所选专题生成周报') + '</button></div>' +
      '<span class="muted dp-span">约 5–8 分钟：检索公开资料 → 撰写专题上下篇 → 提炼本周观点 → 截取原文证据 → 整理底稿 → 生成 Word</span></div>';
    if (running) gb += '<div id="wk-live" class="wk-live"></div>';
    else if (st0.stage === 'error') gb += '<p class="dp-err">' + esc(st0.msg || '出错') + '<span class="muted">　' + esc(st0.t || '') + '</span></p>';
    else if (st0.stage === 'done') gb += '<p class="dp-ok">✓ ' + esc(st0.msg) + (st0.theme ? '：' + esc(st0.theme) : '') + '<span class="muted">　' + esc(st0.t || '') + '</span></p>';
    if (w && w.files.length) gb += '<ul class="wk-files">' + w.files.map(f => { const m = FILE_META(f.name); return '<li><i class="wk-ext wk-' + m[0].toLowerCase() + '">' + m[0] + '</i>' +
      '<div><a href="/api/weekly/file?d=' + w.date + '&f=' + encodeURIComponent(f.name) + '">' + esc(m[1]) + '</a><span class="muted">' + esc(f.name) + ' · ' + kb(f.size) + ' · ' + esc(f.t) + '</span><span>' + esc(m[2]) + '</span></div>' +
      '<a class="btn-more" href="/api/weekly/file?d=' + w.date + '&f=' + encodeURIComponent(f.name) + '">下载</a></li>'; }).join('') + '</ul>';
    h += sec('3', '生成与下载', gb);
    box.innerHTML = h;
    const lb = $('#wk-live', root);
    if (lb) { if (wk.live) wkLiveDraw(lb); else lb.innerHTML = '<p class="dp-status">正在读取进度…</p>'; }
  }

  function render(el) {
    root = el;
    loadCached();
    el.innerHTML = pageHead('03', '深度分析', '用看板数据写研究报告', '深度、快报、入池报告在浏览器里由模型查询看板数据后撰写，过程实时显示；日报只用当日新闻和公告并校验链接；周报在内网服务器上按团队模板生成 Word 和两份底稿。只整理事实，不给买卖建议。') +
      '<div class="grid">' +
      card({ no: '3.1', title: '生成报告', sub: '左侧选报告类型，右侧设置参数并生成；生成时实时显示进度、思考过程和正文', body: '<div class="dp-shell"><aside class="dp-rail" id="dp-rail"></aside><div class="dp-work"><div id="dp-pick"></div><div id="dp-out" class="dp-out" aria-live="polite"></div></div></div>' }) +
      '</div>';
    draw();
    if (team === null) detectTeam();
    el.addEventListener('input', e => { if (e.target.id === 'wk-custom') wk.custom = e.target.value; });
    /* 只记用户手动展开 / 收起（重绘时插入 <details open> 也会触发 toggle 事件，不能用它） */
    el.addEventListener('click', e => {
      const sm = e.target.closest('summary');
      const d = sm && sm.parentElement;
      if (!d) return;
      if (d.matches('[data-think]')) st.thinkOpen = !d.open;
      if (d.matches('[data-wkthink]')) wk.thinkOpen = !d.open;
    }, true);
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.id === 'dp-co') { st.co = +t.value; st.ev = null; }
      else if (t.id === 'dp-ind') st.ind = t.value;
      else if (t.id === 'dp-day') st.day = t.value;
      else if (t.id === 'wk-sel') { wk.sel = t.value; wk.pick = 0; return drawOut(); }
      else if (t.name === 'wk-pick') { wk.pick = +t.value; if (wk.pick === -1) setTimeout(() => { const c = $('#wk-custom', root); if (c) c.focus(); }); return drawOut(); }
      else return;
      if (!st.running) { loadCached(); draw(); }
    });
    el.addEventListener('click', e => {
      const ty = e.target.closest('[data-type]');
      if (ty) {
        if (st.running || ty.disabled) return;
        st.type = ty.dataset.type; st.thinkText = ''; st.thinkOpen = null;
        loadCached(); draw();
        if (st.type === '周报') wkLoad();
        return;
      }
      const rc = e.target.closest('[data-recent]');
      if (rc) {
        if (st.running) return;
        const c = cacheAll()[rc.dataset.recent];
        if (!c || !c.sp) return;
        const p = c.sp;
        st.type = p.type; st.obj = p.obj || st.obj; st.ind = p.ind || st.ind; st.day = p.day || st.day;
        if (p.co) { const i = L.pool.findIndex(x => x.c === p.co); if (i >= 0) st.co = i; }
        if (p.obj && p.focus) st.focus[p.obj] = p.focus;
        st.ev = p.ev ? (i => (i >= 0 ? i : null))(L.events.findIndex(x => x.name === p.ev)) : null;
        st.thinkText = ''; loadCached();
        if (!st.md) { st.md = c.md; st.meta = c.meta + ' · 已保存的结果（看板数据已更新）'; st.log = c.log || []; st.links = c.links || null; }
        draw(); return;
      }
      const sb = e.target.closest('[data-seg="dpObj"] .seg-b, [data-seg="dpFocus"] .seg-b');
      if (sb) {
        e.stopPropagation();
        if (st.running) return;
        const g = sb.parentElement.dataset.seg, v = sb.dataset.v;
        if (g === 'dpObj') st.obj = v; else st.focus[spec().o] = v;
        loadCached(); draw(); return;
      }
      const wb = e.target.closest('[data-wk]');
      if (wb && !wb.disabled) {
        if (wb.dataset.wk === 'propose') wkRun({ mode: 'propose', date: wkDate() });
        else if (wk.pick === -1 && !wk.custom.trim()) alert('请输入自定义专题');
        else wkRun(wk.pick === -1 ? { mode: 'write', date: wk.sel, custom: wk.custom.trim() } : { mode: 'write', date: wk.sel, pick: wk.pick });
        return;
      }
      const b = e.target.closest('[data-dp]');
      if (!b) return;
      const k = b.dataset.dp;
      if (k === 'go') generate();
      else if (k === 'stop' && st.ctrl) st.ctrl.abort();
      else if (k === 'dl') download();
      else if (k === 'unev' && !st.running) { st.ev = null; loadCached(); draw(); }
    });
  }
  /* 从其他页面跳转过来：{kind:'company', i} → 深度 · 公司；{kind:'event', e, i} → 快报 · 公司（关联该事件） */
  function open(t) {
    if (st.running) return;
    st.obj = '公司'; st.co = t.i;
    if (t.kind === 'company') { st.type = '深度'; st.ev = null; } else { st.type = '快报'; st.ev = t.e; }
    loadCached();
    draw();
  }
  /* 方法页展示用：以默认公司填好数据的各类提示词 */
  function prompts() {
    const e = L.events.findIndex((x, k) => L.cells[k][defCo]);
    const to = newsDays()[0] || L.asOf;
    return {
      system: SYSTEM.replace('{linkRule}', '{来源规则：深度 / 快报 / 入池报告用 ①，日报 / 周报用 ②}\n'),
      list: [
        ['来源规则 ①（深度 / 快报 / 入池报告）', LINK_NO], ['来源规则 ②（日报 / 周报）', LINK_SRC],
        ['深度 · 公司（突出重点：无）', deepCompanyPrompt(defCo, '无')],
        ['深度 · 公司 · 突出重点的附加段', Object.keys(FOCUS_CO).map(k => k + '：' + FOCUS_CO[k]).join('')],
        ['深度 · 行业（物理AI 整体）', deepIndustryPrompt('物理AI', '无')],
        ['深度 · 行业 · 突出重点的附加段', Object.keys(FOCUS_IND).map(k => k + '：' + FOCUS_IND[k]).join('')],
        ['快报 · 公司', quickCompanyPrompt(defCo, null)], ['快报 · 公司（关联事件，从事件矩阵进入）', e < 0 ? '' : quickCompanyPrompt(defCo, e)],
        ['快报 · 行业', quickIndustryPrompt('物理AI')], ['入池报告', poolPrompt(defCo)],
        ['日报（素材 JSON 截断展示）', newsReportPrompt('日报', to, to).slice(0, 1500) + '…'],
        ['周报', '周报由内网服务器的 pipeline/weekly_theme.py 生成（专题候选、专题上下篇撰写、原文截图与底稿），提示词见该脚本。']
      ],
      tools: TOOLS.map(t => t.function.name + '：' + t.function.description)
    };
  }
  return { render: render, open: open, prompts: prompts, findCo: findCo };
};
