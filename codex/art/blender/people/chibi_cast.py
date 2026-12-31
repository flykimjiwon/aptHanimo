"""3등신 동네 사람들. 한 사람씩 얼굴·머리·옷·걸음새를 정한다.

모두 이 파일에서 직접 빚은 모양이다. 실제 인물이나 다른 작품의 캐릭터를 본뜨지 않았다.
"""

from dataclasses import dataclass, field, replace

import numpy as np
from chibi import Frame, Gait, Piece, rounded_cone, sculpt, shell, smax
from props import merge, tube
from tailor import Part, box, capsule, mix, noise, rgb, smin, smoothstep, vertex_normals

# ─── 머리 ───────────────────────────────────────────────────────


def angles(f: Frame, p):
    """머리 한가운데에서 본 방위각(0 정면, + 왼쪽)과 높이각(도), 거리."""
    q = p - f.centre
    r = np.maximum(np.linalg.norm(q, axis=-1), 1e-9)
    return np.degrees(np.arctan2(q[..., 0], -q[..., 1])), np.degrees(np.arcsin(np.clip(q[..., 2] / r, -1, 1))), r


def skull(f: Frame, ears=True):
    """볼이 통통한 머리통과 귀. 머리카락이 귀를 덮으면 귀는 만들지 않는다."""
    c, R, H = f.centre, f.skull, f.height

    def d(p):
        out = smin(shell(p, c, R), shell(p, c + np.array([0, -0.012 * H, -0.3 * R[2]]), R * [1.035, 0.97, 0.72]), 0.05 * H)
        for s in (-1, 1) if ears else ():
            ear = shell(p, c + np.array([s * R[0] * 1.04, 0.012 * H, -0.2 * R[2]]), np.array([0.026, 0.032, 0.046]) * H)
            out = smin(out, ear, 0.012 * H)
        return out

    return d


@dataclass
class Face:
    skin: str
    eyes: str = "round"  # round: 동그란 눈, smile: 웃어서 감긴 눈, shut: 깜빡이느라 감은 눈(눈꺼풀 조각에만 쓴다)
    size: float = 1.0
    iris: str = "#2a1d18"
    lash: bool = False
    brow: str = "#2b211c"
    brow_weight: float = 1.0
    arch: float = 1.0
    blush: float = 0.5
    mouth: str = "smile"  # smile, open, line
    lips: str = "#a2524a"
    glasses: str | None = None
    moustache: str | None = None


def face_paint(f: Frame, face: Face):
    c, R, H = f.centre, f.skull, f.height
    skin = rgb(face.skin)
    ex, ez = 0.385 * R[0], c[2] - 0.15 * R[2]
    rx, rz = 0.094 * R[0] * face.size, 0.155 * R[2] * face.size
    mz = ez - 0.36 * R[2]

    def paint(p, n):
        out = np.tile(skin, (len(p), 1)) * (1 + 0.012 * noise(p / H, 0.05, 4))[:, None]
        x, z = p[:, 0], p[:, 2]
        ax = np.abs(x)
        front = (p[:, 1] < c[1] - 0.25 * R[1]).astype(float)
        cheek = np.exp(-(((ax - ex - 0.21 * R[0]) / (0.2 * R[0])) ** 2 + ((z - ez + 0.2 * R[2]) / (0.12 * R[2])) ** 2))
        out = mix(out, "#f2988c", 0.62 * face.blush * cheek * front)
        dx, dz = (ax - ex) / rx, (z - ez) / rz
        side = (x - np.sign(x) * ex) / rx  # 두 눈의 빛점을 같은 쪽에 두려고 부호를 살린다.
        if face.eyes == "round":
            out = mix(out, face.iris, smoothstep(1.1, 0.88, dx**2 + dz**2) * front)
            out = mix(out, "#ffffff", smoothstep(0.14, 0.085, (side - 0.27) ** 2 + (dz - 0.36) ** 2) * front)
            out = mix(out, "#ffffff", 0.5 * smoothstep(0.04, 0.018, (side + 0.3) ** 2 + (dz + 0.44) ** 2) * front)
            if face.lash:
                t = np.clip((dx - 0.75) / 0.75, 0, 1)
                flick = np.abs(dz - (0.5 + 0.55 * t)) < 0.17 * (1 - 0.5 * t)
                out = mix(out, face.iris, (flick & (dx > 0.7) & (dx < 1.5)) * front)
        elif face.eyes == "shut":  # 가운데가 처진 선 하나. 속눈썹이 있으면 바깥 끝이 아래로 삐친다.
            line = ez - 0.34 * rz + 0.3 * rz * dx**2
            out = mix(out, face.iris, ((np.abs(z - line) < 0.0044 * H) & (np.abs(dx) < 1.06)) * front)
            if face.lash:
                tip = ez - 0.04 * rz - 0.55 * rz * (dx - 1.0)
                out = mix(out, face.iris, ((np.abs(z - tip) < 0.0036 * H) & (dx > 0.92) & (dx < 1.42)) * front)
        else:
            rho = 1.3 * rx
            r = np.hypot(ax - ex, z - (ez - 0.75 * rho))
            arc = (np.abs(r - rho) < 0.0042 * H) & (z - (ez - 0.75 * rho) > 0.42 * rho)
            out = mix(out, face.iris, arc * front)
        half = 0.125 * R[0]
        bz = ez + rz + 0.1 * R[2] - 0.02 * R[2] * face.arch * ((ax - ex) / half) ** 2
        brow = (np.abs(z - bz) < 0.0042 * H * face.brow_weight) & (np.abs(ax - ex) < half)
        out = mix(out, face.brow, 0.9 * brow * front)
        if face.mouth == "open":
            inside = ((x / (0.105 * R[0])) ** 2 + ((z - mz - 0.012 * H) / (0.11 * R[2])) ** 2 < 1) & (z < mz + 0.012 * H)
            out = mix(out, "#93403b", inside * front)
            tongue = inside & (((x / (0.07 * R[0])) ** 2 + ((z - mz + 0.012 * H) / (0.05 * R[2])) ** 2) < 1)
            out = mix(out, "#e58a84", tongue * front)
        elif face.mouth == "line":
            out = mix(out, face.lips, ((np.abs(z - mz - 0.003 * H + 0.9 * x * x / H) < 0.0034 * H) & (ax < 0.085 * R[0])) * front)
        else:
            rho = 0.125 * R[0]
            r = np.hypot(x, z - (mz + rho))
            out = mix(out, face.lips, ((np.abs(r - rho) < 0.0036 * H) & (z < mz + 0.42 * rho)) * front)
        if face.moustache:
            tuft = ((ax - 0.07 * R[0]) / (0.085 * R[0])) ** 2 + ((z - mz - 0.05 * R[2] + 0.25 * (ax - 0.07 * R[0])) / (0.05 * R[2])) ** 2 < 1
            out = mix(out, face.moustache, tuft * front)
        if face.glasses:
            g = 0.2 * R[0]
            ring = np.abs(np.hypot(ax - ex, z - ez) - g) < 0.0042 * H
            bridge = (np.abs(z - ez - 0.012 * H) < 0.0034 * H) & (ax < ex - g)
            out = mix(out, face.glasses, (ring | bridge) * front)
            arm = (np.abs(z - ez - 0.004 * H) < 0.0036 * H) & (ax > ex + g) & (p[:, 1] < c[1] + 0.12 * R[1])
            out = mix(out, face.glasses, arm.astype(float))
        return out

    return paint


