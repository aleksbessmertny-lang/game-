# Деревья для окрестностей: ель и лиственное дерево, по три разных экземпляра каждого.
# Рассчитаны на взгляд с высоты, как смотрит игрок: силуэт и цвет важнее отдельных листьев.
import bpy, sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
bpy.ops.wm.read_factory_settings(use_empty=True)
import kp_build as kp
from mathutils import Vector

BARK = kp.photo_material("kp_bark", "bark_brown_02", (0.8, 0.75, 0.7), rough=1.0)
BIRCH = kp.photo_material("kp_birch", "bark_brown_02", (2.6, 2.6, 2.5), grey=0.9, rough=1.0)
NEEDLES = [kp.photo_material("kp_needles_a", "forrest_ground_01", (0.15, 0.27, 0.15), rough=1.0),
           kp.photo_material("kp_needles_b", "forrest_ground_01", (0.11, 0.22, 0.13), rough=1.0)]
LEAVES = [kp.photo_material("kp_leaves_a", "forrest_ground_01", (0.27, 0.40, 0.15), rough=1.0),
          kp.photo_material("kp_leaves_b", "forrest_ground_01", (0.21, 0.34, 0.13), rough=1.0)]
made = []

for n in range(3):                                        # ели
    b = kp.Builder(seed=40 + n); rnd = b.rng
    h = 7.5 + n * 1.2
    b.log((0, 0, 0), (0, 0, h * 0.5), 0.16, BARK, seg=8, rings=2, r_end=0.08)
    tiers = 7 + n
    for i in range(tiers):
        t = i / (tiers - 1)
        z = 1.0 + t * (h - 2.4)
        r = (1.75 - 1.35 * t) * (1 + rnd.uniform(-0.08, 0.08))
        dx, dy = rnd.uniform(-0.08, 0.08), rnd.uniform(-0.08, 0.08)
        b.log((dx, dy, z), (dx, dy, z + 1.5 + (1 - t) * 0.5), r, NEEDLES[i % 2], seg=9, rings=3, r_end=0.04)
    ob = b.finish(f"spruce{n + 1}"); kp.export_glb(ob, f"spruce{n + 1}"); made.append(ob)

for n in range(3):                                        # лиственные: берёза и два дерева потемнее
    b = kp.Builder(seed=50 + n); rnd = b.rng
    h = 5.0 + n * 0.8
    lean = Vector((rnd.uniform(-0.3, 0.3), rnd.uniform(-0.3, 0.3), 0))
    b.log((0, 0, 0), lean + Vector((0, 0, h * 0.75)), 0.17, BIRCH if n == 0 else BARK, seg=8, rings=3, r_end=0.07)
    for k in range(6 + n):
        a = rnd.uniform(0, 2 * math.pi); rr = rnd.uniform(0.2, 1.1)
        c = lean + Vector((math.cos(a) * rr, math.sin(a) * rr, h * 0.62 + rnd.uniform(0, h * 0.4)))
        b.blob(c, rnd.uniform(0.9, 1.35), LEAVES[(k + n) % 2])
    ob = b.finish(f"leafy{n + 1}"); kp.export_glb(ob, f"leafy{n + 1}"); made.append(ob)

for i, ob in enumerate(made):
    ob.location.y = (i - 2.5) * 4.5
kp.render_preview("trees", target=(0, 0, 3.5), dist=34.0)
