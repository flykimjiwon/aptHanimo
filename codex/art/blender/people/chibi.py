"""3등신 사람의 뼈대·형상·걸음. 몸과 머리, 옷을 거리장(SDF)으로 빚고 걸음도 식으로 만든다.

신체 자료나 동작 캡처를 쓰지 않는다. 뼈 이름은 실제 비율 사람과 같아서 앱은 둘을 같은 방식으로 다룬다.
좌표: Z가 위, -Y가 앞, +X가 왼쪽. 길이는 미터.
"""

from dataclasses import dataclass

import numpy as np
from motion import FRAMES, ORDER, Rig, about, frame
from tailor import Part, capsule, contour, ellipsoid, grid, smin

X, Y, Z = (1.0, 0, 0), (0, 1.0, 0), (0, 0, 1.0)
# 뼈마다 살이 붙는 굵기(키에 대한 비율). 가중치를 거리로 나눌 때 쓴다.
GIRTH = {"pelvis": 0.085, "spine": 0.09, "neck": 0.04, "head": 0.17, "clavicle": 0.03, "upperarm": 0.04,
         "lowerarm": 0.04, "hand": 0.036, "thigh": 0.055, "calf": 0.048, "foot": 0.04, "ball": 0.034}


class Frame:
    """관절 자리. 키에 대한 비율로 정한다: head는 머리, legs는 다리가 차지하는 몫."""

    names = ORDER

    def __init__(self, tall: float, head=0.345, legs=0.33, wide=1.0, arm=0.21):
        self.height, self.head_part, self.legs, self.wide = tall, head, legs, wide
        self.neck = 1 - head - 0.03
        hip, span = legs, self.neck - legs
        self.shoulder = self.neck - 0.035
        sx, out = 0.118 * wide, np.array([np.sin(np.radians(22)), 0, -np.cos(np.radians(22))])
        j = {"pelvis": (0, 0, hip + 0.015), "spine_01": (0, 0, hip + span * 0.22), "spine_02": (0, 0, hip + span * 0.44),
             "spine_03": (0, 0, hip + span * 0.66), "neck_01": (0, 0, self.neck), "head": (0, 0, self.neck + 0.03)}
        tails = {"head": (0, 0, 1.0)}
        parents = {"pelvis": None, "spine_01": "pelvis", "spine_02": "spine_01", "spine_03": "spine_02",
                   "neck_01": "spine_03", "head": "neck_01"}
        for s, sign in (("l", 1), ("r", -1)):
            top = np.array([sign * sx, 0, self.shoulder])
            side = out * [sign, 1, 1]
            leg = 0.055 * wide
            j |= {f"clavicle_{s}": (sign * 0.03, 0, self.shoulder - 0.005), f"upperarm_{s}": top,
                  f"lowerarm_{s}": top + side * arm * 0.52, f"hand_{s}": top + side * arm,
                  f"thigh_{s}": (sign * leg, 0, hip), f"calf_{s}": (sign * (leg + 0.002), -0.004, (hip + 0.055) / 2),
                  f"foot_{s}": (sign * (leg + 0.004), 0, 0.055), f"ball_{s}": (sign * (leg + 0.005), -0.07, 0.02)}
            tails |= {f"hand_{s}": top + side * (arm + 0.05), f"ball_{s}": (sign * (leg + 0.005), -0.115, 0.02)}
            parents |= {f"clavicle_{s}": "spine_03", f"upperarm_{s}": f"clavicle_{s}", f"lowerarm_{s}": f"upperarm_{s}",
                        f"hand_{s}": f"lowerarm_{s}", f"thigh_{s}": "pelvis", f"calf_{s}": f"thigh_{s}",
                        f"foot_{s}": f"calf_{s}", f"ball_{s}": f"foot_{s}"}
        self.at = {b: np.array(p, float) * tall for b, p in j.items()}
        child = {p: b for b, p in parents.items() if p and not b.startswith("clavicle")} | {"spine_03": "neck_01", "pelvis": "spine_01"}
        self.end = {b: np.array(tails[b], float) * tall if b in tails else self.at[child[b]] for b in ORDER}
        self.sk = {b: {"head": self.at[b], "tail": self.end[b], "parent": parents[b]} for b in ORDER}
        self.index = {b: i for i, b in enumerate(ORDER)}
        self.centre = np.array([0, 0, self.neck + 0.014 + head * 0.5]) * tall  # 머리통 한가운데
        self.skull = np.array([0.182, 0.168, head * 0.488]) * tall

    def P(self, x, y, z):
        return np.array([x, y, z], float) * self.height

    def rigid(self, count, **bones):
        w = np.zeros((count, len(ORDER)))
        for name, k in bones.items():
            w[:, self.index[name]] = k
        return w

    def soft(self, bones, sigma=0.022):
        """가까운 뼈에 부드럽게 나눠 붙인다. 왼쪽 뼈는 몸 왼쪽에만, 오른쪽 뼈는 오른쪽에만 듣는다."""
        H = self.height

        def weights(v):
            w = np.zeros((len(v), len(ORDER)))
            for b in bones:
                base = b.rsplit("_", 1)[0] if b[-2:] in ("_l", "_r") else b.split("_")[0]
                a, e = (self.at["thigh_l"], self.at["thigh_r"]) if b == "pelvis" else (self.at[b], self.end[b])
                k = np.exp(-np.maximum(capsule(v, a, e, GIRTH[base] * H), 0) / (sigma * H))
                if b[-2:] in ("_l", "_r"):
                    edge = np.clip(v[:, 0] / (0.006 * H) * (1 if b.endswith("_l") else -1) * 0.5 + 0.5, 0, 1)
                    k = k * edge
                w[:, self.index[b]] = k
            return w / np.maximum(w.sum(1, keepdims=True), 1e-9)

        return weights


