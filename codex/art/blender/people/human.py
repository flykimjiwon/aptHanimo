"""MakeHuman 기본 메시(CC0)와 타깃(CC0)으로 사람 몸을 만든다.

MakeHuman 프로그램 코드(AGPL)는 쓰지 않는다. 데이터 파일(CC0)만 직접 읽는다.
좌표: MakeHuman(Y 위, Z 앞, 데시미터) → Blender(Z 위, -Y 앞, 미터).
"""

import json
from functools import lru_cache
from pathlib import Path

import numpy as np


class Source:
    def __init__(self, makehuman: Path, mpfb: Path):
        self.data = Path(makehuman) / "makehuman" / "data"
        self.rigs = Path(mpfb) / "src" / "mpfb" / "data" / "rigs" / "standard"
        self.verts, self.groups, self.uvs = _read_obj(self.data / "3dobjs" / "base.obj")
        self.rig = json.loads((self.rigs / "rig.game_engine.json").read_text())
        self.weights = json.loads((self.rigs / "weights.game_engine.json").read_text())["weights"]

    @lru_cache(maxsize=None)
    def target(self, name: str) -> np.ndarray:
        out = np.zeros_like(self.verts)
        for line in (self.data / "targets" / f"{name}.target").read_text().splitlines():
            if line and line[0] != "#":
                i, x, y, z = line.split()
                out[int(i)] = float(x), float(y), float(z)
        return out


def _read_obj(path: Path):
    verts, uvs, groups, current = [], [], {}, None
    for line in path.read_text().splitlines():
        head, _, rest = line.partition(" ")
        if head == "v":
            verts.append([float(v) for v in rest.split()[:3]])
        elif head == "vt":
            uvs.append([float(v) for v in rest.split()[:2]])
        elif head == "g":
            current = groups.setdefault(rest.strip(), [])
        elif head == "f":
            corners = [c.split("/") for c in rest.split()]
            face = [int(c[0]) - 1 for c in corners]
            current.append(face if len(set(face)) == len(face) else list(dict.fromkeys(face)))
    return np.array(verts), groups, np.array(uvs)


def age_weights(years: float) -> dict[str, float]:
    """나이 → 네 기준 체형의 섞는 비율. 기준 나이는 1·10·25·90세."""
    stops = [("baby", 1), ("child", 10), ("young", 25), ("old", 90)]
    years = min(max(years, 1), 90)
    for (a, ya), (b, yb) in zip(stops, stops[1:]):
        if years <= yb:
            t = (years - ya) / (yb - ya)
            return {k: w for k, w in ((a, 1 - t), (b, t)) if w > 1e-6}
    raise ValueError(years)


def split(value: float, low: str, mid: str, high: str) -> dict[str, float]:
    """0~1 값을 최소·보통·최대 세 기준으로 나눈다."""
    if value < 0.5:
        return {k: w for k, w in ((low, 1 - value * 2), (mid, value * 2)) if w > 1e-6}
    return {k: w for k, w in ((mid, 2 - value * 2), (high, value * 2 - 1)) if w > 1e-6}


def shape(
    source: Source,
    *,
    male: float,
    years: float,
    muscle: float = 0.5,
    weight: float = 0.5,
    height: float = 0.5,
    details: dict[str, float] | None = None,
) -> np.ndarray:
    """모든 정점(보조 형상·관절 큐브 포함)을 미터 단위 Blender 좌표로 돌려준다."""
    v = source.verts.copy()
    muscles = split(muscle, "minmuscle", "averagemuscle", "maxmuscle")
    weights = split(weight, "minweight", "averageweight", "maxweight")
    for sex, sw in (("male", male), ("female", 1 - male)):
        if sw < 1e-6:
            continue
        for age, aw in age_weights(years).items():
            v += source.target(f"macrodetails/asian-{sex}-{age}") * sw * aw
            for m, mw in muscles.items():
                for w, ww in weights.items():
                    k = sw * aw * mw * ww
                    v += source.target(f"macrodetails/universal-{sex}-{age}-{m}-{w}") * k
                    if abs(height - 0.5) > 1e-6:
                        side = "maxheight" if height > 0.5 else "minheight"
                        amount = abs(height - 0.5) * 2
                        name = f"macrodetails/height/{sex}-{age}-{m}-{w}-{side}"
                        v += source.target(name) * k * amount
    for name, amount in (details or {}).items():
        v += source.target(name) * amount
    out = np.stack([v[:, 0], -v[:, 2], v[:, 1]], axis=1) * 0.1
    ground = joint(source, out, "joint-ground")[2]
    out[:, 2] -= ground
    return out


def joint(source: Source, v: np.ndarray, name: str) -> np.ndarray:
    ids = np.unique(np.concatenate([np.array(f) for f in source.groups[name]]))
    return v[ids].mean(axis=0)


def skeleton(source: Source, v: np.ndarray) -> dict[str, dict]:
    """게임용 뼈대를 이 체형의 관절 위치에 맞춘다."""
    def place(spec):
        if spec["strategy"] == "CUBE":
            return joint(source, v, spec["cube_name"])
        if spec["strategy"] == "MEAN":
            return v[spec["vertex_indices"]].mean(axis=0)
        if spec["strategy"] == "VERTEX":
            return v[spec["vertex_index"]]
        raise ValueError(spec["strategy"])

    return {
        name: {"head": place(b["head"]), "tail": place(b["tail"]), "parent": b["parent"]}
        for name, b in source.rig.items()
    }
