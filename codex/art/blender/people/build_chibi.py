"""3등신 사람 GLB를 만든다. 밖에서 받아 오는 자료가 없다.

python build_chibi.py --out DIR [--shots DIR] [--outfits DIR] [이름…]

--outfits를 주면 옷 색만 다른 텍스처(chibi_cast.OUTFITS)를 <이름>.<차림>.webp 로 그 폴더에 쓴다.
모양·펼침·그늘은 기본 차림과 같아서, 이미 만든 GLB에 그대로 입힐 수 있다.
"""

import argparse
import json
from dataclasses import replace
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bake import build, finish, reset  # noqa: E402
from chibi import STANCE, Frame, Piece, carry, idle, sculpt, shell, stride_of, walk  # noqa: E402
from chibi_cast import CAST, LID_HIDE, OUTFITS, Face, face_paint, headwear, skull  # noqa: E402
from motion import FRAMES, ORDER, Rig, grounded  # noqa: E402
from props import BABY_HEAD, HANDLE, Dog, dog_parts, stroller  # noqa: E402
from tailor import Part, swapped  # noqa: E402

# 손잡은 두 사람이 만나는 높이, 유모차 크기와 손잡이까지의 거리(m). 앱의 간격(SPACING)과 짝을 이룬다.
HOLD_Z = 0.69
PRAM = 0.78
PRAM_AT = 0.048
BLINK = "blink"  # 눈꺼풀만 붙는 뼈. 머리를 따라다니고, 앱이 앞으로 밀어 눈을 감긴다.
DOGS = {"dog": (False, "#c98f55", "#f2e4cd", "#4d7a86"), "puppy": (True, "#f3ece0", "#fbf7ef", "#c65f6b")}


def clips_for(person, rig: Rig, soles):
    f, gait = person.frame, person.gait
    u = np.arange(FRAMES) / FRAMES
    t = 2 * np.pi * u
    out, paces = {}, {}
    for name in person.clips:
        kind, _, side = name.partition("_")
        still = kind == "idle"
        step = gait
        if kind == "hold":
            if person.pace:  # 짝과 같은 보폭이 되도록 다리 벌리는 각을 고친다.
                step = replace(gait, swing=float(np.degrees(np.arcsin(person.pace * STANCE / (2 * rig.leg)))))
            paces[name] = round(float(stride_of(rig, step)), 3)  # 앱은 이 값이 있으면 짝과 보폭을 섞지 않는다.
        delta, hips = idle(rig, f, tuck=gait.tuck) if still else walk(rig, f, step)
        if kind == "hold":  # 옆 사람과 손잡기: 둘이 같은 자리에서 만난다.
            sign = 1 if side == "l" else -1
            k = person.sway / 0.05
            at = np.stack([np.full(FRAMES, sign * person.reach), -0.02 + person.sway * np.sin(t), HOLD_Z - 0.02 * k * (0.5 + 0.5 * np.cos(2 * t))], 1)
            delta = carry(rig, delta, hips, side, at, level=False)
        if kind == "push":
            for s, sign in (("l", 1), ("r", -1)):
                at = np.tile([sign * 0.105, HANDLE[1] * PRAM + PRAM_AT + 0.02, HANDLE[2] * PRAM + 0.03], (FRAMES, 1))
                delta = carry(rig, delta, hips, s, at, elbow=(0.75, 0.6, -0.7), level=False)
        for s, thing in person.holds.items():
            sign = 1 if s == "l" else -1
            wrist = rig.head[f"hand_{s}"]
            if thing == "cane":  # 반대쪽 발과 함께 나가고, 디딘 동안은 땅과 같이 뒤로 밀린다.
                reach = 0.8 * rig.leg * np.sin(np.radians(gait.swing))
                ph = (u + (0.0 if s == "r" else 0.5)) % 1
                k = np.clip((ph - STANCE) / (1 - STANCE), 0, 1)
                back = np.where(ph < STANCE, -reach + 2 * reach * ph / STANCE, reach - 2 * reach * (0.5 - 0.5 * np.cos(np.pi * k)))
                lift = np.where(ph < STANCE, 0, 0.05 * f.height * np.sin(np.pi * k))
                if still:
                    back, lift = np.full(FRAMES, -0.06 * f.height), np.zeros(FRAMES)
                at = np.stack([np.full(FRAMES, wrist[0] + sign * 0.02), back - 0.05 * f.height, wrist[2] + lift], 1)
                delta = carry(rig, delta, hips, s, at, elbow=(0.5, 0.9, -0.5))
            if thing == "leash":
                at = np.stack([np.full(FRAMES, wrist[0] * 0.86), -0.075 * f.height - 0.012 * np.sin(2 * t), wrist[2] + 0.028 * f.height + 0.01 * np.cos(2 * t)], 1)
                delta = carry(rig, delta, hips, s, at, elbow=(0.5, 0.9, -0.5), level=False)
            if thing == "case":
                sway = 0 if still else 0.03 * f.height
                at = np.stack([np.full(FRAMES, wrist[0] + sign * 0.012), 0.01 + sway * np.sin(t) * sign, np.full(FRAMES, wrist[2] + 0.012)], 1)
                delta = carry(rig, delta, hips, s, at, elbow=(0.4, 1.0, -0.2))
        out[name] = (delta, grounded(rig, delta, hips, soles))
    seconds = stride_of(rig, gait) / 1.2
    return out, {"stride": round(float(stride_of(rig, gait)), 3), "seconds": round(float(seconds), 3), "source": "직접 만든 걸음", "paces": paces}


