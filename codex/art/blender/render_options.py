"""요소별 시안 썸네일. python render_options.py <outdir> [이름...]
건물 입면·나무·거리·사람 캐릭터를 작은 장면으로 따로 그려 고르기 쉽게 한다. 모두 연출이며 실측이 아니다."""
import bpy, sys, math, os
from mathutils import Vector
out = sys.argv[1]; want = sys.argv[2:]
S = bpy.context.scene
_m = {}

def reset(sky=(0.62, 0.78, 0.95), sun=5.0, elev=48, az=215, exposure=-1.25):
    bpy.ops.wm.read_factory_settings(use_empty=True); _m.clear()
    global S; S = bpy.context.scene
    S.render.engine = "CYCLES"; S.cycles.samples = int(os.environ.get("SAMPLES", 40)); S.cycles.use_denoising = True
    S.render.resolution_x, S.render.resolution_y = 720, 540
    S.view_settings.view_transform = "Filmic"; S.view_settings.look = "Medium High Contrast"; S.view_settings.exposure = exposure
    w = bpy.data.worlds.new("w"); S.world = w; w.use_nodes = True
    bg = w.node_tree.nodes["Background"]; bg.inputs[0].default_value = (*sky, 1); bg.inputs[1].default_value = 0.6
    l = bpy.data.lights.new("sun", "SUN"); l.energy = sun; l.angle = 0.06
    o = bpy.data.objects.new("sun", l); S.collection.objects.link(o)
    o.rotation_euler = (math.radians(90 - elev), 0, math.radians(az))
def mat(hexc, rough=0.8, emit=0, bevel=0.0, metal=0):
    k = (hexc, rough, emit, bevel, metal, id(S))
    if k in _m: return _m[k]
    m = bpy.data.materials.new(hexc); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    c = [int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5)]; c = [x ** 2.2 for x in c]
    b.inputs["Base Color"].default_value = (*c, 1); b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal
    if emit: b.inputs["Emission Color"].default_value = (*c, 1); b.inputs["Emission Strength"].default_value = emit
    if bevel:
        n = m.node_tree.nodes.new("ShaderNodeBevel"); n.inputs["Radius"].default_value = bevel; n.samples = 6
        m.node_tree.links.new(n.outputs[0], b.inputs["Normal"])
    _m[k] = m; return m
def box(c, s, m, rot=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=c); o = bpy.context.object; o.scale = s; o.rotation_euler[2] = rot; o.data.materials.append(m); return o
def ball(c, s, m, smooth=True):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=c, segments=32, ring_count=16); o = bpy.context.object
    o.scale = s if isinstance(s, tuple) else (s, s, s); o.data.materials.append(m)
    if smooth: bpy.ops.object.shade_smooth()
    return o
def ico(c, s, m, sub=1):
    bpy.ops.mesh.primitive_ico_sphere_add(radius=1, location=c, subdivisions=sub); o = bpy.context.object
    o.scale = s if isinstance(s, tuple) else (s, s, s); o.data.materials.append(m); return o
def cyl(c, r, h, m, r2=None, v=16, rx=0):
    bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r if r2 is None else r2, depth=h, location=c, vertices=v); o = bpy.context.object
    o.rotation_euler[0] = rx; o.data.materials.append(m); bpy.ops.object.shade_smooth(); return o
def cam(pos, look, lens=50, fstop=None):
    c = bpy.data.cameras.new("c"); c.lens = lens; o = bpy.data.objects.new("c", c); S.collection.objects.link(o)
    o.location = pos; o.rotation_euler = (Vector(look) - Vector(pos)).to_track_quat("-Z", "Y").to_euler(); S.camera = o
    if fstop: c.dof.use_dof = True; c.dof.focus_distance = (Vector(look) - Vector(pos)).length; c.dof.aperture_fstop = fstop
def shoot(name):
    S.render.filepath = os.path.join(out, name + ".png"); bpy.ops.render.render(write_still=True); print("DONE", name, flush=True)