def smax(a, b, k):
    return -smin(-a, -b, k)


def shell(p, centre, radii):
    """찌그러진 공까지의 거리. ellipsoid()보다 표면 가까이에서 고르다."""
    q = (p - centre) / radii
    n = np.linalg.norm(q, axis=-1)
    return (n - 1) * n / np.maximum(np.linalg.norm(q / radii, axis=-1), 1e-9)


def rounded_cone(p, z0, z1, r0, r1, squash=1.0, centre=(0.0, 0.0)):
    """세로로 선 둥근 원뿔대(치마·코트 자락). z0이 아래."""
    x, y = p[..., 0] - centre[0], (p[..., 1] - centre[1]) / squash
    t = np.clip((p[..., 2] - z0) / (z1 - z0), 0, 1)
    side = np.hypot(x, y) - (r0 + (r1 - r0) * t)
    return np.maximum(side * min(squash, 1.0), np.maximum(z0 - p[..., 2], p[..., 2] - z1))


@dataclass
class Piece:
    """한 덩어리 안의 조각: 모양, 색, 붙는 뼈. k는 앞 조각들과 이어 붙일 때의 둥글림(0이면 각지게).

    over는 이웃 조각 위로 색이 넘어가는 폭이다. 옷이 겹치는 오목한 모서리는 면을 줄일 때 들쭉날쭉해지므로,
    색의 경계를 모서리에서 매끈한 면 쪽으로 그만큼 옮겨 둔다.
    """

    d: object
    paint: object
    bones: object
    k: float = 0.0
    over: float = 0.0


def sculpt(f: Frame, name, pieces, lo, hi, cell, tris, texel=1.0, cylinder=None, hide=None, bright=None) -> Part:
    """조각들을 한 면으로 뽑는다. 화소와 정점은 가장 가까운 조각의 색과 뼈를 받는다."""
    def union(q):
        total = None
        for piece in pieces:
            d = piece.d(q)
            total = d if total is None else (smin(total, d, piece.k) if piece.k else np.minimum(total, d))
        return total

    p, origin = grid(lo, hi, cell)
    v, faces, n = contour(union(p), origin, cell)
    # 면과 법선이 바깥을 보게 한다. 머리카락에 가려 뚫린 얼굴은 부피로 앞뒤를 가릴 수 없어서 여기서 정해 둔다.
    out = np.stack([union(v + cell * e) - union(v - cell * e) for e in np.eye(3)], 1)
    if (np.einsum("ij,ij->i", n, out) > 0).mean() < 0.5:
        faces, n = faces[:, ::-1], -n

    def nearest(q):
        """면을 줄이면 화소가 원래 곡면에서 몇 mm 뜨고, 그만큼 조각 경계가 톱니처럼 흔들린다.
        그래서 화소를 원래 곡면 위로 되돌려 놓은 다음에 어느 조각인지 가린다."""
        h, steps = cell * 0.5, np.eye(3)
        grad = np.stack([union(q + h * e) - union(q - h * e) for e in steps], 1) / (2 * h)
        q = q - union(q)[:, None] * grad / np.maximum((grad**2).sum(1, keepdims=True), 0.25)
        return np.argmin(np.stack([piece.d(q) - piece.over for piece in pieces], 1), axis=1)

    if hide is not None:  # 다른 부품 속에 묻혀 보이지 않는 면은 버린다.
        gone = hide(v)
        faces = faces[~gone[faces].all(1)]
        used = np.unique(faces)
        remap = np.full(len(v), -1)
        remap[used] = np.arange(len(used))
        v, n, faces = v[used], n[used], remap[faces]
    who = nearest(v)
    w = np.zeros((len(v), len(ORDER)))
    for i, piece in enumerate(pieces):
        here = who == i
        if here.any():
            w[here] = piece.bones(v[here]) if callable(piece.bones) else f.rigid(int(here.sum()), **piece.bones)

    def paint(q, nn):
        out = np.zeros((len(q), 3))
        at = nearest(q)
        for i, piece in enumerate(pieces):
            here = at == i
            if here.any():
                out[here] = piece.paint(q[here], nn[here])
        return out

    return Part(name, v, faces, n, paint, tris, w, texel=texel, cylinder=cylinder, bright=bright)


