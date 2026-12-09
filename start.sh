#!/bin/sh
# Linux serverda ishga tushirish: bot to'xtasa, 5 soniyadan keyin o'zi qayta yonadi.
# Ishlatish:  chmod +x start.sh && ./start.sh
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js o'rnatilmagan (kerak: 20 yoki yangisi)"; exit 1; }
[ -f .env ] || { echo ".env fayli yo'q: cp .env.example .env va to'ldiring"; exit 1; }
while true; do
  node bot.js
  echo "Bot to'xtadi. 5 soniyadan keyin qayta ishga tushadi..."
  sleep 5
done
