# Общие кирпичики для моделей «Каменного Предела» в Blender: фактуры дерева и камня,
# брёвна, доски, сборка в одну модель, вывод в .glb и пробная картинка.
# Модели описываются скриптами (izba.py и другие) и собираются без участия человека:
#   Blender -b --python izba.py
import bpy, bmesh, math, os, random
import numpy as np
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
TEX = os.path.join(OUT, "tex")
os.makedirs(TEX, exist_ok=True)


# ---------------------------------------------------------------- фактуры

def fbm(h, w, seed, sx, sy, octaves=5):
    """Плавный шум; sx, sy — сколько «волн» по ширине и высоте."""
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w)); amp = 1.0; tot = 0.0
    for o in range(octaves):
        gh = max(2, int(sy * 2 ** o)); gw = max(2, int(sx * 2 ** o))
        g = rng.random((gh + 2, gw + 2))
        ys = np.linspace(0, gh, h, endpoint=False); xs = np.linspace(0, gw, w, endpoint=False)
        y0 = ys.astype(int); x0 = xs.astype(int)
        fy = (ys - y0)[:, None]; fx = (xs - x0)[None, :]
        fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
        a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
        out += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy)
        tot += amp; amp *= 0.5
    return out / tot


def save_image(name, rgb):
    h, w, _ = rgb.shape
    rgba = np.concatenate([np.clip(rgb, 0, 1), np.ones((h, w, 1))], axis=2).astype(np.float32)
    img = bpy.data.images.new(name, w, h)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = os.path.join(TEX, name + ".png")
    img.file_format = "PNG"
    img.save()
    return img


def normal_from_height(height, strength):
    dy, dx = np.gradient(height)
    n = np.stack([-dx * strength, -dy * strength, np.ones_like(height)], axis=2)
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * 0.5 + 0.5


def make_material(name, color_img, normal_img, rough=0.85):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    tc = nt.nodes.new("ShaderNodeTexImage"); tc.image = color_img
    nt.links.new(tc.outputs["Color"], bsdf.inputs["Base Color"])
    if normal_img is not None:
        tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = normal_img
        tn.image.colorspace_settings.name = "Non-Color"
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return m


def wood_material(name, base, seed, grey=0.45, size=512):
    """Старое серо-бурое дерево: волокна вдоль U, трещины, выветренные серые пятна."""
    grain = fbm(size, size, seed, 3, 48)
    fine = fbm(size, size, seed + 1, 6, 160, 3)
    cracks = fbm(size, size, seed + 2, 2, 30, 4)
    cracks = np.clip((cracks - 0.62) * 9, 0, 1)
    patches = fbm(size, size, seed + 3, 3, 4)
    h = 0.6 * grain + 0.4 * fine - 0.8 * cracks
    v = 0.55 + 0.75 * (0.6 * grain + 0.4 * fine) - 0.55 * cracks
    base = np.array(base)
    greyc = np.array([base.mean() * 1.25] * 3)
    k = np.clip((patches - 0.35) * 2.2, 0, 1)[..., None] * grey
    rgb = (base * (1 - k) + greyc * k) * v[..., None]
    return make_material(name, save_image(name + "_color", rgb), save_image(name + "_normal", normal_from_height(h, 5.0)))


def stone_material(name, base, seed, size=512):
    big = fbm(size, size, seed, 5, 5)
    small = fbm(size, size, seed + 1, 30, 30, 3)
    v = 0.6 + 0.7 * (0.6 * big + 0.4 * small)
    rgb = np.array(base) * v[..., None]
    return make_material(name, save_image(name + "_color", rgb),
                         save_image(name + "_normal", normal_from_height(0.5 * big + 0.5 * small, 6.0)), 0.95)


PHOTO = os.path.join(HERE, "textures")   # снятые с натуры фактуры Poly Haven (лицензия CC0)
_photo_cache = {}

def _load(path):
    if path not in _photo_cache:
        img = bpy.data.images.load(path)
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        _photo_cache[path] = px.reshape(h, w, 4)[::2, ::2, :3].copy()   # 2k -> 1k: для игры с высоты хватает
        bpy.data.images.remove(img)
    return _photo_cache[path]


def save_jpeg(name, rgb):
    img = save_image(name, rgb)
    os.remove(img.filepath_raw)
    img.filepath_raw = os.path.join(TEX, name + ".jpg")
    img.file_format = "JPEG"
    img.save()
    return img


def photo_material(name, source, tint=(1, 1, 1), grey=0.0, rough=0.85):
    """Материал из настоящей фактуры: source — имя набора в Models/textures, tint — оттенок, grey — насколько выцвело."""
    col = _load(os.path.join(PHOTO, source + "_diff.jpg")) ** 2.2          # файл в sRGB, считаем в линейном свете
    lum = col.mean(axis=2, keepdims=True)
    col = (col * (1 - grey) + lum * grey) * np.array(tint)
    color_img = save_jpeg(name + "_color", np.clip(col, 0, 1) ** (1 / 2.2))
    key = source + "_normal"
    normal_img = bpy.data.images.get(key) or save_jpeg(key, _load(os.path.join(PHOTO, source + "_nor.jpg")))
    return make_material(name, color_img, normal_img, rough)


def flat_material(name, rgb, rough=0.6):
    img = save_image(name + "_color", np.ones((8, 8, 3)) * np.array(rgb))
    return make_material(name, img, None, rough)


# ---------------------------------------------------------------- сборка

