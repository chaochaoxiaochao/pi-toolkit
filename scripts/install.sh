#!/usr/bin/env bash
# Install pi-toolkit global pieces.
# 1) global AGENTS.md         -> <agent-dir>/AGENTS.md       (pi 启动时自动加载的全局指令)
# 2) global providers/*.md    -> <agent-dir>/providers/*.md  (按模型家族请求期附加的补充指南)
#    pi 安装包另跑: pi install npm:@maxiaochao/pi-toolkit
set -euo pipefail
cd "$(dirname "$0")/.."

AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
case "$AGENT_DIR" in
  "~") AGENT_DIR="$HOME" ;;
  "~/"*) AGENT_DIR="$HOME/${AGENT_DIR#~/}" ;;
esac

echo "==> global AGENTS.md -> $AGENT_DIR/AGENTS.md"
mkdir -p "$AGENT_DIR/providers"
rm -f "$AGENT_DIR/AGENTS.md"
cp global/AGENTS.md "$AGENT_DIR/AGENTS.md"
echo "==> global providers/*.md -> $AGENT_DIR/providers/"
for src in global/providers/*.md; do
  name="$(basename "$src")"
  rm -f "$AGENT_DIR/providers/$name"
  cp "$src" "$AGENT_DIR/providers/$name"
done
echo "installed. run /reload (or restart pi) to load it."
