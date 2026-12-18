#!/bin/bash
# 一键推送源码到 GitHub 空仓库
# 用法：在终端运行 bash push-to-github.sh，按提示输入 GitHub Personal Access Token

set -e
cd "$(dirname "$0")"

REPO_URL="https://github.com/chao57521/linqu-haopin-recommender.git"

echo "=== 临朐好品推荐官 - 推送到 GitHub ==="
echo "目标仓库：$REPO_URL"
echo

if [ -z "$GITHUB_TOKEN" ]; then
  echo "请输入 GitHub Personal Access Token（需要 repo 权限）："
  echo "（生成地址：https://github.com/settings/tokens/new，勾选 repo，_export 后粘贴）"
  printf "Token: "
  read -rs GITHUB_TOKEN
  echo
fi

if [ -z "$GITHUB_TOKEN" ]; then
  echo "错误：Token 不能为空"
  exit 1
fi

# 若已存在 git 仓库则复用，否则初始化
if [ ! -d .git ]; then
  git init
  echo "已初始化 git 仓库"
fi

# 用 token 构造带认证的 remote（不会写入明文 token 到仓库文件）
git remote remove origin 2>/dev/null || true
git remote add origin "https://x-access-token:${GITHUB_TOKEN}@github.com/chao57521/linqu-haopin-recommender.git"

git add -A
git -c user.name="chao57521" -c user.email="chao57521@users.noreply.github.com" \
  commit -m "Initial commit: 临朐好品推荐官电商独立站" || echo "没有新的改动需要提交"

echo "正在推送..."
git branch -M main
git push -u origin main

# 清除 remote 中的 token
git remote set-url origin "$REPO_URL"

echo
echo "推送完成：$REPO_URL"
