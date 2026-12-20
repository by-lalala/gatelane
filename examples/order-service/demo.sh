#!/usr/bin/env bash
# GateLane 可复现 Demo（基线 12.5 剧本 1–9）
# 用法：bash examples/order-service/demo.sh [--workdir <dir>] [--summary-file <file>]
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
exec node "$DIR/scripts/demo.mjs" "$@"
