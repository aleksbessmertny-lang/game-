#!/bin/zsh
# Пересобирает сцену замка скриптом и кладёт снимок в Saved/castle_preview.png.
# Редактор откроется сам и сам закроется примерно через полторы минуты.
HERE="${0:A:h}"
UE="${UE_ROOT:-/Users/Shared/Epic Games/UE_5.8}"
mkdir -p "$HERE/Saved"
KP_BUILD_SCENE=1 "$UE/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor" \
  "$HERE/KamennyPredel.uproject" \
  -unattended -nosplash -stdout -FullStdOutLogOutput > "$HERE/Saved/build_scene.log" 2>&1
grep -E "KP_BUILD|KP_SHOT" "$HERE/Saved/build_scene.log"
