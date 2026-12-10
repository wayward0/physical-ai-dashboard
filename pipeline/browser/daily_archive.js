/* 日报存档：用内网看板的「深度分析 → 日报」生成指定日期的日报，保存 Markdown、截图和来源链接校验结果。
 * 周报第 4、5 部分（公告汇总、新闻汇总）和文字底稿的「3」sheet 用这里的存档。
 * 用法：node pipeline/browser/daily_archive.js 2026-12-10 [2026-12-09 ...]
 * 输出：data/daily/<日期>.md、<日期>.png、<日期>.json */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'data', 'daily');
const URL = process.env.PAI_URL || 'http://172.18.2.2:8765/#deep';
/* 服务器没有装浏览器依赖的系统库，用解压在 ~/.local/chromelibs 的那份 */
const LIBS = path.join(process.env.HOME, '.local/chromelibs/root/usr/lib/x86_64-linux-gnu');
const EXE = path.join(process.env.HOME, '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');

async function one(browser, day) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 1400 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('  页面错误', e.message));
  await p.goto(URL, { timeout: 60000 });
  await p.waitForSelector('#dp-rail [data-type]', { timeout: 60000 });
  await p.waitForTimeout(3000);   // 等团队接口检测完
  await p.click('#dp-rail [data-type="日报"]');
  const ok = await p.$('#dp-day option[value="' + day + '"]');
  if (!ok) { console.log('  ' + day + ' 没有入选新闻，跳过'); await ctx.close(); return false; }
  await p.selectOption('#dp-day', day);
  await p.click('#dp-pick [data-dp="go"]');
  const t0 = Date.now();
  for (;;) {
    await p.waitForTimeout(5000);
    const run = await p.evaluate(() => !!document.querySelector('[data-dp="stop"]'));
    if (!run) break;
    if (Date.now() - t0 > 15 * 60e3) throw new Error('生成超时');
  }
  const err = await p.evaluate(() => { const e = document.querySelector('#dp-out .dp-err, #dp-out .err'); return e ? e.innerText : ''; });
  if (err || !(await p.$('[data-dp="dl"]'))) throw new Error('生成失败：' + (err || '没有输出'));
  // 等来源链接校验结束
  for (let k = 0; k < 24; k++) {
    const wait = await p.evaluate(() => /检查中|正在逐个检查/.test((document.querySelector('#dp-out') || {}).innerText || ''));
    if (!wait) break;
    await p.waitForTimeout(5000);
  }
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-dp="dl"]')]);
  fs.mkdirSync(OUT, { recursive: true });
  await dl.saveAs(path.join(OUT, day + '.md'));
  const art = await p.$('.dp-md');
  await art.screenshot({ path: path.join(OUT, day + '.png') });
  const links = await p.evaluate(() => [...document.querySelectorAll('.dp-md a')].map(a => ({ text: a.innerText, url: a.href, state: a.className.replace('lk-', '') })));
  fs.writeFileSync(path.join(OUT, day + '.json'), JSON.stringify({ day: day, made: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), links: links }, null, 1));
  console.log('  ' + day + ' 完成（' + Math.round((Date.now() - t0) / 1000) + ' 秒，链接 ' + links.length + ' 个）');
  await ctx.close();
  return true;
}

(async () => {
  const days = process.argv.slice(2);
  if (!days.length) { console.log('用法：node daily_archive.js YYYY-MM-DD ...'); process.exit(1); }
  const browser = await chromium.launch({ executablePath: EXE, env: Object.assign({}, process.env, { LD_LIBRARY_PATH: LIBS }) });
  let bad = 0;
  for (const d of days) {
    console.log('日报 ' + d + ' …');
    try { await one(browser, d); } catch (e) { bad++; console.log('  失败：' + e.message); }
  }
  await browser.close();
  process.exit(bad ? 2 : 0);
})();
