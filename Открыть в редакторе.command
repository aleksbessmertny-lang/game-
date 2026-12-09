#!/bin/bash
# Открывает проект замка в редакторе Unreal Engine (смотреть и крутить сцену, ставить наборы из Fab).
cd "$(dirname "$0")"
open -n "/Users/Shared/Epic Games/UE_5.8/Engine/Binaries/Mac/UnrealEditor.app" --args "$PWD/client/KamennyPredel.uproject"
