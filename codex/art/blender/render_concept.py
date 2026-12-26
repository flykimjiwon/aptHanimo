"""실제 지도 자료(world JSON) 위에 거리·도로·건물 시안을 Blender Cycles로 렌더한다.

실행: python render_concept.py <world.json> <site.ts|-> <outdir> [views...]
건물 윤곽·높이·도로는 자료 그대로, 입면·차·나무·조명은 연출이다.
"""
import json, math, random, re, sys, time
T0 = time.time()
def log(*a): print("LOG", round(time.time() - T0), *a, flush=True)
import bpy, bmesh
from mathutils import Vector, Matrix, noise

WORLD, SITE_TS, OUT = sys.argv[-4 - max(0, len(sys.argv) - sys.argv.index(sys.argv[0]) - 5):][:3] if False else sys.argv[1:4]
VIEWS = sys.argv[4:] or ["aerial"]
random.seed(11)
world = json.load(open(WORLD))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ── 재질 ──
def mat(name, color, rough=0.8, metal=0.0, emit=None, strength=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = strength
    if CUTE and name not in ("ground", "asphalt", "walk", "foot", "line", "yellow", "lawn"):   # 모서리를 렌더 때 둥글려 점토·장난감처럼 보이게 한다
        bev = m.node_tree.nodes.new("ShaderNodeBevel"); bev.samples = 4; bev.inputs["Radius"].default_value = 0.22
        m.node_tree.links.new(bev.outputs["Normal"], b.inputs["Normal"])
    return m
def hexc(h):
    h = h.lstrip("#"); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x ** 2.2 for x in c)
DUSK = any("dusk" in v for v in VIEWS)
CUTE = any(v.startswith("cute") for v in VIEWS)   # 앱의 초록 정원 팔레트를 닮은 장난감 모형 느낌
M = {
    "ground": mat("ground", hexc("#8d8f86"), 0.95),
    "asphalt": mat("asphalt", hexc("#4a4c4f"), 0.85),
    "walk": mat("walk", hexc("#bdb8aa"), 0.9),
    "foot": mat("foot", hexc("#d8c9a8"), 0.9),
    "line": mat("line", hexc("#f2f0e6"), 0.6),
    "yellow": mat("yellow", hexc("#e8b93a"), 0.6),
    "lawn": mat("lawn", hexc("#7fa65a"), 1.0),
    "trunk": mat("trunk", hexc("#5b4633"), 1.0),
    "leafA": mat("leafA", hexc("#4f8a3f"), 1.0),
    "leafB": mat("leafB", hexc("#6ea34c"), 1.0),
    "leafC": mat("leafC", hexc("#e7b6c6"), 1.0),
    "white": mat("white", hexc("#e6e2d8"), 0.7),
    "cream": mat("cream", hexc("#d6cdb9"), 0.8),
    "stone": mat("stone", hexc("#8f8a80"), 0.75),
    "charcoal": mat("charcoal", hexc("#3d4347"), 0.6),
    "accent": mat("accent", hexc("#b5673f"), 0.7),
    "glass": mat("glass", hexc("#27445a"), 0.08, 0.6),
    "glasslit": mat("glasslit", hexc("#ffd9a0"), 0.3, 0.0, hexc("#ffcf8a"), 1.3 if DUSK else 0.0),
    "frame": mat("frame", hexc("#e9e9e6"), 0.5),
    "steel": mat("steel", hexc("#aab2b6"), 0.35, 0.8),
    "roofgreen": mat("roofgreen", hexc("#4f8a6a"), 0.85),
    "roofgrey": mat("roofgrey", hexc("#9a9c98"), 0.9),
    "brick": mat("brick", hexc("#a5674d"), 0.9),
    "beige": mat("beige", hexc("#bfae8e"), 0.85),
    "grey": mat("grey", hexc("#a3a6a4"), 0.85),
    "lamp": mat("lamp", hexc("#fff0c0"), 0.4, 0.0, hexc("#ffd890"), 30.0 if DUSK else 0.0),
    "dark": mat("dark", hexc("#24282b"), 0.6),
    "carA": mat("carA", hexc("#e9e9e6"), 0.25, 0.4), "carB": mat("carB", hexc("#1f2226"), 0.25, 0.4),
    "carC": mat("carC", hexc("#8b1f24"), 0.25, 0.4), "carD": mat("carD", hexc("#6f7a84"), 0.25, 0.6),
    "play": mat("play", hexc("#d98a52"), 0.9),
}
if CUTE:
    for k, h in {"ground": "#cfdcbc", "asphalt": "#8a9194", "walk": "#e9dfc8", "foot": "#ead9b8", "line": "#ffffff", "yellow": "#f6cf6b",
                 "lawn": "#b4cc91", "trunk": "#a98a6a", "leafA": "#6f9c68", "leafB": "#92b575", "leafC": "#f4c4d4", "white": "#f6eed8",
                 "cream": "#efe2c4", "stone": "#d8c7a8", "charcoal": "#9bb6a5", "accent": "#d98e68", "glass": "#5f9296", "frame": "#ffffff",
                 "steel": "#d5dcd9", "roofgreen": "#a9c7b0", "roofgrey": "#e9c9b6", "brick": "#e6ab93", "beige": "#ead4ae", "grey": "#cfd8cf",
                 "dark": "#6d7b78", "carA": "#fdf6e3", "carB": "#8fc7c0", "carC": "#f08f7a", "carD": "#f6cf6b"}.items():
        b = M[k].node_tree.nodes["Principled BSDF"]; b.inputs["Base Color"].default_value = (*hexc(h), 1); b.inputs["Roughness"].default_value = 0.75; b.inputs["Metallic"].default_value = 0.0
