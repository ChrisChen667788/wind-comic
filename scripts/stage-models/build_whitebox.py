"""
导演台自带白模(v13.35)。全部由本脚本从基本体拼出来,不含任何第三方素材,授权范围见仓库根目录的 LICENSE-SCOPE.md。

用法(Blender 4.2+):
  blender --background --factory-startup --python scripts/stage-models/build_whitebox.py -- public/stage-models
之后跑 `npx tsx scripts/stage-models/build-catalog.ts` 重算尺寸 / 面数 / 缩略图。

约定:单位米;底面 z=0;正面朝 −Y(导出 glTF 后即 +Z,规范里的「正面」)。
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

OUT = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
PARTS = []


def _add(bm, bevel=0.0):
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect="EDGES", profile=0.5)
    me = bpy.data.meshes.new("part")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("part", me)
    bpy.context.scene.collection.objects.link(ob)
    PARTS.append(ob)
    return ob


def box(x, y, z, sx, sy, sz, bevel=0.012, rot=(0, 0, 0)):
    """底面中心在 (x, y, z) 的长方体"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    m = Matrix.Translation((x, y, z + sz / 2)) @ Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[0], 4, "X") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Diagonal((sx, sy, sz, 1))
    bm.transform(m)
    return _add(bm, min(bevel, min(sx, sy, sz) * 0.3))


def cyl(x, y, z, r, h, r2=None, seg=20, axis="Z"):
    """底面中心在 (x, y, z);axis 为 X / Y 时以 (x, y, z) 为圆心、沿该轴居中"""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    if axis == "Z":
        m = Matrix.Translation((x, y, z + h / 2))
    else:
        m = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.pi / 2, 4, "Y" if axis == "X" else "X")
    bm.transform(m)
    return _add(bm)


def ball(x, y, z, r, sub=2, squash=1.0):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    bm.transform(Matrix.Translation((x, y, z)) @ Matrix.Diagonal((1, 1, squash, 1)))
    return _add(bm)


def floor(x, y, sx, sy):
    """地面:单面片,略高于 0 —— 有厚度的话人的脚会陷进去"""
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    bm.transform(Matrix.Translation((x, y, 0.005)) @ Matrix.Diagonal((sx, sy, 1, 1)))
    return _add(bm)


def wall_x(x, y, length, h, t, holes=()):
    """沿 X 方向的墙,holes = [(中心 x 偏移, 宽, 底高, 顶高)];挖洞靠分块拼,不做布尔"""
    holes = sorted(holes)
    cur = -length / 2
    for cx, w, lo, hi in holes:
        left = cx - w / 2
        if left > cur:
            box(x + (cur + left) / 2, y, 0, left - cur, t, h, 0)
        if lo > 0:
            box(x + cx, y, 0, w, t, lo, 0)
        if hi < h:
            box(x + cx, y, hi, w, t, h - hi, 0)
        cur = cx + w / 2
    if cur < length / 2:
        box(x + (cur + length / 2) / 2, y, 0, length / 2 - cur, t, h, 0)


def wall_y(x, y, length, h, t, holes=()):
    start = len(PARTS)
    wall_x(0, 0, length, h, t, holes)
    for ob in PARTS[start:]:
        ob.data.transform(Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.pi / 2, 4, "Z"))


# ── 道具 ────────────────────────────────────────────────────────────

def table():
    box(0, 0, 0.71, 1.2, 0.8, 0.04)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box(sx * 0.54, sy * 0.34, 0, 0.06, 0.06, 0.71)
    box(0, 0.34, 0.6, 1.02, 0.03, 0.1)
    box(0, -0.34, 0.6, 1.02, 0.03, 0.1)


def round_table():
    cyl(0, 0, 0.71, 0.55, 0.04, seg=36)
    cyl(0, 0, 0.04, 0.05, 0.67)
    cyl(0, 0, 0, 0.3, 0.04, 0.24, seg=28)


def tea_table():
    box(0, 0, 0.3, 1.2, 0.55, 0.05)
    for sx in (-1, 1):
        box(sx * 0.5, 0, 0, 0.06, 0.45, 0.3)
    box(0, 0, 0.1, 0.94, 0.06, 0.05)