def ground(col="#b9cf9a", size=400): box((0, 0, -0.5), (size, size, 1), mat(col, 1))

# ---------- 건물 입면 ----------
def facade(kind):
    reset()
    ground("#cfd6c4")
    W, D, FL, N = 25.2, 11, 2.9, 14; H = FL * N; bays = 7; bw = W / bays
    if kind == "balcony":
        wall, glass = mat("#ece6d6", 0.85), mat("#5d8a96", 0.15)
        box((0, 0, H / 2), (W, D, H), wall)
        for f in range(N):
            z = f * FL
            box((0, -D / 2 - 0.45, z + FL - 0.12), (W + 0.3, 1.0, 0.24), mat("#f6f2e6", 0.8))
            for b in range(bays):
                x = -W / 2 + bw * (b + 0.5)
                box((x, -D / 2 - 0.05, z + 1.45), (bw - 0.5, 0.12, 2.1), glass)
                box((x, -D / 2 - 0.9, z + 0.55), (bw - 0.3, 0.06, 0.95), mat("#a9c9cf", 0.1))
                box((x, -D / 2 - 0.05, z + 1.45), (0.07, 0.16, 2.1), mat("#f6f2e6"))
        for b in range(bays + 1): box((-W / 2 + bw * b, -D / 2 - 0.5, H / 2), (0.32, 1.1, H), mat("#dcd3bf"))
        box((W / 2 - bw * 2, -D / 2 - 0.56, H / 2), (0.5, 1.15, H), mat("#c9825e"))
    if kind == "curtain":
        box((0, 0, H / 2), (W, D, H), mat("#3f6f8c", 0.08, metal=0.3))
        for f in range(N + 1): box((0, -D / 2 - 0.04, f * FL), (W + 0.1, 0.1, 0.16), mat("#dfe6ea", 0.4, metal=0.6))
        for b in range(bays * 2 + 1): box((-W / 2 + bw / 2 * b, -D / 2 - 0.05, H / 2), (0.1, 0.12, H), mat("#dfe6ea", 0.4, metal=0.6))
        for x in (-W / 2, W / 2): box((x, 0, H / 2), (0.6, D + 0.4, H + 0.6), mat("#2b3a46", 0.5))
    if kind == "painted":
        wall = mat("#e9e2cf", 0.95)
        box((0, 0, H / 2), (W, D, H), wall)
        box((-W / 2 + bw, -D / 2 - 0.03, H / 2), (bw * 1.2, 0.08, H), mat("#7fa3b8", 0.95))
        box((0, -D / 2 - 0.03, H - 2.5), (W, 0.08, 1.2), mat("#c98b66", 0.95))
        for f in range(N):
            for b in range(bays):
                x = -W / 2 + bw * (b + 0.5); z = f * FL + 1.5
                box((x, -D / 2 + 0.05, z), (2.2, 0.3, 1.5), mat("#40606b", 0.2))
                box((x, -D / 2 - 0.08, z - 0.82), (2.4, 0.22, 0.1), mat("#f5f1e4"))
                box((x, -D / 2 - 0.02, z), (0.06, 0.1, 1.5), mat("#f5f1e4"))
                if (f * 3 + b * 5) % 4 == 0: box((x + 0.75, -D / 2 - 0.35, z - 1.15), (0.8, 0.5, 0.55), mat("#d7d7d2", 0.6))
    if kind == "pastel":
        wall = mat("#fbe9d6", 0.9, bevel=0.25)
        box((0, 0, H / 2), (W, D, H), wall)
        cols = ["#f7c9b6", "#bfe0d0", "#f9e2a5", "#c9d8f2"]
        for f in range(N):
            for b in range(bays):
                x = -W / 2 + bw * (b + 0.5); z = f * FL + 1.5
                box((x, -D / 2 - 0.12, z), (2.6, 0.36, 2.0), mat("#fffaf0", 0.8, bevel=0.2))
                box((x, -D / 2 - 0.22, z), (2.1, 0.3, 1.5), mat("#8fc0c9", 0.15, bevel=0.15))
                if (f + b) % 3 == 0:
                    box((x, -D / 2 - 0.5, z - 0.9), (2.2, 0.45, 0.35), mat(cols[(f + b) % 4], 0.9, bevel=0.12))
                    for k in (-0.7, 0, 0.7): ball((x + k, -D / 2 - 0.5, z - 0.6), 0.26, mat("#8fbf7f", 1))
        box((0, 0, H + 0.5), (W + 1, D + 1, 1), mat("#f3b8a2", 0.9, bevel=0.3))
    cam((-22, -34, 7), (0, -5, 17), 38)
    shoot("facade_" + kind)

