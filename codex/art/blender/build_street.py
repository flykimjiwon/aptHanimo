"""도로변 부품(주차된 차, 신호등, 가게 앞 소품)을 Blender(bpy)로 굽는다.

실행:  python build_street.py <out.glb> <report.json> [미리보기.png]
- 모든 부품은 원점 기준, Blender -Y 가 앞(glTF +Z).
- 재질 이름이 곧 색 칸 이름이다. paint 는 차마다 다른 색을 입힌다.
- 이름이 _far 로 끝나는 부품은 멀리서 볼 때 쓰는 가벼운 모양이다.
- 이름이 _tiny 로 끝나는 부품은 큰 단지 전체가 보일 때(차가 몇 화소) 쓰는 상자 모양이다.
- 특정 차종이나 상표를 본뜨지 않은 일반적인 모양이다. 실측 자료가 아니다.
"""
import json
import math
import sys

import bpy  # bmesh 보다 먼저 불러와야 한다
import bmesh
import numpy as np
from mathutils import Matrix, Vector

ARGS = sys.argv[1:]
OUT, REPORT = ARGS[0], ARGS[1]
SHOT = ARGS[2] if len(ARGS) > 2 else None
SLOTS = {
    "paint": (0.75, 0.77, 0.78), "glass": (0.03, 0.05, 0.06), "dark": (0.03, 0.03, 0.035),
    "metal": (0.55, 0.57, 0.58), "lamp": (0.95, 0.95, 0.9), "tail": (0.6, 0.02, 0.02),
    "plate": (0.92, 0.92, 0.9), "lens_red": (0.9, 0.05, 0.03),
    "lens_amber": (0.2, 0.12, 0.03), "lens_green": (0.05, 0.75, 0.35), "lens_arrow": (0.03, 0.14, 0.08),
    "yellow": (0.95, 0.65, 0.05), "apple": (0.7, 0.06, 0.05), "wood": (0.45, 0.28, 0.14), "board": (0.12, 0.2, 0.18),
    "fruit": (0.85, 0.35, 0.08), "leafy": (0.2, 0.45, 0.12),
}
bpy.ops.wm.read_factory_settings(use_empty=True)
MATS = {}
for slot, rgb in SLOTS.items():
    m = bpy.data.materials.new(slot)
    m.use_nodes = True
    node = m.node_tree.nodes.get("Principled BSDF")
    node.inputs["Base Color"].default_value = (*rgb, 1)
    node.inputs["Roughness"].default_value = 0.12 if slot == "glass" else 0.35 if slot == "paint" else 0.6
    MATS[slot] = m
ORDER = list(SLOTS)
REPORT_ROWS = {}


def curve(points):
    xs, zs = zip(*points)
    return lambda y: float(np.interp(y, xs, zs))


def tag(bm, verts, slot):
    index = ORDER.index(slot)
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = index


def box(bm, slot, c, s, rx=0.0, bevel=0.0):
    r = bmesh.ops.create_cube(bm, size=1.0)
    vs = r["verts"]
    bmesh.ops.scale(bm, vec=Vector(s), verts=vs)
    if bevel:
        edges = list({e for v in vs for e in v.link_edges})
        out = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect="EDGES", profile=0.5)
        vs = list({v for f in out["faces"] for v in f.verts} | {v for v in vs if v.is_valid})
    if rx:
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(rx, 3, "X"), verts=vs)
    bmesh.ops.translate(bm, vec=Vector(c), verts=vs)
    tag(bm, vs, slot)


def tube(bm, slot, c, r, h, axis="Z", seg=10, r2=None):
    out = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    vs = out["verts"]
    if axis != "Z":
        turn = Matrix.Rotation(math.pi / 2, 3, "Y" if axis == "X" else "X")
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=turn, verts=vs)
    bmesh.ops.translate(bm, vec=Vector(c), verts=vs)
    tag(bm, vs, slot)


