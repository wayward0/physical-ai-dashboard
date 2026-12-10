#!/bin/bash
# 部署深度分析的大模型转发（netlify-proxy/，Netlify Edge Function，站点 physical-ai-llm）。
# 需要：pipeline/.env 里的 NETLIFY_AUTH_TOKEN；环境变量 DASHSCOPE_API_KEY / LLM_BASE_URL / LLM_MODEL_MAX 已在 Netlify 站点上设置。
# 打包 Edge Function 需要 Deno：netlify-cli 自动下载 Deno 在国内会卡住，先用 npm 镜像装好 deno 放进 PATH。
set -e
cd "$(dirname "$0")/../netlify-proxy"
export NETLIFY_AUTH_TOKEN=$(grep '^NETLIFY_AUTH_TOKEN=' ../pipeline/.env | cut -d= -f2-)
export NETLIFY_SITE_ID=370d5915-cb9e-44cb-8b67-33bffb31ec51
TOOLS=${TOOLS:-$HOME/.cache/pai-netlify}
if [ ! -x "$TOOLS/node_modules/.bin/netlify" ]; then
  mkdir -p "$TOOLS" && (cd "$TOOLS" && npm install --no-audit --no-fund netlify-cli && npm install --no-audit --no-fund --registry=https://registry.npmmirror.com deno)
fi
PATH="$TOOLS/node_modules/.bin:$PATH" netlify deploy --prod --no-build --dir public
