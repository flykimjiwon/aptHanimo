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

# ---------- 현실 인물: 실제 비율의 사람들과 임장 상황 ----------
SKIN = ["#f1c9a8", "#e8b894", "#f6d6bb"]
def limb(a, b, r, m, r2=None):
    a, b = Vector(a), Vector(b); d = b - a
    bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r if r2 is None else r2, depth=d.length, location=(a + b) / 2, vertices=14)
    o = bpy.context.object; o.rotation_euler = d.to_track_quat("Z", "Y").to_euler(); o.data.materials.append(m); bpy.ops.object.shade_smooth(); return o
def human(x, y, h=1.7, top="#6f8fb0", bottom="#3d4a5c", hair="#2e2622", long=False, grey=False, step=0.35, lean=0.0,
          face=0.0, hands=None, skirt=False, head=1.0, skin=0, hat=None):
    """face: 몸이 보는 방향(라디안, 0이면 -y). hands: (왼손, 오른손) 목표 좌표를 직접 줄 수 있다."""
    k = h / 1.7; c, sn = math.cos(face), math.sin(face)
    def P(lx, ly, lz): return (x + (lx * c - ly * sn) * k, y + (lx * sn + ly * c) * k, lz * k)
    sk, tm, bm = mat(SKIN[skin % 3], 0.75), mat(top, 0.85), mat(bottom, 0.85)
    hm = mat("#c9c7c2" if grey else hair, 0.9)
    hipz, shz = 0.9, 1.42; ly = -lean * 0.5
    for sgn, ph in ((-1, step), (1, -step)):
        knee = P(sgn * 0.09, -ph * 0.28, 0.48); foot = P(sgn * 0.09, -ph * 0.55, 0.06)
        limb(P(sgn * 0.09, 0, hipz), knee, 0.085 * k, bm, 0.07 * k); limb(knee, foot, 0.07 * k, bm, 0.055 * k)
        ball(P(sgn * 0.09, -ph * 0.55 - 0.06, 0.045), (0.06 * k, 0.12 * k, 0.045 * k), mat("#2f2f33", 0.6)).rotation_euler[2] = face
    t = ball(P(0, ly * 0.5, 1.16), (0.2 * k, 0.125 * k, 0.33 * k), tm); t.rotation_euler = (lean, 0, face)
    if skirt:
        o = limb(P(0, 0, 0.98), P(0, 0, 0.52), 0.17 * k, bm, 0.27 * k)
    for i, sgn in enumerate((-1, 1)):
        sh = P(sgn * 0.215, ly, shz - 0.02)
        hand = hands[i] if hands and hands[i] else P(sgn * 0.25, (step if sgn < 0 else -step) * -0.3 + ly, 0.86)
        el = tuple((Vector(sh) + Vector(hand)) / 2 + Vector((0, 0.04 * k, -0.05 * k)))
        limb(sh, el, 0.055 * k, tm, 0.048 * k); limb(el, hand, 0.045 * k, tm, 0.04 * k); ball(hand, 0.045 * k, sk)
    limb(P(0, ly, shz + 0.02), P(0, ly * 1.3, 1.52), 0.05 * k, sk)
    hc = P(0, ly * 1.5, 1.61 + (head - 1) * 0.1); r = 0.118 * k * head
    ball(hc, (r * 0.9, r, r * 1.08), sk)
    back = (sn * 0.03 * k, 0.03 * k * c, 0.035 * k)
    ball((hc[0] + back[0], hc[1] + back[1], hc[2] + back[2]), (r * 0.98, r * 1.03, r * 1.02), hm)
    if long: ball((hc[0] + back[0] * 2.2, hc[1] + back[1] * 2.2, hc[2] - 0.14 * k), (r * 0.85, r * 0.6, r * 1.5), hm)
    if hat: ball((hc[0], hc[1], hc[2] + r * 0.75), (r * 1.25, r * 1.25, r * 0.5), mat(hat, 0.8))
    return P
def stroller(x, y, face=0.0, col="#4f6d7a"):
    c, sn = math.cos(face), math.sin(face)
    def P(lx, ly, lz): return (x + lx * c - ly * sn, y + lx * sn + ly * c, lz)
    box(P(0, 0, 0.55), (0.46, 0.72, 0.3), mat(col, 0.8, bevel=0.06), face)
    o = ball(P(0, 0.12, 0.78), (0.26, 0.3, 0.28), mat(col, 0.8)); o.rotation_euler[2] = face
    ball(P(0, -0.12, 0.72), 0.1, mat(SKIN[2], 0.75)); ball(P(0, -0.1, 0.66), (0.17, 0.2, 0.08), mat("#fff3d6", 0.9))
    for sx in (-0.24, 0.24):
        for sy in (-0.3, 0.3):
            o = cyl(P(sx, sy, 0.13), 0.13, 0.05, mat("#2c2f33", 0.7)); o.rotation_euler = (0, math.pi / 2, face)
            limb(P(sx, sy, 0.13), P(sx * 0.9, sy * 0.6, 0.42), 0.015, mat("#8a9096", 0.4, metal=0.7))
        limb(P(sx, 0.3, 0.6), P(sx, 0.62, 1.02), 0.015, mat("#8a9096", 0.4, metal=0.7))
    limb(P(-0.24, 0.62, 1.02), P(0.24, 0.62, 1.02), 0.02, mat("#2c2f33", 0.7))
    return P(-0.2, 0.62, 1.02), P(0.2, 0.62, 1.02)