V = {k: [] for k in M}; F = {k: [] for k in M}   # bmesh 연산은 메쉬가 커지면 느려져 목록으로 쌓는다
def add(m, verts, faces):
    base = len(V[m]); V[m].extend(verts); F[m].extend(tuple(base + i for i in f) for f in faces)
def P(x, z, h=0.0):            # 월드 [x,z] → Blender (x,-z,h)
    return Vector((x, -z, h))
def clean(ring):
    out = []
    for p in ring:
        if not out or math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) > 0.05: out.append(p)
    if len(out) > 1 and math.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) < 0.05: out.pop()
    return out
def area(ring): return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1])) / 2
def centroid(ring): return [sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)]
def grow(ring, d):             # 중심 기준 근사 확장
    c = centroid(ring); out = []
    for p in ring:
        r = math.hypot(p[0] - c[0], p[1] - c[1]) or 1
        out.append([p[0] + (p[0] - c[0]) / r * d, p[1] + (p[1] - c[1]) / r * d])
    return out
def prism(m, ring, z0, z1, cap=True):
    ring = clean(ring); n = len(ring)
    if n < 3: return
    vs = [(p[0], -p[1], z0) for p in ring] + [(p[0], -p[1], z1) for p in ring]
    fs = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    if cap: fs.append(tuple(range(n, 2 * n)))
    add(m, vs, fs)
CUBE_F = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
def obox(m, c, s, yaw=0.0):
    co, si = math.cos(yaw), math.sin(yaw); vs = []
    for dx in (-0.5, 0.5):
        for dy in (-0.5, 0.5):
            for dz in (-0.5, 0.5):
                x, y = dx * s[0], dy * s[1]
                vs.append((c[0] + x * co - y * si, c[1] + x * si + y * co, c[2] + dz * s[2]))
    add(m, vs, CUBE_F)
