"""유모차·지팡이·가방·아기띠·강아지. 모두 직접 만든 형상이다."""

import numpy as np
from motion import FRAMES, about, frame, grounded
from scipy.ndimage import gaussian_filter
from tailor import Body, Part, box, capsule, contour, ellipsoid, flat, grid, limit, mix, noise, rgb, smin, smoothstep, vertex_normals


def tube(points, radius, sides=8):
    """점을 잇는 관."""
    pts = np.array(points, float)
    r = np.broadcast_to(radius, len(pts))
    v, f = [], []
    up = np.array([0.0, 0.0, 1.0])
    for i, p in enumerate(pts):
        d = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
        d /= np.linalg.norm(d)
        a = np.cross(d, up if abs(d @ up) < 0.95 else [1.0, 0, 0])
        a /= np.linalg.norm(a)
        b = np.cross(d, a)
        t = np.arange(sides) / sides * 2 * np.pi
        v.append(p + r[i] * (np.cos(t)[:, None] * a + np.sin(t)[:, None] * b))
    v = np.concatenate(v + [pts[:1], pts[-1:]])
    n = len(pts)
    for i in range(n - 1):
        for j in range(sides):
            q, k = i * sides, (j + 1) % sides
            f += [(q + j, q + sides + j, q + sides + k), (q + j, q + sides + k, q + k)]
    for j in range(sides):
        k = (j + 1) % sides
        f += [(n * sides, j, k), (n * sides + 1, (n - 1) * sides + k, (n - 1) * sides + j)]
    return v, np.array(f)


def wheel(centre, radius, width, sides=18):
    t = np.arange(sides) / sides * 2 * np.pi
    ring = lambda r, x: np.stack([np.full(sides, x), np.cos(t) * r, np.sin(t) * r], 1) + centre
    rows = [ring(radius * 0.18, -width * 0.4), ring(radius * 0.74, -width * 0.3), ring(radius * 0.8, -width * 0.5), ring(radius, -width * 0.32),
            ring(radius, width * 0.32), ring(radius * 0.8, width * 0.5), ring(radius * 0.74, width * 0.3), ring(radius * 0.18, width * 0.4)]
    v = np.concatenate(rows)
    f = []
    for i in range(len(rows)):
        a, b = i * sides, (i + 1) % len(rows) * sides
        for j in range(sides):
            k = (j + 1) % sides
            f += [(a + j, b + j, b + k), (a + j, b + k, a + k)]
    return v, np.array(f)


def solid(body, name, meshes, paint, bones, texel=0.6):
    """줄이지 않고 그대로 쓰는 단단한 부품."""
    v = np.concatenate([m[0] for m in meshes])
    at, fs = 0, []
    for mv, mf in meshes:
        fs.append(mf + at)
        at += len(mv)
    f = np.concatenate(fs)
    return Part(name, v, f, vertex_normals(v, f), paint, len(f) + 1, body.rigid(len(v), **bones), texel=texel)


def sculpt(body, name, lo, hi, cell, d, paint, tris, bones, soft=0.0, texel=0.8):
    p, o = grid(lo, hi, cell)
    value = d(p)
    if soft:
        value = gaussian_filter(value, soft)
    v, f, n = contour(value, o, cell)
    return Part(name, v, f, n, paint, tris, body.rigid(len(v), **bones), texel=texel)


# 유모차: 미는 사람의 발밑이 원점, 앞(-Y)으로 뻗는다.
HANDLE = np.array([0, -0.42, 0.99])
BABY_HEAD = np.array([0, -0.80, 0.80])


