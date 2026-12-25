"""
用 Blender 整理一个 GLB,让它适合放进导演台的素材库(v13.36)。Blender 4.2+。

生成式工具出来的模型常常上百万面(素材库上限 50 万)、尺寸归一到 1、原点在中间。这个脚本:
减面到目标数 → 放到实际高度 → 底面落地、水平居中 → 需要时去掉贴图变成白模 → 导出不压缩的 GLB。

  blender --background --factory-startup --python scripts/stage-models/refine.py -- 输入.glb 输出.glb [选项]
    --faces 50000    目标三角面数(默认 5 万;原来就更少则不动)
    --height 0.85    实际高度,米(不给就保持原尺寸)
    --turn 90        绕竖轴转多少度(正面不朝前时用)
    --white          去掉贴图,只留灰色材质
"""
import argparse
import math
import sys

import bpy
from mathutils import Matrix, Vector

ap = argparse.ArgumentParser(prog="refine.py")
ap.add_argument("src")
ap.add_argument("dst")
ap.add_argument("--faces", type=int, default=50_000)
ap.add_argument("--height", type=float)
ap.add_argument("--turn", type=float, default=0)
ap.add_argument("--white", action="store_true")
a = ap.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
if a.faces < 100 or (a.height is not None and a.height <= 0):
    ap.error("--faces 至少 100,--height 要大于 0")

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=a.src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
if not meshes:
    sys.exit("文件里没有网格")


def triangles():
    return sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons)


def bounds():
    pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])


# 脱离父级、把变换烘进网格:之后只剩世界坐标,缩放和落地不会被层级里的旧变换带偏
for o in meshes:
    m = o.matrix_world.copy()
    if o.data.users > 1:
        o.data = o.data.copy()
    o.parent = None
    o.data.transform(m)
    o.matrix_world = Matrix.Identity(4)
for o in list(bpy.context.scene.objects):
    if o.type != "MESH":
        bpy.data.objects.remove(o)
bpy.context.view_layer.update()

before = triangles()
if before > a.faces:
    for o in meshes:
        bpy.context.view_layer.objects.active = o
        mod = o.modifiers.new("decimate", "DECIMATE")
        mod.ratio = a.faces / before
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)

lo, hi = bounds()
k = a.height / (hi.z - lo.z) if a.height and hi.z > lo.z else 1.0
fit = Matrix.Rotation(math.radians(a.turn), 4, "Z") @ Matrix.Scale(k, 4) @ Matrix.Translation((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
for o in meshes:
    o.data.transform(fit)

if a.white:
    mat = bpy.data.materials.new("white")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.78, 0.78, 0.78, 1)
    bsdf.inputs["Roughness"].default_value = 0.85
    for o in meshes:
        o.data.materials.clear()
        o.data.materials.append(mat)

bpy.context.view_layer.update()
lo, hi = bounds()
# 不开 Draco:素材库不收压缩过的
bpy.ops.export_scene.gltf(filepath=a.dst, export_format="GLB", export_yup=True, export_draco_mesh_compression_enable=False, export_animations=False, export_texcoords=not a.white)
print(f"REFINED {before} -> {triangles()} 面,{hi.x - lo.x:.3f} x {hi.y - lo.y:.3f} x {hi.z - lo.z:.3f} 米(宽 深 高)")
