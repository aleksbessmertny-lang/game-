#!/bin/zsh
# Запускает игру одним двойным щелчком: сервер замка (если ещё не запущен) и окно игры.
# Когда окно игры закрывают, сервер, запущенный отсюда, тоже останавливается.
HERE="${0:A:h}"
UE="${UE_ROOT:-/Users/Shared/Epic Games/UE_5.8}"
cd "$HERE"

NODE="$(command -v node)"
[ -z "$NODE" ] && NODE="$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | tail -1)"
if [ -z "$NODE" ]; then
  echo "Не найден Node.js, без него сервер замка не запустится."; read -k1; exit 1
fi

SERVER_PID=""
if ! lsof -iTCP:8080 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Запускаю сервер замка…"
  "$NODE" src/server/main.js > "$HERE/client/Saved/server.log" 2>&1 &
  SERVER_PID=$!
  sleep 1
fi

echo "Запускаю игру. Первое открытие может занять минуту."
echo "Пульт на телефоне и в браузере: http://localhost:8080"
"$UE/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor" \
  "$HERE/client/KamennyPredel.uproject" -game -windowed -ResX=1600 -ResY=900 > "$HERE/client/Saved/game.log" 2>&1

[ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
