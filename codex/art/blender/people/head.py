"""얼굴·손(원본 메시)과 머리카락·모자(거리장)."""

import numpy as np
from tailor import (
    FAR, Body, Part, box, capsule, contour, ellipsoid, flat, grid, mix, noise, rgb, smin,
    smoothstep, triangulate, vertex_normals,
)
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree


def submesh(body: Body, keep: np.ndarray, group="body"):
    """keep(정점 마스크)에 든 면만 떼어 낸다."""
    faces = [f for f in body.source.groups[group] if all(keep[i] for i in f)]
    t = triangulate(faces)
    normals = vertex_normals(body.v, triangulate(body.source.groups[group]))
    ids, inverse = np.unique(t, return_inverse=True)
    return body.v[ids], inverse.reshape(-1, 3), normals[ids], body.w[ids]


def face(body: Body, *, skin: str, lips="#b8685f", brow="#2a211d", brow_width=1.0, blush=0.25,
         age=0.0, stubble=0.0, lash=0.5, tris=1500) -> list[Part]:
    s = body.s
    keep = np.zeros(len(body.v), bool)
    ids = body.ids("body")
    keep[ids] = body.weight("head", "neck_01", "spine_03")[ids] > 0.55
    keep[ids] &= body.v[ids][:, 2] > body.neck_base[2] - 0.055 * s
    v, f, n, w = submesh(body, keep)
    # 입안과 콧속은 보이지 않으므로 지운다.
    mouth_z = body.v[body.ids("helper-upper-teeth")][:, 2].min()
    front = body.face_front
    inner = (n[:, 1] > 0.2) & (v[:, 1] < front + 0.075 * s) & (np.abs(v[:, 0]) < 0.034 * s) & (np.abs(v[:, 2] - mouth_z) < 0.035 * s)
    good = ~inner[f].all(axis=1)
    f = f[good]
    base = rgb(skin)
    el, er = body.eye_l, body.eye_r
    nose_z = body.eye[2] - 0.036 * s

    def paint(p, nrm):
        c = np.tile(base, (len(p), 1))
        c = c * (1 + 0.025 * noise(p, 0.03 * s, 5))[:, None]
        ahead = smoothstep(front + 0.085 * s, front + 0.04 * s, p[:, 1])
        for e, side in ((el, 1), (er, -1)):
            q = p - e
            x, z = q[:, 0] * side / s, q[:, 2] / s
            # 볼의 붉은 기
            cheek = np.exp(-((x - 0.006) ** 2 + (z + 0.036) ** 2) / 0.017**2)
            c = mix(c, base * [1.0, 0.72, 0.68], cheek * blush * ahead)
            # 눈두덩 그늘과 속눈썹 선
            socket = np.exp(-((x / 0.02) ** 2 + ((z - 0.004) / 0.011) ** 2))
            c = mix(c, base * [0.9, 0.79, 0.75], socket * 0.28 * ahead)
            lid = 0.0068 - 6.5 * x**2 - 0.03 * x
            line = np.exp(-(((z - lid) / 0.0021) ** 2)) * (np.abs(x) < 0.0185)
            c = mix(c, "#2b1f1b", line * lash * ahead)
            # 눈썹: 바깥으로 갈수록 가늘어지는 호
            t = np.clip((x + 0.017) / 0.04, 0, 1)
            arc = 0.0212 + 0.0042 * np.sin(np.pi * np.clip(t * 0.78 + 0.02, 0, 1)) + 0.0004 * t
            half = (0.0033 - 0.0019 * t) * brow_width
            hair = 0.75 + 0.25 * np.sin(x * 2600 + z * 900)
            b = smoothstep(half * 1.35, half * 0.55, np.abs(z - arc)) * (x > -0.0175) * (x < 0.0235)
            c = mix(c, brow, b * 0.85 * hair * ahead)
            if age:
                bag = np.exp(-(((z + 0.0135 + 5 * x**2) / 0.0016) ** 2)) * (np.abs(x) < 0.017)
                crow = np.exp(-(((np.abs(z + 0.001) - (x - 0.021) * 0.55) / 0.0012) ** 2)) * (x > 0.021) * (x < 0.032)
                c = mix(c, base * [0.74, 0.62, 0.57], (bag * 0.6 + crow * 0.5) * age * ahead)
        if age:
            for h, a in ((0.044, 0.5), (0.053, 0.4)):
                wr = np.exp(-(((p[:, 2] - body.eye[2]) / s - h - 0.002 * np.cos(p[:, 0] / s * 60)) / 0.0013) ** 2)
                c = mix(c, base * [0.8, 0.68, 0.62], wr * a * age * ahead * (np.abs(p[:, 0]) < 0.045 * s))
            fold = np.abs(np.abs(p[:, 0]) / s - (0.017 + (nose_z + 0.006 * s - p[:, 2]) / s * 0.42))
            on = (p[:, 2] < nose_z + 0.004 * s) & (p[:, 2] > mouth_z - 0.012 * s)
            c = mix(c, base * [0.76, 0.63, 0.58], np.exp(-((fold / 0.0017) ** 2)) * on * 0.7 * age * ahead)
        nostril = np.exp(-(((np.abs(p[:, 0]) / s - 0.0075) / 0.0036) ** 2 + ((p[:, 2] - nose_z + 0.001 * s) / s / 0.0028) ** 2))
        c = mix(c, base * [0.5, 0.36, 0.33], nostril * 0.8 * ahead * (nrm[:, 2] < -0.15))
        lx, lz = p[:, 0] / s, (p[:, 2] - mouth_z) / s
        width = 0.0215
        inside = np.clip(1 - (lx / width) ** 2, 0, 1)
        upper = 0.0078 * inside**0.7 - 0.0014 * np.exp(-((lx / 0.004) ** 2))
        lower = -0.0092 * inside**0.8
        lip = smoothstep(0, 0.0016, upper - lz) * smoothstep(0, 0.0016, lz - lower) * (np.abs(lx) < width)
        c = mix(c, lips, lip * 0.8 * ahead)
        part = np.exp(-((lz / 0.0011) ** 2)) * (np.abs(lx) < width * 1.04)
        c = mix(c, rgb(lips) * 0.52, part * 0.6 * ahead)
        if stubble:
            jaw = smoothstep(nose_z, mouth_z - 0.004 * s, p[:, 2]) * smoothstep(body.chin - 0.035 * s, body.chin, p[:, 2])
            c = mix(c, base * [0.8, 0.78, 0.78], jaw * stubble * ahead * (1 - lip))
        return c

    def bright(p):
        near = np.minimum(np.linalg.norm(p - el, axis=1), np.linalg.norm(p - er, axis=1)) / s
        mouth = np.linalg.norm(p - np.array([0, front + 0.01 * s, mouth_z]), axis=1) / s
        return np.maximum(smoothstep(0.036, 0.02, near), smoothstep(0.034, 0.02, mouth))

    seam = (body.head_center[:2] - [0, 0.0], s)
    out = [Part("face", v, f, n, paint, tris, w, texel=2.6, cylinder=seam, bright=bright)]
    for side, group in (("l", "helper-l-eye"), ("r", "helper-r-eye")):
        t = triangulate(body.source.groups[group])
        ids, inv = np.unique(t, return_inverse=True)
        ev = body.v[ids]
        ef = inv.reshape(-1, 3)
        en = vertex_normals(ev, ef)
        centre, r = ev.mean(0), body.eye_radius
        ev = centre + (ev - centre) * 1.015

        def eye(p, _n, centre=centre, r=r, side=side):
            q = (p - centre) / r
            look = np.hypot(q[:, 0] - (0.04 if side == "l" else -0.04), q[:, 2] + 0.02)
            c = np.tile(rgb("#efe9e2"), (len(p), 1))
            c = mix(c, "#2a1a12", smoothstep(0.56, 0.5, look) * (q[:, 1] < 0))
            c = mix(c, "#4a2d1c", smoothstep(0.46, 0.3, look) * (q[:, 1] < 0) * 0.8)
            c = mix(c, "#0c0807", smoothstep(0.27, 0.22, look) * (q[:, 1] < 0))
            shine = np.hypot(q[:, 0] - 0.16, q[:, 2] - 0.2)
            c = mix(c, "#ffffff", smoothstep(0.13, 0.08, shine) * (q[:, 1] < 0))
            return c * (1 - 0.35 * smoothstep(0.1, 0.65, q[:, 2]))[:, None]

        front_only = en[ef].mean(axis=1)[:, 1] < 0.15
        out.append(Part(f"eye_{side}", ev, ef[front_only], en, eye, 60, body.rigid(len(ev), head=1.0), texel=3.2))
    return out