LID_HIDE = 0.05  # 눈꺼풀을 머리 속에 넣어 두는 깊이(키에 대한 비율)
LID_LIFT = 0.0022  # 나왔을 때 얼굴에서 뜨는 높이


def eyelids(f: Frame, face: Face) -> Part:
    """깜빡일 때 눈을 덮는 조각 둘. 평소에는 머리 속에 있고, 'blink' 뼈를 앞으로 밀면 눈 위에 놓인다.

    얼굴과 같은 곡면에서 떼어 낸 모양에 눈만 빼고 같은 그림을 칠해서, 나와 있어도 얼굴과 경계가 서지 않는다.
    """
    c, R, H = f.centre, f.skull, f.height
    head = skull(f, False)
    ex, ez = 0.385 * R[0], c[2] - 0.15 * R[2]
    rx, rz = 0.094 * R[0] * face.size, 0.155 * R[2] * face.size
    wide, tall = (2.1 * rx, 1.7 * rz) if face.lash else (1.3 * rx, 1.3 * rz)  # 속눈썹 삐침까지 덮는다.
    rings, around = 5, 18
    turn = np.linspace(0, 2 * np.pi, around, endpoint=False)
    # 마지막 고리는 치맛단: 덮을 자리보다 조금 넓게 펴서 얼굴 속으로 묻는다. 그래야 조각의 가장자리가 떠 보이지 않는다.
    reach = [k / (rings - 1) for k in range(1, rings)] + [1.24]
    flat = [(0.0, 0.0)] + [(r * np.cos(a), r * np.sin(a)) for r in reach for a in turn]
    lift = np.where(np.arange(1 + rings * around) > (rings - 1) * around, -0.6, 1.0) * LID_LIFT
    tris = [(0, 1 + i, 1 + (i + 1) % around) for i in range(around)]
    for k in range(1, rings):
        a, b = 1 + (k - 1) * around, 1 + k * around
        for i in range(around):
            j = (i + 1) % around
            tris += [(a + i, b + i, b + j), (a + i, b + j, a + j)]
    flat, tris = np.array(flat), np.array(tris)
    verts, faces, normals = [], [], []
    for side in (1, -1):
        p = np.stack([side * ex + wide * flat[:, 0], np.zeros(len(flat)), ez + tall * flat[:, 1]], 1)
        lo, hi = np.full(len(p), c[1] - 1.5 * R[1]), np.full(len(p), c[1] - 0.2 * R[1])  # 머리 앞 바깥 → 안
        for _ in range(40):
            p[:, 1] = (lo + hi) / 2
            out = head(p) > 0
            lo, hi = np.where(out, p[:, 1], lo), np.where(out, hi, p[:, 1])
        h = 0.002 * H
        n = np.stack([head(p + h * e) - head(p - h * e) for e in np.eye(3)], 1)
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        t = tris if side == 1 else tris[:, ::-1]
        fn = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
        if (np.einsum("ij,ij->i", fn, n[t].mean(1)) > 0).mean() < 0.5:
            t = t[:, ::-1]
        faces.append(t + sum(len(v) for v in verts))
        verts.append(p + n * (lift * H)[:, None])
        normals.append(n)
    back = np.array([0, LID_HIDE * H, 0])
    shut = face_paint(f, replace(face, eyes="shut"))
    v = np.concatenate(verts) + back
    return Part("eye_lid", v, np.concatenate(faces), np.concatenate(normals), lambda q, nn: shut(q - back, nn), 10**6,
                f.rigid(len(v), head=1.0), texel=1.5, like=("face", -back))


def hairline(*points, mirror=True):
    """방위각마다 머리카락이 어디까지 내려오는지(높이각, 도)."""
    az, el = zip(*points)
    return lambda a: np.interp(np.abs(a) if mirror else a, az, el)


def hair_paint(f: Frame, colour: str, shine=0.2, strands=0.07):
    c0 = rgb(colour)
    bright = np.minimum(c0 * 1.8 + 0.1, 1)

    def paint(p, n):
        az, el, _ = angles(f, p)
        strand = noise(np.stack([az / 3.2, el / 60, np.zeros(len(p))], 1), 1.0, 3)
        out = np.tile(c0, (len(p), 1)) * (1 + strands * strand)[:, None]
        band = np.exp(-(((el - 50) / 7.5) ** 2)) * (0.55 + 0.45 * noise(np.stack([az / 14, np.zeros(len(p)), np.zeros(len(p))], 1), 1.0, 6))
        return mix(out, bright, shine * band)

    return paint


def _dome(f: Frame, grow, lift=(0, 0.004, 0.008)):
    return lambda p: shell(p, f.centre + np.array(lift) * f.height, f.skull + np.array(grow) * f.height)


def _cut(f: Frame, line, tufts=0.0, count=7.5, upto=64):
    """line보다 아래를 잘라 낸다. tufts는 앞머리가 갈라지는 깊이(도)."""

    def cut(p):
        az, el, r = angles(f, p)
        edge = line(az) + tufts * np.abs(np.sin(np.radians(az) * count)) * (np.abs(az) < upto)
        return np.radians(edge - el) * r

    return cut


def _fall(f: Frame, low, grow=0.022, behind=False, tuck=0.1):
    """아래로 떨어지는 머리. low는 끝나는 높이(m), behind면 어깨 뒤로만 내려온다."""
    c, R, H = f.centre, f.skull, f.height

    def d(p):
        z = p[..., 2]
        k = 1 - tuck * smoothstep(low + 0.07 * H, low, z)
        e = (np.hypot(p[..., 0] / ((R[0] + grow * H) * k), (p[..., 1] - c[1] - 0.004 * H) / ((R[1] + grow * H) * k)) - 1) * (R[1] + grow * H)
        out = smax(np.maximum(e, z - c[2]), low - z, 0.022 * H)
        return np.maximum(out, c[1] + 0.035 * H - p[..., 1]) if behind else out

    return d


