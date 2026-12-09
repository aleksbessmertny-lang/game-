# Собирает сцену замка: луг, поле 6×6 клеток, свет, камера и сам замок (его рисует код игры).
# Запуск без открытого редактора: см. client/README.md. Повторный запуск собирает сцену заново.
# Расстановка взята из стартового замка сервера (src/core/config.js, START.buildings);
# позже клиент будет брать её у сервера на лету.
import unreal

MAP = "/Game/Maps/Castle"
MAT_DIR = "/Game/Materials"
EXPOSURE = 0.7        # чем больше число, тем темнее кадр
CELL = 400.0          # сторона клетки, см (4 м)
GRID_W, GRID_H = 6, 6

START_BUILDINGS = [
    ("farm", 0, 0), ("mill", 1, 0), ("bakery", 2, 0),
    ("warehouse", 0, 1), ("house", 1, 1), ("barracks", 2, 1),
]
NAMES = {"farm": "Ферма", "mill": "Мельница", "bakery": "Пекарня", "warehouse": "Склад",
         "house": "Дом", "barracks": "Казарма", "gate": "Ворота"}

COLORS = {
    "grass": (0.10, 0.14, 0.05), "tile": (0.17, 0.14, 0.09), "tile_dark": (0.06, 0.05, 0.035),
    "log_a": (0.24, 0.16, 0.10), "log_b": (0.29, 0.21, 0.14), "log_c": (0.19, 0.14, 0.10), "log_dark": (0.05, 0.04, 0.03),
    "plank_a": (0.22, 0.20, 0.17), "plank_b": (0.27, 0.25, 0.22), "plank_c": (0.18, 0.16, 0.14), "thatch": (0.55, 0.42, 0.16),
    "stone": (0.42, 0.40, 0.37), "stone_dark": (0.28, 0.27, 0.25), "wood": (0.35, 0.20, 0.09),
    "roof_red": (0.45, 0.10, 0.06), "roof_dark": (0.18, 0.12, 0.08), "field": (0.55, 0.42, 0.13),
    "plaster": (0.62, 0.58, 0.50), "flag": (0.60, 0.05, 0.05), "gold": (0.95, 0.65, 0.08),
}

assets = unreal.AssetToolsHelpers.get_asset_tools()
eal = unreal.EditorAssetLibrary
actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)

MESH = {k: unreal.load_asset(f"/Engine/BasicShapes/{v}.{v}") for k, v in
        {"cube": "Cube", "cyl": "Cylinder", "cone": "Cone", "plane": "Plane", "sphere": "Sphere"}.items()}
BASE_MAT = unreal.load_asset("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial")

def material(name):
    path = f"{MAT_DIR}/MI_{name}"
    if eal.does_asset_exist(path):
        mi = unreal.load_asset(path)
    else:
        mi = assets.create_asset(f"MI_{name}", MAT_DIR, unreal.MaterialInstanceConstant,
                                 unreal.MaterialInstanceConstantFactoryNew())
        unreal.MaterialEditingLibrary.set_material_instance_parent(mi, BASE_MAT)
    r, g, b = COLORS[name]
    unreal.MaterialEditingLibrary.set_material_instance_vector_parameter_value(
        mi, "Color", unreal.LinearColor(r, g, b, 1.0))
    eal.save_loaded_asset(mi)
    return mi

MATS = {k: material(k) for k in COLORS}

def shape(kind, loc, size, mat, folder, label, rot=(0, 0, 0)):
    """size — размеры в метрах-сотнях см: базовые фигуры движка имеют сторону 100 см."""
    a = actors.spawn_actor_from_object(MESH[kind], unreal.Vector(*loc), unreal.Rotator(*rot))  # (roll, pitch, yaw)
    a.set_actor_scale3d(unreal.Vector(size[0] / 100, size[1] / 100, size[2] / 100))
    a.static_mesh_component.set_material(0, MATS[mat])
    a.set_folder_path(folder)
    a.set_actor_label(label)
    return a

def box(cx, cy, z0, sx, sy, sz, mat, folder, label, yaw=0):
    # фигуры движка стоят центром в точке; поднимаем, чтобы низ был на z0
    return shape("cube", (cx, cy, z0 + sz / 2), (sx, sy, sz), mat, folder, label, (0, yaw, 0))

def cyl(cx, cy, z0, d, h, mat, folder, label):
    return shape("cyl", (cx, cy, z0 + h / 2), (d, d, h), mat, folder, label)

def cone(cx, cy, z0, d, h, mat, folder, label):
    return shape("cone", (cx, cy, z0 + h / 2), (d, d, h), mat, folder, label)

LABELS = False  # шрифт надписей в сцене не знает кириллицы; подписи появятся позже как часть экрана игры

def label3d(text, x, y, z, folder):
    if not LABELS:
        return None
    t = actors.spawn_actor_from_class(unreal.TextRenderActor, unreal.Vector(x, y, z), unreal.Rotator(0, 30, -28))  # лицом к камере обзора
    c = t.text_render
    c.set_editor_property("text", text)
    c.set_editor_property("horizontal_alignment", unreal.HorizTextAligment.EHTA_CENTER)
    c.set_editor_property("world_size", 110.0)
    c.set_editor_property("text_render_color", unreal.Color(255, 245, 220, 255))
    t.set_folder_path(folder)
    t.set_actor_label(f"Надпись {text}")
    return t