def stroller(b: Body, fabric="#5d7a78", lining="#e9dfcd") -> tuple[list[Part], np.ndarray]:
    """아기의 좌표계에서 만든 유모차. 두 번째 값은 앱에서 놓을 위치 보정이다."""
    head = (b.eye + [0, 0.05, 0])
    off = head - BABY_HEAD  # 사람 좌표 → 아기 좌표
    o = lambda *p: np.array(p, float) + off
    bone = dict(pelvis=1.0)
    dark, metal = rgb("#2e3233"), rgb("#8d9493")
    frame_meshes = []
    for s in (-1, 1):
        frame_meshes += [
            tube([o(s * 0.2, *HANDLE[1:]), o(s * 0.235, -0.46, 0.955), o(s * 0.245, -0.66, 0.70), o(s * 0.24, -0.86, 0.44), o(s * 0.215, -1.13, 0.13)], 0.0125),
            tube([o(s * 0.243, -0.72, 0.62), o(s * 0.262, -0.60, 0.15)], 0.0115),
            tube([o(s * 0.262, -0.60, 0.15), o(s * 0.215, -1.13, 0.13)], 0.009),
        ]
    frame_meshes += [tube([o(-0.262, -0.60, 0.15), o(0.262, -0.60, 0.15)], 0.009), tube([o(-0.2, -0.74, 0.60), o(0.2, -0.74, 0.60)], 0.009)]
    wheels = [wheel(o(s * 0.285, -0.60, 0.145), 0.145, 0.045) for s in (-1, 1)] + [wheel(o(s * 0.225, -1.13, 0.095), 0.095, 0.045, 14) for s in (-1, 1)]
    hubs = [(o(s * 0.285, -0.60, 0.145), 0.145) for s in (-1, 1)] + [(o(s * 0.225, -1.13, 0.095), 0.095) for s in (-1, 1)]

    def tyre(p, n):
        r = np.min([np.linalg.norm((p - c)[:, 1:], axis=1) / k + 9 * (np.abs(p[:, 0] - c[0]) > 0.05) for c, k in hubs], axis=0)
        return np.where((r > 0.78)[:, None], dark, np.where((r > 0.66)[:, None], metal, rgb("#d8dad6")))

    fab, lin = rgb(fabric), rgb(lining)

    def tub(p):
        q = p - off
        y, z = q[..., 1], q[..., 2]
        tilt = np.stack([q[..., 0], (y + 0.80) * 0.94 + (z - 0.58) * 0.34, (z - 0.58) * 0.94 - (y + 0.80) * 0.34], -1)
        outer = box(tilt, [0, 0, 0], [0.205, 0.235, 0.115], 0.07)
        inner = box(tilt, [0, -0.02, 0.07], [0.178, 0.21, 0.12], 0.06)
        back = box(tilt, [0, 0.195, 0.16], [0.2, 0.035, 0.2], 0.03)
        foot = box(q, [0, -1.02, 0.42], [0.17, 0.02, 0.14], 0.015)
        shell = np.maximum(outer, -inner)
        return np.minimum(smin(shell, back, 0.03), foot)

    def tub_paint(p, n):
        c = np.where(((p - off)[:, 2] > 0.70)[:, None], fab * 0.94, fab)
        return c * (1 + 0.05 * noise(p, 0.006, 1))[:, None]

    def hood(p):
        q = p - off - np.array([0, -0.70, 0.76])
        r = np.linalg.norm(q / np.array([0.222, 0.30, 0.27]), axis=-1)
        ang = np.degrees(np.arctan2(q[..., 2], -q[..., 1]))  # 0 앞, 90 위, 180 뒤
        rib = 0.012 * np.abs(np.sin(np.radians(ang) * 3.6)) * smoothstep(0.1, 0.22, np.hypot(q[..., 1], q[..., 2]))
        shell = np.abs(r - 1 - rib) * 0.24 - 0.008
        cut = np.maximum((52 - ang) * 0.004, (ang - 196) * 0.004)
        cut = np.where(ang < -90, 0.2, cut)
        return np.maximum(shell, np.maximum(cut, -q[..., 2] - 0.02))

    def hood_paint(p, n):
        q = p - off - np.array([0, -0.70, 0.76])
        ang = np.degrees(np.arctan2(q[:, 2], -q[:, 1]))
        inside = np.einsum("ij,ij->i", n, q) < 0
        seam = np.abs((ang / 50 + 0.0) % 1) < 0.045
        c = np.where(seam[:, None], fab * 0.75, fab * 1.04)
        return np.where(inside[:, None], lin * 0.92, c) * (1 + 0.05 * noise(p, 0.006, 1))[:, None]

    def blanket(p):
        q = p - off
        lap = ellipsoid(q, [0, -0.90, 0.60], [0.155, 0.17, 0.10])
        chest = ellipsoid(q, [0, -0.80, 0.675], [0.105, 0.09, 0.085])
        return smin(lap, chest, 0.05) - 0.004 * noise(q, 0.05, 3)

    def blanket_paint(p, n):
        q = p - off
        a, c = (q[:, 0] / 0.05) % 1, (q[:, 1] / 0.05) % 1
        star = np.hypot(a - 0.5, c - 0.5) < 0.15
        base = np.where((q[:, 2] > 0.685)[:, None], rgb("#f3e6c9"), rgb("#e6b9a6"))
        return np.where((star & (q[:, 2] <= 0.685))[:, None], rgb("#fbf4e8"), base)

    lo, hi = o(-0.27, -1.06, 0.24), o(0.27, -0.38, 1.08)
    basket = tube([o(0, -0.68, 0.24), o(0, -1.0, 0.24)], 0.0)
    parts = [
        solid(b, "frame", frame_meshes, flat("#4b5051"), bone, 0.4),
        solid(b, "grip", [tube([o(-0.21, *HANDLE[1:]), o(-0.1, -0.413, 1.0), o(0.1, -0.413, 1.0), o(0.21, *HANDLE[1:])], 0.0175)], flat("#8a5f3f"), bone, 0.4),
        solid(b, "wheels", wheels, tyre, bone, 0.6),
        sculpt(b, "tub", lo, hi, 0.0105, tub, tub_paint, 900, bone),
        sculpt(b, "hood", lo, hi + np.array([0, 0, 0.02]), 0.0085, hood, hood_paint, 900, bone),
        sculpt(b, "blanket", lo, hi, 0.0105, blanket, blanket_paint, 420, bone),
        sculpt(b, "basket", o(-0.2, -1.05, 0.18), o(0.2, -0.6, 0.34), 0.0105,
               lambda p: np.maximum(box(p - off, [0, -0.83, 0.24], [0.17, 0.19, 0.055], 0.03), -box(p - off, [0, -0.83, 0.275], [0.15, 0.17, 0.05], 0.02)),
               flat("#3a4040"), 200, bone, texel=0.4),
    ]
    del basket
    return parts, -off


