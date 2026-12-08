# Редактор выполняет этот файл при каждом запуске. В обычной работе он ничего не делает;
# сборку сцены включает только build_scene.sh (переменная KP_BUILD_SCENE=1).
import os, sys
if os.environ.get("KP_BUILD_SCENE") == "1":
    sys.path.insert(0, os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "Scripts")))
    import headless  # noqa: F401