def cell_center(x, y):
    # клетка (0,0) — левый верхний угол поля; ось Y движка — вправо, X — вперёд (к воротам)
    ox = -GRID_H * CELL / 2 + CELL / 2
    oy = -GRID_W * CELL / 2 + CELL / 2
    return ox + y * CELL, oy + x * CELL

# ---------- новая карта ----------
# Если карта уже есть, открываем её и убираем всё, что на ней стояло; иначе создаём новую.
if eal.does_asset_exist(MAP):
    levels.load_level(MAP)
    for old in actors.get_all_level_actors():
        actors.destroy_actor(old)
else:
    levels.new_level(MAP)

# ---------- земля ----------
# Трава луга и утоптанный двор — снятые с натуры фактуры Poly Haven (CC0) из client/Models/textures.
import os
CLIENT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
mel = unreal.MaterialEditingLibrary

def import_texture(source, kind):
    name = f"T_{source}_{kind}"
    path = f"/Game/Textures/{name}"
    if not eal.does_asset_exist(path):
        task = unreal.AssetImportTask()
        task.set_editor_property("filename", os.path.join(CLIENT_DIR, "Models", "textures", f"{source}_{kind}.jpg"))
        task.set_editor_property("destination_path", "/Game/Textures")
        task.set_editor_property("destination_name", name)
        task.set_editor_property("automated", True)
        task.set_editor_property("save", True)
        assets.import_asset_tasks([task])
    tex = unreal.load_asset(path)
    if kind == "nor":
        tex.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_NORMALMAP)
        tex.set_editor_property("srgb", False)
        tex.set_editor_property("flip_green_channel", True)   # у Poly Haven нормали в записи OpenGL
        eal.save_loaded_asset(tex)
    return tex

def ground_material(name, source, tiling, tint=(1, 1, 1)):
    path = f"{MAT_DIR}/{name}"
    if eal.does_asset_exist(path):
        eal.delete_asset(path)
    mat = assets.create_asset(name, MAT_DIR, unreal.Material, unreal.MaterialFactoryNew())
    uv = mel.create_material_expression(mat, unreal.MaterialExpressionTextureCoordinate, -900, 0)
    uv.set_editor_property("u_tiling", tiling); uv.set_editor_property("v_tiling", tiling)
    col = mel.create_material_expression(mat, unreal.MaterialExpressionTextureSample, -600, -100)
    col.set_editor_property("texture", import_texture(source, "diff"))
    mel.connect_material_expressions(uv, "", col, "UVs")
    tintc = mel.create_material_expression(mat, unreal.MaterialExpressionConstant3Vector, -600, -300)
    tintc.set_editor_property("constant", unreal.LinearColor(tint[0], tint[1], tint[2], 1))
    mul = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, -300, -200)
    mel.connect_material_expressions(col, "RGB", mul, "A")
    mel.connect_material_expressions(tintc, "", mul, "B")
    mel.connect_material_property(mul, "", unreal.MaterialProperty.MP_BASE_COLOR)
    nor = mel.create_material_expression(mat, unreal.MaterialExpressionTextureSample, -600, 200)
    nor.set_editor_property("texture", import_texture(source, "nor"))
    nor.set_editor_property("sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_NORMAL)
    mel.connect_material_expressions(uv, "", nor, "UVs")
    mel.connect_material_property(nor, "RGB", unreal.MaterialProperty.MP_NORMAL)
    rough = mel.create_material_expression(mat, unreal.MaterialExpressionConstant, -300, 100)
    rough.set_editor_property("r", 0.95)
    mel.connect_material_property(rough, "", unreal.MaterialProperty.MP_ROUGHNESS)
    mel.recompile_material(mat)
    eal.save_loaded_asset(mat)
    return mat

MATS["grass_photo"] = ground_material("M_Grass", "forrest_ground_01", 40.0, (0.75, 0.85, 0.6))
MATS["yard_photo"] = ground_material("M_Yard", "brown_mud_02", 7.0, (0.9, 0.85, 0.8))

shape("plane", (0, 0, 0), (12000, 12000, 1), "grass_photo", "Земля", "Луг")
yard = GRID_W * CELL + 280
box(0, 0, 0, yard, yard, 6, "yard_photo", "Земля", "Двор")
# тонкие борозды между клетками: по ним читается сетка, на которой стоят постройки
for i in range(GRID_W + 1):
    o = -GRID_W * CELL / 2 + i * CELL
    box(o, 0, 0, 5, GRID_W * CELL, 7.5, "tile_dark", "Земля/Клетки", f"Борозда X {i}")
    box(0, o, 0, GRID_H * CELL, 5, 7.5, "tile_dark", "Земля/Клетки", f"Борозда Y {i}")

# ---------- модели из Blender ----------
# Модели делает Blender по скриптам из client/Models (*.py -> out/*.glb); здесь они попадают в проект.
MODELS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Models", "out")

def import_model(name):
    src = os.path.join(MODELS_DIR, name + ".glb")
    if not os.path.exists(src):
        return
    dest = "/Game/Models/" + name
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", src)
    task.set_editor_property("destination_path", dest)
    task.set_editor_property("automated", True)
    task.set_editor_property("replace_existing", True)
    task.set_editor_property("save", True)
    assets.import_asset_tasks([task])
    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    for data in reg.get_assets_by_path(dest, recursive=True):
        asset = data.get_asset()
        if isinstance(asset, unreal.StaticMesh):
            # щелчок мышью должен попадать по самой модели, а не по грубой коробке вокруг
            body = asset.get_editor_property("body_setup")
            body.set_editor_property("collision_trace_flag", unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
            eal.save_loaded_asset(asset)
            unreal.log("KP_IMPORT " + asset.get_path_name())

for model in ("izba", "wall", "tower", "gate", "warehouse", "barracks", "bakery", "mill", "farm"):
    import_model(model)

# ---------- замок ----------
# Постройки, стену и ворота рисует код игры (Source/KamennyPredel/KPCastleActor.cpp):
# в редакторе — стартовую расстановку, в игре — то, что прислал сервер.
castle_class = unreal.load_class(None, "/Script/KamennyPredel.KPCastleActor")
castle = actors.spawn_actor_from_class(castle_class, unreal.Vector(0, 0, 0))
castle.set_actor_label("Замок")

# ---------- свет и небо ----------
sun = actors.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(0, 0, 3000), unreal.Rotator(0, -42, 105))  # солнце слева от камеры: стены, обращённые к игроку, освещены
sun.set_folder_path("Свет"); sun.set_actor_label("Солнце")
lc = sun.get_component_by_class(unreal.DirectionalLightComponent)
lc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)  # живой свет: без пометок Preview
lc.set_editor_property("intensity", 4.5)  # мягкий свет пасмурного дня, как на эскизах
lc.set_editor_property("atmosphere_sun_light", True)
sky = actors.spawn_actor_from_class(unreal.SkyAtmosphere, unreal.Vector(0, 0, 0))
sky.set_folder_path("Свет"); sky.set_actor_label("Небо")
sl = actors.spawn_actor_from_class(unreal.SkyLight, unreal.Vector(0, 0, 500))
sl.set_folder_path("Свет"); sl.set_actor_label("Свет неба")
slc = sl.get_component_by_class(unreal.SkyLightComponent)
slc.set_editor_property("real_time_capture", True)
slc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
fog = actors.spawn_actor_from_class(unreal.ExponentialHeightFog, unreal.Vector(0, 0, 0))
fog.set_folder_path("Свет"); fog.set_actor_label("Дымка")
fog.get_component_by_class(unreal.ExponentialHeightFogComponent).set_editor_property("fog_density", 0.002)