def hair(f: Frame, style: str, colour: str, tie="#d9707b"):
    """머리 모양 하나를 조각들로 돌려준다."""
    c, R, H = f.centre, f.skull, f.height
    paint = hair_paint(f, colour)
    bone = dict(head=1.0)
    extra = []
    grooves = 0.0
    if style == "short":
        dome, cut = _dome(f, (0.016, 0.018, 0.03)), _cut(f, hairline((0, 31), (30, 33), (55, 27), (72, 9), (100, 4), (125, -14), (180, -24)), 5)
    elif style == "side":
        line = hairline((-180, -24), (-125, -14), (-100, 4), (-72, 9), (-58, 20), (-30, 22), (8, 30), (26, 47), (36, 34), (58, 24), (72, 9),
                        (100, 4), (125, -14), (180, -24), mirror=False)
        dome, cut = _dome(f, (0.016, 0.018, 0.03), (-0.006, 0.004, 0.008)), _cut(f, line)
    elif style == "back":  # 이마를 드러내고 넘긴 머리
        dome = _dome(f, (0.013, 0.016, 0.026))
        cut = _cut(f, hairline((0, 40), (20, 44), (38, 40), (56, 27), (72, 9), (100, 4), (125, -14), (180, -24)))
    elif style == "fringe":
        dome, cut = _dome(f, (0.018, 0.02, 0.032)), _cut(f, hairline((0, 17), (40, 19), (60, 16), (74, 6), (100, 2), (125, -16), (180, -26)), 6)
    elif style == "bowl":
        dome, cut = _dome(f, (0.026, 0.028, 0.034)), _cut(f, hairline((0, 12), (60, 12), (85, 8), (120, 2), (180, -4)), 2.5, 9)
    elif style in ("bob", "long"):
        front = hairline((0, 21), (36, 19), (47, 10), (53, -90), (180, -90)) if style == "bob" else hairline((0, 24), (30, 22), (44, 14), (50, -90), (180, -90))
        top, drop = _dome(f, (0.02, 0.022, 0.03)), _fall(f, c[2] - (0.95 if style == "bob" else 0.8) * R[2])
        back = _fall(f, (f.shoulder - 0.035) * H, behind=True, tuck=0.16) if style == "long" else None
        dome = lambda p: smin(smin(top(p), drop(p), 0.02 * H), back(p), 0.02 * H) if back else smin(top(p), drop(p), 0.02 * H)
        cut, grooves = _cut(f, front, 5 if style == "bob" else 4), 0.0022
    elif style == "twin":
        dome, cut = _dome(f, (0.018, 0.02, 0.03)), _cut(f, hairline((0, 15), (45, 15), (62, 8), (80, -6), (110, -16), (180, -28)), 5)
        for s in (-1, 1):
            root = c + np.array([s * (R[0] + 0.012 * H), 0.025 * H, 0.03 * H])
            tip = c + np.array([s * (R[0] + 0.062 * H), 0.035 * H, -0.085 * H])
            extra.append(Piece(lambda p, a=root, b=tip: capsule(p, a, b, 0.026 * H, 0.043 * H), paint, bone, 0.008 * H))
            extra.append(Piece(lambda p, a=root, s=s: shell(p, a + [s * 0.004 * H, 0, -0.004 * H], np.array([0.03, 0.034, 0.024]) * H), lambda p, n: np.tile(rgb(tie), (len(p), 1)), bone))
    elif style == "ponytail":
        dome, cut = _dome(f, (0.014, 0.016, 0.022)), _cut(f, hairline((0, 30), (50, 26), (70, 6), (100, 0), (125, -14), (180, -24)))
        a, b, e = (c + np.array(q) * H for q in ((0, 0.165, 0.055), (0, 0.235, 0.02), (0, 0.24, -0.14)))
        extra.append(Piece(lambda p: smin(capsule(p, a, b, 0.034 * H, 0.046 * H), capsule(p, b, e, 0.046 * H, 0.02 * H), 0.02 * H), paint, bone, 0.01 * H))
        extra.append(Piece(lambda p: shell(p, a + [0, 0.012 * H, -0.004 * H], np.array([0.032, 0.018, 0.032]) * H), lambda p, n: np.tile(rgb(tie), (len(p), 1)), bone))
    elif style == "perm":  # 뽀글머리: 머리통 위에 작은 공을 고르게 올린다.
        line = hairline((0, 27), (40, 28), (62, 18), (76, 2), (100, -6), (125, -20), (180, -28))
        i = np.arange(150)
        el, az = np.degrees(np.arcsin(1 - 2 * (i + 0.5) / 150)), (i * 137.508) % 360 - 180
        keep = el > line(az) + 3
        aim = np.stack([np.sin(np.radians(az)) * np.cos(np.radians(el)), -np.cos(np.radians(az)) * np.cos(np.radians(el)), np.sin(np.radians(el))], 1)[keep]
        curls = c + aim * (R + 0.014 * H)
        base = _dome(f, (0.012, 0.012, 0.012), (0, 0, 0))

        def dome(p):
            out = base(p)
            for at in curls:
                out = smin(out, np.linalg.norm(p - at, axis=-1) - 0.036 * H, 0.008 * H)
            return out

        cut = _cut(f, lambda a: line(a) - 6)
        paint = hair_paint(f, colour, 0.1, strands=0.02)
    elif style == "thin":
        dome, cut = _dome(f, (0.009, 0.009, 0.009), (0, 0, 0)), _cut(f, hairline((0, 62), (50, 52), (66, 12), (100, 2), (125, -12), (180, -22)))
    else:
        raise ValueError(style)

    def d(p):
        base = dome(p)
        if grooves:
            az, _, _ = angles(f, p)
            base = base - grooves * H * np.cos(np.radians(az) * 22)
        return smax(base, cut(p), 0.007 * H)

    return [Piece(d, paint, bone), *extra]


def headwear(f: Frame, kind: str, colour: str):
    c, R, H = f.centre, f.skull, f.height
    c0 = rgb(colour)
    bone = dict(head=1.0)
    if kind == "ball":  # 챙 달린 모자
        crown, cut = _dome(f, (0.028, 0.03, 0.04), (0, 0, 0.012)), _cut(f, hairline((0, 27), (60, 22), (90, 16), (180, 11)))
        hinge, dip = c + np.array([0, -(R[1] + 0.02 * H), 0.094 * H]), np.radians(14)

        def brim(p):  # 앞으로 갈수록 살짝 숙은 챙
            q = p - hinge
            y, z = q[..., 1] * np.cos(dip) - q[..., 2] * np.sin(dip), q[..., 1] * np.sin(dip) + q[..., 2] * np.cos(dip)
            return shell(np.stack([q[..., 0], y, z], -1), np.array([0, -0.07 * H, 0]), np.array([0.125, 0.11, 0.013]) * H)

        d = lambda p: smin(smax(crown(p), cut(p), 0.006 * H), brim(p), 0.012 * H)

        def paint(p, n):
            az, el, _ = angles(f, p)
            seam = (np.abs((az + 30) % 60 - 30) < 1.6) & (el > 30)
            band = (el < 31) & (p[:, 1] > c[1] - R[1] - 0.04 * H)
            out = np.tile(c0, (len(p), 1)) * (1 + 0.03 * noise(p / H, 0.01, 2))[:, None]
            return np.where((seam | band)[:, None], out * 0.86, out)

    elif kind == "flat":  # 납작한 헌팅캡
        top = lambda p: shell(p, c + np.array([0, -0.014 * H, 0.6 * R[2]]), np.array([R[0] * 0.82 + 0.024 * H, R[1] * 0.82 + 0.028 * H, 0.088 * H]))
        brim = lambda p: shell(p, c + np.array([0, -(R[1] * 0.82 + 0.042 * H), 0.5 * R[2]]), np.array([0.105, 0.055, 0.013]) * H)
        d = lambda p: smin(top(p), brim(p), 0.014 * H)

        def paint(p, n):
            q = p / H
            weave = 0.07 * np.sign(np.sin(q[:, 0] * 520) * np.sin(q[:, 1] * 520)) + 0.05 * noise(q, 0.02, 3)
            return np.tile(c0, (len(p), 1)) * (1 + weave)[:, None]

    else:  # 아기 털모자
        crown, cut = _dome(f, (0.016, 0.016, 0.02)), _cut(f, hairline((0, 20), (90, 12), (180, 4)))
        pom = lambda p: shell(p, c + np.array([0, 0.01 * H, R[2] + 0.03 * H]), np.full(3, 0.036 * H))
        d = lambda p: smin(smax(crown(p), cut(p), 0.008 * H), pom(p), 0.008 * H)

        def paint(p, n):
            az, el, r = angles(f, p)
            rib = 0.05 * np.sin(np.radians(az) * 28)
            fold = el < 31
            out = np.tile(c0, (len(p), 1)) * (1 + rib)[:, None]
            top = p[:, 2] > c[2] + R[2] + 0.012 * H
            return np.where(top[:, None], np.minimum(c0 * 1.25 + 0.08, 1), np.where(fold[:, None], out * 0.9, out))

    return Piece(d, paint, bone)


