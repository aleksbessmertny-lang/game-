# Изба по эскизу 6: сруб «в обло», двускатная тесовая крыша с охлупнем и причелинами,
# крыльцо, окна со ставнями, труба, поленница и лавка. Размеры в метрах, под клетку 4×4 м.
import bpy, sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
bpy.ops.wm.read_factory_settings(use_empty=True)
import kp_build as kp
from mathutils import Vector

# Дерево и камень — настоящие фактуры (Poly Haven, CC0), каждая в нескольких оттенках.
LOGS = [kp.photo_material("kp_log_a", "rough_wood", (1.00, 0.86, 0.70)),
        kp.photo_material("kp_log_b", "rough_wood", (1.15, 1.00, 0.84)),
        kp.photo_material("kp_log_c", "rough_wood", (0.80, 0.70, 0.60))]
PLANKS = [kp.photo_material("kp_plank_a", "rough_wood", (1.10, 1.05, 1.00), grey=0.6),
          kp.photo_material("kp_plank_b", "rough_wood", (0.85, 0.82, 0.80), grey=0.6)]
STONE = kp.photo_material("kp_stone", "rustic_stone_wall_02", rough=0.95)
DARK = kp.flat_material("kp_dark", (0.03, 0.03, 0.035), 0.3)

b = kp.Builder(seed=6)
rnd = b.rng
log_mat = lambda: rnd.choice(LOGS)
plank_mat = lambda: rnd.choice(PLANKS)

SX, SY = 3.0, 2.3          # сруб: вдоль конька и поперёк
R = 0.105; D = R * 2 * 0.93  # бревно и шаг венцов (брёвна чуть врезаны друг в друга)
COURSES = 10
OVER = 0.28

# ----- сруб
for i in range(COURSES):
    z = R + i * D
    for s in (-1, 1):
        o1, o2 = OVER + rnd.uniform(-0.05, 0.06), OVER + rnd.uniform(-0.05, 0.06)
        b.log((-SX / 2 - o1, s * SY / 2, z), (SX / 2 + o2, s * SY / 2, z), R, log_mat())
        o1, o2 = OVER + rnd.uniform(-0.05, 0.06), OVER + rnd.uniform(-0.05, 0.06)
        b.log((s * SX / 2, -SY / 2 - o1, z + D / 2), (s * SX / 2, SY / 2 + o2, z + D / 2), R, log_mat())
WALL = R + COURSES * D + D / 2 - R      # верх последнего венца
# тёмная сердцевина: чтобы в щели между венцами не было видно насквозь
b.box((0, 0, WALL / 2), (SX - R, SY - R, WALL), DARK)

# ----- фронтоны из укорачивающихся брёвен (самцы) и слеги
RISE = 1.1
ANG = math.atan2(RISE, SY / 2)
n = int(RISE / D)
for i in range(n):
    z = WALL + R * 0.8 + i * D
    half = (SY / 2) * (1 - (i * D + R) / RISE) + 0.12
    if half < 0.15:
        break
    for s in (-1, 1):
        b.log((s * SX / 2, -half, z), (s * SX / 2, half, z), R, log_mat())
EAVE = 0.45
for t in (0.33, 0.66):
    for s in (-1, 1):
        y = s * (SY / 2) * (1 - t)
        b.log((-SX / 2 - EAVE, y, WALL + RISE * t + 0.02), (SX / 2 + EAVE, y, WALL + RISE * t + 0.02), 0.07, log_mat())

# ----- тесовая крыша: два слоя досок, каждая чуть своей длины
HALF = SY / 2 + 0.24
SLOPE = HALF / math.cos(ANG)
ROOF_Z = WALL + RISE + 0.16
for s in (-1, 1):
    down = Vector((0, s * math.cos(ANG), -math.sin(ANG)))
    nrm = Vector((0, s * math.sin(ANG), math.cos(ANG)))
    for layer in (0, 1):
        w = 0.24
        x = -SX / 2 - EAVE + (w / 2 if layer else 0)
        while x < SX / 2 + EAVE:
            ln = SLOPE + rnd.uniform(-0.03, 0.10)
            c = Vector((x, 0, ROOF_Z)) + down * (ln / 2) + nrm * (0.03 * layer + rnd.uniform(0, 0.006))
            b.box(c, (ln, w - 0.02, 0.03), plank_mat(), axes=(down, (1, 0, 0), nrm))
            x += w