def dog(x, y, size=1.0, col="#c79a63", face=0.0):
    c, sn = math.cos(face), math.sin(face); m = mat(col, 0.95)
    def P(lx, ly, lz): return (x + (lx * c - ly * sn) * size, y + (lx * sn + ly * c) * size, lz * size)
    o = ball(P(0, 0, 0.36), (0.13 * size, 0.3 * size, 0.14 * size), m); o.rotation_euler[2] = face
    ball(P(0, -0.34, 0.5), 0.12 * size, m); o = ball(P(0, -0.46, 0.47), (0.06 * size, 0.09 * size, 0.055 * size), m); o.rotation_euler[2] = face
    ball(P(0, -0.54, 0.48), 0.022 * size, mat("#222222", 0.4))
    for sx in (-0.08, 0.08):
        ball(P(sx, -0.3, 0.6), (0.04 * size, 0.03 * size, 0.07 * size), mat("#8a643c", 0.95))
        for sy in (-0.2, 0.2): limb(P(sx, sy, 0.3), P(sx, sy + 0.03, 0.02), 0.035 * size, m, 0.028 * size)
    limb(P(0, 0.28, 0.42), P(0, 0.4, 0.6), 0.025 * size, m, 0.012 * size)
    return P(0, -0.26, 0.5)
def stage(grass="#b7cd9b", pave="#e3d9c2", sunaz=205):
    reset(elev=40, az=sunaz, exposure=-0.75); ground(grass); box((0, 0.3, 0.02), (26, 4.2, 0.04), mat(pave, 1))
    box((0, 6, 1.2), (30, 0.5, 2.4), mat("#93b57f", 1, bevel=0.2))
    for tx in (-5.5, 5.8): cyl((tx, 4.2, 1.5), 0.13, 3, mat("#7a5b45", 1)); ball((tx, 4.2, 3.6), 1.5, mat("#7fae6c", 1))
def pcam(look=(0.3, 0, 0.92), dist=6.2, lens=58): cam((look[0] + 0.4, -dist, 1.75), look, lens, 5.6)

