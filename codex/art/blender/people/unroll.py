"""구운 3등신 모델의 팔다리 한 토막을 펼쳐서, 실제로 보이는 그림과 칠하려던 색을 나란히 찍는다.

    python unroll.py --models <구운 폴더> --out <그림.png> man [--bone foot_l] [--low 0.05] [--high 0.105]

작은 그림으로는 색 경계의 톱니가 보이지 않는다. 뼈를 지나는 세로축 둘레를 한 바퀴 돌며(가로) 높이마다(세로)
면을 맞혀, 왼쪽에는 텍스처가 그 자리에 보여 주는 색을, 오른쪽에는 칠 함수가 주려던 색을 놓는다.
높이는 키에 대한 비율이다. 가로 한 칸과 세로 한 칸이 몇 mm인지는 끝에 적는다.
"""

import argparse
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chibi_cast import CAST  # noqa: E402

AROUND, UP = 720, 300


def unroll(models: Path, name, bone, low, high):
    person = CAST[name]
    f = person.frame
    body = next(p for p in person.dress(f) if p.name == "body")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(models / f"{name}.glb"))
    mesh = bpy.data.objects[name]
    points = np.array([list(mesh.matrix_world @ v.co) for v in mesh.data.vertices])
    faces = [tuple(p.vertices) for p in mesh.data.polygons]
    corners = [list(p.loop_indices) for p in mesh.data.polygons]
    uv = np.array([list(c.uv) for c in mesh.data.uv_layers[0].data])
    tree = BVHTree.FromPolygons([Vector(p) for p in points], faces)
    image = max(bpy.data.images, key=lambda i: i.size[0])
    size = image.size[0]
    texture = np.array(image.pixels[:]).reshape(size, size, -1)[..., :3]  # 아래 줄부터

    def texel(x, y):
        return texture[np.clip(y, 0, size - 1), np.clip(x, 0, size - 1)]

    axis, heights = f.at[bone], np.linspace(low, high, UP) * f.height
    shown, spot = np.zeros((UP, AROUND, 3)), np.full((UP, AROUND, 3), np.nan)
    for i, z in enumerate(heights):
        for j in range(AROUND):
            t = 2 * np.pi * j / AROUND
            hit, _, face, _ = tree.ray_cast(Vector((axis[0], axis[1], z)), Vector((np.sin(t), -np.cos(t), 0)))
            if hit is None:
                continue
            a, b, c = points[list(faces[face])]
            w = np.linalg.lstsq(np.array([b - a, c - a]).T, np.array(hit) - a, rcond=None)[0]
            at = (uv[corners[face]] * np.array([1 - w.sum(), *w])[:, None]).sum(0) * size - 0.5
            x, y = int(np.floor(at[0])), int(np.floor(at[1]))
            fx, fy = at[0] - x, at[1] - y
            shown[i, j] = (texel(x, y) * (1 - fx) + texel(x + 1, y) * fx) * (1 - fy) + (texel(x, y + 1) * (1 - fx) + texel(x + 1, y + 1) * fx) * fy
            spot[i, j] = hit
    found = ~np.isnan(spot[..., 0])
    meant = np.zeros_like(shown)
    meant[found] = body.paint(spot[found], np.tile([0, -1.0, 0], (int(found.sum()), 1)))
    reach = np.nanmean(np.hypot(spot[..., 0] - axis[0], spot[..., 1] - axis[1]))
    sheet = np.concatenate([shown[::-1], np.ones((UP, 12, 3)), np.clip(meant[::-1], 0, 1) ** (1 / 2.2)], 1)
    return sheet, (heights[1] - heights[0]) * 1000, 2 * np.pi * reach / AROUND * 1000


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("name")
    a.add_argument("--models", type=Path, required=True)
    a.add_argument("--out", type=Path, required=True)
    a.add_argument("--bone", default="foot_l")
    a.add_argument("--low", type=float, default=0.05)
    a.add_argument("--high", type=float, default=0.105)
    args = a.parse_args()
    sheet, tall, wide = unroll(args.models, args.name, args.bone, args.low, args.high)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((np.clip(sheet, 0, 1) * 255).astype(np.uint8)).save(args.out)
    print(f"{args.name} {args.bone}: 세로 한 칸 {tall:.2f}mm, 가로 한 칸 {wide:.2f}mm → {args.out}")