# причелины: доски по краям скатов
for s in (-1, 1):
    down = Vector((0, s * math.cos(ANG), -math.sin(ANG)))
    nrm = Vector((0, s * math.sin(ANG), math.cos(ANG)))
    for e in (-1, 1):
        c = Vector((e * (SX / 2 + EAVE + 0.02), 0, ROOF_Z - 0.08)) + down * (SLOPE / 2)
        b.box(c, (SLOPE + 0.1, 0.035, 0.2), PLANKS[1], axes=(down, (1, 0, 0), nrm))
# охлупень: тяжёлое бревно по коньку
b.log((-SX / 2 - EAVE - 0.25, 0, ROOF_Z + 0.06), (SX / 2 + EAVE + 0.25, 0, ROOF_Z + 0.06), 0.11, LOGS[2])

# ----- труба
b.box((-0.7, -0.35, ROOF_Z - 0.25), (0.34, 0.34, 0.9), STONE)
b.box((-0.7, -0.35, ROOF_Z + 0.24), (0.44, 0.44, 0.07), STONE)

# ----- окна со ставнями на длинной стороне, обращённой к камере
for wx in (-0.75, 0.55):
    y = -SY / 2 - R
    z = 1.05
    b.box((wx, y + 0.02, z), (0.42, 0.05, 0.46), DARK)
    b.box((wx, y - 0.02, z + 0.27), (0.58, 0.06, 0.07), PLANKS[0])
    b.box((wx, y - 0.02, z - 0.27), (0.58, 0.07, 0.07), PLANKS[0])
    b.box((wx, y - 0.01, z), (0.04, 0.04, 0.46), PLANKS[0])
    for s in (-1, 1):
        b.box((wx + s * 0.33, y - 0.02, z), (0.2, 0.03, 0.5), PLANKS[1], axes=((0, 0, 1), (1, 0, 0), (0, 1, 0)))

# ----- дверь и крыльцо на торце, обращённом к воротам
px = SX / 2 + R
b.box((px + 0.02, 0.45, 0.85), (0.05, 0.62, 1.3), PLANKS[1], axes=((0, 0, 1), (0, 1, 0), (1, 0, 0)))
FL = 0.42
for i in range(5):
    b.box((px + 0.12 + i * 0.2, 0.45, FL), (1.1, 0.19, 0.045), plank_mat(), axes=((0, 1, 0), (1, 0, 0), (0, 0, 1)))
for i in range(3):
    b.box((px + 1.15 + i * 0.2, 0.45, FL - 0.13 * (i + 1)), (0.9, 0.2, 0.05), plank_mat(), axes=((0, 1, 0), (1, 0, 0), (0, 0, 1)))
for py in (-0.08, 0.98):
    b.log((px + 0.95, py, 0), (px + 0.95, py, 1.95), 0.055, LOGS[1], rings=2)
    b.log((px + 0.05, py, 0), (px + 0.05, py, FL), 0.06, LOGS[2], rings=1)
    b.box((px + 0.5, py, FL + 0.55), (0.9, 0.05, 0.06), PLANKS[0])
# навес крыльца: скат от стены наружу
pa = math.radians(18)
down = Vector((math.cos(pa), 0, -math.sin(pa))); nrm = Vector((math.sin(pa), 0, math.cos(pa)))
y = -0.25
while y < 1.2:
    ln = 1.25 + rnd.uniform(-0.02, 0.06)
    b.box(Vector((px - 0.02, y, 2.28)) + down * (ln / 2), (ln, 0.2, 0.03), plank_mat(), axes=(down, (0, 1, 0), nrm))
    y += 0.21

# ----- поленница под окнами и лавка
for row in range(4):
    for k in range(9 - row % 2):
        x = -1.25 + k * 0.105 + (row % 2) * 0.05
        b.log((x, -SY / 2 - R - 0.42, 0.05 + row * 0.095), (x, -SY / 2 - R - 0.04, 0.05 + row * 0.095), 0.05, log_mat(), seg=8, rings=1)
b.box((0.75, -SY / 2 - R - 0.3, 0.42), (1.1, 0.26, 0.05), PLANKS[0])
for x in (0.35, 1.15):
    b.log((x, -SY / 2 - R - 0.3, 0), (x, -SY / 2 - R - 0.3, 0.4), 0.08, LOGS[0], seg=8, rings=1)

ob = b.finish("SM_Izba")
kp.export_glb(ob, "izba")
kp.render_preview("izba")
