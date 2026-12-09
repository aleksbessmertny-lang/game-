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

def ground_material(name, source, tiling, tint=(1, 1, 1), macro=0.0):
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
    if macro:
        # та же фактура, растянутая в крупные пятна: скрывает повторяющийся узор на большом лугу
        uv2 = mel.create_material_expression(mat, unreal.MaterialExpressionTextureCoordinate, -900, -500)
        uv2.set_editor_property("u_tiling", tiling * 0.071); uv2.set_editor_property("v_tiling", tiling * 0.083)
        big = mel.create_material_expression(mat, unreal.MaterialExpressionTextureSample, -600, -500)
        big.set_editor_property("texture", import_texture(source, "diff"))
        mel.connect_material_expressions(uv2, "", big, "UVs")
        gain = mel.create_material_expression(mat, unreal.MaterialExpressionConstant, -450, -420)
        gain.set_editor_property("r", macro)
        bigm = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, -300, -480)
        mel.connect_material_expressions(big, "G", bigm, "A")
        mel.connect_material_expressions(gain, "", bigm, "B")
        mul2 = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, -150, -300)
        mel.connect_material_expressions(mul, "", mul2, "A")
        mel.connect_material_expressions(bigm, "", mul2, "B")
        mul = mul2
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

MATS["grass_photo"] = ground_material("M_Grass", "forrest_ground_01", 40.0, (0.5, 0.64, 0.38), macro=4.0)
MATS["road_photo"] = ground_material("M_Road", "brown_mud_02", 1.0, (0.9, 0.85, 0.8))
MATS["rye_photo"] = ground_material("M_Rye", "thatch_roof_angled", 6.0, (0.95, 0.8, 0.42))
MATS["yard_photo"] = ground_material("M_Yard", "brown_mud_02", 7.0, (0.9, 0.85, 0.8))

# луг из 25 кусков по 120 м: один огромный кусок движок рисует чёрным
for gi in range(-2, 3):
    for gj in range(-2, 3):
        shape("plane", (gi * 12000, gj * 12000, 0), (12000, 12000, 1), "grass_photo", "Земля/Луг", f"Луг {gi} {gj}")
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

TREES = ("spruce1", "spruce2", "spruce3", "leafy1", "leafy2", "leafy3")
for model in ("izba", "wall", "tower", "gate", "warehouse", "barracks", "bakery", "mill", "farm", "well", "cart", "woodshed", "trough") + TREES:
    import_model(model)

# ---------- окрестности ----------
import random, math
rnd = random.Random(11)
VIEW = (2500.0, -1350.0)      # откуда смотрит игрок; между ним и замком деревья не сажаем

def model_mesh(name):
    return unreal.load_asset(f"/Game/Models/{name}/{name}/StaticMeshes/{name}")

def near_view_line(x, y, margin):
    t = max(0.0, min(1.0, (x * VIEW[0] + y * VIEW[1]) / (VIEW[0] ** 2 + VIEW[1] ** 2)))
    return math.hypot(x - VIEW[0] * t, y - VIEW[1] * t) < margin

# дорога от ворот в поле, слегка петляет
ROAD = []
for i in range(40):
    x = 1500 + i * 280
    y = 260 * math.sin(i * 0.33) * min(1.0, i / 6.0)
    ROAD.append((x, y))
    yaw = math.degrees(math.atan2(260 * 0.33 * math.cos(i * 0.33) * min(1.0, i / 6.0), 280))
    shape("cube", (x, y, 2), (300, 330, 4), "road_photo", "Окрестности/Дорога", f"Дорога {i}", (0, 0, yaw))

# поля ржи за стеной
FIELDS = [(-300, 2700, 2200, 1300, 8), (-2900, 600, 1300, 2000, -12), (2300, 2300, 1400, 1100, 20)]
for i, (fx, fy, fw, fh, yaw) in enumerate(FIELDS):
    shape("cube", (fx, fy, 12), (fw, fh, 24), "rye_photo", "Окрестности/Поля", f"Рожь {i + 1}", (0, 0, yaw))

def free_spot(x, y):
    if abs(x) < 2000 and abs(y) < 2000:
        return False
    if near_view_line(x, y, 1700) or math.hypot(x - VIEW[0], y - VIEW[1]) < 2200:
        return False
    if any(math.hypot(x - rx, y - ry) < 420 for rx, ry in ROAD):
        return False
    return not any(abs(x - fx) < fw / 2 + 350 and abs(y - fy) < fh / 2 + 350 for fx, fy, fw, fh, _ in FIELDS)

