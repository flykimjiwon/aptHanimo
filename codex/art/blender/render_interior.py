"""평면 JSON(방 사각형·문·창) → 3D 실내 시안. 실행: python render_interior.py <plan.json> <out.png>"""
import json, math, sys
import bpy
from mathutils import Vector
PLAN, OUT = sys.argv[1], sys.argv[2]
plan = json.load(open(PLAN)); H = plan["wallHeight"]; T = 0.16
bpy.ops.wm.read_factory_settings(use_empty=True); scene = bpy.context.scene
def hexc(h):
    h = h.lstrip("#"); return tuple((int(h[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4))
def mat(name, color, rough=0.7, metal=0.0, emit=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*hexc(color), 1); b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal
    if emit: b.inputs["Emission Color"].default_value = (*hexc(color), 1); b.inputs["Emission Strength"].default_value = emit
    return m
M = {k: mat(k, *v) for k, v in {
    "wall": ("#eeeae2", 0.9), "wallcut": ("#3a3d40", 0.8), "wood": ("#c49a6c", 0.45), "tile": ("#d9dcda", 0.3), "stone": ("#8f8c86", 0.4),
    "glass": ("#9fc4d6", 0.05, 0.3), "frame": ("#f7f7f5", 0.5), "sofa": ("#7d8a94", 0.95), "fabric": ("#e8e1d3", 0.95), "bed": ("#f4f1ea", 0.95),
    "blanket": ("#8fa58f", 0.95), "oak": ("#a67c52", 0.5), "dark": ("#2b2e31", 0.4), "white": ("#fbfbf9", 0.35), "steel": ("#b9c0c4", 0.25, 0.9),
    "rug": ("#c9b79c", 1.0), "plant": ("#4f8a45", 0.9), "pot": ("#c9c2b6", 0.8), "accent": ("#c98b66", 0.8), "screen": ("#101418", 0.15),
    "lamp": ("#fff1cf", 0.4, 0.0, 6.0), "base": ("#d8d4cb", 0.9)}.items()}
V = {k: [] for k in M}; F = {k: [] for k in M}
CF = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
def box(m, x0, y0, z0, x1, y1, z1):
    b = len(V[m]); V[m] += [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]; F[m] += [tuple(b + i for i in f) for f in CF]
def cbox(m, cx, cy, z0, sx, sy, sz): box(m, cx - sx / 2, cy - sy / 2, z0, cx + sx / 2, cy + sy / 2, z0 + sz)
# 바닥
for r in plan["rooms"]:
    x0, y0, x1, y1 = r["rect"]; box(r["floor"], x0, y0, -0.05, x1, y1, 0.0)
xs = [c for r in plan["rooms"] for c in (r["rect"][0], r["rect"][2])]; ys = [c for r in plan["rooms"] for c in (r["rect"][1], r["rect"][3])]
X0, X1, Y0, Y1 = min(xs), max(xs), min(ys), max(ys)
box("base", X0 - 1.6, Y0 - 1.9, -0.3, X1 + 1.6, Y1 + 1.6, -0.05)
box("tile", X0, Y0 - 1.4, -0.05, X1, Y0 - T / 2, 0.0)       # 남측 발코니
box("wall", X0 - T / 2, Y0 - 1.4 - T, 0, X1 + T / 2, Y0 - 1.4, 1.0); box("glass", X0, Y0 - 1.4 - T * 0.7, 1.0, X1, Y0 - 1.4 - T * 0.3, H)
# 벽: 방 사각형의 네 변을 모아 겹치는 구간을 합치고 문·창·개방벽을 뺀다
lines = {}
for r in plan["rooms"]:
    x0, y0, x1, y1 = r["rect"]
    for horiz, c, lo, hi in ((True, y0, x0, x1), (True, y1, x0, x1), (False, x0, y0, y1), (False, x1, y0, y1)):
        lines.setdefault((horiz, c), []).append((lo, hi))
segs = set()
for (horiz, c), spans in lines.items():     # 같은 선 위의 구간을 합쳐 면이 겹치지 않게 한다
    spans.sort(); cur = list(spans[0])
    for lo, hi in spans[1:]:
        if lo <= cur[1] + 1e-6: cur[1] = max(cur[1], hi)
        else: segs.add((cur[0], c, cur[1], c) if horiz else (c, cur[0], c, cur[1])); cur = [lo, hi]
    segs.add((cur[0], c, cur[1], c) if horiz else (c, cur[0], c, cur[1]))
def cut(lo, hi, holes):
    out, cur = [], lo
    for a, b in sorted(holes):
        a, b = max(a, lo), min(b, hi)
        if b <= a: continue
        if a > cur: out.append((cur, a))
        cur = max(cur, b)
    if cur < hi: out.append((cur, hi))
    return out
def on(seg, p):
    x0, y0, x1, y1 = seg
    return (abs(p[1] - y0) < 0.01 and x0 - 0.01 <= p[0] <= x1 + 0.01) if y0 == y1 else (abs(p[0] - x0) < 0.01 and y0 - 0.01 <= p[1] <= y1 + 0.01)
for seg in sorted(segs):
    x0, y0, x1, y1 = seg; horiz = y0 == y1; lo, hi = (x0, x1) if horiz else (y0, y1)
    ext = (horiz and y0 in (Y0, Y1)) or (not horiz and x0 in (X0, X1))
    holes = []
    for ow in plan["openWalls"]:
        if (ow[1] == ow[3]) == horiz and on(seg, (ow[0], ow[1])) and on(seg, (ow[2], ow[3])): holes.append((ow[0] + T / 2, ow[2] - T / 2) if horiz else (ow[1] + T / 2, ow[3] - T / 2))
    doors = [(d[0] if horiz else d[1], d[2]) for d in plan["doors"] if on(seg, d)]
    wins = [(w[0] if horiz else w[1], w[2]) for w in plan["windows"] if on(seg, w)]
    holes += [(c - w / 2, c + w / 2) for c, w in doors + wins]
    def wallbox(a, b, z0, z1, m="wall"):
        if horiz: box(m, a - T / 2, y0 - T / 2, z0, b + T / 2, y0 + T / 2, z1)
        else: box(m, x0 - T / 2, a - T / 2, z0, x0 + T / 2, b + T / 2, z1)
    for a, b in cut(lo, hi, holes): wallbox(a, b, 0, H); wallbox(a, b, H, H + 0.02, "wallcut")
    for c, w in doors: wallbox(c - w / 2 + T / 2, c + w / 2 - T / 2, 2.1, H)
    for c, w in wins:
        sill = 0.15 if w > 3 else 0.9
        wallbox(c - w / 2 + T / 2, c + w / 2 - T / 2, 0, sill); wallbox(c - w / 2 + T / 2, c + w / 2 - T / 2, 2.2, H)
        if horiz: box("glass", c - w / 2, y0 - 0.02, sill, c + w / 2, y0 + 0.02, 2.2); box("frame", c - 0.03, y0 - 0.04, sill, c + 0.03, y0 + 0.04, 2.2)
        else: box("glass", x0 - 0.02, c - w / 2, sill, x0 + 0.02, c + w / 2, 2.2)
# 가구 (연출)
cbox("rug", 5.9, 2.5, 0.0, 2.4, 3.0, 0.02); cbox("sofa", 4.25, 3.3, 0.0, 0.95, 2.4, 0.42); cbox("sofa", 3.9, 3.3, 0.42, 0.25, 2.4, 0.45)
for dy in (-1.1, 1.1): cbox("sofa", 4.25, 3.3 + dy, 0.42, 0.95, 0.2, 0.22)
for dy in (-0.55, 0.55): cbox("fabric", 4.15, 3.3 + dy, 0.42, 0.2, 0.5, 0.4)
cbox("oak", 5.9, 3.0, 0.0, 0.6, 1.1, 0.36); cbox("oak", 7.8, 1.7, 0.0, 0.42, 2.0, 0.45); cbox("screen", 7.92, 1.7, 0.55, 0.06, 1.5, 0.85)
cbox("pot", 7.6, 0.45, 0.0, 0.4, 0.4, 0.4); cbox("plant", 7.6, 0.45, 0.4, 0.75, 0.75, 1.0); cbox("lamp", 4.1, 1.0, 1.4, 0.3, 0.3, 0.3); cbox("dark", 4.1, 1.0, 0.0, 0.05, 0.05, 1.4)
# 주방·식당
box("white", 3.7, 8.65, 0, 8.0, 9.2, 0.9); box("stone", 3.68, 8.6, 0.9, 8.02, 9.22, 0.94); box("white", 3.7, 8.9, 1.5, 8.0, 9.22, 2.2)
box("steel", 4.3, 8.7, 0.94, 5.0, 9.15, 0.96); box("dark", 6.0, 8.7, 0.94, 6.7, 9.15, 0.96); box("steel", 7.3, 8.6, 0, 8.0, 9.2, 1.9)
cbox("white", 5.85, 7.3, 0, 2.0, 0.9, 0.9); cbox("stone", 5.85, 7.3, 0.9, 2.1, 1.0, 0.04)
cbox("oak", 5.85, 5.8, 0.72, 1.7, 0.9, 0.05)
for dx in (-0.75, 0.75):
    for dy in (-0.38, 0.38): cbox("oak", 5.85 + dx, 5.8 + dy, 0, 0.06, 0.06, 0.72)
for dx in (-0.45, 0.45):
    for dy in (-0.75, 0.75): cbox("accent", 5.85 + dx, 5.8 + dy, 0, 0.42, 0.42, 0.45); cbox("accent", 5.85 + dx, 5.8 + dy * 1.26, 0.45, 0.42, 0.05, 0.4)
cbox("lamp", 5.85, 5.8, 1.9, 0.9, 0.12, 0.06)
# 안방
cbox("oak", 9.9, 3.1, 0, 1.9, 2.1, 0.3); cbox("bed", 9.9, 3.05, 0.3, 1.8, 2.0, 0.25); cbox("blanket", 9.9, 2.7, 0.55, 1.84, 1.3, 0.06); cbox("oak", 9.9, 4.08, 0.3, 1.9, 0.08, 0.7)
for dx in (-0.45, 0.45): cbox("fabric", 9.9 + dx, 3.75, 0.55, 0.65, 0.4, 0.12)
for dx in (-1.25, 1.25): cbox("oak", 9.9 + dx, 3.85, 0, 0.45, 0.4, 0.5)
cbox("lamp", 8.65, 3.85, 0.5, 0.18, 0.18, 0.25); box("white", 11.1, 0.3, 0, 11.6, 2.0, 2.2)
# 드레스룸·욕실2
box("oak", 8.2, 4.3, 0, 8.6, 6.2, 2.1); box("white", 11.0, 4.3, 0, 11.6, 5.0, 0.85); box("white", 10.9, 5.5, 0, 11.6, 6.2, 0.4); box("glass", 9.7, 5.4, 0, 10.6, 5.44, 2.0); box("steel", 9.75, 6.1, 1.9, 9.85, 6.2, 2.0)
# 침실2 (서재 겸)
cbox("oak", 0.9, 1.0, 0, 1.2, 2.0, 0.3); cbox("bed", 0.9, 1.0, 0.3, 1.1, 1.95, 0.22); cbox("accent", 0.9, 0.7, 0.52, 1.14, 1.2, 0.06); cbox("fabric", 0.9, 1.75, 0.52, 0.6, 0.35, 0.1)
cbox("oak", 2.9, 0.5, 0.72, 1.3, 0.65, 0.04); cbox("dark", 2.9, 1.2, 0, 0.5, 0.5, 0.48); cbox("screen", 2.9, 0.3, 0.9, 0.7, 0.04, 0.42); box("white", 0.1, 2.9, 0, 1.6, 3.5, 2.1)
for dx in (-0.6, 0.6): cbox("oak", 2.9 + dx, 0.5, 0, 0.05, 0.6, 0.72)
# 침실3
cbox("oak", 0.75, 8.2, 0, 1.2, 2.0, 0.3); cbox("bed", 0.75, 8.2, 0.3, 1.1, 1.95, 0.22); cbox("blanket", 0.75, 7.9, 0.52, 1.14, 1.2, 0.06); cbox("fabric", 0.75, 8.95, 0.52, 0.6, 0.35, 0.1)
box("white", 2.9, 6.9, 0, 3.5, 9.2, 2.1); cbox("rug", 1.9, 6.9, 0, 1.2, 0.9, 0.02)
# 욕실1
box("white", 0.1, 3.7, 0, 0.9, 5.3, 0.55); box("tile", 0.18, 3.78, 0.5, 0.82, 5.22, 0.56); box("white", 1.3, 5.5, 0, 2.1, 5.95, 0.85); box("white", 0.2, 5.5, 0, 0.6, 5.95, 0.42); box("white", 0.2, 5.85, 0.42, 0.6, 5.95, 0.8)
# 현관·다용도실
box("oak", 8.2, 8.9, 0, 9.8, 9.25, 2.2) if False else box("oak", 9.45, 6.4, 0, 9.8, 7.2, 2.2); box("stone", 8.2, 8.3, -0.02, 9.8, 9.2, 0.0)
box("steel", 10.0, 8.5, 0, 10.65, 9.2, 0.88); box("steel", 10.75, 8.5, 0, 11.4, 9.2, 0.88); box("white", 10.9, 6.4, 0, 11.6, 7.3, 1.8)
for k in M:
    if not V[k]: continue
    me = bpy.data.meshes.new(k); me.from_pydata(V[k], [], F[k]); me.update(); me.materials.append(M[k]); scene.collection.objects.link(bpy.data.objects.new(k, me))
w = bpy.data.worlds.new("w"); scene.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.82, 0.88, 0.95, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 1.6
ld = bpy.data.lights.new("sun", "SUN"); ld.energy = 3.4; ld.angle = math.radians(3); ld.color = (1, 0.95, 0.86)
sun = bpy.data.objects.new("sun", ld); scene.collection.objects.link(sun); sun.rotation_euler = (math.radians(52), 0, math.radians(28))
scene.render.engine = "CYCLES"; scene.cycles.device = "CPU"; scene.cycles.samples = 96; scene.cycles.max_bounces = 6
try: scene.cycles.use_denoising = True
except Exception: pass
scene.render.resolution_x, scene.render.resolution_y = 1600, 1100; scene.view_settings.exposure = -0.4
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scene.collection.objects.link(cam); scene.camera = cam; cam.data.lens = 42
c = Vector(((X0 + X1) / 2, (Y0 + Y1) / 2 - 0.5, 0.6)); cam.location = c + Vector((3.5, -9.5, 17.5))
cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
scene.render.filepath = OUT; bpy.ops.render.render(write_still=True); print("DONE", flush=True)