_t = bmesh.new(); bmesh.ops.create_icosphere(_t, subdivisions=3 if CUTE else 2, radius=1.0); _t.verts.ensure_lookup_table()
ICO_V = [v.co.copy() for v in _t.verts]; ICO_F = [tuple(v.index for v in f.verts) for f in _t.faces]; _t.free()
def blob(m, c, s, seed):
    off = Vector((seed, seed * 1.3, seed * 0.7)); vs = []
    for v in ICO_V:
        k = 1 + noise.noise(v * 1.6 + off) * (0.08 if CUTE else 0.22)
        vs.append((c[0] + v.x * k * s[0], c[1] + v.y * k * s[1], c[2] + v.z * k * s[2]))
    add(m, vs, ICO_F)
def cyl(m, c, r1, r2, h, seg=8):
    vs = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        vs.append((c[0] + math.cos(a) * r1, c[1] + math.sin(a) * r1, c[2] - h / 2))
    for i in range(seg):
        a = 2 * math.pi * i / seg
        vs.append((c[0] + math.cos(a) * r2, c[1] + math.sin(a) * r2, c[2] + h / 2))
    add(m, vs, [(i, (i + 1) % seg, seg + (i + 1) % seg, seg + i) for i in range(seg)] + [tuple(range(seg, 2 * seg))])
_n = [0]
def flat(m, vs):               # 위를 보는 평면 한 장. 겹치는 조각이 같은 높이에 놓이면 그늘이 검게 깨져 조금씩 띄운다
    _n[0] += 1; dz = (_n[0] % 40) * 0.0007; vs = [(x, y, z + dz) for x, y, z in vs]
    a = sum(vs[i][0] * vs[(i + 1) % len(vs)][1] - vs[(i + 1) % len(vs)][0] * vs[i][1] for i in range(len(vs)))
    add(m, vs if a > 0 else vs[::-1], [tuple(range(len(vs)))])
def strip(m, pts, width, z):
    for a, b in zip(pts, pts[1:]):
        dx, dz = b[0] - a[0], b[1] - a[1]; L = math.hypot(dx, dz)
        if L < 0.05: continue
        nx, nz = -dz / L * width / 2, dx / L * width / 2
        flat(m, [(a[0] + nx, -(a[1] + nz), z), (b[0] + nx, -(b[1] + nz), z), (b[0] - nx, -(b[1] - nz), z), (a[0] - nx, -(a[1] - nz), z)])
    for p in pts:
        flat(m, [(p[0] + math.cos(i * math.pi / 5) * width / 2, -p[1] + math.sin(i * math.pi / 5) * width / 2, z) for i in range(10)])
def tree(x, z, s=1.0, kind=None):
    kind = kind or random.choice(["A", "A", "B", "B", "C"])
    h = (3.2 + random.random() * 1.5) * s
    cyl("trunk", P(x, z, h / 2), 0.22 * s, 0.14 * s, h, 6)
    lm = "leaf" + kind; sd = random.random() * 50
    blob(lm, P(x, z, h + 1.4 * s), (2.4 * s, 2.3 * s, 1.9 * s), sd)
    blob("leafB" if kind == "A" else lm, P(x + 1.0 * s, z + 0.4 * s, h + 2.3 * s), (1.5 * s, 1.5 * s, 1.2 * s), sd + 3)
    blob(lm, P(x - 0.9 * s, z - 0.5 * s, h + 2.0 * s), (1.5 * s, 1.4 * s, 1.2 * s), sd + 7)
def lamp(x, z, yaw):
    cyl("dark", P(x, z, 3.5), 0.08, 0.06, 7.0, 6)
    c = P(x, z, 7.0) + Vector((math.cos(yaw) * 0.8, math.sin(yaw) * 0.8, 0))
    obox("dark", c, (1.8, 0.25, 0.14), yaw); obox("lamp", c + Vector((math.cos(yaw) * 0.5, math.sin(yaw) * 0.5, -0.1)), (0.8, 0.22, 0.05), yaw)