def hands(body: Body, skin: str, tris=260, reach=0.055) -> list[Part]:
    out = []
    base = rgb(skin)
    for s in "lr":
        wrist, elbow = body.bone(f"hand_{s}"), body.bone(f"lowerarm_{s}")
        up = (elbow - wrist) / np.linalg.norm(elbow - wrist)
        keep = np.zeros(len(body.v), bool)
        ids = body.ids("body")
        arm = body.weight(f"hand_{s}", f"lowerarm_{s}")[ids] > 0.6
        keep[ids] = arm & (((body.v[ids] - wrist) @ up) < reach * body.height / 1.7)
        v, f, n, w = submesh(body, keep)

        def paint(p, nrm):
            c = np.tile(base, (len(p), 1)) * (1 + 0.03 * noise(p, 0.02, 9))[:, None]
            return c * [1.0, 0.97, 0.95]

        out.append(Part(f"hand_{s}", v, f, n, paint, tris, w, texel=0.7))
    return out


class Scalp:
    """머리 표면까지의 거리와 방위각을 미리 계산해 머리 모양을 짓는다."""

    def __init__(self, body: Body, below=0.34):
        self.b, s = body, body.s
        self.s = s
        ids = body.ids("body")
        head = ids[body.weight("head", "neck_01")[ids] > 0.4]
        t = triangulate([f for f in body.source.groups["body"] if all(i in set(head.tolist()) for i in f)]) if False else None
        v = body.v[head]
        nrm = vertex_normals(body.v, triangulate(body.source.groups["body"]))[head]
        self.cell = 0.0046 * s
        lo = np.array([-0.15 * s, body.face_front - 0.06 * s, body.chin - below * s])
        hi = np.array([0.15 * s, body.face_back + 0.12 * s, body.crown + 0.075 * s])
        self.p, self.origin = grid(lo, hi, self.cell)
        tree = cKDTree(v)
        d, i = tree.query(self.p, workers=4)
        side = np.einsum("...k,...k->...", self.p - v[i], nrm[i])
        d = np.where(side < 0, -d, d)
        self.d = gaussian_filter(d, 1.2)
        q = self.p - body.head_center
        self.phi = np.degrees(np.arctan2(np.abs(q[..., 0]), -q[..., 1]))  # 0 앞, 90 귀, 180 뒤
        self.z = (self.p[..., 2] - body.eye[2]) / s  # 눈높이 기준
        self.x = self.p[..., 0] / s
        self.y = (self.p[..., 1] - body.head_center[1]) / s

    def cap(self, line, thick, soft=1.0, tuft=0.0, fade=0.0):
        """line: 방위각별 머리선 높이, thick: 방위각·높이별 두께(미터/s).

        tuft: 앞머리 끝이 가닥으로 갈라지는 깊이, fade: 옆·뒤가 얇아지는 길이.
        """
        edge = np.interp(self.phi, *zip(*line)) - self.z
        if tuft:
            lane = np.sin(self.x * 210 + 1.3) + 0.7 * np.sin(self.x * 330 + self.y * 60)
            edge = edge + tuft * lane * smoothstep(75, 45, self.phi)
        t = thick(self.phi, self.z) if callable(thick) else thick
        span = 0.022 + fade * smoothstep(45, 80, self.phi)
        taper = np.clip(-edge / span, 0.12, 1)
        d = np.maximum(self.d / self.s - t * taper**0.7, edge * 0.8)
        return gaussian_filter(d, soft) * self.s

    def strands(self, amount=0.0022, freq=26):
        lane = noise(np.stack([self.x * freq, self.y * freq, self.z * freq * 0.18], -1), 1.0, 2)
        return amount * lane * self.s