def persona(kind):
    stage()
    if kind == "couple":           # 연인: 손을 잡고 걷는다
        mid = (0.0, -0.02, 0.84)
        human(-0.36, 0, 1.78, "#5c6f84", "#2f3847", step=0.3, hands=(None, mid))
        human(0.36, 0, 1.64, "#d9a38c", "#e9e2d2", "#3a2a22", long=True, step=-0.3, hands=(mid, None), skin=2)
    if kind == "family":           # 부부와 유모차, 아이
        l, r = stroller(-0.5, -0.75)
        human(-0.5, 0.05, 1.66, "#c98b8b", "#3f4c5e", "#3a2a22", long=True, step=0.25, hands=(l, r), skin=2)
        kid = (0.62, -0.05, 0.68)
        human(1.1, 0.05, 1.8, "#7d927a", "#4a4338", step=-0.28, hands=(kid, None))
        human(0.3, -0.05, 1.08, "#f1c453", "#5b7fa6", head=1.22, step=0.3, hands=(None, kid), skin=1)
    if kind == "elder":            # 노부부: 지팡이, 천천히
        cane = (-0.86, -0.28, 0.82)
        human(-0.55, 0, 1.6, "#8b7d6b", "#4d4a45", grey=True, step=0.14, lean=0.2, hands=(cane, None), hat="#6b5d4f")
        limb(cane, (-0.9, -0.42, 0.0), 0.016, mat("#5a4030", 0.6))
        arm = (-0.2, -0.02, 1.0)
        human(0.12, 0, 1.52, "#b79ab3", "#5d5360", grey=True, step=-0.14, lean=0.14, hands=(arm, None), skirt=True, skin=2)
        box((2.6, 1.6, 0.45), (1.6, 0.45, 0.08), mat("#b58a62", 0.9)); box((2.6, 1.82, 0.75), (1.6, 0.06, 0.4), mat("#b58a62", 0.9))
    if kind == "dog":              # 반려견 산책
        n = dog(-0.9, -0.5, 1.0, "#c79a63", face=0.25); hand = (-0.02, -0.1, 0.9)
        human(0.2, 0.05, 1.68, "#7fa7a0", "#3b4250", "#2e2622", long=True, step=0.3, hands=(hand, None), skin=2)
        limb(hand, n, 0.008, mat("#d8574a", 0.7))
        n2 = dog(1.9, -0.45, 0.62, "#f3ead8", face=-0.3); hand2 = (1.42, -0.1, 0.9)
        human(1.2, 0.1, 1.76, "#59606e", "#2b2f38", step=-0.28, hands=(None, hand2), hat="#3b4250")
        limb(hand2, n2, 0.008, mat("#3f7fd0", 0.7))
    if kind == "baby":             # 아기띠 부모와 등굣길 아이
        human(-0.5, 0, 1.74, "#6b8cae", "#39424f", step=0.28, hands=((-0.56, -0.2, 1.14), (-0.44, -0.2, 1.14)))
        box((-0.5, -0.17, 1.2), (0.3, 0.12, 0.36), mat("#3f4651", 0.9, bevel=0.05)); ball((-0.5, -0.2, 1.43), 0.085, mat(SKIN[2], 0.75))
        ball((-0.5, -0.2, 1.47), (0.09, 0.09, 0.06), mat("#fff3d6", 0.9))
        human(0.55, 0, 1.25, "#f0efe9", "#39507a", head=1.15, step=-0.3, skin=1)
        box((0.55, 0.17, 0.98), (0.26, 0.13, 0.32), mat("#d8574a", 0.8, bevel=0.05))
        human(1.5, 0.1, 1.62, "#c9b79a", "#5a5148", "#3a2a22", long=True, step=0.26, hands=(None, (1.72, -0.05, 0.75)), skin=2)
        box((1.76, -0.05, 0.52), (0.1, 0.34, 0.4), mat("#e8d9b5", 0.9, bevel=0.04))
    pcam()
    shoot("persona_" + kind)