def car(x, z, yaw):
    m = random.choice(["carA", "carA", "carB", "carC", "carD", "carD"])
    obox(m, P(x, z, 0.72), (4.4, 1.85, 0.75), yaw)
    c = P(x, z, 1.38) - Vector((math.cos(yaw) * 0.2, math.sin(yaw) * 0.2, 0))
    obox("glass", c, (2.4, 1.66, 0.62), yaw); obox(m, c + Vector((0, 0, 0.33)), (2.2, 1.6, 0.06), yaw)
    for sx in (-1.4, 1.4):
        for sy in (-0.9, 0.9):
            o = P(x, z, 0.36) + Vector((math.cos(yaw) * sx - math.sin(yaw) * sy, math.sin(yaw) * sx + math.cos(yaw) * sy, 0))
            obox("dark", o, (0.7, 0.26, 0.7), yaw)
def edges(ring):
    ring = clean(ring); w = 1 if area(ring) >= 0 else -1; out = []
    for a, b in zip(ring, ring[1:] + ring[:1]):
        dx, dz = b[0] - a[0], b[1] - a[1]; L = math.hypot(dx, dz)
        if L > 1.2: out.append((a, b, L, (dz / L * w, -dx / L * w)))
    return out
def inside(p, ring):
    c = False; j = len(ring) - 1
    for i in range(len(ring)):
        a, b = ring[i], ring[j]
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]: c = not c
        j = i
    return c
def segdist(p, a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]; t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz + 1e-9)))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz)
def ringdist(p, ring): return min(segdist(p, a, b) for a, b in zip(ring, ring[1:] + ring[:1]))

# ── 단지 경계 ──
site = None
if SITE_TS != "-":
    src = open(SITE_TS).read(); body = src[src.index("SITE_RING"):]; body = body[body.index("= [") + 2:body.index("];")]
    site = [[float(a), float(b)] for a, b in re.findall(r"\[\s*(-?[\d.]+),\s*(-?[\d.]+)\s*\]", body)]
elif world.get("site"): site = world["site"]["ring"]
cores = [b for b in world["buildings"] if b["kind"] == "core"]
others = [b for b in world["buildings"] if b["kind"] != "core"]
CX, CZ = centroid([centroid(b["ring"]) for b in cores])

# ── 땅·도로 ──
obox("ground", (0, 0, -0.5), (9000, 9000, 1.0))
if site: prism("lawn", site, 0.0, 0.2)
roads = [p for p in world["paths"] if p["kind"] == "road"]
for p in world["paths"]:
    pts, w = p["points"], p["width"]
    if p["kind"] == "road":
        strip("walk", pts, w + 5.0, 0.06); strip("asphalt", pts, w, 0.12)
        if w >= 8:
            total = 0
            for a, b in zip(pts, pts[1:]):
                L = math.hypot(b[0] - a[0], b[1] - a[1])
                if L < 0.1: continue
                yaw = math.atan2(-(b[1] - a[1]), b[0] - a[0]); d = 4 - (total % 9); total += L
                if w >= 10: strip("yellow", [a, b], 0.3, 0.15)
                while d < L:
                    t = d / L; x, z = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
                    for off in ([-w / 4, w / 4] if w >= 10 else [0]):
                        obox("line", P(x - (b[1] - a[1]) / L * off, z + (b[0] - a[0]) / L * off, 0.15), (3.0, 0.16, 0.02), yaw)
                    d += 9
    else:
        strip("foot", pts, w + 0.6, 0.24 if site and inside(pts[0], site) else 0.1)
# 가로수·가로등·차
def clear_of_buildings(p, d=2.5):
    return all(math.hypot(p[0] - c[0], p[1] - c[1]) > r + d for c, r in BOUND)
BOUND = []
for b in world["buildings"]:
    c = centroid(b["ring"]); BOUND.append((c, max(math.hypot(p[0] - c[0], p[1] - c[1]) for p in b["ring"])))