# ---------- 나무 ----------
def trees(kind):
    reset(); ground()
    box((0, -4, 0.02), (40, 3, 0.04), mat("#e7dcc3", 1))
    for i, x in enumerate((-7, 0, 7)):
        s = (1.0, 1.25, 0.9)[i]; pink = i == 2
        leaf = "#f2c2cf" if pink else ("#7fae6c" if i else "#96bd7a")
        if kind == "lowpoly":
            cyl((x, 0, 1.6 * s), 0.32, 3.2 * s, mat("#7a5b45", 1), 0.2, v=6)
            for dx, dz, r in ((0, 4.6, 2.3), (-1.2, 3.6, 1.6), (1.1, 3.9, 1.5)): ico((x + dx * s, 0.2, dz * s), r * s, mat(leaf, 1), 1)
        if kind == "round":
            cyl((x, 0, 1.5 * s), 0.3, 3 * s, mat("#9a7558", 1), 0.22)
            for dx, dy, dz, r in ((0, 0, 4.4, 2.2), (-1.4, 0.3, 3.7, 1.5), (1.3, -0.2, 3.8, 1.5), (0.2, 0.9, 5.4, 1.3)):
                ball((x + dx * s, dy, dz * s), r * s, mat(leaf, 1))
        if kind == "layered":
            cyl((x, 0, 2.0 * s), 0.3, 4 * s, mat("#6c5140", 1), 0.16)
            import random; rnd = random.Random(i)
            for k in range(46):
                a, b = rnd.uniform(0, 6.28), rnd.uniform(-0.3, 1.0); r = 2.4 * s * math.cos(b * 0.9)
                p = (x + math.cos(a) * r * rnd.uniform(0.3, 1), math.sin(a) * r * rnd.uniform(0.3, 1), 4.6 * s + math.sin(b) * 2.3 * s)
                ball(p, rnd.uniform(0.55, 0.95) * s, mat(leaf if k % 3 else ("#a9cf8d" if not pink else "#f8d9e1"), 1))
    cam((0, -26, 5.5), (0, 0, 3.4), 50, 4)
    shoot("tree_" + kind)

