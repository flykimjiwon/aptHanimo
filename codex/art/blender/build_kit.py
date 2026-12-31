"""한바퀴 동네 소품·입면 부품 키트를 Blender(bpy)로 굽는다.

실행:  python build_kit.py <out.glb> <report.json>
- 모든 부품은 원점 기준, Blender -Y 가 건물 바깥(glTF +Z).
- 재질 이름이 곧 팔레트 칸 이름이다(런타임이 색을 입힌다).
- 이름이 _far 로 끝나는 부품은 단지 전체가 보일 때 쓰는 가벼운 모양이다.
- 이름이 _tiny 로 끝나는 부품은 큰 단지 전체가 보일 때(1m가 1화소쯤) 쓰는 더 가벼운 모양이다.
- 실측 자료가 아니라 연출용 모형이다.
"""
import json, math, random, sys
import bpy, bmesh
from mathutils import Vector, Matrix, noise

OUT, REPORT = sys.argv[-2], sys.argv[-1]
SLOTS = ["wall", "trim", "glass", "accent", "roof", "metal", "dark", "soil",
         "tree", "leaf", "blossom", "wood", "lamp", "path", "play"]
LEAFY = {"tree", "leaf", "blossom"}
bpy.ops.wm.read_factory_settings(use_empty=True)
MATS = {}
for name in SLOTS:
    m = bpy.data.materials.new(name)
    MATS[name] = m


def thin(bm, layer, keep):
    """둥근 수관 면만 keep 비율로 줄인 새 bmesh 를 돌려준다. 줄기와 원뿔은 그대로 둔다."""
    crown, rest = bm.copy(), bm.copy()
    bmesh.ops.delete(crown, geom=[f for f in crown.faces if not f[crown.faces.layers.int[layer.name]]], context="FACES")
    bmesh.ops.delete(rest, geom=[f for f in rest.faces if f[rest.faces.layers.int[layer.name]]], context="FACES")
    full, kept = bpy.data.meshes.new("full"), bpy.data.meshes.new("kept")
    crown.to_mesh(full)
    rest.to_mesh(kept)
    crown.free()
    rest.free()
    ob = bpy.data.objects.new("full", full)
    bpy.context.scene.collection.objects.link(ob)
    ob.modifiers.new("thin", "DECIMATE").ratio = keep
    light = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    out = bmesh.new()
    out.from_mesh(kept)
    out.from_mesh(light)
    bpy.data.objects.remove(ob)
    for me in (full, kept, light):
        bpy.data.meshes.remove(me)
    bm.free()
    return out