def chair():
    box(0, 0, 0.43, 0.45, 0.45, 0.04)
    for sx in (-1, 1):
        box(sx * 0.195, -0.195, 0, 0.04, 0.04, 0.43)
        box(sx * 0.195, 0.195, 0, 0.04, 0.04, 0.9)
    for z in (0.58, 0.72, 0.84):
        box(0, 0.195, z, 0.35, 0.025, 0.06)


def sofa():
    box(0, 0, 0.08, 2.0, 0.9, 0.22, 0.03)
    for sx in (-1, 1):
        box(sx * 0.9, 0, 0.08, 0.2, 0.9, 0.54, 0.04)
        box(sx * 0.4, -0.06, 0.3, 0.78, 0.74, 0.14, 0.04)
        box(sx * 0.4, 0.3, 0.44, 0.78, 0.18, 0.38, 0.05)
        for sy in (-1, 1):
            cyl(sx * 0.88, sy * 0.36, 0, 0.025, 0.08, seg=10)
    box(0, 0.38, 0.3, 1.62, 0.14, 0.52, 0.04)


def bed():
    box(0, 0, 0.1, 1.6, 2.05, 0.22, 0.02)
    box(0, -0.02, 0.32, 1.54, 1.95, 0.2, 0.05)
    box(0, 1.02, 0, 1.66, 0.07, 1.05, 0.03)
    for sx in (-1, 1):
        box(sx * 0.38, 0.72, 0.52, 0.62, 0.4, 0.12, 0.05)
        for sy in (-1, 1):
            box(sx * 0.72, sy * 0.92, 0, 0.08, 0.08, 0.1)
    box(0, -0.42, 0.5, 1.6, 1.2, 0.06, 0.02)


def cabinet():
    box(0, 0.01, 0.06, 1.0, 0.45, 1.74)
    box(0, 0.02, 0, 0.92, 0.38, 0.06)
    for sx in (-1, 1):
        box(sx * 0.247, -0.225, 0.1, 0.48, 0.025, 1.66, 0.008)
        cyl(sx * 0.04, -0.255, 0.95, 0.012, 0.16, seg=10)


def bookshelf():
    for sx in (-1, 1):
        box(sx * 0.485, 0, 0, 0.03, 0.32, 2.0)
    box(0, 0.15, 0.04, 0.94, 0.015, 1.94, 0)
    for i in range(6):
        box(0, 0, 0.04 + i * 0.386, 0.94, 0.3, 0.03)
    x = -0.44
    for shelf in range(5):
        x = -0.44
        k = 0
        while x < 0.28 + 0.1 * ((shelf * 7) % 3):
            w = 0.03 + 0.012 * ((shelf * 5 + k * 3) % 4)
            h = 0.2 + 0.025 * ((shelf * 3 + k * 5) % 5)
            box(x + w / 2, 0.02, 0.07 + shelf * 0.386, w * 0.92, 0.2, h, 0)
            x += w
            k += 1


def bar_counter():
    box(0, 0.04, 0.08, 2.4, 0.5, 0.96)
    box(0, 0.06, 0, 2.3, 0.4, 0.08)
    box(0, 0, 1.04, 2.5, 0.64, 0.06)
    for i in range(4):
        box(-0.9 + i * 0.6, -0.215, 0.16, 0.5, 0.02, 0.78, 0.006)


def door():
    for sx in (-1, 1):
        box(sx * 0.48, 0, 0, 0.08, 0.14, 2.1)
    box(0, 0, 2.1, 1.04, 0.14, 0.08)
    leaf = [box(0.43, 0, 0.01, 0.86, 0.045, 2.08), box(0.43, -0.028, 0.2, 0.62, 0.02, 0.7, 0.006), box(0.43, -0.028, 1.05, 0.62, 0.02, 0.85, 0.006), cyl(0.78, -0.05, 1.0, 0.018, 0.1, seg=10, axis="Y")]
    m = Matrix.Translation((-0.43, 0.02, 0)) @ Matrix.Rotation(math.radians(38), 4, "Z")
    for ob in leaf:
        ob.data.transform(m)