for p in roads:
    pts, w = p["points"], p["width"]; walked = random.random() * 10; side = 1
    for a, b in zip(pts, pts[1:]):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        if L < 0.1: continue
        ux, uz = (b[0] - a[0]) / L, (b[1] - a[1]) / L; nx, nz = -uz, ux; yaw = math.atan2(-uz, ux)
        d = 0
        while d < L:
            x, z = a[0] + ux * d, a[1] + uz * d
            if math.hypot(x - CX, z - CZ) < 520:
                walked += 1
                if w >= 6 and walked % 11 < 1:
                    for s in (-1, 1):
                        q = (x + nx * s * (w / 2 + 1.6), z + nz * s * (w / 2 + 1.6))
                        if clear_of_buildings(q, -3) and not any(inside(q, bb["ring"]) for bb in world["buildings"] if math.hypot(q[0] - centroid(bb["ring"])[0], q[1] - centroid(bb["ring"])[1]) < 60):
                            tree(q[0], q[1], 0.85, random.choice(["A", "B"]))
                if w >= 8 and walked % 34 < 1:
                    side = -side; q = (x + nx * side * (w / 2 + 0.7), z + nz * side * (w / 2 + 0.7))
                    lamp(q[0], q[1], math.atan2(-(-nz * side), -nx * side))
                if w >= 6 and random.random() < (0.05 if w >= 10 else 0.022):
                    s = random.choice([-1, 1]); off = w / 4 if w >= 8 else w / 4.2
                    car(x + nx * s * off, z + nz * s * off, yaw + (0 if s < 0 else math.pi))
            d += 1.0

log("roads")
# ── 주변 건물 ──
PAL = ["beige", "grey", "brick", "beige", "grey", "grey", "beige"]
for b in others:
    ring = clean(b["ring"]); h = max(4.0, b["height"]); wall = random.choice(PAL)
    if abs(area(ring)) < 12: continue
    floors = max(1, int(h / 3.1)); fh = h / floors
    prism(wall, ring, 0, h, cap=False)
    for f in range(floors):
        z0 = f * fh
        prism("glass" if random.random() > 0.07 or not DUSK else "glasslit", grow(ring, 0.06), z0 + 1.0, z0 + fh - 0.5, cap=False)
        prism(wall, grow(ring, 0.16), z0 + fh - 0.32, z0 + fh, cap=False)
    # 창 사이 세로 띠
    for a, bb, L, n in edges(ring):
        k = max(1, int(L / 3.4))
        for i in range(k + 1):
            t = i / k; x, z = a[0] + (bb[0] - a[0]) * t + n[0] * 0.1, a[1] + (bb[1] - a[1]) * t + n[1] * 0.1
            obox(wall, P(x, z, h / 2), (0.9 if i in (0, k) else 0.5, 0.3, h), math.atan2(-(bb[1] - a[1]), bb[0] - a[0]))
    roof = "roofgreen" if b["kind"] in ("yes", "house", "residential") and random.random() < 0.6 else "roofgrey"
    prism(roof, grow(ring, -0.35), h - 0.05, h + 0.05)
    prism(wall, ring, h, h + 0.9, cap=False)
    c = centroid(ring)
    if inside(c, ring) and abs(area(ring)) > 120: obox(wall, P(c[0], c[1], h + 1.4), (4.0, 3.2, 2.8), random.random())

