#!/usr/bin/env bash
# Publishes web/dist to the gh-pages branch (GitHub Pages serves it at /risklens/).
set -euo pipefail
cd "$(dirname "$0")/.."
npm run web:build
tmp="$(mktemp -d)"
cp -r web/dist/. "$tmp/"
touch "$tmp/.nojekyll"
cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$OLDPWD" config user.name)" -c user.email="$(git -C "$OLDPWD" config user.email)" commit -q -m "Deploy web UI"
git push -f "$(git -C "$OLDPWD" remote get-url origin)" gh-pages
