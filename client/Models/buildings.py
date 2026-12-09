# Постройки двора по эскизам 2-5: склад, казарма, пекарня, мельница, ферма. Каждая вписана в клетку 4×4 м.
# Игрок смотрит со стороны +X и +Y (в Unreal ось Y зеркалится), поэтому двери и приметы стоят там.
import bpy, sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
bpy.ops.wm.read_factory_settings(use_empty=True)
import kp_build as kp
from mathutils import Vector

LOGS = [kp.photo_material("kp_log_a", "rough_wood", (1.00, 0.86, 0.70)),
        kp.photo_material("kp_log_b", "rough_wood", (1.15, 1.00, 0.84)),
        kp.photo_material("kp_log_c", "rough_wood", (0.80, 0.70, 0.60))]
PLANKS = [kp.photo_material("kp_plank_a", "rough_wood", (1.10, 1.05, 1.00), grey=0.6),
          kp.photo_material("kp_plank_b", "rough_wood", (0.85, 0.82, 0.80), grey=0.6)]
STONE = kp.photo_material("kp_stone", "rustic_stone_wall_02", rough=0.95)
THATCH = kp.photo_material("kp_thatch", "thatch_roof_angled", (1.1, 1.0, 0.75), rough=1.0)
SOIL = kp.photo_material("kp_soil", "brown_mud_02", (0.8, 0.75, 0.7), rough=1.0)
PLASTER = kp.flat_material("kp_plaster", (0.72, 0.69, 0.62), 0.9)
RED = kp.flat_material("kp_red", (0.45, 0.04, 0.03), 0.8)
DARK = kp.flat_material("kp_dark", (0.03, 0.03, 0.035), 0.3)
R = 0.105
Z = Vector((0, 0, 1))
made = []

def done(b, name):
    ob = b.finish(name)
    kp.export_glb(ob, name)
    made.append(ob)

def door(b, x, y, w, h, facing_x=True, leaves=1):
    """Дощатая дверь на стене; facing_x — стена смотрит в +X, иначе в +Y."""
    n = max(2, int(w / 0.2))
    for k in range(n):
        o = -w / 2 + (k + 0.5) * w / n
        c = (x, y + o, h / 2 + 0.12) if facing_x else (x + o, y, h / 2 + 0.12)
        ax = (Z, (0, 1, 0), (1, 0, 0)) if facing_x else (Z, (1, 0, 0), (0, 1, 0))
        b.box(c, (h, w / n - 0.012, 0.05), b.rng.choice(PLANKS), axes=ax)
    for zz in (0.45, h - 0.25):
        c = (x + 0.03, y, zz) if facing_x else (x, y + 0.03, zz)
        b.box(c, (w + 0.06, 0.1, 0.04), PLANKS[1], axes=(((0, 1, 0), Z, (1, 0, 0)) if facing_x else ((1, 0, 0), Z, (0, 1, 0))))

def window(b, x, y, z, facing_x=False):
    if facing_x:
        b.box((x, y, z), (0.05, 0.32, 0.36), DARK); b.box((x + 0.02, y, z + 0.22), (0.06, 0.46, 0.06), PLANKS[0]); b.box((x + 0.02, y, z - 0.22), (0.06, 0.46, 0.06), PLANKS[0])
    else:
        b.box((x, y, z), (0.32, 0.05, 0.36), DARK); b.box((x, y + 0.02, z + 0.22), (0.46, 0.06, 0.06), PLANKS[0]); b.box((x, y + 0.02, z - 0.22), (0.46, 0.06, 0.06), PLANKS[0])

# ---------------------------------------------------------------- склад: амбар с широкими воротами
b = kp.Builder(seed=21)
SX, SY = 2.5, 3.2
for sx in (-1, 1):                                  # амбар приподнят на валунах, чтобы зерно не сырело
    for sy in (-1, 0, 1):
        b.box((sx * (SX / 2 - 0.1), sy * (SY / 2 - 0.1), 0.12), (0.45, 0.45, 0.24), STONE)
top = kp.log_frame(b, 0, 0, 0.22, SX, SY, 9, R, LOGS)
b.box((0, 0, (top + 0.22) / 2), (SX - R, SY - R, top - 0.22), DARK)
kp.gable_roof(b, 0, 0, top - 0.04, SY, SX, 1.15, False, LOGS, PLANKS, eave=0.4, side=0.45, r=R)
door(b, SX / 2 + R + 0.02, 0, 1.5, 1.55)            # широкие ворота
for k in range(4):                                   # взвоз: наклонный настил к воротам
    b.box((SX / 2 + 0.35 + k * 0.22, 0, 0.3 - k * 0.07), (1.5, 0.21, 0.05), b.rng.choice(PLANKS), axes=((0, 1, 0), (1, 0, 0), Z))