# Постоянная яркость кадра: иначе движок сам высветляет тёмное дерево до белёсого.
ppv = actors.spawn_actor_from_class(unreal.PostProcessVolume, unreal.Vector(0, 0, 0))
ppv.set_folder_path("Свет"); ppv.set_actor_label("Яркость кадра")
ppv.set_editor_property("unbound", True)
pps = ppv.get_editor_property("settings")
pps.set_editor_property("override_auto_exposure_min_brightness", True)
pps.set_editor_property("override_auto_exposure_max_brightness", True)
pps.set_editor_property("auto_exposure_min_brightness", EXPOSURE)
pps.set_editor_property("auto_exposure_max_brightness", EXPOSURE)
ppv.set_editor_property("settings", pps)

# ---------- точка обзора ----------
# Камера стоит снаружи, со стороны ворот, сверху под углом — так, как игрок будет смотреть на замок.
view_loc = unreal.Vector(2500, -1350, 1850)
view_rot = unreal.Rotator(0, -34, 152)   # (roll, pitch, yaw)
ps = actors.spawn_actor_from_class(unreal.PlayerStart, view_loc, view_rot)
ps.set_actor_label("Точка входа")
cam = actors.spawn_actor_from_class(unreal.CameraActor, view_loc, view_rot)
cam.set_actor_label("Камера обзора")
try:
    unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).set_level_viewport_camera_info(view_loc, view_rot)
except Exception as e:
    unreal.log_warning(f"viewport camera: {e}")

CAMERA = cam  # нужна сценарию headless.py для снимка
# Вторая, временная камера — крупный план построек для проверки моделей; headless.py убирает её после снимка.
CLOSE_CAMERA = None
if os.environ.get("KP_BUILD_SCENE") == "1":
    CLOSE_CAMERA = actors.spawn_actor_from_class(unreal.CameraActor, unreal.Vector(350, -1250, 620), unreal.Rotator(0, -27, 146))
    CLOSE_CAMERA.set_actor_label("Камера крупного плана (временная)")
if levels.save_current_level():
    unreal.log("KP_BUILD_OK: сцена замка собрана и сохранена в " + MAP)
else:
    unreal.log_error("KP_BUILD_FAIL: сцену не удалось сохранить в " + MAP)
