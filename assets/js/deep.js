/* 物理AI行业看板 · 深度分析
 * 默认用团队接口：在内网地址打开时，请求发给看板服务器的 /api/llm，由服务器带上团队的百炼密钥转发（密钥不下发到浏览器）。
 * 连不上团队接口时（例如 GitHub Pages），改用自己的 API key，浏览器直接调用 OpenAI 兼容接口。
 * 提示词分两层：系统提示词（五维投研框架 + 硬性规则，所有分析共用）+ 用户提示词（公司深度分析 / 事件反应分析两份）。
 * 模型可调用的“工具”是对看板数据（window.LIVE）的本地查询，不访问外部数据源。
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
  const DEFAULT = { base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', key: '', use: 'team' };
  let cfg = Object.assign({}, DEFAULT, store.get(CFG_KEY, {}));
  /* 团队接口：null = 还在检测，false = 连不上，{model} = 可用 */
  let team = null;
  const useTeam = () => cfg.use !== 'own' && !!team;
  async function detectTeam() {
    if (location.protocol === 'file:') team = false;
    else {
      try {
        const r = await fetch('api/llm', { cache: 'no-store' });
        const j = r.ok && /json/.test(r.headers.get('content-type') || '') ? await r.json() : null;
        team = j && j.ok ? { model: j.model } : false;
      } catch (e) { team = false; }
    }
    if (root) { drawCfg(); if (st.err && /API key/.test(st.err)) { st.err = ''; drawOut(); } }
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
  const TOOLS = [
    { type: 'function', function: { name: 'query_company', description: '查询看板标的池里一家公司的全部数据：估值、财务、物理AI业务纯度、所属指数表现、历史事件后的反应、近 7 天相关新闻。也可用来查同业公司做对比。', parameters: { type: 'object', properties: { name: { type: 'string', description: '公司名或代码，如 宇树科技、688017、NVDA、02432' } }, required: ['name'] } } },
    { type: 'function', function: { name: 'query_index', description: '查询看板的一个指数：点位与涨跌、估值位置、全部成分的涨跌和估值。用于判断板块强弱和同业对比。', parameters: { type: 'object', properties: { theme: { type: 'string', enum: ['世界模型', '物理AI', '机器人'] }, market: { type: 'string', enum: ['A股', '港股', '美股', '全球'] } }, required: ['theme', 'market'] } } },
    { type: 'function', function: { name: 'query_event_type', description: '查询历史同类事件发生后，各市场物理AI指数成分的平均超额收益和逐次结果。', parameters: { type: 'object', properties: { type: { type: 'string', description: '事件类型，如 模型发布、车端量产或推送、行业大会、融资并购' }, origin: { type: 'string', enum: ['国内', '海外'] } } } } },
    { type: 'function', function: { name: 'search_news', description: '按关键词检索看板近 7 天入选的行业新闻和催化日历。', parameters: { type: 'object', properties: { keyword: { type: 'string' } }, required: ['keyword'] } } }
  ];
  function runTool(name, a) {
    a = a || {};
    if (name === 'query_company') { const i = findCo(a.name); return i < 0 ? { 错误: '标的池里没有“' + a.name + '”。看板只覆盖研报提及的物理AI相关公司，共 ' + L.pool.length + ' 只。' } : company(i); }
    if (name === 'query_index') return indexInfo(a.theme, a.market);
    if (name === 'query_event_type') return eventType(a.type, a.origin);
    if (name === 'search_news') return searchNews(a.keyword);
    return { 错误: '没有这个工具' };
  }
  const toolLabel = (name, a) => ({ query_company: '公司数据', query_index: '指数', query_event_type: '历史同类事件', search_news: '新闻检索' }[name] || name) + '：' + Object.values(a || {}).join(' ');

  /* ───────────── 提示词 ───────────── */
  const SYSTEM = '你是「物理AI行业看板」里的投研助理。你可以调用工具查询看板里的客观数据来支撑回答：\n' +
    'query_company（公司名或代码，返回该公司的估值、财务、物理AI业务纯度、所属指数表现、历史事件后的反应、近 7 天相关新闻）；\n' +
    'query_index（主题 世界模型 / 物理AI / 机器人 + 市场 A股 / 港股 / 美股，返回指数表现、估值位置和全部成分）；\n' +
    'query_event_type（事件类型 + 国内 / 海外，返回历史同类事件后各市场的平均超额收益和逐次结果）；\n' +
    'search_news（关键词，检索近 7 天入选新闻和催化日历）。\n' +
    '看板数据范围：候选池 {poolN} 只（中证官方主题指数成分、券商研报点名公司和对照组，分为核心指数成分与观察池），行情截至 {asOf}，估值与财务来自 iFinD，新闻只有近 7 天。' +
    '工具查不到的数据（如资金流向、融资融券、股东户数、公告与研报原文；港股美股的现金流和负债）一律写“看板暂无该数据”，不要补全或编造。\n' +
    '硬性规则（务必遵守）：\n' +
    '- 只做信息整理、数据解读与多视角分析；不推荐任何具体买卖、不预测涨跌与价位、不给买卖时机、不承诺收益、不打分排名。\n' +
    '- 需要数据时先调工具拿客观数据，再基于数据回答；不要编造数字。\n' +
    '- 涉及个股时用工具查到的真实数据；讲清多空两面与风险，让用户自己判断。\n' +
    '- 不输出任何网址或超链接。\n' +
    '- 用简洁中文回答。\n' +
    '【投研分析框架】当用户要你分析公司、给判断或下结论时，按下面五个维度依次组织分析，每维用一两句讲清数据事实与相对位置，最后只做客观归纳、不给买卖结论：\n' +
    '1. 估值：PE / PS 的绝对水平 + 近三年市销率分位（高 / 中 / 低位）+ 与所属指数成分中位数对比 + 机构一致预期的前向估值。\n' +
    '2. 财报质量：营收与归母净利增速是否匹配 + 毛利率与单季毛利率趋势 + 经营现金流含金量 + 合同负债（在手订单的替代指标）与存货 + 资产负债率 + 研发投入强度；数据缺失时直接说明。\n' +
    '3. 收入兑现：物理AI相关分部收入占比与纯度档位，区分“已有收入兑现”和“主要是概念”；港股、美股没有分部数据时说明。\n' +
    '4. 行业景气：所属指数与产业链环节 + 指数近期强弱 + 该公司在指数内的相对排名 + 相关事件后板块的历史反应。\n' +
    '5. 事件催化与风险：近期新闻 + 催化日历 + 历史事件后的反应，客观分列「催化」与「风险」两栏。\n' +
    '输出组织（像专业研报那样排版，但只陈述客观事实、不做任何买卖 / 评级 / 目标价建议）：\n' +
    '- 结论先行：开头一句话客观概括当前基本面 / 估值 / 收入兑现处于什么状态，再附「关键数据速览」。\n' +
    '- 每个维度用「**加粗小标题** + 一小段展开」，别堆流水账数字。\n' +
    '- 有对比就上小表格（如估值 vs 指数中位数、财报同比）。\n' +
    '- 末尾分列「关键观察」与「风险点」两栏。\n' +
    '（简单的事实性问题直接答，不必套用整个框架。）\n' +
    '当前页面上下文：{context}';
  const RULES = '个股层面只陈述已经发生的客观数据与事实，方向与强弱判断做到板块层面为止：\n' +
    '不预测个股涨跌、不给个股参与倾向、不推荐任何标的、不构成投资建议。\n' +
    '输出用纯 Markdown（不要在表格或正文里使用 <br> 等 HTML 标签）。';
  const fill = (tpl, o) => tpl.replace(/\{(\w+)\}/g, (m, k) => (o[k] == null ? m : o[k]));
  const amt = (v, cur) => (v == null ? '—' : v + ' 亿' + (cur && cur !== '人民币' ? cur : '元'));

  function systemPrompt(context) { return fill(SYSTEM, { poolN: L.pool.length, asOf: L.asOf, context: context }); }
  function companyPrompt(i) {
    const p = L.pool[i], v = valRow(p), f = finRow(p), u = purRow(p);
    const mem = p.themes.map(t => member(p, t)).find(Boolean);
    const pur = u ? (u.share != null ? u.share.toFixed(1) + '%（纯度 ' + u.tier + ' 档）' : ({ none: '分部中没有可识别的相关业务（1 档）', clarified: '公司已公告澄清无相关收入（0 档）' }[u.status] || '暂无法识别'))
      : (p.m === 'A股' ? '（暂缺，需要自查）' : '（港股、美股暂无分部数据）');
    return L.asOf + '（行情截至该日）' + p.m + '「' + p.n + '（' + p.c + '）」在看板里的客观数据：\n' +
      '指数分层：' + ({ core: '核心指数成分', watch: '观察池', control: '对照组' }[p.tier] || '—') + '（' + (p.control ? p.note : p.why) + '）；所属指数 ' + (p.themes.join('、') || '无') + '，产业链环节 ' + (p.l || '—') + '，研报分类：' + (p.control ? p.note : p.cats.join('；')) + '；\n' +
      '最新一日涨跌 ' + (p.last ? pp(p.last.chg) : '—') + '，近一月 ' + (mem ? pp(mem.m1) : '—') + '，年初至今 ' + (mem ? pp(mem.ytd) : '—') + '；\n' +
      (v ? '总市值 ' + amt(v.cap, v.cur) + '，采用的倍数 ' + (v.main || '—') + ' ' + (v.mainV == null ? '—' : v.mainV) + '，近三年市销率分位 ' + (v.pct == null ? '—' : Math.round(v.pct)) + '；\n' : '估值：（暂缺）；\n') +
      (f ? '最新报告期（' + f.period + '）营业收入 ' + amt(f.rev, f.cur) + '（同比 ' + pp(f.revYoy) + '），归母净利润 ' + amt(f.np, f.cur) + '，毛利率 ' + (f.gm == null ? '—' : f.gm.toFixed(1) + '%') + '；\n' : '财务：（暂缺）；\n') +
      '物理AI相关收入占比：' + pur + '。\n' +
      '请深入分析这家公司在物理AI产业中的位置与基本面：\n' +
      '1. 先调用工具查询这家公司的完整数据和所属指数，说清物理AI业务对公司收入的实际贡献（已有收入兑现 / 主要是概念），以及估值处在什么位置；\n' +
      '2. 就**它所在的指数和产业链环节整体**说清景气强弱与所处阶段（情绪驱动 / 有订单或业绩支撑），并给出依据 —— 只讲板块层面，不要由此推断这家公司接下来会怎样；\n' +
      '3. 客观列出值得注意的点（估值分位、纯度档位、近期事件后的反应、看板缺失的数据）。\n' + RULES;
  }
  function eventPrompt(e, i) {
    const ev = L.events[e], p = L.pool[i], c = L.cells[e][i];
    const t = L.types.find(x => x.kind === 'type' && x.type === ev.type && x.origin === ev.origin);
    const self = t && t.evs.some(x => x.name === ev.name) ? '（含本次）' : '';
    const hist = !t ? '（暂无）' : (t.n >= 5
      ? t.n + ' 次，A 股物理AI指数成分次日平均超额 ' + pp(t.markets['A股'].d1) + '，美股 ' + pp(t.markets['美股'].d1) + '，港股 ' + pp(t.markets['港股'].d1)
      : t.n + ' 次，逐次 A 股成分次日平均超额：' + t.evs.map(x => x.name + ' ' + pp(x.a1)).join('；')) + self;
    return ev.origin + '事件「' + ev.name + '」（' + ev.d + '，' + ev.type + '）发生后，' + p.m + '「' + p.n + '（' + p.c + '）」的客观数据：\n' +
      '按 ' + c.t0 + ' 计，当日涨跌 ' + pp(c.raw) + '，1D 超额 ' + pp(c.d1) + '、5D 超额 ' + pp(c.d5) + '、20D 超额 ' + pp(c.d20) + '（基准 ' + ((L.bench[p.m] || {}).name || '—') + '），' +
      '当日成交量为前 20 日均量的 ' + (c.vol == null ? '—' : c.vol + ' 倍') + (c.flag ? '，当日' + c.flag : '') + '；\n' +
      '历史同类' + ev.origin + '事件：' + hist + '。\n' +
      '请深入分析这只股票对这次事件的反应：\n' +
      '1. 先调用工具查询这家公司的数据和相关新闻，结合事件本身，说清这次反应最可能的驱动（事件直接受益 / 题材联动 / 资金面）；\n' +
      '2. 就**这类事件对物理AI板块整体**说清影响强度与持续性（情绪性的一日行情 / 有产业逻辑支撑），引用历史同类事件的统计作依据 —— 只讲板块层面，不要由此推断这只个股接下来会怎样；\n' +
      '3. 客观列出值得注意的点（反应是否延续到 20D、成交是否放大、是否一字板、与同指数其他成分的对比）。\n' + RULES;
  }

  /* ───────────── Markdown → HTML（先转义，模型输出不信任；去掉链接） ───────────── */
  function mdHtml(src) {
    const inline = s => esc(s).replace(/&lt;br\s*\/?&gt;/gi, ' ')
      .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/[^\s)）]+/g, '');
    const lines = String(src || '').replace(/\r/g, '').split('\n');
    const isTableSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
    const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
    const isBlock = (l, n) => /^(#{1,6})\s/.test(l) || /^\s*[-*+]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l) || /^>\s?/.test(l) || (/^\s*\|/.test(l) && n != null && isTableSep(n));
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      let m;
      if (!l.trim()) { i++; continue; }
      if ((m = l.match(/^(#{1,6})\s+(.*)/))) { const lv = Math.min(5, m[1].length + 2); out.push('<h' + lv + '>' + inline(m[2].replace(/#+\s*$/, '')) + '</h' + lv + '>'); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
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
  async function chat(messages, useTools, onText, onThink, signal) {
    const tm = useTeam();
    const body = { model: tm ? team.model : cfg.model, messages: messages, temperature: 0.3, stream: true };
    if (useTools) { body.tools = TOOLS; body.tool_choice = 'auto'; }
    const res = await fetch(tm ? 'api/llm/chat/completions' : cfg.base.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', signal: signal,
      headers: tm ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const t = await res.text();
      let msg = t.slice(0, 200);
      try { const j = JSON.parse(t); msg = (j.error && (j.error.message || j.error.code)) || j.message || msg; } catch (e) { /* 不是 JSON */ }
      throw new Error('接口返回 ' + res.status + '：' + msg);
    }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', content = '';
    const calls = [];
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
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
        const d = j.choices && j.choices[0] && j.choices[0].delta;
        if (!d) continue;
        if (d.reasoning_content) onThink();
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
  const defCo = Math.max(0, findCo('宇树科技'));
  const st = { mode: '公司', co: defCo, ev: Math.max(0, L.events.length - 1), evCo: defCo, running: false, ctrl: null, log: [], md: '', err: '', meta: '', think: false, prompt: '' };
  let root = null;
  const cacheAll = () => store.get(CACHE_KEY, {});
  const curKey = () => (st.mode === '公司' ? 'co|' + L.pool[st.co].c : 'ev|' + L.events[st.ev].name + '|' + L.pool[st.evCo].c) + '|' + L.asOf;
  const cellOk = () => !!(L.cells[st.ev] && L.cells[st.ev][st.evCo]);

  function context() {
    return st.mode === '公司'
      ? '深度分析 · 公司深度分析 ' + L.pool[st.co].n + '（' + L.pool[st.co].c + '）'
      : '深度分析 · 事件反应分析 ' + L.events[st.ev].name + ' × ' + L.pool[st.evCo].n + '（' + L.pool[st.evCo].c + '）';
  }
  function userPrompt() { return st.mode === '公司' ? companyPrompt(st.co) : eventPrompt(st.ev, st.evCo); }

  async function generate() {
    if (st.running) return;
    if (!useTeam() && !cfg.key) {
      st.err = team === null ? '正在检测团队接口，请稍候再点。' : (cfg.use === 'own' || team === false ? '这里连不上团队接口（只在内网地址 http://172.18.2.2:8765 可用），' : '') + '请在下方“接口设置”里填写自己的 API key 并保存。';
      draw(); return;
    }
    if (st.mode === '事件' && !cellOk()) { st.err = '这只标的在该事件时未上市或上市不足 20 个交易日，没有反应数据。'; draw(); return; }
    st.running = true; st.err = ''; st.md = ''; st.log = []; st.think = false; st.meta = '';
    st.ctrl = new AbortController();
    const key = curKey(), ctx = context(), up = userPrompt();
    st.prompt = up;
    const messages = [{ role: 'system', content: systemPrompt(ctx) }, { role: 'user', content: up }];
    draw();
    let pending = false;
    const onText = t => { st.md = t; st.think = false; if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; drawOut(); }); } };
    const onThink = () => { if (!st.think) { st.think = true; drawOut(); } };
    try {
      let final = '';
      for (let round = 0; round < 6; round++) {
        const last = round === 5;
        const r = await chat(messages, !last, onText, onThink, st.ctrl.signal);
        if (r.calls.length && !last) {
          messages.push({ role: 'assistant', content: r.content || '', tool_calls: r.calls });
          r.calls.forEach(c => {
            let a = {};
            try { a = JSON.parse(c.function.arguments || '{}'); } catch (e) { /* 参数不是 JSON */ }
            st.log.push(toolLabel(c.function.name, a));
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
      st.meta = new Date().toLocaleString('zh-CN', { hour12: false }) + ' · ' + (useTeam() ? team.model + '（团队接口）' : cfg.model);
      if (final) {
        const all = cacheAll();
        all[key] = { md: final, meta: st.meta, log: st.log, prompt: up };
        const keys = Object.keys(all);
        if (keys.length > 30) keys.slice(0, keys.length - 30).forEach(k => delete all[k]);
        store.set(CACHE_KEY, all);
      } else st.err = '模型没有返回内容。';
    } catch (e) {
      st.err = e.name === 'AbortError' ? '已停止。' : (e.message || String(e)) + (/Failed to fetch|NetworkError/.test(e.message || '') ? '（网络不通或接口地址不对）' : '');
    }
    st.running = false; st.ctrl = null;
    draw();
  }
  function loadCached() {
    const c = cacheAll()[curKey()];
    st.md = c ? c.md : ''; st.meta = c ? c.meta + ' · 已保存的结果' : ''; st.log = c ? c.log || [] : []; st.prompt = c ? c.prompt || '' : ''; st.err = '';
  }
  function download() {
    const p = st.mode === '公司' ? L.pool[st.co] : L.pool[st.evCo];
    const name = (st.mode === '公司' ? p.n + '-公司深度分析' : p.n + '-' + L.events[st.ev].name + '-事件反应分析') + '-' + L.asOf + '.md';
    const blob = new Blob([st.md + '\n\n---\n本文由大模型根据物理AI行业看板数据生成（' + st.meta + '），仅为信息整理，不构成投资建议。\n'], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ───────────── 渲染 ───────────── */
  const coOptions = sel => ['A股', '港股', '美股'].map(m => '<optgroup label="' + m + '">' +
    L.pool.map((p, i) => (p.m === m ? '<option value="' + i + '"' + (i === sel ? ' selected' : '') + '>' + esc(p.n) + '　' + esc(p.c) + (p.control ? '（对照组）' : '') + '</option>' : '')).join('') + '</optgroup>').join('');
  function drawPick() {
    const box = $('#dp-pick', root);
    box.innerHTML = '<div class="filters"><div class="f-group"><span class="f-label">分析类型</span>' + seg('dpMode', ['公司', '事件'], st.mode, '分析类型') + '</div>' +
      (st.mode === '公司'
        ? '<label class="f-group"><span class="f-label">公司</span><select class="dp-sel" id="dp-co">' + coOptions(st.co) + '</select></label>'
        : '<label class="f-group"><span class="f-label">事件</span><select class="dp-sel" id="dp-ev">' + L.events.map((e, k) => '<option value="' + k + '"' + (k === st.ev ? ' selected' : '') + '>' + esc(e.d + ' ' + e.origin + ' · ' + e.name) + '</option>').join('') + '</select></label>' +
          '<label class="f-group"><span class="f-label">标的</span><select class="dp-sel" id="dp-evco">' + coOptions(st.evCo) + '</select></label>') +
      '<div class="f-group">' + (st.running ? '<button type="button" class="btn-more" data-dp="stop">停止</button>' : '<button type="button" class="btn-primary" data-dp="go">' + (st.md ? '重新生成' : '生成分析') + '</button>') + '</div></div>' +
      (st.mode === '事件' && !cellOk() ? '<p class="note">这只标的在该事件时未上市或上市不足 20 个交易日，没有反应数据，请换一只。</p>' : '');
  }
  function drawOut() {
    const box = $('#dp-out', root);
    if (!box) return;
    const log = st.log.length ? '<div class="dp-log">已查询看板数据：' + st.log.map(x => '<span class="chip">' + esc(x) + '</span>').join('') + '</div>' : '';
    const status = st.running ? '<p class="dp-status">' + (st.think ? '模型思考中…' : st.md ? '生成中…' : st.log.length ? '正在根据查到的数据组织分析…' : '正在请求模型…') + '</p>' : '';
    const err = st.err ? '<p class="dp-err">' + esc(st.err) + '</p>' : '';
    const body = st.md ? '<article class="dp-md">' + mdHtml(st.md) + '</article>'
      : (!st.running && !st.err ? '<p class="note">选择分析类型和对象后点“生成分析”。生成的结果会保存在这台电脑的浏览器里，下次打开同一对象直接显示。</p>' : '');
    const tail = st.md && !st.running ? '<div class="dp-tail"><span class="muted">' + esc(st.meta) + '</span><button type="button" class="btn-more" data-dp="dl">下载 Markdown</button></div>' +
      '<p class="note">由大模型根据看板数据生成，仅为信息整理，可能有错漏，引用前请核对；不构成投资建议。</p>' : '';
    const prompt = st.prompt || (!st.running ? userPrompt() : '');
    box.innerHTML = log + status + err + body + tail +
      (prompt && (st.mode === '公司' || cellOk()) ? '<details class="dp-prompt"><summary>查看发送给模型的提示词</summary><pre>' + esc(prompt) + '</pre></details>' : '');
  }
  function drawCfg() {
    const box = $('#dp-cfg', root); if (!box) return;
    const teamTxt = team === null ? '正在检测…' : team ? '可用 · ' + esc(team.model) : '这里连不上（只在内网地址 http://172.18.2.2:8765 可用）';
    const own = cfg.use === 'own' || team === false;
    box.innerHTML = '<div class="dp-use">' +
      '<label><input type="radio" name="dp-use" value="team"' + (!own ? ' checked' : '') + (team === false ? ' disabled' : '') + '> 团队接口（默认）<span class="muted">　' + teamTxt + '</span></label>' +
      '<label><input type="radio" name="dp-use" value="own"' + (own ? ' checked' : '') + '> 自己的 API key</label></div>' +
      (own ? '<div class="dp-form">' +
        '<label><span class="f-label">接口地址</span><input id="dp-base" type="text" value="' + esc(cfg.base) + '" spellcheck="false"></label>' +
        '<label><span class="f-label">模型</span><input id="dp-model" type="text" value="' + esc(cfg.model) + '" spellcheck="false"></label>' +
        '<label><span class="f-label">API key</span><input id="dp-key" type="password" value="' + esc(cfg.key) + '" placeholder="sk-…" autocomplete="off" spellcheck="false"></label>' +
        '<div class="dp-btns"><button type="button" class="btn-primary" data-dp="save">保存</button><button type="button" class="btn-more" data-dp="clear">清除密钥</button>' +
        '<span class="muted" id="dp-saved">' + (cfg.key ? '已保存密钥（' + esc(cfg.key.slice(0, 5)) + '…' + esc(cfg.key.slice(-4)) + '）' : '尚未填写密钥') + '</span></div></div>' : '') +
      '<ul class="rules"><li>团队接口：请求经看板服务器转发到阿里云百炼，用团队的额度，密钥只在服务器上，浏览器拿不到；全站每小时有调用上限。</li>' +
      '<li>自己的 API key：只保存在这台电脑的浏览器里，只发送给上面填写的接口地址。需要支持工具调用和跨域访问的 OpenAI 兼容接口。公用电脑用完请点“清除密钥”。</li>' +
      '<li>模型只能查询看板里的数据（标的池 ' + L.pool.length + ' 只、近 7 天新闻），没有资金流向、公告原文和研报原文。</li></ul>';
  }
  function draw() { if (!root) return; drawPick(); drawOut(); }

  function render(el) {
    root = el;
    loadCached();
    el.innerHTML = pageHead('03', '深度分析', '把看板数据交给大模型，生成一份公司或事件的深度分析', '模型先查询看板里的估值、财务、业务纯度、指数和事件数据，再按估值、财报、收入兑现、行业景气、催化与风险五个维度组织；只整理事实，不给买卖建议。') +
      '<div class="grid">' +
      card({ no: '3.1', title: '分析对象', sub: '公司深度分析：这家公司在物理AI产业中的位置与基本面；事件反应分析：某只标的对某次事件的反应及驱动', body: '<div id="dp-pick"></div><div id="dp-out" class="dp-out" aria-live="polite"></div>' }) +
      card({ no: '3.2', title: '接口设置', sub: '默认用团队接口，不用填密钥；连不上时可改用自己的 API key', body: '<div id="dp-cfg"></div>' }) +
      '</div>';
    draw(); drawCfg();
    if (team === null) detectTeam();
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.name === 'dp-use') { cfg = Object.assign({}, cfg, { use: t.value }); store.set(CFG_KEY, cfg); drawCfg(); return; }
      if (t.id === 'dp-co') st.co = +t.value;
      else if (t.id === 'dp-ev') st.ev = +t.value;
      else if (t.id === 'dp-evco') st.evCo = +t.value;
      else return;
      if (!st.running) { loadCached(); draw(); }
    });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-dp]');
      const sb = e.target.closest('[data-seg="dpMode"] .seg-b');
      if (sb) { if (!st.running) { st.mode = sb.dataset.v; loadCached(); draw(); } e.stopPropagation(); return; }
      if (!b) return;
      const k = b.dataset.dp;
      if (k === 'go') generate();
      else if (k === 'stop' && st.ctrl) st.ctrl.abort();
      else if (k === 'dl') download();
      else if (k === 'save') {
        cfg = { base: $('#dp-base', el).value.trim() || DEFAULT.base, model: $('#dp-model', el).value.trim() || DEFAULT.model, key: $('#dp-key', el).value.trim(), use: 'own' };
        store.set(CFG_KEY, cfg); drawCfg();
        if (st.err && /API key/.test(st.err)) { st.err = ''; drawOut(); }
      } else if (k === 'clear') { cfg = Object.assign({}, cfg, { key: '' }); store.set(CFG_KEY, cfg); drawCfg(); }
    });
  }
  /* 从其他页面跳转过来：{kind:'company', i} 或 {kind:'event', e, i} */
  function open(t) {
    if (st.running) return;
    if (t.kind === 'company') { st.mode = '公司'; st.co = t.i; } else { st.mode = '事件'; st.ev = t.e; st.evCo = t.i; }
    loadCached();
    draw();
  }
  function prompts() {
    return {
      system: SYSTEM,
      company: companyPrompt(defCo),
      event: (() => { const e = L.events.findIndex((x, k) => L.cells[k][defCo]); return e < 0 ? '' : eventPrompt(e, defCo); })(),
      tools: TOOLS.map(t => t.function.name + '：' + t.function.description)
    };
  }
  return { render: render, open: open, prompts: prompts, findCo: findCo };
};