def scene(kind):
    if kind == "hill":             # 언덕길에서 유모차 밀기: 경사 약 12%
        reset(elev=38, az=200, exposure=-0.75); ground("#b7cd9b")
        ang = math.atan(0.12)
        o = box((0, 0, 0.0), (24, 4.2, 0.2), mat("#d9d0bb", 1)); o.rotation_euler[1] = -ang
        o = box((0, -3.6, -0.02), (24, 3.0, 0.2), mat("#7d8489", 0.95)); o.rotation_euler[1] = -ang
        o = box((0, 2.5, 0.9), (24, 0.5, 2.4), mat("#c9c2b2", 1)); o.rotation_euler[1] = -ang
        for i in range(-5, 6):
            o = box((i * 2, 2.22, 0.9 + i * 0.24), (0.06, 0.06, 2.2), mat("#aaa392", 1))
        def up(px, pz=0): return (px, 0, px * 0.12 + 0.1 + pz)
        l, r = stroller(0.2, -0.1, face=math.pi / 2); dz = 0.2 * 0.12 + 0.1
        l = (l[0], l[1], l[2] + dz); r = (r[0], r[1], r[2] + dz)
        for ob in list(bpy.context.scene.objects)[-22:]: pass
        P = human(-0.72, -0.1, 1.66, "#c98b8b", "#3f4c5e", "#3a2a22", long=True, step=0.42, lean=0.3, face=math.pi / 2, hands=(r, l), skin=2)
        human(3.2, 0.9, 1.6, "#8b7d6b", "#4d4a45", grey=True, step=0.12, lean=0.22, face=math.pi / 2, hat="#6b5d4f")
        box((-3.4, 1.9, 1.7), (0.06, 0.06, 2.6), mat("#5a6268", 0.5))
        box((-3.4, 1.84, 2.7), (0.9, 0.05, 0.9), mat("#f2c14e", 0.6), 0)
        cam((0.9, -7.5, 1.7), (0.9, 0, 1.0), 50, 5.6)
    if kind == "bus":              # 버스 정류장까지 걸어가 보기
        stage(pave="#ddd6c6")
        box((0, -3.6, 0.0), (30, 4.6, 0.06), mat("#7d8489", 0.95))
        for px in (-1.6, 1.6): box((px, 1.4, 1.25), (0.08, 0.08, 2.5), mat("#4b5a63", 0.5, metal=0.5))
        box((0, 1.1, 2.55), (3.8, 1.5, 0.1), mat("#4b5a63", 0.5, metal=0.5)); box((0, 1.42, 1.3), (3.2, 0.04, 1.9), mat("#bcd9e0", 0.1))
        box((0, 1.1, 0.48), (2.6, 0.4, 0.08), mat("#b58a62", 0.9))
        box((2.5, 0.9, 1.4), (0.08, 0.08, 2.8), mat("#4b5a63", 0.5)); box((2.5, 0.85, 2.5), (0.7, 0.06, 0.7), mat("#2f7fd0", 0.5)); box((2.5, 0.84, 1.7), (0.5, 0.05, 0.7), mat("#f6f4ee", 0.6))
        box((-5.6, -3.4, 1.7), (9.5, 2.5, 2.9), mat("#3f9b6c", 0.4, bevel=0.2)); box((-5.6, -4.66, 2.1), (8.6, 0.05, 1.1), mat("#2c3b45", 0.1))
        for wx in (-8.6, -2.6): o = cyl((wx, -4.5, 0.5), 0.5, 0.3, mat("#222428", 0.8)); o.rotation_euler[0] = math.pi / 2
        human(-0.7, 0.75, 1.62, "#b79ab3", "#5d5360", grey=True, step=0.0, skirt=True, skin=2)
        human(0.4, 0.6, 1.76, "#59606e", "#2b2f38", step=0.05, hands=(None, (0.62, 0.36, 1.2)))
        box((0.62, 0.33, 1.22), (0.08, 0.02, 0.15), mat("#1c1c1f", 0.2))
        human(3.9, 0.0, 1.68, "#d9a38c", "#39424f", "#3a2a22", long=True, step=0.34, face=math.pi / 2, skin=2)
        human(5.0, 0.2, 1.25, "#f0efe9", "#39507a", head=1.15, step=-0.3, face=math.pi / 2, skin=1)
        pcam((0.9, 0, 1.2), 8.6, 42)
    if kind == "subway":           # 지하철역 입구까지 걸어가 보기
        stage(pave="#ddd6c6")
        box((0, 1.6, -0.6), (3.0, 4.2, 1.3), mat("#3a4046", 0.9))
        for i in range(6): box((0, 0.1 + i * 0.5, -0.1 - i * 0.2), (2.6, 0.5, 0.2), mat("#b9b3a6", 0.9))
        for sx in (-1.5, 1.5):
            box((sx, 1.6, 0.55), (0.14, 4.4, 1.1), mat("#cfd6da", 0.3, metal=0.4))
            for sy in (-0.4, 3.6): box((sx, sy, 1.6), (0.1, 0.1, 3.2), mat("#4b5a63", 0.5, metal=0.5))
        box((0, 1.6, 3.2), (3.6, 4.6, 0.12), mat("#bcd9e0", 0.1)); box((0, -0.55, 2.85), (3.3, 0.1, 0.5), mat("#2f9e5b", 0.5)); box((0, -0.61, 2.85), (1.6, 0.03, 0.26), mat("#f6f4ee", 0.6))
        box((2.6, -0.3, 1.6), (0.12, 0.12, 3.2), mat("#f2c14e", 0.5)); ball((2.6, -0.3, 3.35), 0.34, mat("#2f9e5b", 0.5))
        human(0.3, 0.5, 1.72, "#5c6f84", "#2f3847", step=0.3, face=math.pi)
        human(-0.6, -0.9, 1.64, "#d9a38c", "#e9e2d2", "#3a2a22", long=True, step=-0.3, face=math.pi, skin=2)
        cane = (-3.3, -0.3, 0.82); human(-3.0, 0, 1.6, "#8b7d6b", "#4d4a45", grey=True, step=0.14, lean=0.2, hands=(cane, None), face=-math.pi / 2)
        limb(cane, (-3.45, -0.35, 0.0), 0.016, mat("#5a4030", 0.6))
        l, r = stroller(4.0, -0.2, face=-math.pi / 2); human(4.88, -0.2, 1.66, "#c98b8b", "#3f4c5e", "#3a2a22", long=True, step=0.25, hands=(r, l), face=-math.pi / 2, skin=2)
        pcam((0.8, 0.5, 1.4), 9.6, 40)
    shoot("scene_" + kind)

JOBS = {**{"facade_" + k: (facade, k) for k in ("balcony", "curtain", "painted", "pastel")},
        **{"tree_" + k: (trees, k) for k in ("lowpoly", "round", "layered")},
        **{"street_" + k: (street, k) for k in ("plain", "marked", "lively")},
        **{"people_" + k: (people, k) for k in ("chibi", "bean", "animal", "block")},
        **{"persona_" + k: (persona, k) for k in ("couple", "family", "elder", "dog", "baby")},
        **{"scene_" + k: (scene, k) for k in ("hill", "bus", "subway")}}
for n, (f, k) in JOBS.items():
    if not want or n in want: f(k)