class Part:
    def __init__(self, name, far=False):
        self.name, self.bm, self.used, self.far = name, bmesh.new(), [], far
        self.round = self.bm.faces.layers.int.new("round")

    def _slot(self, mat):
        if mat not in self.used:
            self.used.append(mat)
        return self.used.index(mat)

    def _tag(self, geom, mat):
        i = self._slot(mat)
        for f in geom:
            if isinstance(f, bmesh.types.BMFace):
                f.material_index = i

    def box(self, mat, c, s, rot=None):
        r = bmesh.ops.create_cube(self.bm, size=1.0)
        vs = r["verts"]
        bmesh.ops.scale(self.bm, vec=Vector(s), verts=vs)
        if rot:
            bmesh.ops.rotate(self.bm, cent=(0, 0, 0), matrix=Matrix.Rotation(rot[1], 3, rot[0]), verts=vs)
        bmesh.ops.translate(self.bm, vec=Vector(c), verts=vs)
        self._tag({f for v in vs for f in v.link_faces}, mat)

    def cyl(self, mat, c, r1, r2, h, seg=8, rot=None, cap=True):
        if self.far and mat in LEAFY:
            seg = 5
        r = bmesh.ops.create_cone(self.bm, cap_ends=cap, segments=seg, radius1=r1, radius2=r2, depth=h)
        vs = r["verts"]
        if rot:
            bmesh.ops.rotate(self.bm, cent=(0, 0, 0), matrix=Matrix.Rotation(rot[1], 3, rot[0]), verts=vs)
        bmesh.ops.translate(self.bm, vec=Vector(c), verts=vs)
        self._tag({f for v in vs for f in v.link_faces}, mat)

    def blob(self, mat, c, s, seed=0, rough=0.18, sub=2):
        r = bmesh.ops.create_icosphere(self.bm, subdivisions=sub, radius=1.0)
        vs = r["verts"]
        for v in vs:
            n = noise.noise(v.co * 1.7 + Vector((seed * 3.1, seed * 1.7, seed)))
            v.co *= 1 + n * rough
        bmesh.ops.scale(self.bm, vec=Vector(s), verts=vs)
        bmesh.ops.translate(self.bm, vec=Vector(c), verts=vs)
        faces = {f for v in vs for f in v.link_faces}
        self._tag(faces, mat)
        for f in faces:
            f[self.round] = 1

    def lump(self, mat, c, s):
        """여덟 면짜리 덩어리. 몇 화소로 보일 때의 수관."""
        vs = [self.bm.verts.new(v) for v in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))]
        for x in (0, 1):
            for y in (2, 3):
                for z in (4, 5):
                    order = (x, y, z) if (x + y + z) % 2 else (x, z, y)
                    self.bm.faces.new([vs[i] for i in order])
        bmesh.ops.recalc_face_normals(self.bm, faces=list({f for v in vs for f in v.link_faces}))
        bmesh.ops.scale(self.bm, vec=Vector(s), verts=vs)
        bmesh.ops.translate(self.bm, vec=Vector(c), verts=vs)
        self._tag({f for v in vs for f in v.link_faces}, mat)

    def finish(self, keep=None):
        bmesh.ops.triangulate(self.bm, faces=self.bm.faces[:])
        if keep is not None:
            self.bm = thin(self.bm, self.round, keep)
        self.bm.normal_update()
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        for mat in self.used:
            me.materials.append(MATS[mat])
        ob = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(ob)
        # 결함 점검: 완전히 겹친 면(같은 중심·같은 법선), 넓이 0 면
        seen, dup, zero = set(), 0, 0
        for f in self.bm.faces:
            if f.calc_area() < 1e-7:
                zero += 1
            c = f.calc_center_median()
            key = (round(c.x, 3), round(c.y, 3), round(c.z, 3), round(abs(f.normal.x), 2), round(abs(f.normal.y), 2), round(abs(f.normal.z), 2))
            dup += key in seen
            seen.add(key)
        lo = Vector((min(v.co.x for v in self.bm.verts), min(v.co.y for v in self.bm.verts), min(v.co.z for v in self.bm.verts)))
        hi = Vector((max(v.co.x for v in self.bm.verts), max(v.co.y for v in self.bm.verts), max(v.co.z for v in self.bm.verts)))
        info = {"triangles": len(self.bm.faces), "overlapping_faces": dup, "zero_area_faces": zero,
                "size": [round(hi.x - lo.x, 2), round(hi.y - lo.y, 2), round(hi.z - lo.z, 2)], "materials": self.used}
        self.bm.free()
        return info


report = {}
def part(name, build):
    p = Part(name)
    build(p)
    report[name] = p.finish()

def far_part(name, build, keep=None):
    """같은 부품의 가벼운 모양. keep 을 주면 둥근 수관의 면을 그 비율만 남긴다."""
    p = Part(f"{name}_far", far=True)
    build(p)
    report[p.name] = p.finish(keep)

# ───────── 입면 부품 (폭 4.3, 층고 4.4 격자에 맞춤. y<0 이 바깥) ─────────
def bay_window(p):
    p.box("trim", (0, -0.16, 0), (2.5, 0.32, 2.7))          # 틀
    p.box("glass", (-0.58, -0.36, 0.05), (1.0, 0.1, 2.2))   # 왼쪽 유리
    p.box("glass", (0.58, -0.36, 0.05), (1.0, 0.1, 2.2))    # 오른쪽 유리
    p.box("trim", (0, -0.42, -1.42), (2.8, 0.5, 0.16))      # 창대
part("bay_window", bay_window)

def bay_balcony(p):
    p.box("trim", (0, -0.14, 0.1), (3.5, 0.28, 2.8))
    for x in (-0.86, 0.86):
        p.box("glass", (x, -0.32, 0.38), (1.5, 0.1, 1.9))
    p.box("wall", (0, -0.5, -1.5), (3.8, 0.9, 0.2))          # 발코니 바닥판
    p.box("wall", (0, -0.9, -1.0), (3.8, 0.12, 0.85))        # 난간벽
    p.box("metal", (0, -0.9, -0.5), (3.86, 0.16, 0.08))      # 난간 손잡이
part("bay_balcony", bay_balcony)

def ac_unit(p):
    p.box("metal", (0, -0.42, 0), (1.05, 0.55, 0.8))
    p.cyl("dark", (0, -0.71, 0), 0.3, 0.3, 0.04, 10, ("X", math.pi / 2))
    p.box("dark", (0, -0.42, -0.46), (1.25, 0.7, 0.08))