for k, (yy, rr) in enumerate(((-1.25, 0.2), (-0.85, 0.17))):   # бочки у стены
    b.log((SX / 2 + 0.45, yy, 0), (SX / 2 + 0.45, yy, 0.5), rr, PLANKS[k % 2], seg=10, rings=2)
done(b, "warehouse")

# ---------------------------------------------------------------- казарма: длинный сруб, стяг, копья
b = kp.Builder(seed=22)
SX, SY = 3.2, 2.1
top = kp.log_frame(b, 0, 0, 0, SX, SY, 9, R, LOGS)
b.box((0, 0, top / 2), (SX - R, SY - R, top), DARK)
kp.gable_roof(b, 0, 0, top - 0.04, SX, SY, 1.0, True, LOGS, PLANKS, eave=0.35, side=0.3, r=R)
door(b, 0.2, SY / 2 + R + 0.02, 0.75, 1.45, facing_x=False)
for wx in (-1.0, 1.15):
    window(b, wx, SY / 2 + R, 1.15)
b.log((1.55, SY / 2 + 0.75, 0), (1.55, SY / 2 + 0.75, 3.9), 0.045, LOGS[2], seg=8, rings=2)       # древко
b.box((1.55, SY / 2 + 1.1, 3.55), (0.02, 0.7, 0.45), RED)                                         # стяг
b.log((-1.5, SY / 2 + 0.55, 1.05), (-0.6, SY / 2 + 0.55, 1.05), 0.035, LOGS[1], seg=8, rings=1)   # стойка для копий
for px in (-1.5, -0.6):
    b.log((px, SY / 2 + 0.55, 0), (px, SY / 2 + 0.55, 1.1), 0.04, LOGS[0], seg=8, rings=1)
for k in range(5):
    x = -1.4 + k * 0.18
    b.log((x, SY / 2 + 0.75, 0), (x, SY / 2 + 0.5, 2.0), 0.018, LOGS[1], seg=6, rings=1)
done(b, "barracks")

# ---------------------------------------------------------------- пекарня: изба и большая белёная печь с трубой
b = kp.Builder(seed=23)
SX, SY = 2.5, 2.3
top = kp.log_frame(b, -0.3, 0, 0, SX, SY, 8, R, LOGS)
b.box((-0.3, 0, top / 2), (SX - R, SY - R, top), DARK)
kp.gable_roof(b, -0.3, 0, top - 0.04, SX, SY, 1.05, True, LOGS, PLANKS, eave=0.3, side=0.3, r=R)
door(b, -0.6, SY / 2 + R + 0.02, 0.7, 1.4, facing_x=False)
window(b, 0.3, SY / 2 + R, 1.05)
ox = SX / 2 - 0.3 + 0.55                              # печь пристроена к торцу, обращённому к игроку
b.box((ox, 0, 0.55), (1.0, 1.3, 1.1), PLASTER)
b.box((ox + 0.51, 0, 0.5), (0.03, 0.5, 0.45), DARK)   # устье
b.box((ox, 0, 1.2), (1.1, 1.4, 0.12), STONE)
b.box((ox - 0.1, 0, 2.3), (0.5, 0.5, 2.2), PLASTER)   # труба
b.box((ox - 0.1, 0, 3.45), (0.62, 0.62, 0.1), STONE)
for row in range(3):                                   # поленница
    for k in range(7 - row):
        yy = -SY / 2 - 0.25 - k * 0.11 - row * 0.05
        b.log((ox - 0.3, yy, 0.05 + row * 0.1), (ox + 0.25, yy, 0.05 + row * 0.1), 0.05, b.rng.choice(LOGS), seg=8, rings=1)
b.box((ox + 0.2, 1.25, 0.72), (0.6, 0.9, 0.05), PLANKS[0])   # стол для хлебов
for sx in (-0.22, 0.22):
    for sy in (-0.36, 0.36):
        b.log((ox + 0.2 + sx, 1.25 + sy, 0), (ox + 0.2 + sx, 1.25 + sy, 0.7), 0.03, LOGS[1], seg=6, rings=1)
done(b, "bakery")

