#!/bin/bash
# 每日数据更新：抓取并计算 → 数据有变化就提交 assets/js/live.js 并推送到 GitHub。
# 由 crontab 调用（每天 06:30，北京时间）。日志在 pipeline/logs/，保留 30 天。
# 手动运行：bash pipeline/daily.sh
set -u
ROOT=/data/iah_ai/xuyuhang/physical-ai-dashboard
cd "$ROOT" || exit 1
export HOME=/data/iah_ai
export PATH=/data/iah_ai/.local/bin:/usr/local/bin:/usr/bin:/bin
export UV_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple   # 默认的 PyPI 在这台服务器上会卡住

mkdir -p pipeline/logs
LOG="pipeline/logs/daily-$(date +%F).log"
exec 9>pipeline/logs/.lock
flock -n 9 || { echo "$(date '+%F %T') 上一次任务还在运行，跳过" >> "$LOG"; exit 0; }

{
  echo "== $(date '+%F %T') 开始"
  if timeout 3000 uv run python pipeline/build.py; then
    if git diff --quiet -- assets/js/live.js; then
      echo "数据没有变化，不提交"
    else
      # 只提交数据文件；工作区里其他未提交的改动不受影响
      git commit -q -m "数据更新 $(date +%F)" -- assets/js/live.js \
        && timeout 300 git push -q origin main \
        && echo "已提交并推送" || echo "提交或推送失败"
    fi
  else
    echo "数据管线运行失败（退出码 $?），本次不提交"
  fi
  echo "== $(date '+%F %T') 结束"
} >> "$LOG" 2>&1

find pipeline/logs -name 'daily-*.log' -mtime +30 -delete