def _swapped_paint(paint, table, q, n):
    with swapped(table):
        return paint(q, n)


def save_webp(img, path: Path, quality=88):
    """GLB 안의 텍스처와 같은 방식(WebP, 같은 품질)으로 그림 한 장을 쓴다."""
    import bpy

    size = img.shape[0]
    image = bpy.data.images.new(path.stem, size, size)
    image.pixels.foreach_set(np.dstack([img, np.ones((size, size))]).astype(np.float32).ravel())
    image.update()
    path.parent.mkdir(parents=True, exist_ok=True)
    image.filepath_raw, image.file_format = str(path), "WEBP"
    image.save(quality=quality)
    bpy.data.images.remove(image)


def human(name, args):
    person = CAST[name]
    f = person.frame
    parts = person.dress(f)
    lids = any(p.name == "eye_lid" for p in parts)
    for p in parts:  # 뼈 하나(blink)를 더 두고 눈꺼풀만 거기에 붙인다.
        lid = p.name == "eye_lid"
        p.weights = np.hstack([p.weights * (not lid), np.full((len(p.weights), 1), float(lid))])
    looks = {}
    for key, table in (OUTFITS.get(name, {}) if args.outfits else {}).items():
        with swapped(table):  # 만들 때 정해지는 색(머리카락 등)
            other = person.dress(f)
        for p in other:  # 칠할 때 정해지는 색
            p.paint = (lambda q, n, paint=p.paint, table=table: _swapped_paint(paint, table, q, n))
        assert [p.name for p in other] == [p.name for p in parts]
        looks[key] = other
    ob, w, img, info = build(parts, args.size, 96, fine=args.fine, looks=looks)
    for key, picture in info.pop("looks").items():
        save_webp(picture, args.outfits / f"{name}.{key}.webp")
    if looks:  # 기본 차림을 같은 방법으로 쓴 것. GLB 안의 텍스처와 같아야 하고, 앱에 싣지는 않는다.
        save_webp(img, args.outfits / "check" / f"{name}.a.webp")
    rig = Rig(f.sk)
    shoes = next(p for p in parts if p.name == "body").verts
    soles = {f"{b}_{s}": shoes[(shoes[:, 2] < 0.012) & (shoes[:, 0] * sign > 0)] for s, sign in (("l", 1), ("r", -1)) for b in ("foot", "ball")}
    clips, gait = clips_for(person, rig, soles)
    names = [*ORDER, BLINK]
    rig.head[BLINK], rig.parent[BLINK] = f.centre, "head"
    clips = {k: ({**delta, BLINK: delta["head"]}, hips) for k, (delta, hips) in clips.items()}
    finish(ob, w, names, img, rig, clips, args.out, name, order=names)
    top = max(float(p.verts[:, 2].max()) for p in parts if p.name != "eye_lid")
    # 눈을 감길 때 blink 뼈를 옮길 거리. 뼈 안에서는 Blender 축 그대로라 -Y가 앞이다(Y를 위로 돌리는 것은 뿌리 뼈 하나뿐).
    shut = {"blink": [0, round(-LID_HIDE * f.height, 4), 0]} if lids else {}
    return {"label": person.label, "height": round(top, 3), "leg": round(float(rig.leg), 3), "walk": gait, "clips": list(clips), **shut, **info,
            **({"outfits": list(looks)} if looks else {})}


class Still:
    """뼈가 하나뿐인 물건."""

    order = ["pelvis"]
    head = {"pelvis": np.zeros(3)}
    parent = {"pelvis": None}


class Seat:
    """유모차를 세울 자리. props.stroller가 쓰는 만큼만 흉내 낸다."""

    eye = BABY_HEAD - [0, 0.05, 0]
    names = ["pelvis"]

    def rigid(self, count, **bones):
        return np.ones((count, 1))


