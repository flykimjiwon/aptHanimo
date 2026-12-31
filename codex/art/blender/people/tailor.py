"""몸 위에 옷·머리·신발을 거리장(SDF)으로 재단한다. 모두 직접 만든 형상이다."""

from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Callable

import numpy as np
from human import Source, joint, skeleton
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes

FAR = 0.14
FINGERS = ("thumb", "index", "middle", "ring", "pinky")
Paint = Callable[[np.ndarray, np.ndarray], np.ndarray]


@dataclass
class Part:
    """높은 밀도의 면과, 화소마다 색을 정하는 함수."""

    name: str
    verts: np.ndarray
    faces: np.ndarray
    normals: np.ndarray
    paint: Paint
    tris: int
    weights: np.ndarray
    texel: float = 1.0
    cylinder: tuple | None = None
    bright: Callable | None = None  # 그늘을 덜 굽을 곳(0~1)
    like: tuple | None = None  # (부품 이름, 옮길 거리): 그늘을 그 부품의 같은 자리에서 가져온다


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def capsule(p, a, b, ra, rb=None):
    a, b = np.asarray(a, float), np.asarray(b, float)
    rb = ra if rb is None else rb
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(p - (a + t[..., None] * ab), axis=-1) - (ra + (rb - ra) * t)


def ellipsoid(p, c, r):
    r = np.asarray(r, float)
    q = (p - np.asarray(c, float)) / r
    n = np.linalg.norm(q, axis=-1)
    return (n - 1) * r.min()


def box(p, c, half, r=0.0):
    q = np.abs(p - np.asarray(c, float)) - (np.asarray(half, float) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(axis=-1), 0) - r


def grid(lo, hi, cell):
    axes = [np.arange(a, b + cell, cell) for a, b in zip(lo, hi)]
    return np.stack(np.meshgrid(*axes, indexing="ij"), axis=-1), np.array([a[0] for a in axes])


def contour(values, origin, cell):
    padded = np.pad(values, 1, constant_values=FAR)
    v, f, n, _ = marching_cubes(padded, 0.0, spacing=(cell,) * 3)
    return v + origin - cell, f[:, ::-1].copy(), n


def triangulate(faces):
    out = []
    for f in faces:
        out += [(f[0], f[i], f[i + 1]) for i in range(1, len(f) - 1)]
    return np.array(out)


def surface_samples(v, faces, n=4):
    """면마다 고르게 점을 뿌린다. 점, 법선, 원래 정점 번호(가중치용)를 돌려준다."""
    t = triangulate(faces)
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    vn = vertex_normals(v, t)
    pts, nrm, ids, bar = [], [], [], []
    for i in range(n):
        for j in range(n - i):
            u, w = (i + 1 / 3) / n, (j + 1 / 3) / n
            k = 1 - u - w
            pts.append(a * k + b * u + c * w)
            m = vn[t[:, 0]] * k + vn[t[:, 1]] * u + vn[t[:, 2]] * w
            nrm.append(m / np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9))
            ids.append(t)
            bar.append(np.tile([k, u, w], (len(t), 1)))
    return np.concatenate(pts), np.concatenate(nrm), np.concatenate(ids), np.concatenate(bar)


def vertex_normals(v, t):
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    out = np.zeros_like(v)
    for k in range(3):
        np.add.at(out, t[:, k], fn)
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