# Ели из набора Project Nature (Fab), если он поставлен: (сетка, высота в см). Иначе свои модели из Blender.
SPRUCE_DIR = "/Game/PN_interactiveSpruceForest/Meshes"
PACK_BIG, PACK_SMALL = [], []
for sub, names, bucket in (("full/low", [f"spruce_full_0{i}_low" for i in (1, 2, 3)], PACK_BIG),
                           ("half/low", [f"spruce_half_0{i}_low" for i in (1, 2, 3, 4)], PACK_BIG),
                           ("small", [f"spruce_small_0{i}" for i in range(1, 8)], PACK_SMALL)):
    for n in names:
        if eal.does_asset_exist(f"{SPRUCE_DIR}/{sub}/{n}"):
            m = unreal.load_asset(f"{SPRUCE_DIR}/{sub}/{n}")
            bb = m.get_bounding_box()
            bucket.append((m, bb.max.z - bb.min.z))
            unreal.log(f"KP_SPRUCE {n} высота {bb.max.z - bb.min.z:.0f}")

def plant(x, y, kinds, k=1.0):
    if PACK_BIG:
        small = PACK_SMALL and (kinds is TREES[3:] or rnd.random() < 0.2)
        m, h = rnd.choice(PACK_SMALL if small else PACK_BIG)
        target = rnd.uniform(250, 600) if small else rnd.uniform(1100, 2000) * k
        a = actors.spawn_actor_from_object(m, unreal.Vector(x, y, 0), unreal.Rotator(0, 0, rnd.uniform(0, 360)))
        s = min(target / h, 1.6)
        a.set_actor_scale3d(unreal.Vector(s, s, s))
        a.set_folder_path("Окрестности/Деревья")
        tc = a.static_mesh_component
        tc.set_editor_property("affect_distance_field_lighting", False)
        tc.set_editor_property("affect_dynamic_indirect_lighting", False)
        tc.set_editor_property("visible_in_ray_tracing", False)
        # деревья далеко от камеры не качаются: тогда их тени считаются один раз, а не каждый кадр
        tc.set_editor_property("world_position_offset_disable_distance", 2500)
        # тени нужны только у опушки; в глубине леса их всё равно не видно
        if math.hypot(x, y) > 4800:
            tc.set_editor_property("cast_shadow", False)
        return
    a = actors.spawn_actor_from_object(model_mesh(rnd.choice(kinds)), unreal.Vector(x, y, 0), unreal.Rotator(0, 0, rnd.uniform(0, 360)))
    s = k * rnd.uniform(0.65, 1.1)
    a.set_actor_scale3d(unreal.Vector(s, s, s * rnd.uniform(0.9, 1.15)))
    a.set_folder_path("Окрестности/Деревья")

planted = 0
# лес стеной позади замка и по бокам: чем дальше, тем гуще и больше елей
for _ in range(6000):
    if planted >= 270:
        break
    r = rnd.uniform(3000, 6800); a = rnd.uniform(0, 2 * math.pi)
    x, y = r * math.cos(a), r * math.sin(a)
    dense = min(1.0, (r - 3000) / 2500)
    if x > 1200 and r < 6000:
        dense *= 0.25                       # со стороны ворот открытое поле
    if rnd.random() > 0.15 + 0.85 * dense or not free_spot(x, y):
        continue
    plant(x, y, TREES[:3] if rnd.random() < 0.35 + 0.5 * dense else TREES[3:4], 1.0 + 0.4 * dense)
    planted += 1
# несколько рощиц у самой стены
for gx, gy in ((-2300, -2100), (-2500, 2400), (900, -2700), (1900, 3300)):
    for _ in range(7):
        x, y = gx + rnd.uniform(-350, 350), gy + rnd.uniform(-350, 350)
        if free_spot(x, y):
            plant(x, y, TREES[3:], 0.9); planted += 1
unreal.log(f"KP_TREES {planted}")

# ---------- трава и цветы ----------
# Готовые наборы Project Nature из Fab (ставит человек через окно Fab в редакторе, в репозитории их нет).
# Если наборов нет, луг остаётся просто фактурой.
def pack_meshes(folder, names):
    found = []
    for n in names:
        path = f"{folder}/{n}"
        if eal.does_asset_exist(path):
            found.append(unreal.load_asset(path))
    return found