def grip_pose(sk, side, forward, palm):
    """손을 forward로 뻗고 손바닥을 palm 쪽으로 두는 회전."""
    wrist = np.array(sk[f"hand_{side}"]["head"])
    along = np.array(sk[f"middle_01_{side}"]["head"]) - wrist
    across = np.array(sk[f"index_01_{side}"]["head"]) - np.array(sk[f"pinky_01_{side}"]["head"])
    normal = np.cross(along, across) * (1 if side == "r" else -1)
    thumb = np.array(sk[f"thumb_03_{side}"]["tail"]) - wrist
    if thumb @ normal < 0:
        normal = -normal
    return frame(np.array(forward, float), np.array(palm, float)) @ frame(along, normal).T


def in_hand(b: Body, side, turn, build, name, color, length_paint=None):
    """손에 쥔 물건. build(손바닥 위치)로 세운 형상을 손의 기준 자세로 되돌려 붙인다."""
    wrist = b.bone(f"hand_{side}")
    v, f = build()
    v = wrist + v @ turn  # turn.T를 왼쪽에서 곱한 것과 같다
    return Part(name, v, f, vertex_normals(v, f), length_paint or flat(color), len(f) + 1, b.rigid(len(v), **{f"hand_{side}": 1.0}), texel=0.5)


def merge(*meshes):
    v, f, at = [], [], 0
    for a, b in meshes:
        v.append(a), f.append(b + at)
        at += len(a)
    return np.concatenate(v), np.concatenate(f)