def head_parts(f: Frame, face: Face, style: str | None, colour="#2a1f1a", cap=None, tie="#d9707b") -> list[Part]:
    c, R, H = f.centre, f.skull, f.height
    head = skull(f, style not in ("bob", "long"))
    covers = (hair(f, style, colour, tie) if style else []) + ([headwear(f, *cap)] if cap else [])
    over = lambda p: np.min([piece.d(p) for piece in covers], axis=0)
    lo, hi = c - (R + 0.13 * H), c + (R + 0.13 * H)
    parts = [sculpt(f, "face", [Piece(head, face_paint(f, face), dict(head=1.0))], c - R - 0.05 * H, c + R + 0.05 * H, 0.0055 * H, 1300,
                    texel=1.5, cylinder=(c[:2], R[0] / 0.075), hide=(lambda v: over(v) < -0.012 * H) if covers else None)]
    if covers:
        lo[2] = min(lo[2], (f.shoulder - 0.06) * H)
        hi[1] += 0.06 * H
        parts.append(sculpt(f, "hair", covers, lo, hi, 0.0055 * H, 1500, texel=0.8, hide=lambda v: head(v) < -0.012 * H))
    if face.eyes == "round":  # 웃어서 이미 감긴 눈은 깜빡이지 않는다.
        parts.append(eyelids(f, face))
    return parts


# ─── 몸과 옷 ─────────────────────────────────────────────────────


def tint(colour, q, grain=0.035):
    """손으로 칠한 듯 살짝 얼룩이 있는 한 가지 색."""
    return np.tile(rgb(colour), (len(q), 1)) * (1 + grain * noise(q, 0.012, 1) + 0.02 * noise(q, 0.09, 2))[:, None]


def where(mask, a, b):
    return np.where(mask[:, None], a, b)


@dataclass
class Outfit:
    """옷. 색 함수는 (키로 나눈 위치, 법선)을 받는다."""

    top: object
    bottom: object
    shoes: tuple = ("#f1eee6", "#ffffff")
    sleeve: object = None  # 몸판과 다르면(조끼·반팔) 따로
    tail: float = 0.0  # 윗옷 자락이 엉덩이 아래로 내려오는 길이(키에 대한 비율)
    flare: float = 1.1  # 자락·치마가 퍼지는 정도
    skirt: object = None  # 치마 색. 있으면 치마를 입는다.
    skirt_length: float = 0.1
    hood: object = None
    pack: object = None
    belly: float = 0.0  # 배가 나온 정도
    girth: float = 1.0


def body(f: Frame, o: Outfit, skin: str) -> Part:
    H, W, P = f.height, f.wide, f.P
    sh, hip = f.shoulder, f.legs
    hem, chest = hip - 0.018, sh - 0.045
    r_hem, r_chest = 0.119 * W * o.girth, 0.092 * W
    sx = 0.118 * W
    skin_c = rgb(skin)
    scaled = lambda fn: (lambda p, n: fn(p / H, n))
    flesh = lambda p, n: np.tile(skin_c, (len(p), 1)) * (1 + 0.012 * noise(p / H, 0.05, 4))[:, None]

    def torso(p):
        z = p[..., 2] / H
        t = np.clip((z - hem) / (chest - hem), 0, 1)
        r = r_hem + (r_chest - r_hem) * t + o.belly * np.sin(np.pi * np.clip(t * 1.15, 0, 1)) * (p[..., 1] < 0)
        side = (np.hypot(p[..., 0], p[..., 1] / 0.84) - r * H) * 0.84
        core = smax(smax(side, (hem - z) * H, 0.007 * H), (z - sh - 0.012) * H, 0.03 * H)
        bar = capsule(p, P(-sx + 0.022, 0, sh - 0.014), P(sx - 0.022, 0, sh - 0.014), 0.048 * H)
        return smin(core, bar, 0.04 * H)

    lap = 0.007 * H
    pieces = [Piece(torso, scaled(o.top), f.soft(["pelvis", "spine_01", "spine_02", "spine_03"], 0.03), over=lap)]
    for s in "lr":
        a, b, e = f.at[f"upperarm_{s}"], f.at[f"lowerarm_{s}"], f.at[f"hand_{s}"]
        along = (e - a) / np.linalg.norm(e - a)
        arm = lambda p, a=a, b=b, e=e: smin(capsule(p, a, b, 0.047 * H, 0.043 * H), capsule(p, b, e, 0.043 * H, 0.046 * H), 0.012 * H)
        pieces.append(Piece(arm, scaled(o.sleeve or o.top), f.soft([f"upperarm_{s}", f"lowerarm_{s}", "spine_03"], 0.016), 0.022 * H, lap * 0.6))
        palm = e + along * 0.03 * H
        thumb = palm + np.array([-0.012 * H * (1 if s == "l" else -1), -0.03 * H, 0.006 * H])
        hand = lambda p, c=palm, t=thumb: smin(shell(p, c, np.array([0.037, 0.04, 0.045]) * H), shell(p, t, np.full(3, 0.017 * H)), 0.01 * H)
        pieces.append(Piece(hand, flesh, {f"hand_{s}": 1.0}, 0.004 * H))
    pieces.append(Piece(lambda p: capsule(p, P(0, 0, f.neck - 0.03), P(0, 0, f.neck + 0.06), 0.04 * H), flesh, dict(neck_01=0.6, spine_03=0.4), 0.008 * H))

    def legs(p):
        out = shell(p, P(0, 0, hip + 0.012), np.array([0.098 * W, 0.084, 0.06]) * H)
        for s in "lr":
            a, b, e = f.at[f"thigh_{s}"], f.at[f"calf_{s}"], f.at[f"foot_{s}"] - [0, 0, 0.008 * H]
            out = smin(out, smin(capsule(p, a, b, 0.056 * H, 0.052 * H), capsule(p, b, e, 0.052 * H, 0.047 * H), 0.012 * H), 0.016 * H)
        return out

    pieces.append(Piece(legs, scaled(o.bottom), f.soft(["pelvis", "thigh_l", "thigh_r", "calf_l", "calf_r"], 0.02)))
    upper, sole = rgb(o.shoes[0]), rgb(o.shoes[1])
    for s, sign in (("l", 1), ("r", -1)):
        centre = f.at[f"foot_{s}"] * [1, 0, 0] + np.array([0.003 * sign, -0.034, 0.04]) * H
        shoe = lambda p, c=centre: smax(shell(p, c, np.array([0.056, 0.094, 0.046]) * H), -p[..., 2], 0.01 * H)
        ink = lambda p, n: where(p[:, 2] < 0.013 * H, np.tile(sole, (len(p), 1)), np.tile(upper, (len(p), 1)) * (1 + 0.03 * noise(p / H, 0.012, 3))[:, None])
        pieces.append(Piece(shoe, ink, {f"foot_{s}": 1.0}, 0.003 * H, lap))
    if o.tail or o.skirt:
        low = hem - (o.skirt_length if o.skirt else o.tail)
        r1 = r_hem * (0.97 if o.skirt else 1.0)
        drape = lambda p: smax(rounded_cone(p, low * H, (hem + 0.03) * H, r1 * o.flare * H, r1 * H, 0.86), (low - p[..., 2] / H) * H, 0.012 * H)
        pieces.append(Piece(drape, scaled(o.skirt or o.top), f.soft(["pelvis", "spine_01", "thigh_l", "thigh_r"], 0.05), 0.0 if o.skirt else 0.006 * H, lap * (0.8 if o.skirt else 1)))
    if o.hood:
        pieces.append(Piece(lambda p: shell(p, P(0, 0.078, f.neck - 0.012), np.array([0.092, 0.05, 0.056]) * H), scaled(o.hood), dict(spine_03=1.0), 0.016 * H, lap))
    if o.pack:
        back = 0.84 * r_chest + 0.04
        pieces.append(Piece(lambda p: box(p, P(0, back, sh - 0.105), P(0.078, 0.044, 0.09), 0.03 * H), scaled(o.pack), dict(spine_03=0.65, spine_02=0.35), over=lap * 1.4))
    reach = 0.3 if o.pack else 0.22
    return sculpt(f, "body", pieces, np.array([-0.31, -0.19, -0.002]) * H, np.array([0.31, reach, f.neck + 0.075]) * H, 0.005 * H, 3400,
                  hide=lambda v: skull(f)(v) < -0.012 * H)


