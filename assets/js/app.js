/* 物理AI行业看板 · 渲染与交互
 * 结构：工具函数 → 图表基础样式 → 通用组件 → 五个页面 → 路由与事件
 */
(function () {
  'use strict';
  const D = window.DASH;

  /* ───────────── 工具 ───────────── */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sign = (v, d) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d == null ? 1 : d);
  const pct = (v, d) => (v == null ? '—' : sign(v, d) + '%');
  const dir = v => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
  const num = (v, d) => (v == null ? '—' : (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('zh-CN', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }));
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const state = {
    newsTag: '全部', newsMore: false, repMore: false,
    track: '全部', region: '全部', playerMore: false,
    mkt: '全部', layer: '全部',
    win: '1D', cell: { e: 0, s: 0 }, tl: null
  };
  const sorts = { fin: { k: 'rev', d: -1 }, ship: { k: 'units', d: -1 } };
  const on = {};        /* 分段按钮回调 */
  const redraw = {};    /* 表格排序回调 */

  /* ───────────── 图表基础样式 ───────────── */
  const C = {
    ink: '#131c2e', ink2: '#55607a', ink3: '#6b7488', grid: '#e7e9ee', axis: '#c3c8d3', surface: '#ffffff',
    blue: '#2a62b8', blueLight: '#9db8e4', rose: '#c9517a', amber: '#d98600', teal: '#12998a', up: '#c5302b', down: '#14804a'
  };
  const FONT = '"IBM Plex Sans","PingFang SC","HarmonyOS Sans SC","Microsoft YaHei","Noto Sans SC",sans-serif';
  const TXT = { color: C.ink2, fontSize: 12, fontFamily: FONT };
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const charts = {};

  function mk(id, opt) {
    const el = document.getElementById(id);
    if (!el || !window.echarts) return null;
    const c = echarts.getInstanceByDom(el) || echarts.init(el, null, { renderer: 'svg' });
    opt.animation = !reduce; opt.animationDuration = 450; opt.textStyle = { fontFamily: FONT };
    c.setOption(opt, true);
    charts[id] = c;
    return c;
  }
  window.addEventListener('resize', () => Object.keys(charts).forEach(k => charts[k].resize()));

  const catAxis = (data, x) => Object.assign({
    type: 'category', data: data, axisLine: { lineStyle: { color: C.axis } }, axisTick: { show: false }, axisLabel: Object.assign({}, TXT)
  }, x || {});
  const valAxis = x => Object.assign({
    type: 'value', axisLine: { show: false }, axisTick: { show: false },
    splitLine: { lineStyle: { color: C.grid, type: 'solid' } }, axisLabel: Object.assign({}, TXT),
    nameTextStyle: Object.assign({}, TXT)
  }, x || {});
  const tip = x => Object.assign({
    backgroundColor: '#fff', borderColor: 'rgba(19,28,46,.14)', borderWidth: 1, padding: [8, 12],
    textStyle: { color: C.ink, fontSize: 13, fontFamily: FONT },
    extraCssText: 'box-shadow:0 6px 20px rgba(19,28,46,.10);border-radius:8px;'
  }, x || {});
  const axisTip = x => tip(Object.assign({ trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: C.ink3, width: 1, type: 'solid' } } }, x || {}));
  const legend = x => Object.assign({ top: 0, left: 0, itemWidth: 14, itemHeight: 8, itemGap: 16, icon: 'roundRect', textStyle: { color: C.ink2, fontSize: 13, fontFamily: FONT } }, x || {});
  const lineSeries = (name, data, color, x) => Object.assign({
    name: name, type: 'line', data: data, symbol: 'circle', symbolSize: 8, showSymbol: false,
    lineStyle: { width: 2, color: color, join: 'round', cap: 'round' },
    itemStyle: { color: color, borderColor: C.surface, borderWidth: 2 }, emphasis: { focus: 'none' }
  }, x || {});
  const barSeries = (name, data, color, x) => Object.assign({
    name: name, type: 'bar', data: data, barMaxWidth: 24, itemStyle: { color: color, borderRadius: [4, 4, 0, 0] }
  }, x || {});
  const endsOnly = (len, fmt) => ({ show: true, position: 'top', color: C.ink, fontSize: 12, fontFamily: FONT, formatter: p => (p.dataIndex === 0 || p.dataIndex === len - 1 ? fmt(p.value) : '') });

  /* 象限散点：三处复用 */
  function quadScatter(id, o) {
    const many = o.groups.length > 1;
    const top = many ? 34 : 8;
    const lo = o.range[0], hi = o.range[1], step = (hi - lo) / 5, pad = step;
    const inRange = v => (v >= lo && v <= hi ? v : '');
    const series = o.groups.map(g => ({
      name: g.name, type: 'scatter', symbolSize: 13,
      itemStyle: { color: g.color, borderColor: C.surface, borderWidth: 2 },
      data: g.pts.map(p => ({ name: p.n, value: [p.x, p.y], label: { position: p.x > lo + (hi - lo) * 0.8 ? 'left' : 'right' } })),
      label: { show: true, formatter: p => p.name, distance: 5, color: C.ink, fontSize: 12, fontFamily: FONT },
      labelLayout: { hideOverlap: true }, emphasis: { scale: 1.35 }
    }));
    series[0].markLine = {
      silent: true, symbol: 'none', animation: false, label: { show: false },
      lineStyle: { color: C.axis, type: 'solid', width: 1 }, data: [{ xAxis: o.mid[0] }, { yAxis: o.mid[1] }]
    };
    const q = (text, pos) => Object.assign({ type: 'text', z: 0, silent: true, style: { text: text, fill: C.ink3, font: '500 12px ' + FONT } }, pos);
    const ax = name => valAxis({
      name: name, nameLocation: 'middle', min: lo, max: hi, interval: step, splitLine: { show: false },
      axisLine: { show: true, lineStyle: { color: C.axis } }, axisLabel: Object.assign({ formatter: inRange }, TXT)
    });
    mk(id, {
      grid: { left: 62, right: 24, top: top, bottom: 46 },
      legend: many ? legend({ icon: 'circle', itemWidth: 10, itemHeight: 10 }) : undefined,
      tooltip: tip({ trigger: 'item', formatter: p => '<b>' + esc(p.name) + '</b><br>' + esc(o.xName) + '　<b>' + p.value[0] + '</b><br>' + esc(o.yName) + '　<b>' + p.value[1] + '</b>' }),
      xAxis: Object.assign(ax(o.xName), { nameGap: 28 }),
      yAxis: Object.assign(ax(o.yName), { nameGap: 42, min: lo - pad, max: hi + pad }),
      graphic: [
        q(o.corners[0], { left: 72, top: top + 10 }), q(o.corners[1], { right: 34, top: top + 10 }),
        q(o.corners[2], { left: 72, bottom: 58 }), q(o.corners[3], { right: 34, bottom: 58 })
      ],
      series: series
    });
  }

  /* ───────────── 通用组件 ───────────── */
  function pageHead(no, name, q, lede) {
    return '<div class="page-h"><div><p class="page-k"><b>' + no + '</b>' + esc(name) + '</p><h1>' + esc(q) + '</h1></div><p class="page-lede">' + esc(lede) + '</p></div>';
  }
  function card(o) {
    const tag = o.demo === true ? '<span class="tag tag--demo">演示数据</span>'
      : o.demo === 'part' ? '<span class="tag tag--demo">部分演示</span>' : '<span class="tag">公开资料</span>';
    return '<section class="card" style="--span:' + (o.span || 12) + '"' + (o.id ? ' id="' + o.id + '"' : '') + '>' +
      '<header class="card-h"><div><h2>' + (o.no ? '<span class="no">' + o.no + '</span>' : '') + esc(o.title) + '</h2>' +
      (o.sub ? '<p class="sub">' + esc(o.sub) + '</p>' : '') + '</div>' + (o.tools || '') + '</header>' +
      '<div class="card-b">' + o.body + '</div>' +
      '<footer class="card-f"><span class="src">' + (o.src ? '来源：' + esc(o.src) : '') + '</span>' + tag + '</footer></section>';
  }
  function seg(name, opts, cur, label) {
    return '<div class="seg" role="group" aria-label="' + esc(label || name) + '" data-seg="' + name + '">' +
      opts.map(v => '<button type="button" class="seg-b" data-v="' + esc(v) + '" aria-pressed="' + (v === cur) + '">' + esc(v) + '</button>').join('') + '</div>';
  }
  function table(cols, rows, opt) {
    opt = opt || {};
    const st = opt.id ? sorts[opt.id] : null;
    let rs = rows.slice();
    if (st) {
      const c = cols.find(x => x.k === st.k);
      const val = (c && c.val) || (r => r[st.k]);
      rs.sort((a, b) => { const x = val(a), y = val(b); if (x == null) return 1; if (y == null) return -1; return (x > y ? 1 : x < y ? -1 : 0) * st.d; });
    }
    const th = c => {
      const active = st && st.k === c.k;
      const aria = c.sort && st ? ' aria-sort="' + (active ? (st.d > 0 ? 'ascending' : 'descending') : 'none') + '"' : '';
      const inner = c.sort && st
        ? '<button type="button" class="th-sort" data-tbl="' + opt.id + '" data-k="' + c.k + '">' + esc(c.t) + '<span class="arr" aria-hidden="true">' + (active ? (st.d > 0 ? '↑' : '↓') : '↕') + '</span></button>'
        : esc(c.t);
      return '<th scope="col" class="' + (c.num ? 'num' : '') + '"' + (c.w ? ' style="width:' + c.w + '"' : '') + aria + '>' + inner + '</th>';
    };
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + cols.map(th).join('') + '</tr></thead><tbody>' +
      rs.map(r => '<tr>' + cols.map(c => '<td class="' + (c.num ? 'num ' : '') + (c.cls || '') + '">' + (c.f ? c.f(r) : esc(r[c.k])) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }
  function barList(items, o) {
    o = o || {};
    const vals = items.map(i => i.v);
    const maxPos = Math.max.apply(null, [0].concat(vals));
    const maxNeg = Math.max.apply(null, [0].concat(vals.map(v => -v)));
    const span = (maxPos + maxNeg) || 1;
    const zero = maxNeg / span * 100;
    return '<div class="bars" style="--zero:' + zero.toFixed(2) + '%' + (o.nameW ? ';--bar-name:' + o.nameW + 'px' : '') + '">' + items.map(i => {
      const w = Math.abs(i.v) / span * 100;
      const left = i.v >= 0 ? zero : zero - w;
      const cls = o.delta ? (i.v >= 0 ? 'is-up' : 'is-down') : '';
      const val = o.delta ? pct(i.v, o.d) : (o.fmt ? o.fmt(i) : i.v);
      return '<div class="bar-row"><span class="nm" title="' + esc(i.n) + '">' + esc(i.n) + '</span>' +
        '<span class="bar-track"><i class="bar-fill ' + cls + '" style="left:' + left.toFixed(2) + '%;width:' + w.toFixed(2) + '%"></i></span>' +
        '<span class="val ' + (o.delta ? dir(i.v) : '') + '">' + val + '</span></div>';
    }).join('') + '</div>';
  }
  function spark(arr) {
    const w = 72, h = 20, p = 3;
    const mn = Math.min.apply(null, arr), mx = Math.max.apply(null, arr), sp = (mx - mn) || 1;
    const pts = arr.map((v, i) => [p + i * (w - 2 * p) / (arr.length - 1), h - p - (v - mn) / sp * (h - 2 * p)]);
    const last = pts[pts.length - 1];
    return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="近六期走势">' +
      '<polyline fill="none" stroke="' + C.blueLight + '" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" points="' + pts.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ') + '"/>' +
      '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="2.5" fill="' + C.blue + '"/></svg>';
  }
  /* 涨跌色阶：红涨绿跌，中点为中性灰；数值始终写在格子里，不只靠颜色 */
  const UP = ['#fdeceb', '#f8cdc9', '#ef9f99', '#dd625b', '#c5302b'];
  const DOWN = ['#e6f4ec', '#c4e4d1', '#90cba8', '#49a976', '#14804a'];
  function divColor(v, cap) {
    if (Math.abs(v) < 0.5) return { bg: '#f1f2f4', fg: C.ink };
    const i = Math.min(4, Math.floor(Math.abs(v) / cap * 5));
    return { bg: (v > 0 ? UP : DOWN)[i], fg: i >= 3 ? '#fff' : C.ink };
  }
  const SEQ = ['#edf2fa', '#cddbf2', '#a3bde8', '#6f97d8', '#2f5fae'];

  /* ───────────── 0 总览 ───────────── */
  function renderOverview(el) {
    const kpi = k => '<div class="kpi"><div class="kpi-l">' + esc(k.label) + '</div>' +
      '<div class="kpi-v ' + (k.dir || '') + '">' + esc(k.value) + '<small>' + esc(k.unit) + '</small></div>' +
      '<div class="kpi-n">' + esc(k.note) + '</div><div class="kpi-s"><span>来源：' + esc(k.src) + '</span></div></div>';
    const cal = '<ul class="cal">' + D.calendar.map(c => '<li><div class="cal-d">' + esc(c.d) + '<small>' + c.y + '</small></div>' +
      '<div class="cal-t"><span class="tag">' + esc(c.type) + '</span>' + esc(c.title) + '</div></li>').join('') + '</ul>';

    el.innerHTML = pageHead('00', '总览', '行业正在发生什么', '核心指标、最新新闻、券商观点和接下来的催化，一页看完。') +
      '<div class="grid">' +
      '<div class="kpis">' + D.kpis.map(kpi).join('') + '</div>' +
      card({
        span: 8, title: '行业新闻', sub: '2026 年，按时间倒序',
        tools: seg('newsTag', ['全部', '产品', '资本', '市场', '研报', '会议'], state.newsTag, '新闻类别'),
        body: '<ul class="news" id="news"></ul><div class="more-row"><button type="button" class="btn-more" data-more="newsMore"></button></div>',
        src: '公司公告、媒体报道与券商研报'
      }) +
      '<div class="stack" style="--span:4">' +
      card({ title: '催化日历', sub: '未来四个月值得盯的日程', body: cal, demo: true, src: '按公开日程惯例整理' }) +
      card({ title: '一周板块涨跌', sub: '11-23 至 11-27', body: barList(D.weekSectors, { delta: true, nameW: 64 }), demo: true }) +
      '</div>' +
      card({
        span: 12, title: '券商研报', sub: '近半年世界模型与物理AI方向的深度报告，标题链接到原文 PDF',
        body: '<div id="reports"></div><div class="more-row"><button type="button" class="btn-more" data-more="repMore"></button></div>',
        src: '东方财富研报库'
      }) +
      '</div>';
    drawNews(); drawReports();
  }
  function drawNews() {
    const list = D.news.filter(n => state.newsTag === '全部' || n.tag === state.newsTag);
    const shown = state.newsMore ? list : list.slice(0, 10);
    $('#news').innerHTML = shown.map(n => '<li><time datetime="' + n.d + '">' + n.d.slice(5) + '</time><span class="tag">' + esc(n.tag) + '</span><div>' +
      (n.url ? '<a class="news-t" href="' + esc(n.url) + '" target="_blank" rel="noopener">' + esc(n.title) + '</a>' : '<span class="news-t">' + esc(n.title) + '</span>') +
      '<div class="news-m"><span>' + esc(n.src) + '</span>' + n.tk.map(t => '<span class="chip">' + esc(t) + '</span>').join('') + '</div></div></li>').join('');
    const b = $('[data-more="newsMore"]');
    b.hidden = list.length <= 10;
    b.textContent = state.newsMore ? '收起' : '显示全部 ' + list.length + ' 条';
  }
  function drawReports() {
    const rows = state.repMore ? D.reports : D.reports.slice(0, 6);
    $('#reports').innerHTML = table([
      { k: 'd', t: '日期', cls: 'tnum nowrap muted', w: '104px' },
      { k: 'org', t: '机构', cls: 'strong', w: '88px' },
      { k: 'title', t: '标题', f: r => '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title) + '</a>', w: '36%' },
      { k: 'view', t: '核心观点' }
    ], rows);
    $('[data-more="repMore"]').textContent = state.repMore ? '收起' : '显示全部 ' + D.reports.length + ' 篇';
  }
  on.newsTag = () => { state.newsMore = false; drawNews(); };

  /* ───────────── 1 技术演进 ───────────── */
  function renderTech(el) {
    const lanes = ['学术', '产品', '资本'];
    let tl = '<div class="tl-scroll"><div class="tl"><div class="tl-corner"></div>' +
      D.stages.map((s, i) => '<div class="tl-stage' + (i === 4 ? ' is-now' : '') + '"><b>' + esc(s.name) + '</b><span>' + esc(s.time) + '</span></div>').join('');
    lanes.forEach(l => {
      tl += '<div class="tl-lane">' + l + '</div>';
      D.stages.forEach((s, i) => {
        tl += '<div class="tl-cell">' + D.timeline.map((e, idx) => (e.lane === l && e.stage === i)
          ? '<button type="button" class="ev' + (i === 4 ? ' ev--now' : '') + '" data-ev="' + idx + '" aria-pressed="false"><span class="ev-t">' + esc(e.t) + '</span><span class="ev-n">' + esc(e.name) + '</span></button>' : '').join('') + '</div>';
      });
    });
    tl += '</div></div><div class="tl-detail" id="tl-detail" aria-live="polite"></div>';

    const cap = D.capability;
    const multi = [['分辨率', 'res', 'p'], ['帧率', 'fps', ' fps'], ['单次时长', 'dur', ' 秒']].map((m, i) =>
      '<div><div class="multi-h"><b>' + m[0] + '</b><span>' + cap[m[1]][0] + m[2] + ' → ' + cap[m[1]][3] + m[2] + '</span></div><div class="chart" id="cap-' + i + '" style="height:200px"></div></div>').join('');

    const routes = '<div class="routes">' + D.routes.map((r, i) => '<article class="route"><span class="route-i">0' + (i + 1) + '</span><h3>' + esc(r.name) + '</h3><dl>' +
      '<dt>预测对象</dt><dd>' + esc(r.target) + '</dd><dt>代表系统</dt><dd><div class="chips">' + r.sys.map(s => '<span class="chip">' + esc(s) + '</span>').join('') + '</div></dd>' +
      '<dt>特点</dt><dd>' + esc(r.note) + '</dd></dl></article>').join('') + '</div>';

    const maxCons = Math.max.apply(null, D.products.map(p => p.cons || 0));
    const prodTbl = table([
      { k: 'n', t: '产品', cls: 'strong' }, { k: 'org', t: '机构', cls: 'nowrap' }, { k: 't', t: '发布', cls: 'tnum nowrap muted' },
      { k: 'dur', t: '单次时长', cls: 'nowrap' },
      { k: 'cons', t: '一致性时长', cls: 'nowrap', f: r => r.cons == null ? '<span class="muted">不适用</span>' : '<span class="cellbar"><i style="width:' + (r.cons / maxCons * 100).toFixed(0) + '%"></i></span><span class="num">' + r.cons + ' 秒</span>' },
      { k: 'res', t: '分辨率', cls: 'nowrap' }, { k: 'fps', t: '帧率', num: true }, { k: 'act', t: '动作接口' },
      { k: 'rt', t: '实时性', cls: 'nowrap' }, { k: 'open', t: '开放方式', cls: 'nowrap' }
    ], D.products);

    const heat = '<table class="heat"><thead><tr><th></th>' + D.boundDims.map(d => '<th scope="col">' + esc(d) + '</th>').join('') + '</tr></thead><tbody>' +
      D.bounds.map(b => '<tr><th scope="row">' + esc(b.n) + '</th>' + b.s.map((v, i) =>
        '<td style="background:' + SEQ[v - 1] + ';color:' + (v === 5 ? '#fff' : C.ink) + '" title="' + esc(b.n) + ' · ' + esc(D.boundDims[i]) + '：' + v + ' 分">' + v + '</td>').join('') + '</tr>').join('') +
      '</tbody></table><div class="mx-foot"><span class="scale">弱 ' + SEQ.map(c => '<i style="background:' + c + '"></i>').join('') + ' 强</span><span>1–5 分，分数越高代表该项能力越强</span></div>';

    const limits = '<ol class="limits">' + D.limits.map((l, i) => '<li><span class="i">0' + (i + 1) + '</span><div><b>' + esc(l.h) + '</b><p>' + esc(l.p) + '</p></div></li>').join('') + '</ol>';

    const cmp = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">维度</th>' + D.compare.cols.map(c => '<th scope="col">' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' +
      D.compare.rows.map(r => '<tr>' + r.map((c, i) => '<td class="' + (i === 0 ? 'strong' : i === 4 ? '' : 'muted') + '">' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';

    el.innerHTML = pageHead('01', '技术演进', '技术路线如何分化', '从 1990 年的“心理实验”到 2026 年的车端量产：节点、能力曲线、六条路线和各自的边界。') +
      '<div class="grid">' +
      card({ no: '1.1', title: '关键技术节点', sub: '横向是五个阶段，纵向分学术、产品、资本三条线；点击节点看要点',
        tools: '<div class="tl-legend"><span><i></i>2025 年及以前</span><span><i class="now"></i>2026 年</span></div>', body: tl, src: '公开论文、产品发布与产业事件' }) +
      card({ no: '1.2', title: '三条能力曲线', sub: '以 Genie 系列为例：分辨率与时长先行，帧率到 Genie 4 才跟上', body: '<div class="multi">' + multi + '</div>', demo: true, src: '按参考文档口径整理' }) +
      card({ no: '1.3', title: '六条技术路线', sub: '按“预测什么”来分', body: routes, src: '《世界模型信息搜集》表 3' }) +
      card({ no: '1.4', span: 6, title: '模型矩阵', sub: '横轴可交互性，纵轴商业化程度，0–10 分', body: '<div class="chart" id="model-mx" style="height:420px"></div>', demo: true, src: '分析师主观评分' }) +
      card({ no: '1.5', span: 6, title: '能力边界评分', sub: '八个代表系统在五个维度上的强弱', body: heat, demo: true, src: '分析师主观评分' }) +
      card({ no: '1.6', title: '产品参数对比', sub: '生成时长、一致性、分辨率、帧率与动作接口', body: prodTbl, demo: 'part', src: '各公司发布材料；未披露项为演示补全' }) +
      card({ no: '1.7', title: '五个已被公开承认的限制', body: limits, src: '36氪、东吴证券、OpenAI 页面' }) +
      card({ no: '1.8', title: '世界模型与其他 AI 系统的差异', sub: '十个可比维度', body: cmp, src: '《世界模型信息搜集》表 6' }) +
      '</div>';

    const labels = cap.gens.map((g, i) => g + '\n' + cap.dates[i]);
    [['res', 'p'], ['fps', ' fps'], ['dur', ' 秒']].forEach((m, i) => {
      mk('cap-' + i, {
        grid: { left: 44, right: 44, top: 22, bottom: 44 },
        tooltip: axisTip({ valueFormatter: v => v + m[1] }),
        xAxis: catAxis(labels, { axisLabel: Object.assign({ interval: 0, lineHeight: 16 }, TXT) }),
        yAxis: valAxis({ splitNumber: 3 }),
        series: [lineSeries(['分辨率', '帧率', '单次时长'][i], cap[m[0]], C.blue, {
          showSymbol: true, step: false,
          label: { show: true, position: 'top', color: C.ink, fontSize: 12, fontFamily: FONT, formatter: p => (p.dataIndex === 3 ? p.value + m[1] : '') }
        })]
      });
    });
    const gcol = [C.blue, C.amber, C.teal];
    quadScatter('model-mx', {
      groups: D.modelMatrix.map((g, i) => ({ name: g.name, color: gcol[i], pts: g.pts })),
      xName: '可交互性', yName: '商业化程度', range: [0, 10], mid: [5, 5],
      corners: ['已商用 · 交互弱', '已商用 · 可交互', '早期 · 交互弱', '可交互 · 待商用']
    });
    selectEvent(D.timeline.findIndex(e => e.name === 'Genie 4'));
  }
  function selectEvent(idx) {
    state.tl = idx;
    $$('.ev').forEach(b => b.setAttribute('aria-pressed', +b.dataset.ev === idx));
    const e = D.timeline[idx];
    $('#tl-detail').innerHTML = '<span class="dt">' + esc(e.t) + ' · ' + esc(e.lane) + '</span><b>' + esc(e.name) + '</b><p>' + esc(e.desc) + '</p>';
  }

  /* ───────────── 2 企业与产业链 ───────────── */
  function renderChain(el) {
    const veh = '<div class="veh"><div class="veh-row head"><span>企业</span><span>系统</span><div class="steps-h">' + D.vehicleStages.map(s => '<span>' + s + '</span>').join('') + '</div><span>进展</span></div>' +
      D.vehicles.map(v => '<div class="veh-row"><b>' + esc(v.n) + '</b><span>' + esc(v.sys) + '</span>' +
        '<div class="steps" role="img" aria-label="当前阶段：' + D.vehicleStages[v.stage] + '">' + D.vehicleStages.map((s, i) => '<i class="' + (i <= v.stage ? 'on' : '') + '"></i>').join('') + '</div>' +
        '<span class="veh-note">' + esc(v.note) + '</span></div>').join('') + '</div>';

    el.innerHTML = pageHead('02', '企业与产业链', '谁在真做、做到什么程度', '先看玩家和车端量产进度，再顺着产业链六个环节找到对应标的。') +
      '<div class="grid">' +
      card({ no: '2.1', title: '玩家版图', sub: '代表企业的世界模型布局', body: '<div id="players"></div>', demo: 'part', src: '公司发布材料；成立年份等字段待核对' }) +
      card({ no: '2.2', title: '车端量产进度', sub: '世界模型从发布到装车走到了哪一步', body: veh, demo: 'part', src: '公司发布材料；阶段划分为分析师判断' }) +
      card({ no: '2.3', title: '产业链分层', sub: '六个环节的公司数与代表；点击环节可筛选下方标的', body: '<div class="chain" id="chain-flow"></div>', demo: 'part', src: '券商研报的产业链梳理；公司数为演示' }) +
      card({ no: '2.4', id: 'stocks-card', title: '相关标的与关联度', sub: '关联度看主营与物理AI的贴近程度；相关收入看是否已披露', body: '<div id="stocks"></div>', demo: 'part', src: '券商研报；关联度为分析师主观评分' }) +
      '</div>';
    drawPlayers(); drawChain(); drawStocks();
  }
  function drawPlayers() {
    const list = D.players.filter(p => (state.track === '全部' || p.track === state.track) && (state.region === '全部' || p.region === state.region));
    const shown = state.playerMore ? list : list.slice(0, 10);
    $('#players').innerHTML = '<div class="filters">' +
      '<div class="f-group"><span class="f-label">赛道</span>' + seg('track', ['全部', '通用世界模型', '自动驾驶', '具身智能', '3D 内容与游戏', '工业仿真'], state.track, '赛道') + '</div>' +
      '<div class="f-group"><span class="f-label">地区</span>' + seg('region', ['全部', '中国', '美国', '欧洲'], state.region, '地区') + '</div></div>' +
      table([
        { k: 'n', t: '企业', cls: 'strong' }, { k: 'sys', t: '系统' },
        { k: 'track', t: '赛道', f: r => '<span class="tag tag--blue">' + esc(r.track) + '</span>' },
        { k: 'region', t: '地区', cls: 'nowrap' }, { k: 'pos', t: '定位', cls: 'muted' },
        { k: 'list', t: '上市状态', cls: 'nowrap' }, { k: 'y', t: '成立', cls: 'num', num: true }
      ], shown) +
      (list.length > 10 ? '<div class="more-row"><button type="button" class="btn-more" data-more="playerMore">' + (state.playerMore ? '收起' : '显示全部 ' + list.length + ' 家') + '</button></div>' : '') +
      (list.length ? '' : '<p class="note">这个组合下暂无企业。</p>');
  }
  on.track = on.region = () => { state.playerMore = false; drawPlayers(); };
  function drawChain() {
    $('#chain-flow').innerHTML = D.chain.map((l, i) => '<button type="button" class="chain-col" data-layer="' + esc(l.name) + '" aria-pressed="' + (state.layer === l.name) + '">' +
      '<span class="chain-i">0' + (i + 1) + '</span><b>' + esc(l.name) + '</b><span class="chain-n"><strong>' + l.count + '</strong>家</span><p>' + esc(l.desc) + '</p>' +
      '<ul>' + l.reps.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul></button>').join('');
  }
  function drawStocks() {
    const list = D.stocks.filter(s => (state.mkt === '全部' || s.m === state.mkt) && (state.layer === '全部' || s.l === state.layer));
    const rev = r => '<span class="rev ' + (r.rev === '有' ? 'rev--yes' : r.rev === '已澄清无' ? 'rev--no' : '') + '">' + esc(r.rev === '有' ? '已披露' : r.rev) + '</span>';
    $('#stocks').innerHTML = '<div class="filters">' +
      '<div class="f-group"><span class="f-label">市场</span>' + seg('mkt', ['全部', 'A股', '港股', '美股'], state.mkt, '市场') + '</div>' +
      '<div class="f-group"><span class="f-label">环节</span>' + seg('layer', ['全部'].concat(D.chain.map(c => c.name)), state.layer, '产业链环节') + '</div>' +
      '<span class="f-label">共 ' + list.length + ' 只</span></div>' +
      table([
        { k: 'n', t: '标的', cls: 'strong' }, { k: 'c', t: '代码', cls: 'tnum nowrap muted' }, { k: 'm', t: '市场', cls: 'nowrap' },
        { k: 'l', t: '环节', f: r => '<span class="tag tag--blue">' + esc(r.l) + '</span>' }, { k: 'logic', t: '逻辑' },
        { k: 'rel', t: '关联度', cls: 'nowrap', f: r => '<span class="dots" role="img" aria-label="关联度 ' + r.rel + ' / 5">' + [1, 2, 3, 4, 5].map(i => '<i class="' + (i <= r.rel ? 'on' : '') + '"></i>').join('') + '</span>' },
        { k: 'rev', t: '相关收入', f: rev }
      ], list.slice().sort((a, b) => b.rel - a.rel)) +
      (list.length ? '' : '<p class="note">这个组合下暂无标的。</p>');
  }
  on.mkt = drawStocks;
  on.layer = () => { drawChain(); drawStocks(); };

  /* ───────────── 3 事件与市场 ───────────── */
  function renderMarket(el) {
    const rank = Object.keys(D.rankings).map(k => {
      const r = D.rankings[k];
      return '<div><div class="rank-h"><span>' + k + '</span><span class="tag tag--demo">' + (r.demo === 'part' ? '部分演示' : '演示数据') + '</span></div>' + barList(r.items, { delta: true, d: 1, nameW: 78 }) + '</div>';
    }).join('');
    const heat = D.heat.map((h, i) => '<div><div class="multi-h"><b>' + esc(h.k) + '</b><span>最新 ' + num(h.data[h.data.length - 1]) + (h.unit ? ' ' + h.unit : '') + '</span></div><div class="chart" id="heat-' + i + '" style="height:132px"></div></div>').join('');

    el.innerHTML = pageHead('03', '事件与市场', '事件有没有被定价', '把每次发布和交易放到同一张表里，看哪些标的当天有反应、反应能不能留住。') +
      '<div class="filters"><div class="f-group"><span class="f-label">超额收益窗口</span>' + seg('win', ['1D', '5D', '20D'], state.win, '超额收益窗口') + '</div></div>' +
      '<div class="grid">' +
      card({ no: '3.1', title: '事件—标的—反应矩阵', sub: '格内为事件后的超额收益（%）；点击格子看前后走势',
        body: '<div class="mx-layout"><div><div id="mx"></div></div><aside class="detail" id="mx-detail" aria-live="polite"></aside></div>', demo: 'part', src: '带 * 的取自公开报道的当日涨跌幅，其余为演示' }) +
      card({ title: '三地涨跌排行', sub: '相关标的近一月涨跌幅', body: '<div class="rank-grid">' + rank + '</div>', demo: 'part', src: 'A 股前五名取自证券时报 11-16 报道' }) +
      card({ no: '3.2', title: '相关板块指数', sub: '2026-01-02 = 100，周度', body: '<div class="chart" id="idx" style="height:340px"></div><div class="legend-n">' + D.indexEvents.map((e, i) => '<span><b>' + (i + 1) + '</b>' + esc(e.name) + '</span>').join('') + '</div>', demo: true }) +
      card({ no: '3.3', title: '事件热度', sub: '四个口径的周度变化', body: '<div class="multi" style="--n:4">' + heat + '</div>', demo: true }) +
      card({ no: '3.4', title: '热度与估值', sub: '两个分位数都按近三年计算；右下角是热度高而估值还没动的标的', body: '<div class="chart" id="hv" style="height:440px"></div>', demo: true }) +
      '</div>';

    drawMatrix(); drawCell();

    const cols = { '物理AI': C.blue, '游戏': C.rose, '机器人': C.amber, '算力': C.teal };
    const names = Object.keys(D.indices);
    const s = names.map(n => lineSeries(n, D.indices[n], cols[n], { endLabel: { show: true, formatter: '{a}', color: C.ink, fontSize: 12, fontFamily: FONT, distance: 6 } }));
    s[0].markLine = {
      symbol: 'none', silent: true, animation: false, lineStyle: { color: C.axis, type: 'solid', width: 1 },
      label: { position: 'start', distance: 6, formatter: p => p.data.no, color: '#fff', backgroundColor: C.ink, borderRadius: 9, padding: [3, 6], fontSize: 11, fontFamily: FONT, fontWeight: 600 },
      data: D.indexEvents.map((e, i) => ({ xAxis: e.w, no: String(i + 1) }))
    };
    mk('idx', {
      grid: { left: 44, right: 64, top: 40, bottom: 48 },
      legend: legend({ data: names }),
      tooltip: axisTip(),
      xAxis: catAxis(D.weeks, { boundaryGap: false, axisLabel: Object.assign({ interval: 3, margin: 26 }, TXT) }),
      yAxis: valAxis({ scale: true }),
      series: s
    });
    D.heat.forEach((h, i) => mk('heat-' + i, {
      grid: { left: 44, right: 8, top: 10, bottom: 24 },
      tooltip: axisTip({ valueFormatter: v => num(v) + (h.unit ? ' ' + h.unit : '') }),
      xAxis: catAxis(D.weeks, { boundaryGap: false, axisLabel: Object.assign({ interval: 11 }, TXT) }),
      yAxis: valAxis({ splitNumber: 2 }),
      series: [lineSeries(h.k, h.data, C.blue, { areaStyle: { color: C.blue, opacity: .1 } })]
    }));
    const gcol = [C.blue, C.amber, C.teal];
    quadScatter('hv', {
      groups: D.heatVal.map((g, i) => ({ name: g.name, color: gcol[i], pts: g.pts })),
      xName: '热度分位', yName: '估值分位', range: [0, 100], mid: [50, 50],
      corners: ['估值先行', '又热又贵', '无人关注', '热度高 · 估值未动']
    });
  }
  const winKey = () => ({ '1D': 'd1', '5D': 'd5', '20D': 'd20' }[state.win]);
  function drawMatrix() {
    const k = winKey(), cap = { d1: 10, d5: 14, d20: 22 }[k];
    $('#mx').innerHTML = '<div class="tbl-wrap"><table class="mx"><thead><tr><th></th>' +
      D.evStocks.map(s => '<th scope="col">' + esc(s.n) + '<small>' + s.m + '</small></th>').join('') + '</tr></thead><tbody>' +
      D.events.map((e, ei) => '<tr><th scope="row"><small>' + e.d + '</small>' + esc(e.name) + '</th>' + D.evCells[ei].map((c, si) => {
        if (!c) return '<td class="na" title="当时尚未上市">—</td>';
        const v = c[k], col = divColor(v, cap);
        return '<td><button type="button" class="mx-c" data-e="' + ei + '" data-s="' + si + '" aria-pressed="' + (state.cell.e === ei && state.cell.s === si) + '" style="background:' + col.bg + ';color:' + col.fg + '" aria-label="' + esc(e.name) + '，' + esc(D.evStocks[si].n) + '，' + state.win + ' 超额收益 ' + pct(v) + '">' + sign(v) + (c.reported && k === 'd1' ? '*' : '') + '</button></td>';
      }).join('') + '</tr>').join('') + '</tbody></table></div>' +
      '<div class="mx-foot"><span class="scale">跌 ' + DOWN.slice().reverse().map(c => '<i style="background:' + c + '"></i>').join('') + '<i style="background:#f1f2f4"></i>' + UP.map(c => '<i style="background:' + c + '"></i>').join('') + ' 涨</span>' +
      '<span>红涨绿跌；色阶上限 ±' + cap + '%</span><span>— 表示当时尚未上市</span></div>';
  }
  function drawCell() {
    const e = D.events[state.cell.e], s = D.evStocks[state.cell.s], c = D.evCells[state.cell.e][state.cell.s];
    const stat = (l, v, cls) => '<div><div class="stat-l">' + l + '</div><div class="stat-v ' + (cls || '') + '">' + v + '</div></div>';
    $('#mx-detail').innerHTML = '<h3>' + esc(s.n) + ' × ' + esc(e.name) + '</h3><p class="sub">事件日 2026-' + e.d + ' · ' + s.m + '</p>' +
      '<div class="stats">' + stat('1D 超额', pct(c.d1), dir(c.d1)) + stat('5D 超额', pct(c.d5), dir(c.d5)) + stat('20D 超额', pct(c.d20), dir(c.d20)) + '</div>' +
      '<div class="chart" id="car" style="height:190px"></div>' +
      '<div class="stats stats--2">' + stat('事件日成交量', c.vol.toFixed(1) + ' 倍<span class="stat-l">　对比前 20 日均量</span>') + stat('市盈率 TTM', c.pe ? c.pe + ' 倍' : '亏损') + '</div>';
    /* 由三个窗口的终值反推一条示意路径 */
    const r = rng(1000 + state.cell.e * 37 + state.cell.s * 101);
    const anchors = [[-5, 0], [-1, 0], [0, c.d1], [4, c.d5], [19, c.d20], [20, c.d20]];
    const xs = [], ys = [], amp = Math.max(0.3, Math.abs(c.d20) / 14);
    for (let t = -5; t <= 20; t++) {
      xs.push(t === 0 ? 'T' : (t > 0 ? 'T+' + t : 'T' + t));
      let j = 0; while (j < anchors.length - 2 && t > anchors[j + 1][0]) j++;
      const a = anchors[j], b = anchors[j + 1];
      const base = a[1] + (b[1] - a[1]) * (t - a[0]) / ((b[0] - a[0]) || 1);
      const isAnchor = anchors.some(q => q[0] === t);
      ys.push(+(base + (isAnchor ? 0 : (r() - 0.5) * 2 * amp)).toFixed(2));
    }
    const lineCol = c.d20 >= 0 ? C.up : C.down;
    mk('car', {
      grid: { left: 40, right: 26, top: 14, bottom: 26 },
      tooltip: axisTip({ valueFormatter: v => pct(v) }),
      xAxis: catAxis(xs, { boundaryGap: false, axisLabel: Object.assign({ interval: 4 }, TXT) }),
      yAxis: valAxis({ splitNumber: 3, axisLabel: Object.assign({ formatter: '{value}%' }, TXT) }),
      series: [lineSeries('累计超额收益', ys, lineCol, {
        areaStyle: { color: lineCol, opacity: .08 },
        markLine: { symbol: 'none', silent: true, animation: false, label: { show: false }, lineStyle: { color: C.ink3, type: 'solid', width: 1 }, data: [{ xAxis: 'T' }] }
      })]
    });
  }
  on.win = drawMatrix;

  /* ───────────── 4 基本面与资本化 ───────────── */
  function renderCapital(el) {
    const ordSum = D.orders.reduce((a, o) => a + o.order, 0), doneSum = D.orders.reduce((a, o) => a + o.done, 0);
    const orders = '<div class="block-h">六家合计在手订单</div><div class="big">' + num(ordSum) + '<small>台，已交付 ' + num(doneSum) + ' 台</small></div><div class="meter" style="margin:10px 0 20px"><i style="width:' + (doneSum / ordSum * 100).toFixed(1) + '%"></i></div><div class="bars" style="--bar-name:104px;--zero:0%">' + D.orders.map(o => {
      const max = D.orders[0].order;
      return '<div class="bar-row"><span class="nm">' + esc(o.n) + '</span><span class="bar-track">' +
        '<i class="bar-fill is-ctx" style="left:0;width:' + (o.order / max * 100).toFixed(1) + '%"></i>' +
        '<i class="bar-fill" style="left:0;width:' + (o.done / max * 100).toFixed(1) + '%"></i></span>' +
        '<span class="val">' + Math.round(o.done / o.order * 100) + '%</span></div>';
    }).join('') + '</div><div class="segbar-l"><span><i style="background:' + C.blue + '"></i>已交付</span><span><i style="background:#c9d6ee"></i>在手订单</span><span>右侧为交付率</span></div>';

    const ipo = table([
      { k: 'n', t: '公司', cls: 'strong' }, { k: 'ex', t: '上市地', cls: 'nowrap' }, { k: 'd', t: '日期', cls: 'tnum nowrap muted' },
      { k: 'price', t: '发行价', cls: 'num', num: true, f: r => ipoCell(r, 'price') }, { k: 'raise', t: '募资额', cls: 'num', num: true, f: r => ipoCell(r, 'raise') },
      { k: 'day1', t: '首日涨幅', cls: 'num', num: true, f: r => '<span class="' + dir(r.day1) + '">' + pct(r.day1, r.day1 < 10 ? 2 : 1) + '</span>' },
      { k: 'cap', t: '市值', cls: 'num', num: true, f: r => ipoCell(r, 'cap') }
    ], D.ipos) + '<p class="note">琥珀色数值为演示。Momenta 首日涨幅为开盘价口径；宇树科技市值为上市首日收盘口径。</p>';

    const gap = D.dataGap, mixCol = [C.blue, C.teal, C.amber];
    const gapHtml = '<div class="block"><div class="block-h">高质量真实交互数据：存量对比训练通用模型所需</div>' +
      '<div class="big">' + gap.have + '<small>万小时 / ' + gap.need + ' 万小时</small></div>' +
      '<div class="meter" role="img" aria-label="存量约占需求的 ' + (gap.have / gap.need * 100) + '%" style="margin-top:10px"><i style="width:' + (gap.have / gap.need * 100) + '%"></i></div>' +
      '<div class="meter-cap"><span>已有约 5%</span><span>缺口超过 95%</span></div></div>' +
      '<div class="block"><div class="block-h">2026 年训练数据构成（按时长）</div><div class="segbar" role="img" aria-label="' + D.dataMix.map(m => m.n + ' ' + m.v + '%').join('，') + '">' +
      D.dataMix.map((m, i) => '<span style="flex:' + m.v + ';background:' + mixCol[i] + ';color:' + (i === 2 ? '#131c2e' : '#fff') + '" title="' + esc(m.n) + ' ' + m.v + '%">' + m.v + '%</span>').join('') + '</div>' +
      '<div class="segbar-l">' + D.dataMix.map((m, i) => '<span><i style="background:' + mixCol[i] + '"></i>' + esc(m.n) + '</span>').join('') + '</div></div>' +
      '<div class="block"><div class="block-h">单位采集成本（演示）</div><ul class="kv">' + D.dataCost.map(c => '<li><span>' + esc(c.n) + '</span><span>' + esc(c.v) + '</span></li>').join('') + '</ul></div>';

    el.innerHTML = pageHead('04', '基本面与资本化', '收入是否兑现、钱往哪走', '市场规模和出货看需求，财务看兑现，融资并购和 IPO 看资金去向。') +
      '<div class="grid">' +
      card({ no: '4.1', span: 4, title: '全球具身智能机器人市场', sub: '亿美元，2024–2030 年复合增速约 43%', body: '<div class="chart" id="emb" style="height:300px"></div>', demo: 'part', src: '开源证券（2024、2030 年）；中间年份按复合增速插值' }) +
      card({ span: 4, title: '中国 AIEV 销量与渗透率', sub: '上：销量（万台）；下：占乘用车销量的比例', body: '<div class="chart" id="aiev-a" style="height:158px"></div><div class="chart" id="aiev-b" style="height:142px"></div>', src: '亿欧智库、开源证券；数值据原图估读' }) +
      card({ span: 4, title: '人形机器人订单与交付', sub: '台，截至 2026 年三季度末', body: orders, demo: true }) +
      card({ no: '4.2', title: '相关公司财务', sub: '2026 年上半年，金额单位亿元；点击表头排序', body: '<div id="fin"></div>', demo: 'part', src: '带 * 的取自公司半年报，其余为演示' }) +
      card({ no: '4.3', span: 6, title: '人形机器人出货', sub: '2026 年上半年；点击表头排序', body: '<div id="ship"></div>', demo: true, src: '合计对齐 Counterpoint 的 2.2 万台口径' }) +
      card({ no: '4.4', span: 6, title: 'IPO 情况', sub: '2026 年已上市的三家', body: ipo, demo: 'part', src: '新华网、新浪财经、华盛通' }) +
      card({ no: '4.5', title: '融资、并购与 IPO', sub: '2026 年，气泡大小为金额（亿美元）', body: '<div class="chart" id="deals" style="height:320px"></div>', demo: 'part', src: '新浪财经、钛媒体、AMD 公告；大晓机器人、群核科技、宇树科技的金额为演示' }) +
      card({ no: '4.6', span: 7, title: '全球具身智能数据集规模', sub: '亿美元', body: '<div class="chart" id="dset" style="height:330px"></div>', src: '亿欧智库、华安证券研究所' }) +
      card({ span: 5, title: '高质量数据缺口', sub: '物理AI的数据需求量远高于大语言模型', body: gapHtml, demo: 'part', src: '华安证券、东吴证券；采集成本为演示' }) +
      card({ no: '4.7', title: '概念纯度与收入兑现', sub: '横轴：物理AI相关业务的纯度；纵轴：相关收入的兑现程度；0–100 分', body: '<div class="chart" id="purity" style="height:440px"></div>', demo: true, src: '分析师主观评分' }) +
      '</div>';

    drawFin(); drawShip();

    const estBar = (arr, fmt) => barSeries('', arr.map((v, i) => ({ value: v, itemStyle: { color: i === 0 ? C.blue : C.blueLight, borderRadius: [4, 4, 0, 0] } })), C.blue, { label: endsOnly(arr.length, fmt) });
    mk('emb', {
      grid: { left: 44, right: 12, top: 26, bottom: 26 }, tooltip: axisTip({ valueFormatter: v => v + ' 亿美元' }),
      xAxis: catAxis(D.embodied.years), yAxis: valAxis({ splitNumber: 4 }), series: [estBar(D.embodied.v, v => v)]
    });
    mk('aiev-a', {
      grid: { left: 44, right: 12, top: 24, bottom: 8 }, tooltip: axisTip({ valueFormatter: v => v + ' 万台' }),
      xAxis: catAxis(D.aiev.years, { axisLabel: { show: false } }), yAxis: valAxis({ splitNumber: 3 }), series: [estBar(D.aiev.aiev, v => v)]
    });
    mk('aiev-b', {
      grid: { left: 44, right: 12, top: 22, bottom: 26 }, tooltip: axisTip({ valueFormatter: v => v + '%' }),
      xAxis: catAxis(D.aiev.years), yAxis: valAxis({ splitNumber: 2, max: 50, axisLabel: Object.assign({ formatter: '{value}%' }, TXT) }),
      series: [lineSeries('渗透率', D.aiev.pen, C.blue, { showSymbol: true, label: endsOnly(D.aiev.pen.length, v => v + '%') })]
    });
    mk('dset', {
      grid: { left: 40, right: 12, top: 26, bottom: 26 }, tooltip: axisTip({ valueFormatter: v => v + ' 亿美元' }),
      xAxis: catAxis(D.dataset.years), yAxis: valAxis({ splitNumber: 4 }), series: [estBar(D.dataset.v, v => v)]
    });

    const types = ['融资', '并购', 'IPO'], tcol = { '融资': C.blue, '并购': C.amber, 'IPO': C.teal };
    mk('deals', {
      grid: { left: 52, right: 40, top: 40, bottom: 32 },
      legend: legend({ icon: 'circle', itemWidth: 10, itemHeight: 10, data: types }),
      tooltip: tip({ trigger: 'item', formatter: p => '<b>' + esc(p.data.n) + '</b><br><b>' + p.data.value[2] + '</b> 亿美元 · ' + esc(p.seriesName) + '<br>' + esc(p.data.note) }),
      xAxis: { type: 'time', min: '2026-01-01', max: '2026-12-31', axisLine: { lineStyle: { color: C.axis } }, axisTick: { show: false }, splitLine: { show: false }, axisLabel: Object.assign({ formatter: '{M} 月' }, TXT) },
      yAxis: catAxis(['IPO', '并购', '融资'], { axisLine: { show: false }, splitLine: { show: true, lineStyle: { color: C.grid } }, axisLabel: Object.assign({}, TXT, { fontSize: 13, color: C.ink }) }),
      series: types.map(t => ({
        name: t, type: 'scatter', itemStyle: { color: tcol[t], opacity: .9, borderColor: C.surface, borderWidth: 2 },
        symbolSize: d => Math.max(14, Math.sqrt(d[2]) * 7),
        data: D.deals.filter(d => d.type === t).map((d, i) => ({ n: d.n, note: d.note, value: [d.d, d.type, d.amt], label: { position: i % 2 ? 'bottom' : 'top' } })),
        label: { show: true, formatter: p => p.data.n + '  ' + p.data.value[2], color: C.ink, fontSize: 12, fontFamily: FONT, distance: 6 },
        emphasis: { scale: 1.1 }
      }))
    });
    quadScatter('purity', {
      groups: D.purity.map((g, i) => ({ name: g.name, color: i === 0 ? C.blue : C.amber, pts: g.pts })),
      xName: '概念纯度', yName: '收入兑现', range: [0, 100], mid: [50, 50],
      corners: ['有收入 · 主业不在此', '纯度高 · 已兑现', '蹭概念', '纯度高 · 待兑现']
    });
  }
  function ipoCell(r, k) { return (r.demo && r.demo.indexOf(k) > -1) ? '<span style="color:var(--amber-ink)" title="演示数值">' + esc(r[k]) + '</span>' : esc(r[k]); }
  function drawFin() {
    const star = (r, k) => (r.real && r.real.indexOf(k) > -1 ? '<span class="demo-mark" title="取自公司半年报" style="color:var(--blue)">*</span>' : '');
    $('#fin').innerHTML = table([
      { k: 'n', t: '公司', cls: 'strong' },
      { k: 'rev', t: '营收', num: true, sort: true, f: r => num(r.rev, r.rev < 10 ? 2 : 1) + star(r, 'rev') },
      { k: 'tr', t: '近六期营收', f: r => spark(r.tr) },
      { k: 'yoy', t: '同比', num: true, sort: true, f: r => '<span class="' + dir(r.yoy) + '">' + pct(r.yoy, 0) + '</span>' },
      { k: 'gm', t: '毛利率', num: true, sort: true, f: r => r.gm.toFixed(1) + '%' },
      { k: 'np', t: '净利润', num: true, sort: true, f: r => '<span class="' + (r.np < 0 ? 'down' : '') + '">' + num(r.np, Math.abs(r.np) < 10 ? 2 : 1) + '</span>' },
      { k: 'rd', t: '研发投入', num: true, sort: true, f: r => num(r.rd, r.rd < 10 ? 2 : 1) },
      { k: 'rdr', t: '研发占营收', num: true, sort: true, f: r => '<span class="cellbar"><i style="width:' + Math.min(100, r.rdr).toFixed(0) + '%"></i></span>' + r.rdr.toFixed(1) + '%' + star(r, 'rdr') }
    ], D.fin, { id: 'fin' });
  }
  function drawShip() {
    const max = Math.max.apply(null, D.ship.map(s => s.units));
    $('#ship').innerHTML = table([
      { k: 'n', t: '公司', cls: 'strong' },
      { k: 'units', t: '销量（台）', num: true, sort: true, f: r => '<span class="cellbar"><i style="width:' + (r.units / max * 100).toFixed(0) + '%"></i></span>' + num(r.units) },
      { k: 'rev', t: '收入（亿元）', num: true, sort: true, f: r => r.rev == null ? '<span class="muted">内部使用</span>' : r.rev.toFixed(1) },
      { k: 'asp', t: '均价（万元）', num: true, sort: true, f: r => r.asp == null ? '—' : r.asp.toFixed(1) },
      { k: 'ovs', t: '海外占比', num: true, sort: true, f: r => r.ovs == null ? '—' : r.ovs + '%' }
    ], D.ship, { id: 'ship' });
  }
  redraw.fin = drawFin; redraw.ship = drawShip;

  /* ───────────── 路由与事件 ───────────── */
  const pages = { overview: renderOverview, tech: renderTech, chain: renderChain, market: renderMarket, capital: renderCapital };
  const done = {};
  function show(name) {
    if (!pages[name]) name = 'overview';
    $$('.page').forEach(p => { p.hidden = p.dataset.page !== name; });
    $$('.tab').forEach(t => { if (t.dataset.tab === name) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
    if (!done[name]) { pages[name]($('.page[data-page="' + name + '"]')); done[name] = true; }
    else Object.keys(charts).forEach(k => charts[k].resize());
    document.title = ({ overview: '总览', tech: '技术演进', chain: '企业与产业链', market: '事件与市场', capital: '基本面与资本化' }[name]) + ' · 物理AI行业看板';
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));

  document.addEventListener('click', e => {
    const t = e.target;
    const sb = t.closest('.seg-b');
    if (sb) {
      const g = sb.parentElement.dataset.seg;
      state[g] = sb.dataset.v;
      $$('.seg-b', sb.parentElement).forEach(b => b.setAttribute('aria-pressed', b === sb));
      if (on[g]) on[g]();
      return;
    }
    const th = t.closest('.th-sort');
    if (th) {
      const s = sorts[th.dataset.tbl];
      if (s.k === th.dataset.k) s.d = -s.d; else { s.k = th.dataset.k; s.d = -1; }
      redraw[th.dataset.tbl]();
      return;
    }
    const ev = t.closest('.ev');
    if (ev) { selectEvent(+ev.dataset.ev); return; }
    const mc = t.closest('.mx-c');
    if (mc) {
      state.cell = { e: +mc.dataset.e, s: +mc.dataset.s };
      $$('.mx-c').forEach(b => b.setAttribute('aria-pressed', b === mc));
      drawCell();
      return;
    }
    const cc = t.closest('.chain-col');
    if (cc) { state.layer = state.layer === cc.dataset.layer ? '全部' : cc.dataset.layer; drawChain(); drawStocks(); return; }
    const more = t.closest('[data-more]');
    if (more) {
      const k = more.dataset.more;
      state[k] = !state[k];
      ({ newsMore: drawNews, repMore: drawReports, playerMore: drawPlayers }[k])();
    }
  });

  $('#asof').textContent = D.asOf;
  show(location.hash.slice(1) || 'overview');
})();