def carrier(b: Body, color="#6b5b4c", hat="#e8d9bf") -> list[Part]:
    """아기띠: 가슴에 안긴 아기의 등과 뒤통수, 늘어진 두 다리."""
    k = b.height / 1.7
    chest = b.surf[(np.abs(b.surf[:, 0]) < 0.03 * k) & (np.abs(b.surf[:, 2] - b.bone("spine_03", "tail")[2] + 0.02 * k) < 0.03 * k)][:, 1].min()
    c = np.array([0, chest - 0.075 * k, b.bone("spine_03", "tail")[2] - 0.05 * k])
    base, cap = rgb(color), rgb(hat)
    lo, hi = c + np.array([-0.24, -0.17, -0.34]) * k, c + np.array([0.24, 0.14, 0.32]) * k

    def d(p):
        q = (p - c) / k
        back = ellipsoid(q, [0, 0, -0.02], [0.115, 0.085, 0.165])
        head = ellipsoid(q, [0, 0.0, 0.195], [0.072, 0.078, 0.082])
        legs = np.minimum(*[smin(capsule(q, [s * 0.09, 0.0, -0.11], [s * 0.155, -0.02, -0.15], 0.043, 0.037), capsule(q, [s * 0.155, -0.02, -0.15], [s * 0.15, -0.035, -0.255], 0.036, 0.027), 0.02) for s in (-1, 1)])
        feet = np.minimum(*[ellipsoid(q, [s * 0.15, -0.055, -0.275], [0.024, 0.04, 0.022]) for s in (-1, 1)])
        return np.minimum(np.minimum(smin(back, legs, 0.02), head), feet) * k

    def paint(p, n):
        q = (p - c) / k
        out = np.tile(base, (len(p), 1)) * (1 + 0.05 * noise(p, 0.008, 1))[:, None]
        limb = (np.abs(q[:, 0]) > 0.1) & (q[:, 2] < -0.1)
        out = np.where(limb[:, None], rgb("#c9d6d3"), out)
        out = np.where((q[:, 2] < -0.247)[:, None], rgb("#f4efe4"), out)
        head = q[:, 2] > 0.13
        knit = cap * (0.94 + 0.06 * np.sin(np.arctan2(q[:, 0], q[:, 1]) * 30))[:, None]
        out = np.where(head[:, None], knit, out)
        seam = (np.abs(np.abs(q[:, 0]) - 0.07) < 0.003) & ~head
        return np.where(seam[:, None], base * 0.7, out)

    return [sculpt(b, "carrier", lo, hi, 0.0085 * k, d, paint, 900, dict(spine_03=0.65, spine_02=0.35))]


# ─── 강아지 ─────────────────────────────────────────────────

DOG_ORDER = ["pelvis", "chest", "neck", "head", "tail"] + [f"{b}_{e}{s}" for e in "fr" for s in "lr" for b in ("upper", "lower", "paw")]