class Body:
    """한 사람의 체형. 옷은 전신 타이즈 보조 형상까지의 거리를 기준으로 만든다."""

    def __init__(self, source: Source, verts: np.ndarray, head_scale: float = 1.0):
        self.source, self.v = source, verts
        self.names = [n for n in source.weights if not n.startswith(FINGERS) and n != "Root"]
        index = {n: i for i, n in enumerate(self.names)}
        w = np.zeros((len(verts), len(self.names)))
        fine = {}
        for n, pairs in source.weights.items():
            if n == "Root":
                continue
            ids = np.array([p[0] for p in pairs], int)
            val = np.array([p[1] for p in pairs])
            slot = index[n] if n in index else index[f"hand_{n[-1]}"]
            w[ids, slot] += val
            fine[n] = (ids, val)
        self.w = w / np.maximum(w.sum(axis=1, keepdims=True), 1e-9)
        self.index = index
        self.fine = fine
        self.sk = skeleton(source, verts)
        if head_scale != 1.0:
            self._scale_head(head_scale)
        self._curl_fingers()
        self.height = self.v[self.ids("body")][:, 2].max()
        self.cell = self.height / 235
        self._landmarks()
        self._distance()

    def ids(self, group):
        return np.unique(np.concatenate([np.array(f) for f in self.source.groups[group]]))

    def bone(self, name, end="head"):
        return self.sk[name][end]

    def weight(self, *names):
        return self.w[:, [self.index[n] for n in names]].sum(axis=1)

    def _scale_head(self, k):
        pivot = self.bone("neck_01", "tail").copy()
        amount = self.weight("head")[:, None]
        moved = pivot + (self.v - pivot) * k
        self.v = self.v * (1 - amount) + moved * amount
        self.sk["head"]["tail"] = pivot + (self.sk["head"]["tail"] - pivot) * k

    def _curl_fingers(self):
        """펼친 손가락을 힘 뺀 손 모양으로 오므린 뒤 손 뼈 하나로 합친다."""
        for s in "lr":
            wrist = self.bone(f"hand_{s}")
            along = self.bone(f"middle_01_{s}") - wrist
            across = self.bone(f"index_01_{s}") - self.bone(f"pinky_01_{s}")
            palm = np.cross(along, across) * (1 if s == "l" else -1)
            axis = np.cross(along, palm)
            axis /= np.linalg.norm(axis)
            inward = 1 if (np.cross(axis, along) @ palm) > 0 else -1
            # 손바닥 쪽은 엄지가 있는 쪽으로 판정한다.
            thumb = self.bone(f"thumb_03_{s}", "tail") - wrist
            if thumb @ palm < 0:
                inward = -inward
            for finger, angles in {
                "index": (22, 26, 16), "middle": (28, 30, 20), "ring": (32, 34, 22),
                "pinky": (36, 36, 24), "thumb": (6, 12, 14),
            }.items():
                total = np.eye(4)
                for k, deg in enumerate(angles, 1):
                    name = f"{finger}_0{k}_{s}"
                    if name not in self.sk:
                        continue
                    pivot = (total @ np.append(self.sk[name]["head"], 1))[:3]
                    r = _axis(axis, np.radians(deg) * inward)
                    m = np.eye(4)
                    m[:3, :3], m[:3, 3] = r, pivot - r @ pivot
                    total = m @ total
                    self.fine.setdefault("_m", {})[name] = total.copy()
        moved = np.zeros_like(self.v)
        used = np.zeros(len(self.v))
        h = np.c_[self.v, np.ones(len(self.v))]
        for name, m in self.fine.pop("_m").items():
            ids, val = self.fine[name]
            moved[ids] += (h[ids] @ m.T)[:, :3] * val[:, None]
            used[ids] += val
        self.v = moved + self.v * (1 - np.clip(used, 0, 1))[:, None]

    def _landmarks(self):
        j = lambda n: joint(self.source, self.v, n)
        self.eye = (self.v[self.ids("helper-l-eye")].mean(0) + self.v[self.ids("helper-r-eye")].mean(0)) / 2
        self.eye_l = self.v[self.ids("helper-l-eye")].mean(0)
        self.eye_r = self.v[self.ids("helper-r-eye")].mean(0)
        self.eye_radius = np.ptp(self.v[self.ids("helper-l-eye")][:, 0]) / 2
        head = self.v[self.ids("body")][self.weight("head", "neck_01")[self.ids("body")] > 0.5]
        self.crown = head[:, 2].max()
        self.chin = j("joint-jaw")[2]
        face = head[head[:, 2] > self.chin]
        self.face_front, self.face_back = face[:, 1].min(), face[:, 1].max()
        self.s = (self.crown - self.chin) / 0.215
        self.head_center = np.array([0, (self.face_front + self.face_back) / 2 + 0.01 * self.s, self.eye[2] + 0.02 * self.s])
        self.neck_base = self.bone("neck_01")
        self.wrist = {s: self.bone(f"hand_{s}") for s in "lr"}
        self.hip = self.bone("thigh_l")[2]
        self.knee = self.bone("calf_l")[2]
        self.waist = self.bone("spine_01")[2]

    def _distance(self):
        faces = self.source.groups["helper-tights"]
        p, n, ids, bar = surface_samples(self.v, faces, 4)
        self.surf, self.surf_n = p, n
        self.surf_w = np.einsum("ijk,ij->ik", self.w[ids], bar)
        self.tree = cKDTree(p)
        t = self.v[self.ids("helper-tights")]
        lo, hi = t.min(0) - 0.13, t.max(0) + 0.13
        lo[2] = 0
        self.grid, self.origin = grid(lo, hi, self.cell)
        d, i = self.tree.query(self.grid, distance_upper_bound=FAR, workers=4)
        near = i < len(p)
        i = np.where(near, i, 0)
        side = np.einsum("...k,...k->...", self.grid - p[i], n[i])
        self.d = np.where(near, np.where(side < 0, -d, d), FAR)
        self.near = i
        # 몸 안쪽 깊은 곳은 표면에서 멀어 부호를 잃으므로 채운다.
        from scipy.ndimage import binary_fill_holes
        inside = binary_fill_holes(self.d < 0)
        self.d = np.where(inside & (self.d > 0), -FAR, self.d)
        self.arm = self.attribute("arm")
        self.leg = self.attribute("leg")

    def _table(self, kind):
        w = self.surf_w
        cols = {
            "arm": ["upperarm", "lowerarm", "hand"],
            "leg": ["thigh", "calf", "foot", "ball"],
        }[kind]
        return w[:, [self.index[f"{c}_{s}"] for c in cols for s in "lr"]].sum(axis=1)

    def attribute(self, kind, near=None):
        return self._table(kind)[self.near if near is None else near]

    def along_arm(self, p):
        """어깨 0 → 팔꿈치 1 → 손목 2. 왼팔·오른팔 공통."""
        q = p.copy()
        q[..., 0] = np.abs(q[..., 0])
        a, b, c = (self.bone(n) for n in ("upperarm_l", "lowerarm_l", "hand_l"))
        first = ((q - a) @ (b - a)) / ((b - a) @ (b - a))
        second = ((q - b) @ (c - b)) / ((c - b) @ (c - b))
        return np.where(first < 1, first, 1 + np.maximum(second, 0))

    def skin_weights(self, p):
        """옷 정점의 가중치: 가까운 타이즈 표면 여섯 점을 거리로 섞는다."""
        d, i = self.tree.query(p, k=6, workers=4)
        k = 1 / np.maximum(d, 1e-4) ** 2
        k /= k.sum(axis=1, keepdims=True)
        return limit(np.einsum("ijk,ij->ik", self.surf_w[i], k))

    def rigid(self, count, **bones):
        w = np.zeros((count, len(self.names)))
        for n, k in bones.items():
            w[:, self.index[n]] = k
        return w