def lid(bm, slot, c, s, top=True):
    """바닥 없는 상자. top 을 끄면 옆면만 남는다. 위에서만 보는 아주 먼 모양에 쓴다."""
    out = bmesh.ops.create_cube(bm, size=1.0)
    vs = out["verts"]
    faces = {f for v in vs for f in v.link_faces}
    drop = [f for f in faces if f.normal.z < -0.5 or (not top and f.normal.z > 0.5)]
    bmesh.ops.delete(bm, geom=drop, context="FACES_ONLY")
    bmesh.ops.scale(bm, vec=Vector(s), verts=vs)
    bmesh.ops.translate(bm, vec=Vector(c), verts=vs)
    tag(bm, vs, slot)


def tiny_car(length, width, belt, top, cabin):
    """차체 상자, 유리 띠, 지붕. cabin 은 유리가 시작하고 끝나는 y."""
    bm = bmesh.new()
    lid(bm, "paint", (0, 0, (0.2 + belt) / 2), (width, length, belt - 0.2))
    y, deep, wide = (cabin[0] + cabin[1]) / 2, (cabin[1] - cabin[0]) * 0.86, width * 0.86
    lid(bm, "glass", (0, y, (belt + top) / 2), (wide, deep, top - belt), top=False)
    lid(bm, "paint", (0, y, top - 0.02), (wide, deep, 0.04))
    return bm


def to_object(name, bm, smooth=None, tidy=True):
    if tidy:
        bmesh.ops.dissolve_degenerate(bm, dist=2e-4, edges=bm.edges[:])
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    flat = [f for f in bm.faces if f.calc_area() < 1e-8]
    if tidy and flat:
        bmesh.ops.delete(bm, geom=flat, context="FACES_ONLY")
    # 쓰지 않는 재질 칸은 빼야 빈 조각이 나가지 않는다.
    used = sorted({f.material_index for f in bm.faces}) if tidy else list(range(len(ORDER)))
    for f in bm.faces:
        f.material_index = used.index(f.material_index)
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for index in used:
        me.materials.append(MATS[ORDER[index]])
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if smooth:
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(smooth))
    if not tidy:
        return ob
    co = np.array([v.co for v in me.vertices])
    REPORT_ROWS[name] = {
        "triangles": len(me.polygons),
        "zero_area_faces": sum(p.area < 1e-8 for p in me.polygons),
        "size": [round(float(v), 2) for v in co.max(0) - co.min(0)],
        "materials": [s.material.name for s in ob.material_slots],
    }
    return ob


# ───────── 차 ─────────
# 앞(-y)에서 뒤(+y)로 단면을 이어 차체를 만든다. 문 틈과 창 기둥은 좁은 단면으로 넣는다.
class Car:
    def __init__(self, name, length, width, top, belt, plan, roof, glass, pillars, seams, wheels, radius, bottom=0.21):
        self.name, self.length, self.width = name, length, width
        self.top, self.belt, self.plan, self.roof = curve(top), curve(belt), curve(plan), curve(roof)
        # (앞유리 시작, 끝, 뒷유리 시작, 끝), 옆창 구간
        self.glass, self.pillars, self.seams = glass, pillars, seams
        self.wheels, self.radius, self.bottom = wheels, radius, bottom
        self.keys = sorted({y for y, _ in top} | {y for y, _ in belt} | {y for y, _ in plan} | set(glass[:4]) | set(glass[4:6]))


def ring(car, y):
    w = car.plan(y) * car.width / 2
    top, belt = car.top(y), min(car.belt(y), car.top(y) - 0.012)
    rise = max(0.0, min(1.0, (top - belt) / 0.36))
    rw = car.roof(y) * car.width / 2
    ends = min(1.0, (car.length / 2 - abs(y)) / 0.3)
    low = car.bottom + 0.12 * (1 - ends) ** 2
    shoulder = belt - 0.13
    x6 = (w - 0.09) * (1 - rise) + (rw + 0.05) * rise
    x7 = (w - 0.26) * (1 - rise) + (rw - 0.05) * rise
    return [
        (0.0, low), (w - 0.13, low), (w - 0.03, low + 0.09), (w, low + (shoulder - low) * 0.5),
        (w - 0.012, shoulder), (w - 0.05, belt), (x6, belt + (top - belt) * 0.88), (x7, top - 0.016 * (0.4 + rise)), (0.0, top),
    ]