class Dog:
    """네 발 걸음. 다리마다 위·아래 두 마디와 발을 둔다."""

    order = DOG_ORDER

    def __init__(self, fluffy: bool, cute: float = 0.0):
        """cute가 1이면 3등신 사람 곁에 어울리게 머리를 키우고 다리와 몸통을 줄인다. 0이면 실제 비율."""
        self.fluffy, self.cute = fluffy, cute
        k = 0.62 if fluffy else 1.0
        drop = (0.075 if fluffy else 0.0) + (0.045 if fluffy else 0.08) * cute  # 다리를 줄인다.
        long = (0.86 if fluffy else 1) * (1 - (0.08 if fluffy else 0.14) * cute)  # 몸통을 줄인다.
        z = lambda v: (v - drop) * k
        P = lambda x, y, h: np.array([x * k, y * k * long, z(h)])
        self.k, self.P = k, P
        self.head = {"pelvis": P(0, 0.17, 0.42), "chest": P(0, -0.02, 0.43), "neck": P(0, -0.19, 0.46),
                     "head": P(0, -0.30 + 0.035 * cute, 0.57 - 0.005 * cute), "tail": P(0, 0.26, 0.47)}
        self.parent = {"pelvis": None, "chest": "pelvis", "neck": "chest", "head": "neck", "tail": "pelvis"}
        low = drop
        g = lambda x, y, h: np.array([x * k, y * k * long, max(h - low * min(h / 0.2, 1), 0.02) * k])
        self.limbs = {}
        for s, sg in (("l", 1), ("r", -1)):
            self.limbs[f"f{s}"] = [g(sg * 0.062, -0.165, 0.37), g(sg * 0.064, -0.135, 0.235), g(sg * 0.062, -0.155, 0.045)]
            self.limbs[f"r{s}"] = [g(sg * 0.062, 0.19, 0.38), g(sg * 0.068, 0.15, 0.24), g(sg * 0.062, 0.225, 0.045)]
        for e, (a, c, w) in self.limbs.items():
            self.head |= {f"upper_{e}": a, f"lower_{e}": c, f"paw_{e}": w}
            self.parent |= {f"upper_{e}": "chest" if e[0] == "f" else "pelvis", f"lower_{e}": f"upper_{e}", f"paw_{e}": f"lower_{e}"}
        self.leg = self.limbs["fl"][0][2]

    def forward(self, delta, hips):
        pos = {}
        for b in self.order:
            q = self.parent[b]
            pos[b] = self.head[b] + hips if q is None else pos[q] + np.einsum("nij,j->ni", delta[q], self.head[b] - self.head[q])
        return pos

    def clip(self, moving: bool):
        t = np.arange(FRAMES) / FRAMES * 2 * np.pi
        eye = np.tile(np.eye(3), (FRAMES, 1, 1))
        turn = lambda axis, a: np.array([about(axis, x) for x in np.broadcast_to(a, FRAMES)])
        X, Y, Z = [1, 0, 0], [0, 1, 0], [0, 0, 1]
        delta = {"pelvis": eye, "chest": eye}
        amp = 1.0 if moving else 0.0
        delta["pelvis"] = turn(Z, 0.05 * amp * np.sin(t)) @ turn(Y, 0.035 * amp * np.sin(t))
        delta["chest"] = turn(Z, -0.05 * amp * np.sin(t))
        delta["neck"] = turn(X, 0.05 * np.sin(2 * t + 0.6) * (1 if moving else 0.4))
        look = np.zeros(FRAMES) if moving else 0.4 * np.sin(t)
        delta["head"] = turn(Z, look) @ turn(X, -0.04 * np.sin(2 * t))
        delta["tail"] = turn(Z, (0.45 if moving else 0.6) * np.sin((2 if moving else 4) * t)) @ turn(X, -0.12)
        # 걷기는 왼뒤→왼앞→오른뒤→오른앞, 작은 개는 대각선 두 발이 함께 나가는 종종걸음
        phase = {"rl": 0, "fl": 0.0 if False else 0.25, "rr": 0.5, "fr": 0.75}
        if self.fluffy:
            phase = {"rl": 0, "fr": 0.04, "rr": 0.5, "fl": 0.54}
        for e in ("fl", "fr", "rl", "rr"):
            p = t + 2 * np.pi * phase[e]
            swing = -0.42 * amp * np.cos(p)
            lift = np.clip(np.sin(p + np.pi), 0, 1) ** 1.2 * amp
            base = delta["chest" if e[0] == "f" else "pelvis"]
            up = base @ turn(X, swing - (0.25 if e[0] == "f" else -0.1) * lift)
            bend = (0.95 if e[0] == "f" else -0.8) * lift
            low = up @ turn(X, bend)
            delta[f"upper_{e}"], delta[f"lower_{e}"] = up, low
            delta[f"paw_{e}"] = turn(X, 0.5 * lift)
        hips = np.zeros((FRAMES, 3))
        soles = {f"paw_{e}": np.array([[w[0], w[1] - 0.02 * self.k, 0.0], [w[0], w[1] + 0.012 * self.k, 0.0]]) for e, (_, _, w) in self.limbs.items()}
        hips = grounded(self, delta, hips, soles)
        return delta, hips

    @property
    def stride(self):
        """한 주기에 나아가는 거리: 디딘 발이 뒤로 밀리는 폭 × 2."""
        return 4 * np.sin(0.42) * self.leg


