"""CMU 모션캡처(BVH) 걸음을 우리 뼈대로 옮기고, 이어지는 한 걸음 주기로 자른다."""

from pathlib import Path

import numpy as np

BONES = {
    "pelvis": "Hips", "spine_01": "LowerBack", "spine_02": "Spine", "spine_03": "Spine1",
    "neck_01": "Neck1", "head": "Head",
    **{f"{a}_{s}": f"{full}{b}" for s, full in (("l", "Left"), ("r", "Right")) for a, b in (
        ("clavicle", "Shoulder"), ("upperarm", "Arm"), ("lowerarm", "ForeArm"), ("hand", "Hand"),
        ("thigh", "UpLeg"), ("calf", "Leg"), ("foot", "Foot"), ("ball", "ToeBase"))},
}
ORDER = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head"] + [
    f"{b}_{s}" for s in "lr" for b in ("clavicle", "upperarm", "lowerarm", "hand", "thigh", "calf", "foot", "ball")]
SWAP = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float)  # Y 위·Z 앞 → Z 위·-Y 앞
FRAMES = 24


def rot(axis, deg):
    a = np.radians(np.asarray(deg, float))
    c, s, o, i = np.cos(a), np.sin(a), np.zeros_like(a), np.ones_like(a)
    m = {"X": [[i, o, o], [o, c, -s], [o, s, c]], "Y": [[c, o, s], [o, i, o], [-s, o, c]],
         "Z": [[c, -s, o], [s, c, o], [o, o, i]]}[axis]
    return np.moveaxis(np.array(m), (0, 1), (-2, -1))


def about(axis, rad):
    axis = np.asarray(axis, float) / np.linalg.norm(axis)
    k = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + np.sin(rad) * k + (1 - np.cos(rad)) * k @ k