# 옷감 ─ 모두 (q, n) → 색. q는 키로 나눈 위치다.


def plain(colour, grain=0.035):
    return lambda q, n: tint(colour, q, grain)


def front_of(q, n):
    return (q[:, 1] < 0.01) & (n[:, 1] < 0.35)


def jacket(f: Frame, colour, inner, edge=None, gap=(0.03, 0.02), buttons=None, quilt=0.0, zipper=None, pocket=True, hemline=True):
    """앞을 연 겉옷과 안에 받쳐 입은 옷. gap은 목과 밑단에서 벌어진 폭."""
    dark = rgb(edge) if edge else rgb(colour) * 0.8
    hem = f.legs - 0.018

    def paint(q, n):
        out = tint(colour, q)
        if quilt:
            line = np.abs((q[:, 2] / quilt) % 1 - 0.5) > 0.455
            out = where(line, out * 0.84, out * (1 + 0.05 * np.sin(np.pi * ((q[:, 2] / quilt) % 1)))[:, None])
        front = front_of(q, n)
        ax, below = np.abs(q[:, 0]), f.neck - q[:, 2]
        if inner is not None:
            width = gap[0] + gap[1] * smoothstep(0.0, 0.26, below)
            panel = inner(q, n) if callable(inner) else tint(inner, q, 0.02)
            out = where(front & (ax < width), panel, out)
            out = where(front & (np.abs(ax - width - 0.004) < 0.004), np.tile(dark, (len(q), 1)), out)
        if zipper:
            out = where(front & (ax < 0.0042), np.tile(rgb(zipper), (len(q), 1)), out)
        if buttons:
            off = gap[0] + gap[1] + 0.022 if inner is not None else 0
            row = (np.hypot(q[:, 0] - off, ((below - 0.08) % 0.07) - 0.035) < 0.0105) & (below > 0.07) & (q[:, 2] > hem + 0.03)
            out = where(front & row, np.tile(rgb(buttons), (len(q), 1)), out)
        if pocket:
            slit = (np.abs(q[:, 2] - (hem + 0.075) + 0.4 * (ax - 0.07)) < 0.0035) & (np.abs(ax - 0.07) < 0.026)
            out = where(front & slit, out * 0.68, out)
        if hemline:
            out = where(np.abs(q[:, 2] - hem - 0.012) < 0.0028, out * 0.82, out)
        return out

    return paint


def round_body(q):
    """몸통 둘레를 따라 편 자리: (둘레, 높이)."""
    return np.arctan2(q[:, 0], -q[:, 1]) * 0.1, q[:, 2]


def round_arm(f: Frame):
    """팔 둘레를 따라 편 자리: (둘레, 어깨에서 손목 쪽으로)."""
    a, e = f.at["upperarm_l"] / f.height, f.at["hand_l"] / f.height
    d = (e - a) / np.linalg.norm(e - a)
    out = np.cross(d, [0, 1.0, 0])

    def coords(q):
        rel = q * [1, 1, 1]
        rel[:, 0] = np.abs(rel[:, 0])
        rel = rel - a
        return np.arctan2(rel[:, 1], rel @ out) * 0.045, rel @ d

    return coords


def striped(base, band, gap=0.026, width=0.4, wrap=round_body):
    return lambda q, n: where((wrap(q)[1] / gap) % 1 < width, tint(band, q, 0.02), tint(base, q, 0.02))


def dotted(base, dots, gap=0.0349, size=0.3, wrap=round_body):
    """잔꽃무늬: 어긋난 격자에 색을 돌려 가며 찍는다."""

    def paint(q, n):
        u, v = wrap(q)
        u, v = u / gap, v / gap
        row = np.floor(v)
        u = u + 0.5 * (row % 2)
        cell = (np.floor(u) * 3 + row * 5).astype(int)
        on = np.hypot(u % 1 - 0.5, v % 1 - 0.5) < size
        out = tint(base, q, 0.02)
        for i, colour in enumerate(dots):
            out = where(on & (cell % len(dots) == i), np.tile(rgb(colour), (len(q), 1)), out)
        return out

    return paint


def checked(base, line, gap=0.0314, wrap=round_body):
    def paint(q, n):
        u, v = wrap(q)
        out = tint(base, q, 0.02)
        return where(((u / gap) % 1 < 0.2) | ((v / gap) % 1 < 0.2), out * 0.5 + rgb(line) * 0.5, out)

    return paint