part("ac_unit", ac_unit)

def entrance(p):
    p.box("accent", (0, -1.6, 3.35), (7.2, 3.4, 0.4))        # 캐노피
    p.box("trim", (0, -1.6, 3.6), (6.6, 3.0, 0.14))
    for x in (-3.1, 3.1):
        p.box("trim", (x, -2.9, 1.6), (0.42, 0.42, 3.3))    # 기둥
    p.box("dark", (0, -0.12, 1.5), (4.6, 0.3, 3.0))          # 문틀
    for x in (-1.1, 1.1):
        p.box("glass", (x, -0.3, 1.45), (2.0, 0.1, 2.7))
    p.box("lamp", (0, -1.6, 3.12), (3.0, 0.5, 0.08))        # 캐노피 조명
    p.box("path", (0, -1.9, 0.1), (7.4, 3.9, 0.22))          # 현관 바닥
    p.box("path", (0, -4.0, 0.04), (5.6, 0.7, 0.1))
part("entrance", entrance)

def roof_core(p):
    p.box("wall", (0, 0, 1.5), (6.4, 4.6, 3.0))              # 승강기 기계실
    p.box("roof", (0, 0, 3.12), (7.0, 5.2, 0.3))
    for x in (-1.8, 0, 1.8):
        p.box("dark", (x, -2.33, 1.7), (1.1, 0.08, 1.0))    # 환기 루버
    p.cyl("metal", (4.6, 0.4, 1.3), 1.25, 1.25, 2.2, 12)    # 물탱크
    p.cyl("metal", (4.6, 0.4, 2.55), 1.25, 0.2, 0.4, 12)
    p.box("dark", (4.6, 0.4, 0.12), (2.2, 2.2, 0.24))
    p.cyl("metal", (-2.4, 1.2, 4.6), 0.05, 0.05, 2.8, 6)    # 피뢰침
    p.box("metal", (-4.5, -0.6, 0.45), (1.5, 1.0, 0.9))     # 실외기
    p.box("metal", (-4.5, 1.0, 0.45), (1.5, 1.0, 0.9))
part("roof_core", roof_core)

# ───────── 나무·식재 ─────────
def tree_zelkova(p):   # 느티나무형: 넓은 수관
    p.cyl("soil", (0, 0, 1.9), 0.42, 0.26, 3.8, 7)
    p.cyl("soil", (0.5, 0.1, 3.9), 0.16, 0.1, 1.8, 5, ("Y", 0.6))
    p.cyl("soil", (-0.45, -0.2, 3.9), 0.16, 0.1, 1.7, 5, ("Y", -0.55))
    p.blob("tree", (0, 0, 5.6), (3.0, 2.9, 2.2), 1)
    p.blob("leaf", (1.5, 0.5, 6.5), (1.9, 1.8, 1.5), 2)
    p.blob("leaf", (-1.5, -0.6, 6.3), (1.8, 1.9, 1.5), 3)
    p.blob("tree", (0.2, -1.3, 4.9), (1.7, 1.6, 1.3), 4)
    p.blob("leaf", (-0.2, 0.3, 7.5), (1.6, 1.6, 1.3), 5)
part("tree_zelkova", tree_zelkova)
far_part("tree_zelkova", tree_zelkova, 0.38)

def tree_zelkova_tiny(p):
    p.cyl("soil", (0, 0, 1.9), 0.42, 0.26, 3.8, 3, cap=False)
    p.blob("tree", (0, 0, 5.6), (3.3, 3.2, 2.4), 1, sub=1)
    p.lump("leaf", (0.3, 0, 7.1), (2.5, 2.4, 1.5))
part("tree_zelkova_tiny", tree_zelkova_tiny)

def tree_pine(p):      # 소나무형: 층층 수관
    p.cyl("soil", (0, 0, 2.6), 0.34, 0.16, 5.2, 7)
    for i, (z, r) in enumerate(((3.0, 2.4), (4.5, 2.0), (5.9, 1.55), (7.2, 1.05))):
        p.cyl("tree" if i % 2 == 0 else "leaf", (0, 0, z), r, r * 0.22, 2.0, 8)
    p.cyl("leaf", (0, 0, 8.5), 0.6, 0.02, 1.4, 7)
part("tree_pine", tree_pine)
far_part("tree_pine", tree_pine)

def tree_pine_tiny(p):
    p.cyl("soil", (0, 0, 1.4), 0.34, 0.22, 2.8, 3, cap=False)
    p.cyl("tree", (0, 0, 4.2), 2.4, 0.9, 3.6, 5, cap=False)
    p.cyl("leaf", (0, 0, 7.4), 1.5, 0.02, 3.6, 5, cap=False)