def hair_paint(color, shine=0.16, streak=0.16, root=None, centre=None, s=1.0):
    base = rgb(color)

    def paint(p, n):
        a = np.arctan2(p[:, 0], p[:, 1] - (0 if centre is None else centre[1]))
        lane = noise(np.stack([a * 22, a * 9 + p[:, 2] / s * 6, p[:, 2] / s * 9], -1), 1.0, 4)
        fine = noise(np.stack([a * 60, a * 31, p[:, 2] / s * 14], -1), 1.0, 6)
        c = base * (1 + streak * (0.65 * lane + 0.35 * fine))[:, None]
        if centre is not None:
            band = np.exp(-(((p[:, 2] - centre[2]) / s - 0.062 - 0.006 * lane) / 0.012) ** 2)
            c = c + shine * band[:, None] * np.array([0.9, 0.85, 0.8]) * (0.55 + 0.45 * lane)[:, None]
        if root is not None:
            c = mix(c, root, smoothstep(0.02, 0.11, np.abs(n[:, 2])) * 0)
        return np.clip(c, 0, 1)

    return paint


def hair(body: Body, style: str, color: str, tris=900) -> list[Part]:
    h = Scalp(body, below=0.34 if style in ("long", "ponytail", "twin") else 0.12)
    s, x, y, z, phi, p = h.s, h.x, h.y, h.z, h.phi, h.p
    b = body
    paint = hair_paint(color, centre=b.head_center, s=s)
    rng = np.random.default_rng(7)
    if style == "short":  # 앞머리를 내린 짧은 머리
        line = [(0, 0.043), (28, 0.047), (50, 0.03), (66, 0.006), (78, -0.012), (88, 0.018), (112, 0.012), (128, -0.03), (180, -0.062)]
        d = h.cap(line, lambda f, k: 0.01 + 0.019 * smoothstep(0.03, 0.09, k) + 0.002 * smoothstep(60, 0, f), tuft=0.0042, fade=0.05)
        d = d - h.strands(0.003) * smoothstep(0.0, 0.05, z)
    elif style == "side":  # 가르마 탄 짧은 머리
        line = [(0, 0.062), (30, 0.06), (52, 0.038), (68, 0.008), (80, -0.006), (90, 0.018), (112, 0.012), (130, -0.028), (180, -0.06)]
        d = h.cap(line, lambda f, k: 0.007 + 0.022 * smoothstep(0.03, 0.09, k) * (1 - 0.35 * np.exp(-(((x - 0.03) / 0.009) ** 2)) * (y < 0.03)), fade=0.05)
        d = d - h.strands(0.0028)
    elif style == "thin":  # 숱이 적은 백발
        line = [(0, 0.082), (30, 0.078), (52, 0.05), (68, 0.014), (80, -0.004), (90, 0.018), (112, 0.012), (130, -0.03), (180, -0.06)]
        d = h.cap(line, 0.0075) - h.strands(0.0015)
    elif style == "baby":
        line = [(0, 0.062), (40, 0.056), (70, 0.028), (90, 0.02), (115, 0.006), (180, -0.03)]
        d = h.cap(line, 0.0055) - h.strands(0.0012)
    elif style == "perm":  # 짧은 파마
        line = [(0, 0.052), (30, 0.05), (55, 0.026), (74, 0.0), (90, -0.004), (112, -0.012), (135, -0.042), (180, -0.06)]
        d = h.cap(line, lambda f, k: 0.016 + 0.01 * smoothstep(0.02, 0.09, k))
        shell = p[(np.abs(d) < h.cell * 0.6)]
        pick = shell[rng.permutation(len(shell))[:1400]]
        kept = []
        for q in pick:  # 고르게 흩어진 컬 중심
            if all(np.linalg.norm(q - r) > 0.0165 * s for r in kept):
                kept.append(q)
        near, _ = cKDTree(np.array(kept)).query(p, workers=4)
        curl = near - 0.0112 * s
        d = smin(d + 0.003 * s, curl, 0.004 * s)
    elif style in ("bob", "long", "ponytail", "twin", "bowl"):
        fringe = {"bob": 0.03, "long": 0.06, "ponytail": 0.058, "twin": 0.028, "bowl": 0.026}[style]
        part = style in ("long", "ponytail")
        line = [(0, fringe), (24, fringe + 0.002), (44, fringe - (0.014 if part else 0.004)), (62, 0.004), (76, -0.014), (92, -0.012), (118, -0.02), (140, -0.05), (180, -0.066)]
        if style == "bowl":
            line = [(0, 0.028), (40, 0.024), (62, 0.012), (78, -0.012), (92, -0.012), (112, -0.016), (130, -0.045), (180, -0.06)]
        t = {"bob": 0.021, "long": 0.017, "ponytail": 0.0105, "twin": 0.012, "bowl": 0.02}[style]
        d = h.cap(line, lambda f, k: t * (0.72 + 0.28 * smoothstep(0.0, 0.08, k)), tuft=0.0 if part else 0.0034)
        if part:
            groove = np.exp(-(((x - 0.012) / 0.0045) ** 2)) * (y < 0.05) * (z > 0.05)
            d = d + 0.005 * s * groove
        if style in ("bob", "long"):
            bottom = -0.112 if style == "bob" else -0.235
            down = smoothstep(0.03, bottom, z)
            rx = 0.092 + (0.012 if style == "bob" else 0.002) * down
            cy = 0.012 + 0.012 * down
            ry = 0.093 - 0.012 * down
            column = (np.hypot(x / rx, (y - cy) / ry) - 1) * 0.085
            column = np.maximum(column, z - 0.055)
            column = np.maximum(column, bottom - z + 0.05 * np.maximum(-y - 0.02, 0))
            # 얼굴이 보이도록 앞을 연다. 아래로 갈수록 뒤로 물러난다.
            edge = -0.047 + 0.028 * smoothstep(-0.03, -0.11, z)
            if style == "long":
                edge = edge + 0.055 * smoothstep(-0.1, -0.16, z)
            opening = edge - y
            inner = np.maximum(np.abs(x) - 0.066, y + 0.055)
            column = np.maximum(column, opening)
            column = np.maximum(column, -np.maximum(inner, z - 0.03))
            d = smin(d, gaussian_filter(column, 1.0) * s, 0.012 * s)
        if style == "ponytail":
            root = np.array([0, b.face_back + 0.012 * s, b.eye[2] + 0.045 * s])
            pts = [root, root + np.array([0, 0.045, 0.0]) * s, root + np.array([0, 0.062, -0.07]) * s, root + np.array([0, 0.045, -0.165]) * s]
            for (a, c), (ra, rc) in zip(zip(pts, pts[1:]), ((0.014, 0.024), (0.024, 0.027), (0.027, 0.008))):
                d = smin(d, capsule(p, a, c, ra * s, rc * s), 0.012 * s)
        if style == "twin":
            for side in (-1, 1):
                root = np.array([side * 0.078 * s, b.head_center[1] + 0.035 * s, b.eye[2] - 0.004 * s])
                pts = [root, root + np.array([side * 0.03, 0.006, -0.025]) * s, root + np.array([side * 0.026, 0.004, -0.115]) * s]
                for (a, c), (ra, rc) in zip(zip(pts, pts[1:]), ((0.011, 0.021), (0.021, 0.008))):
                    d = smin(d, capsule(p, a, c, ra * s, rc * s), 0.008 * s)
        d = d - h.strands(0.0024)
    else:
        raise ValueError(style)
    v, f, n = contour(d, h.origin, h.cell)
    w = body.rigid(len(v), head=1.0)
    if style == "long":  # 어깨 아래로 내려온 끝은 등을 조금 따라간다.
        k = smoothstep(-0.1, -0.22, (v[:, 2] - b.eye[2]) / s) * 0.75
        w[:, body.index["head"]] = 1 - k
        w[:, body.index["spine_03"]] = k
    out = [Part("hair", v, f, n, paint, tris, w, texel=0.8)]
    if style in ("ponytail", "twin"):
        band = []
        spots = [np.array([0, b.face_back + 0.03 * s, b.eye[2] + 0.045 * s])] if style == "ponytail" else [
            np.array([sd * 0.086 * s, b.head_center[1] + 0.036 * s, b.eye[2] - 0.009 * s]) for sd in (-1, 1)]
        q, o = grid(np.min(spots, 0) - 0.04 * s, np.max(spots, 0) + 0.04 * s, 0.004 * s)
        d = np.min([ellipsoid(q, c, np.array([0.019, 0.013, 0.019]) * s) for c in spots], axis=0)
        v, f, n = contour(d, o, 0.004 * s)
        band.append(Part("band", v, f, n, flat("#c9604f" if style == "twin" else "#3a3230"), 60, body.rigid(len(v), head=1.0)))
        out += band
    return out