# ---------- 거리 ----------
def street(kind):
    reset(); ground("#c9d4b4")
    box((0, 0, 0.03), (90, 10, 0.06), mat("#7d8489", 0.95))
    for s in (-1, 1): box((0, s * 7.2, 0.1), (90, 4.4, 0.2), mat("#e6dcc6", 1))
    box((0, 22, 9), (70, 22, 18), mat("#e8e1cf", 0.9))
    for f in range(1, 6):
        for x in range(-32, 33, 4): box((x, 10.98, 3.4 + f * 2.9), (2.4, 0.1, 1.5), mat("#5d8a96", 0.2))
    if kind != "plain":
        for x in range(-40, 41, 8): box((x, 0, 0.07), (4, 0.2, 0.02), mat("#f6f1e2", 1))
        for k in range(8): box((-6 + 0.0, -4.4 + k * 1.25, 0.075), (4, 0.7, 0.02), mat("#f6f1e2", 1))
        for x in range(-36, 40, 9):
            for s in (-1, 1):
                if abs(x + 6) < 4: continue
                cyl((x, s * 6, 1.6), 0.2, 3.2, mat("#8a6a52", 1)); ball((x, s * 6, 4.3), (1.9, 1.9, 2.1), mat("#86b174", 1))
    if kind == "lively":
        cols = ["#e8846b", "#f2c14e", "#6fa8c9", "#8fbf7f", "#d99ac5"]
        for i, x in enumerate(range(-30, 31, 10)):
            box((x, 10.6, 3.2), (8.6, 1.4, 0.5), mat(cols[i % 5], 0.8, bevel=0.1))
            box((x, 10.95, 1.5), (7.6, 0.2, 2.6), mat("#5d8a96", 0.15))
            box((x, 9.7, 3.0), (8.2, 1.6, 0.12), mat(cols[(i + 2) % 5], 0.9), 0)
        for i, (x, y, c) in enumerate(((-18, -2.4, "#f2c14e"), (4, -2.4, "#6fa8c9"), (16, 2.4, "#e8846b"), (-30, 2.4, "#f6f1e2"))):
            box((x, y, 0.75), (4.2, 1.8, 0.9), mat(c, 0.4, bevel=0.25)); box((x - 0.2, y, 1.45), (2.3, 1.6, 0.7), mat("#40606b", 0.15, bevel=0.2))
            for dx in (-1.3, 1.3):
                for dy in (-0.9, 0.9): cyl((x + dx, y + dy, 0.36), 0.36, 0.25, mat("#2c2f33", 0.8), rx=math.pi / 2)
        for x in range(-32, 40, 18):
            cyl((x, -5.4, 2.6), 0.07, 5.2, mat("#3c4a50", 0.5)); ball((x, -5.4, 5.3), 0.32, mat("#fff3c4", 0.3, emit=3))
        box((10, -6.3, 0.55), (2.2, 0.6, 0.12), mat("#b58a62", 0.9)); box((10, -6.55, 0.9), (2.2, 0.1, 0.6), mat("#b58a62", 0.9))
    cam((-30, -24, 15), (0, 3, 2.5), 35)
    shoot("street_" + kind)