def shell(car, stations, detail):
    bm = bmesh.new()
    rows = []
    for y in stations:
        half = ring(car, y)
        right = [bm.verts.new((x, y, z)) for x, z in half]
        left = [right[0], *[bm.verts.new((-x, y, z)) for x, z in half[1:-1]], right[-1]]
        rows.append((right, left))
    g0, g1, g2, g3, s0, s1 = car.glass
    thin = [s for s in car.seams] if detail else []
    for i in range(1, len(rows)):
        y = (stations[i - 1] + stations[i]) / 2
        seam = any(abs(y - s) < 0.006 for s in thin)
        pillar = any(a < y < b for a, b in car.pillars)
        high = car.top(y) - car.belt(y)
        for side in (0, 1):
            a, b = rows[i - 1][side], rows[i][side]
            for j in range(8):
                quad = [a[j], b[j], b[j + 1], a[j + 1]]
                quad = [v for n, v in enumerate(quad) if v not in quad[:n]]
                if side:
                    quad.reverse()
                slot = "paint"
                if j == 0 or j == 1 and detail:
                    slot = "dark"
                elif j == 5 and s0 < y < s1 and high > 0.2:
                    slot = "dark" if pillar else "glass"
                elif j == 7 and (g0 < y < g1 or g2 < y < g3):
                    slot = "glass"
                elif seam and 2 <= j <= 4:
                    slot = "dark"
                elif detail and j == 3 and y > car.length / 2 - 0.16:
                    slot = "tail"
                f = bm.faces.new(quad)
                f.material_index = ORDER.index(slot)
    for (right, left), flip in ((rows[0], True), (rows[-1], False)):
        for j in range(8):
            quad = [right[j], right[j + 1], left[j + 1], left[j]]
            quad = [v for n, v in enumerate(quad) if v not in quad[:n]]
            if len(quad) < 3:
                continue
            if flip:
                quad.reverse()
            f = bm.faces.new(quad)
            f.material_index = ORDER.index("dark" if j < 2 else "paint")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm


def wheel(bm, x, y, r):
    side = 1 if x > 0 else -1
    tube(bm, "dark", (x, y, r), r, 0.2, "X", 18)
    face = x + side * 0.101
    tube(bm, "dark", (face, y, r), r * 0.68, 0.012, "X", 14)
    tube(bm, "metal", (face + side * 0.01, y, r), r * 0.16, 0.02, "X", 8)
    for k in range(5):
        a = k * math.tau / 5
        out = bmesh.ops.create_cube(bm, size=1.0)
        vs = out["verts"]
        bmesh.ops.scale(bm, vec=(0.014, r * 0.19, r * 0.56), verts=vs)
        bmesh.ops.translate(bm, vec=(0, 0, r * 0.38), verts=vs)
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(a, 3, "X"), verts=vs)
        bmesh.ops.translate(bm, vec=(face + side * 0.01, y, r), verts=vs)
        tag(bm, vs, "metal")


def cut_arches(ob, car):
    tools = bmesh.new()
    for y in car.wheels:
        for side in (-1, 1):
            out = bmesh.ops.create_cone(tools, cap_ends=True, segments=20, radius1=car.radius + 0.055, radius2=car.radius + 0.055, depth=0.6)
            bmesh.ops.rotate(tools, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "Y"), verts=out["verts"])
            bmesh.ops.translate(tools, vec=(side * (car.width / 2 + 0.04), y, car.radius), verts=out["verts"])
    me = bpy.data.meshes.new("tools")
    tools.to_mesh(me)
    tools.free()
    cutter = bpy.data.objects.new("tools", me)
    bpy.context.scene.collection.objects.link(cutter)
    mod = ob.modifiers.new("arches", "BOOLEAN")
    mod.operation, mod.object, mod.solver = "DIFFERENCE", cutter, "EXACT"
    cut = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bm = bmesh.new()
    bm.from_mesh(cut)
    dark = ORDER.index("dark")
    for f in bm.faces:
        c = f.calc_center_median()
        for y in car.wheels:
            near = math.hypot(c.y - y, c.z - car.radius) < car.radius + 0.05
            if near and abs(c.x) < car.width / 2 - 0.2:
                f.material_index = dark
            if abs(math.hypot(c.y - y, c.z - car.radius) - car.radius - 0.052) < 0.02 and abs(f.normal.x) < 0.3:
                f.material_index = dark
    bpy.data.objects.remove(cutter)
    bpy.data.objects.remove(ob)
    return bm