part("tree_pine_tiny", tree_pine_tiny)

def tree_cherry(p):    # 벚나무형: 꽃 수관
    p.cyl("soil", (0, 0, 1.5), 0.3, 0.2, 3.0, 7)
    p.cyl("soil", (0.55, 0, 3.3), 0.14, 0.08, 1.8, 5, ("Y", 0.7))
    p.cyl("soil", (-0.5, 0.2, 3.3), 0.14, 0.08, 1.7, 5, ("Y", -0.7))
    p.blob("blossom", (0, 0, 4.6), (2.4, 2.3, 1.7), 11)
    p.blob("blossom", (1.4, 0.3, 5.1), (1.5, 1.4, 1.1), 12)
    p.blob("blossom", (-1.3, -0.4, 5.0), (1.5, 1.5, 1.1), 13)
    p.blob("leaf", (0.1, 0.6, 5.8), (1.3, 1.3, 0.9), 14)
part("tree_cherry", tree_cherry)
far_part("tree_cherry", tree_cherry, 0.38)

def tree_cherry_tiny(p):
    p.cyl("soil", (0, 0, 1.5), 0.3, 0.2, 3.0, 3, cap=False)
    p.blob("blossom", (0, 0, 4.7), (2.7, 2.6, 1.8), 11, sub=1)
    p.lump("leaf", (0.1, 0.5, 5.9), (1.4, 1.4, 0.8))
part("tree_cherry_tiny", tree_cherry_tiny)

def shrub(p):
    p.blob("tree", (0, 0, 0.55), (1.1, 1.0, 0.7), 21, 0.22, 1)
    p.blob("leaf", (0.7, 0.3, 0.45), (0.7, 0.7, 0.5), 22, 0.22, 1)
    p.blob("leaf", (-0.6, -0.3, 0.5), (0.7, 0.6, 0.55), 23, 0.22, 1)
part("shrub", shrub)

def shrub_far(p):      # 덩어리 둘로
    p.blob("tree", (0.05, 0, 0.55), (1.15, 1.05, 0.72), 21, 0.22, 1)
    p.blob("leaf", (0.1, 0.05, 0.5), (1.3, 0.75, 0.52), 22, 0.22, 1)
part("shrub_far", shrub_far)

def shrub_tiny(p):
    p.lump("tree", (0.05, 0, 0.5), (1.25, 1.1, 0.78))
    p.lump("leaf", (0.15, 0.05, 0.62), (1.0, 0.7, 0.5))
part("shrub_tiny", shrub_tiny)