# ─── 걸음 ───────────────────────────────────────────────────────


@dataclass
class Gait:
    """걸음새. 각도는 도, 길이는 다리 길이에 대한 비율."""

    swing: float = 40  # 다리가 앞뒤로 벌어지는 각. 보폭을 정한다. 다리가 짧아서 크게 벌려야 발걸음이 덜 잦다.
    lift: float = 0.2  # 발을 드는 높이
    arm: float = 26  # 팔 흔들기
    lean: float = 3  # 앞으로 숙이기
    sway: float = 0.011  # 디딘 발 쪽으로 몸이 실리는 폭(키에 대한 비율)
    twist: float = 7  # 골반이 도는 각
    roll: float = 3.2  # 몸이 좌우로 기우는 각
    nod: float = 2.6  # 머리가 까딱이는 각
    knee: float = 0.92  # 디딘 다리를 얼마나 펴는가. 덜 펼수록 몸이 덜 출렁인다.
    tuck: float = 8  # 팔을 몸 쪽으로 붙이는 각


STANCE = 0.54  # 한 걸음 주기에서 발이 땅에 붙어 있는 몫


def turn(axis, angle):
    return np.array([about(axis, a) for a in np.broadcast_to(angle, FRAMES)])


def bend(start, target, pole, upper, lower, ref):
    """두 마디가 target에 닿도록 굽힌다. 굽는 쪽은 pole, 기준 자세에서 굽는 쪽은 ref."""
    la, lb = np.linalg.norm(upper), np.linalg.norm(lower)
    v = target - start
    dist = np.clip(np.linalg.norm(v), 0.05 * (la + lb), (la + lb) * 0.999)
    v = v / np.linalg.norm(v)
    side = pole - v * (pole @ v)
    side /= np.linalg.norm(side)
    c = np.clip((la**2 + dist**2 - lb**2) / (2 * la * dist), -1, 1)
    joint = start + v * la * c + side * la * np.sqrt(1 - c * c)
    end = start + v * dist
    ref = np.array(ref, float)
    return frame(joint - start, side) @ frame(upper, ref).T, frame(end - joint, side) @ frame(lower, ref).T


def stride_of(rig: Rig, gait: Gait) -> float:
    return 2 * rig.leg * np.sin(np.radians(gait.swing)) / STANCE


def _legs(rig: Rig, delta, hips, paths):
    """발목이 paths를 따르도록 두 다리를 굽힌다. paths: 쪽 → (앞뒤, 높이, 발끝 각)."""
    pelvis = rig.head["pelvis"]
    for s, sign in (("l", 1), ("r", -1)):
        thigh, calf, foot, ball = (f"{b}_{s}" for b in ("thigh", "calf", "foot", "ball"))
        upper, lower = rig.head[calf] - rig.head[thigh], rig.head[foot] - rig.head[calf]
        back, up, pitch = paths[s]
        ru, rl = [], []
        for i in range(FRAMES):
            hip = pelvis + hips[i] + delta["pelvis"][i] @ (rig.head[thigh] - pelvis)
            a, b = bend(hip, rig.head[foot] + [0, back[i], up[i]], np.array([0.1 * sign, -1.0, 0.0]), upper, lower, (0, -1, 0))
            ru.append(a), rl.append(b)
        delta[thigh], delta[calf] = np.array(ru), np.array(rl)
        delta[foot] = turn(X, np.radians(pitch))
        delta[ball] = delta[foot]
    return delta


