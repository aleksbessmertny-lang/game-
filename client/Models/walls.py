# Стена замка по эскизам 7 и 8: участок стены-городни с крытым боевым ходом, угловая башня под шатром
# и воротная башня. У всех трёх наружная сторона смотрит в +X, участок стены тянется вдоль Y на 4 м
# и стыкуется сам с собой. Размеры в метрах.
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
DARK = kp.flat_material("kp_dark", (0.03, 0.03, 0.035), 0.3)
R = 0.15; D = R * 2 * 0.93

# ---------------------------------------------------------------- участок стены
b = kp.Builder(seed=7); rnd = b.rng
L = 4.0
OUT_X, IN_X = 0.45, -0.45
for i in range(12):                                   # наружная стена, высокая
    b.log((OUT_X, -L / 2, R + i * D), (OUT_X, L / 2, R + i * D), R, rnd.choice(LOGS))
for i in range(8):                                    # внутренняя, до настила
    b.log((IN_X, -L / 2, R + i * D), (IN_X, L / 2, R + i * D), R, rnd.choice(LOGS))
FLOOR = R + 8 * D - R + 0.02
b.box((0, 0, FLOOR / 2), (0.7, L, FLOOR), DARK)       # засыпка между стенами
y = -L / 2 + 0.125
while y < L / 2:                                      # настил боевого хода
    b.box((-0.12, y, FLOOR + 0.03), (1.15, 0.23, 0.05), rnd.choice(PLANKS), axes=((1, 0, 0), (0, 1, 0), (0, 0, 1)))
    y += 0.25
TOP = R + 12 * D - R
for y in (-1.0, 1.0):                                 # столбы навеса со стороны двора
    b.log((-0.62, y, FLOOR), (-0.62, y, TOP + 0.15), 0.07, LOGS[1], seg=8, rings=2)
b.log((-0.62, -L / 2, FLOOR + 0.85), (-0.62, L / 2, FLOOR + 0.85), 0.05, LOGS[2], seg=8, rings=2)   # перила
b.log((-0.62, -L / 2, TOP + 0.2), (-0.62, L / 2, TOP + 0.2), 0.07, LOGS[0], seg=8, rings=2)          # прогон
# кровля хода: два ската вдоль стены, без фронтонов — участки стыкуются
ang = math.atan2(0.5, 0.85)
top = Vector((-0.08, 0, TOP + 0.75))
for s in (-1, 1):
    down = Vector((s * math.cos(ang), 0, -math.sin(ang)))
    kp.plank_slope(b, top, down, (0, 1, 0), 1.15 / math.cos(ang), L, PLANKS)
b.log((-0.08, -L / 2, TOP + 0.8), (-0.08, L / 2, TOP + 0.8), 0.09, LOGS[2])
for y in (-1.2, 0.0, 1.2):                            # бойницы
    b.box((OUT_X + R - 0.01, y, FLOOR + 0.75), (0.06, 0.12, 0.3), DARK)
wall_ob = b.finish("wall")
kp.export_glb(wall_ob, "wall")

# ---------------------------------------------------------------- угловая башня
b = kp.Builder(seed=8); rnd = b.rng
S = 3.2
mid = kp.log_frame(b, 0, 0, 0, S, S, 15, R, LOGS)
b.box((0, 0, mid / 2), (S - R, S - R, mid), DARK)
# облам: верхний ярус шире нижнего
top = kp.log_frame(b, 0, 0, mid - 0.05, S + 0.5, S + 0.5, 5, R, LOGS)
b.box((0, 0, (mid + top) / 2), (S + 0.5 - R, S + 0.5 - R, top - mid), DARK)
for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
    for o in (-0.8, 0.8):
        c = Vector((d[0] * (S / 2 + 0.25 + R), d[1] * (S / 2 + 0.25 + R), mid + 0.7)) + Vector((-d[1], d[0], 0)) * o
        b.box(c, (0.14 if d[1] else 0.06, 0.14 if d[0] else 0.06, 0.34), DARK)
kp.tent_roof(b, 0, 0, top - 0.05, S + 0.5, 2.6, LOGS, PLANKS)
tower_ob = b.finish("tower")
kp.export_glb(tower_ob, "tower")

# ---------------------------------------------------------------- воротная башня
b = kp.Builder(seed=9); rnd = b.rng
GX, GY, PASS = 3.2, 4.6, 2.3            # глубина, ширина, проезд
pier = (GY - PASS) / 2
for s in (-1, 1):                        # два сруба-устоя по бокам проезда
    cy = s * (PASS / 2 + pier / 2)
    h = kp.log_frame(b, 0, cy, 0, GX, pier, 10, R, LOGS, over=0.12)
    b.box((0, cy, h / 2), (GX - R, pier - R, h), DARK)
up = kp.log_frame(b, 0, 0, h - 0.05, GX, GY, 9, R, LOGS)      # верхний ярус над проездом
b.box((0, 0, (h + up) / 2), (GX - R, GY - R, up - h), DARK)
b.box((0, 0, h - 0.12), (GX + 0.3, PASS + 0.3, 0.2), PLANKS[1])   # перекрытие проезда
b.box((-0.2, 0, h / 2), (GX - 0.8, PASS - 0.05, h), DARK)          # темнота в глубине проезда
for s in (-1, 1):                        # створки ворот, приоткрыты наружу
    hinge = Vector((GX / 2, s * PASS / 2, 0))
    a = math.radians(28)
    along = Vector((math.sin(a), -s * math.cos(a), 0))
    for k in range(5):
        c = hinge + along * (0.11 + k * 0.22) + Vector((0, 0, (h - 0.3) / 2))
        b.box(c, (h - 0.35, 0.21, 0.06), rnd.choice(PLANKS), axes=((0, 0, 1), along, along.cross(Vector((0, 0, 1)))))
    for z in (0.5, h - 0.9):
        b.box(hinge + along * 0.58 + Vector((0, 0, z)) + along.cross(Vector((0, 0, 1))) * -0.05, (1.12, 0.12, 0.05), PLANKS[0], axes=(along, (0, 0, 1), along.cross(Vector((0, 0, 1)))))
for o in (-1.2, 0, 1.2):                 # бойницы над воротами
    b.box((GX / 2 + R, o, h + 1.3), (0.06, 0.16, 0.36), DARK)
kp.gable_roof(b, 0, 0, up - 0.05, GY, GX, 1.9, False, LOGS, PLANKS, eave=0.45, side=0.4, r=R)
ob = b.finish("gate")
kp.export_glb(ob, "gate")
# пробная картинка: ворота, участок стены и башня в ряд
wall_ob.location.y = -4.3
tower_ob.location.y = -8.0
kp.render_preview("gate", target=(0, -4.0, 2.5), dist=26.0)