def suit(f: Frame, colour, shirt="#eef0f2", tie="#6d2f3a", band="#c9b27c"):
    """깃 사이로 셔츠와 넥타이가 보이는 정장 윗도리."""
    base = jacket(f, colour, None, buttons="#2b2d33", pocket=True)

    def paint(q, n):
        out = base(q, n)
        front = front_of(q, n)
        ax, below = np.abs(q[:, 0]), f.neck - q[:, 2]
        open_ = np.clip(0.052 - 0.36 * below, 0, 1)
        out = where(front & (ax < open_), tint(shirt, q, 0.015), out)
        out = where(front & (np.abs(ax - open_ - 0.011) < 0.011) & (open_ > 0), tint(colour, q) * 0.84, out)
        knot = np.where(below < 0.03, 0.012 + 0.2 * below, 0.012 + 0.07 * (below - 0.02))
        on = front & (ax < np.minimum(knot, open_ * 0.8 + 0.004)) & (below > 0.006)
        stripe = np.abs(((below + q[:, 0]) / 0.026) % 1 - 0.5) < 0.13
        return where(on, where(stripe, np.tile(rgb(band), (len(q), 1)), np.tile(rgb(tie), (len(q), 1))), out)

    return paint


def with_straps(paint, f: Frame, colour, at=0.062, width=0.013):
    """가방 끈 두 줄을 앞뒤로 얹는다."""

    def over(q, n):
        out = paint(q, n)
        on = (np.abs(np.abs(q[:, 0]) - at) < width) & (q[:, 2] > f.shoulder - 0.115) & (q[:, 1] < 0.03)
        return where(on, tint(colour, q, 0.02), out)

    return over


def band_at(paint, z, half, colour):
    return lambda q, n: where(np.abs(q[:, 2] - z) < half, tint(colour, q, 0.02), paint(q, n))


def short_sleeve(f: Frame, paint, skin, cut=0.085):
    """어깨에서 cut만큼만 소매, 그 아래는 맨팔."""
    return lambda q, n: where(q[:, 2] > f.shoulder - cut, paint(q, n), tint(skin, q, 0.012))


def denim(colour="#5f7d9f", fade=0.22):
    def paint(q, n):
        out = tint(colour, q, 0.05)
        worn = np.exp(-(((q[:, 2] - 0.2) / 0.05) ** 2)) * (n[:, 1] < -0.2)
        out = mix(out, np.minimum(rgb(colour) * 1.4 + 0.05, 1), fade * worn)
        return where(q[:, 2] < 0.066, out * 0.84, out)

    return paint


def shorts(f: Frame, colour, skin, sock="#f4f1ea"):
    knee = (f.legs + 0.055) / 2

    def paint(q, n):
        out = where(q[:, 2] > knee + 0.012, tint(colour, q), tint(skin, q, 0.012))
        return where(q[:, 2] < 0.1, tint(sock, q, 0.015), out)

    return paint


def bare(skin, sock=None, upto=0.1):
    return lambda q, n: where(q[:, 2] < upto, tint(sock, q, 0.015), tint(skin, q, 0.012)) if sock else tint(skin, q, 0.012)


def bag(colour, accent):
    def paint(q, n):
        out = tint(colour, q, 0.03)
        top = q[:, 2].max()
        out = where((np.abs(q[:, 2] - top + 0.055) < 0.0045) & (n[:, 1] > 0.3), np.tile(rgb(accent), (len(q), 1)), out)
        return where((q[:, 2] < top - 0.1) & (n[:, 1] > 0.5) & (np.abs(q[:, 0]) < 0.05), tint(accent, q, 0.02), out)

    return paint


# ─── 손에 든 것 ──────────────────────────────────────────────────


def held(f: Frame, side: str, name: str, mesh, paint) -> Part:
    v, faces = mesh
    return Part(name, v, faces, vertex_normals(v, faces), paint, len(faces) + 1, f.rigid(len(v), **{f"hand_{side}": 1.0}), texel=0.5)


def palm(f: Frame, side: str):
    a, e = f.at[f"upperarm_{side}"], f.at[f"hand_{side}"]
    return e + (e - a) / np.linalg.norm(e - a) * 0.03 * f.height


def cane(f: Frame, side="r", colour="#7a5234") -> Part:
    c, H = palm(f, side), f.height
    o = lambda y, z: [c[0], c[1] + y * H, c[2] + z * H]
    mesh = merge(tube([o(0.055, 0.012), o(0.03, 0.04), o(-0.004, 0.036), o(-0.01, 0.0), [c[0], c[1] - 0.01 * H, 0.012]], [0.011 * H, 0.011 * H, 0.011 * H, 0.0095 * H, 0.008 * H], 8),
                 tube([[c[0], c[1] - 0.01 * H, 0.014], [c[0], c[1] - 0.01 * H, 0.0]], 0.011 * H, 8))
    return held(f, side, "cane", mesh, lambda p, n: where(p[:, 2] < 0.014, np.tile(rgb("#2b2826"), (len(p), 1)), np.tile(rgb(colour), (len(p), 1))))


def briefcase(f: Frame, side="l", colour="#7a5a40") -> Part:
    c, H = palm(f, side), f.height
    mid = c + np.array([0, 0, -0.105]) * H
    half = np.array([0.024, 0.088, 0.062]) * H
    corners = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float) * half + mid
    faces = np.array([(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)])
    grip = tube([mid + [0, -0.035 * H, half[2]], mid + [0, -0.03 * H, half[2] + 0.03 * H], mid + [0, 0.03 * H, half[2] + 0.03 * H], mid + [0, 0.035 * H, half[2]]], 0.008 * H, 6)

    def paint(p, n):
        out = np.tile(rgb(colour), (len(p), 1)) * (1 + 0.04 * noise(p / H, 0.01, 2))[:, None]
        clasp = (np.abs(p[:, 2] - mid[2] - half[2] * 0.45) < 0.006 * H) & (np.abs(p[:, 1] - mid[1]) < 0.014 * H)
        flap = np.abs(p[:, 2] - mid[2] - half[2] * 0.3) < 0.0028 * H
        return where(clasp, np.tile(rgb("#d6c08a"), (len(p), 1)), where(flap | (p[:, 2] > mid[2] + half[2] + 0.004 * H), out * 0.72, out))

    return held(f, side, "case", merge((corners, faces), grip), paint)


# ─── 사람들 ─────────────────────────────────────────────────────


@dataclass
class Person:
    label: str
    frame: Frame
    dress: object  # Frame → 부품들
    gait: Gait = field(default_factory=Gait)
    clips: tuple = ("walk", "idle")
    holds: dict = field(default_factory=dict)  # 손 → 쥔 것(cane, leash, case)
    reach: float = 0.3375  # 손잡을 때 손이 몸 한가운데에서 나가는 거리(m)
    pace: float | None = None  # 손잡고 걸을 때의 보폭(m). 짝과 같은 값을 주면 둘의 발이 맞는다.
    sway: float = 0.05  # 잡은 손이 걸음마다 앞뒤로 흔들리는 폭(m). 보폭이 다른 짝은 작게 둔다.