def build_car(car, dress):
    half = car.length / 2
    base = sorted({round(y, 4) for y in car.keys} | {-half, half})
    fine = set(base) | {-half + 0.05, -half + 0.2, half - 0.05, half - 0.16}
    for s in car.seams:
        fine |= {s - 0.005, s + 0.005}
    for a, b in car.pillars:
        fine |= {a, b}
    # 긴 구간은 나눠서 곡면이 꺾여 보이지 않게 한다.
    stations = []
    for y in sorted(round(v, 4) for v in fine if -half <= v <= half):
        if stations and y - stations[-1] > 0.55:
            stations.append((stations[-1] + y) / 2)
        if not stations or y - stations[-1] > 0.004:
            stations.append(y)
    ob = to_object("shell", shell(car, stations, True), tidy=False)
    bm = cut_arches(ob, car)
    x = car.width / 2 - 0.115
    for y in car.wheels:
        for side in (-1, 1):
            wheel(bm, side * x, y, car.radius)
    nose, tail = -half, half
    for side in (-1, 1):
        mirror = car.glass[4] + 0.12
        w = car.plan(mirror) * car.width / 2
        box(bm, "paint", (side * (w + 0.03), mirror, car.belt(mirror) + 0.04), (0.27, 0.09, 0.13), bevel=0.03)
    dress(bm, car, nose, tail)
    to_object(car.name, bm, 32)
    # 먼 모양: 단면 여덟 개, 바퀴 자리에는 어두운 띠
    far_stations = [-half, -half + 0.2, *car.glass[:4], half - 0.16, half]
    far = shell(car, sorted(set(far_stations)), False)
    for y in car.wheels:
        box(far, "dark", (0, y, car.radius), (car.width + 0.01, car.radius * 1.9, car.radius * 1.7))
    to_object(f"{car.name}_far", far)
    to_object(f"{car.name}_tiny", tiny_car(car.length, car.width, car.belt(0), car.top(0.3), (car.glass[0], car.glass[3])))


def face_parts(bm, car, nose, tail, grille=0.62, boot=0.78):
    low = car.bottom + 0.12
    box(bm, "dark", (0, nose - 0.004, low + 0.12), (car.width * 0.62, 0.03, 0.14), bevel=0.01)
    box(bm, "dark", (0, nose - 0.002, grille), (car.width * 0.44, 0.03, 0.09), bevel=0.01)
    for side in (-1, 1):
        y = nose + 0.075
        w = car.plan(y) * car.width / 2
        box(bm, "dark", (side * (w - 0.27), y - 0.025, grille + 0.012), (0.34, 0.12, 0.12), bevel=0.02)
        box(bm, "lamp", (side * (w - 0.27), y - 0.075, grille + 0.012), (0.27, 0.03, 0.065), bevel=0.01)
    box(bm, "plate", (0, nose - 0.02, low + 0.1), (0.52, 0.012, 0.11))
    box(bm, "plate", (0, tail + 0.012, boot), (0.52, 0.012, 0.11))
    box(bm, "dark", (0, tail - 0.004, low + 0.07), (car.width * 0.7, 0.03, 0.12), bevel=0.01)
    for s in car.seams[:-1] if len(car.seams) > 1 else []:
        for side in (-1, 1):
            w = car.plan(s) * car.width / 2
            box(bm, "metal", (side * (w - 0.004), s - 0.14, car.belt(s) - 0.17), (0.03, 0.17, 0.025))