def walk(rig: Rig, f: Frame, gait: Gait):
    """제자리에서 걷는 한 주기. 디딘 발은 땅과 같은 빠르기로 뒤로 밀려서 미끄러지지 않는다."""
    u = np.arange(FRAMES) / FRAMES
    t = 2 * np.pi * u
    L, H = rig.leg, f.height
    reach = L * np.sin(np.radians(gait.swing))
    low = L - np.sqrt(max((0.992 * L) ** 2 - reach**2, 1e-6))  # 두 발이 다 닿을 때 골반이 내려가는 만큼
    high = L * (1 - gait.knee)
    dip = 0.5 + 0.5 * np.cos(2 * t - 0.5)
    hips = np.stack([gait.sway * H * np.sin(t - 0.2), np.zeros(FRAMES), -(high + (low - high) * dip)], 1)
    r = np.radians
    lean = turn(X, r(gait.lean))
    delta = {"pelvis": turn(Z, -r(gait.twist) * np.cos(t)) @ turn(Y, -r(gait.roll) * 0.6 * np.sin(t)) @ turn(X, r(gait.lean) * 0.4)}
    delta["spine_01"] = turn(Z, -r(gait.twist) * 0.4 * np.cos(t)) @ lean
    delta["spine_02"] = turn(Y, r(gait.roll) * 0.5 * np.sin(t)) @ lean
    chest = turn(Z, r(gait.twist) * 0.7 * np.cos(t)) @ turn(Y, r(gait.roll) * np.sin(t)) @ lean
    delta["spine_03"] = delta["neck_01"] = chest
    delta["head"] = turn(Y, r(gait.nod) * np.sin(t - 0.9)) @ turn(X, r(gait.nod) * 0.7 * np.cos(2 * t - 0.9) + r(gait.lean) * 0.3)
    for s, sign in (("l", 1), ("r", -1)):
        beat = sign * np.cos(t)  # 반대쪽 다리가 나갈 때 팔이 앞으로 간다.
        up = chest @ turn(X, r(gait.arm) * (beat - 0.12)) @ turn(Y, sign * r(gait.tuck))
        delta[f"clavicle_{s}"] = chest
        delta[f"upperarm_{s}"] = up
        delta[f"lowerarm_{s}"] = delta[f"hand_{s}"] = up @ turn(X, -r(10 + gait.arm * 0.7 * np.clip(-beat, 0, 1) + 6))
    paths = {}
    for s, shift in (("l", 0.0), ("r", 0.5)):
        ph = (u + shift) % 1
        down = ph < STANCE
        k = np.clip((ph - STANCE) / (1 - STANCE), 0, 1)
        back = np.where(down, -reach + 2 * reach * ph / STANCE, reach - 2 * reach * (0.5 - 0.5 * np.cos(np.pi * k)))
        up = np.where(down, 0, gait.lift * L * np.sin(np.pi * k) ** 0.8)
        pitch = np.where(down, 0, 24 * np.sin(np.pi * k) * (1 - 1.6 * k))
        paths[s] = (back, up, pitch)
    return _legs(rig, delta, hips, paths), hips


def idle(rig: Rig, f: Frame, calm=1.0, tuck=8.0):
    """서서 숨 쉬고 둘러보는 4초. 발은 제자리에 둔다."""
    t = 2 * np.pi * np.arange(FRAMES) / FRAMES
    H, r = f.height, np.radians
    hips = np.stack([0.006 * H * np.sin(t), np.zeros(FRAMES), -0.012 * rig.leg - 0.003 * H * (0.5 - 0.5 * np.cos(2 * t))], 1)
    still = np.tile(np.eye(3), (FRAMES, 1, 1))
    delta = {"pelvis": turn(Y, r(0.8) * np.sin(t)), "spine_01": still, "spine_02": turn(X, r(0.6) * np.sin(2 * t))}
    chest = turn(X, r(1.2) * np.sin(2 * t)) @ turn(Z, r(2.0) * calm * np.sin(t - 0.4))
    delta["spine_03"] = delta["neck_01"] = chest
    delta["head"] = turn(Z, r(11) * calm * np.sin(t - 0.9)) @ turn(Y, r(2.5) * np.sin(2 * t + 0.4)) @ turn(X, r(1.5) * np.sin(t + 1.2))
    for s, sign in (("l", 1), ("r", -1)):
        up = chest @ turn(X, r(1.6) * np.sin(2 * t + sign)) @ turn(Y, sign * r(tuck + 1.0 * np.sin(2 * t)))
        delta[f"clavicle_{s}"] = chest
        delta[f"upperarm_{s}"] = up
        delta[f"lowerarm_{s}"] = delta[f"hand_{s}"] = up @ turn(X, -r(9))
    flat = np.zeros(FRAMES)
    return _legs(rig, delta, hips, {"l": (flat, flat, flat), "r": (flat, flat, flat)}), hips


def carry(rig: Rig, delta, hips, side, at, elbow=(0.5, 0.8, -0.6), level=True):
    """손목을 at(프레임, 3)에 둔다. level이면 손이 돌지 않아 쥔 물건이 늘 바로 서 있다."""
    grip = np.eye(3) if level else None
    return rig.reach(delta, hips, side, at, elbow=elbow, grip=grip)
