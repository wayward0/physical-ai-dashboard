/* 周报资料页处理（无头浏览器）：
 *   node pages.js extract in.json out.json   —— 打开每个网址，提取正文段落和图片（带编号），给模型写作用
 *   node pages.js shoot plan.json outdir     —— 回到原网页，按编号截取引用的段落和图片，放进底稿和 Word
 * 段落编号规则在两步里完全一样（同一套选择器、同样的顺序），所以 extract 时的 P3 就是 shoot 时的 P3。
 * in.json:   [{id, url}]
 * plan.json: [{id, url, blocks:[[3,4],[9]], images:[2]}]   blocks 里每组是连续段落，截成一张图 */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const LIBS = path.join(process.env.HOME, '.local/chromelibs/root/usr/lib/x86_64-linux-gnu');
const EXE = path.join(process.env.HOME, '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');

/* 在页面里给正文段落和图片打编号（data-pai-b / data-pai-i），返回文字和图片信息 */
function tag() {
  const bad = el => el.closest('nav, footer, header, aside, .footer, .header, .nav, .comment, .comments, .recommend, .related, .share, .sidebar, script, style, noscript');
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 150 && r.height > 8 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  let cand = [...document.querySelectorAll('p, h2, h3, h4, li, blockquote')].filter(el => !bad(el) && vis(el) && clean(el.innerText).length >= 20 && !/^(广告声明|免责声明|声明：|责任编辑|文章来源|原标题|在东方财富看资讯行情)/.test(clean(el.innerText)));
  cand = cand.filter(el => !cand.some(o => o !== el && el.contains(o)));   // 去掉包含其他候选的外层元素
  if (cand.length < 4) {   // 有的站点正文没有 <p>：退回到直接含文字的 div / section
    cand = [...document.querySelectorAll('div, section, span')].filter(el => !bad(el) && vis(el) &&
      [...el.childNodes].some(n => n.nodeType === 3 && clean(n.textContent).length >= 30));
    cand = cand.filter(el => !cand.some(o => o !== el && el.contains(o)));
  }
  // 正文容器：包含至少 60% 候选段落的最深一层祖先；段落和图片都只在容器里取（去掉侧栏、推荐位、广告图）
  let root = document.body;
  // 常见站点的正文容器，按优先级逐个试（querySelector 传一串选择器会按文档顺序返回，可能先命中别处）
  const SEL = ['#ContentBody', '.txtinfos', '#artibody', '#js_content', '.rich_media_content', '.post_content', '.article-content', '.article_content', '.news_txt', '.content_area', '.main-text', '.article-body', 'article'];
  const known = SEL.map(q => document.querySelector(q)).find(k => k && cand.some(el => k.contains(el)) && clean(k.innerText).length >= 80);
  if (known) { root = known; cand = cand.filter(el => root.contains(el)); }
  else if (cand.length >= 4) {   // 按文字量加权：侧栏标题短，正文段落长
    const cnt = new Map(), len = el => clean(el.innerText).length;
    const total = cand.reduce((t, el) => t + len(el), 0);
    for (const el of cand) for (let a = el.parentElement; a; a = a.parentElement) cnt.set(a, (cnt.get(a) || 0) + len(el));
    let best = null, depth = -1;
    for (const [a, n] of cnt) {
      if (n < total * 0.6) continue;
      let d = 0; for (let x = a; x; x = x.parentElement) d++;
      if (d > depth) { depth = d; best = a; }
    }
    if (best) root = best;
    cand = cand.filter(el => root.contains(el));
  }
  const blocks = cand.slice(0, 200).map((el, i) => { el.setAttribute('data-pai-b', i); return { i: i, text: clean(el.innerText).slice(0, 1200) }; });
  // 图片还要落在正文段落所在的列和上下范围内（去掉侧栏、底部推荐的图）
  const bx = cand.map(el => { const r = el.getBoundingClientRect(); return { l: r.left + scrollX, r: r.right + scrollX, t: r.top + scrollY, b: r.bottom + scrollY }; });
  const med = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];   // 用中位数，个别侧栏条目不影响
  const L0 = med(bx.map(x => x.l)) - 60, R0 = med(bx.map(x => x.r)) + 60, T0 = Math.min(...bx.map(x => x.t)) - 800, B0 = Math.max(...bx.map(x => x.b)) + 400;
  const inCol = im => { if (!bx.length) return true; const r = im.getBoundingClientRect(), cx = (r.left + r.right) / 2 + scrollX, cy = (r.top + r.bottom) / 2 + scrollY; return cx >= L0 && cx <= R0 && cy >= T0 && cy <= B0; };
  const imgs = [...root.querySelectorAll('img')].filter(im => !bad(im) && im.naturalWidth >= 360 && im.naturalHeight >= 180 && vis(im) && inCol(im));
  const images = imgs.slice(0, 30).map((im, i) => {
    im.setAttribute('data-pai-i', i);
    const fig = im.closest('figure');
    const cap = clean((fig && fig.querySelector('figcaption') && fig.querySelector('figcaption').innerText) || im.alt || im.title ||
      (im.parentElement && im.parentElement.nextElementSibling && im.parentElement.nextElementSibling.innerText) || '').slice(0, 120);
    return { i: i, w: im.naturalWidth, h: im.naturalHeight, caption: cap };
  });
  const meta = n => { const m = document.querySelector('meta[property="' + n + '"], meta[name="' + n + '"]'); return m ? m.content : ''; };
  return { title: clean(document.title), site: meta('og:site_name'), published: meta('article:published_time') || meta('publishdate') || meta('PubDate'), blocks: blocks, images: images };
}