def dog_parts(d: Dog, body: Body, coat, belly, collar) -> list[Part]:
    P, k, fl = d.P, d.k, d.fluffy
    names = d.order
    cute = d.cute
    puff = (1.32 if fl else 1.0) * (1 + 0.06 * cute)
    hk = k * (1.18 if fl else 1) * (1 + (0.25 if fl else 0.34) * cute)
    stub = 1 + 0.22 * cute  # 다리 굵기
    H = lambda x, y, z: d.head["head"] + np.array([x, y, z]) * hk
    snout = (0.105 if fl else 0.135) - 0.02 * cute  # 주둥이 길이. 귀여운 쪽은 짧다.
    wink = 1 + 0.28 * cute  # 눈 크기
    segs = {
        "pelvis": lambda p: np.minimum(ellipsoid(p, P(0, 0.2, 0.405), np.array([0.078, 0.105, 0.098]) * k * puff), capsule(p, P(0, 0.17, 0.41), P(0, 0.02, 0.415), 0.077 * k * puff, 0.084 * k * puff)),
        "chest": lambda p: np.minimum(ellipsoid(p, P(0, -0.12, 0.40), np.array([0.084, 0.125, 0.115]) * k * puff), capsule(p, P(0, 0.02, 0.415), P(0, -0.1, 0.41), 0.084 * k * puff, 0.09 * k * puff)),
        "neck": lambda p: capsule(p, P(0, -0.18, 0.45), d.head["head"] + np.array([0, 0.005, 0.0]) * k, 0.075 * k * puff, 0.056 * k * puff),
        "head": lambda p: smin(
            ellipsoid(p, H(0, -0.035, 0.03), np.array([0.062, 0.07, 0.058]) * hk * (1.16 if fl else 1)),
            capsule(p, H(0, -0.075, 0.014), H(0, -snout, 0.004), 0.036 * hk, 0.023 * hk), 0.03 * hk),
    }
    for e, (a, c, w) in d.limbs.items():
        front = e[0] == "f"
        segs[f"upper_{e}"] = lambda p, a=a, c=c, front=front: capsule(p, a, c, (0.045 if front else 0.058) * k * (1.1 if fl else 1), (0.029 if front else 0.036) * k * puff)
        if front:
            segs[f"lower_{e}"] = lambda p, c=c, w=w: capsule(p, c, w, 0.028 * k * puff, 0.02 * k * puff * stub)
        else:
            hock = c * 0.42 + w * 0.58 + np.array([0, 0.045 * k, 0.012 * k]) * (1 - 0.5 * cute)
            segs[f"lower_{e}"] = lambda p, c=c, w=w, h=hock: smin(capsule(p, c, h, 0.034 * k * puff, 0.021 * k * puff * stub), capsule(p, h, w, 0.021 * k * puff * stub, 0.0195 * k * puff * stub), 0.01 * k)
        segs[f"paw_{e}"] = lambda p, w=w: np.maximum(ellipsoid(p, np.array([w[0], w[1] - 0.012 * k, 0.02 * k]), np.array([0.027, 0.036, 0.024]) * k * (1.12 if fl else 1) * (1 + 0.12 * cute)), -p[..., 2])
    curl = [P(0, 0.27, 0.46), P(0, 0.335, 0.54), P(0, 0.31, 0.625), P(0, 0.235, 0.64), P(0, 0.2, 0.59)]
    segs["tail"] = lambda p: np.min([capsule(p, u, v, r1 * k * puff, r2 * k * puff) for (u, v), (r1, r2) in zip(zip(curl, curl[1:]), ((0.026, 0.034), (0.034, 0.035), (0.035, 0.03), (0.03, 0.014)))], axis=0)

    def ears(p):
        out = []
        for s in (-1, 1):
            if fl:  # 덮인 귀
                out.append(ellipsoid(p, H(s * 0.066, -0.012, 0.03), np.array([0.02, 0.034, 0.046]) * hk))
            else:  # 선 귀: 앞뒤로 납작한 세모
                q = (p - H(s * 0.036, -0.012, 0.075)) / hk
                h = q[..., 2] / 0.075
                tri = np.abs(q[..., 0] - s * 0.006 * h) - 0.027 * np.clip(1 - h, 0, 1)
                out.append(np.maximum(np.maximum(tri * 0.8, np.abs(q[..., 1]) - 0.011 * np.clip(1.15 - h, 0, 1)), np.maximum(-q[..., 2] - 0.02, q[..., 2] - 0.072)) * hk)
        return np.minimum(*out)

    cell = 0.0085 * k if not fl else 0.0062
    lo = np.array([-0.16, -0.56, 0.0]) * k
    hi = np.array([0.16, 0.42, 0.75 + 0.06 * cute]) * k
    p, origin = grid(lo, hi, cell)
    fields = {n: f(p) for n, f in segs.items()}
    total = None
    for n in names:
        total = fields[n] if total is None else smin(total, fields[n], (0.028 if not n.startswith(("paw", "tail")) else 0.012) * k)
    total = smin(total, ears(p), 0.006 * k)
    if fl:
        curls = noise(p, 0.021, 4) * 0.0055 + noise(p, 0.043, 9) * 0.005
        muzzle = smoothstep(0.03, 0.055, np.linalg.norm(p - H(0, -0.1, 0.01), axis=-1))
        total = total - curls * muzzle
    total = np.maximum(total, 0.001 - p[..., 2])
    v, f, n = contour(total, origin, cell)
    dist = np.stack([segs[b](v) for b in names], 1)
    dist[:, names.index("head")] = np.minimum(dist[:, names.index("head")], ears(v))
    w = np.exp(-np.maximum(dist, 0) / (0.013 * k))
    w /= w.sum(1, keepdims=True)
    c0, c1 = rgb(coat), rgb(belly)
    nose = H(0, -snout - (0.024 if fl else 0.023), 0.012)
    eyes = [H(s * 0.029, -0.094, 0.043 - 0.008 * cute) for s in (-1, 1)]

    def paint(q, nn):
        low = smoothstep(P(0, 0, 0.40)[2], P(0, 0, 0.33)[2], q[:, 2]) * smoothstep(0.3, -0.35, nn[:, 2])
        c = mix(np.tile(c0, (len(q), 1)), c1, low)
        c = mix(c, c1, smoothstep(0.16 * k, 0.05 * k, q[:, 2]) * 0.8)
        mz = smoothstep(0.075 * hk, 0.045 * hk, np.linalg.norm((q - H(0, -0.115, -0.005)) * [1, 1, 1.25], axis=1))
        c = mix(c, c1, mz)
        chest = smoothstep(0.1 * k, 0.05 * k, np.linalg.norm((q - P(0, -0.255, 0.40)) * [1, 1, 0.7], axis=1))
        c = mix(c, c1, chest)
        fur = noise(q * [1, 0.35, 1], 0.009 * k, 2)
        c = c * (1 + 0.06 * fur)[:, None]
        if not fl:
            for s in (-1, 1):
                e = (q - H(s * 0.036, -0.012, 0.075)) / hk
                inner = (np.abs(e[:, 0]) < 0.014) & (e[:, 2] > 0.0) & (e[:, 2] < 0.05) & (nn[:, 1] < -0.4)
                c = np.where(inner[:, None], rgb("#dba48f"), c)
        c = mix(c, "#1d1715", smoothstep(0.0165 * hk, 0.0125 * hk, np.linalg.norm(q - nose, axis=1)))
        for e in eyes:
            r = np.linalg.norm((q - e) * [1, 0.25, 1], axis=1) + 9 * (nn[:, 1] > 0.1)
            c = mix(c, "#19120f", smoothstep(0.0125 * hk, 0.0095 * hk, r * (0.86 if fl else 1) / wink))
            c = mix(c, "#ffffff", smoothstep(0.0036 * hk, 0.0024 * hk, (np.linalg.norm((q - e - np.array([0.003, 0, 0.0045]) * hk * wink) * [1, 0.25, 1], axis=1) + 9 * (nn[:, 1] > 0.1)) / (wink + 0.5 * cute)))
        mouth = (np.abs(q[:, 2] - H(0, 0, -0.012)[2] - 0.12 * np.abs(q[:, 0])) < 0.0017 * hk) & (q[:, 1] < H(0, -0.098, 0)[1])
        c = np.where(mouth[:, None], c * 0.4, c)
        # 목줄
        a, z = P(0, -0.18, 0.45), d.head["head"]
        ax = (z - a) / np.linalg.norm(z - a)
        along = (q - a) @ ax / np.linalg.norm(z - a)
        near = np.linalg.norm(q - a - np.outer((q - a) @ ax, ax), axis=1) < 0.12 * k * puff
        band = (np.abs(along - 0.34) < 0.085) & near
        return np.where(band[:, None], rgb(collar), c)

    return [Part("fur", v, f, n, paint, 2300 if not fl else 2600, w)]
