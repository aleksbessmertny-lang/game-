# Собирает сцену без участия человека: ждёт, пока редактор запустится, выполняет build_castle.py,
# ждёт, пока досчитаются материалы, снимает картинку с камеры обзора и закрывает редактор.
# Включается из build_scene.sh через Content/Python/init_unreal.py.
import os, time, traceback
import unreal

HERE = os.path.dirname(os.path.abspath(__file__))
SHOT = os.path.join(os.path.dirname(HERE), "Saved", "castle_preview.png")
SHOT2 = os.path.join(os.path.dirname(HERE), "Saved", "castle_close.png")
state = {"t0": time.time(), "phase": "start", "handle": None, "cam": None, "close": None}

def go(phase):
    state["phase"] = phase
    state["t0"] = time.time()

def tick(_dt):
    now = time.time() - state["t0"]
    if state["phase"] == "start" and now > 10:
        go("building")  # сохранение само вызывает tick ещё раз; без этого сцена собиралась бы несколько раз
        try:
            scope = {"__file__": os.path.join(HERE, "build_castle.py")}
            exec(open(scope["__file__"], encoding="utf-8").read(), scope)
            state["cam"] = scope.get("CAMERA")
            state["close"] = scope.get("CLOSE_CAMERA")
            go("wait")
        except Exception:
            unreal.log_error("KP_BUILD_FAIL\n" + traceback.format_exc())
            go("quit")
    elif state["phase"] == "wait" and now > 45:
        if os.path.exists(SHOT):
            os.remove(SHOT)
        unreal.AutomationLibrary.take_high_res_screenshot(1920, 1080, SHOT, state["cam"])
        go("shot")
    elif state["phase"] == "shot" and (os.path.exists(SHOT) or now > 60):
        unreal.log("KP_SHOT: " + ("готово " + SHOT if os.path.exists(SHOT) else "снимок не получился"))
        if state["close"]:
            if os.path.exists(SHOT2):
                os.remove(SHOT2)
            unreal.AutomationLibrary.take_high_res_screenshot(1920, 1080, SHOT2, state["close"])
            go("shot2")
        else:
            go("quit")
    elif state["phase"] == "shot2" and (os.path.exists(SHOT2) or now > 60):
        # временную камеру убираем, чтобы игра не выбрала её вместо камеры обзора
        unreal.get_editor_subsystem(unreal.EditorActorSubsystem).destroy_actor(state["close"])
        unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).save_current_level()
        go("quit")
    elif state["phase"] == "quit" and now > 3:
        unreal.unregister_slate_post_tick_callback(state["handle"])
        unreal.SystemLibrary.quit_editor()

state["handle"] = unreal.register_slate_post_tick_callback(tick)