/* 截图前清掉登录弹窗、悬浮广告、吸顶导航等浮层（fixed / sticky 元素），恢复页面滚动 */
function unclutter() {
  document.querySelectorAll('body *').forEach(el => {
    const s = getComputedStyle(el);
    if (s.position === 'fixed' || s.position === 'sticky') el.style.setProperty('display', 'none', 'important');
  });
  for (const el of [document.documentElement, document.body]) { el.style.setProperty('overflow', 'visible', 'important'); el.style.setProperty('filter', 'none', 'important'); }
}

async function open(ctx, url) {
  const p = await ctx.newPage();
  await p.goto(url, { timeout: 45000, waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(2500);
  // 慢慢滚到底，触发懒加载图片，再回到顶部
  await p.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight && y < 30000; y += 700) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); }
    window.scrollTo(0, 0);
  });
  await p.waitForTimeout(1200);
  return p;
}

/* 同时开 N 个标签页处理，结果按输入顺序返回（网页等待时间占大头，并行能省 3/4 的时间） */
const N = +(process.env.PAI_TABS || 4);
async function pool(items, fn) {
  const out = new Array(items.length);
  let k = 0;
  await Promise.all(Array.from({ length: Math.min(N, items.length) }, async () => {
    while (k < items.length) { const i = k++; out[i] = await fn(items[i]); }
  }));
  return out;
}

async function extract(list, out) {
  const browser = await chromium.launch({ executablePath: EXE, env: Object.assign({}, process.env, { LD_LIBRARY_PATH: LIBS }) });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1600 }, locale: 'zh-CN', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0 Safari/537.36' });
  const res = await pool(list, async s => {
    let p = null;
    try {
      p = await open(ctx, s.url);
      const r = await p.evaluate(tag);
      console.log('  ' + s.id + ' 段落 ' + r.blocks.length + ' 图片 ' + r.images.length + ' ' + r.title.slice(0, 30));
      return Object.assign({ id: s.id, url: s.url, ok: r.blocks.reduce((t, b) => t + b.text.length, 0) >= 150 }, r);
    } catch (e) {
      console.log('  ' + s.id + ' 打不开：' + e.message.slice(0, 80));
      return { id: s.id, url: s.url, ok: false, error: e.message.slice(0, 200) };
    } finally { if (p) await p.close().catch(() => {}); }
  });
  fs.writeFileSync(out, JSON.stringify(res, null, 1));
  await browser.close();
}

async function shoot(plan, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE, env: Object.assign({}, process.env, { LD_LIBRARY_PATH: LIBS }) });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 1.5, locale: 'zh-CN', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0 Safari/537.36' });
  const done = await pool(plan, async s => {
    const item = { id: s.id, url: s.url, blocks: [], images: [], errors: [] };
    let p = null;
    try {
      p = await open(ctx, s.url);
      await p.evaluate(tag);
      for (const grp of s.blocks || []) {
        await p.evaluate(unclutter);   // 弹窗可能定时出现，每张截图前都清一次
        // 整页坐标（getBoundingClientRect + 滚动量），配合 fullPage 截图不受当前滚动位置影响
        const box = await p.evaluate(ids => {
          const rs = ids.map(i => document.querySelector('[data-pai-b="' + i + '"]')).filter(Boolean).map(e => e.getBoundingClientRect());
          if (!rs.length) return null;
          return { x: Math.min(...rs.map(r => r.left)) + scrollX, y: Math.min(...rs.map(r => r.top)) + scrollY, r: Math.max(...rs.map(r => r.right)) + scrollX, b: Math.max(...rs.map(r => r.bottom)) + scrollY };
        }, grp);
        if (!box) { item.errors.push('段落 ' + grp.join(',') + ' 找不到'); continue; }
        const x = Math.max(0, box.x - 8), y = Math.max(0, box.y - 8);
        const f = path.join(dir, s.id + '_P' + grp.join('-') + '.png');
        await p.screenshot({ path: f, clip: { x: x, y: y, width: box.r + 8 - x, height: Math.min(box.b + 8 - y, 6000) }, fullPage: true });
        item.blocks.push({ idx: grp, file: f });
      }
      for (const i of s.images || []) {
        const h = await p.$('[data-pai-i="' + i + '"]');
        if (!h) { item.errors.push('图片 ' + i + ' 找不到'); continue; }
        await h.scrollIntoViewIfNeeded();
        await p.waitForTimeout(500);
        await p.evaluate(unclutter);
        const f = path.join(dir, s.id + '_I' + i + '.png');
        await h.screenshot({ path: f });
        item.images.push({ idx: i, file: f });
      }
    } catch (e) { item.errors.push(e.message.slice(0, 200)); }
    finally { if (p) await p.close().catch(() => {}); }
    console.log('  ' + s.id + ' 段落截图 ' + item.blocks.length + ' 图片 ' + item.images.length + (item.errors.length ? ' 问题：' + item.errors.join('；') : ''));
    return item;
  });
  fs.writeFileSync(path.join(dir, 'shots.json'), JSON.stringify(done, null, 1));
  await browser.close();
}

(async () => {
  const [mode, a, b] = process.argv.slice(2);
  const input = JSON.parse(fs.readFileSync(a, 'utf8'));
  if (mode === 'extract') await extract(input, b);
  else if (mode === 'shoot') await shoot(input, b);
  else { console.log('用法：node pages.js extract|shoot in.json out'); process.exit(1); }
})();