def window():
    for sx in (-1, 0, 1):
        box(sx * 0.68, 0, 0, 0.06 if sx else 0.045, 0.1, 1.3, 0.008)
    for z in (0, 0.62, 1.25):
        box(0, 0, z, 1.36, 0.1 if z != 0.62 else 0.06, 0.05, 0.008)
    box(0, -0.04, -0.0, 1.5, 0.2, 0.03, 0.008)


def stairs():
    for i in range(10):
        box(0, -1.35 + i * 0.3, 0, 1.4, 0.3, 0.18 * (i + 1), 0.006)


def pillar():
    cyl(0, 0, 0.18, 0.2, 2.62, 0.18, seg=28)
    box(0, 0, 0, 0.54, 0.54, 0.12)
    cyl(0, 0, 0.12, 0.25, 0.06, 0.21, seg=28)
    cyl(0, 0, 2.8, 0.19, 0.08, 0.26, seg=28)
    box(0, 0, 2.88, 0.56, 0.56, 0.12)


def railing():
    box(0, 0, 1.0, 2.0, 0.07, 0.05)
    box(0, 0, 0.12, 2.0, 0.04, 0.04)
    for i in range(2):
        box(-0.97 + i * 1.94, 0, 0, 0.06, 0.06, 1.0)
    for i in range(15):
        cyl(-0.84 + i * 0.12, 0, 0.16, 0.011, 0.84, seg=8)


def bench():
    for i in range(4):
        box(0, -0.2 + i * 0.12, 0.42, 1.6, 0.1, 0.035, 0.008)
    for i in range(3):
        box(0, 0.25 + i * 0.02, 0.56 + i * 0.13, 1.6, 0.03, 0.1, 0.008)
    for sx in (-1, 1):
        box(sx * 0.65, -0.18, 0, 0.05, 0.05, 0.42)
        box(sx * 0.65, 0.22, 0, 0.05, 0.05, 0.9)
        box(sx * 0.65, 0.02, 0.36, 0.05, 0.44, 0.05)


def street_lamp():
    cyl(0, 0, 0, 0.16, 0.3, 0.1, seg=16)
    cyl(0, 0, 0.3, 0.055, 3.5, 0.04, seg=14)
    cyl(0, -0.36, 3.72, 0.025, 0.74, seg=10, axis="Y")
    cyl(0, -0.72, 3.5, 0.16, 0.2, 0.06, seg=18)
    ball(0, -0.72, 3.5, 0.11, 2)
    ball(0, 0, 3.82, 0.07, 2)


def tree():
    cyl(0, 0, 0, 0.17, 2.0, 0.1, seg=12)
    for a, tilt in ((0.4, 34), (2.5, 38), (4.6, 30)):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.07, radius2=0.035, depth=1.1)
        bm.transform(Matrix.Translation((0, 0, 1.8)) @ Matrix.Rotation(a, 4, "Z") @ Matrix.Rotation(math.radians(tilt), 4, "X") @ Matrix.Translation((0, 0, 0.55)))
        _add(bm)
    for x, y, z, r in ((0, 0, 3.5, 0.95), (0.7, 0.1, 2.95, 0.68), (-0.65, 0.25, 3.0, 0.72), (0.05, -0.65, 2.9, 0.66), (0.1, 0.6, 3.1, 0.66), (0.35, -0.2, 4.05, 0.55)):
        ball(x, y, z, r, 2, 0.86)


