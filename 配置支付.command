#!/bin/bash
# 双击本文件：打开「支付配置向导」，按提示把支付宝 / 微信支付资料填进来即可。
cd "$(dirname "$0")" || exit 1
clear
if ! command -v node >/dev/null 2>&1; then
  echo "没有找到 node，请先在终端里安装 Node.js（https://nodejs.org）后再双击本文件。"
  echo
  read -n 1 -s -r -p "按任意键关闭窗口..."
  exit 1
fi
node scripts/pay-setup.js
echo
echo "—— 向导已结束，按任意键关闭这个窗口 ——"
read -n 1 -s -r