def meadow(label, meshes, count, inner, outer, smin, smax, seed, patchiness, rect=None):
    if not meshes:
        return
    cls = unreal.load_class(None, "/Script/KamennyPredel.KPMeadowActor")
    a = actors.spawn_actor_from_class(cls, unreal.Vector(0, 0, 0))
    a.set_actor_label(label); a.set_folder_path("Окрестности/Трава")
    a.set_editor_property("meshes", meshes)
    a.set_editor_property("count", count)
    a.set_editor_property("inner", inner); a.set_editor_property("outer", outer)
    a.set_editor_property("min_scale", smin); a.set_editor_property("max_scale", smax)
    a.set_editor_property("seed", seed); a.set_editor_property("patchiness", patchiness)
    keep = [unreal.Vector(x, y, 230) for x, y in ROAD]
    for fx, fy, fw, fh, _ in FIELDS:
        nx, ny = max(1, int(fw / 350)), max(1, int(fh / 350))
        keep += [unreal.Vector(fx - fw / 2 + (i + 0.5) * fw / nx, fy - fh / 2 + (j + 0.5) * fh / ny, 330) for i in range(nx) for j in range(ny)]
    a.set_editor_property("keepouts", keep)
    a.set_editor_property("cull_start", 6500); a.set_editor_property("cull_end", 9000)
    if rect:
        a.set_editor_property("rect_center", unreal.Vector(rect[0], rect[1], 0))
        a.set_editor_property("rect_size", unreal.Vector(rect[2], rect[3], 0))
        a.set_editor_property("rect_yaw", rect[4])
    a.rebuild()

GRASS_DIR = "/Game/PN_GrassLibrary/Meshes/grassMesh"
FLOWER_DIR = "/Game/PN_MeadowFlowers/Meshes/flowerMesh"
meadow("Трава", pack_meshes(GRASS_DIR, ["lowGrass_04_01_SM", "lowGrass_09_01_SM", "lowGrass_08_01_SM", "lowGrass_10_02_SM",
                                         "grass_09_03_mesh", "grass_09_09_mesh", "lowGrass_07_03_SM", "lowGrass_03_02_SM"]),
       26000, 1520, 6000, 1.9, 3.3, 3, 0.55)
meadow("Высокая трава", pack_meshes(GRASS_DIR, ["grass_12_11_mesh", "grass_12_12_mesh", "lowGrass_10_01_SM", "grass_05_04_mesh"]),
       3500, 1520, 5500, 1.4, 2.4, 4, 0.9)
meadow("Цветы", pack_meshes(FLOWER_DIR, ["flower_17_01", "flower_12_01", "flower_10_02", "flower_17_02", "flower_02_02", "flower_07_02"]),
       3500, 1520, 4500, 1.6, 2.6, 5, 0.95)
# двор: трава полосами под стенами (там не ходят) и редкими кустиками по свободной части
YARD_GRASS = pack_meshes(GRASS_DIR, ["lowGrass_04_01_SM", "lowGrass_09_01_SM", "lowGrass_08_01_SM", "grass_09_09_mesh"])
STRIPS = [(-1235, 0, 150, 2500), (0, 1235, 2500, 150), (0, -1235, 2500, 150), (1235, 760, 150, 960), (1235, -760, 150, 960)]
for i, (sx, sy, sw, sh) in enumerate(STRIPS):
    meadow(f"Трава под стеной {i + 1}", YARD_GRASS, int(sw * sh / 10000 * 9), 0, 0, 0.8, 1.6, 40 + i, 0, rect=(sx, sy, sw, sh, 0))
meadow("Трава во дворе", YARD_GRASS, 260, 0, 0, 0.6, 1.1, 50, 0, rect=(400, 400, 1500, 1500, 0))

# предметы во дворе (модели client/Models/props.py). Стоят на свободных клетках стартового замка;
# когда игрок сможет строить на любой клетке, их надо будет убирать с занятой.
for name, px, py, yaw in (("well", 150, 150, 20), ("cart", 820, -620, 35), ("woodshed", -1080, 520, 90), ("trough", 380, 1010, 0)):
    mesh = model_mesh(name)
    if mesh:
        pa = actors.spawn_actor_from_object(mesh, unreal.Vector(px, py, 6), unreal.Rotator(0, 0, yaw))
        pa.set_actor_label(name); pa.set_folder_path("Двор")

# поля: густая высокая трава поверх пашни
CROP = pack_meshes(GRASS_DIR, ["grass_12_11_mesh", "grass_12_12_mesh", "lowGrass_10_01_SM"])
for i, (fx, fy, fw, fh, yaw) in enumerate(FIELDS):
    meadow(f"Поле {i + 1}", CROP, int(fw * fh / 10000 * 8), 0, 0, 1.5, 2.1, 20 + i, 0, rect=(fx, fy, fw - 60, fh - 60, yaw))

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
fog.get_component_by_class(unreal.ExponentialHeightFogComponent).set_editor_property("fog_density", 0.006)
clouds = actors.spawn_actor_from_class(unreal.VolumetricCloud, unreal.Vector(0, 0, 0))
clouds.set_folder_path("Свет"); clouds.set_actor_label("Облака")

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
