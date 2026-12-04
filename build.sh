#!/bin/sh
# Собирает папку app/ для установки в VoiceOS: манифест, иконка и сервер одним файлом без node_modules.
set -e
cd "$(dirname "$0")"
rm -rf app && mkdir app
bun build server.ts --target=bun --outfile app/server.ts >/dev/null
cp voiceos.integration.json icon.png app/
echo "Готово: $(pwd)/app"