def dress_man(f):
    skin = "#e6ba98"
    o = Outfit(jacket(f, "#34455c", "#f1ede4", "#2a384b", gap=(0.028, 0.02)), plain("#b8a37f"), ("#eeeae2", "#ffffff"))
    return [*head_parts(f, Face(skin, brow_weight=1.25, blush=0.3), "short", "#231c19"), body(f, o, skin)]


def dress_woman(f):
    skin = "#efc9ab"
    o = Outfit(jacket(f, "#b78a5c", "#efe6d6", "#a07648", gap=(0.03, 0.026), buttons="#6b4c2c", pocket=False), denim("#566f8d"), ("#5a463a", "#d9cbb4"), tail=0.085, flare=1.12)
    return [*head_parts(f, Face(skin, lash=True, brow="#3a2a22", brow_weight=0.8, blush=0.6, lips="#b8544f"), "long", "#33241d"), body(f, o, skin)]


def dress_mom(f):
    skin = "#ebc3a3"
    o = Outfit(striped("#f3efe6", "#2f3f5c"), denim("#7390b3", 0.2), ("#f4f1ea", "#d9b48a"), sleeve=striped("#f3efe6", "#2f3f5c", wrap=round_arm(f)))
    return [*head_parts(f, Face(skin, lash=True, brow="#33251f", brow_weight=0.85, blush=0.5), "bob", "#2a1e19"), body(f, o, skin)]


def dress_dad(f):
    skin = "#dfb391"
    top = jacket(f, "#8d9396", None, pocket=False)

    def hoodie(q, n):
        out = top(q, n)
        front = front_of(q, n)
        ax, below = np.abs(q[:, 0]), f.neck - q[:, 2]
        cord = front & (np.abs(ax - 0.022) < 0.0035) & (below > 0.02) & (below < 0.095)
        pouch = front & (np.abs(q[:, 2] - f.legs - 0.075 - 0.5 * np.maximum(ax - 0.045, 0)) < 0.0032) & (ax < 0.08)
        return where(cord, tint("#f1ede4", q, 0.01), where(pouch, out * 0.74, out))

    o = Outfit(hoodie, plain("#33363b"), ("#5b6268", "#f2f2ee"), hood=plain("#7f8588"), belly=0.006)
    return [*head_parts(f, Face(skin, brow="#1f1815", brow_weight=1.3, blush=0.25, glasses="#2b2726"), "side", "#1f1916"), body(f, o, skin)]


def dress_girl(f):
    skin = "#f1ccae"
    top = with_straps(jacket(f, "#e8b94a", None, edge="#d4a238", pocket=False), f, "#c65f6b", 0.058, 0.012)
    o = Outfit(top, bare(skin, "#f7f4ee", 0.12), ("#e58a8f", "#fbf7f2"), skirt=denim("#6c86a6", 0.15), skirt_length=0.075, flare=1.3,
               hood=plain("#dcae3f"), pack=bag("#c65f6b", "#f1d9a8"))
    return [*head_parts(f, Face(skin, size=1.12, lash=True, brow="#3b2b22", brow_weight=0.75, blush=0.8, mouth="open"), "twin", "#2c1f19"), body(f, o, skin)]


def dress_boy(f):
    skin = "#edc3a1"
    tee = band_at(plain("#5f9a86"), f.shoulder - 0.075, 0.02, "#f1e6cf")
    o = Outfit(tee, shorts(f, "#4a4f63", skin), ("#e2694f", "#ffffff"), sleeve=short_sleeve(f, plain("#5f9a86"), skin, 0.105))
    return [*head_parts(f, Face(skin, size=1.1, brow="#2b201b", blush=0.7, mouth="open"), "bowl", "#241b17"), body(f, o, skin)]


def dress_grandma(f):
    skin = "#deb28f"
    vest = jacket(f, "#8a6a94", None, zipper="#4d3856", quilt=0.04, pocket=True)
    o = Outfit(vest, dotted("#4a4058", ["#c8646e", "#dcb978", "#7fa594"], 0.0349, 0.26), ("#6d5a72", "#e8e2d8"),
               sleeve=dotted("#e9ddd0", ["#d4748c", "#b9566c", "#7fa38b"], 0.0283, 0.3, round_arm(f)), belly=0.01, girth=1.05)
    return [*head_parts(f, Face(skin, eyes="smile", iris="#4a3a33", brow="#8d8580", arch=1.6, blush=0.75, lips="#a85a52"), "perm", "#9a9591"), body(f, o, skin)]


def dress_grandpa(f):
    skin = "#d6a682"
    vest = jacket(f, "#8a8a63", None, zipper="#5d5d42", pocket=True)
    o = Outfit(vest, plain("#5a5c60"), ("#4a4540", "#2b2826"), sleeve=checked("#d8cdb8", "#8c5a4f", wrap=round_arm(f)), belly=0.006)
    face = Face(skin, eyes="smile", iris="#4a3a33", brow="#b9b2ac", brow_weight=1.5, arch=1.4, blush=0.45, glasses="#7d6a4c", moustache="#e4e0db")
    return [*head_parts(f, face, "thin", "#c9c5c0", cap=("flat", "#6a6252")), body(f, o, skin), cane(f, "r")]


def dress_student(f):
    skin = "#e8be9c"
    coat = with_straps(jacket(f, "#3b3e45", None, zipper="#1f2126", quilt=0.05, pocket=False, hemline=False), f, "#3f5a78")
    o = Outfit(coat, plain("#6d7178"), ("#f2f1ec", "#c9d3dc"), tail=0.11, flare=1.02, pack=bag("#3f5a78", "#d6dde4"), girth=1.04)
    return [*head_parts(f, Face(skin, brow="#1f1815", brow_weight=1.1, blush=0.35), "fringe", "#1d1714"), body(f, o, skin)]


def dress_walker(f):
    skin = "#eec7a8"
    o = Outfit(jacket(f, "#7f8c67", None, zipper="#565f45", quilt=0.036, pocket=True), plain("#33353c", 0.02), ("#f0a08c", "#ffffff"))
    face = Face(skin, lash=True, brow="#3a2920", brow_weight=0.85, blush=0.55)
    return [*head_parts(f, face, "ponytail", "#3a271d", cap=("ball", "#ece5d5"), tie="#565f45"), body(f, o, skin)]


def dress_worker(f):
    skin = "#dbae8b"
    o = Outfit(suit(f, "#4a4f59"), plain("#454a54", 0.02), ("#3a2c25", "#1f1815"), belly=0.008)
    return [*head_parts(f, Face(skin, size=0.94, brow="#211a17", brow_weight=1.35, arch=0.8, blush=0.2), "back", "#2b2523"), body(f, o, skin), briefcase(f, "l")]


