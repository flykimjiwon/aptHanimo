"""사람 GLB를 만든다.

python build_people.py --makehuman DIR --mpfb DIR --bvh DIR --out DIR [이름…]
"""

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bake import build, finish, reset  # noqa: E402
from cast import CANE, CAST, DOGS  # noqa: E402
from human import Source, shape  # noqa: E402
from motion import FRAMES, ORDER, Rig, gait, grounded, standing  # noqa: E402
from props import HANDLE, Dog, dog_parts, grip_pose  # noqa: E402
from tailor import Body  # noqa: E402


def clips_for(person, rig, body, bvh, soles):
    walk = gait(bvh / f"{person.walk}.bvh")
    idle = standing(bvh / "40_10.bvh")
    k = body.height / 1.7
    t = np.arange(FRAMES) / FRAMES * 2 * np.pi
    out = {}
    for name in person.clips:
        cycle = idle if name.startswith("idle") else walk
        delta = rig.retarget(cycle)
        hips = cycle["hips"] * rig.leg
        delta = rig.spread(rig.lean(delta, person.lean), person.arms)
        hips = grounded(rig, delta, hips, soles)
        kind = name.partition("_")
        if kind[0] == "hold":  # 옆 사람과 손잡기: 28cm 옆, 높이 78cm에서 만난다.
            s = kind[2]
            sign = 1 if s == "l" else -1
            at = np.stack([np.full(FRAMES, sign * 0.27), -0.02 + 0.07 * np.sin(t), np.full(FRAMES, 0.79) - 0.012 * np.cos(2 * t)], 1)
            delta = rig.reach(delta, hips, s, at, elbow=(0.5, 0.8, -0.6))
        if kind[0] == "push":
            for s, sign in (("l", 1), ("r", -1)):
                turn = grip_pose(body.sk, s, (0, -0.96, -0.12), (0, 0, -1))
                at = np.tile([sign * 0.13, HANDLE[1] + 0.085, HANDLE[2] + 0.035], (FRAMES, 1))
                delta = rig.reach(delta, hips, s, at, elbow=(0.75, 0.6, -0.7), grip=turn)
        for s, thing in person.holds.items():
            sign = 1 if s == "l" else -1
            still = kind[0] == "idle"
            if thing == "cane":  # 왼발이 나갈 때 함께 나가고, 디딘 동안은 땅에 붙어 있다.
                u = np.arange(FRAMES) / FRAMES
                swing = np.where(u < 0.55, -0.2 + 0.3 * u / 0.55, 0.1 - 0.3 * (u - 0.55) / 0.45)
                lift = np.where(u < 0.55, 0, 0.05 * np.sin(np.pi * (u - 0.55) / 0.45))
                y = np.full(FRAMES, -0.1) if still else swing - 0.06
                at = np.stack([np.full(FRAMES, sign * 0.25), y + 0.0, np.full(FRAMES, CANE + 0.02) + (0 if still else lift)], 1)
                delta = rig.reach(delta, hips, s, at, elbow=(0.5, 0.9, -0.5), grip=grip_pose(body.sk, s, (0, -0.94, -0.34), (0, 0, -1)))
            if thing == "leash":
                at = np.stack([np.full(FRAMES, sign * 0.2), -0.24 - 0.02 * np.sin(2 * t), 0.94 + 0.012 * np.cos(2 * t)], 1)
                delta = rig.reach(delta, hips, s, at, elbow=(0.5, 0.9, -0.5))
            if thing == "case":
                sway = 0 if still else 0.05
                at = np.stack([np.full(FRAMES, sign * 0.29), 0.02 + sway * np.sin(t), np.full(FRAMES, body.hip - 0.09)], 1)
                delta = rig.reach(delta, hips, s, at, elbow=(0.4, 1.0, -0.2), grip=grip_pose(body.sk, s, (0, 0, -1), (-sign, 0, 0)))
        out[name] = (delta, hips)
    meta = {"stride": round(walk["stride"] * rig.leg, 3), "seconds": round(walk["seconds"], 3), "source": walk["file"]}
    return out, meta


def main():
    a = argparse.ArgumentParser()
    a.add_argument("names", nargs="*")
    for n in ("makehuman", "mpfb", "bvh", "out"):
        a.add_argument(f"--{n}", type=Path, required=True)
    a.add_argument("--size", type=int, default=1024)
    args = a.parse_args()
    source = Source(args.makehuman, args.mpfb)
    for name in args.names or [*CAST, *DOGS]:
        start = time.time()
        reset()
        report = animal(name, source, args) if name in DOGS else human(name, source, args)
        path = args.out / f"{name}.glb"
        report["bytes"] = path.stat().st_size
        path.with_suffix(".json").write_text(json.dumps(report, ensure_ascii=False, indent=1))
        print(name, f"{time.time() - start:.1f}s", {k: report[k] for k in ("tris", "verts", "coverage", "bytes")}, flush=True)


def body_of(source, person):
    raw = shape(source, **person.shape)
    ids = np.unique(np.concatenate([np.array(f) for f in source.groups["body"]]))
    raw *= person.tall / raw[ids][:, 2].max()
    return Body(source, raw, person.head_scale)


def human(name, source, args):
    person = CAST[name]
    body = body_of(source, person)
    parts = person.dress(body)
    ob, w, img, info = build(parts, args.size)
    rig = Rig(body.sk)
    clips, walk = {}, None
    if person.clips:
        soles = {f"{b}_{s}": np.concatenate([q.verts[q.verts[:, 2] < 0.012] for q in parts if q.name == f"shoe_{s}"])
                 for s in "lr" for b in ("foot", "ball")}
        clips, walk = clips_for(person, rig, body, args.bvh, soles)
    finish(ob, w, body.names, img, rig, clips, args.out, name, order=ORDER)
    report = {"label": person.label, "height": round(body.height, 3), "leg": round(rig.leg, 3), "walk": walk, "clips": list(clips), **info}
    if hasattr(body, "offset"):  # glTF 좌표(Y 위, Z 앞)로 바꾼 놓을 위치
        x, y, z = body.offset
        report["offset"] = [round(float(v), 4) for v in (x, z, -y)]
    return report


def animal(name, source, args):
    fluffy, *colors = DOGS[name]
    dog = Dog(fluffy)
    parts = dog_parts(dog, None, *colors)
    ob, w, img, info = build(parts, min(args.size, 512))
    clips = {"walk": dog.clip(True), "idle": dog.clip(False)}
    finish(ob, w, dog.order, img, dog, clips, args.out, name, order=dog.order)
    neck = dog.head["neck"] * 0.66 + dog.head["head"] * 0.34
    return {"label": "강아지", "height": round(float(dog.head["head"][2]), 3), "leg": round(float(dog.leg), 3),
            "walk": {"stride": round(float(dog.stride), 3), "seconds": 0.72 if not fluffy else 0.46, "source": "직접 만든 네 발 걸음"},
            "clips": list(clips), "collar": [round(float(v), 4) for v in (neck[0], neck[2], -neck[1])], **info}


if __name__ == "__main__":
    main()