def car():
    # 侧面轮廓沿 X 拉伸;车头朝 −Y
    prof = [(-2.2, 0.32), (-2.2, 0.62), (-2.05, 0.78), (-1.15, 0.92), (-0.45, 1.42), (0.95, 1.45), (1.65, 0.98), (2.15, 0.94), (2.2, 0.6), (2.2, 0.32)]
    bm = bmesh.new()
    rows = []
    for x, inset in ((-0.9, 0), (0.9, 0)):
        rows.append([bm.verts.new((x * (0.8 if z > 1.2 else 1), y, z)) for y, z in prof])
    n = len(prof)
    for i in range(n):
        bm.faces.new((rows[0][i], rows[0][(i + 1) % n], rows[1][(i + 1) % n], rows[1][i]))
    bm.faces.new(rows[0][::-1])
    bm.faces.new(rows[1])
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    _add(bm, 0.035)
    for sx in (-1, 1):
        for y in (-1.38, 1.36):
            cyl(sx * 0.8, y, 0.32, 0.32, 0.22, seg=24, axis="X")
            cyl(sx * 0.9, y, 0.32, 0.18, 0.06, seg=16, axis="X")
        box(sx * 0.62, -2.18, 0.6, 0.34, 0.08, 0.12)
        box(sx * 0.65, 2.17, 0.68, 0.3, 0.06, 0.12)
        box(sx * 0.98, -0.62, 0.95, 0.16, 0.1, 0.1, 0.02)


def folding_screen():
    w = 0.46
    x, y = -0.9, 0.0
    for i in range(4):
        a = math.radians(14 if i % 2 else -14)
        cx, cy = x + math.cos(a) * w / 2, y + math.sin(a) * w / 2
        for dz, h, sx in ((0.08, 0.05, w), (1.75, 0.05, w), (1.2, 0.03, w), (0.5, 0.03, w)):
            box(cx, cy, dz, sx * 0.98, 0.03, h, 0.004, (0, 0, a))
        for s in (-1, 1):
            box(cx + math.cos(a) * s * (w / 2 - 0.02), cy + math.sin(a) * s * (w / 2 - 0.02), 0, 0.035, 0.035, 1.82, 0.004, (0, 0, a))
        box(cx, cy, 0.1, w * 0.92, 0.008, 1.68, 0, (0, 0, a))
        x += math.cos(a) * w
        y += math.sin(a) * w


def crate():
    box(0, 0, 0.02, 0.56, 0.56, 0.56, 0)
    for z in (0, 0.54):
        for s in (-1, 1):
            box(0, s * 0.285, z, 0.62, 0.04, 0.06, 0.005)
            box(s * 0.285, 0, z, 0.04, 0.53, 0.06, 0.005)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box(sx * 0.285, sy * 0.285, 0.06, 0.05, 0.05, 0.48, 0.005)
    d = math.atan2(0.48, 0.5)
    for sy in (-1, 1):
        box(0, sy * 0.285, 0.27, 0.68, 0.025, 0.06, 0.004, (0, d, 0))


# ── 场景(正面敞开,机位从那一侧拍进来)────────────────────────────────

def room():
    w, d, h, t = 7.0, 9.0, 3.0, 0.12
    floor(0, 0, w, d)
    wall_x(0, d / 2 - t / 2, w, h, t, [(1.9, 0.95, 0, 2.1), (-1.5, 1.8, 0.9, 2.3)])
    wall_y(-w / 2 + t / 2, -t / 2, d - t, h, t, [(0.6, 1.8, 0.9, 2.3)])
    wall_y(w / 2 - t / 2, -t / 2, d - t, h, t)
    box(0, d / 2 - t - 0.01, 0, w - 2 * t, 0.02, 0.1, 0)


def corridor():
    w, d, h, t = 2.4, 13.0, 2.8, 0.12
    floor(0, 0, w, d)
    doors = [(-4.2, 0.95, 0, 2.1), (-0.6, 0.95, 0, 2.1), (3.0, 0.95, 0, 2.1)]
    wall_y(-w / 2 + t / 2, 0, d, h, t, doors)
    wall_y(w / 2 - t / 2, 0, d, h, t, [(-2.4, 0.95, 0, 2.1), (1.2, 0.95, 0, 2.1), (4.8, 0.95, 0, 2.1)])
    wall_x(0, d / 2 - t / 2, w - 2 * t, h, t, [(0, 1.1, 0.9, 2.2)])
    for y in (-4.8, -1.6, 1.6, 4.8):
        box(0, y, h - 0.12, w, 0.12, 0.12, 0)


