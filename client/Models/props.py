# Мелочи для двора: колодец с журавлём, телега, поленница под навесом, коновязь с корытом.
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
THATCH = kp.photo_material("kp_thatch", "thatch_roof_angled", (1.1, 1.0, 0.75), rough=1.0)
DARK = kp.flat_material("kp_dark", (0.03, 0.03, 0.035), 0.3)
Z = Vector((0, 0, 1))
made = []

def done(b, name):
    ob = b.finish(name); kp.export_glb(ob, name); made.append(ob)

# ---- колодец с журавлём
b = kp.Builder(seed=61)
top = kp.log_frame(b, 0, 0, 0, 1.1, 1.1, 5, 0.08, LOGS, over=0.18)
b.box((0, 0, top - 0.25), (0.95, 0.95, 0.5), DARK)
b.log((1.5, 0, 0), (1.5, 0, 2.6), 0.09, LOGS[2], seg=8, rings=2)                    # стойка журавля
b.log((2.6, 0, 1.7), (-0.1, 0, 3.4), 0.055, LOGS[1], seg=8, rings=3)                # коромысло
b.log((-0.1, 0, 3.4), (-0.05, 0, 1.3), 0.02, LOGS[0], seg=6, rings=1)               # шест
b.log((-0.05, 0, 1.0), (-0.05, 0, 1.3), 0.13, PLANKS[0], seg=10, rings=1, r_end=0.15)  # ведро
b.box((2.6, 0, 1.6), (0.3, 0.3, 0.3), LOGS[2])                                      # противовес
done(b, "well")

# ---- телега
b = kp.Builder(seed=62)
for k in range(5):
    b.box((0, -0.4 + k * 0.2, 0.62), (2.0, 0.19, 0.04), b.rng.choice(PLANKS))
for s in (-1, 1):
    b.box((0, s * 0.52, 0.8), (2.0, 0.04, 0.34), PLANKS[1])
    for x in (-0.65, 0.65):                                                           # колёса: обод и спицы
        c = Vector((x, s * 0.62, 0.42))
        for k in range(12):
            a0, a1 = k * math.pi / 6, (k + 1) * math.pi / 6
            b.log(c + Vector((math.cos(a0), 0, math.sin(a0))) * 0.4, c + Vector((math.cos(a1), 0, math.sin(a1))) * 0.4, 0.03, LOGS[2], seg=6, rings=1)
        for k in range(4):
            a0 = k * math.pi / 4
            d = Vector((math.cos(a0), 0, math.sin(a0))) * 0.4
            b.log(c - d, c + d, 0.018, LOGS[1], seg=6, rings=1)
for x in (-0.65, 0.65):
    b.log((x, -0.66, 0.42), (x, 0.66, 0.42), 0.035, LOGS[0], seg=6, rings=1)
for s in (-1, 1):
    b.log((1.0, s * 0.3, 0.6), (2.7, s * 0.22, 0.12), 0.03, LOGS[1], seg=6, rings=2)  # оглобли
for k in range(4):                                                                    # мешки
    b.blob((-0.6 + k * 0.4, b.rng.uniform(-0.2, 0.2), 0.85), 0.24, THATCH, squash=(1, 0.8, 0.7), sub=1)
done(b, "cart")

# ---- поленница под навесом
b = kp.Builder(seed=63)
for sx in (-1, 1):
    for sy in (-1, 1):
        b.log((sx * 0.9, sy * 0.35, 0), (sx * 0.9, sy * 0.35, 1.5 if sy < 0 else 1.25), 0.05, LOGS[0], seg=8, rings=2)
ang = math.atan2(0.25, 0.7)
kp.plank_slope(b, Vector((0, -0.48, 1.6)), (0, math.cos(ang), -math.sin(ang)), (1, 0, 0), 1.05, 2.2, PLANKS)
for row in range(8):
    for k in range(13):
        x = -0.78 + k * 0.13 + (0.06 if row % 2 else 0)
        b.log((x, -0.28, 0.07 + row * 0.125), (x, 0.28, 0.07 + row * 0.125), 0.062, b.rng.choice(LOGS), seg=7, rings=1)
b.log((1.5, 0, 0), (1.5, 0, 0.45), 0.25, LOGS[2], seg=10, rings=1)                  # колода для колки
done(b, "woodshed")

# ---- коновязь с корытом
b = kp.Builder(seed=64)
for x in (-1.0, 1.0):
    b.log((x, 0, 0), (x, 0, 1.15), 0.06, LOGS[0], seg=8, rings=2)
b.log((-1.2, 0, 1.05), (1.2, 0, 1.05), 0.05, LOGS[1], seg=8, rings=2)
b.box((0, 0.6, 0.25), (1.6, 0.42, 0.06), PLANKS[0])
for s in (-1, 1):
    b.box((0, 0.6 + s * 0.2, 0.4), (1.6, 0.05, 0.3), PLANKS[1])
    b.box((s * 0.8, 0.6, 0.4), (0.05, 0.42, 0.3), PLANKS[0])
b.box((0, 0.6, 0.48), (1.5, 0.34, 0.02), DARK)
for x in (-0.6, 0.6):
    b.box((x, 0.6, 0.11), (0.12, 0.5, 0.22), LOGS[2])
done(b, "trough")

for i, ob in enumerate(made):
    ob.location.y = (i - 1.5) * 4.0
kp.render_preview("props", target=(0.5, 0, 1.0), dist=20.0)
