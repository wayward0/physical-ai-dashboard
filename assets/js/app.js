/* 物理AI行业看板 · 渲染与交互
 * 数据来自两处：
 *   window.DASH（assets/js/data.js）—— 人工整理的内容：时间线、技术路线、模型版图、口径说明等
 *   window.LIVE（assets/js/live.js）—— pipeline/build.py 生成：行情、指数、事件回溯、新闻、舆情
 * 结构：工具函数 → 图表基础样式 → 通用组件 → 五个页面 → 路由与事件
 */
(function () {
  'use strict';
  const D = window.DASH;
  const L = window.LIVE || { board: [], chart: { dates: [], full: [], series: [] }, pool: [], events: [], cells: [], types: [], rankings: {}, reports: {}, rule: '', calendar: [], news: [], cn: { hot: [], xq: [] }, hn: { weeks: [], series: [], top: [] }, mood: {}, llm: {}, val: { ok: false }, fin: { ok: false }, purity: { ok: false, rows: [] }, ipo: [], fx: {}, issues: ['未找到 live.js，请先运行 pipeline/build.py'], bench: {}, asOf: '' };

  /* ───────────── 工具 ───────────── */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sign = (v, d) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d == null ? 1 : d);
  const pct = (v, d) => (v == null ? '—' : sign(v, d) + '%');
  const dir = v => (v == null ? 'flat' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
  const num = (v, d) => (v == null ? '—' : (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('zh-CN', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }));
  const md = s => String(s || '').slice(5, 10);
  const store = {
    get(k, fb) { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch (e) { return fb; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 存不了就不存 */ } }
  };

  const MKT_ORDER = ['美股', '港股', 'A股'];
  const SEG_ORDER = ['算力', '数据', '仿真', '传感器', '本体', '应用'];
  const segIx = p => (SEG_ORDER.indexOf(p.l) < 0 ? 9 : SEG_ORDER.indexOf(p.l));
  const selSort = (a, b) => segIx(L.pool[a]) - segIx(L.pool[b]) || MKT_ORDER.indexOf(L.pool[a].m) - MKT_ORDER.indexOf(L.pool[b].m) || a - b;
  const defaultSel = () => L.pool.map((p, i) => i).filter(i => L.pool[i].show).sort(selSort);
  /* 已选标的按“市场:代码”保存（股票池变动后序号会错位）；旧版按序号保存的 pai.sel 不再读取 */
  const poolKey = p => p.m + ':' + p.c;
  const savedSel = (store.get('pai.sel3', null) || []).map(k => L.pool.findIndex(p => poolKey(p) === k)).filter(i => i > -1);
  const state = {
    newsRegion: '全部', newsTag: '全部', newsDays: '7天', newsMore: false, resTab: '研报', resDays: '90天', resMore: false, calRegion: '全部', calGrade: '全部', calMore: false,
    moodDay: '', idxRange: '当日', idxFrom: '', idxTo: '', btWin: null, btMode: '按天', btCyc: null, btDay: null, btStMore: false,
    tlLane: '全部', frForm: '世界模型',
    mkt: '全部', layer: '全部',
    valTheme: '全部', valMkt: '全部', valMore: false, finMkt: '全部', finMore: false, finView: '盈利与研发', purMore: false,
    win: '1D', evType: '全部', evOrigin: '全部', evCo: '全部', evGrade: '全部', typesBy: '按类型', picker: false, idx: '物理AI|A股', idxMore: false, idxWatch: false, poolTier: '核心指数', poolMore: false,
    sel: savedSel.length ? savedSel : defaultSel(),
    cell: null, techCo: (L.tech && L.tech.companies[0] && L.tech.companies[0].co) || '', techWin: '1D', techProd: null
  };
  const sorts = { fin: { k: 'rev', d: -1 }, pool: { k: 'ord', d: 1 } };
  let RUBRIC = '';      /* 模型评判标准：在产业链与技术演进页生成，放到“方法与来源”页 */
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
    if (charts[id] && charts[id].getDom() !== el) { charts[id].dispose(); delete charts[id]; }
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
    name: name, type: 'line', data: data, symbol: 'circle', symbolSize: 8, showSymbol: false, connectNulls: true,
    lineStyle: { width: 2, color: color, join: 'round', cap: 'round' },
    itemStyle: { color: color, borderColor: C.surface, borderWidth: 2 }, emphasis: { focus: 'none' }
  }, x || {});
  const barSeries = (name, data, color, x) => Object.assign({
    name: name, type: 'bar', data: data, barMaxWidth: 24, itemStyle: { color: color, borderRadius: [4, 4, 0, 0] }
  }, x || {});
  const endsOnly = (len, fmt) => ({ show: true, position: 'top', color: C.ink, fontSize: 12, fontFamily: FONT, formatter: p => (p.dataIndex === 0 || p.dataIndex === len - 1 ? fmt(p.value) : '') });

  /* 象限散点 */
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
  /* 数据性质。前端只显示每日更新的卡片的更新日期；来源、口径和数据性质都登记到 REG，在内网的“方法与来源”页查看 */
  const NATURE = { live: '程序每日抓取并计算', ifind: 'iFinD 每日取数', manual: '人工维护', method: '口径说明', 'true': '演示数据', part: '部分演示' };
  const REG = {};       /* 页面 → [{no, title, src, nature, method}] */
  let curPage = '';
  function card(o) {
    (REG[curPage] = REG[curPage] || []).push({ no: o.no || '', title: o.title, src: o.src || '', nature: NATURE[String(o.demo)] || '公开资料', method: o.method || '' });
    const upd = o.upd || (o.demo === 'live' ? L.asOf : o.demo === 'ifind' ? L.val.asOf : '');
    return '<section class="card" style="--span:' + (o.span || 12) + '"' + (o.id ? ' id="' + o.id + '"' : '') + '>' +
      '<header class="card-h"><div><h2>' + (o.no ? '<span class="no">' + o.no + '</span>' : '') + esc(o.title) + '</h2>' +
      (o.sub ? '<p class="sub">' + esc(o.sub) + '</p>' : '') + '</div>' + (o.tools || '') + '</header>' +
      '<div class="card-b">' + o.body + '</div>' +
      (upd ? '<footer class="card-f"><span></span><span class="tag tag--live">更新 ' + md(upd) + (o.live ? ' ' + esc(o.live) : '') + '</span></footer>' : o.manual ? '<footer class="card-f"><span></span>' + manualTag(o.manual) + '</footer>' : '') + '</section>';
  }
  /* 人工整理的数据（data.js）标最后更新日期，超过 60 天提示核对 */
  function manualTag(d) {
    const days = Math.round((new Date(L.asOf || Date.now()) - new Date(d)) / 864e5);
    return days > 60 ? '<span class="tag tag--now" title="人工整理的数据超过 60 天没有核对">人工整理 · 更新 ' + esc(d) + ' · 已超 60 天</span>' : '<span class="tag">人工整理 · 更新 ' + esc(d) + '</span>';
  }
  /* 内网才显示“方法与来源”页；GitHub Pages 上不显示 */
  const INTERNAL = !/github\.io$/.test(location.hostname);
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
    if (opt.limit) rs = rs.slice(0, opt.limit);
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
    return '<div class="bars" style="--zero:' + zero.toFixed(2) + '%' + (o.nameW ? ';--bar-name:' + o.nameW + 'px' : '') + (o.valW ? ';--bar-val:' + o.valW + 'px' : '') + '">' + items.map(i => {
      const w = Math.abs(i.v) / span * 100;
      const left = i.v >= 0 ? zero : zero - w;
      const cls = o.delta ? (i.v >= 0 ? 'is-up' : 'is-down') : '';
      const val = o.delta ? pct(i.v, o.d) : (o.fmt ? o.fmt(i) : i.v);
      return '<div class="bar-row"><span class="nm" title="' + esc(i.n) + '">' + esc(i.n) + '</span>' +
        '<span class="bar-track"><i class="bar-fill ' + cls + '" style="left:' + left.toFixed(2) + '%;width:' + w.toFixed(2) + '%"></i></span>' +
        '<span class="val ' + (o.delta ? dir(i.v) : '') + '">' + val + '</span></div>';
    }).join('') + '</div>';
  }
  function spark(arr, w, h, label) {
    w = w || 72; h = h || 20;
    const p = 3, xs = arr.filter(v => v != null);
    if (xs.length < 2) return '';
    const mn = Math.min.apply(null, xs), mx = Math.max.apply(null, xs), sp = (mx - mn) || 1;
    const pts = xs.map((v, i) => [p + i * (w - 2 * p) / (xs.length - 1), h - p - (v - mn) / sp * (h - 2 * p)]);
    const last = pts[pts.length - 1];
    return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(label || '走势') + '">' +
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

  /* 情绪倾向：正面用红、负面用绿（与涨跌同向），中性用灰；每段都写数字 */
  function moodBar(m, basis) {
    if (!m || !m.n) return '';
    const parts = [['正面', m.pos, C.up, '#fff'], ['中性', m.neu, '#dfe3ea', C.ink], ['负面', m.neg, C.down, '#fff']].filter(p => p[1] > 0);
    return '<div class="block-h">情绪倾向（' + esc(basis) + '，共 ' + m.n + ' 条）</div>' +
      '<div class="segbar" role="img" aria-label="' + parts.map(p => p[0] + ' ' + p[1] + ' 条').join('，') + '">' +
      parts.map(p => '<span style="flex:' + p[1] + ';background:' + p[2] + ';color:' + p[3] + '" title="' + p[0] + ' ' + p[1] + ' 条">' + p[0] + ' ' + p[1] + '</span>').join('') + '</div>';
  }

  /* ───────────── 分析师标注与自选标的 ─────────────
   * 标注：内网版存到服务器（/api/notes，内网用户共享）；GitHub Pages 上只存本机浏览器，可导出、导入。
   * 自选：存本机浏览器，只能从候选池里选（候选池以外的公司没有行情和财务数据）。 */
  const NOTES = { server: false, map: store.get('pai.notes', {}) };
  const noteKey = p => p.m + ':' + p.c;
  async function loadNotes() {
    if (!INTERNAL || location.protocol === 'file:') return;
    try {
      const r = await fetch('api/notes', { cache: 'no-store' });
      if (r.ok && /json/.test(r.headers.get('content-type') || '')) { NOTES.server = true; NOTES.map = await r.json(); if ($('#watch')) drawWatch(); }
    } catch (e) { /* 没有后端接口就用本机存储 */ }
  }
  async function saveNote(key, text) {
    const author = store.get('pai.author', '');
    if (NOTES.server) {
      const r = await fetch('api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key, text: text, author: author }) });
      if (!r.ok) throw new Error('保存失败（' + r.status + '）');
      NOTES.map = await r.json();
    } else {
      if (text) NOTES.map[key] = { text: text.slice(0, 2000), author: author, at: new Date().toLocaleString('zh-CN', { hour12: false }).slice(0, 16) };
      else delete NOTES.map[key];
      store.set('pai.notes', NOTES.map);
    }
  }
  const watch = { list: store.get('pai.watch', ['A股:688017', '港股:09880', '美股:TSLA']).filter(k => L.pool.some(p => noteKey(p) === k)), edit: null, msg: '' };
  function drawWatch() {
    const box = $('#watch'); if (!box) return;
    const rows = watch.list.map(k => L.pool.find(p => noteKey(p) === k)).filter(Boolean);
    const vr = p => (L.val && L.val.ok ? L.val.rows.find(r => r.c === p.c && r.m === p.m) : null);
    const v = x => (x == null ? '—' : '<span class="' + dir(x) + '">' + pct(x, 1) + '</span>');
    const TIER = { core: '核心指数', watch: '观察池', control: '对照组' };
    const noteCell = p => {
      const k = noteKey(p), n = NOTES.map[k];
      if (watch.edit === k) return '<div class="note-edit"><textarea id="note-ta" rows="3" maxlength="2000" placeholder="写下对这家公司的判断、待跟踪事项…">' + esc(n ? n.text : '') + '</textarea>' +
        '<div class="dp-btns"><button type="button" class="btn-primary" data-note-save="' + esc(k) + '">保存</button><button type="button" class="btn-more" data-note-cancel>取消</button>' + (n ? '<button type="button" class="btn-more" data-note-del="' + esc(k) + '">删除标注</button>' : '') + '</div></div>';
      return (n ? '<div class="note-text">' + esc(n.text) + '</div><div class="muted note-meta">' + esc((n.author ? n.author + ' · ' : '') + n.at) + '</div>' : '<span class="muted">—</span>') +
        ' <button type="button" class="btn-deep" data-note-edit="' + esc(k) + '">' + (n ? '修改' : '标注') + '</button>';
    };
    box.innerHTML = '<div class="filters"><label class="f-group"><span class="f-label">加入自选</span><input class="dp-sel" id="watch-q" list="watch-dl" placeholder="输入公司名或代码" autocomplete="off"></label>' +
      '<datalist id="watch-dl">' + L.pool.map(p => '<option value="' + esc(p.n + ' ' + p.c) + '">').join('') + '</datalist>' +
      '<button type="button" class="btn-more" data-watch-add>加入</button>' +
      '<label class="f-group"><span class="f-label">署名</span><input class="dp-sel" id="note-author" style="width:110px" maxlength="20" value="' + esc(store.get('pai.author', '')) + '" placeholder="标注署名"></label>' +
      (NOTES.server ? '<span class="f-label">标注保存在内网服务器，内网用户共享</span>'
        : '<span class="f-label">标注只保存在本机浏览器</span><button type="button" class="btn-more" data-note-export>导出标注</button><label class="btn-more note-imp">导入标注<input type="file" accept=".json" id="note-import" hidden></label>') +
      '</div>' + (watch.msg ? '<p class="dp-err">' + esc(watch.msg) + '</p>' : '') +
      (rows.length ? table([
        { k: 'n', t: '公司', cls: 'strong nowrap' }, { k: 'm', t: '市场', cls: 'nowrap' },
        { k: 'tier', t: '分层', cls: 'nowrap', f: r => TIER[r.tier] || '—' },
        { k: 'day', t: '日涨跌', num: true, f: r => v(r.last && r.last.chg) }, { k: 'm1', t: '近一月', num: true, f: r => v(r.last && r.last.m1) },
        { k: 'ytd', t: '年初至今', num: true, f: r => v(r.last && r.last.ytd) },
        { k: 'pct', t: '市销率三年分位', cls: 'nowrap', f: r => { const x = vr(r); return x ? pctBar(x.pct) : '<span class="muted">—</span>'; } },
        { k: 'note', t: '分析师标注', f: noteCell },
        { k: 'act', t: '', cls: 'nowrap', f: r => deepBtn(L.pool.indexOf(r)) + ' <button type="button" class="btn-deep" data-watch-del="' + esc(noteKey(r)) + '">移除</button>' }
      ], rows) : '<p class="note">还没有自选标的。在上面输入公司名或代码加入；候选池共 ' + L.pool.length + ' 只。</p>');
  }
  function addWatch() {
    const q = ($('#watch-q').value || '').trim();
    if (!q) return;
    const code = q.split(/\s+/).pop();
    const p = L.pool.find(x => x.c === code || x.n === q || x.n + ' ' + x.c === q) || L.pool.find(x => x.n.indexOf(q) > -1 || x.c.indexOf(q) > -1);
    if (!p) { watch.msg = '候选池里没有“' + q + '”。看板只覆盖物理AI相关公司（中证主题指数成分和研报点名公司），候选池以外的公司暂时没有数据。'; drawWatch(); return; }
    watch.msg = '';
    if (watch.list.indexOf(noteKey(p)) < 0) watch.list.push(noteKey(p));
    store.set('pai.watch', watch.list); drawWatch();
  }

  /* ───────────── 0 总览 ───────────── */
  /* 同类事件的历史表现，催化日历用 */
  /* 同类事件少于 5 次时只列逐次结果，不算平均值 */
  const evList = t => t.evs.filter(e => e.a1 != null).map(e => esc(e.name) + ' <b class="' + dir(e.a1) + '">' + pct(e.a1) + '</b>').join('；');
  function hint(type, region) {
    const origin = region === '国内' ? '国内' : '海外';
    const t = L.types.find(x => x.kind === 'type' && x.type === type && x.origin === origin);
    if (!t || !t.markets['A股'] || !t.markets['A股'].n) return '';
    const a = t.markets['A股'];
    if (a.n < 5) return '历史同类' + origin + '事件，A 股物理AI指数成分次日超额：' + evList(t);
    return '历史同类' + origin + '事件 ' + a.n + ' 次：A 股物理AI指数成分次日平均超额 <b class="' + dir(a.d1) + '">' + pct(a.d1) + '</b>，' + a.up + ' 次上涨；5 日 <b class="' + dir(a.d5) + '">' + pct(a.d5) + '</b>';
  }
  const repChip = id => { const r = L.reports[id]; return r ? '<a class="chip" href="' + esc(r.url) + '" target="_blank" rel="noopener" title="' + esc(r.org + '《' + r.title + '》' + r.d) + '">' + esc(r.org.replace('证券', '')) + ' ' + esc(r.d.slice(5)) + '</a>' : ''; };
  /* 各指数覆盖什么：按成分的研报分类归纳 */
  const INDEX_DESC = {
    '世界模型': '开发和应用世界模型的公司：世界模型产品、物理仿真与数字孪生软件、3D 视觉与训练数据服务。',
    '物理AI': 'AI 在物理世界落地的公司：机器人与智能驾驶，以及为它们提供模型、数据、传感器和算力的企业。',
    '机器人': '机器人整机、核心零部件（减速器、执行器、灵巧手）与机器视觉企业，含工业、服务、手术和人形机器人。'
  };
  /* 标的的入选依据，一句话 */
  const why = p => (p.control ? '对照组：' + p.note : p.cats.join('；'));
  /* “深度分析”按钮：跳到深度分析页并选中该公司（或该事件 × 标的） */
  const poolIdx = (c, m) => L.pool.findIndex(p => p.c === c && (!m || p.m === m));
  const deepBtn = (i, e) => (i < 0 ? '' : '<button type="button" class="btn-deep" data-deep="' + i + '"' + (e != null ? ' data-deep-ev="' + e + '"' : '') + '>深度分析</button>');
  /* 指数看板的区间：返回 [基准日位置, 截止日位置]；基准日取区间起点当天或之前最近的交易日收盘 */
  const RANGES = ['当日', '近5日', '近1月', '近3月', '今年', '近1年', '全部', '自定义'];
  const lastLE = (ds, d) => { let i = ds.length - 1; while (i >= 0 && ds[i] > d) i--; return i; };
  function rangeOf(ds) {
    const n = ds.length, R = state.idxRange;
    if (n < 2) return null;
    let e = n - 1;
    if (R === '自定义' && state.idxTo) e = lastLE(ds, state.idxTo);
    if (e < 1) return null;
    const end = ds[e], back = (y, mo) => { const t = new Date(end + 'T00:00:00Z'); t.setUTCFullYear(t.getUTCFullYear() - y, t.getUTCMonth() - mo); return t.toISOString().slice(0, 10); };
    const a = R === '当日' ? e - 1 : R === '近5日' ? e - 5 : R === '近1月' ? lastLE(ds, back(0, 1)) : R === '近3月' ? lastLE(ds, back(0, 3)) :
      R === '今年' ? lastLE(ds, (+end.slice(0, 4) - 1) + '-12-31') : R === '近1年' ? lastLE(ds, back(1, 0)) : R === '自定义' && state.idxFrom ? lastLE(ds, state.idxFrom) : 0;
    return [Math.max(0, Math.min(a, e - 1)), e];
  }
  /* 基准线可能比指数少最新一天（盘中实时只更新指数），截止取 r[1] 或之前最近的有效值 */
  const rangeRet = (sr, r) => { if (!r || !sr) return null; let e = Math.min(r[1], sr.length - 1); while (e > r[0] && sr[e] == null) e--; return sr[r[0]] && e > r[0] ? (sr[e] / sr[r[0]] - 1) * 100 : null; };
  const rangeLabel = r => (state.idxRange === '自定义' ? '区间' : state.idxRange);
  function boardCell(b) {
    if (!b || b.level == null) return '<button type="button" class="bd-cell bd-empty"' + (b ? ' data-idx="' + esc(b.theme + '|' + b.market) + '"' : '') + '>' + (b ? (b.market === '全球' ? '分市场指数不足两个，暂不合成' : '核心成分不足 3 只，暂不编制' + (b.watch && b.watch.length ? '；观察池 ' + b.watch.length + ' 只' : '')) : '无数据') + '</button>';
    const key = b.theme + '|' + b.market;
    const sub = b.composite ? '由美股、港股、A 股三个指数合成' : '成分 ' + b.n + ' 只：' + b.members.map(m => m.n).join('、');
    const rg = state.idxRange !== '当日' && b.dates ? rangeOf(b.dates) : null, rv = rangeRet(b.series, rg);
    const lv = rg ? b.series[rg[1]] : b.level, sp = rg ? b.series.slice(rg[0], rg[1] + 1) : b.series.slice(-60);
    return '<button type="button" class="bd-cell" data-idx="' + esc(key) + '" aria-pressed="' + (state.idx === key) + '" aria-label="' + esc(b.name) + '，点击查看成分与走势">' +
      '<div class="bd-top"><div class="bd-v"><b>' + lv.toFixed(1) + '</b>' + (rg ? '<span class="' + dir(rv) + '"><small>' + esc(rangeLabel()) + '</small> ' + pct(rv, 1) + '</span>' : '<span class="' + dir(b.day) + '">' + pct(b.day, 2) + '</span>') + '</div>' + spark(sp, 84, 26, rg ? '区间走势' : '近 60 个交易日走势') + '</div>' +
      '<div class="bd-m">' + (rg ? '<span>日涨跌 <b class="' + dir(b.day) + '">' + pct(b.day, 2) + '</b></span>' : '<span>近一月 <b class="' + dir(b.m1) + '">' + pct(b.m1, 1) + '</b></span>') + '<span>年初至今 <b class="' + dir(b.ytd) + '">' + pct(b.ytd, 1) + '</b></span></div>' +
      '<div class="bd-s">' + esc(sub) + '</div><div class="bd-d">' + (rg ? md(b.dates[rg[0]]) + ' 至 ' + md(b.dates[rg[1]]) : '截至 ' + md(b.asOf) + (b.live ? ' ' + esc(b.live) : '')) + '</div></button>';
  }
  function drawIndex() {
    const box = $('#idx-detail');
    const b = L.board.find(x => x.theme + '|' + x.market === state.idx);
    $$('.bd-cell[data-idx]').forEach(c => c.setAttribute('aria-pressed', c.dataset.idx === state.idx));
    if (!b || b.level == null) {
      box.innerHTML = !b ? '<p class="note">点击上面任意一格，查看该指数的成分和走势。</p>' : '<div class="idx-h"><div><h3>' + esc(b.market + b.theme + '指数') + '</h3><p class="sub">' +
        (b.market === '全球' ? '分市场指数不足两个，暂不合成' : '核心成分不足 3 只，暂不编制' + (b.core && b.core.length ? '（现有：' + b.core.map(esc).join('、') + '）' : '')) + '</p></div></div>' +
        '<p class="lead-note">指数内容：' + esc(INDEX_DESC[b.theme]) + '</p>' +
        (b.watch && b.watch.length ? '<div class="block-h">观察池 ' + b.watch.length + ' 只</div>' + table([{ k: 'n', t: '公司', cls: 'strong nowrap' }, { k: 'c', t: '代码', cls: 'tnum nowrap muted' }, { k: 'why', t: '未计入的原因', cls: 'nowrap' }].concat(b.watch.some(w => w.seg) ? [{ k: 'biz', t: '分类与业务', f: r => (r.seg ? '<div class="nowrap">' + esc(r.seg) + '</div>' : '') + '<div class="muted">' + esc(r.biz || '') + '</div>' }] : []), b.watch) : '');
      return;
    }
    const stat = (l, v, cls) => '<div><div class="stat-l">' + l + '</div><div class="stat-v ' + (cls || '') + '">' + v + '</div></div>';
    const v = x => (x == null ? '—' : '<span class="' + dir(x) + '">' + pct(x, 1) + '</span>');
    const rows = table([
      { k: 'n', t: b.composite ? '组成' : '成分', cls: 'strong nowrap', f: r => esc(r.n) + (/停更/.test(r.why || '') ? ' <span class="tag" title="' + esc(r.why) + '">行情停更</span>' : '') }, { k: 'c', t: '代码', cls: 'tnum nowrap muted' }]
      .concat(b.composite ? [] : [{ k: 'w', t: '权重', num: true, f: r => (r.w == null ? '—' : r.w.toFixed(1) + '%') }])
      .concat([{ k: 'cat', t: '分类' },
      { k: 'day', t: '日涨跌', num: true, f: r => v(r.day) }, { k: 'm1', t: '近一月', num: true, f: r => v(r.m1) },
      { k: 'ytd', t: '年初至今', num: true, f: r => v(r.ytd) + (r.since ? '<span class="muted" title="' + esc(r.since) + ' 上市，从上市首日起算"> 上市以来</span>' : '') }
    ].concat(L.val.ok && !b.composite ? [{ k: 'main', t: '采用的倍数', cls: 'nowrap', f: r => mainCell(r) }, { k: 'pct', t: '市销率三年分位', cls: 'nowrap', f: r => pctBar(r.pct) }] : [])
      .concat(b.composite ? [] : [{ k: 'dp', t: '', f: r => deepBtn(poolIdx(r.c, b.market)) }])), state.idxMore ? b.members : b.members.slice(0, 10)) +
      (b.members.length > 10 ? '<div class="more-row"><button type="button" class="btn-more" data-more="idxMore">' + (state.idxMore ? '收起' : '显示全部 ' + b.members.length + ' 只成分') + '</button></div>' : '') +
      (b.watch && b.watch.length ? '<div class="block" style="margin-top:16px"><div class="block-h">观察池 ' + b.watch.length + ' 只：在股票池中但暂不计入指数</div>' + (b.watch.some(w => w.seg) ? '<p class="note">核心名单每个方向只收业务最纯、与世界模型、机器人或自动驾驶直接相关的代表公司，其余留在观察池；核心名单内的公司还须满足流动性和上市时间要求才计入。</p>' : '') +
        (state.idxWatch ? table([{ k: 'n', t: '公司', cls: 'strong nowrap' }, { k: 'c', t: '代码', cls: 'tnum nowrap muted' }, { k: 'why', t: '未计入的原因', cls: 'nowrap' }].concat(b.watch.some(w => w.seg) ? [{ k: 'biz', t: '分类与业务', f: r => (r.seg ? '<div class="nowrap">' + esc(r.seg) + '</div>' : '') + '<div class="muted">' + esc(r.biz || '') + '</div>' }] : []).concat([
          { k: 'ytd', t: '年初至今', num: true, f: r => v(r.ytd) }]), b.watch)
          : '<p class="note">' + b.watch.slice(0, 12).map(w => esc(w.n)).join('、') + (b.watch.length > 12 ? ' 等' : '') + '</p>') +
        '<div class="more-row"><button type="button" class="btn-more" data-more="idxWatch">' + (state.idxWatch ? '收起' : '查看观察池和原因') + '</button></div></div>' : '');
    const desc = b.composite ? '美股、港股、A 股三个' + b.theme + '指数的合成。' + INDEX_DESC[b.theme] : INDEX_DESC[b.theme];
    const rg = state.idxRange !== '当日' ? rangeOf(b.dates) : null, rv = rangeRet(b.series, rg), bv = b.bench && rg ? rangeRet(b.bench.series, rg) : null;
    let mdd = null;
    if (rg) { let pk = -Infinity; for (let i = rg[0]; i <= rg[1]; i++) { const x = b.series[i]; if (x == null) continue; pk = Math.max(pk, x); mdd = Math.min(mdd == null ? 0 : mdd, (x / pk - 1) * 100); } }
    const stats = rg
      ? stat('点位', b.series[rg[1]].toFixed(1)) + stat('区间涨跌（' + esc(md(b.dates[rg[0]])) + ' 至 ' + esc(md(b.dates[rg[1]])) + '）', pct(rv, 1), dir(rv)) + (b.bench ? stat('基准同期', pct(bv, 1), dir(bv)) : stat('交易日', String(rg[1] - rg[0]))) + stat('区间最大回撤', pct(mdd, 1), 'down')
      : stat('最新点位', b.level.toFixed(1)) + stat('日涨跌', pct(b.day, 2), dir(b.day)) + stat('近一月', pct(b.m1, 1), dir(b.m1)) + stat('年初至今', pct(b.ytd, 1), dir(b.ytd));
    const cut = a => (rg ? a.slice(rg[0], rg[1] + 1) : a);
    box.innerHTML = '<div class="idx-h"><div><h3>' + esc(b.name) + '</h3><p class="sub">' + (b.composite ? '由 ' + b.n + ' 个分市场指数组成' : '成分 ' + b.n + ' 只') + (b.dates && b.dates[0] > '2023-12-29' ? ' · ' + esc(b.dates[0]) + ' 起算（此前合格成分不足 3 只）' : ' · 基日 2023-12-29') + ' · 截至 ' + esc(b.asOf) + '</p></div>' +
      '<div class="stats stats--4">' + stats + '</div></div>' +
      '<p class="lead-note">指数内容：' + esc(desc) + '</p>' +
      '<div class="chart" id="idx-chart" style="height:250px"></div>' + rows;
    const ser = [lineSeries(b.name, cut(b.series), C.blue)];
    if (b.bench) ser.push(lineSeries('基准：' + b.bench.name, cut(b.bench.series), '#9aa3b2', { lineStyle: { width: 1.5, color: '#9aa3b2' } }));
    if (b.ref) ser.push(lineSeries('参照：' + b.ref.name, cut(b.ref.series), C.amber, { lineStyle: { width: 1.5, color: C.amber } }));
    const xd = cut(b.dates), short = xd.length <= 70;
    mk('idx-chart', {
      grid: { left: 44, right: 16, top: 34, bottom: 26 }, legend: legend({ data: ser.map(x => x.name) }), tooltip: axisTip(),
      xAxis: catAxis(xd.map(d => (short ? d.slice(5) : d.slice(2, 7))), { boundaryGap: false, axisLabel: Object.assign({ interval: Math.max(0, Math.floor(xd.length / 8)) }, TXT) }),
      yAxis: valAxis({ scale: true, splitNumber: 4 }), series: ser
    });
  }
  function drawBoard() {
    const box = $('#board'); if (!box) return;
    const themes = ['世界模型', '物理AI', '机器人'], markets = ['全球', '美股', '港股', 'A股'];
    box.innerHTML = '<div class="board"><div class="bd-h"></div>' + markets.map(m => '<div class="bd-h">' + m + '</div>').join('') +
      themes.map(t => '<div class="bd-t">' + t + '</div>' + markets.map(m => boardCell(L.board.find(b => b.theme === t && b.market === m))).join('')).join('') + '</div>';
  }
  function drawIdxCustom() {
    const box = $('#idx-custom'); if (!box) return;
    if (state.idxRange !== '自定义') { box.innerHTML = ''; return; }
    const all = [].concat.apply([], L.board.filter(b => b.dates).map(b => [b.dates[0], b.dates[b.dates.length - 1]])).sort();
    const lo = all[0], hi = all[all.length - 1];
    if (!state.idxTo) state.idxTo = hi;
    if (!state.idxFrom) state.idxFrom = (+hi.slice(0, 4) - 1) + '-12-31';
    box.innerHTML = '<label class="f-group"><input type="date" class="dp-sel" id="idx-from" min="' + lo + '" max="' + hi + '" value="' + state.idxFrom + '" aria-label="起始日"></label>' +
      '<span class="muted">至</span><label class="f-group"><input type="date" class="dp-sel" id="idx-to" min="' + lo + '" max="' + hi + '" value="' + state.idxTo + '" aria-label="截止日"></label>';
  }
  on.idxRange = () => { drawIdxCustom(); drawBoard(); drawIndex(); };
  /* ───────────── 情绪周期 ─────────────
     数据见 build.py mood_backtest / mood_phases：每天的情绪分和阶段（冰点、修复、发酵、高潮、分歧、退潮），
     “第几轮”按 5 日平滑后升破 60、跌破 40 切分（低点 → 高点 → 下一个低点） */
  const PH_C = { 冰点: '#2a62b8', 修复: '#5fa596', 发酵: '#f0b25a', 高潮: '#c5302b', 分歧: '#a77bc9', 退潮: '#8a93a6' };
  const BT_WIN = 60;   /* 主图固定显示的交易日数（窄屏 30） */
  const btWinN = () => (innerWidth < 600 ? BT_WIN >> 1 : BT_WIN);
  function btView() {
    const B = L.moodbt, n = B.d.length, k0 = 0;
    const all = B.cyc.map((c, i) => Object.assign({ no: i + 1 }, c));
    const cyc = all.filter(c => c.kb >= k0);
    const sel = all.find(c => c.ka === state.btCyc) || cyc[cyc.length - 1] || null;
    return { B, n, k0, all, cyc, sel };
  }
  const btLabel = v => (v == null ? null : (L.moodbt.labels.find(x => v < x[0]) || [0, null])[1]);
  const btPh = k => (L.moodbt.ph[k] == null ? '' : L.moodbt.phases[L.moodbt.ph[k]]);
  const phChip = p => (p ? '<span class="ph-chip" style="--pc:' + PH_C[p] + '">' + p + '</span>' : '');
  /* 一轮的波峰 = 本轮内原始情绪分最高的一天；波谷 = 本轮起点起 5 天内最低的一天（图上的红点、绿点和日历上的“峰”“谷”共用） */
  function btExt(c) {
    const s = L.moodbt.s, ext = (a, b, sg) => { let m = -1; for (let k = a; k <= b; k++) if (s[k] != null && (m < 0 || sg * (s[k] - s[m]) > 0)) m = k; return m < 0 ? a : m; };
    const pk = ext(c.ka, c.kb, 1);
    return { pk, tr: ext(c.ka, Math.max(c.ka, Math.min(c.ka + 5, pk)), -1) };
  }
  function btDayLine(k) {
    const B = L.moodbt, it = (l, v) => '<span><span class="muted">' + l + '</span> ' + v + '</span>';
    const ix = k > 0 && B.ix[k] && B.ix[k - 1] ? (B.ix[k] / B.ix[k - 1] - 1) * 100 : null;
    return '<div class="mc-day"><b>' + B.d[k] + '</b>' + phChip(btPh(k)) + it('情绪分', '<b>' + (B.s[k] == null ? '—' : B.s[k]) + '</b>') + it('涨停', B.zt[k]) + it('跌停', B.dt[k]) +
      it('封板率', B.seal[k] == null ? '—' : B.seal[k] + '%') + it('晋级率', B.pr[k] == null ? '—' : B.pr[k] + '%') +
      it('最高板', B.h[k] >= 2 ? B.h[k] + ' 板 ' + esc(B.top[k]) : B.h[k] ? '首板' : '—') + it('指数', ix == null ? '—' : '<span class="' + dir(ix) + '">' + pct(ix, 2) + '</span>') + '</div>';
  }
  function btCycOf(all, k) { return all.find(c => k > c.ka && k <= c.kb) || all.find(c => k === c.ka) || null; }
  function selCyc(ka, k) {
    const v = btView(), c = v.all.find(x => x.ka === ka), WN = btWinN(), w = state.btWin || [Math.max(0, v.n - WN), v.n - 1];
    if (c && (c.kb < w[0] || c.ka > w[1])) { const a0 = Math.max(0, Math.min(v.n - WN, ((c.ka + c.kb) >> 1) - (WN >> 1))); state.btWin = [a0, Math.min(v.n - 1, a0 + WN - 1)]; }
    state.btCyc = ka; state.btDay = k == null ? null : k; state.btStMore = false; drawBt();
  }
  function drawBt() {
    const box = $('#bt'), Bm = L.moodbt;
    if (!box || !Bm || !Bm.ok) return;
    const { B, n, k0, all, cyc, sel } = btView();
    const sg = (x, d) => (x == null ? '—' : '<span class="' + dir(x) + '">' + pct(x, d == null ? 1 : d) + '</span>');
    const co = c => B.sm[c] || [c, '', ''];
    const nm = c => '<span class="' + (co(c)[2] === 'core' ? 'mood-core' : '') + '">' + esc(co(c)[0]) + '</span>';
    /* 1. 当前状态：最新一天的情绪分和阶段（已持续几天），以及所在的一轮（起点、第几天、本轮峰值） */
    const K = n - 1, phK = btPh(K), cK = btCycOf(all, K);
    let run = 1; while (K - run >= 0 && btPh(K - run) === phK) run++;
    let pkK = -1; if (cK) for (let k = cK.ka; k <= Math.min(cK.kb, K); k++) if (B.s[k] != null && (pkK < 0 || B.s[k] > B.s[pkK])) pkK = k;
    const cmpRow = '<div class="bt-cmp"><div class="is-now"><div class="stat-l">' + B.d[K] + ' 收盘</div>' +
      '<div class="bt-cmp-v"><b style="color:' + (MOOD_C[btLabel(B.s[K])] || C.ink) + '">' + (B.s[K] == null ? '—' : B.s[K]) + '</b>' + phChip(phK) + '<span class="muted">' + (phK ? '第 ' + run + ' 天' : '') + '</span></div></div>' +
      (cK ? '<div><div class="stat-l">所在周期</div><div class="bt-cmp-v"><b>第 ' + cK.no + ' 轮</b><span class="muted">' + md(B.d[cK.ka]) + ' 起 · 第 ' + (K - cK.ka + 1) + ' 天' +
        (pkK >= 0 ? ' · 本轮峰值 ' + B.s[pkK] + '（' + md(B.d[pkK]) + '）' : '') + (cK.ph ? ' · ' + (cK.ph === 'down' ? '退潮中' : '升温中') : '') + '</span></div></div>' : '') + '</div>';
    /* 2. 主图 or 各轮对比 */
    const chart = state.btMode === '各轮对比' ? '<div class="chart" id="bt-ov" style="height:250px"></div>' : '<div class="chart" id="bt-chart" style="height:320px"></div>' +
      '<div class="bt-key">' + Object.keys(PH_C).map(p => '<span><i style="background:' + PH_C[p] + '"></i>' + p + '</span>').join('') +
      '<span><i class="k-dot" style="background:#22b55e"></i>波谷（一轮的起点）</span><span><i class="k-dot" style="background:#ef4444"></i>波峰</span><span class="muted">曲线颜色为当天阶段；左右拖动图表查看其他时间，点任意一天选中所在的一轮</span></div>';
    /* 3. 选中一轮 */
    let det = '<p class="note">暂无情绪周期。</p>', stT = '';
    if (sel) {
      const c = sel, stat = (l, x) => '<div><div class="stat-l">' + l + '</div><div class="stat-v">' + x + '</div></div>';
      const lays = Object.keys(c.lay).sort((a, b) => c.lay[b] - c.lay[a]).map(k => ({ n: k, v: c.lay[k] }));
      const st = c.st, dn = c.dn > 0 ? st.filter(r => r[4] != null).slice().sort((a, b) => b[4] - a[4]) : [];
      const ph = c.ph === 'up' ? '<span class="tag tag--now">升温中</span>' : c.ph === 'down' ? '<span class="tag">退潮中</span>' : '';
      det = '<div class="cyc-dh"><b>第 ' + c.no + ' 轮</b>' + ph + '</div>' +
        '<p class="muted tnum cyc-dd">' + B.d[c.ka] + ' 低点 → ' + B.d[btExt(c).pk] + ' 高点（' + B.s[btExt(c).pk] + '）→ ' + (c.ph ? '至今' : B.d[c.kb] + ' 低点') + '</p>' +
        '<div class="stats cyc-stats">' + stat('升温 / 退潮', c.up + ' / ' + c.dn + ' 天') + stat('指数 升温 / 退潮', sg(c.ixU) + ' / ' + sg(c.ixD)) +
        stat('涨停峰值', c.ztMax + ' 家 <small class="muted">' + md(c.ztMaxD) + '</small>') + stat('最高连板', c.h ? c.h + ' 板' : '—') + '</div>' +
        (c.lead.length ? '<div class="cyc-lead"><span class="muted">龙头</span>' + c.lead.map(l => '<span>' + nm(l.c) + ' <b>' + c.h + ' 板</b> <span class="muted">' + md(l.d) + '</span>' + (l.a5 != null ? ' · 之后 5 日 ' + sg(l.a5) : '') + '</span>').join('') + '</div>' : '') +
        (lays.length ? '<div class="block-h">主线：各环节涨停家次</div>' + barList(lays.slice(0, 6), { nameW: 56, valW: 40 }) : '');
      stT = '<div class="block-h">第 ' + c.no + ' 轮核心票</div>' + table([
        { k: 'c', t: '公司', cls: 'strong nowrap', f: r => nm(r[0]) + ' <span class="muted">' + esc(r[0]) + '</span>' },
        { k: 'l', t: '环节', cls: 'nowrap muted', f: r => esc(co(r[0])[1]) },
        { k: 'zt', t: '涨停', num: true, f: r => r[1] || '—' },
        { k: 'h', t: '最高板', num: true, f: r => (r[2] ? r[2] + ' 板' : '—') },
        { k: 'u', t: '升温期', num: true, f: r => sg(r[3]) },
        { k: 'd', t: '退潮期', num: true, f: r => (c.dn ? sg(r[4]) : '—') }
      ], state.btStMore ? st : st.slice(0, 10)) +
        (st.length > 10 ? '<div class="more-row"><button type="button" class="btn-more" data-more="btStMore">' + (state.btStMore ? '收起' : '显示全部 ' + st.length + ' 只') + '</button></div>' : '') +
        (dn.length >= 4 ? '<p class="mood-parts">退潮期最抗跌：' + dn.slice(0, 3).map(r => esc(co(r[0])[0]) + ' ' + pct(r[4], 1)).join('、') + '；跌得最多：' + dn.slice(-3).reverse().map(r => esc(co(r[0])[0]) + ' ' + pct(r[4], 1)).join('、') + '</p>' : '');
    }
    /* 4. 选轮次（‹ 下拉 ›）+ 本轮日历：一周一行（周一至周五），格子颜色 = 当天阶段，点格子看当天明细 */
    const si = sel ? all.indexOf(sel) : -1;
    const pick = sel ? '<div class="cyc-pick"><button type="button" class="btn-deep" data-btstep="-1"' + (si > 0 ? '' : ' disabled') + ' aria-label="上一轮">‹</button>' +
      '<select id="bt-cyc" aria-label="选择轮次">' + all.map(c => '<option value="' + c.ka + '"' + (c === sel ? ' selected' : '') + '>第 ' + c.no + ' 轮　' + B.d[c.ka] + ' 至 ' + (c.ph ? '今' : B.d[c.kb].slice(5)) + '</option>').reverse().join('') + '</select>' +
      '<button type="button" class="btn-deep" data-btstep="1"' + (si < all.length - 1 ? '' : ' disabled') + ' aria-label="下一轮">›</button><span class="muted">共 ' + (sel.kb - sel.ka + 1) + ' 个交易日</span></div>' : '';
    let cal = '', dayLine = '';
    if (sel) {
      const kd = state.btDay != null && state.btDay >= sel.ka && state.btDay <= sel.kb ? state.btDay : sel.kb;
      const idx = {}; for (let k = sel.ka; k <= sel.kb; k++) idx[B.d[k]] = k;
      const D0 = new Date(B.d[sel.ka] + 'T00:00:00Z'), D1 = new Date(B.d[sel.kb] + 'T00:00:00Z');
      const cur = new Date(D0); cur.setUTCDate(cur.getUTCDate() - ((cur.getUTCDay() + 6) % 7));
      const { pk: pkD, tr: trD } = btExt(sel);
      let rowsC = '';
      while (cur <= D1) {
        let r = '', f = true;
        for (let w = 0; w < 5; w++) {
          const ds = cur.toISOString().slice(0, 10), k = idx[ds], dd = +ds.slice(8), lab = (dd === 1 || f ? +ds.slice(5, 7) + '/' : '') + dd;
          if (k != null) f = false;
          if (k == null) r += '<div class="mc-c is-off">' + (cur >= D0 && cur <= D1 ? '<span class="mc-d">' + lab + '</span><span class="mc-x">休</span>' : '') + '</div>';
          else {
            const p = btPh(k);
            r += '<button type="button" class="mc-c' + (k === kd ? ' is-on' : '') + '" data-btday="' + k + '" style="--pc:' + (PH_C[p] || C.ink3) + '" aria-pressed="' + (k === kd) + '" title="' + ds + ' ' + p + ' ' + B.s[k] + '">' +
              '<span class="mc-d">' + lab + (k === pkD ? ' <i class="mc-pk">峰</i>' : k === trD ? ' <i class="mc-tr">谷</i>' : '') + '</span><b class="mc-s">' + (B.s[k] == null ? '—' : B.s[k]) + '</b><span class="mc-p">' + p + '</span></button>';
          }
          cur.setUTCDate(cur.getUTCDate() + 1);
        }
        cur.setUTCDate(cur.getUTCDate() + 2);
        rowsC += r;
      }
      cal = '<div class="mc-box" id="mc-box"><div class="mc">' + '一二三四五'.split('').map(x => '<div class="mc-wk">' + x + '</div>').join('') + rowsC + '</div></div>';
      dayLine = btDayLine(kd);
    }
    const cb0 = $('#mc-box'), calKeep = cb0 && +cb0.dataset.ka === (sel ? sel.ka : -1) ? cb0.scrollTop : null;
    box.innerHTML = cmpRow + chart + pick + '<div class="cyc-grid"><div class="cyc-det">' + cal + dayLine + '</div><div class="cyc-det">' + det + '</div></div>' + (stT ? '<div class="cyc-st">' + stT + '</div>' : '');
    const cb = $('#mc-box');
    if (cb) {
      cb.dataset.ka = sel.ka;
      const grid = cb.closest('.cyc-grid'), left = grid.children[0], right = grid.children[1];
      cb.style.maxHeight = matchMedia('(min-width: 1101px)').matches ? Math.max(280, right.offsetHeight - (left.offsetHeight - cb.offsetHeight)) + 'px' : '';
      const on = cb.querySelector('.is-on');
      cb.scrollTop = calKeep != null ? calKeep : on ? on.offsetTop - (cb.clientHeight - on.offsetHeight) / 2 : 0;
    }
    if (state.btMode === '各轮对比') { drawBtOv(B, cyc, sel, co); return; }
    /* 主图：每天的情绪分（平滑曲线，线色 = 当天阶段）；每轮的波谷（绿点，本轮起点）和波峰（红点，本轮情绪最高的一天，标“第 N 轮”）；
       中位线 50、波峰均线、波谷均线。固定显示 BT_WIN 个交易日，左右拖动查看其他时间 */
    const d = B.d, pieces = [];
    for (let k = 0; k < n; k++) { const p = btPh(k), r = pieces[pieces.length - 1]; if (r && r.p === p) r.lte = k; else pieces.push({ p, gte: k, lte: k, color: PH_C[p] || C.ink3 }); }
    const ex = all.map(btExt), pk = ex.map(x => x.pk), tr = ex.map(x => x.tr);
    const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
    const pkAvg = Math.round(mean(pk.map(k => B.s[k]))), trAvg = Math.round(mean(tr.map(k => B.s[k])));
    const WN = btWinN(), win = state.btWin && state.btWin[1] <= n - 1 && state.btWin[1] - state.btWin[0] === WN - 1 ? state.btWin : [Math.max(0, n - WN), n - 1];
    const hl = c => c === sel;
    mk('bt-chart', {
      tooltip: axisTip({ formatter: ps => { const k = ps[0].dataIndex, c = btCycOf(all, k); return '<b>' + d[k] + '</b>　' + (btPh(k) || '') + (c ? '　第 ' + c.no + ' 轮' : '') + '<br>情绪分 ' + (B.s[k] == null ? '—' : B.s[k]) +
        '<br>涨停 ' + B.zt[k] + ' · 跌停 ' + B.dt[k] + ' · 最高 ' + B.h[k] + ' 板' + (B.top[k] ? '（' + esc(B.top[k]) + '）' : ''); } }),
      grid: { left: 40, right: 86, top: 28, bottom: 44 },
      xAxis: catAxis(d, { boundaryGap: false, axisLabel: Object.assign({ formatter: x => +x.slice(5, 7) + '/' + +x.slice(8) }, TXT) }),
      yAxis: valAxis({ min: 0, max: 100, interval: 20 }),
      visualMap: { show: false, dimension: 0, seriesIndex: 0, pieces: pieces.map((r, i) => i < pieces.length - 1 ? { gte: r.gte - (i ? 0.5 : 1), lt: r.lte + 0.5, color: r.color } : { gte: r.gte - 0.5, lte: n, color: r.color }) },
      dataZoom: [{ type: 'inside', startValue: win[0], endValue: win[1], zoomLock: true, moveOnMouseWheel: true },
        { type: 'slider', startValue: win[0], endValue: win[1], zoomLock: true, brushSelect: false, height: 14, bottom: 6, showDetail: false, borderColor: 'transparent', fillerColor: 'rgba(42,98,184,.15)', handleSize: 0 }],
      series: [{ name: '情绪分', type: 'line', data: B.s, smooth: 0.35, smoothMonotone: 'x', showSymbol: false, lineStyle: { width: 2.4 },
        markPoint: { data: [].concat.apply([], all.map((c, i) => [
          { coord: [tr[i], B.s[tr[i]]], symbol: 'circle', symbolSize: hl(c) ? 13 : 10, itemStyle: { color: '#22b55e', borderColor: '#fff', borderWidth: 1.5 }, label: { show: false } },
          { coord: [pk[i], B.s[pk[i]]], symbol: 'circle', symbolSize: hl(c) ? 13 : 10, itemStyle: { color: '#ef4444', borderColor: '#fff', borderWidth: 1.5 },
            label: { show: true, position: 'top', formatter: '第' + c.no + '轮', color: hl(c) ? C.ink : C.ink2, fontSize: 12, fontWeight: hl(c) ? 600 : 400 } }])) },
        markArea: sel ? { silent: true, itemStyle: { color: 'rgba(42,98,184,.07)' }, data: [[{ xAxis: sel.ka }, { xAxis: sel.kb }]] } : undefined,
        markLine: { silent: true, symbol: 'none', data: [
          { yAxis: 50, lineStyle: { type: 'dotted', color: '#6b7488', width: 1.5 }, label: { formatter: '中位线', color: C.ink3, fontSize: 11 } },
          { yAxis: pkAvg, lineStyle: { type: 'dashed', color: '#ef4444', width: 1 }, label: { formatter: '波峰均线 ' + pkAvg, color: '#ef4444', fontSize: 11 } },
          { yAxis: trAvg, lineStyle: { type: 'dashed', color: '#22b55e', width: 1 }, label: { formatter: '波谷均线 ' + trAvg, color: '#16a34a', fontSize: 11 } }] } }]
    });
    const ch = charts['bt-chart'];
    if (ch) {
      ch.off('datazoom');
      ch.on('datazoom', () => { const z = ch.getOption().dataZoom[0]; state.btWin = [z.startValue, z.endValue]; });
      ch.getZr().off('click');
      ch.getZr().on('click', ev => {
        const pt = [ev.offsetX, ev.offsetY];
        if (!ch.containPixel('grid', pt)) return;
        const k = Math.round(ch.convertFromPixel({ seriesIndex: 0 }, pt)[0]), c = btCycOf(all, k);
        if (c) selCyc(c.ka, k);
      });
    }
  }
  /* 各轮对比：每轮一组柱子（升温期、退潮期的指数涨跌），折线为本轮涨停家次 */
  function drawBtOv(B, cyc, sel, co) {
    const lab = cyc.map(c => '第' + c.no + '轮\n' + B.d[c.ka].slice(2, 7).replace('-', '.'));
    const op = c => (c === sel ? 1 : 0.4);
    mk('bt-ov', {
      grid: { left: 44, right: 44, top: 34, bottom: 40 }, legend: legend({ data: ['升温期指数涨跌', '退潮期指数涨跌', '涨停家次'] }),
      tooltip: axisTip({ axisPointer: { type: 'shadow' }, formatter: ps => { const c = cyc[ps[0].dataIndex]; return '第 ' + c.no + ' 轮 ' + B.d[c.ka] + ' → ' + B.d[c.kp] + ' → ' + (c.ph ? '至今' : B.d[c.kb]) + '<br>升温 ' + c.up + ' 天 ' + pct(c.ixU, 1) + '｜退潮 ' + c.dn + ' 天 ' + pct(c.ixD, 1) + '<br>涨停 ' + c.ztAll + ' 家次 · 最高 ' + c.h + ' 板' + (c.lead[0] ? ' · 龙头 ' + esc(co(c.lead[0].c)[0]) : ''); } }),
      xAxis: catAxis(lab, { axisLabel: Object.assign({ interval: 0, lineHeight: 15 }, TXT) }),
      yAxis: [valAxis({ axisLabel: Object.assign({ formatter: v => v + '%' }, TXT) }), valAxis({ position: 'right', splitLine: { show: false }, minInterval: 1 })],
      series: [
        { name: '升温期指数涨跌', type: 'bar', barMaxWidth: 22, data: cyc.map(c => ({ value: c.ixU, itemStyle: { color: C.amber, opacity: op(c), borderRadius: 3 } })), itemStyle: { color: C.amber } },
        { name: '退潮期指数涨跌', type: 'bar', barMaxWidth: 22, data: cyc.map(c => ({ value: c.ixD, itemStyle: { color: '#8a93a6', opacity: op(c), borderRadius: 3 } })), itemStyle: { color: '#8a93a6' } },
        { name: '涨停家次', type: 'line', yAxisIndex: 1, data: cyc.map(c => c.ztAll), symbol: 'circle', symbolSize: 7, lineStyle: { width: 1.5, color: C.up }, itemStyle: { color: C.up } }
      ]
    });
    const ov = charts['bt-ov'];
    if (ov) {
      ov.getZr().off('click');
      ov.getZr().on('click', ev => {
        const pt = [ev.offsetX, ev.offsetY];
        if (!ov.containPixel('grid', pt)) return;
        const c = cyc[Math.round(ov.convertFromPixel({ seriesIndex: 0 }, pt)[0])];
        if (c) selCyc(c.ka);
      });
    }
  }
  on.btMode = drawBt;
  function renderOverview(el) {
    const themes = ['世界模型', '物理AI', '机器人'], markets = ['全球', '美股', '港股', 'A股'];
    const board = '<div class="bd-scroll" id="board"><div class="board"><div class="bd-h"></div>' + markets.map(m => '<div class="bd-h">' + m + '</div>').join('') +
      themes.map(t => '<div class="bd-t">' + t + '</div>' + markets.map(m => boardCell(L.board.find(b => b.theme === t && b.market === m))).join('')).join('') + '</div></div>';

    el.innerHTML = pageHead('00', '总览', '行业正在发生什么', '物理AI板块今日盘面、自选标的、最新新闻、接下来的催化、国内外舆情，以及三个主题在四个市场的指数。') +
      '<div class="rt-bar" id="rt-bar" aria-live="polite"></div>' +
      '<div class="grid">' +
      (L.tape && L.tape.ok ? card({ title: '今日盘面', id: 'mood-card',
        sub: '物理AI候选池 A 股 ' + L.tape.n + ' 只（核心 ' + L.tape.nCore + '、观察池 ' + L.tape.nWatch + '）· ' + L.tape.asOf + (L.tape.live ? (L.tape.live >= '15:00' ? ' 收盘' : ' 盘中 ' + L.tape.live) : ' 收盘'),
        tools: '<div class="tools mood-tools" id="mood-tools"></div>', body: '<div id="mood"></div>', demo: 'live', live: L.tape.live, upd: L.tape.live ? L.tape.asOf : '', src: '新浪财经、腾讯财经（前复权日线）；东方财富（涨停池、炸板池、盘口异动）；iFinD（涨停原因类别）',
        method: '范围：物理AI候选池中的 A 股。涨停、炸板、跌停按前复权日线的涨跌幅推算（与涨停价相差 0.2 个百分点以内算触及），主板 10%、创业板和科创板 20%、北交所 30%，上市前 5 个交易日不计；不是交易所逐笔数据，尾盘封板、盘中多次开板等细节看不出。' +
          '封板率 = 涨停 ÷（涨停 + 炸板）。赚钱效应 = 昨日涨停股今天的涨跌幅（中位数、均值、翻红率即收红的比例）。晋级率 = 昨天 N 板的股票今天继续涨停的比例。板块强弱按产业链六个环节等权平均。成交额 = 各股前复权收盘价 × 成交量之和（估算），与前 20 个交易日均值相比 ≥1.3 倍记放量、≤0.8 倍记缩量。相对大盘 = 候选池等权涨跌减中证全指涨跌；近 5 日为各股 5 日涨跌的平均减中证全指 5 日涨跌。“5天N板”= 近 5 个交易日（含今天）的涨停次数；近 5 日多次涨停 = 涨停 ≥2 次但今天没有涨停。环节量能 = 环节当日成交额 ÷ 前 20 日均值。涨停原因、首次封板时间、炸板次数、盘口异动只有当天的数据，不进情绪分和走势图。' + L.tape.rule }) : '') +
      card({ title: '自选与标注', sub: '自选标的的表现和分析师标注；自选保存在本机浏览器', body: '<div id="watch"></div>' }) +
      card({ span: 8, title: '行业新闻', sub: '近 7 天',
        tools: '<div class="tools">' + seg('newsDays', ['7天', '3天', '今天'], state.newsDays, '时间') + seg('newsRegion', ['全部', '国内', '海外'], state.newsRegion, '地区') + seg('newsTag', ['全部', '产品', '资本', '市场', '政策', '动态'], state.newsTag, '新闻类别') + '</div>',
        body: '<ul class="news" id="news"></ul><div class="more-row"><button type="button" class="btn-more" data-more="newsMore"></button></div>',
        src: '财联社电报，东方财富、同花顺、富途全球快讯，东方财富个股新闻，同花顺问财新闻检索，36氪，Google DeepMind 与 NVIDIA 官方博客，IEEE Spectrum 机器人频道', demo: 'live',
        method: '检索：财联社电报、三家全球快讯和 36氪按中文关键词筛选，东方财富个股新闻取核心成分和研报点名的 A 股、再按关键词筛选，海外官方博客和 IEEE Spectrum 按英文关键词筛选；去重后保留近 7 天，最多 60 条。归类：' +
          (L.llm && L.llm.ok ? '类别、是否可能构成催化和中文翻译由 ' + L.llm.model + ' 判断。' : '大模型接口未生效，类别按关键词规则判定：含融资、收购、上市等为“资本”，含涨停、股价、板块等为“市场”，含发布、开源、量产、订单等为“产品”，其余为“动态”；海外新闻暂无翻译。') +
          '每条新闻的入选理由（命中的关键词、关联标的）和原文链接见下方“新闻入选记录”。' }) +
      card({ span: 4, title: '催化日历', sub: '接下来的大会、发布和财报，附往届表现和相关标的',
        tools: '<div class="tools">' + seg('calRegion', ['全部', '国内', '海外'], state.calRegion, '地区') + seg('calGrade', ['全部', 'S/A'], state.calGrade, '级别') + '</div>',
        body: '<div id="cal" class="cc"></div>', demo: 'manual', src: '日程人工维护，“预计”为按往年惯例推算；往届和实际表现来自事件回溯',
        method: '倒计时按北京时间计算。往届表现：先找事件库里同名的往届事件（如 GTC 2025、GTC 2026），没有再找同一发起方的同类事件，列 A 股物理AI指数成分的次日平均超额；都没有时退回同类事件的整体统计。除人工维护的日程外，每日任务还会从新闻标题里用大模型抽取预告的未来日程（标“新闻自动识别，待核实”），并从 iFinD 取指数成分的年报预约披露日期；日程过去后若事件库里没有，自动转为待确认事件。相关标的：人工指定的优先；否则取往届事件（不足 2 次时用同一发起方的事件，含未通过筛选的）里次日平均超额最高的 3 只 A 股成分，至少 2 次事件才计。日期过去 14 天内放在“刚发生”，对照事件库里前后 3 天内的同一事件的实际反应。' }) +
      (L.research && L.research.ok ? card({ title: '研报与公告', sub: '近 90 天；研报为主题研报，公告与调研为 A 股公司公告和调研纪要里提到主题的段落',
        tools: '<div class="tools">' + seg('resDays', ['90天', '30天', '7天'], state.resDays, '时间') + seg('resTab', ['研报', '公告与调研'], state.resTab, '类型') + '</div>', body: '<ul class="news res" id="res"></ul><div class="more-row"><button type="button" class="btn-more" data-more="resMore"></button></div>',
        demo: 'live', src: '同花顺问财（研报、上市公司公告检索）', method: L.research.rule }) : '') +
      card({ span: 6, title: '国内舆情', sub: '标的池内 A 股在两个社区的热度', body: '<div id="cn"></div>', demo: 'live', src: '东方财富股吧人气榜、雪球关注热度', method: '百度指数和微信指数没有免费接口，暂缺。' }) +
      card({ span: 6, title: '海外舆情', sub: 'Hacker News 上相关帖子的数量和近 30 天的高分帖子', body: '<div id="hn"></div>', demo: 'live', src: 'Hacker News（Algolia 搜索接口）' }) +
      card({ title: '指数看板', sub: '三个主题、四个市场；点击任意一格，下方显示该指数包含哪些公司、各自权重和走势',
        tools: '<div class="tools idx-tools">' + seg('idxRange', RANGES, state.idxRange, '区间') + '<span id="idx-custom"></span></div>', body: board + '<div class="idx-detail" id="idx-detail" aria-live="polite"></div>', demo: 'live',
        src: '中证指数公司（官方主题指数成分）、券商研报（点名公司）、新浪财经（行情）、iFinD（市值与估值）、东方财富（主营构成）',
        method: '编制规则：' + L.rule + '。全球指数为已编制的分市场指数（至少两个）按日收益等权合成，各市场用本币收益，未做汇率调整。成分分层用的是当前的业务纯度和来源，回算历史时沿用当前分层（有前视偏差）；历史市值按“现价市值 × 当时价格 / 现价”估算，未考虑股本变动；成交额按前复权收盘价 × 成交量估算。天娱数科已公告澄清无相关收入，不纳入。A 股机器人指数另画中证机器人指数 H30590 作参照。' }) +
      (L.moodbt && L.moodbt.ok ? card({ title: '情绪周期', sub: '每天的情绪分和阶段；一轮 = 从低点升温到高点、再退潮到下一个低点',
        tools: '<div class="tools">' + seg('btMode', ['按天', '各轮对比'], state.btMode, '视图') + '</div>',
        body: '<div id="bt"></div>', demo: 'live', src: '新浪财经、腾讯财经（前复权日线）',
        method: '情绪分口径同“今日盘面”，往前补算到行情起点；每天要和前 ' + L.moodbt.win + ' 个交易日比较，所以从 ' + L.moodbt.d[0] + ' 起才有分数。周期切分：情绪分做 ' + L.moodbt.ema + ' 日指数平滑，平滑值升破 ' + L.moodbt.hi + ' 进入升温，此前的最低点为本轮起点；升温中的最高点为本轮高点；平滑值跌破 ' + L.moodbt.lo + ' 后开始寻找下一个低点，下一轮起点即本轮终点。最后一轮在下一次升温出现前，低点尚未确认，标“退潮中”或“升温中”。每天的阶段：平滑值从最近高点回落超过 8 分记为转弱、从最近低点回升超过 8 分记为转强；平滑值 ≤35 记冰点；转强时 35–50 为修复、50–62 为发酵、≥62 为高潮；转弱时 ≥50 为分歧、35–50 为退潮（档位越线 2 分才切换，避免来回跳）。阶段规则参考短线复盘的常见划分，是经验口径。图中红点（日历“峰”）为每轮原始情绪分最高的一天，绿点（日历“谷”）为本轮起点起 5 天内最低的一天；波峰均线、波谷均线为全部轮次红点、绿点的平均值。' +
          '涨停峰值为本轮单日涨停家数最多的一天；龙头为本轮连板最高的股票（并列最多列 3 只），“之后 5 日”从它达到最高板那天收盘起算。主线为本轮各产业链环节的涨停家次。核心票按本轮涨停次数、最高连板、升温期涨幅排序，涨停股不足 10 只时用升温期涨幅补足；升温期从低点收盘算到高点收盘，退潮期从高点收盘算到终点收盘。指数为 A股物理AI指数。' +
          '局限：情绪分是相对近 ' + L.moodbt.win + ' 个交易日的分位，不同年份的同一分数热度不完全可比；候选池用的是现在的名单，回看历史时漏掉了当时热门、后来不在名单里的公司（前视偏差）；涨停按日线涨跌幅推算。' }) : '') +
      '</div>';
    if (L.tape && L.tape.ok) drawMood();
    drawIdxCustom(); drawIndex(); drawBt(); drawWatch(); drawNews(); drawCal(); if ($('#res')) drawRes(); drawCn(); drawHn(); drawRtBar();
  }
  const MOOD_C = { 冰点: '#2a62b8', 偏冷: '#6b8fc9', 中性: '#6b7488', 偏热: '#d98600', 高潮: '#c5302b' };
  function moodBadge(t) {
    if (!t || t.score == null) return '';
    const parts = t.parts.map(x => x.t + ' ' + (x.p == null ? '无样本' : x.p)).join('；');
    return '<div class="mood-badge" style="--mc:' + MOOD_C[t.label] + '" title="情绪分构成（近 60 日分位）：' + esc(parts) + '"><span class="mood-l">' + esc(t.label) + '</span><span class="mood-s">情绪分 ' + t.score + '</span></div>';
  }
  function moodMovers(m) {
    const s = m.series, since = m.upto > 0 ? s[m.upto - 1].d : m.asOf;
    const news = name => L.news.filter(n => (n.tk || []).indexOf(name) > -1 && n.t.slice(0, 10) >= since && n.t.slice(0, 10) <= m.asOf);
    const sg = v => (v == null ? '—' : '<span class="' + dir(v) + '">' + pct(v, 2) + '</span>');
    const cols = [
      { k: 'n', t: '公司', cls: 'strong nowrap', f: r => '<span class="' + (r.tier === 'core' ? 'mood-core' : '') + '" title="' + (r.tier === 'core' ? '核心指数成分' : '观察池') + '">' + esc(r.n) + '</span> <span class="muted">' + esc(r.c) + '</span>' },
      { k: 'l', t: '环节', cls: 'nowrap muted' },
      { k: 'chg', t: '涨跌', num: true, f: r => sg(r.chg) + (r.zt ? ' <span class="tag tag--now">涨停</span>' : r.zb ? ' <span class="tag">炸板</span>' : '') },
      { k: 'vr', t: '量比', num: true, f: r => (r.vr == null ? '—' : '<span class="' + (r.vr >= 2 ? 'strong' : '') + '">' + r.vr.toFixed(2) + '</span>') },
      { k: 'amt', t: '成交额', num: true, f: r => (r.amt == null ? '—' : r.amt.toFixed(1) + ' 亿') },
      { k: 'nw', t: '涨停原因 / 新闻', f: r => { if (r.why) return '<span class="mood-why">' + esc(r.why) + '</span>'; const ns = news(r.n); return ns.length ? ns.slice(0, 1).map(n => '<a href="' + esc(n.url) + '" target="_blank" rel="noopener" title="' + esc(n.t + ' ' + n.src) + '">' + esc(n.title.length > 22 ? n.title.slice(0, 22) + '…' : n.title) + '</a>').join('') : '<span class="muted">—</span>'; } }
    ];
    return '<div class="mood-movers"><div><div class="block-h">今日涨幅前 5</div>' + table(cols, m.movers.up) + '</div>' +
      '<div><div class="block-h">今日跌幅前 5</div>' + table(cols, m.movers.down) + '</div></div>' +
      '<p class="mood-parts">量比 = 今日成交量 ÷ 前 5 个交易日平均成交量，≥2 加粗；成交额由收盘价 × 成交量估算；涨停原因来自 iFinD 的“涨停原因类别”，没有时显示前一交易日以来标题点名该公司的新闻。</p>';
  }
  /* 交易日回看：state.moodDay 为空时看最新一天，否则看 tape.days 里那一天的盘面 */
  function moodView() {
    const T = L.tape, d = state.moodDay, x = d && T.days && T.days[d], k = d ? T.series.findIndex(r => r.d === d) : -1;
    if (!x || k < 0 || d === T.asOf) return Object.assign({}, T, { upto: T.series.length - 1 });
    return Object.assign({}, T, x, { asOf: d, live: '', past: true, moves: undefined, upto: k });
  }
  function moodDays() {
    const T = L.tape;
    return T.series.map(r => r.d).filter(d => d === T.asOf || (T.days && T.days[d])).reverse();
  }
  function setMoodDay(d) {
    state.moodDay = d === L.tape.asOf ? '' : d || '';
    drawMood();
  }
  function moodSub(m) {
    return '物理AI候选池 A 股 ' + m.n + ' 只（核心 ' + m.nCore + '、观察池 ' + m.nWatch + '）· ' + m.asOf + (m.past ? ' 收盘（回看）' : m.live ? (m.live >= '15:00' ? ' 收盘' : ' 盘中 ' + m.live) : ' 收盘');
  }
  function drawMood() {
    const m = moodView(), t = m.today, y = m.yday, k = m.upto, s = m.series;
    const ds = moodDays(), cur = m.asOf, at = ds.indexOf(cur);
    $('#mood-tools').innerHTML = '<div class="mood-day" role="group" aria-label="交易日回看">' +
      '<button type="button" class="btn-more mday-b" data-mday="1"' + (at >= ds.length - 1 ? ' disabled' : '') + ' aria-label="前一交易日">‹</button>' +
      '<select class="dp-sel" id="mood-day" aria-label="选择交易日">' + ds.map((d, i) => '<option value="' + d + '"' + (d === cur ? ' selected' : '') + '>' + d + (i === 0 ? (L.tape.live && L.tape.live < '15:00' ? ' 盘中' : '') + '（最新）' : '') + '</option>').join('') + '</select>' +
      '<button type="button" class="btn-more mday-b" data-mday="-1"' + (at <= 0 ? ' disabled' : '') + ' aria-label="后一交易日">›</button></div>' + moodBadge(t);
    const sub = $('#mood-card .sub'); if (sub) sub.textContent = moodSub(m);
    const sg = v => (v == null ? '—' : '<span class="' + dir(v) + '">' + pct(v, 2) + '</span>');
    const dlt = (a, b, unit) => (a == null || b == null ? '' : ' <span class="muted">较前日 ' + (a - b > 0 ? '+' : '') + (Math.round((a - b) * 10) / 10) + (unit || '') + '</span>');
    const rel = (v, l) => l + (v >= 0 ? '跑赢 ' : '跑输 ') + '<span class="' + dir(v) + '">' + Math.abs(v).toFixed(2) + '</span> 点';  /* 相对中证全指 */
    const tile = (l, v, sub) => '<div class="mood-t"><div class="stat-l">' + l + '</div><div class="stat-v">' + v + '</div><div class="stat-l">' + sub + '</div></div>';
    const me = t.me, pr = t.promo;
    const tiles = '<div class="mood-tiles">' +
      tile('涨跌面', '<span class="up">' + t.adv + '</span> / <span class="down">' + t.dec + '</span>', '上涨占比 ' + (t.upRatio == null ? '—' : t.upRatio + '%') + '<br>前日 ' + (y.upRatio == null ? '—' : y.upRatio + '%')) +
      tile('相对大盘', t.rel == null ? '—' : '<span class="' + dir(t.rel) + '">' + (t.rel > 0 ? '+' : '') + t.rel.toFixed(2) + '</span><small> 点</small>',
        '等权 ' + sg(t.avg) + ' · 全指 ' + sg(t.bench) + '<br>' + (m.rel5 ? '近 5 日' + rel(m.rel5.rel, '') : '')) +
      tile('成交额', t.amt == null ? '—' : Math.round(t.amt).toLocaleString() + ' 亿', (t.amtR == null ? '' : (t.live ? '按已交易时间折算，' : '') + '20 日均值的 ' + t.amtR.toFixed(2) + ' 倍 · <b>' + (t.amtR >= 1.3 ? '放量' : t.amtR <= 0.8 ? '缩量' : '平量') + '</b>') +
        '<br>前日 ' + (k > 0 && s[k - 1].amt != null ? Math.round(s[k - 1].amt).toLocaleString() + ' 亿' : '—') + ' ' + spark(s.slice(0, k + 1).map(x => x.amt), 64, 16, '成交额走势')) +
      tile('涨停 / 跌停', '<span class="up">' + t.zt + '</span> / <span class="down">' + t.dt + '</span>', '炸板 ' + t.zb + ' · 封板率 ' + (t.seal == null ? '—' : t.seal + '%') + '<br>封板率 20 日均 ' + (m.seal20 == null ? '—' : m.seal20 + '%')) +
      tile('连板高度', t.height ? t.height + ' 板' : '—', (m.ladder.length && m.ladder[0].h > 1 ? esc(m.ladder[0].names.slice(0, 3).map(x => x.n).join('、')) + (m.ladder[0].names.length > 3 ? ' 等 ' + m.ladder[0].names.length + ' 只' : '') : '今天没有连板股') + '<br>2 板以上 ' + t.ge2 + ' 只') +
      tile('赚钱效应', me ? sg(me.med) : '—', me ? '昨日涨停 ' + me.n + ' 只的今日中位数<br>均值 ' + sg(me.avg) + ' · 翻红率 ' + me.red + '%' : '昨天没有涨停股<br>无样本') +
      tile('晋级率', t.promoAll == null ? '—' : t.promoAll + '%', pr ? Object.keys(pr).filter(k => pr[k][1]).map(k => k + ' ' + pr[k][0] + '/' + pr[k][1]).join(' · ') + '<br>昨日涨停 ' + me.n + ' 只，今日再涨停 ' + me.again + ' 只' : '昨天没有涨停股<br>无样本') +
      '</div>';
    const parts = '<p class="mood-parts">今日情绪分 <b>' + (t.score == null ? '—' : t.score) + '</b>（' + esc(t.label || '—') + (y.score != null ? '，前日 ' + y.score + ' ' + esc(y.label) : '') + '）= 平均（' +
      t.parts.map(x => esc(x.t) + ' ' + (x.p == null ? '<span class="muted">无样本</span>' : '<b>' + x.p + '</b>')).join(' · ') + '）；各项为近 60 个交易日中的分位</p>';
    const tipOf = x => [x.tier === 'core' ? '核心指数成分' : '观察池', x.why, x.first ? '首次封板 ' + x.first + (x.last && x.last !== x.first ? '，最后封板 ' + x.last : '') : '', x.open ? '炸板 ' + x.open + ' 次' : '', x.fund ? '封单 ' + x.fund + ' 亿' : '', x.z5 >= 2 ? '近 5 日 ' + x.z5 + ' 次涨停' : ''].filter(Boolean).join('｜');
    /* “5天N板”只在近 5 日涨停次数多于当前连板高度时标出（如 2 板但 5 天 3 板），避免和连板数重复 */
    const chip = (x, h) => '<span class="mood-chip' + (x.tier === 'core' ? ' is-core' : '') + '" title="' + esc(tipOf(x)) + '">' + esc(x.n) + (x.z5 >= 2 && x.z5 > (h || 0) ? '<em>5天' + x.z5 + '板</em>' : '') + '</span>';
    const line = (x, h) => '<div class="mood-li">' + chip(x, h) + (x.why ? '<span class="mood-why">' + esc(x.why) + '</span>' : '') + (x.first ? '<span class="muted tnum">' + x.first + (x.open ? ' · 炸' + x.open : '') + '</span>' : '') + '</div>';
    /* 涨停原因按“+”拆开计数，看今天的涨停集中在哪些题材 */
    const tc = {};
    m.ladder.forEach(r => r.names.forEach(x => (x.why || '').split('+').map(w => w.trim()).filter(Boolean).forEach(w => { tc[w] = (tc[w] || 0) + 1; })));
    const topics = Object.keys(tc).sort((a, b) => tc[b] - tc[a]).slice(0, 6);
    const ladder = (topics.length ? '<div class="mood-topics"><span class="muted">涨停题材</span>' + topics.map(w => '<span>' + esc(w) + ' <b>' + tc[w] + '</b></span>').join('') + '</div>' : '') +
      (m.ladder.length ? m.ladder.map(r => '<div class="mood-lad"><div class="mood-h"><b>' + (r.h > 1 ? r.h + ' 板' : '首板') + '</b><span class="muted">' + r.names.length + ' 只' + (r.from != null ? ' · ' + (r.h - 1) + '进' + r.h + ' ' + r.names.length + '/' + r.from : '') + '</span></div>' +
          (r.names.length <= 8 ? r.names.map(x => line(x, r.h)).join('') : '<div>' + r.names.map(x => chip(x, r.h)).join('') + '</div><p class="mood-parts">鼠标停在名称上看涨停原因和封板时间</p>') + '</div>').join('')
        : '<p class="note">今天候选池里没有涨停股。</p>') +
      (m.trend && m.trend.length ? '<div class="mood-lad"><div class="mood-h"><b>近 5 日多次涨停</b><span class="muted">今天未涨停 · ' + m.trend.length + ' 只</span></div><div>' + m.trend.map(x => chip(x).replace('</span>', ' ' + (x.chg == null ? '' : '<i class="' + dir(x.chg) + '">' + pct(x.chg, 1) + '</i>') + '</span>')).join('') + '</div></div>' : '') +
      (m.broke.length ? '<div class="mood-lad"><div class="mood-h"><b>炸板</b><span class="muted">' + m.broke.length + ' 只</span></div><div>' + m.broke.map(x => chip(x, 99)).join('') + '</div></div>' : '') +
      (m.down.length ? '<div class="mood-lad"><div class="mood-h"><b class="down">跌停</b><span class="muted">' + m.down.length + ' 只</span></div><div>' + m.down.map(x => chip(x, 99)).join('') + '</div></div>' : '') +
      '<p class="mood-key"><span class="mood-chip is-core">核心</span><span class="mood-chip">观察池</span></p>';
    const maxAbs = Math.max.apply(null, m.layers.map(r => Math.abs(r.avg || 0)).concat([1]));
    const layers = '<div class="mood-themes">' + m.themes.map(x => '<span>A股' + esc(x.t) + '指数 ' + sg(x.day) + '</span>').join('') + '</div>' +
      table([
        { k: 'l', t: '环节', cls: 'strong nowrap', f: r => esc(r.l) + ' <span class="muted">' + r.n + '</span>' },
        { k: 'avg', t: '今日', num: true, f: r => '<span class="mood-bar ' + (r.avg >= 0 ? 'is-up' : 'is-down') + '"><i style="width:' + Math.round(Math.abs(r.avg) / maxAbs * 100) + '%"></i></span>' + sg(r.avg) },
        { k: 'up', t: '上涨占比', num: true, f: r => r.up + '%' },
        { k: 'zt', t: '涨停', num: true },
        { k: 'amt', t: '成交额', num: true, f: r => (r.amt == null ? '—' : Math.round(r.amt) + ' 亿') },
        { k: 'amtR', t: '量能', num: true, f: r => (r.amtR == null ? '—' : '<span class="' + (r.amtR >= 1.3 ? 'up' : r.amtR <= 0.8 ? 'down' : '') + '" title="今日成交额 ÷ 前 20 日均值">' + r.amtR.toFixed(2) + '×</span>') },
        { k: 'd5', t: '近 5 日', num: true, f: r => sg(r.d5) },
        { k: 'lead', t: '领涨', cls: 'nowrap', f: r => esc(r.lead.n) + ' <span class="' + dir(r.lead.chg) + '">' + pct(r.lead.chg, 1) + '</span>' }
      ], m.layers);
    const MV = { 封涨停板: 'up', 打开涨停板: '', 火箭发射: 'up', 大笔买入: 'up', 高台跳水: 'down', 大笔卖出: 'down', 封跌停板: 'down' };
    const moves = m.past ? '<p class="note">盘口异动只有最新一个交易日的数据。</p>' : m.moves == null ? '<p class="note">本次没有取到盘口异动（交易时间内或接口失败时不显示）。</p>' : !m.moves.length ? '<p class="note">候选池今天没有盘口异动。</p>' :
      Object.keys(MV).map(tp => { const xs = m.moves.filter(x => x.type === tp); if (!/板$/.test(tp)) xs.sort((a, b) => b.k - a.k || (a.t < b.t ? -1 : 1)); return xs.length ? '<div class="mood-lad"><div class="mood-h"><b class="' + MV[tp] + '">' + tp + '</b><span class="muted">' + xs.length + ' 只</span></div><div>' +
        xs.slice(0, 6).map(x => '<span class="mood-chip' + (x.tier === 'core' ? ' is-core' : '') + '" title="首次 ' + x.t + '，当天共 ' + x.k + ' 次">' + esc(x.n) + ' <i class="tnum">' + x.t + (x.k > 1 ? ' ×' + x.k : '') + '</i></span>').join('') + (xs.length > 6 ? '<span class="muted"> 等 ' + xs.length + ' 只</span>' : '') + '</div></div>' : ''; }).join('') +
      '<p class="mood-parts">东方财富盘口异动，候选池内股票；封板、开板按时间排，其余按出现次数排；时间为当天首次出现，×N 为出现次数。只有当天数据。</p>';
    const rel_ = h => (m.past ? h.replace(/今日/g, '当日').replace(/今天/g, '当天').replace(/昨日|昨天/g, '前一日') : h);
    $('#mood').innerHTML = rel_(tiles +
      '<div class="mood-grid">' +
      '<div><div class="block-h">情绪走势（近 20 个交易日）</div><div class="chart" id="mood-chart" style="height:230px"></div>' + parts + '</div>' +
      '<div><div class="block-h">连板天梯与涨停原因</div>' + ladder + '</div>' +
      '</div><div class="mood-grid mood-grid--b">' +
      '<div><div class="block-h">板块强弱（产业链环节，等权）</div>' + layers + '</div>' +
      '<div><div class="block-h">盘中异动</div>' + moves + '</div>' +
      '</div>' + (m.movers ? moodMovers(m) : ''));
    mk('mood-chart', {
      grid: { left: 30, right: 34, top: 34, bottom: 24 }, legend: legend({ data: ['涨停', '炸板', '跌停', '情绪分'] }), tooltip: axisTip(),
      xAxis: catAxis(s.map(x => x.d.slice(5)), { axisLabel: Object.assign({ interval: 4 }, TXT) }),
      yAxis: [valAxis({ minInterval: 1, splitNumber: 3 }), valAxis({ min: 0, max: 100, interval: 50, splitLine: { show: false }, position: 'right' })],
      series: [barSeries('涨停', s.map(x => x.zt), C.up, { stack: 'a', barMaxWidth: 12, markArea: m.past ? { silent: true, itemStyle: { color: 'rgba(42,98,184,.10)' }, data: [[{ xAxis: s[k].d.slice(5) }, { xAxis: s[k].d.slice(5) }]] } : undefined }), barSeries('炸板', s.map(x => x.zb), '#ef9f99', { stack: 'a', barMaxWidth: 12 }),
        barSeries('跌停', s.map(x => -x.dt), C.down, { stack: 'a', barMaxWidth: 12, itemStyle: { color: C.down, borderRadius: [0, 0, 4, 4] }, tooltip: { valueFormatter: v => Math.abs(v) } }),
        lineSeries('情绪分', s.map(x => x.score), C.ink, { yAxisIndex: 1, showSymbol: false, lineStyle: { width: 1.5, color: C.ink },
          markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { type: 'dashed', color: C.axis, width: 1 }, data: [{ yAxis: 20 }, { yAxis: 80 }] } })]
    });
    const mc = charts['mood-chart'];
    if (mc) {
      mc.getZr().off('click');
      mc.getZr().on('click', ev => {
        const pt = [ev.offsetX, ev.offsetY];
        if (!mc.containPixel('grid', pt)) return;
        const i = Math.round(mc.convertFromPixel({ seriesIndex: 0 }, pt)[0]);
        if (s[i] && moodDays().indexOf(s[i].d) > -1) setMoodDay(s[i].d);
      });
    }
  }
  /* 时间筛选：从北京时间今天往前数 N 天（含今天） */
  const sinceDays = n => new Date(Date.now() + 8 * 36e5 - (n - 1) * 864e5).toISOString().slice(0, 10);
  function drawNews() {
    const from = sinceDays(state.newsDays === '今天' ? 1 : parseInt(state.newsDays, 10));
    const list = L.news.filter(n => n.t.slice(0, 10) >= from && (state.newsRegion === '全部' || n.region === state.newsRegion) && (state.newsTag === '全部' || n.tag === state.newsTag));
    const shown = state.newsMore ? list : list.slice(0, 10);
    $('#news').innerHTML = shown.map(n => '<li><time datetime="' + esc(n.t) + '">' + esc(n.t.slice(5)) + '</time><span class="tag">' + esc(n.tag) + '</span><div>' +
      '<span class="news-t">' + esc(n.zh || n.title) + '</span>' +
      (n.zh ? '<div class="news-o">' + esc(n.title) + '</div>' : '') +
      '<div class="news-m"><span>' + esc(n.src) + ' · ' + esc(n.region) + '</span>' + (n.cat ? '<span class="tag tag--now">可能催化</span>' : '') + n.tk.map(t => '<span class="chip">' + esc(t) + '</span>').join('') + '</div></div></li>').join('') ||
      '<li class="empty">这个筛选条件下没有新闻。</li>';
    const b = $('[data-more="newsMore"]');
    b.hidden = list.length <= 10;
    b.textContent = state.newsMore ? '收起' : '显示全部 ' + list.length + ' 条';
  }
  function drawRes() {
    const rep = state.resTab === '研报', from = sinceDays(parseInt(state.resDays, 10)), list = ((rep ? L.research.reports : L.research.notices) || []).filter(x => x.t.slice(0, 10) >= from);
    const shown = state.resMore ? list : list.slice(0, 8);
    $('#res').innerHTML = shown.map(x => '<li><time datetime="' + esc(x.t) + '">' + esc(x.t.slice(0, 10)) + '</time><span class="tag" title="' + esc(rep ? x.org : x.co) + '">' + esc(rep ? x.org.replace(/证券|股份有限公司|有限责任公司/g, '') : x.co) + '</span><div>' +
      (x.url ? '<a class="news-t" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' : '<span class="news-t">' + esc(x.title) + '</span>') +
      (x.summary ? '<div class="news-o">' + esc(x.summary) + '</div>' : '') +
      '<div class="news-m">' + (rep ? '' : '<span class="tag">' + esc(x.kind) + '</span>' + (x.pool ? '<span class="tag tag--blue" title="标的池内的公司">池内</span>' : '')) + '<span>' + esc([rep ? x.author : '', '检索词：' + x.q].filter(Boolean).join(' · ')) + '</span></div></div></li>').join('') ||
      '<li class="empty">近 ' + parseInt(state.resDays, 10) + ' 天没有检索到' + state.resTab + '。</li>';
    const b = $('[data-more="resMore"]');
    b.hidden = list.length <= 8;
    b.textContent = state.resMore ? '收起' : '显示全部 ' + list.length + ' 条';
  }
  on.resTab = on.resDays = () => { state.resMore = false; drawRes(); };
  /* ───── 催化日历：刚发生 / 近 30 天 / 更远；每条带倒计时、往届表现、相关标的 ───── */
  const bjToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
  const calNoCo = co => !co || co === '行业' || co === '其他' || co === '政府';
  /* 往届：同名事件（key 正则）优先，否则同一发起方的同类事件；只取日程日期 7 天以前的 */
  function calPast(c) {
    const re = c.key ? new RegExp(c.key, 'i') : null;
    const by = x => (re ? re.test(x.e.name) : !calNoCo(c.co) && x.e.co === c.co && x.e.type === c.type);
    return EVS().filter(x => dayDiff(c.when, x.e.d) > 7 && by(x));
  }
  /* 实际：日程前后 3 天内、同名或同一发起方的事件 */
  function calActual(c) {
    const re = c.key ? new RegExp(c.key, 'i') : null;
    return EVS().filter(x => Math.abs(dayDiff(x.e.d, c.when)) <= 3 && ((re && re.test(x.e.name)) || (!calNoCo(c.co) && x.e.co === c.co))).pop() || null;
  }
  const a1Of = x => (x.e.agg && x.e.agg['A股'] && x.e.agg['A股'].n ? x.e.agg['A股'].d1 : null);
  const pctB = v => '<b class="' + dir(v) + '">' + pct(v) + '</b>';
  function calHint(c) {
    const xs = calPast(c).filter(x => a1Of(x) != null);
    if (xs.length) return '往届（A 股物理AI成分次日超额）：' + xs.slice(-3).map(x => esc(x.e.name.replace(/：.*$/, '')) + ' ' + pctB(a1Of(x))).join('；') +
      (xs.length >= 3 ? '；' + xs.length + ' 次平均 ' + pctB(Math.round(mean(xs.map(a1Of)) * 10) / 10 || 0) : '');
    return hint(c.type, c.region);
  }
  /* 相关标的：人工指定优先；否则取往届或同一发起方事件里次日平均超额最高的 A 股成分 */
  function calStocks(c) {
    if (c.stocks && c.stocks.length) return c.stocks.map(n => ({ i: L.pool.findIndex(p => p.n === n), v: null })).filter(x => x.i > -1);
    const re = c.key ? new RegExp(c.key, 'i') : null;
    const prev = EVS().filter(x => x.e.d < c.when), byKey = re ? prev.filter(x => re.test(x.e.name)) : [];
    const xs = byKey.length >= 2 ? byKey : prev.filter(x => (re && re.test(x.e.name)) || (!calNoCo(c.co) && x.e.co === c.co));
    if (xs.length < 2) return [];
    return L.pool.map((p, i) => i).filter(i => L.pool[i].m === 'A股' && L.pool[i].themes.indexOf('物理AI') > -1)
      .map(i => { const vs = xs.map(x => { const z = x.cell(i); return z ? z.d1 : null; }).filter(v => v != null); return { i, v: vs.length >= 2 ? mean(vs) : null }; })
      .filter(x => x.v != null).sort((a, b) => b.v - a.v).slice(0, 3);
  }
  function calItem(c, today) {
    const dd = dayDiff(c.when, today);
    const when = dd === 0 ? '今天' : dd > 0 ? (c.sure ? '还有 ' : '约 ') + dd + ' 天' : -dd + ' 天前';
    let body = '';
    if (dd < 0) {
      const x = calActual(c), v = x ? a1Of(x) : null;
      body = x ? '<p class="cc-h cc-act">实际：A 股物理AI成分次日 ' + (v == null ? '—' : pctB(v)) + (x.e.agg['A股'].d5 != null ? '，5 日 ' + pctB(x.e.agg['A股'].d5) : '') +
        (x.pass ? '' : '<span class="muted">（未通过事件筛选）</span>') + ' <button type="button" class="btn-deep" data-gomx="' + esc(x.e.co) + '|' + x.id + '">在矩阵中查看</button></p>'
        : '<p class="cc-h muted">事件库尚未收录这次事件的反应。</p>';
    } else {
      const h = calHint(c), st = calStocks(c);
      body = (h ? '<p class="cc-h">' + h + '</p>' : '') +
        (st.length ? '<div class="cc-st"><span class="muted">相关标的</span>' + st.map(x => '<button type="button" class="chip" data-calpick="' + x.i + '|' + esc(c.co) + '" title="' +
          (x.v == null ? '人工指定' : '历史同类事件次日平均超额 ' + pct(x.v)) + '；点击加入事件矩阵">' + esc(L.pool[x.i].n) + (x.v == null ? '' : ' <span class="' + dir(x.v) + '">' + sign(x.v) + '</span>') + '</button>').join('') + '</div>' : '');
    }
    return '<li class="cc-i' + (dd < 0 ? ' is-past' : '') + '"><div class="cc-d"><b>' + esc(c.label) + '</b><small class="' + (dd >= 0 && dd <= 7 ? 'is-soon' : '') + '">' + when + '</small></div>' +
      '<div class="cc-b"><div class="cc-t">' + gradeTag(c.grade) + '<span class="tag">' + esc(c.type) + '</span>' + esc(c.title) + '</div>' +
      '<div class="cc-m">' + esc(c.region) + ' · ' + (c.auto ? '<span class="cc-est">新闻自动识别，待核实</span>' : c.sure ? '日期已公布' : '<span class="cc-est">预计</span>') + (c.src ? ' · ' + (/^https?:/.test(c.src) ? '<a href="' + esc(c.src) + '" target="_blank" rel="noopener">出处</a>' : esc(c.src)) : '') + '</div>' + body + '</div></li>';
  }
  function drawCal() {
    const today = bjToday();
    const list = L.calendar.filter(c => (state.calRegion === '全部' || c.region === state.calRegion) && (state.calGrade === '全部' || c.grade === 'S' || c.grade === 'A'));
    const past = list.filter(c => dayDiff(c.when, today) < 0 && dayDiff(c.when, today) >= -14).reverse();
    const soon = list.filter(c => dayDiff(c.when, today) >= 0 && dayDiff(c.when, today) <= 30);
    const later = list.filter(c => dayDiff(c.when, today) > 30);
    const sec = (t, xs, extra) => (xs.length ? '<div class="cc-sec">' + t + (extra || '') + '</div><ul class="cc-l">' + xs.map(c => calItem(c, today)).join('') + '</ul>' : '');
    $('#cal').innerHTML = (past.length + soon.length + later.length === 0 ? '<p class="note">暂无日程。</p>' : '') +
      sec('近 30 天', soon) + (soon.length ? '' : '<div class="cc-sec">近 30 天</div><p class="note">近 30 天没有已知日程。</p>') +
      (later.length ? '<div class="cc-sec">更远 <span class="muted">' + later.length + ' 条</span><button type="button" class="btn-more cc-more" data-more="calMore">' + (state.calMore ? '收起' : '展开') + '</button></div>' +
        (state.calMore ? '<ul class="cc-l">' + later.map(c => calItem(c, today)).join('') + '</ul>' : '<p class="cc-peek">' + later.slice(0, 4).map(c => esc(c.label) + ' ' + esc(c.title.replace(/[（(：].*$/, ''))).join('　·　') + (later.length > 4 ? '　…' : '') + '</p>') : '') +
      sec('刚发生', past, ' <span class="muted">近 14 天</span>');
  }
  function drawCn() {
    const nA = L.pool.filter(p => p.m === 'A股').length;
    const hot = L.cn.hot || [], xq = (L.cn.xq || []).slice(0, 8);
    $('#cn').innerHTML =
      '<div class="block"><div class="block-h">东方财富股吧人气榜前 100 名里的标的池成员（标的池共 ' + nA + ' 只 A 股）</div>' +
      (hot.length ? '<div class="chips">' + hot.sort((a, b) => a.rank - b.rank).map(h => '<span class="chip">第 ' + h.rank + ' 名　' + esc(h.n) + '　<b class="' + dir(h.chg) + '">' + pct(h.chg, 1) + '</b></span>').join('') + '</div>'
        : '<p class="note">本次更新没有取到人气榜（接口限流），下次更新时重试。</p>') + '</div>' +
      '<div class="block"><div class="block-h">雪球关注人数（万人），标的池内前 8 名；括号内为全市场排名</div>' +
      (xq.length ? barList(xq.map(x => ({ n: x.n, v: x.follow / 10000, rank: x.rank })), { nameW: 84, valW: 104, fmt: i => i.v.toFixed(1) + '<span class="muted">（' + i.rank + '）</span>' })
        : '<p class="note">本次更新没有取到雪球数据。</p>') + '</div>' +
      '<div class="block">' + moodBar(L.mood && L.mood.cn, '近 7 天国内新闻标题') + '</div>';
  }
  function drawHn() {
    const top = L.hn.top || [];
    $('#hn').innerHTML = '<div class="chart" id="hn-chart" style="height:190px"></div>' +
      '<div class="block-h" style="margin-top:12px">近 30 天高分帖子</div>' +
      (top.length ? '<ul class="hn">' + top.map(t => '<li><b title="' + esc(t.title) + '">' + esc(t.zh || t.title) + '</b><span>' + esc(md(t.t)) + ' · ' + t.points + ' 分 · ' + t.comments + ' 评论</span></li>').join('') + '</ul>'
        : '<p class="note">近 30 天没有达到分数门槛的相关帖子，或本次没有取到。</p>') +
      '<div class="block" style="margin-top:16px">' + moodBar(L.mood && L.mood.ov, '海外新闻与高分帖子标题') + '</div>';
    const col = [C.blue, C.amber];
    if (L.hn.series.some(s => s.data.length)) {
      mk('hn-chart', {
        grid: { left: 36, right: 12, top: 34, bottom: 26 }, legend: legend({ data: L.hn.series.map(s => s.q) }), tooltip: axisTip({ valueFormatter: v => (v == null ? '—' : v + ' 帖') }),
        xAxis: catAxis(L.hn.weeks, { boundaryGap: false, axisLabel: Object.assign({ interval: 7 }, TXT) }), yAxis: valAxis({ splitNumber: 3, minInterval: 1 }),
        series: L.hn.series.map((s, i) => lineSeries(s.q, s.data, col[i]))
      });
    } else { $('#hn-chart').outerHTML = '<p class="note">本次更新没有取到周度帖子数。</p>'; }
  }
  on.newsRegion = on.newsTag = on.newsDays = () => { state.newsMore = false; drawNews(); };
  on.calRegion = on.calGrade = drawCal;

  /* ───────────── 3 产业链与技术演进：技术部分（3.2–3.5） ───────────── */
  function techPart() {
    const maxCons = Math.max.apply(null, D.products.map(p => p.cons || 0));
    const prodTbl = table([
      { k: 'n', t: '产品', cls: 'strong' }, { k: 'org', t: '机构', cls: 'nowrap' }, { k: 't', t: '发布', cls: 'tnum nowrap muted' },
      { k: 'dur', t: '单次时长', cls: 'nowrap' },
      { k: 'cons', t: '一致性时长', cls: 'nowrap', f: r => r.cons === undefined ? '<span class="muted">未披露</span>' : r.cons == null ? '<span class="muted">不适用</span>' : '<span class="cellbar"><i style="width:' + (r.cons / maxCons * 100).toFixed(0) + '%"></i></span><span class="num">' + r.cons + ' 秒</span>' },
      { k: 'res', t: '分辨率', cls: 'nowrap', f: r => (r.res === '未披露' ? '<span class="muted">未披露</span>' : esc(r.res)) },
      { k: 'fps', t: '帧率', num: true, f: r => (r.fps === '未披露' ? '<span class="muted">未披露</span>' : esc(r.fps)) }, { k: 'act', t: '动作接口' },
      { k: 'rt', t: '实时性', cls: 'nowrap' }, { k: 'open', t: '开放方式', cls: 'nowrap' }
    ], D.products);

    RUBRIC = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">维度</th><th scope="col">5 分</th><th scope="col">3 分</th><th scope="col">1 分</th></tr></thead><tbody>' +
      D.rubric.map(r => '<tr><td class="strong">' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td><td>' + esc(r[3]) + '</td></tr>').join('') + '</tbody></table></div>' +
      '<ul class="rules"><li>每个分数至少两个互相独立的来源：官方技术报告或论文、第三方评测基准、媒体或机构的独立实测。</li>' +
      '<li>每个分数带验证状态：已交叉验证、单一来源、来源冲突。没有证据的格子不打分。</li>' +
      '<li>2 分和 4 分取相邻两档之间。可交互性和商业化程度两个轴按可观察的事实分档，例如是否量产装车、是否公开订阅。</li></ul>';

    /* 限制与指标的对应：能用 3.4 的哪条曲线观察 */
    const vidExtra = '<details class="fr-more"><summary>全部产品参数（' + D.products.length + ' 款）</summary>' + prodTbl + '</details>';
    const FORMS = [
      { title: '世界模型', sub: '可交互的视频世界模型：画面能保持一致多久、每秒能跑多少帧', fm: ['fm-cons', 'fm-fps'], extra: vidExtra,
        src: '各公司发布材料、《世界模型信息搜集》；限制来自 36氪、东吴证券、OpenAI 页面' },
      { title: '自动驾驶', sub: 'Robotaxi 的规模化程度：每周跑多少单、车队有多大', fm: ['fm-rt-week', 'fm-rt-fleet'],
        src: 'Alphabet、百度、小马智行、文远知行的财报（SEC 披露），以及 TechCrunch 等媒体' },
      { title: '人形机器人', sub: '大脑看机器人基础模型（VLA）的任务成功率，本体看价格降到多少', fm: ['fm-vla', 'fm-hum-price'],
        src: '各模型论文与代码仓库；路透、南方都市报、中新经纬、新浪财经、21世纪经济报道' }
    ];
    const formSec = F => { const ps = F.fm.map(fmById).filter(Boolean);
      return '<section class="fs-sec"><p class="fs-sub">' + esc(F.sub) + '</p>' +
        '<div class="fs-kpis">' + [].concat.apply([], ps.map(fmKpi)).map(k => '<div class="fs-k"><span>' + esc(k.lab) + '</span><b>' + esc(k.v) + '</b><small>' + esc(k.who) + '</small></div>').join('') + '</div>' +
        '<div class="fr-grid" style="--n:' + ps.length + '">' + ps.map(f => f.html).join('') + '</div>' + (F.extra || '') + '</section>'; };

    const T = L.tech;
    const html =
      (T ? card({ no: '3.2', id: 'tc-card', title: '公司技术链', sub: '上面是这家公司的产品，下面是它的事件和市场反应，最后是对产业链的影响',
          tools: seg('techCo', T.companies.map(c => c.co), state.techCo, '公司'), body: '<div id="tc-detail"></div>', demo: 'live',
          src: '公司发布材料与论文（每个节点附出处）；市场反应来自 2.1；产业链影响由事件回溯计算',
          method: '节点来自三部分：人工整理的技术节点（pipeline/techchain.json，每条附出处，未能核实的不写）、事件库里该公司的事件（日期相差 3 天以内视为同一节点）、催化日历里尚未发生的事件。事件库包括每日自动扫描收录的新事件。“产业链影响”不靠人工指定相关股票：取这家公司全部事件（含未通过筛选的），计算 A 股候选池各产业链环节成分的平均超额收益，看它的发布主要传导到哪一环；样本只含做事件回溯的成分（核心指数成分和研报点名的公司）。“市场概念板块”取同花顺概念指数，相对中证全指的超额，只代表市场炒作口径。合作方只收有公开出处的。' }) : '') +
      card({ no: '3.3', title: '路线格局', sub: '主要技术路线谁在做：重点公司深色为主力、浅色为布局，点击看 3.2；其他机构只收 2025 年 12 月以后发布或更新的模型', body: '<div id="rm-map"></div>', manual: D.asOf,
        src: '《世界模型信息搜集》表 3、各公司发布材料、研究笔记', method: '只列主要路线：按“预测什么”划分的世界模型路线中，物理仿真和语言 / 环境两条目前样本很少，不展示。标“相邻”的三条不是世界模型，但重点公司在做、事件库里也有对应事件。重点公司的路线判断来自 pipeline/techchain.json。其他机构来自人工整理的模型版图，属于重点公司的模型不重复列出；路线带 * 的不在《世界模型信息搜集》表 3 中，为初步归类，待核对。' }) +
      card({ no: '3.4', title: '能力前沿', sub: '选一个形态，看它的当前前沿和两个硬指标', tools: seg('frForm', FORMS.map(F => F.title), state.frForm, '形态'), body: '<div id="front"></div>', manual: D.asOf,
        src: FORMS.map(F => F.title + '：' + F.src).join('；'),
        method: '各形态衡量能力的口径不同，分开画。只画打开核对过出处的数字，口径冲突的在图下说明；悬停数据点看具体来源。实心点表示刷新了当时的纪录。' }) +
      card({ no: '3.5', title: '行业关键节点', sub: '重点公司的节点已在 3.2，这里是其他机构与学术界的里程碑，按时间倒序', tools: seg('tlLane', ['全部', '学术', '产品', '资本'], state.tlLane, '类别'),
        body: '<div id="ktl"></div>', manual: D.asOf, src: '公开论文、产品发布与产业事件' });
    return { html, init: () => {
      if (T) drawTechCo();
      drawRouteMap();
      FRONT = { forms: FORMS, sec: formSec };
      drawFront();
      drawKtl();
    } };
  }

  /* ───── 技术路线（3.3） ───── */
  /* 六条世界模型路线 + 重点公司在做的相邻路线 */
  function techRoutes() {
    const adj = (L.tech ? L.tech.routes : []).filter(r => !D.routes.some(x => x.name === r.k));
    return D.routes.map(r => ({ k: r.name, d: '预测' + r.target, note: r.note, sys: r.sys, adj: false }))
      .concat(adj.map(r => ({ k: r.k, d: r.d, note: '', sys: [], adj: true })));
  }
  /* 重点公司的名称片段，用来把它们从版图和时间线里剔除（已在 3.2 展示） */
  let FOCUS_TOK = null;
  function focusTok() {
    if (FOCUS_TOK) return FOCUS_TOK;
    const t = [];
    (L.tech ? L.tech.companies : []).forEach(c => {
      t.push(c.co);
      String(c.full || '').split('/').forEach(p => { p = p.trim(); if (p) t.push(p, p.split(' ')[0]); });
      c.nodes.forEach(n => { if (n.line && TC_NOT_PRODUCT.indexOf(n.line) < 0 && n.line.length >= 3) t.push(n.line); });
    });
    return (FOCUS_TOK = t.filter((x, i) => x && x.length >= 2 && t.indexOf(x) === i));
  }
  const isFocus = s => focusTok().some(t => String(s).indexOf(t) > -1);

  function drawRouteMap() {
    const cos = L.tech ? L.tech.companies : [];
    const chip = m => '<span class="rm-o" title="' + esc(m.org + ' · ' + m.form + ' · ' + m.t + ' · ' + m.open) + '"><b>' + esc(m.n) + (m.route.indexOf('*') > -1 ? '<i>*</i>' : '') + '</b><small>' + esc(m.org) + '</small></span>';
    const MINOR = ['物理仿真世界模型', '语言 / 环境世界模型'];   /* 样本很少的路线不展示 */
    const rows = techRoutes().filter(r => MINOR.indexOf(r.k) < 0).map(r => {
      const fc = cos.filter(c => (c.routes || {})[r.k]).map(c => { const v = c.routes[r.k];
        return { co: c.co, main: /^主力/.test(v), stop: /已停/.test(v), what: v.replace(/^(主力（已停）|主力|布局)：/, '') }; }).sort((a, b) => b.main - a.main);
      const ot = D.landscape.filter(m => m.route.replace('*', '') === r.k && !isFocus(m.org)).sort((a, b) => (a.t < b.t ? 1 : -1));
      const ov = ot.filter(m => m.region === '国外'), cn = ot.filter(m => m.region === '国内');
      return '<tr' + (r.adj ? ' class="is-adj"' : '') + '><th scope="row"><b>' + esc(r.k) + '</b>' + (r.adj ? '<span class="tag">相邻</span>' : '') +
        '<p>' + esc(r.d) + (r.note ? '；' + esc(r.note) : '') + '</p>' +
        (r.sys.length ? '<p class="muted">代表系统：' + r.sys.map(esc).join('、') + '</p>' : '') +
        '<p class="rm-n">重点公司 ' + fc.length + ' 家 · 其他机构 ' + ot.length + ' 个</p></th>' +
        '<td>' + (fc.length ? '<ul class="rm-cos">' + fc.map(f => '<li><button type="button" class="tc-rc' + (f.main ? ' is-main' : '') + '" data-go-tech="' + esc(f.co) + '">' + esc(f.co) + '</button><span>' + esc(f.what) + (f.stop ? '<em>已停</em>' : '') + '</span></li>').join('') + '</ul>' : '<span class="muted">—</span>') + '</td>' +
        '<td>' + (ov.length ? ov.map(chip).join('') : '<span class="muted">—</span>') + '</td>' +
        '<td>' + (cn.length ? cn.map(chip).join('') : '<span class="muted">—</span>') + '</td></tr>';
    });
    $('#rm-map').innerHTML = '<div class="tbl-wrap"><table class="tbl rm-map"><thead><tr><th scope="col">路线</th><th scope="col">重点公司</th><th scope="col">国外其他机构</th><th scope="col">国内其他机构</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }

  /* 能力前沿：解析产品参数，画逐点散点 + 截至当时的最好水平 */
  function prodPoints(key) {
    const parse = {
      cons: p => (typeof p.cons === 'number' ? { v: p.cons, l: p.cons + ' 秒' } : null),
      res: p => { const m = /(\d+)p/.exec(p.res || ''); return m ? { v: +m[1], l: m[1] + 'p' } : null; },
      fps: p => { const s = String(p.fps || ''); if (s === '<1') return { v: 1, l: '<1 帧' }; const ns = s.match(/\d+/g); return ns ? { v: Math.max.apply(null, ns.map(Number)), l: s + ' 帧' } : null; }
    }[key];
    return D.products.map(p => {
      const x = parse(p); if (!x) return null;
      const ym = String(p.t).split('.'), approx = ym.length < 2;
      return { n: p.n, org: p.org, raw: p.t, t: ym[0] + '-' + (approx ? '07' : ym[1]) + '-01', approx: approx, v: x.v, l: x.l, rt: p.rt };
    }).filter(Boolean).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  }
  /* 分形态硬指标：视频世界模型取自产品参数表，其余取自 D.formMetrics */
  let FM = null;
  function fmPanels() {
    if (FM) return FM;
    const vid = [['fm-cons', 'cons', '一致性时长', '秒'], ['fm-fps', 'fps', '帧率', '帧/秒']].map(f => ({ id: f[0], form: '交互式视频世界模型', title: f[2], unit: f[3], mode: 'max',
      pts: prodPoints(f[1]).map(p => ({ n: p.n, d: p.t.slice(0, 7), v: p.v, l: p.l, approx: p.approx, sub: p.org + (p.rt ? ' · 实时性：' + p.rt : '') })),
      note: f[1] === 'fps' ? '“<1”按 1 画，区间取上限。Sora 为离线生成，不可交互。' : 'Sora 为离线生成，其余为可交互世界模型；只知年份的画在年中。', srcs: [['各公司发布材料、《世界模型信息搜集》', '']] }));
    const rest = (D.formMetrics || []).map(m => Object.assign({}, m, { srcs: (m.pts || [].concat.apply([], m.series.map(x => x.pts))).filter((p, i, a) => a.findIndex(q => q.url === p.url) === i).map(p => [p.src, p.url]) }));
    FM = vid.concat(rest);
    FM.forEach(f => {
      f.html = '<div class="fr"><h4>' + esc(f.title) + '<small>' + esc(f.unit) + (f.mode === 'min' ? '，折线为截至当时的最低价' : f.mode === 'max' && !f.labV ? '，折线为截至当时的最好水平' : '') + '</small></h4>' +
        '<div class="chart" id="' + f.id + '" style="height:210px"></div>' + (f.note ? '<p class="fr-note">' + esc(f.note) + '</p>' : '') +
        '<p class="fr-src">出处：' + (f.srcs.length > 4 ? f.srcs.map((x, i) => '<a href="' + esc(x[1]) + '" target="_blank" rel="noopener" title="' + esc(x[0]) + '">[' + (i + 1) + ']</a>').join(' ')
          : f.srcs.map(x => (x[1] ? '<a href="' + esc(x[1]) + '" target="_blank" rel="noopener">' + esc(x[0]) + '</a>' : esc(x[0]))).join('、')) + '</p></div>';
    });
    return FM;
  }
  const fmById = id => fmPanels().find(f => f.id === id);
  /* 能力前沿：三选一，只画选中的形态 */
  let FRONT = null;
  function drawFront() {
    const F = FRONT.forms.find(x => x.title === state.frForm) || FRONT.forms[0];
    $('#front').innerHTML = FRONT.sec(F);
    F.fm.forEach(id => drawMetric(fmById(id)));
  }
  on.frForm = drawFront;
  /* 每张形态卡片顶部的“当前前沿”数字 */
  function fmKpi(f) {
    const fmt = v => (Math.abs(v) >= 1000 ? v.toLocaleString() : String(v));
    const val = p => (p.l || fmt(p.v) + ' ' + f.unit), dt = d => String(d).replace('-', '.');
    const last = xs => xs.slice().sort((a, b) => (a.d < b.d ? -1 : 1)).pop();
    if (f.mode === 'lines') return f.series.map(x => { const p = last(x.pts); return { lab: x.name + ' ' + f.title.replace('Robotaxi ', ''), v: val(p), who: '截至 ' + dt(p.d) + (p.approx ? '，媒体估计' : '') }; });
    if (f.mode === 'bar' || f.labV) { const p = last(f.pts); return [{ lab: f.title, v: val(p), who: f.mode === 'bar' ? p.n + ' 年' : '截至 ' + dt(p.d) }]; }
    const p = f.pts.reduce((b, x) => (!b || (f.mode === 'min' ? x.v < b.v : x.v > b.v) ? x : b), null);
    return [{ lab: f.title + (f.mode === 'min' ? '（最低）' : '（最高）'), v: val(p), who: p.n + ' · ' + dt(p.d) }];
  }
  function drawMetric(f) {
    const toT = d => (d.length === 4 ? d + '-07-01' : d.length === 7 ? d + '-01' : d);
    const fmt = v => (Math.abs(v) >= 1000 ? v.toLocaleString() : String(v));
    const tipF = q => { const p = q.data && q.data.p; return p ? '<b>' + esc(p.n) + '</b><br>' + esc(p.d) + (p.approx ? '（只知年份）' : '') + ' · ' + esc(p.l || fmt(p.v) + ' ' + f.unit) + (p.sub ? '<br>' + esc(p.sub) : '') + (p.src ? '<br><span style="color:#6b7488">' + esc(p.src) + '</span>' : '') : ''; };
    if (f.mode === 'bar') {
      mk(f.id, { grid: { left: 48, right: 16, top: 24, bottom: 26 }, tooltip: tip({ trigger: 'item', formatter: tipF }),
        xAxis: catAxis(f.pts.map(p => p.n)), yAxis: valAxis({ splitNumber: 3 }),
        series: [{ type: 'bar', barMaxWidth: 34, data: f.pts.map(p => ({ value: p.v, p: p, itemStyle: { color: C.blue, borderRadius: [3, 3, 0, 0] } })),
          label: { show: true, position: 'top', fontSize: 11, color: C.ink2, fontFamily: FONT, formatter: q => fmt(q.value) } }] });
      return;
    }
    const xAx = t0 => ({ type: 'time', min: t0 < '2024-01-01' ? t0 : '2024-01-01', max: tcToday(), axisLine: { lineStyle: { color: C.axis } }, axisTick: { show: false }, splitLine: { show: false },
      axisLabel: Object.assign({}, TXT, { formatter: v => { const d = new Date(v); return d.getMonth() === 0 ? String(d.getFullYear()) : ''; } }), minInterval: 365 * 864e5 });
    if (f.mode === 'lines') {
      const cols = [C.blue, C.amber, C.teal, C.rose], all = [].concat.apply([], f.series.map(x => x.pts));
      const t0 = all.map(p => toT(p.d)).sort()[0].slice(0, 4) + '-01-01';
      mk(f.id, { grid: { left: 48, right: 16, top: 30, bottom: 26 }, legend: legend({ data: f.series.map(x => x.name), textStyle: Object.assign({}, TXT) }), tooltip: tip({ trigger: 'item', formatter: tipF }),
        xAxis: xAx(t0), yAxis: valAxis({ splitNumber: 3 }),
        series: f.series.map((x, i) => ({ name: x.name, type: 'line', symbol: 'circle', symbolSize: 7, lineStyle: { color: cols[i], width: 2 }, itemStyle: { color: cols[i] },
          data: x.pts.map(p => ({ value: [toT(p.d), p.v], p: Object.assign({}, p, { n: x.name }), itemStyle: p.approx ? { color: '#fff', borderColor: cols[i], borderType: 'dashed', borderWidth: 1.5 } : undefined })) })) });
      return;
    }
    const pts = f.pts.slice().sort((a, b) => (toT(a.d) < toT(b.d) ? -1 : 1)), fr = [];
    let best = null;
    pts.forEach(p => { if (best == null || (f.mode === 'min' ? p.v < best : p.v > best)) { best = p.v; fr.push(p); } });
    const t0 = toT(pts[0].d).slice(0, 4) + '-01-01';
    mk(f.id, {
      grid: { left: 44, right: 30, top: 24, bottom: 26 }, tooltip: tip({ trigger: 'item', formatter: tipF }),
      xAxis: { type: 'time', min: t0 < '2024-01-01' ? t0 : '2024-01-01', max: tcToday(), axisLine: { lineStyle: { color: C.axis } }, axisTick: { show: false }, splitLine: { show: false },
        axisLabel: Object.assign({}, TXT, { formatter: v => { const d = new Date(v); return d.getMonth() === 0 ? String(d.getFullYear()) : ''; } }), minInterval: 365 * 864e5 },
      yAxis: valAxis({ splitNumber: 3, scale: f.unit === '%' }),
      series: [
        { type: 'line', step: 'end', silent: true, symbol: 'none', data: fr.map(p => [toT(p.d), p.v]).concat([[tcToday(), best]]), lineStyle: { color: C.blue, width: 2 }, areaStyle: f.mode === 'max' ? { color: 'rgba(42,98,184,.06)' } : undefined, z: 1 },
        { type: 'scatter', symbolSize: 9, z: 2, data: pts.map(p => ({ value: [toT(p.d), p.v], p: p,
            itemStyle: { color: fr.indexOf(p) > -1 ? C.blue : '#fff', borderColor: C.blue, borderWidth: 1.5, borderType: p.approx ? 'dashed' : 'solid' } })),
          label: { show: true, position: 'top', distance: 4, fontSize: 11, color: C.ink2, fontFamily: FONT, formatter: q => (f.labV ? fmt(q.data.p.v) : q.data.p.n) }, labelLayout: { hideOverlap: true } }
      ]
    });
  }

  /* 行业关键节点：去掉重点公司的，按年倒序 */
  on.tlLane = drawKtl;
  function drawKtl() {
    const rest = D.timeline.filter(e => !isFocus(e.name)), cut = D.timeline.length - rest.length;
    const list = rest.filter(e => state.tlLane === '全部' || e.lane === state.tlLane).slice().reverse();
    const years = [];
    list.forEach(e => { const y = String(e.t).slice(0, 4); let g = years.find(x => x.y === y); if (!g) years.push(g = { y: y, xs: [] }); g.xs.push(e); });
    $('#ktl').innerHTML = (years.length ? '<div class="ktl">' + years.map(g => '<section><h4>' + g.y + '</h4><ol>' + g.xs.map(e =>
      '<li><span class="ktl-t">' + esc(String(e.t).slice(5) || '—') + '</span><span class="tag' + (e.lane === '资本' ? ' tag--now' : e.lane === '产品' ? ' tag--blue' : '') + '">' + esc(e.lane) + '</span><div><b>' + esc(e.name) + '</b><p>' + esc(e.desc) + '</p></div></li>').join('') + '</ol></section>').join('') + '</div>'
      : '<p class="note">这一类没有重点公司以外的节点。</p>') +
      '<p class="note">另有 ' + cut + ' 个重点公司的节点（Genie、Sora、Cosmos、V-JEPA、Waymo 等）放在 3.2。</p>';
  }


  /* ───── 公司技术链（3.2） ───── */
  const tcType = n => n.type || (n.route ? '模型发布' : '产品发布');
  const tcCo = () => L.tech.companies.find(c => c.co === state.techCo) || L.tech.companies[0];
  const tcToday = () => L.asOf || new Date().toISOString().slice(0, 10);
  const tcFut = n => n.kind === 'future' || n.d > tcToday();
  const tcShort = s => String(s).replace(/（[^）]*）/g, '').trim();
  const TC_NOT_PRODUCT = ['事件库', '资本'];
  function showTechCo(co) {
    state.techCo = co; state.techProd = null;
    $$('[data-seg="techCo"] .seg-b').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === co));
    drawTechCo();
  }
  on.techCo = () => { state.techProd = null; drawTechCo(); };
  on.techWin = drawTechCo;
  /* 产品：techchain 的技术节点按产品线归组；日历里名称含产品线名的未来事件接在该产品线后面 */
  function tcProducts(c) {
    const lines = [];
    c.nodes.forEach(n => { if (n.line && TC_NOT_PRODUCT.indexOf(n.line) < 0 && lines.indexOf(n.line) < 0) lines.push(n.line); });
    return lines.map(l => {
      const xs = c.nodes.filter(n => n.line === l || (n.kind === 'future' && n.n.toLowerCase().indexOf(l.toLowerCase()) > -1));
      const past = xs.filter(n => !tcFut(n)), cur = past[past.length - 1] || xs[0];
      const curve = c.curve && c.curve.title.toLowerCase().indexOf(l.toLowerCase()) > -1 ? c.curve : null;
      return { l: l, xs: xs, cur: cur, curve: curve };
    });
  }
  /* 事件库里的事件属于哪条产品线：technode 合并时记下了事件名 */
  function tcEvLine(c, e) {
    const n = c.nodes.find(x => x.ev === e.name && x.evd === e.d);
    return n && n.line && TC_NOT_PRODUCT.indexOf(n.line) < 0 ? n.line : '';
  }
  const stageIdx = s => L.tech.stages.reduce((a, st, j) => ((s || '').indexOf(st) > -1 ? j : a), -1);
  const stageBar = (s, mini) => { const i = stageIdx(s);
    return '<span class="tc-stage' + (mini ? ' tc-stage--mini' : '') + '">' + L.tech.stages.map((st, j) => '<span class="' + (j === i ? 'on' : j < i ? 'done' : '') + '">' + (mini ? '' : st) + '</span>').join('') + '</span>'; };
  function drawTechCo() {
    const c = tcCo(); if (!c || !$('#tc-detail')) return;
    const k = { '1D': 'd1', '5D': 'd5', '20D': 'd20' }[state.techWin];
    const pr = c.product || {};
    const main = Object.keys(c.routes || {}).filter(r => /^主力/.test(c.routes[r]) && !/已停/.test(c.routes[r]));
    const head = '<div class="tc-sum"><p class="tc-head"><b>' + esc(c.full) + '</b>　' + esc(c.region) + '</p><dl>' +
      '<div><dt>主力路线</dt><dd>' + (main.length ? main.map(r => '<span class="tc-rc is-main">' + esc(r) + '</span>').join(' ') : '—') + '</dd></div>' +
      '<div><dt>交付形态</dt><dd>' + esc(pr.form || '—') + '</dd></div><div><dt>开放程度</dt><dd>' + esc(pr.open || '—') + '</dd></div>' +
      '<div><dt>变现方式</dt><dd>' + esc(pr.money || '—') + '</dd></div><div><dt>整体阶段</dt><dd>' + stageBar(pr.stage, true) + ' ' + esc(pr.stage || '—') + '</dd></div></dl>' +
      (c.pending ? '<p class="note">' + esc(c.pending) + '</p>' : '') + '</div>';

    /* ① 产品 */
    const prods = tcProducts(c);
    const prodHtml = '<div class="tc-prods">' + prods.map(p => {
      const cur = p.cur, on = state.techProd === p.l;
      return '<button type="button" class="tc-prod' + (on ? ' is-on' : '') + '" data-tc-prod="' + esc(p.l) + '" aria-pressed="' + on + '">' +
        '<span class="tc-prod-h"><b>' + esc(p.l) + '</b><span class="muted">' + p.xs.filter(n => !tcFut(n)).length + ' 个版本</span></span>' +
        '<span class="tc-prod-cur">当前：' + esc(tcShort(cur.n)) + ' <span class="muted tnum">' + esc((cur.label || cur.d).slice(0, 7)) + '</span></span>' +
        stageBar(cur.stage) + (cur.p ? '<span class="tc-prod-p">' + esc(cur.p) + '</span>' : '') +
        '<span class="tc-vers">' + p.xs.map((n, i) => (i ? '<i>→</i>' : '') + '<span class="' + (tcFut(n) ? 'is-fut' : n === cur ? 'is-cur' : '') + '" title="' + esc((n.label || n.d) + ' ' + n.n) + '">' + esc(tcShort(n.n).replace(/^Gemini Robotics /, '')) + '</span>').join('') + '</span>' +
        (p.curve ? '<span class="tc-curve">' + p.curve.series.map(sr => '<span><em>' + esc(sr.n) + '</em>' + sr.v.map(v => (v == null ? '—' : v)).join(' → ') + '</span>').join('') + (p.curve.note ? '<small>' + esc(p.curve.note) + '</small>' : '') + '</span>' : '') +
        '</button>';
    }).join('') + '</div>';

    /* ② 事件：事件库里该公司的全部事件 + 尚未发生的日程 */
    const evs = EVS().filter(x => x.e.co === c.co).map(x => ({ x: x, e: x.e, line: tcEvLine(c, x.e) }));
    const fut = c.nodes.filter(n => n.kind === 'future').map(n => ({ fut: n, line: (prods.find(p => p.xs.indexOf(n) > -1) || {}).l || '' }));
    const rows = fut.slice().reverse().concat(evs.slice().reverse()).filter(r => !state.techProd || r.line === state.techProd);
    const cellv = (e, m) => { const a = e.agg && e.agg[m], v = a ? a[k] : null;
      return a && a.n ? (v == null ? '<td class="num muted" title="事件后的交易日还不够">…</td>' : '<td class="num"><span class="' + dir(v) + '">' + pct(+v.toFixed(2), 2) + '</span></td>') : '<td class="num muted" title="该市场当时没有可算的成分">—</td>'; };
    const evHtml = '<div class="tbl-wrap"><table class="tbl tc-evt"><thead><tr><th scope="col">日期</th><th scope="col">事件</th><th scope="col">类型</th><th scope="col">关联产品</th>' +
      MKT_ORDER.map(m => '<th scope="col" class="num">' + m + '<small>成分均值</small></th>').join('') + '<th scope="col"></th></tr></thead><tbody>' +
      (rows.map(r => r.fut
        ? '<tr class="is-fut"><td class="tnum nowrap">' + esc(r.fut.label || r.fut.d) + '</td><td>' + esc(r.fut.n) + '</td><td class="nowrap">' + esc(r.fut.type || '') + '</td><td>' + esc(r.line || '—') + '</td><td colspan="4" class="muted">尚未发生</td></tr>'
        : '<tr><td class="tnum nowrap">' + esc(r.e.d) + '</td><td>' + esc(r.e.name) + (r.e.auto ? ' <span class="auto-tag" title="每日扫描自动收录">自动</span>' : '') + '</td><td class="nowrap">' + esc(r.e.type) + '</td><td>' + esc(r.line || '—') + '</td>' +
          MKT_ORDER.map(m => cellv(r.e, m)).join('') + '<td class="nowrap"><button type="button" class="btn-deep" data-go-ev="' + esc(c.co) + '" data-ev-id="' + r.x.id + '">看详情</button></td></tr>').join('') ||
        '<tr><td colspan="8" class="muted">' + (state.techProd ? '事件库里没有关联到 ' + esc(state.techProd) + ' 的事件。' : '事件库里还没有这家公司的事件。') + '</td></tr>') + '</tbody></table></div>';

    /* ③ 产业链影响 */
    const lr = layerResp(c.co, k), lrOk = lr.filter(r => r.v != null);
    const cpt = {};
    EVS().filter(x => x.e.co === c.co && x.e.cpt).forEach(x => x.e.cpt.forEach(r => { (cpt[r[0]] = cpt[r[0]] || []).push(r); }));
    const chainTxt = D.chain.map(ch => c.chain[ch.name] ? '<li><b>' + ch.name + '</b>' + esc(c.chain[ch.name]) + '</li>' : '').join('');
    const impact = '<div class="tc-imp"><div><div class="block-h">覆盖的环节</div>' + (chainTxt ? '<ul class="tc-chain">' + chainTxt + '</ul>' : '<p class="note">研究为主，暂未进入产业链交付环节。</p>') +
      '<div class="block-h" style="margin-top:14px">有出处的合作方</div>' + ((c.partners || []).length ? '<ul class="tc-chain">' + c.partners.map(x => '<li><b>' + esc(x.n) + '</b>' + esc(x.rel) + '<span class="muted">（' + esc(x.src) + '）</span></li>').join('') + '</ul>' : '<p class="note">暂无经核实的合作方。</p>') + '</div>' +
      '<div><div class="block-h">事件后 A 股各环节平均超额（' + state.techWin + '，' + evs.length + ' 个事件）</div>' +
      (lrOk.length ? barList(lrOk.map(r => ({ n: r.n, v: r.v })), { delta: true, d: 2, nameW: 54 }) : '<p class="note">事件库里还没有这家公司的事件。</p>') +
      (Object.keys(cpt).length ? '<div class="block-h" style="margin-top:14px">市场概念板块（同花顺，炒作口径）</div>' + Object.keys(cpt).map(nm => {
        const rs = cpt[nm], a1 = mean(rs.map(r => r[1])), a5 = mean(rs.map(r => r[2]));
        return '<p class="tc-cpt"><b>' + esc(nm) + '</b>　事件后平均 1D <span class="' + dir(a1) + '">' + pct(a1 == null ? null : +a1.toFixed(1)) + '</span>、5D <span class="' + dir(a5) + '">' + pct(a5 == null ? null : +a5.toFixed(1)) + '</span>（' + rs.length + ' 次）</p>';
      }).join('') : '') + '</div></div>';

    $('#tc-detail').innerHTML = head +
      '<section class="tc-sec"><h4>产品<small>点产品卡片，下方只看这个产品的事件</small></h4>' + (prods.length ? prodHtml : '<p class="note">暂无整理好的产品线。</p>') + '</section>' +
      '<section class="tc-sec"><h4>事件' + (state.techProd ? '<small>只看 ' + esc(state.techProd) + ' · <button type="button" class="btn-link" data-tc-prod="">看全部</button></small>' : '<small>事件库里的全部事件，含未通过筛选的；数字为三地物理AI成分的平均超额收益</small>') +
        '<span class="tc-win">' + seg('techWin', ['1D', '5D', '20D'], state.techWin, '窗口') + '</span></h4>' + evHtml + '</section>' +
      '<section class="tc-sec"><h4>产业链影响</h4>' + impact + '</section>';
  }
  /* 这家公司全部事件后，A 股各环节成分的平均超额 */
  function layerResp(co, k) {
    const xs = EVS().filter(x => x.e.co === co);
    return D.chain.map(ch => {
      const idx = L.pool.map((p, i) => i).filter(i => L.pool[i].m === 'A股' && L.pool[i].l === ch.name && !L.pool[i].control);
      const per = xs.map(x => mean(idx.map(i => { const c = x.cell(i); return c ? c[k] : null; }))).filter(v => v != null);
      return { n: ch.name, v: per.length ? +mean(per).toFixed(2) : null, k: per.length, m: idx.length };
    });
  }
  function goMarket(co, evId) {
    state.evCo = L.evco.focus.indexOf(co) > -1 ? co : '全部';
    state.cell = evId ? { e: evId, s: 'A股' } : null;
    if (evId) ['evType', 'evGrade', 'evOrigin'].forEach(g => { state[g] = '全部'; });
    location.hash = 'market';
    if (done.market) { ['evCo', 'evType', 'evGrade', 'evOrigin'].forEach(g => $$('[data-seg="' + g + '"] .seg-b').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === state[g]))); drawMatrix(); drawCell(); }
  }

  /* ───────────── 3 产业链与技术演进（原“企业与产业链”和“技术演进”两页合并） ───────────── */
  function renderChain(el) {
    const head = pageHead('03', '产业链与技术演进', '产业链上有哪些公司、大厂怎么走技术路线', '先看产业链六个环节和重点公司布局，再逐家看重点公司的产品、事件和对产业链的影响；然后是主要技术路线、三大形态的能力前沿和行业节点；最后在标的池里按环节、市场和分层筛选。');
    const map =
      card({ no: '3.1', title: '产业链地图', sub: '六个环节的标的数量、A 股成分近期表现、代表标的和重点公司布局；点环节名筛选页面最下方的标的池', body: '<div class="chain" id="chain-flow"></div>', demo: 'live',
        src: '券商研报的产业链梳理；涨跌来自新浪财经；重点公司布局来自公司发布材料（pipeline/techchain.json）',
        method: '核心成分数按标的池统计（三个市场合计）。近 1 月和年初至今为该环节 A 股成分（核心指数和观察池）涨跌幅的简单平均。重点公司布局只写公开可查的，悬停看具体内容，点击看下方 3.2 公司技术链。' });
    const tp = techPart();
    const pool =
      card({ no: '3.6', id: 'stocks-card', title: '标的池', sub: '默认只看核心指数成分；悬停分层看入选理由，点表头按涨跌排序',
        body: '<div id="stocks"></div>', demo: 'live', src: '分析师整理的股票池' + (L.universe && L.universe.source ? '《' + L.universe.source.replace('.xlsx', '') + '》' : '') + '；涨跌来自新浪财经', method: '候选来源：' + (L.universe && L.universe.source ? '分析师整理的股票池 ' + L.universe.source + '' : ((L.universe && L.universe.official) || []).join('、') + '的成分和券商研报点名的公司') + '。核心指数成分是其中业务最纯、与世界模型、机器人或自动驾驶直接相关的公司（人工挑选，悬停分层看理由）。分层规则见总览“指数看板”。' });
    el.innerHTML = head + '<div class="grid">' + map + tp.html + pool + '</div>';
    drawChain(); drawStocks(); tp.init();
  }
  function drawChain() {
    const cos = L.tech ? L.tech.companies : [];
    const perf = (lab, v) => '<span>' + lab + '<b class="' + dir(v) + '">' + (v == null ? '—' : pct(+v.toFixed(1))) + '</b></span>';
    $('#chain-flow').innerHTML = D.chain.map((l, i) => {
      const xs = L.pool.filter(p => p.m === 'A股' && p.l === l.name && !p.control && p.last);
      const core = L.pool.filter(p => p.l === l.name && p.tier === 'core').length, fc = cos.filter(c => c.chain && c.chain[l.name]);
      return '<div class="chain-col' + (state.layer === l.name ? ' is-on' : '') + '">' +
        '<button type="button" class="chain-h" data-layer="' + esc(l.name) + '" aria-pressed="' + (state.layer === l.name) + '"><span class="chain-i">0' + (i + 1) + '</span><b>' + esc(l.name) + '</b>' +
        '<span class="chain-n">核心成分 <strong>' + core + '</strong>只</span></button><p>' + esc(l.desc) + '</p>' +
        '<div class="chain-perf">' + perf('近 1 月', mean(xs.map(p => p.last.m1))) + perf('年初至今', mean(xs.map(p => p.last.ytd))) + '<small>A 股 ' + xs.length + ' 只平均</small></div>' +
        '<div class="chain-k">代表标的</div><ul>' + l.reps.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul>' +
        (fc.length ? '<div class="chain-k">重点公司布局</div><div class="chain-cos">' + fc.map(c => '<button type="button" class="tc-rc" data-go-tech="' + esc(c.co) + '" title="' + esc(c.chain[l.name]) + '">' + esc(c.co) + '</button>').join('') + '</div>' : '') +
        '</div>';
    }).join('');
  }
  function drawStocks() {
    const TIER = { core: '核心指数', watch: '观察池', control: '对照组' };
    const list = L.pool.filter(s => (state.mkt === '全部' || s.m === state.mkt) && (state.layer === '全部' || s.l === state.layer) &&
      (state.poolTier === '全部' || TIER[s.tier] === state.poolTier))
      .sort((a, b) => ['core', 'watch', 'control'].indexOf(a.tier) - ['core', 'watch', 'control'].indexOf(b.tier) || b.reps.length - a.reps.length)
      .map((p, i) => Object.assign({ ord: i, pi: L.pool.indexOf(p) }, p));
    const chgCell = v => (v == null ? '<span class="muted">—</span>' : '<span class="' + dir(v) + '">' + pct(v, 1) + '</span>');
    $('#stocks').innerHTML = '<div class="filters">' +
      '<div class="f-group"><span class="f-label">分层</span>' + seg('poolTier', ['核心指数', '观察池', '全部'], state.poolTier, '分层') + '</div>' +
      '<div class="f-group"><span class="f-label">市场</span>' + seg('mkt', ['全部', 'A股', '港股', '美股'], state.mkt, '市场') + '</div>' +
      '<div class="f-group"><span class="f-label">环节</span>' + seg('layer', ['全部'].concat(D.chain.map(c => c.name)), state.layer, '产业链环节') + '</div>' +
      '<span class="f-label">共 ' + list.length + ' 只</span></div>' +
      table([
        { k: 'n', t: '标的', cls: 'nowrap', f: r => '<b class="strong"' + (r.segs && r.segs.length ? ' title="股票池分类：' + esc(r.segs.join('；')) + '"' : '') + '>' + esc(r.n) + '</b><small class="pool-c">' + esc(r.c) + ' · ' + esc(r.m) + '</small>' },
        { k: 'l', t: '环节', f: r => '<span class="tag tag--blue">' + esc(r.l) + '</span>' },
        { k: 'tier', t: '分层', cls: 'nowrap', f: r => '<span class="tag ' + (r.tier === 'core' ? 'tag--blue' : '') + ' has-tip" title="' + esc(r.control ? r.note : r.why) + '">' + (TIER[r.tier] || '—') + '</span>' },
        { k: 'themes', t: '主题', f: r => { const t = r.themes.length ? r.themes : r.watch || []; return t.length ? '<div class="chips">' + t.map(x => '<span class="chip">' + esc(x) + '</span>').join('') + '</div>' : '<span class="muted">—</span>'; } },
        { k: 'chg', t: '最新涨跌', num: true, sort: true, val: r => (r.last ? r.last.chg : null), f: r => chgCell(r.last && r.last.chg) },
        { k: 'm1', t: '近 1 月', num: true, sort: true, val: r => (r.last ? r.last.m1 : null), f: r => chgCell(r.last && r.last.m1) },
        { k: 'ytd', t: '年初至今', num: true, sort: true, val: r => (r.last ? r.last.ytd : null), f: r => chgCell(r.last && r.last.ytd) },
        { k: 'dp', t: '', f: r => deepBtn(r.pi) }
      ], list, { id: 'pool', limit: state.poolMore ? 0 : 20 }) +
      (list.length > 20 ? '<div class="more-row"><button type="button" class="btn-more" data-more="poolMore">' + (state.poolMore ? '收起' : '显示全部 ' + list.length + ' 只') + '</button></div>' : '') +
      (list.length ? '' : '<p class="note">这个组合下暂无标的。</p>');
  }
  redraw.pool = drawStocks;
  on.mkt = on.poolTier = () => { state.poolMore = false; drawStocks(); };
  on.layer = () => { drawChain(); drawStocks(); };

  /* ───────────── 估值（iFinD） ───────────── */
  const mult = v => (v == null ? '—' : v < 0 ? '<span class="muted">亏损</span>' : v >= 1000 ? Math.round(v) + '' : v.toFixed(1));
  const pctBar = v => (v == null ? '<span class="muted" title="上市不足一年或历史样本不足">—</span>'
    : '<span class="cellbar" title="近三年市销率分位"><i style="width:' + v + '%;background:' + (v >= 80 ? C.up : v <= 20 ? C.down : C.blue) + '"></i></span>' + Math.round(v));
  const mainCell = r => (r.mainV == null ? '—' : '<span class="muted">' + (r.main === '预测市盈率' ? '预测PE ' : 'PS ') + '</span>' + mult(r.mainV));
  function valSummary() {
    const themes = ['世界模型', '物理AI', '机器人'], mk3 = ['美股', '港股', 'A股'];
    const cell = (t, m) => {
      const x = L.val.summary.find(y => y.theme === t && y.market === m);
      if (!x) return '<td class="muted">—</td>';
      return '<td><div class="vs-p">' + pctBar(x.medPct) + '</div><div class="vs-s">市销率中位数 ' + mult(x.medPs) + (x.medFpe != null ? '　预测PE中位数 ' + mult(x.medFpe) + '（' + x.nFpe + ' 只）' : '') + '</div></td>';
    };
    return '<div class="tbl-wrap"><table class="tbl vs"><thead><tr><th scope="col">指数</th>' + mk3.map(m => '<th scope="col">' + m + '</th>').join('') + '</tr></thead><tbody>' +
      themes.map(t => '<tr><td class="strong nowrap">' + t + '</td>' + mk3.map(m => cell(t, m)).join('') + '</tr>').join('') + '</tbody></table></div>' +
      '<p class="note">格内数字为成分股近三年市销率分位的中位数：越接近 100 越贵，越接近 0 越便宜；红色 ≥80，绿色 ≤20。</p>';
  }
  function drawVal() {
    const box = $('#val'); if (!box) return;
    const list = L.val.rows.filter(r => (state.valMkt === '全部' || r.m === state.valMkt) &&
      (state.valTheme === '全部' || r.themes.indexOf(state.valTheme) > -1))
      .sort((a, b) => (b.pct == null ? -1 : b.pct) - (a.pct == null ? -1 : a.pct));
    const shown = state.valMore ? list : list.slice(0, 15);
    box.innerHTML = '<div class="filters"><div class="f-group"><span class="f-label">指数</span>' + seg('valTheme', ['全部', '世界模型', '物理AI', '机器人'], state.valTheme, '指数') + '</div>' +
      '<div class="f-group"><span class="f-label">市场</span>' + seg('valMkt', ['全部', 'A股', '港股', '美股'], state.valMkt, '市场') + '</div><span class="f-label">共 ' + list.length + ' 只，按分位从高到低</span></div>' +
      table([
        { k: 'n', t: '标的', cls: 'strong nowrap' }, { k: 'm', t: '市场', cls: 'nowrap' },
        { k: 'cap', t: '总市值（亿）', num: true, f: r => (r.cap == null ? '—' : num(r.cap, r.cap < 100 ? 1 : 0) + '<span class="muted"> ' + esc(r.cur === '人民币' ? '' : r.cur) + '</span>') },
        { k: 'pe', t: '市盈率 TTM', num: true, f: r => mult(r.pe) }, { k: 'ps', t: '市销率 TTM', num: true, f: r => mult(r.ps) },
        { k: 'fpe1', t: '预测PE 2026E', num: true, f: r => (r.m === 'A股' ? mult(r.fpe1) : '<span class="muted" title="港美股的一致预期在免费试用账号下取不全">—</span>') },
        { k: 'fpe2', t: '2027E', num: true, f: r => (r.m === 'A股' ? mult(r.fpe2) : '<span class="muted">—</span>') },
        { k: 'nA', t: '机构家数', num: true, f: r => (r.nA == null ? '<span class="muted">—</span>' : r.nA) },
        { k: 'main', t: '采用的倍数', cls: 'nowrap', f: mainCell },
        { k: 'hist', t: '近三年市销率', f: r => spark(r.hist.map(h => h[1]), 84, 22, '近三年市销率走势') },
        { k: 'pct', t: '三年分位', cls: 'nowrap', f: r => pctBar(r.pct) }
      ], shown) +
      (list.length > 15 ? '<div class="more-row"><button type="button" class="btn-more" data-more="valMore">' + (state.valMore ? '收起' : '显示全部 ' + list.length + ' 只') + '</button></div>' : '');
  }
  on.valTheme = on.valMkt = () => { state.valMore = false; drawVal(); };

  /* ───────────── 3 事件与市场 ───────────── */
  const winKey = () => ({ '1D': 'd1', '5D': 'd5', '20D': 'd20' }[state.win]);
  function renderMarket(el) {
    const rank = MKT_ORDER.slice().reverse().map(k => '<div><div class="rank-h"><span>' + k + '</span></div>' + barList(L.rankings[k] || [], { delta: true, d: 1, nameW: 78 }) + '</div>').join('');
    const b = L.bench;
    const evTypes = ['全部'].concat(L.types.filter(t => t.kind === 'type').map(t => t.type).filter((v, i, a) => a.indexOf(v) === i));
    const valMethod = '“采用的倍数”：A 股盈利且覆盖机构不少于 3 家用 2026E 预测市盈率，其余用市销率 TTM。三年分位统一按市销率 TTM 计算，不跟随“采用的倍数”：免费试用账号取不到预测市盈率的历史序列，而市销率对亏损公司也有意义；分位是当前值在该股自身近三年取值中的百分位，所以不同公司之间可以比较。' +
      'iFinD 对三年序列返回约 100 个采样点，分位按这些采样点计算；上市不足一年的不计算分位。2026E、2027E 对应 iFinD 的 FY1、FY2。港股和美股的一致预期在当前账号下取不全，只展示 TTM 倍数。港股、美股市值分别为港元、美元。个股热度分位需要先积累一段时间的热度数据，“热度与估值”散点图暂时撤下。';

    el.innerHTML = pageHead('02', '事件与市场', '事件有没有被定价', '把有市场影响的发布和交易放到同一张表里，看哪些标的当天有反应、反应能不能留住。') +
      '<div class="filters"><div class="f-group"><span class="f-label">超额收益窗口</span>' + seg('win', ['1D', '5D', '20D'], state.win, '超额收益窗口') + '</div>' +
      '<div class="f-group"><span class="f-label">事件来源</span>' + seg('evOrigin', ['全部', '海外', '国内'], state.evOrigin, '事件来源') + '</div>' +
      '<div class="f-group"><span class="f-label">事件类型</span>' + seg('evType', evTypes, state.evType, '事件类型') + '</div>' +
      (L.evco ? '<div class="f-group"><span class="f-label">发起公司</span>' + seg('evCo', ['全部'].concat(L.evco.focus, ['其他']), state.evCo, '发起公司') + '</div>' +
        '<div class="f-group"><span class="f-label">事件级别</span>' + seg('evGrade', ['全部', 'S', 'A', 'B'], state.evGrade, '事件级别') + '</div>' : '') + '</div>' +
      '<div class="grid">' +
      card({ no: '2.1', title: '事件—标的—反应矩阵', sub: '格内为事件后的超额收益（%）；左侧三列为三地物理AI成分均值，右侧为选择的标的（默认各环节龙头，按产业链排列）',
        tools: '<button type="button" class="btn-more" data-toggle="picker" aria-expanded="false"></button>',
        body: '<div id="picker" hidden></div><div class="mx-layout"><div><div id="mx"></div></div><aside class="detail" id="mx-detail" aria-live="polite"></aside></div>', demo: 'live',
        src: '行情来自新浪财经',
        method: '超额收益 = 个股收益 − 基准收益，基准为' + ['A股', '港股', '美股'].map(m => m + (b[m] ? b[m].name : '')).join('、') + '；海外事件对 A 股和港股取下一交易日，美股盘后公布的也取下一交易日。矩阵只放通过筛选的事件，筛选规则和被剔除的事件见下方“事件筛选”；选了发起公司时，该公司的全部事件都列出，未通过筛选的灰色显示。成分均值为该市场物理AI指数成分的等权平均超额。默认标的为产业链六个环节的龙头（国内外各取 1–2 家市场公认、市值和业务纯度领先的公司，名单在 pipeline/indices.json 的 show）；“选择标的”里可按环节勾选，或搜索候选池里的任意一只。' +
          (L.evco ? '事件分级：' + L.evco.rule + '级别检验用全部事件（含未通过筛选的），按次日相关市场成分平均超额的绝对值比较；国内事件不计美股。' : '') }) +
      card({ no: '2.2', title: '按事件类型汇总', sub: '各市场物理AI指数成分的平均超额收益，国内、海外分开统计', body: '<div id="types"></div>',
        tools: L.evco ? seg('typesBy', ['按类型', '按级别'], state.typesBy, '汇总方式') : '', demo: 'live', src: '由 2.1 的回溯结果汇总',
        method: '同类事件少于 5 次时不算平均值，只列逐次结果（A 股物理AI指数成分当日平均超额）。' }) +
      (L.limits && L.limits.ok ? card({ no: '2.3', title: '打板情况', sub: '候选池 A 股每日涨停、炸板、跌停家数和最高连板，反映短期情绪', body: '<div id="limits"></div>', demo: 'live', src: '新浪财经日线行情',
        method: '按日线判断：收盘涨幅达到涨停幅度（主板 10%、创业板和科创板 20%、北交所 30%，留 0.2 个百分点容差）算涨停；最高价触及涨停但收盘未封住算炸板；炸板率 = 炸板 /（涨停 + 炸板）。行情为前复权价，没有逐笔数据，封板时间和开板次数无法统计。样本为候选池全部 A 股（' + L.limits.n + ' 只）。' }) : '') +
      card({ no: '2.4', title: '三地涨跌排行', sub: '标的池内近一月（21 个交易日）涨跌幅，各取前 5 名和后 3 名', body: '<div class="rank-grid">' + rank + '</div>', demo: 'live', src: '新浪财经' }) +
      card({ no: '2.5', title: '相关板块指数', sub: '日度走势对比', body: '<div class="chart" id="idx" style="height:340px"></div><div class="legend-n" id="idx-ev"></div>', demo: 'live', src: '中证指数公司；物理AI指数由新浪财经行情计算',
        method: '上年最后一个交易日 = 100。物理AI为总览页的 A 股物理AI指数。算力没有找到合适的中证指数，暂用云计算与大数据指数代替，待定。' }) +
      (L.val.ok
        ? card({ no: '2.6', title: '估值', sub: '当前倍数、一致预期与近三年市销率分位；先看各指数的整体位置，再看个股', body: valSummary() + '<div id="val" style="margin-top:20px"></div>', demo: 'ifind', src: 'iFinD（同花顺），' + L.val.asOf + ' 取数', method: valMethod })
        : '') +
      '</div>';
    (REG.market = REG.market || []).push({ no: '', title: '事件热度口径', src: '《看板修改方案》3.3', nature: '口径说明', method: '', heat: true });

    drawPicker(); drawMatrix(); drawCell(); drawTypes(); if (L.val.ok) drawVal(); if (L.limits && L.limits.ok) drawLimits();

    const col = [C.blue, C.amber, C.rose, C.teal];
    const s = L.chart.series.map((x, i) => lineSeries(x.name.split('（')[0], x.data, col[i], { endLabel: { show: true, formatter: '{a}', color: C.ink, fontSize: 12, fontFamily: FONT, distance: 6 }, labelLayout: { moveOverlap: 'shiftY' } }));
    const marks = ['Project Genie 公众开放', 'Cosmos 3 发布', 'AMD 宣布收购 World Labs', 'Genie 4 发布', '特斯拉 FSD V15 推送'].map(n => {
      const e = L.events.find(x => x.name === n); if (!e) return null;
      const i = L.chart.full.findIndex(d => d >= e.d); return i < 0 ? null : { xAxis: L.chart.dates[i], name: n };
    }).filter(Boolean);
    if (s.length) {
      s[0].markLine = {
        symbol: 'none', silent: true, animation: false, lineStyle: { color: C.axis, type: 'solid', width: 1 },
        label: { position: 'start', distance: 6, formatter: p => String(p.dataIndex + 1), color: '#fff', backgroundColor: C.ink, borderRadius: 9, padding: [3, 6], fontSize: 11, fontFamily: FONT, fontWeight: 600 },
        data: marks
      };
      mk('idx', {
        grid: { left: 44, right: 64, top: 40, bottom: 48 }, legend: legend({ data: s.map(x => x.name) }), tooltip: axisTip(),
        xAxis: catAxis(L.chart.dates, { boundaryGap: false, axisLabel: Object.assign({ interval: 21, margin: 26 }, TXT) }), yAxis: valAxis({ scale: true }), series: s
      });
      $('#idx-ev').innerHTML = marks.map((m, i) => '<span><b>' + (i + 1) + '</b>' + esc(m.name) + '</span>').join('') +
        '<span class="muted">　' + L.chart.series.map(x => esc(x.name)).join('；') + '</span>';
    }
  }
  function drawLimits() {
    const lm = L.limits, s = lm.series, last = s[s.length - 1];
    const avg = k => { const xs = s.slice(-20).map(x => x[k]).filter(v => v != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
    const stat = (l, v, sub) => '<div><div class="stat-l">' + l + '</div><div class="stat-v">' + v + '</div>' + (sub ? '<div class="stat-l">' + sub + '</div>' : '') + '</div>';
    const ar = avg('rate');
    const list = lm.today.length ? table([
      { k: 'n', t: '公司', cls: 'strong nowrap' }, { k: 'c', t: '代码', cls: 'tnum nowrap muted' },
      { k: 'board', t: '状态', cls: 'nowrap', f: r => (r.broke ? '<span class="tag">炸板</span>' : '<span class="tag tag--now">' + (r.board > 1 ? r.board + ' 连板' : '首板') + '</span>') },
      { k: 'chg', t: '收盘涨跌', num: true, f: r => '<span class="' + dir(r.chg) + '">' + pct(r.chg, 2) + '</span>' },
      { k: 'tier', t: '分层', cls: 'nowrap muted', f: r => ({ core: '核心指数', watch: '观察池' }[r.tier] || '—') }
    ], lm.today) : '<p class="note">' + esc(lm.asOf) + ' 候选池里没有涨停或炸板的股票。</p>';
    $('#limits').innerHTML = '<div class="stats stats--5">' +
      stat('涨停', last.up + ' 家', '近 20 日平均 ' + (avg('up') == null ? '—' : avg('up').toFixed(1))) + stat('炸板', last.broke + ' 家') +
      stat('炸板率', last.rate == null ? '—' : last.rate + '%', '近 20 日平均 ' + (ar == null ? '—' : Math.round(ar) + '%')) +
      stat('最高连板', last.height ? last.height + ' 板' : '—') + stat('跌停', last.down + ' 家') + '</div>' +
      '<div class="lim-grid"><div class="chart" id="lim-chart" style="height:240px"></div><div><div class="block-h">' + esc(lm.asOf) + ' 涨停和炸板的股票</div>' + list + '</div></div>';
    mk('lim-chart', {
      grid: { left: 36, right: 40, top: 34, bottom: 26 }, legend: legend({ data: ['涨停', '炸板', '跌停', '最高连板'] }), tooltip: axisTip(),
      xAxis: catAxis(s.map(x => x.d.slice(5)), { axisLabel: Object.assign({ interval: 9 }, TXT) }),
      yAxis: [valAxis({ minInterval: 1, splitNumber: 3 }), valAxis({ minInterval: 1, splitNumber: 3, splitLine: { show: false }, position: 'right' })],
      series: [barSeries('涨停', s.map(x => x.up), C.up, { stack: 'a', barMaxWidth: 10 }), barSeries('炸板', s.map(x => x.broke), '#ef9f99', { stack: 'a', barMaxWidth: 10 }),
        barSeries('跌停', s.map(x => -x.down), C.down, { stack: 'a', barMaxWidth: 10, itemStyle: { color: C.down, borderRadius: [0, 0, 4, 4] }, tooltip: { valueFormatter: v => Math.abs(v) } }),
        lineSeries('最高连板', s.map(x => x.height), C.ink, { yAxisIndex: 1, showSymbol: false, lineStyle: { width: 1.5, color: C.ink } })]
    });
  }
  function drawPicker() {
    const btn = $('[data-toggle="picker"]');
    btn.textContent = (state.picker ? '收起标的选择' : '选择标的') + '（已选 ' + state.sel.length + '）';
    btn.setAttribute('aria-expanded', state.picker);
    const box = $('#picker');
    box.hidden = !state.picker;
    if (!state.picker) return;
    const chip = i => { const p = L.pool[i]; return '<button type="button" class="pk' + (p.show ? ' pk--lead' : '') + '" data-pick="' + i + '" aria-pressed="' + (state.sel.indexOf(i) > -1) + '" title="' + esc((p.show ? '龙头 · ' : '') + p.m + ' ' + p.c + (why(p) ? ' · ' + why(p) : '')) + '">' +
      esc(p.n) + '<small>' + p.m.slice(0, 1) + '</small></button>'; };
    const listed = i => { const p = L.pool[i]; return p.themes.length || p.reps.length || p.control || state.sel.indexOf(i) > -1; };
    box.innerHTML = '<div class="pk-search"><input type="search" id="pk-q" placeholder="搜索候选池里的标的：名称或代码" autocomplete="off" value="' + esc(state.pkQ || '') + '"><div id="pk-res"></div></div>' +
      SEG_ORDER.map(l => {
        const ids = L.pool.map((p, i) => i).filter(i => L.pool[i].l === l && listed(i)).sort((a, b) => (L.pool[b].show ? 1 : 0) - (L.pool[a].show ? 1 : 0) || MKT_ORDER.indexOf(L.pool[a].m) - MKT_ORDER.indexOf(L.pool[b].m) || a - b);
        return ids.length ? '<div class="pk-row"><span class="f-label">' + l + '</span><div class="chips">' + ids.map(chip).join('') + '</div></div>' : '';
      }).join('') +
      '<div class="pk-row"><span class="f-label"></span><div class="chips"><button type="button" class="btn-more" data-pickall="default">恢复默认（各环节龙头）</button><button type="button" class="btn-more" data-pickall="none">清空</button>' +
      '<span class="f-label">深色为已选，带边框的是龙头；“美/港/A”为市场。选择保存在这台电脑的浏览器里</span></div></div>';
    drawPkRes();
  }
  /* 搜索结果：候选池全部标的（包括没在上面列出的），最多 12 条 */
  function drawPkRes() {
    const el = $('#pk-res'); if (!el) return;
    const q = (state.pkQ || '').trim().toLowerCase();
    if (!q) { el.innerHTML = ''; return; }
    const hasCell = i => L.cells.some(r => r && r[i]);
    const hit = L.pool.map((p, i) => i).filter(i => L.pool[i].n.toLowerCase().indexOf(q) > -1 || L.pool[i].c.toLowerCase().indexOf(q) > -1).slice(0, 12);
    el.innerHTML = hit.length ? hit.map(i => { const p = L.pool[i], on = state.sel.indexOf(i) > -1, ok = hasCell(i);
      return '<button type="button" class="pk-hit" data-pick="' + i + '" aria-pressed="' + on + '"' + (ok || on ? '' : ' disabled') + '><b>' + esc(p.n) + '</b><span class="muted">' + p.c + ' · ' + p.m + ' · ' + (p.l || '—') + (p.show ? ' · 龙头' : '') + '</span><span class="pk-act">' + (on ? '已选，点击移除' : ok ? '添加' : '无行情') + '</span></button>'; }).join('')
      : '<p class="note">候选池里没有“' + esc(state.pkQ) + '”。看板只收研报点名和官方指数成分的公司。</p>';
  }
  function setSel(sel) {
    state.sel = sel.slice().sort(selSort);
    store.set('pai.sel3', state.sel.map(i => poolKey(L.pool[i])));
    if (state.cell && state.sel.indexOf(state.cell.s) < 0) state.cell = null;
    drawPicker(); drawMatrix(); drawCell();
  }
  /* 事件：通过筛选的（L.events，带完整走势）+ 未通过筛选的（L.evx，只存 1D/5D/20D） */
  let EVALL = null;
  const EVS = () => EVALL || (EVALL = L.events.map((e, i) => ({ e: e, id: 'k' + i, ki: i, pass: true, cell: s => L.cells[i][s] }))
    .concat((L.evx || []).map((e, i) => ({ e: e, id: 'x' + i, ki: null, pass: false, cell: s => { const c = e.cells[s]; return c ? { d1: c[0], d5: c[1], d20: c[2] } : null; } })))
    .sort((a, b) => (a.e.d < b.e.d ? -1 : a.e.d > b.e.d ? 1 : 0)));
  const evById = id => EVS().find(x => x.id === id);
  const EVCO = () => L.evco || { focus: [], companies: {}, check: [], rule: '' };
  const coOf = e => (EVCO().focus.indexOf(e.co) > -1 ? e.co : '其他');
  const gradeTag = g => (g ? '<span class="gr gr--' + g + '" title="' + g + ' 级事件">' + g + '</span>' : '');
  const relMkts = e => (e.origin === '国内' ? ['港股', 'A股'] : MKT_ORDER);
  const mean = xs => { xs = xs.filter(v => v != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  function evRows() {
    const co = state.evCo;
    return EVS().filter(x => (co === '全部' ? x.pass : coOf(x.e) === co) && (state.evGrade === '全部' || x.e.grade === state.evGrade) &&
      (state.evType === '全部' || x.e.type === state.evType) && (state.evOrigin === '全部' || x.e.origin === state.evOrigin));
  }
  const mxCols = () => ({ cols: state.sel });
  function cellOk(rows, cols, cl) {
    if (!cl) return false;
    const x = rows.find(r => r.id === cl.e); if (!x) return false;
    return typeof cl.s === 'string' ? true : cols.indexOf(cl.s) > -1 && !!x.cell(cl.s);
  }
  function drawMatrix() {
    const k = winKey(), cap = { d1: 10, d5: 15, d20: 25 }[k], capA = { d1: 4, d5: 8, d20: 15 }[k];
    const rows = evRows(), mc = mxCols(), cols = mc.cols;
    if (!cellOk(rows, cols, state.cell)) {
      state.cell = null;
      rows.filter(x => x.pass).reverse().some(x => cols.some(s => (x.cell(s) && x.cell(s)[k] != null ? (state.cell = { e: x.id, s: s }, true) : false)));
      if (!state.cell && rows.length) state.cell = { e: rows[rows.length - 1].id, s: 'A股' };
    }
    const pressed = (id, s) => !!state.cell && state.cell.e === id && state.cell.s === s;
    const btn = (x, s, v, c, lab, cp) => {
      const colr = divColor(v, cp);
      return '<button type="button" class="mx-c' + (c && c.flag ? ' is-limit' : '') + '" data-e="' + x.id + '" data-s="' + s + '" aria-pressed="' + pressed(x.id, s) + '" style="background:' + colr.bg + ';color:' + colr.fg + '"' +
        ' aria-label="' + esc(x.e.name) + '，' + esc(lab) + '，' + state.win + ' 超额收益 ' + pct(v) + (c && c.flag ? '，' + c.flag : '') + '">' + sign(v) + '</button>';
    };
    const co = state.evCo, coNote = co === '全部' ? '' :
      '<p class="mx-note">' + (co === '其他' ? '“其他”为重点公司以外的发起方（行业组织、政府和其他公司）。' : '<b>' + esc(co) + '</b> 发起的全部事件。') + '未通过筛选的事件灰色显示。</p>';
    const head = '<tr><th></th>' + MKT_ORDER.map((m, i) => '<th scope="col" class="mx-agg' + (i === 2 ? ' mx-sep' : '') + '" title="' + m + '物理AI指数成分的平均超额收益">' + m + '<small>成分均值</small></th>').join('') +
      cols.map((s, j) => '<th scope="col"' + (j && L.pool[cols[j - 1]].l !== L.pool[s].l ? ' class="mx-seg"' : '') + ' title="' + esc((L.pool[s].show ? '龙头 · ' : '') + why(L.pool[s])) + '">' + esc(L.pool[s].n) + '<small>' + esc(L.pool[s].l || '') + ' · ' + L.pool[s].m + '</small></th>').join('') + '</tr>';
    const body = rows.map(x => {
      const e = x.e;
      const agg = MKT_ORDER.map((m, i) => {
        const a = e.agg && e.agg[m], v = a ? a[k] : null, sep = i === 2 ? ' class="mx-sep"' : '';
        if (!a || !a.n) return '<td class="na' + (i === 2 ? ' mx-sep' : '') + '" title="该市场当时没有可算的成分">—</td>';
        if (v == null) return '<td class="na' + (i === 2 ? ' mx-sep' : '') + '" title="事件后的交易日还不够">…</td>';
        return '<td' + sep + '>' + btn(x, m, v, null, m + '成分均值（' + a.n + ' 只）', capA) + '</td>';
      }).join('');
      return '<tr' + (x.pass ? '' : ' class="is-out"') + '><th scope="row" title="' + esc(e.co + ' · ' + e.origin + ' · ' + e.type + ' · ' + (e.gradeWhy || '') + (x.pass ? '' : ' · 未通过筛选：' + (e.why || ''))) + '">' +
        '<span class="mx-rh">' + gradeTag(e.grade) + '<span class="mx-rn">' + esc(e.name) + '<small>' + esc(e.d) + ' · ' + esc(e.co || e.origin) + (e.auto ? ' · <span class="auto-tag" title="每日扫描自动收录，' + esc(e.review || '') + '">自动</span>' : '') + '</small></span></span></th>' + agg + cols.map((si, j) => {
          const c = x.cell(si), sg = j && L.pool[cols[j - 1]].l !== L.pool[si].l ? ' mx-seg' : '';
          if (!c) return '<td class="na' + sg + '" title="当时未上市，或上市不足 20 个交易日">—</td>';
          const v = c[k];
          if (v == null) return '<td class="na' + sg + '" title="事件后的交易日还不够，这个窗口尚未走完">…</td>';
          return '<td class="' + sg.trim() + '">' + btn(x, si, v, c, L.pool[si].n, cap) + '</td>';
        }).join('') + '</tr>';
    }).join('');
    const chk = EVCO().check || [];
    const chkLine = chk.length ? (() => {
      const mono = chk.every((r, i) => i === 0 || r.abs1 <= chk[i - 1].abs1);
      const pr = r => Math.round(r.pass / r.n * 100);
      return '<p class="mx-check"><b>级别检验</b>　全部 ' + chk.reduce((a, r) => a + r.n, 0) + ' 个事件（含未通过筛选的），次日相关市场成分的平均绝对超额：' +
        chk.map(r => gradeTag(r.g) + r.abs1.toFixed(2) + '%（' + r.n + ' 个，通过筛选 ' + r.pass + ' 个，' + pr(r) + '%）').join('　') + '。' +
        (mono ? '反应强度随级别递减，分级与实际反应一致。' : (pr(chk[0]) >= Math.max.apply(null, chk.map(pr)) ? 'S 级通过筛选的比例最高，但' : '') + '平均反应没有随级别依次递减，分级规则只得到部分验证，需要更多事件校准。') + '</p>';
    })() : '';
    $('#mx').innerHTML = coNote + (rows.length ? '<div class="tbl-wrap"><table class="mx"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>'
      : '<p class="note">' + (co !== '全部' && co !== '其他' && !EVS().some(x => x.e.co === co) ? '事件库里还没有' + esc(co) + '发起的事件，待补充。' : '这个筛选条件下没有事件。') + '</p>') +
      (!state.sel.length ? '<p class="note">还没有选择标的，点右上角“选择标的”。</p>' : '') +
      '<div class="mx-foot"><span class="scale">跌 ' + DOWN.slice().reverse().map(c => '<i style="background:' + c + '"></i>').join('') + '<i style="background:#f1f2f4"></i>' + UP.map(c => '<i style="background:' + c + '"></i>').join('') + ' 涨</span>' +
      '<span>红涨绿跌；个股色阶上限 ±' + cap + '%，成分均值 ±' + capA + '%</span><span>' + gradeTag('S') + gradeTag('A') + gradeTag('B') + '事件级别</span><span>— 当时未上市或上市不足 20 日</span><span>… 窗口尚未走完</span><span><i class="lim-key"></i>一字涨跌停</span>' +
      (co !== '全部' ? '<span class="mx-out-key">灰色行：未通过筛选</span>' : '') + '</div>' + chkLine;
  }
  /* 右侧详情：事件概况（级别、三地成分反应、涨跌最多的标的、相关标的对比）+ 选中标的的走势 */
  function evSummary(x) {
    const e = x.e, k = winKey(), names = ps => ps.map(p => esc(L.pool[p[0]].n) + ' <span class="' + dir(p[1]) + '">' + sign(p[1]) + '</span>').join('、') || '—';
    const v = n => (n == null ? '—' : '<span class="' + dir(n) + '">' + pct(n) + '</span>');
    const aggT = '<table class="tbl tbl--s"><thead><tr><th>市场</th><th class="num">1D</th><th class="num">5D</th><th class="num">20D</th><th class="num">样本</th></tr></thead><tbody>' +
      MKT_ORDER.map(m => { const a = (e.agg || {})[m]; return '<tr><td>' + m + (relMkts(e).indexOf(m) < 0 ? '<span class="muted">（参考）</span>' : '') + '</td>' + (a && a.n ? '<td class="num">' + v(a.d1) + '</td><td class="num">' + v(a.d5) + '</td><td class="num">' + v(a.d20) + '</td><td class="num muted">' + a.n + '</td>' : '<td colspan="4" class="muted">没有可算的成分</td>') + '</tr>'; }).join('') + '</tbody></table>';
    const mv = MKT_ORDER.filter(m => e.mv && e.mv[m] && (e.mv[m].up.length || e.mv[m].down.length)).map(m =>
      '<div class="ev-mv"><b>' + m + '</b><div><span class="muted">涨</span> ' + names(e.mv[m].up) + '</div><div><span class="muted">跌</span> ' + names(e.mv[m].down) + '</div></div>').join('');
    return '<div class="ev-sum"><div class="block-h">三地物理AI成分平均超额</div>' + aggT +
      (mv ? '<div class="block-h">5D 超额最大的标的</div>' + mv : '') +
      (e.cpt ? '<div class="block-h">市场概念板块（同花顺，炒作口径，相对中证全指）</div><table class="tbl tbl--s"><thead><tr><th>板块</th><th class="num">1D</th><th class="num">5D</th><th class="num">20D</th></tr></thead><tbody>' +
        e.cpt.map(r => '<tr><td>' + esc(r[0]) + '</td><td class="num">' + v(r[1]) + '</td><td class="num">' + v(r[2]) + '</td><td class="num">' + v(r[3]) + '</td></tr>').join('') + '</tbody></table>' : '') +
      (e.ment ? '<div class="block-h">新闻提及（事件前 3 天至后 10 天，个股新闻里提到该公司或产品）</div><ul class="ev-ment">' +
        e.ment.map(m => '<li><b>' + esc(m[1]) + '</b> <span class="muted">' + esc(m[4]) + '</span> ' + (m[3] ? '<a href="' + esc(m[3]) + '" target="_blank" rel="noopener">' + esc(m[2]) + '</a>' : esc(m[2])) + '</li>').join('') + '</ul>' : '') +
      (e.url ? '<p class="note">来源：<a href="' + esc(e.url) + '" target="_blank" rel="noopener">' + esc(e.src || '原文') + '</a>' + (e.auto ? '（每日扫描自动收录，' + esc(e.review || '') + '）' : '') + '</p>' : '') + '</div>';
  }
  function drawCell() {
    const box = $('#mx-detail');
    const x = state.cell && evById(state.cell.e);
    if (!x) { box.innerHTML = '<p class="note">点击矩阵里的任意格子，查看事件概况和该标的在事件前后的累计超额收益。</p>'; return; }
    const e = x.e, si = state.cell.s;
    const stat = (l, v, cls) => '<div><div class="stat-l">' + l + '</div><div class="stat-v ' + (cls || '') + '">' + v + '</div></div>';
    let html = '<h3>' + gradeTag(e.grade) + esc(e.name) + '</h3><p class="sub">' + esc(e.co || '') + ' · ' + esc(e.origin) + esc(e.type) + ' · 事件日 ' + esc(e.d) + '</p>' +
      '<p class="ev-why">级别依据：' + esc(e.gradeWhy || '—') + (x.pass ? '' : '<br><span class="muted">未通过筛选：' + esc(e.why || '') + '</span>') + '</p>';
    let chart = null;
    if (typeof si === 'number') {
      const s = L.pool[si], c = x.cell(si);
      html += '<div class="ev-stock"><div class="block-h"><b>' + esc(s.n) + '</b>（' + s.m + '）' + (c.t0 ? '，按 ' + esc(c.t0) + ' 计' : '') + '</div>' +
        '<div class="stats">' + stat('1D 超额', pct(c.d1), dir(c.d1)) + stat('5D 超额', pct(c.d5), dir(c.d5)) + stat('20D 超额', pct(c.d20), dir(c.d20)) + '</div>';
      if (c.path) {
        chart = c;
        html += '<div class="chart" id="car" style="height:170px"></div>' +
          '<div class="stats stats--2">' + stat('当日涨跌幅', pct(c.raw), dir(c.raw)) + stat('当日成交量', c.vol == null ? '—' : c.vol.toFixed(1) + ' 倍<span class="stat-l">　对比前 20 日均量</span>') + '</div>' +
          (c.flag ? '<p class="note">当日为' + c.flag + '，无法正常成交，收益率不代表真实可得收益。</p>' : '') +
          '<p class="note">曲线为相对事件前一日收盘的累计超额收益。</p>' +
          '<div class="more-row">' + deepBtn(si, x.ki).replace('>深度分析<', '>深度分析这次反应<') + '</div>';
      } else html += '<p class="note">' + (x.pass ? '这只标的不是物理AI指数成分，' : '未通过筛选的事件') + '只保留 1D、5D、20D 超额，不画走势。</p>';
      html += '</div>';
    }
    box.innerHTML = html + evSummary(x);
    if (!chart) return;
    const c = chart;
    const xs = c.path.map((v, i) => { const t = i - 5; return t === 0 ? 'T' : (t > 0 ? 'T+' + t : 'T' + t); });
    const lineCol = c.path[c.path.length - 1] >= 0 ? C.up : C.down;
    mk('car', {
      grid: { left: 44, right: 26, top: 14, bottom: 26 },
      tooltip: axisTip({ valueFormatter: v => pct(v) }),
      xAxis: catAxis(xs, { boundaryGap: false, axisLabel: Object.assign({ interval: 4 }, TXT) }),
      yAxis: valAxis({ splitNumber: 3, axisLabel: Object.assign({ formatter: '{value}%' }, TXT) }),
      series: [lineSeries('累计超额收益', c.path, lineCol, {
        areaStyle: { color: lineCol, opacity: .08 },
        markLine: { symbol: 'none', silent: true, animation: false, label: { show: false }, lineStyle: { color: C.ink3, type: 'solid', width: 1 }, data: [{ xAxis: 'T' }] }
      })]
    });
  }
  /* 通过筛选的比例：国内事件多数没有引起明显反应，这是比平均值更稳健的对比 */
  function passRate() {
    const all = (L.screen && L.screen.all || []).filter(e => e.why.indexOf('人工') < 0);
    const r = o => { const xs = all.filter(e => e.origin === o); return xs.filter(e => e.keep).length + ' / ' + xs.length; };
    return all.length ? '能引起明显市场反应、通过筛选的事件：海外 ' + r('海外') + '，国内 ' + r('国内') + '；表中只统计通过筛选的事件。' : '';
  }

  function drawGrades() {
    const v = x => (x == null ? '—' : '<span class="' + dir(x) + '">' + pct(x) + '</span>');
    const rows = ['S', 'A', 'B'].map(g => {
      const xs = EVS().filter(x => x.e.grade === g && (state.evOrigin === '全部' || x.e.origin === state.evOrigin) && (state.evType === '全部' || x.e.type === state.evType));
      const av = (m, k) => { const r = mean(xs.map(x => (x.e.agg && x.e.agg[m] && x.e.agg[m].n ? x.e.agg[m][k] : null))); return r == null ? null : +r.toFixed(1); };
      const abs = mean(xs.map(x => mean(relMkts(x.e).map(m => (x.e.agg && x.e.agg[m] && x.e.agg[m].n && x.e.agg[m].d1 != null ? Math.abs(x.e.agg[m].d1) : null)))));
      return { g: g, n: xs.length, pass: xs.filter(x => x.pass).length, abs: abs, a1: av('A股', 'd1'), a5: av('A股', 'd5'), a20: av('A股', 'd20'), h1: av('港股', 'd1'), u1: av('美股', 'd1'),
        ev: xs.filter(x => x.pass).map(x => esc(x.e.name)).join('、') };
    }).filter(r => r.n);
    $('#types').innerHTML = '<p class="lead-note">按事前规则分级，统计全部事件（含未通过筛选的）：分级在事件发生前就已确定，只看有反应的事件会高估分级的效果。</p>' + table([
      { k: 'g', t: '级别', cls: 'nowrap', f: r => gradeTag(r.g) },
      { k: 'n', t: '次数', num: true },
      { k: 'pass', t: '通过筛选', num: true, f: r => r.pass + ' / ' + r.n + '<span class="muted">（' + Math.round(r.pass / r.n * 100) + '%）</span>' },
      { k: 'abs', t: '次日平均绝对超额', num: true, f: r => (r.abs == null ? '—' : r.abs.toFixed(2) + '%') },
      { k: 'a1', t: 'A 股 1D', num: true, f: r => v(r.a1) }, { k: 'a5', t: 'A 股 5D', num: true, f: r => v(r.a5) }, { k: 'a20', t: 'A 股 20D', num: true, f: r => v(r.a20) },
      { k: 'h1', t: '港股 1D', num: true, f: r => v(r.h1) }, { k: 'u1', t: '美股 1D', num: true, f: r => v(r.u1) },
      { k: 'ev', t: '其中通过筛选的事件', f: r => r.ev || '—' }
    ], rows);
  }
  function drawTypes() {
    if (L.evco && state.typesBy === '按级别') { drawGrades(); return; }
    const v = x => (x == null ? '—' : '<span class="' + dir(x) + '">' + pct(x) + '</span>');
    const few = r => r.n < 5;
    const rows = L.types.filter(t => t.n && (state.evOrigin === '全部' || t.origin === state.evOrigin) && (state.evType === '全部' || t.kind === 'total' || t.type === state.evType));
    const cellA = (r, k) => (few(r) ? '' : v(r.markets['A股'][k]));
    const tot = o => L.types.find(t => t.kind === 'total' && t.origin === o);
    const cn = tot('国内'), ov = tot('海外');
    const cmp = cn && ov && cn.n && ov.n
      ? '<p class="lead-note">海外事件后，物理AI指数成分次日平均超额：A 股 <b class="' + dir(ov.markets['A股'].d1) + '">' + pct(ov.markets['A股'].d1) + '</b>、美股 <b class="' + dir(ov.markets['美股'].d1) + '">' + pct(ov.markets['美股'].d1) + '</b>（' + ov.n + ' 次）；' +
        '国内事件后：A 股 <b class="' + dir(cn.markets['A股'].d1) + '">' + pct(cn.markets['A股'].d1) + '</b>、美股 <b class="' + dir(cn.markets['美股'].d1) + '">' + pct(cn.markets['美股'].d1) + '</b>（' + cn.n + ' 次）。' +
        (Math.abs(cn.markets['A股'].d1) < Math.abs(ov.markets['A股'].d1) ? '国内事件对 A 股、美股的影响整体偏小。' : '') + passRate() + '</p>'
      : '';
    $('#types').innerHTML = cmp + table([
      { k: 'type', t: '事件类型', cls: 'strong nowrap', f: r => (r.kind === 'total' ? esc(r.type) : '<span class="muted">' + esc(r.origin) + '</span> ' + esc(r.type)) },
      { k: 'n', t: '次数', num: true },
      { k: 'a1', t: 'A 股 1D', num: true, f: r => cellA(r, 'd1') }, { k: 'a5', t: 'A 股 5D', num: true, f: r => cellA(r, 'd5') },
      { k: 'a20', t: 'A 股 20D', num: true, f: r => cellA(r, 'd20') },
      { k: 'up', t: 'A 股次日上涨', num: true, f: r => (few(r) ? '' : r.markets['A股'].n ? r.markets['A股'].up + ' / ' + r.markets['A股'].n : '—') },
      { k: 'h1', t: '港股 1D', num: true, f: r => (few(r) ? '' : v(r.markets['港股'].d1)) }, { k: 'u1', t: '美股 1D', num: true, f: r => (few(r) ? '' : v(r.markets['美股'].d1)) },
      { k: 'top', t: '逐次结果 / 1D 反应最大的标的', f: r => (few(r) ? '<span class="muted">A 股次日：</span>' + (evList(r) || '—')
        : r.top.length ? r.top.map(t => esc(t.n) + ' <span class="' + dir(t.avg) + '">' + pct(t.avg) + '</span>').join('　') : '—') }
    ], rows);
  }
  on.win = () => { drawMatrix(); drawCell(); };
  on.evType = on.evOrigin = () => { drawMatrix(); drawCell(); drawTypes(); };
  on.evCo = on.evGrade = () => { drawMatrix(); drawCell(); };
  on.typesBy = drawTypes;

  /* ───────────── 4 基本面与资本化 ───────────── */
  const FX = () => L.fx || {};
  const CUR = { USD: '美元', CNY: '元', HKD: '港元', '人民币': '元', '美元': '美元', '港元': '港元' };
  const curKey = c => ({ '人民币': 'CNY', '元': 'CNY', '美元': 'USD', '港元': 'HKD', 'HKD': 'HKD', 'USD': 'USD', 'CNY': 'CNY' }[c] || c);
  const toUsd = (amt, cur) => { const r = FX()[curKey(cur)]; return amt == null || r == null ? null : amt * r; };
  function renderCapital(el) {
    const kpi = k => '<div class="kpi"><div class="kpi-l">' + esc(k.label) + '</div><div class="kpi-v">' + esc(k.value) + '<small>' + esc(k.unit) + '</small></div>' +
      '<div class="kpi-n">' + esc(k.note) + '</div></div>';
    const fc = table([
      { k: 'scope', t: '口径', cls: 'strong' }, { k: 'v', t: '预测' }, { k: 'src', t: '预测机构', cls: 'nowrap' }
    ], D.forecasts) + '<p class="note">各家口径不同，最小的是数十亿美元，最大的以万亿美元计，所以并列展示，不取单一数字。</p>';

    const leads = L.news.filter(n => /订单|中标|下单|签约|采购|交付/.test(n.title));
    const ledger = (leads.length ? table([
      { k: 't', t: '日期', cls: 'tnum nowrap muted', f: r => esc(r.t.slice(0, 10)) }, { k: 'tk', t: '公司', cls: 'strong nowrap', f: r => esc(r.tk.join('、') || '—') },
      { k: 'title', t: '内容', f: r => esc(r.title) },
      { k: 'x', t: '状态', f: () => '<span class="rev rev--no">媒体报道，未经公告确认</span>' }
    ], leads) : '<p class="note">近 7 天的新闻里没有抓到订单线索。</p>');

    const ipoRows = (L.ipo || []).map(r => ({ n: r.n, ex: r.m === 'A股' ? '科创板' : '港交所', d: r.d, price: r.price, cur: CUR[r.cur] || r.cur, raise: r.raise, day1: r.day1, note: '' }))
      .concat([{ n: D.momenta.n, ex: D.momenta.ex, d: D.momenta.d, price: D.momenta.price, cur: D.momenta.cur, raise: D.momenta.raise, day1: D.momenta.day1, note: D.momenta.note }])
      .sort((a, b) => (a.d < b.d ? -1 : 1));
    const ipo = table([
      { k: 'n', t: '公司', cls: 'strong nowrap' }, { k: 'ex', t: '上市地', cls: 'nowrap' }, { k: 'd', t: '上市日期', cls: 'tnum nowrap muted' },
      { k: 'price', t: '发行价', num: true, f: r => (r.price == null ? '—' : r.price + ' ' + esc(r.cur)) },
      { k: 'raise', t: '募资额（亿）', num: true, f: r => (r.raise == null ? '—' : num(r.raise, 2) + ' ' + esc(r.cur)) },
      { k: 'day1', t: '首日涨幅', num: true, f: r => '<span class="' + dir(r.day1) + '">' + pct(r.day1, r.day1 != null && Math.abs(r.day1) < 10 ? 2 : 1) + '</span>' + (r.note ? '<span class="muted">*</span>' : '') }
    ], ipoRows);

    const gap = D.dataGap, mixCol = [C.blue, C.teal, C.amber];
    const gapHtml = '<div class="block"><div class="block-h">高质量真实交互数据：存量对比训练通用模型所需</div>' +
      '<div class="big">' + gap.have + '<small>万小时 / ' + gap.need + ' 万小时</small></div>' +
      '<div class="meter" role="img" aria-label="存量约占需求的 ' + (gap.have / gap.need * 100) + '%" style="margin-top:10px"><i style="width:' + (gap.have / gap.need * 100) + '%"></i></div>' +
      '<div class="meter-cap"><span>已有约 5%</span><span>缺口超过 95%</span></div></div>' +
      '<div class="block"><div class="block-h">2026 年训练数据构成（按时长）</div><div class="segbar" role="img" aria-label="' + D.dataMix.map(m => m.n + ' ' + m.v + '%').join('，') + '">' +
      D.dataMix.map((m, i) => '<span style="flex:' + m.v + ';background:' + mixCol[i] + ';color:' + (i === 2 ? '#131c2e' : '#fff') + '" title="' + esc(m.n) + ' ' + m.v + '%">' + m.v + '%</span>').join('') + '</div>' +
      '<div class="segbar-l">' + D.dataMix.map((m, i) => '<span><i style="background:' + mixCol[i] + '"></i>' + esc(m.n) + '</span>').join('') + '</div></div>';

    const pu = L.purity || { ok: false, rows: [] };
    const nOk = pu.rows.filter(r => r.status === 'ok').length, nNone = pu.rows.filter(r => r.status === 'none').length, nMem = pu.rows.filter(r => r.status !== 'clarified').length;
    const fx = FX();

    el.innerHTML = pageHead('01', '基本面与资本化', '收入是否兑现、钱往哪走', '先看相关公司的财务和收入兑现，再看融资、并购与 IPO，最后是市场规模和数据供给。') +
      '<div class="grid">' +
      card({ no: '1.1', title: '财务与收入兑现', sub: '指数成分和研报点名公司的最新报告期财务，按 A 股、港股、美股分开查看；下半部分是物理AI相关收入占比（业务纯度）及其算法',
        tools: '<div class="tools">' + seg('finView', ['盈利与研发', '现金流与订单', '收入兑现'], state.finView, '视图') + seg('finMkt', ['全部', 'A股', '港股', '美股'], state.finMkt, '市场') + '</div>',
        body: '<div id="fin"></div>' + (pu.ok ? '<div class="block" style="margin-top:28px"><div class="block-h">收入兑现：物理AI相关收入占比与营收增速（A 股候选）</div><p class="lead-note">' + nMem + ' 只 A 股候选中，' + nOk + ' 只能从主营构成里识别出相关收入（其中 ' + pu.rows.filter(r => r.status === 'ok' && (r.share || 0) >= 20).length + ' 只占比 ≥20%，可进核心指数），' + nNone + ' 只的分部里没有可识别的相关业务（多为未单独披露）。</p>' +
          '<div class="chart" id="purity" style="height:400px"></div><div id="pur-tbl"></div></div>' : ''),
        demo: L.fin && L.fin.ok ? 'ifind' : 'method', src: 'iFinD（财务）；东方财富主营构成（业务纯度）',
        method: '排序时港股、美股金额按当日汇率折算成美元后与 A 股比较，表内仍显示原币种。A 股为前三季度累计，港股为中报，美股为各公司最新财报期（财年起止不同，英伟达的财年比自然年早一年结束）。研发占营收缺失时用研发费用 ÷ 营业收入计算。现金含量 = 经营活动现金流净额 ÷ 归母净利润（净利润为负时不算）；合同负债是预收客户的款项，可作为在手订单的替代指标。经营现金流、合同负债、存货和单季数据只查了 A 股核心成分。' }) +
      card({ no: '1.2', span: 5, title: 'IPO 情况', sub: '2026 年上市的三家', body: ipo, src: 'iFinD、新华网、21 世纪经济报道',
        method: '群核科技、宇树科技的发行价与募资额来自 iFinD，首日涨幅按上市首日收盘价对发行价计算；Momenta 不在标的池，数据来自新华网和 21 世纪经济报道，首日涨幅为开盘价口径（表中标 *）。' }) +
      card({ no: '1.3', span: 7, title: '融资、并购与 IPO', sub: '2026 年，气泡大小为金额，按美元折算', body: '<div class="chart" id="deals" style="height:300px"></div>',
        src: '新浪财经、钛媒体、AMD 公告、iFinD；汇率来自中国外汇交易中心',
        method: (fx.usdcny ? '按 ' + fx.asOf + ' ' + fx.src + '折算：1 美元 = ' + fx.usdcny + ' 元，1 港元 = ' + (fx.HKD / fx.CNY).toFixed(4) + ' 元。' : '汇率未取到，按原币种展示。') + '大晓机器人融资只披露为“数亿美元”，没有确切金额，未画入。' }) +
      '<div class="kpis kpis--4">' + D.kpis.map(kpi).join('') + '</div>' +
      card({ no: '1.4', title: '市场规模预测对比', sub: '只列原报告给出的数字，各家口径不同，并列展示', body: fc, src: '研究笔记汇总的券商研报及其转引的咨询机构',
        method: '来源分三级：官方统计和行业协会、产业咨询机构、券商研报；研报只用于观点，数据要追溯到原始报告。各条的引用途径和核对状态：' + D.forecasts.map(r => r.scope + '——' + r.src + (r.via ? '（' + r.via + '）' : '') + '，' + r.level).join('；') + '。' }) +
      card({ no: '1.5', span: 7, title: '全球具身智能数据集规模', sub: '亿美元', body: '<div class="chart" id="dset" style="height:330px"></div>', src: '亿欧智库，经华安证券转引，待核对原报告' }) +
      card({ no: '1.6', span: 5, title: '高质量数据缺口', sub: '物理AI的数据需求量远高于大语言模型', body: gapHtml, src: '华安证券、东吴证券' }) +
      card({ no: '1.7', span: 12, title: '订单线索', sub: '从近 7 天新闻里自动抓取，均未经公告确认', body: ledger, demo: 'live', src: '财联社电报、东方财富个股新闻',
        method: '披露方式分交易所公告、中标公告、公司新闻稿、媒体报道四类，汇总统计只计前两类。目前只有从新闻里自动抓到的线索，公告类订单待人工整理。KPI 来源：' + D.kpis.map(k => k.label + '——' + k.src).join('；') + '。' }) +
      '</div>';

    drawFin(); if (pu.ok) { drawPurity(); drawPurTbl(); }

    const estBar = (arr, fmt) => barSeries('', arr.map((v, i) => ({ value: v, itemStyle: { color: i === 0 ? C.blue : C.blueLight, borderRadius: [4, 4, 0, 0] } })), C.blue, { label: endsOnly(arr.length, fmt) });
    mk('dset', {
      grid: { left: 40, right: 12, top: 26, bottom: 26 }, tooltip: axisTip({ valueFormatter: v => v + ' 亿美元' }),
      xAxis: catAxis(D.dataset.years), yAxis: valAxis({ splitNumber: 4 }), series: [estBar(D.dataset.v, v => v)]
    });

    const deals = D.deals.map(d => Object.assign({}, d))
      .concat(ipoRows.map(r => ({ d: r.d, n: r.n + ' IPO', type: 'IPO', amt: r.raise, cur: curKey(r.cur === '元' ? 'CNY' : r.cur), note: (r.ex || '') + '募资' })));
    deals.forEach(d => { d.usd = toUsd(d.amt, d.cur); });
    const types = ['融资', '并购', 'IPO'], tcol = { '融资': C.blue, '并购': C.amber, 'IPO': C.teal };
    const orig = d => num(d.amt, d.amt < 20 ? 2 : 0) + ' 亿' + (CUR[d.cur] || d.cur);
    mk('deals', {
      grid: { left: 52, right: 40, top: 40, bottom: 32 },
      legend: legend({ icon: 'circle', itemWidth: 10, itemHeight: 10, data: types }),
      tooltip: tip({ trigger: 'item', formatter: p => '<b>' + esc(p.data.n) + '</b><br>' + esc(orig(p.data.raw)) + (p.data.raw.cur !== 'USD' && p.data.raw.usd != null ? '，约 ' + p.data.raw.usd.toFixed(1) + ' 亿美元' : '') + '<br>' + esc(p.data.raw.note) }),
      xAxis: { type: 'time', min: '2026-01-01', max: '2026-12-31', axisLine: { lineStyle: { color: C.axis } }, axisTick: { show: false }, splitLine: { show: false }, axisLabel: Object.assign({ formatter: '{M} 月' }, TXT) },
      yAxis: catAxis(['IPO', '并购', '融资'], { axisLine: { show: false }, splitLine: { show: true, lineStyle: { color: C.grid } }, axisLabel: Object.assign({}, TXT, { fontSize: 13, color: C.ink }) }),
      series: types.map(t => ({
        name: t, type: 'scatter', itemStyle: { color: tcol[t], opacity: .9, borderColor: C.surface, borderWidth: 2 },
        symbolSize: d => Math.max(14, Math.sqrt(d[2] || 1) * 7),
        data: deals.filter(d => d.type === t && d.usd != null).map((d, i) => ({ n: d.n, raw: d, value: [d.d, d.type, d.usd], label: { position: ['top', 'bottom', 'right'][i % 3] } })),
        label: { show: true, formatter: p => p.data.n + '  ' + p.data.value[2].toFixed(1), color: C.ink, fontSize: 12, fontFamily: FONT, distance: 6 },
        emphasis: { scale: 1.1 }
      }))
    });
  }
  function drawFin() {
    const box = $('#fin');
    if (!L.fin || !L.fin.ok) { box.innerHTML = '<p class="note">本次没有取到 iFinD 财务数据。</p>'; return; }
    const cash = state.finView === '现金流与订单';
    /* 现金流与订单的细项只对 A 股核心成分取数，这一视图只列有细项的公司 */
    const all = L.fin.rows.filter(r => (state.finMkt === '全部' || r.m === state.finMkt) && (!cash || r.ocf != null || (r.q && r.q.length)));
    const usd = k => r => toUsd(r[k], r.cur || '人民币');  /* 跨币种排序时先折成美元 */
    const amt = (v, r) => (v == null ? '—' : '<span class="' + (v < 0 ? 'down' : '') + '">' + num(v, Math.abs(v) < 10 ? 2 : 1) + '</span>' + (r.cur && r.cur !== '人民币' ? '<span class="muted"> ' + esc(r.cur) + '</span>' : ''));
    const per = r => (!r.period ? '—' : r.m === 'A股' ? r.period.slice(0, 4) + ' 三季报'.replace('三季报', { '03-31': '一季报', '06-30': '中报', '09-30': '三季报', '12-31': '年报' }[r.period.slice(5)] || r.period.slice(5)) : r.m === '港股' ? r.period.slice(0, 4) + ({ '06-30': ' 中报', '12-31': ' 年报' }[r.period.slice(5)] || '') : r.period);
    const base = [{ k: 'n', t: '公司', cls: 'strong nowrap' }, { k: 'm', t: '市场', cls: 'nowrap' }, { k: 'period', t: '报告期', cls: 'nowrap muted', f: per },
      { k: 'rev', t: '营业收入', num: true, sort: true, val: usd('rev'), f: r => amt(r.rev, r) },
      { k: 'revYoy', t: '同比', num: true, sort: true, f: r => '<span class="' + dir(r.revYoy) + '">' + pct(r.revYoy, 1) + '</span>' }];
    const qrev = r => (r.q && r.q.length > 1 ? spark(r.q.map(x => x[1]), 72, 20, '近 4 个季度单季营收') : '<span class="muted">—</span>');
    const views = {
      '盈利与研发': [
        { k: 'gm', t: '毛利率', num: true, sort: true, f: r => (r.gm == null ? '—' : r.gm.toFixed(1) + '%') },
        { k: 'np', t: '归母净利润', num: true, sort: true, val: usd('np'), f: r => amt(r.np, r) },
        { k: 'rd', t: '研发费用', num: true, sort: true, val: usd('rd'), f: r => amt(r.rd, r) },
        { k: 'rdr', t: '研发占营收', num: true, sort: true, f: r => (r.rdr == null ? '—' : '<span class="cellbar"><i style="width:' + Math.min(100, r.rdr).toFixed(0) + '%"></i></span>' + r.rdr.toFixed(1) + '%') }],
      '现金流与订单': [
        { k: 'q', t: '单季营收（近 4 季）', f: qrev },
        { k: 'qgm', t: '最新单季毛利率', num: true, sort: true, val: r => (r.q && r.q.length ? r.q[r.q.length - 1][2] : null), f: r => { const x = r.q && r.q.length ? r.q[r.q.length - 1][2] : null; return x == null ? '—' : x.toFixed(1) + '%'; } },
        { k: 'ocf', t: '经营现金流', num: true, sort: true, val: usd('ocf'), f: r => amt(r.ocf, r) },
        { k: 'ocfr', t: '现金含量', num: true, sort: true, f: r => (r.ocfr == null ? '—' : r.ocfr.toFixed(2)) },
        { k: 'cl', t: '合同负债', num: true, sort: true, val: usd('cl'), f: r => amt(r.cl, r) },
        { k: 'inv', t: '存货', num: true, sort: true, val: usd('inv'), f: r => amt(r.inv, r) },
        { k: 'dar', t: '资产负债率', num: true, sort: true, f: r => (r.dar == null ? '—' : r.dar.toFixed(1) + '%') }],
      '收入兑现': [
        { k: 'share', t: '物理AI相关收入占比', num: true, sort: true, f: r => (r.share == null ? '<span class="muted">' + (r.m === 'A股' ? '—' : '无分部数据') + '</span>' : '<span class="cellbar"><i style="width:' + Math.min(100, r.share).toFixed(0) + '%"></i></span>' + r.share.toFixed(1) + '%') },
        { k: 'ptier', t: '纯度档位', num: true, sort: true, f: r => (r.ptier == null ? '—' : r.ptier) },
        { k: 'tier', t: '指数分层', cls: 'nowrap', f: r => ({ core: '核心指数', watch: '观察池' }[r.tier] || '—') },
        { k: 'gm', t: '毛利率', num: true, sort: true, f: r => (r.gm == null ? '—' : r.gm.toFixed(1) + '%') },
        { k: 'np', t: '归母净利润', num: true, sort: true, val: usd('np'), f: r => amt(r.np, r) }]
    };
    box.innerHTML = (cash ? '<p class="note">现金流、合同负债、存货和单季数据只对 A 股核心指数成分取数（' + all.length + ' 家），其他公司见“盈利与研发”视图。单季毛利率由累计数差分得到。</p>' : '') +
      (!all.length ? '<p class="note">所选市场没有这一视图的数据。</p>' : '') +
      table(base.concat(views[state.finView]).concat([{ k: 'dp', t: '', f: r => deepBtn(poolIdx(r.c, r.m)) }]), all, { id: 'fin', limit: state.finMore ? 0 : 15 }) +
      (all.length > 15 ? '<div class="more-row"><button type="button" class="btn-more" data-more="finMore">' + (state.finMore ? '收起' : '显示全部 ' + all.length + ' 家') + '</button></div>' : '');
  }
  function drawPurity() {
    const pts = L.purity.rows.filter(r => r.status === 'ok');
    const maxRel = Math.max.apply(null, pts.map(r => r.rel || 0)) || 1;
    mk('purity', {
      grid: { left: 56, right: 28, top: 20, bottom: 48 },
      tooltip: tip({ trigger: 'item', formatter: p => { const r = p.data.raw; return '<b>' + esc(r.n) + '</b><br>相关收入占比 <b>' + r.share + '%</b>（' + num(r.rel, 2) + ' 亿元，' + esc(r.period) + '）<br>营收同比 <b>' + pct(r.revYoy) + '</b><br>' + esc(r.note); } }),
      xAxis: valAxis({ name: '物理AI相关收入占比（%）', nameLocation: 'middle', nameGap: 30, min: 0, max: 100, splitLine: { show: false }, axisLine: { show: true, lineStyle: { color: C.axis } } }),
      yAxis: valAxis({ name: '营收同比（%）', nameLocation: 'middle', nameGap: 40, scale: true }),
      series: [{
        type: 'scatter', itemStyle: { color: C.blue, opacity: .85, borderColor: C.surface, borderWidth: 2 },
        symbolSize: d => 12 + Math.sqrt(d[2] / maxRel) * 34,
        data: pts.map(r => ({ name: r.n, raw: r, value: [r.share, r.revYoy, r.rel], label: { position: r.share > 80 ? 'left' : 'right' } })),
        label: { show: true, formatter: p => p.name, position: 'right', distance: 6, color: C.ink, fontSize: 12, fontFamily: FONT }, labelLayout: { hideOverlap: true },
        markLine: { silent: true, symbol: 'none', animation: false, label: { show: false }, lineStyle: { color: C.axis, type: 'solid', width: 1 }, data: [{ xAxis: 50 }, { yAxis: 0 }] }
      }]
    });
  }
  const STATUS = { ok: '已识别', none: '分部中没有相关业务', nodisclose: '未披露产品分部', changed: '分部名称已变化，待重新核对', clarified: '已公告澄清', nodata: '未取到数据' };
  function drawPurTbl() {
    const all = L.purity.rows.slice().sort((a, b) => (b.share == null ? -1 : b.share) - (a.share == null ? -1 : a.share));
    const main = all.filter(r => r.status !== 'none');
    const list = state.purMore ? all : main;
    $('#pur-tbl').innerHTML = table([
      { k: 'n', t: '公司', cls: 'strong nowrap' }, { k: 'tier', t: '分层', cls: 'nowrap', f: r => { const p = L.pool.find(x => x.c === r.c && x.m === 'A股'); return p ? ({ core: '核心指数', watch: '观察池', control: '对照组' }[p.tier] || '—') : '—'; } },
      { k: 'segs', t: '计入的相关分部', f: r => (r.segs.filter(x => x[2]).map(x => esc(x[0]) + ' <span class="muted">' + num(x[1], 2) + ' 亿</span>').join('；') || '<span class="muted">' + esc(STATUS[r.status]) + '</span>') },
      { k: 'share', t: '相关收入占比', num: true, f: r => (r.share == null ? '—' : r.share.toFixed(1) + '%') },
      { k: 'tier', t: '纯度档位', num: true, f: r => (r.tier == null ? '—' : r.tier) },
      { k: 'revYoy', t: '营收同比', num: true, f: r => '<span class="' + dir(r.revYoy) + '">' + pct(r.revYoy, 1) + '</span>' },
      { k: 'period', t: '分部报告期', cls: 'tnum nowrap muted' }, { k: 'how', t: '认定方式', cls: 'nowrap muted' },
      { k: 'note', t: '说明', cls: 'muted' }
    ], list) +
      (all.length > main.length ? '<div class="more-row"><button type="button" class="btn-more" data-more="purMore">' + (state.purMore ? '只看已识别的' : '显示全部 ' + all.length + ' 只（含分部中没有相关业务的 ' + (all.length - main.length) + ' 只）') + '</button></div>' : '') +
      '<p class="note">口径：' + esc(L.purity.rule) + ' 人工认定的公司按人工指定的分部计算，其余按分部名称关键词（机器人、减速器、灵巧手、执行器、激光雷达、智能驾驶、仿真、数字孪生、机器视觉等）自动识别，待核对。档位按相关收入占比划分：5 档 ≥50%，4 档 20%–50%，3 档 5%–20%，2 档低于 5%，1 档分部中没有相关业务，0 档已公告澄清。分部取最新报告期的产品分类，没有产品分类时用行业分类。营收同比为公司整体口径（最新报告期），不是相关业务的增速：分部名称每期变动较大，无法稳定对比。港股、美股暂未纳入。</p>';
  }
  on.finMkt = () => { state.finMore = false; drawFin(); };
  on.finView = drawFin;
  redraw.fin = drawFin;

  /* ───────────── 深度分析（assets/js/deep.js） ───────────── */
  const DEEP = window.PAI_DEEP ? window.PAI_DEEP({ L: L, D: D, esc: esc, card: card, pageHead: pageHead, seg: seg, store: store, pct: pct, note: p => NOTES.map[noteKey(p)] || null }) : null;

  /* ───────────── 方法与来源（仅内网） ─────────────
   * 会议要求前端不展示计算依据、来源和超链接，相关内容集中到这一页，供内部查询和回溯 */
  const ORDER = ['overview', 'capital', 'market', 'chain'];
  const NAMES = { overview: '总览', capital: '基本面与资本化', market: '事件与市场', chain: '产业链与技术演进', deep: '深度分析', method: '方法与来源' };
  function renderMethod(el) {
    ORDER.forEach(n => { if (!done[n]) { curPage = n; pages[n]($('.page[data-page="' + n + '"]')); done[n] = true; } });
    curPage = 'method';
    const status = '<p class="lead-note">数据更新于 ' + esc(L.generatedAt || '—') + '，行情截至 ' + esc(L.asOf || '—') + (L.val.asOf ? '，iFinD 取数 ' + esc(L.val.asOf) : '') + '。</p>' +
      (L.issues && L.issues.length ? '<ul class="rules">' + L.issues.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '<p class="note">本次更新没有取数失败的项目。</p>');
    const srcTbl = ORDER.map(n => '<div class="block"><div class="block-h">' + NAMES[n] + '</div>' + table([
      { k: 'no', t: '编号', cls: 'tnum nowrap muted' }, { k: 'title', t: '卡片', cls: 'strong nowrap' }, { k: 'nature', t: '数据性质', cls: 'nowrap' },
      { k: 'src', t: '来源' }, { k: 'method', t: '计算方法与说明', cls: 'muted' }
    ], (REG[n] || []).filter(r => !r.heat)) + '</div>').join('');
    const heat = table([
      { k: 'k', t: '指标', cls: 'strong nowrap' }, { k: 'def', t: '统计口径' }, { k: 'src', t: '数据源' }, { k: 'status', t: '接入状态' }
    ], D.heatDefs) + '<p class="note">关键词：' + esc(D.keywords) + '。修改关键词会让前后数据不可比，每次变更都留记录。</p>';
    const scr = (L.screen && L.screen.all) || [];
    const mcell = (r, m) => { const x = r.m[m]; return x ? x.mz + ' / ' + x.br + '% / ' + (x.mv == null ? '—' : x.mv) + ' <span class="muted">（' + x.hits + ' 项）</span>' : '<span class="muted">—</span>'; };
    const screenTbl = '<ul class="rules"><li>按各市场物理AI指数成分在事件日的表现，从三个维度判断事件有没有引起市场反应：显著性（当日超额收益除以事件前 60 个交易日超额收益的标准差，取绝对值后平均，≥1.0 达标，无事件时约 0.8）；广度（|z| ≥ 2 的成分占比，≥20% 达标，无事件时约 5%）；成交（当日成交量 / 前 20 日均量的中位数，≥1.3 达标）。</li>' +
      '<li>任一相关市场有两项达标即保留：海外事件看美股、港股、A 股三个市场，国内事件只看 A 股和港股。另可人工强制保留或剔除（写明理由）；事件后还没有交易日的暂时保留。</li>' +
      '<li>注意：只保留有反应的事件，会让汇总表里的平均超额偏大，解读时以方向和国内外对比为主。</li></ul>' +
      table([
        { k: 'd', t: '日期', cls: 'tnum nowrap muted' }, { k: 'name', t: '事件', cls: 'strong' }, { k: 'origin', t: '来源', cls: 'nowrap' }, { k: 'type', t: '类型', cls: 'nowrap' },
        { k: 'a', t: 'A 股（|z| / 广度 / 量比）', cls: 'nowrap', f: r => mcell(r, 'A股') }, { k: 'h', t: '港股', cls: 'nowrap', f: r => mcell(r, '港股') }, { k: 'u', t: '美股', cls: 'nowrap', f: r => mcell(r, '美股') },
        { k: 'keep', t: '结果', f: r => '<span class="rev ' + (r.keep ? 'rev--yes' : 'rev--no') + '">' + (r.keep ? '保留' : '剔除') + '</span> <span class="muted">' + esc(r.why) + '</span>' }
      ], scr);
    const evSrc = '<p class="note">保留事件的出处：' + L.events.map(e => esc(e.name) + '（' + esc(e.src) + '）').join('；') + '。</p>';
    const poolTbl = table([
      { k: 'n', t: '标的', cls: 'strong nowrap' }, { k: 'm', t: '市场', cls: 'nowrap' },
      { k: 'themes', t: '所属指数', cls: 'nowrap', f: r => esc(r.themes.join('、') || '—') },
      { k: 'cats', t: '研报分类', f: r => esc(r.control ? r.note : r.cats.join('；')) },
      { k: 'reps', t: '研报', f: r => r.reps.length ? '<div class="chips">' + r.reps.map(repChip).join('') + '</div>' : '<span class="muted">—</span>' }
    ], L.pool.slice().sort((a, b) => b.reps.length - a.reps.length)) +
      '<p class="note">入选规则：' + esc(L.rule) + '。研报：' + Object.keys(L.reports).map(k => { const r = L.reports[k]; return esc(r.org + '《' + r.title + '》' + r.d); }).join('；') + '。</p>';
    const newsTbl = table([
      { k: 't', t: '时间', cls: 'tnum nowrap muted' }, { k: 'title', t: '标题', f: r => (r.url ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title) + '</a>' : esc(r.title)) },
      { k: 'src', t: '来源', cls: 'nowrap' }, { k: 'region', t: '地区', cls: 'nowrap' }, { k: 'tag', t: '类别', cls: 'nowrap' },
      { k: 'kw', t: '入选理由', f: r => esc((r.kw ? '命中关键词“' + r.kw + '”' : '关键词规则') + (r.tk && r.tk.length ? '；关联标的 ' + r.tk.join('、') : '')) }
    ], L.news) + '<p class="note">海外舆情高分帖子：' + (L.hn.top || []).map(t => '<a href="' + esc(t.url) + '" target="_blank" rel="noopener">' + esc(t.title) + '</a>').join('；') + '</p>';
    const valTbl = table([{ k: 'c', t: '情形', cls: 'strong' }, { k: 'm', t: '采用的倍数' }, { k: 'src', t: '数据源' }], D.valDefs);
    el.innerHTML = pageHead('', '方法与来源', '计算方法、数据来源与入选记录', '仅在内网显示，不在对外页面展示；供内部查询和回溯。') +
      '<div class="grid">' +
      card({ title: '数据更新状态', body: status }) +
      card({ title: '各卡片的来源与计算方法', sub: '按页面顺序', body: srcTbl }) +
      card({ title: '指数编制', sub: '规则、候选来源和历次成分调整', body: (() => {
        const u = L.universe || {};
        const idx = L.board.filter(b => b.rebal);
        const dates = idx.length ? idx[0].rebal.map(r => r.d) : [];
        return '<p class="lead-note">' + esc(L.rule) + '</p><p class="note">' + (u.source ? '候选来源：' + esc(u.source) + '。' : '官方主题指数：' + esc((u.official || []).join('、')) + '。') + '</p>' +
          (dates.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">指数</th>' + dates.map(d => '<th scope="col" class="num">' + esc(d.slice(0, 7)) + '</th>').join('') + '<th scope="col" class="num">观察池</th></tr></thead><tbody>' +
            idx.map(b => '<tr><td class="strong nowrap">' + esc(b.name) + '</td>' + dates.map(d => { const r = b.rebal.find(x => x.d.slice(0, 7) === d.slice(0, 7)); return '<td class="num">' + (r ? r.n : '—') + '</td>'; }).join('') + '<td class="num">' + (b.watch || []).length + '</td></tr>').join('') +
            '</tbody></table></div><p class="note">表中为每个调整日通过流动性和上市时间筛选后的成分数。</p>' : '');
      })() }) +
      card({ title: '事件筛选', sub: '多维度判断事件是否对股价有实际影响；未通过的不进入事件矩阵和汇总', body: screenTbl + evSrc }) +
      (L.scan ? card({ title: '事件自动扫描', sub: '规则与最近一次运行', body: '<p class="lead-note">' + esc(L.scan.rule) + '</p>' + (L.scan.log ? '<p class="note">最近一次：' + esc(JSON.stringify(L.scan.log)) + '</p>' : '') }) : '') +
      card({ title: '模型评判标准', sub: '产业链与技术演进页的模型评分按这套标准逐项核对证据后再展示', body: RUBRIC }) +
      card({ title: '标的入选依据', sub: '每只标的对应的研报分类和出处', body: poolTbl }) +
      card({ title: '新闻入选记录', sub: '近 7 天全部入选新闻，含原文链接', body: newsTbl }) +
      card({ title: '估值口径', body: valTbl }) +
      card({ title: '事件热度口径与接入状态', body: heat }) +
      (DEEP ? card({ title: '深度分析提示词', sub: '两层：系统提示词（所有分析共用）+ 用户提示词（公司深度分析、事件反应分析）；下面的用户提示词以一家公司为例填好了数据', body: (() => {
        const pr = DEEP.prompts(), pre = (h, t) => '<div class="block"><div class="block-h">' + h + '</div><pre class="dp-pre">' + esc(t) + '</pre></div>';
        return pre('系统提示词（{context} 填当前页面上下文）', pr.system) + pre('用户提示词 ①：公司深度分析', pr.company) + pre('用户提示词 ②：事件反应分析', pr.event) +
          '<div class="block"><div class="block-h">模型可调用的工具（查询看板数据）</div><ul class="rules">' + pr.tools.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul></div>';
      })() }) : '') +
      '</div>';
  }

  /* ───────────── 路由与事件 ───────────── */
  const pages = { overview: renderOverview, chain: renderChain, market: renderMarket, capital: renderCapital, method: renderMethod };
  if (DEEP) pages.deep = DEEP.render;
  const done = {};
  function show(name) {
    if (name === 'tech') { location.replace('#chain'); return; }   /* 技术演进已并入产业链页 */
    if (!pages[name] || (name === 'method' && !INTERNAL)) name = 'overview';
    $$('.page').forEach(p => { p.hidden = p.dataset.page !== name; });
    $$('.tab').forEach(t => { if (t.dataset.tab === name) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
    if (!done[name]) { curPage = name; pages[name]($('.page[data-page="' + name + '"]')); done[name] = true; }
    else Object.keys(charts).forEach(k => charts[k].resize());
    document.title = NAMES[name] + ' · 物理AI行业看板';
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));

  document.addEventListener('input', e => { if (e.target.id === 'pk-q') { state.pkQ = e.target.value; drawPkRes(); } });
  document.addEventListener('change', e => {
    if (e.target.id === 'mood-day') setMoodDay(e.target.value);
    if (e.target.id === 'bt-cyc') selCyc(+e.target.value);
    if ((e.target.id === 'idx-from' || e.target.id === 'idx-to') && e.target.value) {
      state[e.target.id === 'idx-from' ? 'idxFrom' : 'idxTo'] = e.target.value;
      if (state.idxFrom > state.idxTo) { const x = state.idxFrom; state.idxFrom = state.idxTo; state.idxTo = x; drawIdxCustom(); }
      drawBoard(); drawIndex();
    }
  });
  document.addEventListener('click', e => {
    const t = e.target;
    const gmx = t.closest('[data-gomx]');
    if (gmx) { const [co, id] = gmx.dataset.gomx.split('|'); goMarket(co, id); return; }
    const cpk = t.closest('[data-calpick]');
    if (cpk) { const [i, co] = cpk.dataset.calpick.split('|'); if (state.sel.indexOf(+i) < 0) setSel(state.sel.concat(+i)); goMarket(co, null); return; }
    const bday = t.closest('[data-btday]');
    if (bday) {
      state.btDay = +bday.dataset.btday;
      document.querySelectorAll('.mc-c[data-btday]').forEach(x => { const on = x === bday; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', on); });
      const dl = document.querySelector('.mc-day'); if (dl) dl.outerHTML = btDayLine(state.btDay);
      return;
    }
    const bstep = t.closest('[data-btstep]');
    if (bstep) { const v = btView(), c = v.all[v.all.indexOf(v.sel) + +bstep.dataset.btstep]; if (c) selCyc(c.ka); return; }
    const mdb = t.closest('[data-mday]');
    if (mdb) { const ds = moodDays(), i = ds.indexOf(moodView().asOf) + +mdb.dataset.mday; if (ds[i]) setMoodDay(ds[i]); return; }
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
    const ge = t.closest('[data-go-ev]');
    if (ge) { goMarket(ge.dataset.goEv, ge.dataset.evId); return; }
    const tp = t.closest('[data-tc-prod]');
    if (tp) { const l = tp.dataset.tcProd; state.techProd = l && state.techProd !== l ? l : null; drawTechCo(); return; }
    const gt = t.closest('[data-go-tech]');
    if (gt) { const co = gt.dataset.goTech; state.techCo = co; state.techProd = null; if (location.hash !== '#chain') location.hash = 'chain'; if (done.chain) showTechCo(co); const tc = $('#tc-card'); if (tc && done.chain) tc.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); return; }
    const mc = t.closest('.mx-c');
    if (mc) {
      state.cell = { e: mc.dataset.e, s: /^\d+$/.test(mc.dataset.s) ? +mc.dataset.s : mc.dataset.s };
      $$('.mx-c').forEach(b => b.setAttribute('aria-pressed', b === mc));
      drawCell();
      return;
    }
    if (t.closest('[data-watch-add]')) { addWatch(); return; }
    const wd = t.closest('[data-watch-del]');
    if (wd) { watch.list = watch.list.filter(k => k !== wd.dataset.watchDel); store.set('pai.watch', watch.list); drawWatch(); return; }
    const ne = t.closest('[data-note-edit]');
    if (ne) { watch.edit = ne.dataset.noteEdit; drawWatch(); const ta = $('#note-ta'); if (ta) ta.focus(); return; }
    if (t.closest('[data-note-cancel]')) { watch.edit = null; drawWatch(); return; }
    const ns = t.closest('[data-note-save]') || t.closest('[data-note-del]');
    if (ns) {
      const key = ns.dataset.noteSave || ns.dataset.noteDel, text = ns.dataset.noteSave ? ($('#note-ta').value || '').trim() : '';
      saveNote(key, text).then(() => { watch.edit = null; watch.msg = ''; drawWatch(); }).catch(err => { watch.msg = err.message; drawWatch(); });
      return;
    }
    if (t.closest('[data-note-export]')) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(NOTES.map, null, 1)], { type: 'application/json' }));
      a.download = '物理AI看板-分析师标注-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(a); a.click(); a.remove();
      return;
    }
    const dpb = t.closest('[data-deep]');
    if (dpb && DEEP) {
      const i = +dpb.dataset.deep;
      DEEP.open(dpb.dataset.deepEv != null ? { kind: 'event', e: +dpb.dataset.deepEv, i: i } : { kind: 'company', i: i });
      if (location.hash === '#deep') show('deep'); else location.hash = 'deep';
      return;
    }
    const bc = t.closest('.bd-cell[data-idx]');
    if (bc) { state.idx = bc.dataset.idx; state.idxMore = false; drawIndex(); return; }
    const pk = t.closest('[data-pick]');
    if (pk) {
      const i = +pk.dataset.pick, at = state.sel.indexOf(i);
      setSel(at > -1 ? state.sel.filter(x => x !== i) : state.sel.concat(i));
      return;
    }
    const pa = t.closest('[data-pickall]');
    if (pa) { setSel(pa.dataset.pickall === 'none' ? [] : defaultSel()); return; }
    const tg = t.closest('[data-toggle="picker"]');
    if (tg) { state.picker = !state.picker; drawPicker(); return; }
    const cc = t.closest('[data-layer]');
    if (cc) { state.layer = state.layer === cc.dataset.layer ? '全部' : cc.dataset.layer; drawChain(); drawStocks(); const sc = $('#stocks-card'); if (sc && state.layer !== '全部') sc.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); return; }
    const more = t.closest('[data-more]');
    if (more) {
      const k = more.dataset.more;
      state[k] = !state[k];
      ({ calMore: drawCal, newsMore: drawNews, resMore: drawRes, idxMore: drawIndex, idxWatch: drawIndex, btStMore: drawBt, valMore: drawVal, purMore: drawPurTbl, finMore: drawFin, poolMore: drawStocks }[k])();
    }
  });

  document.addEventListener('change', e => {
    if (e.target.id === 'note-author') store.set('pai.author', e.target.value.trim().slice(0, 20));
    if (e.target.id === 'note-import' && e.target.files[0]) {
      e.target.files[0].text().then(t => {
        const m = JSON.parse(t);
        Object.keys(m).forEach(k => { if (/^(A股|港股|美股|指数):/.test(k) && m[k] && typeof m[k].text === 'string') NOTES.map[k] = { text: m[k].text.slice(0, 2000), author: String(m[k].author || '').slice(0, 20), at: String(m[k].at || '').slice(0, 16) }; });
        store.set('pai.notes', NOTES.map); watch.msg = ''; drawWatch();
      }).catch(() => { watch.msg = '导入失败：文件格式不对'; drawWatch(); });
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'watch-q') addWatch(); });
  loadNotes();

  /* ───────────── 刷新与盘中实时 ─────────────
     收盘数据由定时任务生成（每天 06:30、工作日 16:30）；页面开着时每 5 分钟检查 live.js 是否有新版本，有就提示重新载入。
     盘中由浏览器直接取腾讯行情（qt.gtimg.cn，允许跨域，非官方接口），按 build.py 的同一口径重算今日盘面、自选的当日涨跌和指数看板的当日点位；
     新闻、研报、舆情等不变。取不到或不在交易时段时保持收盘数据。涨跌停用腾讯给出的涨跌停价判断（收盘数据按日线涨跌幅推算，口径略有差别）。 */
  const RT = { live: '', k: 0, at: '', msg: '', busy: false, fresh: false, lm: null };
  const ORIG = {
    tape: L.tape ? JSON.parse(JSON.stringify(L.tape)) : null,
    last: L.pool.map(p => (p.last ? Object.assign({}, p.last) : null)),
    board: L.board.map(b => ({ level: b.level, day: b.day, m1: b.m1, ytd: b.ytd, asOf: b.asOf, n: (b.series || []).length, nd: (b.dates || []).length,
      members: (b.members || []).map(m => ({ day: m.day, m1: m.m1, ytd: m.ytd })) }))
  };
  const bjNow = () => new Date(Date.now() + 8 * 36e5);   /* 用 getUTC* 读出北京时间 */
  const bjDay = () => bjNow().toISOString().slice(0, 10);
  const bjMin = () => { const d = bjNow(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  function sessionOpen() {   /* A 股/港股 9:30–16:05，美股 21:30–次日 05:05（北京时间，含夏令时余量） */
    const w = bjNow().getUTCDay(), m = bjMin(), wk = w > 0 && w < 6;
    return (wk && ((m >= 570 && m <= 695) || (m >= 780 && m <= 965))) || (wk && m >= 1290) || (w > 1 && w < 7 && m <= 305);
  }
  const tcCode = p => (p.m === 'A股' ? (/^(92|43|83|87)/.test(p.c) ? 'bj' : /^[69]/.test(p.c) ? 'sh' : 'sz') + p.c : p.m === '港股' ? 'hk' + p.c : 'us' + p.c);
  const r2 = v => Math.round(v * 100) / 100, r1 = v => Math.round(v * 10) / 10;
  const avgOf = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  function parseQ(txt) {
    const out = {};
    txt.split(';').forEach(line => {
      const m = line.match(/v_([\w.]+)="([^"]*)"/);
      if (!m || !m[2]) return;
      const f = m[2].split('~'), k = m[1], ts = f[30] || '';
      let d, t;
      if (/^\d{14}$/.test(ts)) { d = ts.slice(0, 4) + '-' + ts.slice(4, 6) + '-' + ts.slice(6, 8); t = ts.slice(8, 10) + ':' + ts.slice(10, 12); }
      else { const x = ts.match(/(\d{4})[-/](\d{2})[-/](\d{2})\s+(\d{2}):(\d{2})/); if (!x) return; d = x[1] + '-' + x[2] + '-' + x[3]; t = x[4] + ':' + x[5]; }
      const px = +f[3], pc = +f[4];
      if (!(px > 0) || !(pc > 0)) return;
      const a = /^(sh|sz|bj)/.test(k);
      out[k] = { px, pc, chg: (px / pc - 1) * 100, hi: +f[33], amt: a ? +f[37] * 1e4 : +f[37], vol: +f[6], up: a ? +f[47] : 0, dn: a ? +f[48] : 0, d, t };
    });
    return out;
  }
  async function fetchQuotes(codes) {
    const parts = [];
    for (let i = 0; i < codes.length; i += 60) parts.push(codes.slice(i, i + 60));
    const res = await Promise.all(parts.map(c => fetch('https://qt.gtimg.cn/q=' + c.join(','), { cache: 'no-store' }).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    })));
    const dec = new TextDecoder('gbk'), out = {};
    res.forEach(b => Object.assign(out, parseQ(dec.decode(b))));
    return out;
  }
  /* 今日盘面：口径同 build.py market_mood 的 day()，“昨天”的状态取自 tape.rt.base */
  function rtTape(q) {
    const T0 = ORIG.tape;
    if (!T0 || !T0.ok || !T0.rt) return null;
    const rt = T0.rt;
    let day = '';
    L.pool.forEach(p => { const x = p.m === 'A股' && !p.control && rt.base[p.c] && q[tcCode(p)]; if (x && x.d > T0.asOf && x.d > day) day = x.d; });
    if (!day) return null;
    const rows = [];
    let tm = '';
    L.pool.forEach(p => {
      if (p.m !== 'A股' || p.control || !rt.base[p.c]) return;
      const x = q[tcCode(p)], b = rt.base[p.c];
      if (!x || x.d !== day || (!x.vol && !x.amt)) return;   /* 没报价或停牌 */
      if (x.t > tm) tm = x.t;
      const ok = !b[4], zt = ok && x.up > 0 && x.px >= x.up - 0.005, touch = ok && x.up > 0 && x.hi >= x.up - 0.005;
      rows.push({ p, b, x, r: x.chg / 100, zt, zb: touch && !zt, dt: ok && x.dn > 0 && x.px <= x.dn + 0.005, h: zt ? b[0] + 1 : 0, z5: b[1] + (zt ? 1 : 0), amt: x.amt, sh: x.amt / x.px });
    });
    if (rows.length < 10) return null;
    const hm = tm.split(':').map(Number), mm = hm[0] * 60 + hm[1];
    const frac = Math.min(240, Math.max(1, mm <= 690 ? mm - 570 : mm < 780 ? 120 : 120 + mm - 780)) / 240;   /* 已交易时间占全天的比例 */
    const n = rows.length, cnt = f => rows.filter(f).length;
    const o = { d: day, n, adv: cnt(r => r.r > 0), dec: cnt(r => r.r < 0), flat: cnt(r => r.r === 0), avg: r2(avgOf(rows.map(r => r.r)) * 100),
      zt: cnt(r => r.zt), zb: cnt(r => r.zb), dt: cnt(r => r.dt), height: Math.max.apply(null, rows.map(r => r.h)), ge2: cnt(r => r.h >= 2), live: tm, frac };
    o.seal = o.zt + o.zb ? Math.round(o.zt / (o.zt + o.zb) * 100) : null;
    o.upRatio = r1(o.adv / n * 100);
    o.amt = r1(rows.reduce((s, r) => s + r.amt, 0) / 1e8);
    const m20 = avgOf(rt.amt20);
    o.amtR = rt.amt20.length >= 10 && m20 > 0 ? r2(o.amt / frac / m20) : null;
    const bq = q[rt.bench];
    if (bq && bq.d === day) { o.bench = r2(bq.chg); o.rel = r2(o.avg - o.bench); }
    const yz = rows.filter(r => r.b[0] > 0);
    if (yz.length) {
      const rr = yz.map(r => r.r * 100).sort((a, b) => a - b), mid = rr.length >> 1;
      o.me = { n: yz.length, med: r2(rr.length % 2 ? rr[mid] : (rr[mid - 1] + rr[mid]) / 2), avg: r2(avgOf(rr)), red: Math.round(rr.filter(v => v > 0).length / rr.length * 100), again: yz.filter(r => r.zt).length };
      o.promo = {};
      [['1进2', b => b === 1], ['2进3', b => b === 2], ['3板以上', b => b >= 3]].forEach(([k, f]) => { const s = yz.filter(r => f(r.b[0])); o.promo[k] = [s.filter(r => r.zt).length, s.length]; });
      o.promoAll = Math.round(o.me.again / yz.length * 100);
    }
    const PARTS = [['upRatio', '上涨家数占比', x => x.upRatio], ['zt', '涨停家数', x => x.zt], ['seal', '封板率', x => x.seal], ['me', '赚钱效应', x => x.me && x.me.med], ['promo', '晋级率', x => x.promoAll]];
    o.parts = PARTS.map(([k, t, f]) => {
      const v = f(o) == null ? null : f(o), xs = (rt.win[k] || []).concat([v]).filter(x => x != null);
      return { k, t, v, p: v == null || xs.length < 20 ? null : Math.round((xs.filter(x => x < v).length + 0.5 * xs.filter(x => x === v).length) / xs.length * 100) };
    });
    const ps = o.parts.map(x => x.p).filter(x => x != null);
    o.score = ps.length ? Math.round(avgOf(ps)) : null;
    o.label = o.score == null ? null : (rt.labels.find(x => o.score < x[0]) || [0, null])[1];
    const pick = x => ({ n: x.p.n, c: x.p.c, tier: x.p.tier, l: x.p.l });
    const hs = {};
    rows.filter(r => r.zt).forEach(r => (hs[r.h] = hs[r.h] || []).push(Object.assign(pick(r), { z5: r.z5 })));
    const prevAt = h => Object.keys(rt.base).filter(c => rt.base[c][0] === h).length;
    const ladder = Object.keys(hs).map(Number).sort((a, b) => b - a).map(h => ({ h, names: hs[h], from: h > 1 ? prevAt(h - 1) : null }));
    const c5 = r => ((1 + (r.b[3] || 0)) * (1 + r.r) - 1) * 100;
    const layers = ['算力', '数据', '仿真', '传感器', '本体', '应用'].map(l => {
      const xs = rows.filter(r => r.p.l === l);
      if (!xs.length) return null;
      const best = xs.reduce((a, b) => (b.r > a.r ? b : a)), amt = xs.reduce((s, r) => s + r.amt, 0) / 1e8, a20 = rt.la20 && rt.la20[l];
      return { l, n: xs.length, avg: r2(avgOf(xs.map(r => r.r)) * 100), up: Math.round(xs.filter(r => r.r > 0).length / xs.length * 100), amt: r1(amt),
        amtR: a20 > 0 ? r2(amt / frac / a20) : null, zt: xs.filter(r => r.zt).length, d5: r2(avgOf(xs.map(c5))), lead: { n: best.p.n, chg: r2(best.r * 100) } };
    }).filter(Boolean).sort((a, b) => b.avg - a.avg);
    const srt = rows.slice().sort((a, b) => a.r - b.r);
    const mover = r => Object.assign(pick(r), { chg: r2(r.r * 100), vr: r.b[2] > 0 ? r2(r.sh / frac / r.b[2]) : null, amt: r.amt >= 1e6 ? r2(r.amt / 1e8) : null, zt: r.zt, zb: r.zb });
    const series = T0.series.slice(-19).concat([{ d: day, zt: o.zt, zb: o.zb, dt: o.dt, upRatio: o.upRatio, score: o.score, promoAll: o.promoAll == null ? null : o.promoAll, avg: o.avg, amt: o.amt, amtR: o.amtR, rel: o.rel == null ? null : o.rel, me: o.me ? o.me.med : null }]);
    let rel5 = T0.rel5;
    if (bq && bq.d === day && rt.br4 != null) { const p5 = avgOf(rows.map(c5)), b5 = ((1 + rt.br4) * (1 + bq.chg / 100) - 1) * 100; rel5 = { pool: r2(p5), bench: r2(b5), rel: r2(p5 - b5) }; }
    const ty = T0.today;
    return Object.assign({}, T0, {
      asOf: day, live: tm, n, nCore: rows.filter(r => r.p.tier === 'core').length, nWatch: rows.filter(r => r.p.tier !== 'core').length,
      today: o, yday: { zt: ty.zt, zb: ty.zb, dt: ty.dt, seal: ty.seal, height: ty.height, upRatio: ty.upRatio, score: ty.score, label: ty.label, promoAll: ty.promoAll },
      series, rel5, ladder, layers, moves: null,
      days: Object.assign({}, T0.days, { [T0.asOf]: { today: T0.today, yday: T0.yday, ladder: T0.ladder, broke: T0.broke, down: T0.down, trend: T0.trend, layers: T0.layers, themes: T0.themes, rel5: T0.rel5, movers: T0.movers, seal20: T0.seal20 } }),
      seal20: T0.seal20,
      broke: rows.filter(r => r.zb).map(r => Object.assign(pick(r), { chg: r2(r.r * 100) })),
      down: rows.filter(r => r.dt).map(pick),
      trend: rows.filter(r => r.z5 >= 2 && !r.zt).sort((a, b) => b.z5 - a.z5 || b.r - a.r).map(r => Object.assign(pick(r), { z5: r.z5, chg: r2(r.r * 100) })),
      movers: { up: srt.slice(-5).reverse().map(mover), down: srt.slice(0, 5).map(mover) },
      themes: T0.themes.map(t => { const b = L.board.find(x => x.market === 'A股' && x.theme === t.t); return Object.assign({}, t, { day: b ? b.day : t.day }); })
    });
  }
  /* 自选与标的池：报价日期晚于收盘数据的，当日涨跌换成实时，近一月、年初至今按当日涨跌复利近似 */
  function rtPool(q) {
    let k = 0;
    L.pool.forEach((p, i) => {
      const o = ORIG.last[i], x = q[tcCode(p)];
      p.last = o;
      if (!o || !o.d || !x || x.d <= o.d || (!x.vol && !x.amt)) return;
      const g = 1 + x.chg / 100, ny = x.d.slice(0, 4) !== o.d.slice(0, 4);
      p.last = Object.assign({}, o, { d: x.d, chg: r2(x.chg), m1: o.m1 == null ? null : r1(((1 + o.m1 / 100) * g - 1) * 100),
        ytd: ny ? r1(x.chg) : o.ytd == null ? null : r1(((1 + o.ytd / 100) * g - 1) * 100), live: x.t });
      k++;
    });
    return k;
  }
  /* 指数看板：分市场指数按当前成分权重和实时涨跌估算当日点位（停牌成分按 0 计）；全球合成指数不动 */
  function rtBoard(q) {
    L.board.forEach((b, j) => {
      const o = ORIG.board[j];
      if (b.series) b.series.length = o.n;
      if (b.dates) b.dates.length = o.nd;
      Object.assign(b, { level: o.level, day: o.day, m1: o.m1, ytd: o.ytd, asOf: o.asOf, live: '' });
      (b.members || []).forEach((m, i) => Object.assign(m, o.members[i]));
      if (b.composite || b.level == null || !(b.members || []).length) return;
      let sw = 0, sr = 0, cw = 0, d = '', t = '';
      b.members.forEach(m => {
        sw += m.w || 0;
        const x = q[tcCode({ m: b.market, c: m.c })];
        if (!x || x.d <= b.asOf) return;
        cw += m.w || 0; sr += (m.w || 0) * x.chg;
        if (x.d > d) d = x.d;
        if (x.t > t) t = x.t;
        const g = 1 + x.chg / 100;
        Object.assign(m, { day: r2(x.chg), m1: m.m1 == null ? null : r1(((1 + m.m1 / 100) * g - 1) * 100), ytd: m.ytd == null ? null : r1(((1 + m.ytd / 100) * g - 1) * 100) });
      });
      if (!sw || cw < sw / 2) return;   /* 有实时报价的成分不足一半权重，不估算 */
      const dy = sr / sw, g = 1 + dy / 100, ny = d.slice(0, 4) !== String(o.asOf).slice(0, 4);
      Object.assign(b, { level: Math.round(o.level * g * 10) / 10, day: r2(dy), m1: o.m1 == null ? null : r1(((1 + o.m1 / 100) * g - 1) * 100),
        ytd: ny ? r1(dy) : o.ytd == null ? null : r1(((1 + o.ytd / 100) * g - 1) * 100), asOf: d, live: t });
      if (b.series) b.series.push(b.level);
      if (b.dates) b.dates.push(d);
    });
  }
  function visiblePage() { const p = $('.page:not([hidden])'); return p ? p.dataset.page : ''; }
  function rtRerender() {
    const vis = visiblePage();
    ['overview', 'chain', 'market'].forEach(n => {
      if (n !== vis) { done[n] = false; return; }
      if (n === 'chain') { drawChain(); drawStocks(); return; }
      const y = window.scrollY;
      curPage = n; REG[n] = []; pages[n]($('.page[data-page="' + n + '"]'));
      window.scrollTo(0, y);
    });
    $('#asof').textContent = RT.live ? L.tape.asOf + ' ' + RT.live + (RT.live >= '15:00' ? ' 实时' : ' 盘中') : (L.asOf || D.asOf);
  }
  async function rtRefresh(manual) {
    if (RT.busy) return;
    RT.busy = true; RT.msg = ''; drawRtBar();
    try {
      const codes = Array.from(new Set(L.pool.map(tcCode).concat(ORIG.tape && ORIG.tape.rt ? [ORIG.tape.rt.bench] : [])));
      const q = await fetchQuotes(codes);
      const k = rtPool(q);
      rtBoard(q);
      const T = rtTape(q);
      L.tape = T || ORIG.tape;
      RT.live = T ? T.live : '';   /* A 股盘面重算了才显示时间 */
      RT.k = k;
      RT.at = bjNow().toISOString().slice(11, 16);
      if (!k && manual) RT.msg = '当前不在交易时段';
      rtRerender();
    } catch (e) {
      RT.msg = '实时行情获取失败';
    }
    RT.busy = false; drawRtBar();
  }
  async function checkNew() {
    try {
      const r = await fetch('assets/js/live.js', { method: 'HEAD', cache: 'no-store' });
      const v = r.headers.get('ETag') || r.headers.get('Last-Modified');
      if (!v) return;
      if (RT.lm == null) RT.lm = v;
      else if (v !== RT.lm && !RT.fresh) { RT.fresh = true; drawRtBar(); }
    } catch (e) { /* 检查不了就不提示 */ }
  }
  function nextRun() {   /* 定时任务：每天 06:30，工作日 16:30；生成约需 15 分钟 */
    const w = bjNow().getUTCDay(), m = bjMin();
    if (m < 390) return '今天 06:30';
    if (w > 0 && w < 6 && m < 990) return '今天 16:30';
    return '明天 06:30';
  }
  function drawRtBar() {
    const el = $('#rt-bar');
    if (!el) return;
    const left = RT.live
      ? (RT.live >= '15:00' ? '<b>已收盘 ' : '<span class="rt-dot" aria-hidden="true"></span><b>盘中 ') + esc(RT.live) + '</b>'
      : '<b>收盘数据</b><span>截至 ' + esc(L.asOf || '') + ' · 下次更新 ' + nextRun() + '</span>';
    el.innerHTML = '<div class="rt-l">' + left + (RT.msg ? '<span class="rt-msg">' + esc(RT.msg) + '</span>' : '') + '</div><div class="rt-r">' +
      (RT.fresh ? '<button type="button" class="btn-more btn-rt is-new" data-rt="reload">有新数据，点击载入</button>' : '') +
      '<button type="button" class="btn-more btn-rt" data-rt="refresh"' + (RT.busy ? ' disabled' : '') + '>' + (RT.busy ? '刷新中…' : '↻ 刷新') + '</button></div>';
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-rt]');
    if (!b) return;
    if (b.dataset.rt === 'reload') { sessionStorage.setItem('pai.y', String(window.scrollY)); location.reload(); }
    else if (b.dataset.rt === 'refresh') { if (RT.fresh) { sessionStorage.setItem('pai.y', String(window.scrollY)); location.reload(); } else { checkNew(); rtRefresh(true); } }
  });
  function rtInit() {
    const y = +sessionStorage.getItem('pai.y');
    if (y) { sessionStorage.removeItem('pai.y'); setTimeout(() => window.scrollTo(0, y), 300); }
    checkNew();
    rtRefresh(false);
    setInterval(() => { if (!document.hidden && sessionOpen()) rtRefresh(false); }, 60000);
    setInterval(() => { if (!document.hidden) checkNew(); }, 300000);
  }

  $('#asof').textContent = L.asOf || D.asOf;
  const gen = $('#gen'); if (gen && L.generatedAt) gen.textContent = '数据更新于 ' + L.generatedAt + '。';
  const ml = $('#method-link'); if (ml) ml.hidden = !INTERNAL;
  show(location.hash.slice(1) || 'overview');
  rtInit();
})();