# ─── 옷 색 변형 ────────────────────────────────────────────────
# 같은 사람, 같은 옷 모양에 색만 다른 차림. 원래 색 → 바꿀 색을 적는다. 얼굴·피부·눈썹은 건드리지
# 않고, 머리색은 검정과 짙은 갈색 사이에서만 조금 바꾼다. 지나가는 주민이 같은 옷으로 겹쳐 보이지
# 않게 하고, 함께 걷는 사람들의 옷을 고를 수 있게 하는 데 쓴다.
OUTFITS = {
    "man": {
        "b": {"#34455c": "#59633f", "#2a384b": "#474f32", "#b8a37f": "#474b55", "#231c19": "#33261d"},
        "c": {"#34455c": "#8a4b3f", "#2a384b": "#703c32", "#b8a37f": "#8d949b", "#eeeae2": "#3b3836"},
    },
    "woman": {
        "b": {"#b78a5c": "#8fa387", "#a07648": "#788c70", "#6b4c2c": "#4f5c49", "#566f8d": "#3f4a5e", "#33241d": "#241b18"},
        "c": {"#b78a5c": "#c79492", "#a07648": "#af7c7a", "#6b4c2c": "#7d4f4d", "#566f8d": "#8aa0ba", "#5a463a": "#f1ece2"},
    },
    "mom": {
        "b": {"#2f3f5c": "#a8483f", "#7390b3": "#4b5f7c", "#d9b48a": "#c9c2b4"},
        "c": {"#2f3f5c": "#3f6d58", "#f3efe6": "#f2ead6", "#7390b3": "#93979f", "#2a1e19": "#3a2a20"},
    },
    "dad": {
        "b": {"#8d9396": "#5f7f8f", "#7f8588": "#537282", "#33363b": "#3c3f47", "#5b6268": "#e9e5dc"},
        "c": {"#8d9396": "#ad8660", "#7f8588": "#9a7552", "#33363b": "#4b4741", "#1f1916": "#2e221b"},
    },
    "girl": {
        "b": {"#e8b94a": "#8fc7b2", "#d4a238": "#76ae99", "#dcae3f": "#81b9a4", "#c65f6b": "#e08f5c", "#e58a8f": "#f0c36a"},
        "c": {"#e8b94a": "#b9a5d8", "#d4a238": "#a08cc1", "#dcae3f": "#ab97cb", "#c65f6b": "#5f90b1", "#6c86a6": "#58606f", "#e58a8f": "#8fb7d4"},
    },
    "boy": {
        "b": {"#5f9a86": "#e0aa50", "#4a4f63": "#3f5a78", "#e2694f": "#4f9a7b"},
        "c": {"#5f9a86": "#6d90c8", "#4a4f63": "#5b5249", "#e2694f": "#e9b949", "#241b17": "#34261d"},
    },
    "grandma": {
        "b": {"#8a6a94": "#5f9087", "#4d3856": "#3b5a54", "#4a4058": "#3f4a53", "#6d5a72": "#4f5f66"},
        "c": {"#8a6a94": "#b3725e", "#4d3856": "#704537", "#4a4058": "#4f4741", "#6d5a72": "#6b5548"},
    },
    "grandpa": {
        "b": {"#8a8a63": "#607589", "#5d5d42": "#415160", "#8c5a4f": "#4f6b8d", "#6a6252": "#4f5b67"},
        "c": {"#8a8a63": "#916c50", "#5d5d42": "#604735", "#8c5a4f": "#6c7b50", "#6a6252": "#705b49", "#5a5c60": "#6f6a60"},
    },
    "student": {
        "b": {"#3b3e45": "#e9e4d8", "#1f2126": "#b9b2a2", "#3f5a78": "#2f3238", "#6d7178": "#3b3e45"},
        "c": {"#3b3e45": "#4b5e50", "#1f2126": "#303e34", "#3f5a78": "#8b5b4b", "#6d7178": "#4a4d55"},
    },
    "walker": {
        "b": {"#7f8c67": "#c9a3a8", "#565f45": "#97747b", "#f0a08c": "#8fb7c9"},
        "c": {"#7f8c67": "#7090af", "#565f45": "#4c6783", "#33353c": "#5a5d66", "#3a271d": "#261b17"},
    },
    "worker": {
        "b": {"#4a4f59": "#2f3d56", "#454a54": "#2b3851", "#6d2f3a": "#8b6b30", "#7a5a40": "#3a3230"},
        "c": {"#4a4f59": "#70635a", "#454a54": "#675b51", "#6d2f3a": "#3f5a78", "#eef0f2": "#f1ebdf"},
    },
}

ADULT = dict(head=0.345, legs=0.33)
CHILD = dict(head=0.4, legs=0.27, arm=0.2)
COUPLE = 1.03  # 손잡은 커플이 함께 딛는 보폭(m): 두 사람 제 보폭(1.09, 0.98)의 가운데
SLOW = dict(swing=34, arm=15, lean=6, lift=0.14, twist=4, roll=4.2, nod=2.0, sway=0.014, knee=0.91)

CAST = {
    "man": Person("30대 남", Frame(1.66, **ADULT), dress_man, clips=("walk", "idle", "hold_r"), pace=COUPLE),
    "woman": Person("30대 여", Frame(1.56, **ADULT, wide=0.95), dress_woman, Gait(swing=38, arm=22, twist=9), clips=("walk", "idle", "hold_l"), pace=COUPLE),
    "mom": Person("30대 엄마", Frame(1.56, **ADULT, wide=0.96), dress_mom, Gait(swing=38, arm=22), clips=("walk", "idle", "push", "hold_l"), reach=0.4, sway=0.012),
    "dad": Person("30대 아빠", Frame(1.68, **ADULT, wide=1.04), dress_dad, Gait(swing=38, arm=22, roll=3.6)),
    "girl": Person("일곱 살", Frame(1.1, **CHILD), dress_girl, Gait(swing=42, arm=34, lift=0.26, nod=4, roll=4), clips=("walk", "idle", "hold_r"), reach=0.275, sway=0.012),
    "boy": Person("여섯 살", Frame(1.04, **CHILD), dress_boy, Gait(swing=43, arm=38, lift=0.28, nod=4.5, roll=4.5, lean=5), clips=("walk", "idle", "hold_r"), reach=0.275, sway=0.012),
    "grandma": Person("70대 여", Frame(1.44, head=0.36, legs=0.31, wide=1.03), dress_grandma, Gait(**SLOW)),
    "grandpa": Person("70대 남", Frame(1.52, head=0.35, legs=0.32), dress_grandpa, Gait(**SLOW), holds={"r": "cane"}),
    "student": Person("고등학생", Frame(1.62, **ADULT), dress_student, Gait(swing=39, arm=18, lean=5, nod=2)),
    "walker": Person("반려견 보호자", Frame(1.56, **ADULT, wide=0.95), dress_walker, Gait(swing=40, arm=24), holds={"r": "leash"}),
    "worker": Person("40대 직장인", Frame(1.64, **ADULT, wide=1.04), dress_worker, Gait(swing=41, arm=20, lean=4, nod=1.8), holds={"l": "case"}),
}