# ---------------------------------------------------------------- мельница-столбовка
b = kp.Builder(seed=24)
base = kp.log_frame(b, 0, 0, 0, 1.9, 1.9, 5, 0.12, LOGS, over=0.35)    # ряж-основание
b.box((0, 0, base / 2), (1.7, 1.7, base), DARK)
BW, BH = 1.9, 2.7                                                       # дощатый амбар мельницы
for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
    out = Vector((d[0], d[1], 0)); across = Vector((-d[1], d[0], 0))
    o = -BW / 2 + 0.1
    while o < BW / 2:
        c = out * (BW / 2) + across * o + Z * (base + BH / 2)
        b.box(c, (BH + b.rng.uniform(-0.03, 0.03), 0.19, 0.04), b.rng.choice(PLANKS), axes=(Z, across, out))
        o += 0.2
b.box((0, 0, base + BH / 2), (BW - 0.06, BW - 0.06, BH), DARK)
kp.gable_roof(b, 0, 0, base + BH - 0.05, BW, BW, 0.9, True, LOGS, PLANKS, eave=0.25, side=0.25, r=0.09)
hub = Vector((BW / 2 + 0.05, 0, base + BH - 0.55))
b.log(hub - Vector((0.5, 0, 0)), hub + Vector((0.45, 0, 0)), 0.1, LOGS[2], seg=10, rings=1)   # вал
for k in range(4):                                                      # четыре крыла
    a = math.radians(20 + 90 * k)
    along = Vector((0, math.cos(a), math.sin(a))); side = Vector((0, -math.sin(a), math.cos(a)))
    b.log(hub + Vector((0.35, 0, 0)), hub + Vector((0.35, 0, 0)) + along * 2.5, 0.04, LOGS[1], seg=6, rings=2)
    for j in range(6):
        c = hub + Vector((0.37, 0, 0)) + along * (0.75 + j * 0.3) + side * 0.22
        b.box(c, (0.5, 0.26, 0.02), b.rng.choice(PLANKS), axes=(side, along, (1, 0, 0)))
door(b, 0.2, BW / 2 + 0.03, 0.6, 1.3, facing_x=False)
for k in range(4):                                                      # лестница к двери
    b.box((0.2, BW / 2 + 0.25 + k * 0.2, base - 0.05 - k * (base / 4)), (0.7, 0.2, 0.05), PLANKS[1])
done(b, "mill")

# ---------------------------------------------------------------- ферма: полоса ржи, снопы, навес для молотьбы, стог
b = kp.Builder(seed=25)
b.box((-0.85, 0, 0.03), (1.7, 3.5, 0.06), SOIL)
for row in range(7):                                                    # рожь рядами
    x = -1.6 + row * 0.24
    b.box((x, 0, 0.38), (0.16, 3.4, 0.7 + b.rng.uniform(-0.05, 0.05)), THATCH, axes=((1, 0, 0), (0, 1, 0), Z))
for k, (sx, sy) in enumerate(((0.25, -1.4), (0.5, -1.0), (0.25, -0.6))):  # снопы
    b.log((sx, sy, 0), (sx, sy, 0.75), 0.2, THATCH, seg=8, rings=2, r_end=0.05)
NX, NY = 1.1, 0.75                                                      # навес: четыре столба и крыша
for sx in (-1, 1):
    for sy in (-1, 1):
        b.log((NX + sx * 0.55, NY + sy * 0.8, 0), (NX + sx * 0.55, NY + sy * 0.8, 1.7), 0.06, b.rng.choice(LOGS), seg=8, rings=2)
for sy in (-1, 1):
    b.log((NX - 0.7, NY + sy * 0.8, 1.72), (NX + 0.7, NY + sy * 0.8, 1.72), 0.06, LOGS[0], seg=8, rings=2)
kp.gable_roof(b, NX, NY, 1.75, 1.6, 1.25, 0.6, False, LOGS, PLANKS, eave=0.25, side=0.2, r=0.07)
b.box((NX, NY, 0.03), (1.2, 1.7, 0.06), PLANKS[1])                       # ток: дощатый пол под навесом
b.log((1.2, -1.2, 0), (1.2, -1.2, 1.5), 0.75, THATCH, seg=12, rings=5, r_end=0.08)   # стог
b.log((1.2, -1.2, 0), (1.2, -1.2, 1.9), 0.03, LOGS[2], seg=6, rings=1)
for k in range(9):                                                      # плетень вдоль края поля
    yy = -1.7 + k * 0.42
    b.log((0.05, yy, 0), (0.05, yy, 0.6), 0.025, LOGS[1], seg=6, rings=1)
for zz in (0.2, 0.4, 0.55):
    b.log((0.05, -1.75, zz), (0.05, 1.75, zz), 0.018, LOGS[0], seg=6, rings=3)
done(b, "farm")

# пробная картинка: все пять в ряд
for i, ob in enumerate(made):
    ob.location.y = (i - 2) * 4.6
kp.render_preview("buildings", target=(0, 0, 1.2), dist=30.0)