SEDAN = Car(
    "sedan", 4.72, 1.84,
    top=[(-2.36, 0.62), (-2.2, 0.72), (-1.6, 0.84), (-0.98, 0.95), (-0.3, 1.33), (-0.05, 1.42), (0.5, 1.45), (1.0, 1.39), (1.3, 1.28), (1.85, 1.06), (2.2, 1.03), (2.36, 0.94)],
    belt=[(-2.36, 0.58), (-2.2, 0.69), (-1.6, 0.8), (-0.98, 0.9), (0.8, 0.95), (1.85, 0.99), (2.2, 0.98), (2.36, 0.9)],
    plan=[(-2.36, 0.72), (-2.3, 0.82), (-2.1, 0.92), (-1.6, 0.98), (-0.9, 1), (1.4, 1), (2.0, 0.96), (2.25, 0.9), (2.36, 0.8)],
    roof=[(-0.98, 0.8), (-0.3, 0.7), (0.4, 0.69), (1.0, 0.67), (1.85, 0.74)],
    glass=(-0.98, -0.2, 1.15, 1.82, -0.62, 1.42),
    pillars=[(0.33, 0.41), (1.02, 1.05)], seams=[-0.75, 0.37, 1.25], wheels=(-1.42, 1.38), radius=0.325)
COMPACT = Car(
    "compact", 3.6, 1.6,
    top=[(-1.8, 0.66), (-1.68, 0.78), (-1.3, 0.9), (-0.92, 0.99), (-0.35, 1.38), (-0.1, 1.48), (0.5, 1.5), (1.2, 1.46), (1.45, 1.38), (1.68, 1.02), (1.8, 0.92)],
    belt=[(-1.8, 0.62), (-1.68, 0.74), (-1.3, 0.85), (-0.92, 0.93), (0.6, 0.97), (1.45, 1.01), (1.68, 0.96), (1.8, 0.86)],
    plan=[(-1.8, 0.74), (-1.74, 0.84), (-1.55, 0.94), (-1.2, 0.99), (-0.7, 1), (1.2, 1), (1.6, 0.96), (1.74, 0.9), (1.8, 0.82)],
    roof=[(-0.92, 0.82), (-0.35, 0.75), (0.4, 0.75), (1.2, 0.73), (1.68, 0.78)],
    glass=(-0.92, -0.2, 1.4, 1.67, -0.6, 1.36),
    pillars=[(0.28, 0.35), (0.98, 1.05)], seams=[-0.68, 0.31, 1.02], wheels=(-1.17, 1.15), radius=0.29)
SUV = Car(
    "suv", 4.66, 1.88,
    top=[(-2.33, 0.76), (-2.2, 0.9), (-1.7, 1.02), (-1.1, 1.1), (-0.5, 1.5), (-0.25, 1.61), (0.5, 1.66), (1.5, 1.61), (1.9, 1.52), (2.16, 1.12), (2.33, 1.0)],
    belt=[(-2.33, 0.72), (-2.2, 0.86), (-1.7, 0.97), (-1.1, 1.04), (0.8, 1.09), (1.9, 1.14), (2.16, 1.06), (2.33, 0.94)],
    plan=[(-2.33, 0.76), (-2.26, 0.86), (-2.05, 0.95), (-1.6, 0.99), (-0.9, 1), (1.6, 1), (2.1, 0.96), (2.25, 0.91), (2.33, 0.84)],
    roof=[(-1.1, 0.82), (-0.5, 0.74), (0.4, 0.73), (1.6, 0.71), (2.16, 0.78)],
    glass=(-1.1, -0.35, 1.8, 2.13, -0.76, 1.82),
    pillars=[(0.24, 0.32), (1.12, 1.2)], seams=[-0.86, 0.28, 1.2], wheels=(-1.38, 1.36), radius=0.36, bottom=0.27)