def flowerbed(p):
    p.box("wood", (0, 0, 0.2), (3.2, 1.4, 0.4))
    p.box("soil", (0, 0, 0.42), (2.9, 1.1, 0.06))
    random.seed(7)
    for i in range(9):
        x, y = -1.2 + (i % 5) * 0.6 + random.uniform(-.1, .1), -0.3 + (i // 5) * 0.6
        p.blob("blossom" if i % 2 else "leaf", (x, y, 0.62), (0.3, 0.3, 0.24), 30 + i, 0.2, 1)
part("flowerbed", flowerbed)

# ───────── 시설물 ─────────
def lamp(p):
    p.cyl("dark", (0, 0, 0.15), 0.26, 0.2, 0.3, 8)
    p.cyl("dark", (0, 0, 2.4), 0.09, 0.07, 4.5, 6)
    p.box("dark", (0.45, 0, 4.6), (1.1, 0.1, 0.1))
    p.box("dark", (0.95, 0, 4.52), (0.7, 0.34, 0.14))
    p.box("lamp", (0.95, 0, 4.43), (0.56, 0.24, 0.06))
part("lamp", lamp)

def lamp_tiny(p):      # 등만 남긴다. 밤 테마에서 점으로 보인다.
    p.box("lamp", (0.95, 0, 4.43), (0.56, 0.24, 0.06))
part("lamp_tiny", lamp_tiny)

def bench(p):
    for y in (-0.22, 0, 0.22):
        p.box("wood", (0, y, 0.5), (1.9, 0.17, 0.07))
    for z in (0.78, 1.0):
        p.box("wood", (0, 0.36, z), (1.9, 0.07, 0.16))
    for x in (-0.8, 0.8):
        p.box("dark", (x, 0, 0.24), (0.09, 0.6, 0.48))
        p.box("dark", (x, 0.36, 0.78), (0.09, 0.07, 0.62))
part("bench", bench)

def pavilion(p):       # 정자
    p.cyl("path", (0, 0, 0.18), 3.4, 3.4, 0.36, 8)
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2
        p.cyl("wood", (2.4 * math.cos(a), 2.4 * math.sin(a), 1.75), 0.17, 0.17, 2.8, 8)
    p.box("wood", (0, 0, 3.2), (5.2, 5.2, 0.24))
    p.cyl("roof", (0, 0, 4.1), 4.3, 0.5, 1.6, 4, ("Z", math.pi / 4))
    p.cyl("accent", (0, 0, 5.05), 0.3, 0.1, 0.5, 6)
    for x in (-1.7, 1.7):
        p.box("wood", (x, 0, 0.72), (0.5, 3.0, 0.1))
part("pavilion", pavilion)

def playground(p):
    p.cyl("play", (0, 0, 0.06), 5.2, 5.2, 0.12, 14)          # 탄성 바닥
    p.box("wood", (-1.6, 0, 1.5), (1.8, 1.8, 0.16))          # 조합놀이대 단
    for x in (-2.4, -0.8):
        for y in (-0.8, 0.8):
            p.cyl("accent", (x, y, 1.5), 0.08, 0.08, 3.0, 6)
    p.cyl("roof", (-1.6, 0, 3.4), 1.6, 0.1, 0.9, 4, ("Z", math.pi / 4))
    p.box("lamp", (0.75, 0, 0.82), (3.0, 0.8, 0.1), ("Y", 0.47))   # 미끄럼틀
    for y in (-0.42, 0.42):
        p.box("accent", (0.75, y, 0.94), (3.0, 0.06, 0.26), ("Y", 0.47))
    # 그네
    for x in (1.2, 3.8):
        p.cyl("metal", (x, -2.6, 1.25), 0.06, 0.06, 2.6, 6, ("X", 0.28))
        p.cyl("metal", (x, -3.6, 1.25), 0.06, 0.06, 2.6, 6, ("X", -0.28))
    p.cyl("metal", (2.5, -3.1, 2.48), 0.06, 0.06, 2.8, 6, ("Y", math.pi / 2))
    for x in (1.9, 3.1):
        p.box("dark", (x, -3.1, 1.5), (0.03, 0.03, 1.9))
        p.box("dark", (x + 0.36, -3.1, 1.5), (0.03, 0.03, 1.9))
        p.box("accent", (x + 0.18, -3.1, 0.55), (0.5, 0.24, 0.05))
    # 시소
    p.box("wood", (-1.2, 3.0, 0.62), (3.2, 0.3, 0.08), ("Y", 0.14))
    p.cyl("metal", (-1.2, 3.0, 0.3), 0.2, 0.12, 0.6, 6)
part("playground", playground)

def gate(p):           # 문주
    for x in (-5.2, 5.2):
        p.box("wall", (x, 0, 2.4), (1.5, 1.5, 4.8))
        p.box("accent", (x, 0, 4.95), (1.8, 1.8, 0.3))
        p.box("lamp", (x, -0.78, 3.6), (0.7, 0.06, 0.7))
    p.box("trim", (0, 0, 5.4), (12.4, 1.0, 0.6))
    p.box("dark", (0, -0.53, 5.4), (6.0, 0.06, 0.34))
part("gate", gate)

def car(p):
    p.box("accent", (0, 0, 0.62), (4.2, 1.8, 0.7))
    p.box("glass", (-0.15, 0, 1.22), (2.3, 1.62, 0.6))
    p.box("accent", (-0.15, 0, 1.55), (2.1, 1.56, 0.08))
    for x in (-1.35, 1.35):
        for y in (-0.88, 0.88):
            p.cyl("dark", (x, y, 0.36), 0.36, 0.36, 0.24, 10, ("X", math.pi / 2))
    p.box("lamp", (2.11, 0, 0.7), (0.04, 1.4, 0.16))
part("car", car)

bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_apply=True, export_yup=True,
                          export_materials="EXPORT", export_normals=True, export_texcoords=False)
total = {"blender": bpy.app.version_string, "parts": report,
         "triangles": sum(v["triangles"] for v in report.values()),
         "overlapping_faces": sum(v["overlapping_faces"] for v in report.values()),
         "zero_area_faces": sum(v["zero_area_faces"] for v in report.values())}
json.dump(total, open(REPORT, "w"), ensure_ascii=False, indent=1)
print("KIT", total["triangles"], "tris, overlap", total["overlapping_faces"], "zero", total["zero_area_faces"])