log("context")
# ── 단지 동(상세) ──
FLOOR = 2.9
for bi, b in enumerate(cores):
    ring = clean(b["ring"]); h = b["height"]; floors = int(h / FLOOR); es = edges(ring)
    prism("cream", ring, 0, h, cap=False)
    prism("stone", grow(ring, 0.22), 0, FLOOR * 2 + 0.2, cap=False)              # 저층 석재
    prism("charcoal", grow(ring, 0.12), h - FLOOR * 2, h, cap=False)             # 상부 띠
    prism("roofgrey", ring, h - 0.02, h + 0.02); prism("white", ring, h, h + 1.3, cap=False)  # 파라펫
    for f in range(1, floors + 1):                                                # 층 슬래브 선
        prism("white", grow(ring, 0.3), f * FLOOR - 0.16, f * FLOOR + 0.04, cap=False)
    longest = max(es, key=lambda e: e[2])
    for a, bb, L, n in es:
        yaw = math.atan2(-(bb[1] - a[1]), bb[0] - a[0]); ux, uz = (bb[0] - a[0]) / L, (bb[1] - a[1]) / L
        def at(d, out, zc): return P(a[0] + ux * d + n[0] * out, a[1] + uz * d + n[1] * out, zc)
        if L < 5:
            obox("charcoal", at(L / 2, 0.12, h / 2), (L * 0.6, 0.3, h - 1), yaw); continue
        wide = L >= 13; bay = 4.2 if wide else 3.4; k = max(1, int(L / bay)); bw = L / k
        for i in range(k + 1):                                                    # 세로 기둥선
            obox("white" if i % 2 == 0 else "accent" if (wide and i == 1) else "white", at(i * bw, 0.3, h / 2), (0.55, 0.5, h), yaw)
        for i in range(k):
            for f in range(floors):
                zc = f * FLOOR + 1.45; d = (i + 0.5) * bw
                if a is longest[0] and f == 0 and abs(d - L / 2) < 4: continue
                lit = "glasslit" if DUSK and random.random() < 0.42 else "glass"
                if wide:   # 확장형 발코니: 전폭 창 + 하부 패널 + 난간
                    obox(lit, at(d, 0.16, zc + 0.25), (bw - 0.75, 0.12, 1.85), yaw)
                    obox("frame", at(d, 0.2, zc + 0.25), (0.1, 0.14, 1.85), yaw)
                    obox("frame", at(d, 0.2, zc + 1.2), (bw - 0.7, 0.14, 0.09), yaw)
                    obox("steel", at(d, 0.34, zc - 0.55), (bw - 0.8, 0.06, 0.06), yaw)
                else:
                    obox("frame", at(d, 0.14, zc + 0.2), (1.9, 0.16, 1.7), yaw)
                    obox(lit, at(d, 0.2, zc + 0.2), (1.66, 0.12, 1.46), yaw)
                    obox("frame", at(d, 0.26, zc + 0.2), (0.07, 0.06, 1.46), yaw)
                    if random.random() < 0.18: obox("steel", at(d + 1.25, 0.42, zc - 0.5), (0.85, 0.5, 0.65), yaw)
    # 현관
    a, bb, L, n = longest; yaw = math.atan2(-(bb[1] - a[1]), bb[0] - a[0]); mx, mz = (a[0] + bb[0]) / 2, (a[1] + bb[1]) / 2
    obox("charcoal", P(mx + n[0] * 2.2, mz + n[1] * 2.2, 3.6), (8.5, 4.6, 0.4), yaw)
    obox("glass", P(mx + n[0] * 0.3, mz + n[1] * 0.3, 1.7), (6.0, 0.2, 3.2), yaw)
    obox("lamp", P(mx + n[0] * 2.2, mz + n[1] * 2.2, 3.37), (5.0, 0.6, 0.06), yaw)
    for s in (-3.8, 3.8):
        obox("stone", P(mx + n[0] * 4.1 + math.cos(yaw) * s, mz + n[1] * 4.1 - math.sin(yaw) * s, 1.7), (0.5, 0.5, 3.4), yaw)
    # 옥탑·옥상 조형물
    best, room = centroid(ring), 0
    xs = [p[0] for p in ring]; zs = [p[1] for p in ring]
    x = min(xs) + 1
    while x < max(xs):
        z = min(zs) + 1
        while z < max(zs):
            if inside((x, z), ring):
                r = ringdist((x, z), ring)
                if r > room: best, room = (x, z), r
            z += 1.5
        x += 1.5
    s = min(1.0, room / 4.0)
    obox("cream", P(best[0], best[1], h + 2.2), (9 * s, 6 * s, 4.4), yaw); obox("charcoal", P(best[0], best[1], h + 4.5), (9.8 * s, 6.8 * s, 0.3), yaw)
    for dx in (-1, 1):
        for dy in (-1, 1):
            o = P(best[0], best[1], h + 6.2) + Vector((math.cos(yaw) * dx * 5.6 * s - math.sin(yaw) * dy * 3.9 * s, math.sin(yaw) * dx * 5.6 * s + math.cos(yaw) * dy * 3.9 * s, 0))
            obox("steel", o, (0.3, 0.3, 3.4), yaw)
    for dz in (0.0,):
        obox("steel", P(best[0], best[1], h + 7.9), (12.0 * s, 0.3, 0.3), yaw); obox("steel", P(best[0], best[1], h + 7.9), (0.3, 8.4 * s, 0.3), yaw)
    for dy in (-1, 1):
        o = P(best[0], best[1], h + 7.9) + Vector((-math.sin(yaw) * dy * 3.9 * s, math.cos(yaw) * dy * 3.9 * s, 0)); obox("steel", o, (12.0 * s, 0.3, 0.3), yaw)
    # 측벽 동 번호
    gable = min([e for e in es if e[2] >= 8] or es, key=lambda e: e[2]); a, bb, L, n = gable
    cu = bpy.data.curves.new(f"num{bi}", "FONT"); cu.body = re.sub(r"\D", "", b["name"]) or str(bi + 1); cu.size = min(5.0, L * 0.3); cu.align_x = "CENTER"; cu.extrude = 0.03
    ob = bpy.data.objects.new(f"num{bi}", cu); scene.collection.objects.link(ob); ob.data.materials.append(M["charcoal"])
    nn = Vector((n[0], -n[1], 0)); up = Vector((0, 0, 1)); rt = (-nn).cross(up)
    ob.matrix_world = Matrix.Translation(P((a[0] + bb[0]) / 2 + n[0] * 0.5, (a[1] + bb[1]) / 2 + n[1] * 0.5, h - FLOOR * 2 - cu.size * 1.6)) @ Matrix((rt, up, nn)).transposed().to_4x4()