VAN = Car(
    "van", 5.1, 1.92,
    top=[(-2.55, 0.9), (-2.45, 1.06), (-2.05, 1.18), (-1.45, 1.74), (-1.2, 1.9), (-0.4, 1.94), (2.2, 1.92), (2.44, 1.84), (2.55, 1.6)],
    belt=[(-2.55, 0.84), (-2.45, 1.0), (-2.05, 1.1), (0.0, 1.14), (2.3, 1.14), (2.55, 1.1)],
    plan=[(-2.55, 0.8), (-2.48, 0.89), (-2.3, 0.96), (-1.9, 1), (2.3, 1), (2.46, 0.97), (2.55, 0.92)],
    roof=[(-2.05, 0.86), (-1.45, 0.82), (0.4, 0.82), (2.3, 0.81), (2.55, 0.84)],
    glass=(-2.05, -1.28, 2.45, 2.549, -1.72, 2.3),
    pillars=[(-0.72, -0.62), (0.52, 0.62), (1.62, 1.72)], seams=[-1.6, -0.67, 0.57], wheels=(-1.62, 1.5), radius=0.34, bottom=0.25)


def sedan_dress(bm, car, nose, tail):
    face_parts(bm, car, nose, tail)


def compact_dress(bm, car, nose, tail):
    face_parts(bm, car, nose, tail, 0.66, 0.74)


def suv_dress(bm, car, nose, tail):
    face_parts(bm, car, nose, tail, 0.78, 0.84)
    for side in (-1, 1):
        box(bm, "metal", (side * 0.6, 0.55, 1.685), (0.035, 2.0, 0.035))


def van_dress(bm, car, nose, tail):
    face_parts(bm, car, nose, tail, 0.86, 0.8)


for car, dress in ((SEDAN, sedan_dress), (COMPACT, compact_dress), (SUV, suv_dress), (VAN, van_dress)):
    build_car(car, dress)


# 1톤 화물차: 앞의 짧은 운전석과 뒤의 낮은 적재함
def truck(far):
    bm = bmesh.new()
    cab = Car(
        "cab", 1.62, 1.72,
        top=[(-0.81, 1.0), (-0.76, 1.2), (-0.3, 1.86), (-0.1, 1.95), (0.72, 1.96), (0.81, 1.9)],
        belt=[(-0.81, 0.95), (-0.76, 1.12), (0.81, 1.16)],
        plan=[(-0.81, 0.86), (-0.72, 0.95), (-0.5, 1), (0.74, 1), (0.81, 0.97)],
        roof=[(-0.76, 0.88), (-0.3, 0.84), (0.81, 0.84)],
        glass=(-0.76, -0.17, 5, 6, -0.45, 0.6), pillars=[], seams=[-0.5, 0.62], wheels=(), radius=0.32, bottom=0.34)
    ys = [-0.81, -0.76, -0.61, -0.505, -0.495, -0.3, -0.17, -0.1, 0.25, 0.615, 0.625, 0.81]
    part = shell(cab, [-0.81, -0.76, -0.17, 0.81] if far else ys, not far)
    bmesh.ops.translate(part, vec=(0, -1.72, 0), verts=part.verts[:])
    me = bpy.data.meshes.new("part")
    part.to_mesh(me)
    part.free()
    bm.from_mesh(me)
    box(bm, "dark", (0, 0.45, 0.58), (0.9, 4.0, 0.16))
    box(bm, "paint", (0, 0.86, 0.8), (1.74, 3.3, 0.07))
    for side in (-1, 1):
        box(bm, "paint", (side * 0.86, 0.86, 1.0), (0.04, 3.3, 0.36))
    for y in (-0.78, 2.5):
        box(bm, "paint", (0, y, 1.0), (1.7, 0.04, 0.36))
    if far:
        for y in (-1.5, 1.45):
            box(bm, "dark", (0, y, 0.32), (1.7, 0.62, 0.6))
    else:
        for y in (-1.5, 1.45):
            for side in (-1, 1):
                wheel(bm, side * 0.74, y, 0.32)
        for side in (-1, 1):
            box(bm, "dark", (side * 0.98, -2.2, 1.45), (0.1, 0.08, 0.3), bevel=0.02)
            box(bm, "tail", (side * 0.72, 2.525, 0.72), (0.2, 0.03, 0.12))
            for k in range(3):
                box(bm, "metal", (side * 0.885, -0.2 + k * 1.05, 1.0), (0.015, 0.04, 0.34))
            box(bm, "lamp", (side * 0.6, -2.535, 0.72), (0.3, 0.03, 0.16), bevel=0.01)
        box(bm, "dark", (0, -2.53, 0.55), (1.4, 0.05, 0.14), bevel=0.01)
        box(bm, "plate", (0, -2.56, 0.55), (0.52, 0.012, 0.11))
        box(bm, "plate", (0, 2.535, 0.62), (0.44, 0.012, 0.2))
        for x in (-0.5, 0, 0.5):
            box(bm, "metal", (x, -0.74, 1.4), (0.03, 0.03, 0.5))
        box(bm, "metal", (0, -0.74, 1.66), (1.6, 0.03, 0.03))
    to_object("truck_far" if far else "truck", bm, None if far else 32)