def limit(w, n=4):
    order = np.argsort(w, axis=1)[:, :-n]
    w = w.copy()
    np.put_along_axis(w, order, 0, axis=1)
    return w / np.maximum(w.sum(axis=1, keepdims=True), 1e-9)


def _axis(axis, angle):
    x, y, z = axis / np.linalg.norm(axis)
    c, s = np.cos(angle), np.sin(angle)
    return np.array([
        [c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
        [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
        [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)],
    ])


def noise(p, scale, seed=0):
    """부드러운 값 잡음 -1~1."""
    q = np.asarray(p) / scale + seed * 17.31
    i = np.floor(q).astype(np.int64)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                n = (i[..., 0] + dx) * 374761393 + (i[..., 1] + dy) * 668265263 + (i[..., 2] + dz) * 2147483647
                n = (n ^ (n >> 13)) * 1274126177
                h = ((n ^ (n >> 16)) & 0xFFFF) / 32767.5 - 1
                w = (f[..., 0] if dx else 1 - f[..., 0]) * (f[..., 1] if dy else 1 - f[..., 1])
                out = out + h * w * (f[..., 2] if dz else 1 - f[..., 2])
    return out


# 옷 색만 다른 텍스처를 구울 때 쓰는 바꿈표(원래 색 → 바꿀 색). 평소에는 비어 있다.
SWAP: dict[str, str] = {}


@contextmanager
def swapped(table: dict[str, str]):
    """이 안에서 만들고 칠하는 것은 표에 있는 색을 바꿔 쓴다. 모양은 건드리지 않는다."""
    before = dict(SWAP)
    SWAP.update({k.lower(): v for k, v in table.items()})
    try:
        yield
    finally:
        SWAP.clear()
        SWAP.update(before)


def rgb(code: str) -> np.ndarray:
    code = SWAP.get(code.lower(), code).lstrip("#")
    return np.array([int(code[i : i + 2], 16) for i in (0, 2, 4)]) / 255


def flat(color) -> Paint:
    c = rgb(color) if isinstance(color, str) else np.asarray(color)
    return lambda p, n: np.tile(c, (len(p), 1))


def mix(base, color, amount):
    c = rgb(color) if isinstance(color, str) else color
    a = np.clip(amount, 0, 1)[:, None]
    return base * (1 - a) + c * a


@dataclass
class Fit:
    """상의 재단 치수(미터, 키 1.7m 기준)."""

    ease: float = 0.014
    hem: float = 0.0  # 골반(thigh 관절)에서 아래로 얼마나 내려오는지
    sleeve: float = 1.95  # 0 어깨, 1 팔꿈치, 2 손목
    collar: float = 0.02  # 목 밑동에서 위로
    soft: float = 0.012
    flare: float = 0.0
    quilt: float = 0.0
    quilt_gap: float = 0.055
    cuff: float = 0.0
    fold: float = 0.004
    boxy: bool = True  # 외투·티셔츠처럼 곧게 떨어지는 품
    skirt: float = 0.0  # 골반 아래에서 더 퍼지는 폭(코트)
    hood: bool = False
    open: float = 0.0  # 앞을 연 폭
    tris: int = 1500
    extra: Callable | None = field(default=None)


def top(body: Body, fit: Fit, paint: Paint, name="top") -> Part:
    k = body.height / 1.7
    p, x, y, z = body.grid, body.grid[..., 0], body.grid[..., 1], body.grid[..., 2]
    along = body.along_arm(p)
    arm = smoothstep(0.35, 0.65, body.arm)
    ease = fit.ease * k * (1 - 0.15 * arm)
    if fit.quilt:
        torso_wave = np.abs(np.sin(np.pi * z / (fit.quilt_gap * k)))
        arm_wave = np.abs(np.sin(np.pi * along * 0.26 / fit.quilt_gap))
        ease = ease + fit.quilt * k * np.sqrt(torso_wave * (1 - arm) + arm_wave * arm)
    ease = ease + fit.cuff * k * arm * smoothstep(1.55, 1.9, along)
    # 팔꿈치 안쪽과 허리에 생기는 옷 주름
    crease = np.exp(-(((along - 1.02) / 0.22) ** 2)) * arm
    waist = np.exp(-(((z - body.waist - 0.02 * k) / (0.09 * k)) ** 2)) * (1 - arm)
    wave = np.sin((z + 0.35 * np.abs(x) + 0.02 * noise(p, 0.09 * k, 3)) / (0.0105 * k))
    ease = ease + fit.fold * k * wave * (0.8 * crease + 0.55 * waist)
    d = gaussian_filter(body.d, fit.soft * k / body.cell) - ease
    hem = body.hip - fit.hem * k
    if fit.boxy:
        # 외투는 허리선을 따라 들어가지 않고 가슴에서 밑단까지 곧게 떨어진다.
        w = body.surf[body._table("arm") < 0.3]
        top_z = body.bone("upperarm_l")[2] - 0.1 * k
        bands = []
        for zz in (top_z, body.waist, body.hip + 0.02 * k):
            q = w[np.abs(w[:, 2] - zz) < 0.025 * k]
            bands.append((np.abs(q[:, 0]).max(), q[:, 1].min(), q[:, 1].max()))
        chest, _, seat = bands
        t = np.clip((top_z - z) / (top_z - body.hip), 0, 1)
        low = np.clip((body.hip - z) / max(body.hip - hem, 0.02 * k), 0, 1)
        ease_box = (fit.ease * 0.75 + fit.skirt * low) * k
        rx = chest[0] * (1 - t) + max(seat[0], chest[0] * 0.96) * t + ease_box
        front = chest[1] * (1 - t) + min(seat[1], chest[1] * 0.92) * t - ease_box * 0.7
        rear = chest[2] * (1 - t) + max(seat[2], chest[2] * 0.95) * t + ease_box * 0.7
        cy, ry = (front + rear) / 2, (rear - front) / 2
        ang = np.arctan2(x / rx, (y - cy) / ry)
        rad = (np.abs(x / rx) ** 2.3 + np.abs((y - cy) / ry) ** 2.3) ** (1 / 2.3)
        rad = rad / (1 + 0.035 * low * np.sin(ang * 6 + 0.6) * (fit.skirt > 0))
        column = np.maximum((rad - 1) * np.minimum(rx, ry), z - top_z)
        column = column - (ease - fit.ease * k * (1 - 0.15 * arm)) * 0.8
        d = smin(d, column, 0.025 * k)
    d = np.maximum(d, hem - z)
    d = np.maximum(d, np.where(body.arm > 0.4, (along - fit.sleeve) * 0.24 * k, -FAR))
    nb = body.neck_base
    collar = nb[2] + fit.collar * k
    tilt = (z - collar) * 0.94 - (y - nb[1]) * 0.42
    d = np.maximum(d, tilt)
    if fit.hood:
        c = nb + np.array([0, 0.062, 0.035]) * k
        q = (p - c) / np.array([1.12, 0.86, 0.8])
        ring = np.hypot(np.hypot(q[..., 0], q[..., 1]) - 0.082 * k, q[..., 2] - 0.18 * q[..., 1]) - 0.036 * k
        sag = ellipsoid(p, nb + np.array([0, 0.112, -0.03]) * k, np.array([0.095, 0.05, 0.1]) * k)
        d = smin(d, np.maximum(smin(ring, sag, 0.03 * k), -(y - nb[1] + 0.085 * k)), 0.012 * k)
    if fit.open:
        gap = fit.open * k * (0.55 + 0.45 * smoothstep(body.waist, collar, z))
        front = (y < nb[1]) & (np.abs(x) < gap) & (body.arm < 0.3)
        d = np.where(front, d + 0.007 * k * smoothstep(0, 0.02 * k, gap - np.abs(x)), d)
    if fit.extra:
        d = fit.extra(d, p, k)
    v, f, n = contour(d, body.origin, body.cell)
    w = body.skin_weights(v)
    if fit.hem > 0.08:  # 긴 자락은 두 다리 사이에서 찢어지지 않게 골반과 양쪽 허벅지가 나눠 끈다.
        t = smoothstep(body.hip + 0.05 * k, hem, v[:, 2]) * 0.8
        left = smoothstep(-0.13 * k, 0.13 * k, v[:, 0])
        tail = body.rigid(len(v), pelvis=1.0) * (1 - t)[:, None]
        tail[:, body.index["thigh_l"]] = t * left
        tail[:, body.index["thigh_r"]] = t * (1 - left)
        near_arm = body.arm.ravel()[np.ravel_multi_index(
            np.clip(((v - body.origin) / body.cell).round().astype(int), 0, np.array(body.arm.shape) - 1).T, body.arm.shape)]
        k2 = smoothstep(body.hip + 0.07 * k, body.hip + 0.01 * k, v[:, 2]) * (near_arm < 0.4)
        w = limit(w * (1 - k2)[:, None] + tail * k2[:, None])
    return Part(name, v, f, n, paint, fit.tris, w)


def pants(body: Body, paint: Paint, *, ease=(0.015, 0.018, 0.028), ankle=0.05, rise=0.045,
          soft=0.017, fold=0.0035, tris=1100, upto=None, name="pants") -> Part:
    k = body.height / 1.7
    p, x, y, z = body.grid, body.grid[..., 0], body.grid[..., 1], body.grid[..., 2]
    hz, kz = body.hip, body.knee
    e = np.interp(z, [0.05 * k, kz, hz], [ease[2] * k, ease[1] * k, ease[0] * k])
    knee = np.exp(-(((z - kz) / (0.075 * k)) ** 2))
    shin = np.exp(-(((z - 0.13 * k) / (0.07 * k)) ** 2))
    wave = np.sin((z - 0.4 * y + 0.03 * noise(p, 0.1 * k, 7)) / (0.012 * k))
    e = e + fold * k * wave * (0.7 * knee + shin)
    d = gaussian_filter(body.d, soft * k / body.cell) - e
    # 두 다리가 붙지 않게 사타구니 아래로 틈을 남긴다.
    gap = 0.006 * k - np.abs(x)
    d = np.where(z < hz - 0.06 * k, np.maximum(d, gap), d)
    d = np.where(body.arm > 0.35, FAR, d)
    ceiling = body.waist + rise * k if upto is None else upto
    d = np.maximum(d, z - ceiling)
    d = np.maximum(d, ankle * k - z)
    v, f, n = contour(d, body.origin, body.cell)
    w = body.skin_weights(v)
    for s in "lr":  # 바짓단은 발목 꺾임을 따라가지 않고 종아리에 매달린다.
        foot = [body.index[f"foot_{s}"], body.index[f"ball_{s}"]]
        w[:, body.index[f"calf_{s}"]] += w[:, foot].sum(axis=1)
        w[:, foot] = 0
    return Part(name, v, f, n, paint, tris, w)


def shoes(body: Body, upper="#e9e6df", sole="#f7f5f0", tris=420, high=0.0) -> list[Part]:
    out = []
    k = body.height / 1.7
    cell = 0.0055 * k
    for s in "lr":
        ankle, ball, tip = body.bone(f"foot_{s}"), body.bone(f"ball_{s}"), body.bone(f"ball_{s}", "tail")
        fwd = np.array([*(tip - ankle)[:2], 0.0])
        fwd /= np.linalg.norm(fwd)
        side = np.array([fwd[1], -fwd[0], 0])
        length = (tip - ankle)[:2] @ fwd[:2]
        base = np.array([*ankle[:2], 0.0])
        heel = base - fwd * 0.052 * k
        toe = base + fwd * (length + 0.026 * k)
        mid = base + fwd * length * 0.62
        lo, hi = np.minimum(heel, toe) - 0.08 * k, np.maximum(heel, toe) + 0.08 * k
        lo[2], hi[2] = 0, (0.135 + high) * k
        p, origin = grid(lo, hi, cell)
        flat_p = p * [1, 1, 0]
        outline = smin(
            capsule(flat_p, heel, mid, 0.038 * k, 0.05 * k),
            capsule(flat_p, mid, toe - fwd * 0.014 * k, 0.05 * k, 0.038 * k), 0.02 * k)
        t = np.clip(((p - heel) @ fwd) / ((toe - heel) @ fwd), 0, 1)
        z = p[..., 2]
        roof = np.interp(t, [0, 0.28, 0.5, 0.75, 1], [0.098, 0.1, 0.09, 0.07, 0.052]) * k
        upper_d = np.maximum(outline + 0.004 * k, z - roof) + 0.25 * np.maximum(z - 0.02 * k, 0)
        upper_d = smin(upper_d, capsule(p, ankle + [0, 0, -0.01 * k], ankle + [0, 0, (0.012 + high) * k], (0.04 + 0.08 * high) * k), 0.02 * k)
        sole_h = 0.03 * k
        sole_d = np.maximum(outline - 0.003 * k, z - sole_h)
        d = np.maximum(np.minimum(upper_d, sole_d), -z + 0.002)
        v, f, n = contour(d, origin, cell)
        su, so = rgb(upper), rgb(sole)

        def paint(q, _n, su=su, so=so, sole_h=sole_h, heel=heel, fwd=fwd, side=side, toe=toe, k=k):
            c = np.where((q[:, 2] < sole_h * 1.02)[:, None], so, su)
            along = ((q - heel) @ fwd) / ((toe - heel) @ fwd)
            lateral = np.abs((q - heel) @ side)
            lace = (along > 0.42) & (along < 0.66) & (lateral < 0.02 * k) & (q[:, 2] > sole_h * 1.4)
            stripe = np.abs((along * 11) % 1 - 0.5) < 0.24
            return np.where((lace & stripe)[:, None], so * 0.96, np.where(lace[:, None], su * 0.86, c))

        w = body.rigid(len(v), **{f"foot_{s}": 1.0})
        bend = smoothstep(-0.012 * k, 0.02 * k, (v - ball) @ fwd)
        w[:, body.index[f"foot_{s}"]] = 1 - bend
        w[:, body.index[f"ball_{s}"]] = bend
        out.append(Part(f"shoe_{s}", v, f, n, paint, tris, w))
    return out
