#!/usr/bin/env bash
# Fresh Ubuntu/Debian VM -> running chat on port 80.
# Usage: curl -fsSL <raw url of this file> | bash -s -- https://github.com/<you>/tg-chat.git
set -euo pipefail
REPO="${1:?pass the git repo URL}"

if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
  sudo usermod -aG docker "$USER" || true
fi

sudo ufw allow 80/tcp 2>/dev/null || true
sudo ufw allow 8000/tcp 2>/dev/null || true

[ -d tg-chat ] || git clone "$REPO" tg-chat
cd tg-chat
git pull
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s/please-change-me-to-a-long-random-string/$(openssl rand -hex 32)/" .env
fi
sudo docker compose up -d --build
echo "Done. Open http://$(curl -s ifconfig.me)/"