# ---------- 사람·임장 캐릭터 ----------
def person(kind, x, shirt, hat=None, prop=None):
    skin, hair = mat("#f6d3b8", 0.7), mat("#4a3a33", 0.9)
    if kind == "chibi":            # 2등신: 큰 머리, 둥근 몸
        ball((x, 0, 0.62), (0.34, 0.28, 0.42), mat(shirt, 0.8))
        for s in (-1, 1):
            cyl((x + s * 0.14, 0, 0.16), 0.1, 0.32, mat("#4b5b78", 0.8)); ball((x + s * 0.42, 0, 0.66), (0.09, 0.09, 0.2), mat(shirt, 0.8))
        ball((x, 0, 1.36), 0.46, skin); ball((x, 0.06, 1.46), (0.48, 0.46, 0.4), hair)
        for s in (-1, 1): ball((x + s * 0.17, -0.42, 1.34), 0.05, mat("#2b2b2b", 0.3)); ball((x + s * 0.27, -0.36, 1.22), 0.07, mat("#f5a9a0", 0.9))
        top = 1.86
    if kind == "bean":             # 콩알: 팔다리 거의 없는 캡슐
        ball((x, 0, 0.78), (0.42, 0.4, 0.78), mat(shirt, 0.6))
        ball((x, -0.3, 1.02), (0.3, 0.14, 0.22), mat("#fff7ea", 0.5))
        for s in (-1, 1): ball((x + s * 0.12, -0.42, 1.04), 0.045, mat("#2b2b2b", 0.3)); ball((x + s * 0.16, 0, 0.08), (0.14, 0.2, 0.09), mat("#fff7ea", 0.7))
        top = 1.58
    if kind == "animal":           # 동물 탈: 곰·토끼 후드
        ball((x, 0, 0.6), (0.36, 0.3, 0.44), mat(shirt, 0.9))
        for s in (-1, 1): ball((x + s * 0.16, 0, 0.12), (0.14, 0.18, 0.13), mat(shirt, 0.9)); ball((x + s * 0.42, -0.02, 0.66), (0.11, 0.11, 0.2), mat(shirt, 0.9))
        ball((x, 0, 1.3), 0.48, mat(shirt, 0.9)); ball((x, -0.3, 1.24), (0.3, 0.2, 0.27), skin)
        for s in (-1, 1):
            if hat == "bunny": ball((x + s * 0.2, 0, 1.98), (0.1, 0.07, 0.34), mat(shirt, 0.9))
            else: ball((x + s * 0.34, 0, 1.68), 0.15, mat(shirt, 0.9))
            ball((x + s * 0.11, -0.48, 1.28), 0.04, mat("#2b2b2b", 0.3))
        top = 1.8
    if kind == "block":            # 블록 피규어
        box((x, 0, 0.68), (0.56, 0.32, 0.56), mat(shirt, 0.5, bevel=0.04))
        for s in (-1, 1):
            box((x + s * 0.15, 0, 0.2), (0.24, 0.3, 0.4), mat("#4b5b78", 0.5, bevel=0.04)); box((x + s * 0.39, 0, 0.7), (0.16, 0.2, 0.5), mat(shirt, 0.5, bevel=0.04))
        cyl((x, 0, 1.25), 0.3, 0.5, mat("#f7d154", 0.4)); cyl((x, 0, 1.56), 0.14, 0.12, mat("#f7d154", 0.4))
        for s in (-1, 1): ball((x + s * 0.1, -0.29, 1.3), 0.035, mat("#2b2b2b", 0.3))
        top = 1.62
    if hat == "helmet": ball((x, 0, top - 0.28), (0.5, 0.5, 0.3), mat("#f7d154", 0.4)); box((x, -0.36, top - 0.3), (0.6, 0.4, 0.05), mat("#f7d154", 0.4))
    if hat == "cap": ball((x, 0.02, top - 0.24), (0.47, 0.47, 0.27), mat("#e8846b", 0.7)); box((x, -0.42, top - 0.28), (0.5, 0.36, 0.05), mat("#e8846b", 0.7))
    if prop == "map": box((x + 0.5, -0.3, 0.86), (0.42, 0.04, 0.32), mat("#fffaf0", 0.9), 0.3)
    if prop == "bag": box((x, 0.3, 0.72), (0.4, 0.2, 0.46), mat("#c98b66", 0.9, bevel=0.06))
def people(kind):
    reset(elev=42, az=200); ground("#bcd29f")
    box((0, 0.6, 0.02), (14, 3.4, 0.04), mat("#eadfc8", 1))
    person(kind, -1.9, "#7fb7c9", hat=None, prop="bag")
    person(kind, -0.6, "#f2a38c", hat="cap" if kind != "animal" else "bunny")
    person(kind, 0.75, "#f4cf6a" if kind != "animal" else "#b7906d", hat="helmet" if kind not in ("animal",) else None, prop="map")
    person(kind, 2.05, "#a6cf93" if kind != "animal" else "#f3c6d2", hat="bunny" if kind == "animal" else None)
    cyl((3.6, 1.6, 1.1), 0.12, 2.2, mat("#9a7558", 1)); ball((3.6, 1.6, 2.7), 1.0, mat("#86b174", 1))
    cam((0.1, -7.6, 1.9), (0.1, 0, 0.95), 55, 5.6)
    shoot("people_" + kind)

JOBS = {**{"facade_" + k: (facade, k) for k in ("balcony", "curtain", "painted", "pastel")},
        **{"tree_" + k: (trees, k) for k in ("lowpoly", "round", "layered")},
        **{"street_" + k: (street, k) for k in ("plain", "marked", "lively")},
        **{"people_" + k: (people, k) for k in ("chibi", "bean", "animal", "block")}}
for n, (f, k) in JOBS.items():
    if not want or n in want: f(k)