log("cores")
# ── 단지 조경 ──
if site:
    xs = [p[0] for p in site]; zs = [p[1] for p in site]; inner = [p for p in world["paths"] if p["kind"] != "road"]
    x = min(xs)
    while x < max(xs):
        z = min(zs)
        while z < max(zs):
            p = (x + random.uniform(-2.5, 2.5), z + random.uniform(-2.5, 2.5))
            if inside(p, site) and ringdist(p, site) > 3 and random.random() > 0.3 \
               and all(not inside(p, c["ring"]) and ringdist(p, c["ring"]) > 4.5 for c in cores) \
               and all(segdist(p, a, b) > pp["width"] / 2 + 2 for pp in inner for a, b in zip(pp["points"], pp["points"][1:]) if abs(a[0] - p[0]) < 40 and abs(a[1] - p[1]) < 40):
                tree(p[0], p[1], random.uniform(0.8, 1.2))
            z += 7.5
        x += 7.5

log("garden")
total = 0
for k in M:
    if not V[k]: continue
    me = bpy.data.meshes.new(k); me.from_pydata(V[k], [], F[k]); me.update()
    total += len(me.polygons)
    if k not in ("asphalt", "walk", "foot", "yellow"):
        bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:]); bm.to_mesh(me); bm.free()
    if CUTE and k.startswith(("leaf", "car")):
        for poly in me.polygons: poly.use_smooth = True
    me.materials.append(M[k]); scene.collection.objects.link(bpy.data.objects.new(k, me))
log("meshes", total)