def cap(body: Body, color: str, style="ball", tris=420) -> Part:
    """야구 모자(ball), 벙거지(bucket), 비니(beanie)."""
    h = Scalp(body, below=0.02)
    s, x, y, z, phi = h.s, h.x, h.y, h.z, h.phi
    base = rgb(color)
    low = {"ball": 0.045, "bucket": 0.04, "beanie": 0.032}[style]
    line = [(0, low), (90, low - 0.012), (180, low - 0.03)]
    d = h.cap(line, 0.024 if style != "bucket" else 0.03, soft=1.6)
    if style == "ball":
        brim_y = -y - 0.072
        curve = 0.052 - 5.2 * x**2 - 0.16 * np.maximum(brim_y, 0)
        brim = np.maximum(np.abs(z - curve) - 0.0045, np.hypot(x / 0.074, (y + 0.082) / 0.082) - 1) * 0.6
        d = np.minimum(d, np.maximum(brim, y + 0.06) * s)
    if style == "bucket":
        r = np.hypot(x, (y - 0.005) * 0.9)
        slope = 0.05 - (r - 0.095) * 0.75
        brim = np.maximum(np.abs(z - slope) - 0.006, r - 0.142)
        d = smin(d, np.maximum(brim, 0.07 - r) * s, 0.008 * s)
    if style == "beanie":
        d = d - 0.006 * s * smoothstep(low + 0.032, low + 0.026, z)
    v, f, n = contour(d, h.origin, h.cell)
    eye_z = body.eye[2]

    def paint(p, nrm):
        c = np.tile(base, (len(p), 1))
        a = np.arctan2(p[:, 0], p[:, 1] - body.head_center[1])
        zz = (p[:, 2] - eye_z) / s
        if style == "beanie":
            c = c * (0.93 + 0.07 * np.sin(a * 46))[:, None]
        else:
            seam = np.abs(((a / np.pi * 3) + 0.5) % 1 - 0.5) < 0.012
            c = np.where((seam & (zz > low + 0.01))[:, None], c * 0.8, c)
        if style == "bucket":
            c = np.where((np.abs(zz - low - 0.012) < 0.006)[:, None], c * 0.72, c)
        return c

    return Part("cap", v, f, n, paint, tris, body.rigid(len(v), head=1.0))


