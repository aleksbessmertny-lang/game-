# Собирает сцену замка из простых фигур: поле 6×6 клеток, постройки, стена с башнями и воротами, свет.
# Запуск без открытого редактора: см. client/README.md. Повторный запуск собирает сцену заново.
# Расстановка взята из стартового замка сервера (src/core/config.js, START.buildings);
# позже клиент будет брать её у сервера на лету.
import unreal

MAP = "/Game/Maps/Castle"
MAT_DIR = "/Game/Materials"
CELL = 400.0          # сторона клетки, см (4 м)
GRID_W, GRID_H = 6, 6

START_BUILDINGS = [
    ("farm", 0, 0), ("mill", 1, 0), ("bakery", 2, 0),
    ("warehouse", 0, 1), ("house", 1, 1), ("barracks", 2, 1),
]
NAMES = {"farm": "Ферма", "mill": "Мельница", "bakery": "Пекарня", "warehouse": "Склад",
         "house": "Дом", "barracks": "Казарма", "gate": "Ворота"}

COLORS = {
    "grass": (0.16, 0.30, 0.08), "tile": (0.30, 0.36, 0.16), "tile_dark": (0.25, 0.31, 0.13),
    "stone": (0.42, 0.40, 0.37), "stone_dark": (0.28, 0.27, 0.25), "wood": (0.35, 0.20, 0.09),
    "roof_red": (0.45, 0.10, 0.06), "roof_dark": (0.18, 0.12, 0.08), "field": (0.75, 0.62, 0.18),
    "plaster": (0.80, 0.74, 0.60), "flag": (0.60, 0.05, 0.05),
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

# ---------- земля и клетки ----------
shape("plane", (0, 0, 0), (12000, 12000, 1), "grass", "Земля", "Луг")
for gx in range(GRID_W):
    for gy in range(GRID_H):
        cx, cy = cell_center(gx, gy)
        m = "tile" if (gx + gy) % 2 == 0 else "tile_dark"
        box(cx, cy, 0, CELL - 16, CELL - 16, 6, m, "Земля/Клетки", f"Клетка {gx},{gy}")

# ---------- постройки ----------
def build(kind, gx, gy):
    cx, cy = cell_center(gx, gy)
    f = f"Постройки/{NAMES[kind]}"
    if kind == "farm":
        box(cx, cy, 6, 340, 340, 20, "field", f, "Поле")
        box(cx + 110, cy + 110, 6, 110, 110, 120, "wood", f, "Сарай")
        top = 160
    elif kind == "mill":
        cyl(cx, cy, 6, 200, 320, "plaster", f, "Башня мельницы")
        cone(cx, cy, 326, 240, 140, "roof_dark", f, "Крыша мельницы")
        box(cx - 110, cy, 230, 10, 360, 40, "wood", f, "Крыло 1")
        box(cx - 110, cy, 70, 10, 40, 360, "wood", f, "Крыло 2")
        top = 500
    elif kind == "bakery":
        box(cx, cy, 6, 280, 240, 180, "plaster", f, "Дом пекарни")
        box(cx, cy, 186, 300, 260, 60, "roof_red", f, "Крыша")
        cyl(cx + 60, cy + 80, 186, 50, 160, "stone_dark", f, "Труба")
        top = 380
    elif kind == "warehouse":
        box(cx, cy, 6, 340, 260, 220, "wood", f, "Амбар")
        box(cx, cy, 226, 360, 280, 50, "roof_dark", f, "Крыша")
        top = 310
    elif kind == "house":
        box(cx, cy, 6, 240, 240, 200, "plaster", f, "Дом")
        cone(cx, cy, 206, 340, 170, "roof_red", f, "Крыша")
        top = 410
    elif kind == "barracks":
        box(cx, cy, 6, 340, 300, 240, "stone", f, "Казарма")
        box(cx, cy, 246, 360, 320, 30, "stone_dark", f, "Зубцы")
        cyl(cx + 140, cy - 120, 276, 8, 200, "wood", f, "Древко")
        box(cx + 140, cy - 80, 416, 4, 80, 50, "flag", f, "Флаг")
        top = 500
    label3d(NAMES[kind], cx, cy, top + 40, f)

for kind, gx, gy in START_BUILDINGS:
    build(kind, gx, gy)

# ---------- стена, башни, ворота ----------
half = GRID_W * CELL / 2 + 200
WALL_H, WALL_T = 340, 120
f = "Стена"
box(-half, 0, 0, WALL_T, half * 2, WALL_H, "stone", f, "Стена северная")
box(0, -half, 0, half * 2, WALL_T, WALL_H, "stone", f, "Стена западная")
box(0, half, 0, half * 2, WALL_T, WALL_H, "stone", f, "Стена восточная")
gap = 500
seg = half - gap / 2
box(half, -(gap / 2 + seg / 2), 0, WALL_T, seg, WALL_H, "stone", f, "Стена южная 1")
box(half, (gap / 2 + seg / 2), 0, WALL_T, seg, WALL_H, "stone", f, "Стена южная 2")
for i, (tx, ty) in enumerate([(-half, -half), (-half, half), (half, -half), (half, half)]):
    cyl(tx, ty, 0, 360, 540, "stone_dark", "Стена/Башни", f"Башня {i + 1}")
    cone(tx, ty, 540, 420, 260, "roof_dark", "Стена/Башни", f"Крыша башни {i + 1}")
fg = "Стена/Ворота"
for s in (-1, 1):
    cyl(half, s * (gap / 2 + 110), 0, 260, 500, "stone_dark", fg, f"Надвратная башня {s}")
box(half, 0, 340, WALL_T + 40, gap, 130, "stone_dark", fg, "Арка")
box(half + 40, 0, 0, 20, gap - 40, 320, "wood", fg, "Створки")
label3d(NAMES["gate"], half + 200, 0, 560, fg)

# ---------- свет и небо ----------
sun = actors.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(0, 0, 3000), unreal.Rotator(0, -40, -50))
sun.set_folder_path("Свет"); sun.set_actor_label("Солнце")
lc = sun.get_component_by_class(unreal.DirectionalLightComponent)
lc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)  # живой свет: без пометок Preview
lc.set_editor_property("intensity", 6.0)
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

# ---------- точка обзора ----------
# Камера стоит снаружи, со стороны ворот, сверху под углом — так, как игрок будет смотреть на замок.
view_loc = unreal.Vector(2700, -1450, 2100)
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
if levels.save_current_level():
    unreal.log("KP_BUILD_OK: сцена замка собрана и сохранена в " + MAP)
else:
    unreal.log_error("KP_BUILD_FAIL: сцену не удалось сохранить в " + MAP)