# ── 조명·카메라·렌더 ──
w = bpy.data.worlds.new("sky"); scene.world = w; w.use_nodes = True
bg = w.node_tree.nodes["Background"]; sky = w.node_tree.nodes.new("ShaderNodeTexSky")
w.node_tree.links.new(sky.outputs[0], bg.inputs[0])
def light(elev, rot, sun_strength, bg_strength, color=(1, 0.96, 0.9)):
    for attr, val in (("sun_elevation", math.radians(elev)), ("sun_rotation", math.radians(rot)), ("sun_intensity", 0.4)):
        try: setattr(sky, attr, val)
        except Exception: pass
    bg.inputs[1].default_value = bg_strength
    old = bpy.data.objects.get("sun")
    if old: bpy.data.objects.remove(old)
    ld = bpy.data.lights.new("sun", "SUN"); ld.energy = sun_strength; ld.angle = math.radians(2.5); ld.color = color
    ob = bpy.data.objects.new("sun", ld); scene.collection.objects.link(ob)
    ob.rotation_euler = (math.radians(90 - elev), 0, math.radians(rot))
scene.render.engine = "CYCLES"; scene.cycles.device = "CPU"; scene.cycles.samples = int(__import__("os").environ.get("SAMPLES", "48"))
scene.cycles.use_adaptive_sampling = True; scene.cycles.max_bounces = 4
try: scene.cycles.use_denoising = True
except Exception: pass
scene.render.resolution_x, scene.render.resolution_y = 1600, 900
scene.view_settings.exposure = -1.1
scene.render.threads_mode = "FIXED"; scene.render.threads = 4
try: scene.view_settings.view_transform = "AgX"; scene.view_settings.look = "AgX - Medium High Contrast"
except Exception: pass
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scene.collection.objects.link(cam); scene.camera = cam
cam.data.clip_end = 5000
def shoot(name, pos, target, lens):
    cam.location = pos; cam.data.lens = lens
    cam.rotation_euler = (Vector(target) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = f"{OUT}/{name}.png"; log("render start", name); bpy.ops.render.render(write_still=True); log("DONE", name)
C = P(CX, CZ, 0)
for v in VIEWS:
    if v == "aerial":
        light(40, 215, 3.2, 0.3); shoot(v, C + Vector((190, -270, 185)), C + Vector((0, 15, 22)), 40)
    elif v == "street":
        light(34, 240, 3.2, 0.3)
        rd = max((p for p in roads if p["width"] >= 10), key=lambda p: -min(math.hypot(q[0] - CX, q[1] - CZ) for q in p["points"]))
        q = min(rd["points"], key=lambda q: abs(math.hypot(q[0] - CX, q[1] - CZ) - 170))
        shoot(v, P(q[0], q[1], 13), C + Vector((0, 0, 30)), 22)
    elif v == "dusk":
        scene.view_settings.exposure = 0.6; light(4, 285, 1.0, 0.25, (1, 0.6, 0.4)); shoot(v, C + Vector((-230, -280, 120)), C + Vector((0, 0, 38)), 36)
    elif v == "cute_aerial":   # 먼 망원 + 얕은 심도 = 미니어처 느낌
        scene.view_settings.exposure = -1.9; light(46, 215, 2.4, 0.3, (1, 0.96, 0.88))
        cam.data.dof.use_dof = True; cam.data.dof.focus_distance = (Vector((300, -430, 330)) - Vector((0, 15, 25))).length; cam.data.dof.aperture_fstop = 0.9
        shoot(v, C + Vector((300, -430, 330)), C + Vector((0, 15, 25)), 85)
    elif v == "cute_street":
        scene.view_settings.exposure = -1.9; light(42, 235, 2.4, 0.3, (1, 0.96, 0.88))
        rd = max((p for p in roads if p["width"] >= 10), key=lambda p: -min(math.hypot(q[0] - CX, q[1] - CZ) for q in p["points"]))
        q = min(rd["points"], key=lambda q: abs(math.hypot(q[0] - CX, q[1] - CZ) - 190))
        cam.data.dof.use_dof = True; cam.data.dof.focus_distance = 150; cam.data.dof.aperture_fstop = 1.4
        shoot(v, P(q[0], q[1], 34) + (P(q[0], q[1], 0) - C).normalized() * 60, C + Vector((0, 0, 18)), 30)
    elif v == "close":
        light(40, 200, 3.2, 0.3); shoot(v, C + Vector((95, -150, 60)), C + Vector((0, 10, 22)), 32)