def alley():
    floor(0, 0, 5.0, 20.0)
    for side in (-1, 1):
        y = -10.0
        for k, (dep, h, off) in enumerate(((4.2, 5.2, 0), (5.0, 6.6, 0.25), (3.6, 4.6, 0.05), (4.4, 7.2, 0.3), (2.8, 5.6, 0.1)) if side < 0 else ((3.4, 6.2, 0.2), (4.6, 4.8, 0), (4.4, 7.0, 0.28), (4.0, 5.4, 0.08), (3.6, 6.4, 0.2))):
            x = side * (2.5 + off + 0.6)
            box(x, y + dep / 2, 0, 1.2, dep - 0.04, h, 0)
            face = x - side * 0.6
            box(face - side * 0.05, y + dep * 0.32, 0, 0.1, 1.0, 2.2, 0)
            for fl in range(1, int(h // 2.3) + 1):
                for q in (0.28, 0.72):
                    box(face - side * 0.04, y + dep * q, fl * 2.3 + 0.5 if fl * 2.3 + 1.7 < h else h - 1.5, 0.08, 0.9, 1.1, 0)
            box(face - side * 0.3, y + dep * 0.32, 2.4, 0.6, 1.7, 0.08, 0)
            box(x, y + dep / 2, h, 1.36, dep + 0.02, 0.12, 0)
            y += dep


def rooftop():
    w, d = 12.0, 12.0
    floor(0, 0, w, d)
    box(0, d / 2 - 0.1, 0, w, 0.2, 1.05, 0)
    for s in (-1, 1):
        box(s * (w / 2 - 0.1), 0, 0, 0.2, d - 0.4, 1.05, 0)
        box(s * (w / 2 - 0.1), 0, 1.05, 0.28, d - 0.4, 0.06, 0)
    box(0, d / 2 - 0.1, 1.05, w, 0.28, 0.06, 0)
    box(-3.8, 3.9, 0, 2.6, 2.8, 2.6, 0)
    box(-3.8, 3.8, 2.6, 2.9, 3.1, 0.14, 0)
    box(-3.8, 2.47, 0, 1.0, 0.08, 2.1, 0)
    box(3.6, 4.0, 0, 1.6, 1.0, 0.9, 0)
    cyl(3.6, 4.0, 0.9, 0.36, 0.08, seg=20)
    for i in range(2):
        cyl(0.6 + i * 1.0, 4.9, 0, 0.12, 1.3, seg=14)
        cyl(0.6 + i * 1.0, 4.9, 1.3, 0.2, 0.12, 0.05, seg=14)


MODELS = {
    "table": table, "round-table": round_table, "tea-table": tea_table, "chair": chair, "sofa": sofa, "bed": bed,
    "cabinet": cabinet, "bookshelf": bookshelf, "bar-counter": bar_counter, "door": door, "window": window,
    "stairs": stairs, "pillar": pillar, "railing": railing, "bench": bench, "street-lamp": street_lamp,
    "tree": tree, "car": car, "folding-screen": folding_screen, "crate": crate,
    "room": room, "corridor": corridor, "alley": alley, "rooftop": rooftop,
}


def build(name, fn):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    PARTS.clear()
    fn()
    mat = bpy.data.materials.new("white")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.78, 0.78, 0.78, 1)
    bsdf.inputs["Roughness"].default_value = 0.85
    for ob in PARTS:
        ob.data.materials.append(mat)
    ctx = bpy.context
    for ob in PARTS:
        ob.select_set(True)
    ctx.view_layer.objects.active = PARTS[0]
    bpy.ops.object.join()
    ob = ctx.view_layer.objects.active
    ob.name = ob.data.name = name
    low = min((ob.matrix_world @ Vector(c)).z for c in ob.bound_box)
    ob.data.transform(Matrix.Translation((0, 0, -low)))
    path = os.path.join(OUT, name + ".glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=False, export_animations=False)
    print("BUILT", name, len(ob.data.polygons), os.path.getsize(path))


os.makedirs(OUT, exist_ok=True)
for n, f in MODELS.items():
    build(n, f)