class Builder:
    """Копит все части в одной сетке; у каждой части свой материал."""

    def __init__(self, seed=1):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.mats = []
        self.rng = random.Random(seed)

    def mat_index(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def log(self, p0, p1, r, mat, seg=12, rings=4, tile=1.6):
        """Бревно от p0 до p1: слегка неровное, с торцами."""
        p0 = Vector(p0); p1 = Vector(p1)
        axis = (p1 - p0); length = axis.length; axis.normalize()
        side = axis.cross(Vector((0, 0, 1)))
        if side.length < 1e-4:
            side = Vector((1, 0, 0))
        side.normalize(); up = side.cross(axis)
        mi = self.mat_index(mat)
        u0 = self.rng.random() * 3
        ring_verts = []
        for k in range(rings + 1):
            t = k / rings
            rr = r * (1 + self.rng.uniform(-0.05, 0.05))
            ring = []
            for s in range(seg):
                a = 2 * math.pi * s / seg
                rv = rr * (1 + 0.03 * math.sin(a * 3 + u0))
                ring.append(self.bm.verts.new(p0 + axis * (length * t) + side * (math.cos(a) * rv) + up * (math.sin(a) * rv)))
            ring_verts.append(ring)
        for k in range(rings):
            for s in range(seg):
                a, b = ring_verts[k][s], ring_verts[k][(s + 1) % seg]
                c, d = ring_verts[k + 1][(s + 1) % seg], ring_verts[k + 1][s]
                f = self.bm.faces.new((a, b, c, d)); f.material_index = mi; f.smooth = True
                uu0 = u0 + length * k / rings / tile; uu1 = u0 + length * (k + 1) / rings / tile
                vv0 = s / seg; vv1 = (s + 1) / seg
                for loop, uv in zip(f.loops, ((uu0, vv0), (uu0, vv1), (uu1, vv1), (uu1, vv0))):
                    loop[self.uv].uv = (uv[1] * 0.5, uv[0])   # волокна на фото идут вдоль V
        for ring, flip in ((ring_verts[0], True), (ring_verts[-1], False)):
            f = self.bm.faces.new(ring[::-1] if flip else ring); f.material_index = mi
            for loop, s in zip(f.loops, range(seg)):
                a = 2 * math.pi * s / seg
                loop[self.uv].uv = (0.5 + 0.08 * math.cos(a), 0.5 + 0.08 * math.sin(a))

    def box(self, center, size, mat, axes=None, tile=1.0):
        """Доска или брус. axes — три направления (длина, ширина, толщина); волокна идут вдоль самой длинной стороны."""
        center = Vector(center)
        ax = [Vector(a).normalized() for a in axes] if axes else [Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))]
        hs = [s / 2 for s in size]
        longest = max(range(3), key=lambda i: size[i])
        mi = self.mat_index(mat)
        off = (self.rng.random() * 4, self.rng.random() * 4)
        def vert(c):
            return self.bm.verts.new(center + ax[0] * (c[0] * hs[0]) + ax[1] * (c[1] * hs[1]) + ax[2] * (c[2] * hs[2]))
        for n in range(3):
            a, b = [i for i in range(3) if i != n]
            if b == longest:
                a, b = b, a
            for sign in (-1, 1):
                corners = []
                for ca, cb in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    c = [0, 0, 0]; c[n] = sign; c[a] = ca; c[b] = cb
                    corners.append(c)
                verts = [vert(c) for c in corners]
                # порядок вершин — чтобы грань смотрела наружу
                nrm = (verts[1].co - verts[0].co).cross(verts[2].co - verts[0].co)
                if nrm.dot(ax[n] * sign) < 0:
                    verts.reverse(); corners.reverse()
                f = self.bm.faces.new(verts); f.material_index = mi
                for loop, c in zip(f.loops, corners):
                    loop[self.uv].uv = (off[1] + c[b] * hs[b] / tile, off[0] + c[a] * hs[a] / tile)

    def finish(self, name):
        me = bpy.data.meshes.new(name)
        bmesh.ops.triangulate(self.bm, faces=self.bm.faces[:])
        self.bm.to_mesh(me); self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def export_glb(ob, name):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True); bpy.context.view_layer.objects.active = ob
    path = os.path.join(OUT, name + ".glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_apply=True)
    print("KP_MODEL_OK", path, len(ob.data.polygons), "треугольников")
    return path


def render_preview(name, target=(0.3, 0, 1.3), dist=13.0):
    """Пробная картинка с того же угла, что камера в игре."""
    sc = bpy.context.scene
    bpy.ops.mesh.primitive_plane_add(size=40)
    ground = bpy.context.object
    gm = bpy.data.materials.new("ground"); gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.13, 0.16, 0.07, 1)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 1
    ground.data.materials.append(gm)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam)
    t = Vector(target)
    cam.location = t + Vector((0.75, -0.48, 0.55)).normalized() * dist
    cam.rotation_euler = (t - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 50; sc.camera = cam
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sc.collection.objects.link(sun)
    sun.data.energy = 3.0; sun.rotation_euler = (math.radians(50), 0, math.radians(120))
    world = bpy.data.worlds.new("w"); sc.world = world; world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.62, 0.72, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.9
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            sc.render.engine = eng; break
        except TypeError:
            pass
    sc.render.resolution_x = 1200; sc.render.resolution_y = 900
    sc.render.filepath = os.path.join(OUT, name + "_preview.png")
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(ground); bpy.data.objects.remove(cam); bpy.data.objects.remove(sun)
    print("KP_PREVIEW_OK", sc.render.filepath)