def pram(name, args):
    """실제 비율 유모차를 줄이고, 아기는 3등신 얼굴로 바꾼다. 원점은 미는 사람의 발밑."""
    parts, _ = stroller(Seat())
    move = np.array([0, PRAM_AT, 0])
    small = [Part(p.name, p.verts * PRAM + move, p.faces, p.normals, (lambda q, n, paint=p.paint: paint((q - move) / PRAM, n)), p.tris, p.weights, texel=p.texel)
             for p in parts]
    f = Frame(0.42)
    at = BABY_HEAD * PRAM + move + [0, 0.012, 0.012] - f.centre
    f.centre = f.centre + at
    face = Face("#f3d2b8", size=1.05, brow="#8a6f60", brow_weight=0.7, blush=0.9)
    one = lambda piece, label, tris, texel: sculpt(f, label, [Piece(piece.d, piece.paint, lambda v: np.ones((len(v), 1)))], f.centre - f.skull - 0.07 * f.height,
                                                   f.centre + f.skull + 0.09 * f.height, 0.0075 * f.height, tris, texel=texel)
    baby = one(Piece(skull(f), face_paint(f, face), None), "face", 420, 1.6)
    hat = one(headwear(f, "beanie", "#e2c391"), "hat", 360, 0.8)
    for p in (baby, hat):
        p.weights = np.ones((len(p.verts), 1))
    ob, w, img, info = build([*small, baby, hat], args.size, fine=args.fine)
    finish(ob, w, Still.order, img, Still, {}, args.out, name, order=Still.order)
    return {"label": "유모차와 아기", "height": round(float(max(p.verts[:, 2].max() for p in small)), 3), "leg": 0, "walk": None, "clips": [],
            "offset": [0, 0, 0], **info}


def animal(name, args):
    fluffy, *colors = DOGS[name]
    dog = Dog(fluffy, cute=1.0)
    ob, w, img, info = build(dog_parts(dog, None, *colors), min(args.size, 512), fine=args.fine)
    clips = {"walk": dog.clip(True), "idle": dog.clip(False)}
    finish(ob, w, dog.order, img, dog, clips, args.out, name, order=dog.order)
    neck = dog.head["neck"] * 0.66 + dog.head["head"] * 0.34
    return {"label": "강아지", "height": round(float(dog.head["head"][2]), 3), "leg": round(float(dog.leg), 3),
            "walk": {"stride": round(float(dog.stride), 3), "seconds": 0.72 if not fluffy else 0.46, "source": "직접 만든 네 발 걸음"},
            "clips": list(clips), "collar": [round(float(v), 4) for v in (neck[0], neck[2], -neck[1])], **info}


def shots(name, folder: Path, height: float, poses):
    """구운 모델을 그대로 찍어 본다: (동작, 프레임, 보는 방향(도))마다 한 장."""
    import bpy
    from mathutils import Vector

    scene = bpy.context.scene
    rig = next(o for o in scene.objects if o.type == "ARMATURE")
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.type, cam.data.ortho_scale = "ORTHO", height * 1.22
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle = 3.2, 0.3
    sun.rotation_euler = (np.radians(52), 0, np.radians(-38))
    scene.collection.objects.link(sun)
    world = scene.world or bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.93, 0.95, 0.97, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.9
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 420, 520
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"
    folder.mkdir(parents=True, exist_ok=True)
    for clip, at, turn in poses:
        rig.animation_data.action = bpy.data.actions.get(clip) if clip else None
        scene.frame_set(at)
        a = np.radians(turn)
        cam.location = Vector((np.sin(a) * 6, -np.cos(a) * 6, height * 0.5 + 1.4))
        look = Vector((0, 0, height * 0.5)) - cam.location
        cam.rotation_euler = look.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(folder / f"{name}-{clip or 'rest'}-{at}-{turn}.png")
        bpy.ops.render.render(write_still=True)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("names", nargs="*")
    a.add_argument("--out", type=Path, required=True)
    a.add_argument("--size", type=int, default=1024)
    a.add_argument("--fine", type=int, default=2, help="텍스처를 이 배수로 촘촘히 칠한 뒤 줄인다")
    a.add_argument("--shots", type=Path)
    a.add_argument("--outfits", type=Path, help="옷 색 변형 텍스처를 쓸 폴더")
    a.add_argument("--poses", default="walk:0:25,walk:6:25,idle:0:-155")
    args = a.parse_args()
    for name in args.names or [*CAST, "stroller", *DOGS]:
        start = time.time()
        reset()
        report = animal(name, args) if name in DOGS else pram(name, args) if name == "stroller" else human(name, args)
        path = args.out / f"{name}.glb"
        report["bytes"] = path.stat().st_size
        path.with_suffix(".json").write_text(json.dumps(report, ensure_ascii=False, indent=1))
        print(name, f"{time.time() - start:.1f}s", {k: report[k] for k in ("tris", "verts", "coverage", "bytes")}, flush=True)
        if args.shots:
            poses = [(c, int(n), int(t)) for c, n, t in (p.split(":") for p in args.poses.split(","))]
            shots(name, args.shots, report["height"], [p for p in poses if p[0] in report["clips"] or not report["clips"]])


if __name__ == "__main__":
    main()
