"""함께 걷는 사람 고르기 버튼에 쓰는 그림을 구운 모델로 찍는다.

    python thumbs.py --models <구운 폴더> --out <public/models/people/chibi> [--spacing 1.25] [--size 144]

모임 구성과 자리는 codex/src/people/parties.ts의 PARTIES와 같아야 한다(x: 왼쪽, z: 앞, 미터).
"""

import argparse
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from PIL import Image

PARTIES = {
    "couple": [("man", 0.27, 0, "hold_r"), ("woman", -0.27, 0, "hold_l")],
    "baby": [("mom", -0.4, 0, "push"), ("stroller", -0.4, 0, None), ("dad", 0.45, 0.05, "walk")],
    "family": [("mom", 0, 0, "hold_l"), ("girl", 0.54, 0, "hold_r"), ("man", -0.85, -0.1, "walk"), ("boy", -0.35, 1.05, "walk")],
    "elders": [("grandma", 0.36, 0.05, "walk"), ("grandpa", -0.32, 0, "walk")],
    "dog": [("walker", 0, 0, "walk"), ("dog", -0.55, 1.15, "walk")],
    "worker": [("worker", 0, 0, "walk")],
    "student": [("student", 0, 0, "walk")],
}
FRAME, TURN, RISE = 4, 24, 9  # 걷는 순간, 보는 방향과 높이(도)


def place(models: Path, name, x, z, clip, wide, step):
    before, known = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=str(models / f"{name}.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    for ob in new:
        if ob.parent is None:
            ob.location = Vector((x * wide, -z * wide, 0)) + ob.location
    rig = next((o for o in new if o.type == "ARMATURE"), None)
    action = next((a for a in bpy.data.actions if a not in known and a.name.split(".")[0] == clip), None)
    if rig and action:
        rig.animation_data_create()
        rig.animation_data.action = action
        if hasattr(rig.animation_data, "action_slot") and rig.animation_data.action_slot is None and action.slots:
            rig.animation_data.action_slot = action.slots[0]
        for track in rig.animation_data.nla_tracks:  # 다른 동작이 섞이지 않게 한다.
            track.mute = True
        # 같이 걷는 사람끼리 발이 엇갈리게 한 사람씩 다른 순간을 잡는다. 손을 잡은 사람은 같은 순간이다.
        rig["frame"] = FRAME if clip and clip.startswith("hold") else FRAME + step * 7
    # 가져오기 도구가 뼈 표시용으로 넣는 공은 그림에 나오지 않으므로 크기를 잴 때 뺀다.
    return [o for o in new if o.type == "MESH" and o.find_armature() is not None], rig


def shoot(models: Path, out: Path, party, members, wide, size):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    meshes, rigs = [], []
    for i, (name, x, z, clip) in enumerate(members):
        found, rig = place(models, name, x, z, clip, wide, i)
        meshes += found
        rigs.append(rig)
    # 한 장면에는 프레임이 하나뿐이라, 사람마다 다른 순간은 동작을 그만큼 밀어서 만든다.
    for rig in rigs:
        if rig and rig.animation_data and rig.animation_data.action:
            for curve in _curves(rig.animation_data.action):
                for key in curve.keyframe_points:
                    key.co.x -= rig["frame"] - FRAME
                    key.handle_left.x -= rig["frame"] - FRAME
                    key.handle_right.x -= rig["frame"] - FRAME
    scene.frame_set(FRAME)
    bpy.context.view_layer.update()
    corners = np.array([ob.matrix_world @ Vector(c) for ob in meshes for c in ob.bound_box])
    lo, hi = corners.min(0), corners.max(0)
    centre = (lo + hi) / 2
    a, e = np.radians(TURN), np.radians(RISE)
    back = np.array([np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e)])
    right, up = np.array([np.cos(a), np.sin(a), 0]), np.cross(back, [np.cos(a), np.sin(a), 0]) * -1
    seen = (corners - centre) @ np.stack([right, up], 1)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = float(np.abs(seen).max() * 2 * 1.06)
    cam.location = Vector(centre + back * 8)
    cam.rotation_euler = (Vector(centre) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle = 3.2, 0.3
    sun.rotation_euler = (np.radians(52), 0, np.radians(-38))
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.93, 0.95, 0.97, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.9
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.use_denoising = 48, True
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = size * 3
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"
    scene.render.filepath = str(out / f"party-{party}.png")
    bpy.ops.render.render(write_still=True)
    png = Path(scene.render.filepath)
    Image.open(png).resize((size, size), Image.LANCZOS).save(png.with_suffix(".webp"), quality=90, method=6)
    png.unlink()


def _curves(action):
    """동작의 곡선들. Blender 4.4부터는 층과 띠 아래에 들어 있다."""
    if getattr(action, "layers", None):
        return [c for layer in action.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves]
    return list(action.fcurves)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--models", type=Path, required=True)
    a.add_argument("--out", type=Path, required=True)
    a.add_argument("--spacing", type=float, default=1.25)
    a.add_argument("--size", type=int, default=144)
    a.add_argument("names", nargs="*")
    args = a.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for party in args.names or PARTIES:
        shoot(args.models, args.out, party, PARTIES[party], args.spacing, args.size)
        print(party, flush=True)


if __name__ == "__main__":
    main()