truck(False)
truck(True)


def truck_tiny():
    bm = bmesh.new()
    lid(bm, "paint", (0, 0.86, 0.72), (1.74, 3.3, 0.94))
    lid(bm, "paint", (0, -1.72, 0.76), (1.72, 1.62, 1.02))
    lid(bm, "glass", (0, -1.66, 1.58), (1.5, 1.3, 0.62), top=False)
    lid(bm, "paint", (0, -1.66, 1.9), (1.5, 1.3, 0.04))
    to_object("truck_tiny", bm)


truck_tiny()


# ───────── 신호등 ─────────
def walk_signal():
    bm = bmesh.new()
    tube(bm, "metal", (0, 0, 1.6), 0.055, 3.2, seg=8)
    tube(bm, "metal", (0, 0, 0.05), 0.12, 0.1, seg=8)
    box(bm, "dark", (0, -0.12, 2.78), (0.36, 0.2, 0.74), bevel=0.02)
    for z, slot in ((2.95, "lens_red"), (2.61, "lens_green")):
        box(bm, slot, (0, -0.226, z), (0.25, 0.014, 0.25))
        box(bm, "dark", (0, -0.29, z + 0.155), (0.31, 0.15, 0.02))
    box(bm, "yellow", (0, -0.08, 1.1), (0.14, 0.1, 0.24), bevel=0.02)
    to_object("walk_signal", bm, 40)


def road_signal():
    bm = bmesh.new()
    tube(bm, "metal", (0, 0, 3.3), 0.11, 6.6, seg=10, r2=0.08)
    tube(bm, "metal", (0, 0, 0.09), 0.2, 0.18, seg=10)
    # 앞(-y)에서 오는 차가 본다. 팔은 도로 쪽(-x)으로 뻗는다.
    tube(bm, "metal", (-2.3, 0, 6.2), 0.055, 4.6, "X", 8)
    box(bm, "dark", (-3.6, -0.14, 6.2), (1.5, 0.2, 0.42), bevel=0.02)
    for x, slot in ((-4.13, "lens_red"), (-3.78, "lens_amber"), (-3.43, "lens_arrow"), (-3.08, "lens_green")):
        tube(bm, slot, (x, -0.246, 6.2), 0.145, 0.014, "Y", 14)
        box(bm, "dark", (x, -0.33, 6.36), (0.3, 0.18, 0.02))
    to_object("road_signal", bm, 40)


walk_signal()
road_signal()


# ───────── 가게 앞 ─────────
def sign_board():
    bm = bmesh.new()
    for turn in (0.16, -0.16):
        box(bm, "wood", (0, math.sin(turn) * -0.55, 0.52), (0.6, 0.03, 1.04), rx=turn)
        box(bm, "board", (0, math.sin(turn) * -0.55 + (-0.02 if turn > 0 else 0.02), 0.54), (0.5, 0.02, 0.86), rx=turn)
    to_object("sign_board", bm)