def glasses(body: Body, color="#2b2726") -> Part:
    s = body.s
    lo = np.array([-0.09 * s, body.face_front - 0.03 * s, body.eye[2] - 0.035 * s])
    hi = np.array([0.09 * s, body.head_center[1] + 0.03 * s, body.eye[2] + 0.035 * s])
    cell = 0.0026 * s
    p, o = grid(lo, hi, cell)
    d = np.full(p.shape[:3], FAR)
    fy = body.eye[1] - 0.03 * s
    for e in (body.eye_l, body.eye_r):
        q = p - np.array([e[0] * 1.02, fy, e[2] - 0.003 * s])
        ring = np.hypot(np.hypot(q[..., 0], q[..., 2] * 1.14) - 0.0215 * s, q[..., 1] - 6 * q[..., 0] ** 2 / s * 0.6)
        d = np.minimum(d, ring - 0.0022 * s)
        side = np.sign(e[0])
        a = np.array([e[0] * 1.02 + side * 0.021 * s, fy + 0.002 * s, e[2] + 0.004 * s])
        d = np.minimum(d, capsule(p, a, [side * 0.077 * s, body.head_center[1] + 0.005 * s, e[2] + 0.006 * s], 0.002 * s))
    d = np.minimum(d, capsule(p, [-0.011 * s, fy, body.eye[2]], [0.011 * s, fy, body.eye[2]], 0.0021 * s))
    v, f, n = contour(d, o, cell)
    return Part("glasses", v, f, n, flat(color), 420, body.rigid(len(v), head=1.0), texel=0.3)


def rounded(body: Body, bones: dict, centre, half, r, color, tris=200, name="prop", paint=None, cell=0.007) -> Part:
    p, o = grid(np.array(centre) - half - 0.03, np.array(centre) + half + 0.03, cell)
    d = box(p, centre, half, r)
    v, f, n = contour(d, o, cell)
    return Part(name, v, f, n, paint or flat(color), tris, body.rigid(len(v), **bones))
