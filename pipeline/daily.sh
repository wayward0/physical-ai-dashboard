#!/bin/bash
# 每日数据更新：抓取并计算 → 数据有变化就提交 assets/js/live.js 和事件自动扫描的结果（pipeline/events_auto.json 等）并推送到 GitHub。
# 由 crontab 调用（北京时间）：每天 06:30 一次（取美股收盘），交易日 16:30 再跑一次（取 A 股和港股收盘，首页“今日盘面”当天可见）。
# 交易日盘后那次还会存档当天日报；周五再生成周报行情数据和主题候选（见文件末尾）。
# 日志在 pipeline/logs/，保留 30 天。
# 手动运行：bash pipeline/daily.sh
set -u
ROOT=/data/iah_ai/xuyuhang/physical-ai-dashboard
cd "$ROOT" || exit 1
export HOME=/data/iah_ai
export PATH=/data/iah_ai/.local/bin:/usr/local/bin:/usr/bin:/bin
export UV_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple   # 默认的 PyPI 在这台服务器上会卡住
export PAI_PX_MAX_AGE_H=2   # 行情缓存只认 2 小时内的，保证早晚两次都重新取到最新收盘
FILES="assets/js/live.js pipeline/events_auto.json pipeline/events_pending.json pipeline/scan_state.json pipeline/mentions.json"
TAG=$([ "$(date +%H)" -ge 12 ] && echo "盘后数据更新" || echo "数据更新")

mkdir -p pipeline/logs
LOG="pipeline/logs/daily-$(date +%F).log"
exec 9>pipeline/logs/.lock
flock -n 9 || { echo "$(date '+%F %T') 上一次任务还在运行，跳过" >> "$LOG"; exit 0; }

{
  echo "== $(date '+%F %T') 开始"
  if timeout 3000 uv run python pipeline/build.py; then
    if git diff --quiet -- $FILES; then
      echo "数据没有变化，不提交"
    else
      # 只提交数据文件；工作区里其他未提交的改动不受影响
      git commit -q -m "$TAG $(date +%F)" -- $FILES \
        && timeout 300 git push -q origin main \
        && echo "已提交并推送" || echo "提交或推送失败"
    fi
  else
    echo "数据管线运行失败（退出码 $?），本次不提交"
  fi
  # 交易日盘后：用内网页面生成当天日报并存档（data/daily/，周报第 4、5 部分和底稿 sheet 3 用）
  if [ "$(date +%H)" -ge 12 ]; then
    echo "-- $(date '+%F %T') 日报存档"
    (cd pipeline/browser && PATH=/data/iah_ai/.local/node/bin:$PATH timeout 1200 node daily_archive.js "$(date +%F)") || echo "日报存档失败"
    # 周五：周报第 3 部分行情数据 + 数据底稿，再生成 3 个主题候选，等分析师在“深度分析-周报”里选
    if [ "$(date +%u)" = 5 ]; then
      echo "-- $(date '+%F %T') 周报行情与主题候选"
      timeout 2400 uv run python pipeline/weekly_market.py && \
        PATH=/data/iah_ai/.local/node/bin:$PATH timeout 1200 uv run python pipeline/weekly_theme.py propose || echo "周报准备失败"
    fi
  fi
  echo "== $(date '+%F %T') 结束"
} >> "$LOG" 2>&1

find pipeline/logs -name 'daily-*.log' -mtime +30 -delete