def cafe_table():
    bm = bmesh.new()
    tube(bm, "wood", (0, 0, 0.73), 0.33, 0.035, seg=16)
    tube(bm, "metal", (0, 0, 0.36), 0.028, 0.72, seg=8)
    tube(bm, "metal", (0, 0, 0.015), 0.21, 0.03, seg=12)
    for side in (-1, 1):
        x = side * 0.66
        box(bm, "wood", (x, 0, 0.45), (0.4, 0.4, 0.035), bevel=0.008)
        box(bm, "wood", (x + side * 0.19, 0, 0.72), (0.03, 0.38, 0.22), bevel=0.008)
        for dx in (-0.17, 0.17):
            for dy in (-0.17, 0.17):
                tall = 0.8 if dx * side > 0 else 0.44
                box(bm, "metal", (x + dx, dy, tall / 2), (0.022, 0.022, tall))
    to_object("cafe_table", bm, 40)


def produce():
    bm = bmesh.new()
    for row, (y, z) in enumerate(((-0.42, 0.34), (0.0, 0.58))):
        for k in range(3):
            x = (k - 1) * 0.66
            box(bm, "wood", (x, y, z), (0.62, 0.42, 0.2), rx=0.22)
            slot = ("fruit", "leafy", "apple", "leafy", "yellow", "fruit")[(row * 3 + k) % 6]
            for a in range(3):
                for b in range(2):
                    c = (x + (a - 1) * 0.18, y - 0.09 + b * 0.18, z + 0.13 + b * 0.04)
                    out = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.095)
                    bmesh.ops.translate(bm, vec=c, verts=out["verts"])
                    tag(bm, out["verts"], slot)
        box(bm, "metal", (0, y, z / 2 - 0.08), (1.9, 0.3, max(0.05, z - 0.2)))
    to_object("produce", bm, 40)


def bollard():
    bm = bmesh.new()
    tube(bm, "metal", (0, 0, 0.42), 0.055, 0.84, seg=10)
    tube(bm, "yellow", (0, 0, 0.66), 0.058, 0.1, seg=10)
    to_object("bollard", bm, 40)


sign_board()
cafe_table()
produce()
bollard()

bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_apply=True, export_yup=True,
                          export_materials="EXPORT", export_normals=True, export_texcoords=False)
total = {"blender": bpy.app.version_string, "parts": REPORT_ROWS}
with open(REPORT, "w") as f:
    json.dump(total, f, ensure_ascii=False, indent=1)
    f.write("\n")
for name, row in REPORT_ROWS.items():
    print(f"{name:14} {row['triangles']:5} tris  zero {row['zero_area_faces']}  {row['size']}  {','.join(row['materials'])}")

if SHOT:
    scene = bpy.context.scene
    x = -9.0
    for name in REPORT_ROWS:
        ob = bpy.data.objects.get(name)
        if not ob or name == "shell":
            continue
        if name.endswith("_far"):
            ob.location = (ob_x, 6.5, 0)
        else:
            ob_x = x
            ob.location = (x, 0, 0)
            ob.rotation_euler = (0, 0, 0.55)
            x += 3.2 if name in ("sedan", "compact", "suv", "van", "truck") else 2.0
    bpy.ops.mesh.primitive_plane_add(size=80)
    ground = bpy.data.materials.new("ground")
    ground.use_nodes = True
    ground.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.35, 0.36, 0.36, 1)
    bpy.context.object.data.materials.append(ground)
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle = 3.2, 0.05
    sun.rotation_euler = (0.8, 0.2, -0.5)
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.7, 0.8, 0.95, 1)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.type, cam.data.ortho_scale = "ORTHO", 15
    cam.location, cam.rotation_euler = (-2.6, -22, 13), (math.radians(61), 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.device = 24, "CPU"
    scene.render.threads_mode, scene.render.threads = "FIXED", 3
    scene.render.resolution_x, scene.render.resolution_y = 1800, 700
    scene.render.filepath = SHOT
    bpy.ops.render.render(write_still=True)