def between(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v = np.cross(a, b)
    n = np.linalg.norm(v)
    return np.eye(3) if n < 1e-8 else about(v / n, np.arctan2(n, a @ b))


def read_bvh(path: Path):
    joints, stack, lines = [], [], iter(Path(path).read_text().splitlines())
    for line in lines:
        w = line.split()
        if not w:
            continue
        if w[0] in ("ROOT", "JOINT"):
            joints.append({"name": w[1], "parent": stack[-1] if stack else -1, "channels": []})
            stack.append(len(joints) - 1)
        elif w[0] == "End":
            stack.append(-2)
        elif w[0] == "}":
            stack.pop()
        elif w[0] == "OFFSET" and stack[-1] >= 0:
            joints[stack[-1]]["offset"] = np.array([float(x) for x in w[1:4]])
        elif w[0] == "CHANNELS":
            joints[stack[-1]]["channels"] = w[2:]
        elif w[0] == "Frame":
            dt = float(w[2])
            break
    data = np.array([[float(x) for x in ln.split()] for ln in lines if ln.strip()])
    world_r, world_p, at = {}, {}, 0
    names = [j["name"] for j in joints]
    for i, j in enumerate(joints):
        r = np.tile(np.eye(3), (len(data), 1, 1))
        t = np.tile(j["offset"], (len(data), 1)).astype(float)
        for ch in j["channels"]:
            col = data[:, at]
            at += 1
            if ch.endswith("position"):
                t[:, "XYZ".index(ch[0])] = col
            else:
                r = r @ rot(ch[0], col)
        if j["parent"] < 0:
            world_r[i], world_p[i] = r, t
        else:
            pr, pp = world_r[j["parent"]], world_p[j["parent"]]
            world_r[i] = pr @ r
            world_p[i] = pp + np.einsum("nij,nj->ni", pr, t)
    rr = {n: SWAP @ world_r[i] @ SWAP.T for i, n in enumerate(names)}
    pp = {n: world_p[i] @ SWAP.T for i, n in enumerate(names)}
    return rr, pp, dt


def slerp_to(a, b, t):
    """회전 a에서 b로 t만큼."""
    d = a.T @ b
    ang = np.arccos(np.clip((np.trace(d) - 1) / 2, -1, 1))
    if ang < 1e-7:
        return a
    ax = np.array([d[2, 1] - d[1, 2], d[0, 2] - d[2, 0], d[1, 0] - d[0, 1]])
    return a @ about(ax, ang * t)


def smooth(m):
    u, _, vt = np.linalg.svd(m)
    return u @ vt


def gait(path: Path, near: float = 0.5):
    """발 디딤을 찾아 한 주기(왼발→왼발)를 뽑는다. 진행 방향은 -Y로 맞춘다."""
    r, p, dt = read_bvh(path)
    body = slice(1, None)
    travel = p["Hips"][-1] - p["Hips"][1]
    yaw = np.arctan2(travel[0], -travel[1])  # -Y 기준 회전
    fix = about([0, 0, 1], -yaw)
    tpose = {n: m[0] for n, m in r.items()}
    tpos = {n: q[0] for n, q in p.items()}
    r = {n: fix @ m[body] for n, m in r.items()}
    p = {n: q[body] @ fix.T for n, q in p.items()}
    reach = -(p["LeftFoot"] - p["Hips"])[:, 1]
    k = np.ones(15) / 15
    reach = np.convolve(np.pad(reach, 7, mode="edge"), k, "valid")
    gap = int(0.7 / dt)
    peaks = [i for i in range(gap // 3, len(reach) - gap // 3) if reach[i] == reach[max(0, i - gap // 2): i + gap // 2 + 1].max()]
    pairs = [(a, b) for a, b in zip(peaks, peaks[1:]) if 0.7 < (b - a) * dt < 2.2]
    if not pairs:
        raise ValueError(f"걸음 주기를 찾지 못함: {path} {peaks}")

    def closure(ab):
        return sum(np.linalg.norm(r[n][ab[0]] - r[n][ab[1]]) for n in BONES.values())

    a, b = min(pairs, key=closure)
    leg = np.linalg.norm(tpos["LeftUpLeg"] - tpos["LeftLeg"]) + np.linalg.norm(tpos["LeftLeg"] - tpos["LeftFoot"])
    at = np.linspace(a, b, FRAMES, endpoint=False)
    rotations, hips = {}, []
    for bone, src in BONES.items():
        m = r[src]
        out = []
        end = m[a] @ m[b].T
        for i, f in enumerate(at):
            lo, t = int(f), f - int(f)
            x = slerp_to(m[lo], m[min(lo + 1, len(m) - 1)], t)
            out.append(slerp_to(np.eye(3), end, i / FRAMES) @ x)
        rotations[bone] = np.array(out)
    h = p["Hips"]
    line = np.array([h[int(f)] * (1 - f % 1) + h[min(int(f) + 1, len(h) - 1)] * (f % 1) for f in at])
    drift = h[b] - h[a]
    line = line - h[a] - np.arange(FRAMES)[:, None] / FRAMES * drift
    line -= line.mean(axis=0)
    return {
        "rot": rotations, "hips": line / leg, "stride": -drift[1] / leg, "seconds": (b - a) * dt,
        "tpose": tpose, "tpos": tpos, "closure": closure((a, b)), "file": Path(path).name,
    }


def rest_pose(cycle):
    """가만히 선 자세: 걷기 원본의 T자세에서 팔만 내린다."""
    return cycle


class Rig:
    """체형별 관절 위치. 자세는 세계 회전(기준 자세 대비)으로 다룬다."""

    def __init__(self, sk):
        self.head = {b: np.array(sk[b]["head"]) for b in ORDER}
        self.tail = {b: np.array(sk[b]["tail"]) for b in ORDER}
        self.parent = {b: sk[b]["parent"] if sk[b]["parent"] in ORDER else None for b in ORDER}
        self.child = {"upperarm": "lowerarm", "lowerarm": "hand", "thigh": "calf", "calf": "foot"}
        self.leg = np.linalg.norm(self.head["thigh_l"] - self.head["calf_l"]) + np.linalg.norm(self.head["calf_l"] - self.head["foot_l"])

    def direction(self, bone):
        base, _, side = bone.rpartition("_")
        end = self.head[f"{self.child[base]}_{side}"] if base in self.child else self.tail[bone]
        return end - self.head[bone]

    def retarget(self, cycle):
        """원본 T자세 대비 회전을 우리 기준 자세에 얹는다."""
        tpos = cycle["tpos"]
        ends = {"upperarm": "ForeArm", "lowerarm": "Hand", "thigh": "Leg", "calf": "Foot"}
        delta = {}
        for bone in ORDER:
            base, _, side = bone.rpartition("_")
            src = BONES[bone]
            align = np.eye(3)
            if base in ends:
                full = "Left" if side == "l" else "Right"
                want = tpos[f"{full}{ends[base]}"] - tpos[src]
                align = between(self.direction(bone), want)
            elif base == "hand":
                full = "Left" if side == "l" else "Right"
                want = tpos[f"{full}Hand"] - tpos[f"{full}ForeArm"]
                align = between(self.head[bone] - self.head[f"lowerarm_{side}"], want)
            elif base in ("foot", "ball"):
                d = self.direction(bone) * [1, 1, 0]
                align = between(d, np.array([0, -1.0, 0]))
            delta[bone] = cycle["rot"][bone] @ cycle["tpose"][BONES[bone]].T @ align
        for s in "lr":  # 발가락은 위로만, 40도까지만 꺾인다.
            rel = np.swapaxes(delta[f"foot_{s}"], 1, 2) @ delta[f"ball_{s}"]
            pitch = np.clip(np.arctan2(rel[:, 2, 1], rel[:, 2, 2]), -0.7, 0)
            delta[f"ball_{s}"] = np.array([f @ about([1, 0, 0], a) for f, a in zip(delta[f"foot_{s}"], pitch)])
        return delta

    def spread(self, delta, deg):
        """두꺼운 옷을 입은 만큼 팔을 몸에서 벌린다."""
        out = {b: m.copy() for b, m in delta.items()}
        for s, sign in (("l", -1), ("r", 1)):
            r = about([0, 1, 0], np.radians(deg) * sign)
            turn = np.array([t @ r @ t.T for t in delta["spine_03"]])
            for b in self.descend(f"upperarm_{s}"):
                out[b] = turn @ out[b]
        return out

    def forward(self, delta, hips):
        """회전으로 관절 위치를 구한다. 반환: 뼈 → (프레임, 3)."""
        pos = {}
        for b in ORDER:
            q = self.parent[b]
            if q is None:
                pos[b] = self.head[b] + hips
            else:
                pos[b] = pos[q] + np.einsum("nij,j->ni", delta[q], self.head[b] - self.head[q])
        return pos

    def reach(self, delta, hips, side, target, elbow=(0.6, 0.5, -1.0), grip=None):
        """손목이 target(프레임, 3)에 닿도록 팔 두 마디를 굽힌다."""
        up, low, hand = f"upperarm_{side}", f"lowerarm_{side}", f"hand_{side}"
        sign = 1 if side == "l" else -1
        pole = np.array([elbow[0] * sign, elbow[1], elbow[2]])
        pos = self.forward(delta, hips)
        la = np.linalg.norm(self.head[low] - self.head[up])
        lb = np.linalg.norm(self.head[hand] - self.head[low])
        du, dl = self.head[low] - self.head[up], self.head[hand] - self.head[low]
        n = len(hips)
        target = np.broadcast_to(target, (n, 3))
        out_u, out_l, out_h = [], [], []
        for i in range(n):
            s = pos[up][i]
            v = target[i] - s
            dist = np.clip(np.linalg.norm(v), 0.05, (la + lb) * 0.998)
            v = v / np.linalg.norm(v)
            side_dir = pole - v * (pole @ v)
            side_dir /= np.linalg.norm(side_dir)
            c = np.clip((la**2 + dist**2 - lb**2) / (2 * la * dist), -1, 1)
            e = s + v * la * c + side_dir * la * np.sqrt(1 - c * c)
            w = s + v * dist
            # 두 마디가 같은 평면에서 굽도록 축을 맞춘다.
            ru = frame(e - s, side_dir) @ frame(du, np.array([0, 1.0, 0])).T
            rl = frame(w - e, side_dir) @ frame(dl, np.array([0, 1.0, 0])).T
            out_u.append(ru)
            out_l.append(rl)
            out_h.append(rl if grip is None else grip)
        delta = dict(delta)
        delta[up], delta[low], delta[hand] = np.array(out_u), np.array(out_l), np.array(out_h)
        return delta

    def lean(self, delta, amounts):
        """허리·목을 앞뒤로 숙인다(도, 앞이 양수). 자식 뼈는 함께 돈다."""
        out = {b: m.copy() for b, m in delta.items()}
        for bone, deg in amounts.items():
            r = about([1, 0, 0], np.radians(deg))
            for b in self.descend(bone):
                out[b] = r @ out[b]
        return out

    def descend(self, bone):
        found = [bone]
        for b in ORDER:
            if self.parent[b] in found:
                found.append(b)
        return found


def frame(d, up):
    z = d / np.linalg.norm(d)
    x = np.cross(up, z)
    x = x / max(np.linalg.norm(x), 1e-9)
    return np.stack([x, np.cross(z, x), z], axis=1)


def grounded(rig: Rig, delta, hips, soles):
    """발바닥이 늘 땅에 닿도록 골반 높이를 다시 맞춘다. soles: 뼈 → 기준 자세 바닥 점들."""
    pos = rig.forward(delta, hips)
    low = np.full(len(hips), np.inf)
    for b, pts in soles.items():
        w = pos[b][:, None] + np.einsum("nij,kj->nki", delta[b], pts - rig.head[b])
        low = np.minimum(low, w[..., 2].min(axis=1))
    k = np.array([0.1, 0.2, 0.4, 0.2, 0.1])
    ring = np.convolve(np.r_[low[-2:], low, low[:2]], k, "valid")
    out = hips.copy()
    out[:, 2] -= ring
    return out


def standing(path: Path, seconds=4.0):
    """'버스 기다리기' 캡처에서 발을 거의 떼지 않는 구간을 골라 이어지게 만든다."""
    r, p, dt = read_bvh(path)
    tpose = {n: m[0] for n, m in r.items()}
    tpos = {n: q[0] for n, q in p.items()}
    n = int(seconds / dt)
    leg = np.linalg.norm(tpos["LeftUpLeg"] - tpos["LeftLeg"]) + np.linalg.norm(tpos["LeftLeg"] - tpos["LeftFoot"])
    best = None
    for a in range(60, len(p["Hips"]) - n - 1, 40):
        feet = sum(np.ptp(p[f][a : a + n], axis=0).max() for f in ("LeftFoot", "RightFoot")) / leg
        head = np.ptp(p["Head"][a : a + n], axis=0).max() / leg
        arms = sum(np.maximum(p[f"{s}Hand"][a : a + n, 2] - p["Hips"][a : a + n, 2], 0).max() for s in ("Left", "Right")) / leg
        close = sum(np.linalg.norm(r[b][a] - r[b][a + n]) for b in BONES.values())
        score = feet * 6 + head * 2 + arms * 3 + close * 0.4
        if best is None or score < best[0]:
            best = (score, a, feet, close)
    _, a, feet, close = best
    b = a + n
    hip = p["LeftUpLeg"][a:b].mean(0) - p["RightUpLeg"][a:b].mean(0)
    yaw = np.arctan2(hip[1], hip[0])
    fix = about([0, 0, 1], -yaw)
    at = np.linspace(a, b, FRAMES, endpoint=False).astype(int)
    rotations = {}
    for bone, src in BONES.items():
        m = fix @ r[src]
        end = m[a] @ m[b].T
        rotations[bone] = np.array([slerp_to(np.eye(3), end, i / FRAMES) @ m[f] for i, f in enumerate(at)])
    # 캡처에는 버스를 보려고 몸을 숙이는 동작도 있다. 가장 곧게 선 순간을 바탕으로 흔들림만 조금 남긴다.
    top, base = p["Head"][at], p["Hips"][at]
    upright = int(np.argmin(np.linalg.norm((top - base)[:, :2], axis=1)))
    calm = 0.3
    rotations = {k: np.array([slerp_to(m[upright], q, calm) for q in m]) for k, m in rotations.items()}
    h = p["Hips"] @ fix.T
    line = calm * (h[at] - h[a] - np.arange(FRAMES)[:, None] / FRAMES * (h[b] - h[a]))
    return {"rot": rotations, "hips": (line - line.mean(0)) / leg, "stride": 0.0, "seconds": seconds,
            "tpose": tpose, "tpos": tpos, "closure": close, "feet": feet, "file": Path(path).name}
