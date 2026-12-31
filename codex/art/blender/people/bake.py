"""부품을 줄이고, 한 장의 텍스처로 굽고, 뼈대와 동작을 붙여 GLB로 내보낸다."""

import os
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Quaternion
from motion import FRAMES, ORDER
from scipy.ndimage import distance_transform_edt, zoom
from scipy.spatial import cKDTree


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FRAMES
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.render.threads_mode = "FIXED"
    scene.render.threads = int(os.environ.get("PEOPLE_THREADS", "2"))
    return scene


def new_object(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts))
    me.vertices.foreach_set("co", np.asarray(verts, np.float32).ravel())
    me.loops.add(len(faces) * 3)
    me.loops.foreach_set("vertex_index", np.asarray(faces, np.int32).ravel())
    me.polygons.add(len(faces))
    me.polygons.foreach_set("loop_start", np.arange(0, len(faces) * 3, 3, dtype=np.int32))
    me.update(calc_edges=True)
    me.validate()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def arrays(me):
    v = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", v)
    me.calc_loop_triangles()
    f = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", f)
    return v.reshape(-1, 3).astype(float), f.reshape(-1, 3)


def simplify(part):
    ob = new_object(part.name, part.verts, part.faces)
    if len(part.faces) > part.tris:
        m = ob.modifiers.new("d", "DECIMATE")
        m.ratio = part.tris / len(part.faces)
        m.use_collapse_triangulate = True
        me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        v, f = arrays(me)
    else:
        v, f = arrays(ob.data)
    bpy.data.objects.remove(ob)
    d, i = cKDTree(part.verts).query(v, k=4)
    k = 1 / np.maximum(d, 1e-5)
    k /= k.sum(1, keepdims=True)
    n = np.einsum("ij,ijk->ik", k, part.normals[i])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    w = np.einsum("ij,ijk->ik", k, part.weights[i])
    # 면의 앞뒤가 법선과 맞는지 확인하고 뒤집힌 부품은 바로잡는다.
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    if (np.einsum("ij,ij->i", fn, n[f].mean(1)) > 0).mean() < 0.5:
        n = -n
        fn = -fn
        f = f[:, ::-1]
    return v, f, n, w


def tidy(f):
    """겹친 면과 찌그러진 면을 뺀다. Blender가 나중에 지우면 번호가 어긋난다."""
    ok = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])
    f = f[ok]
    _, first = np.unique(np.sort(f, axis=1), axis=0, return_index=True)
    return f[np.sort(first)]


def outward(v, f, n):
    vol = np.einsum("ij,ij->i", v[f[:, 0]], np.cross(v[f[:, 1]], v[f[:, 2]])).sum()
    return (f, n) if vol > 0 else (f[:, ::-1], -n)


def build(parts, size=512, ao_samples=24, fine=1, looks=None):
    """부품을 한 메시로 합치고 UV를 펼친 뒤 색 텍스처를 굽는다.

    fine이 2 이상이면 그 배수로 촘촘히 칠한 다음 줄인다. 색이 바뀌는 선이 계단지지 않는다.
    looks는 {이름: 부품들}: 모양이 같고 칠만 다른 부품들을 같은 펼침·같은 그늘로 한 장씩 더 칠해
    돌려주는 정보의 "looks"에 싣는다.
    """
    vs, fs, ns, ws, pid, at = [], [], [], [], [], 0
    for i, part in enumerate(parts):
        v, f, n, w = simplify(part)
        if part.name.split("_")[0] not in ("face", "eye", "hand"):
            f, n = outward(v, f, n)
        f = tidy(f)
        vs.append(v), fs.append(f + at), ns.append(n), ws.append(w)
        pid.append(np.full(len(f), i))
        at += len(v)
    v, f, n, w, pid = map(np.concatenate, (vs, fs, ns, ws, pid))
    keep = np.argsort(w, axis=1)[:, :-4]
    np.put_along_axis(w, keep, 0, axis=1)
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    ob = new_object("person", v, f)
    uv = unwrap(ob, v, f, pid, parts)
    me = ob.data
    me.polygons.foreach_set("use_smooth", np.ones(len(f), bool))
    me.normals_split_custom_set_from_vertices(n.tolist())
    full, size = size, size * fine
    pos, nrm, part_at, mask = raster(uv, v, n, f, pid, size)

    def colour(these):
        out = np.zeros((size, size, 3))
        for i, part in enumerate(these):
            here = mask & (part_at == i)
            if here.any():
                out[here] = part.paint(pos[here], nrm[here])
        return out

    img = colour(parts)
    half = full // 2
    ao = np.clip(zoom(bake_ao(ob, half, ao_samples), size / half, order=1), 0, 1)
    eye = np.isin(part_at, [i for i, p in enumerate(parts) if p.name.startswith(("eye", "glasses"))])
    face = np.isin(part_at, [i for i, p in enumerate(parts) if p.name == "face"])
    ao = np.where(eye, 1, np.where(face, 0.62 + 0.38 * ao, ao))
    for i, part in enumerate(parts):
        here = mask & (part_at == i)
        if part.bright and here.any():
            ao[here] += (1 - ao[here]) * part.bright(pos[here])
    for i, part in enumerate(parts):  # 속에 숨겨 둔 조각은 제 그늘이 없으니 덮을 자리의 그늘을 받는다.
        here = mask & (part_at == i)
        if part.like and here.any():
            name, move = part.like
            there = mask & (part_at == next(j for j, q in enumerate(parts) if q.name == name))
            ao[here] = ao[there][cKDTree(pos[there]).query(pos[here] + move)[1]]
    shade = (0.42 + 0.58 * ao)[..., None]

    def shaded(raw):
        # 그늘은 검정이 아니라 살짝 따뜻한 쪽으로 어두워지게 한다.
        small, kept = shrink(np.clip(raw, 0, 1) * (shade ** np.array([0.86, 1.0, 1.04])), mask, fine)
        return spread(small, kept), kept

    extra = {key: shaded(colour(these))[0] for key, these in (looks or {}).items()}
    img, kept = shaded(img)
    info = {"tris": len(f), "verts": len(v), "coverage": float(kept.mean())}
    return ob, w, img, {**info, "looks": extra} if looks is not None else info


def unwrap(ob, v, f, pid, parts):
    me = ob.data
    layer = me.uv_layers.new(name="UVMap")
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    cyl = np.isin(pid, [i for i, p in enumerate(parts) if p.cylinder])
    me.polygons.foreach_set("select", ~cyl)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_mode(type="FACE")
    bpy.ops.uv.smart_project(angle_limit=np.radians(62), island_margin=0.002, area_weight=0.6)
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 3, 2).astype(float)
    e1, e2 = v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]
    solid = np.linalg.norm(np.cross(e1, e2), axis=1) / 2
    a, b = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    plane = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) / 2
    density = np.sqrt(plane[~cyl].sum() / solid[~cyl].sum())
    for i, part in enumerate(parts):
        here = pid == i
        if part.cylinder:
            centre, s = part.cylinder
            q = v[f[here]]
            ang = np.arctan2(q[..., 0] - centre[0], -(q[..., 1] - centre[1]))
            wrap = np.ptp(ang, axis=1) > np.pi
            ang[wrap] = np.where(ang[wrap] < 0, ang[wrap] + 2 * np.pi, ang[wrap])
            # 얼굴 앞쪽에 화소를 더 준다.
            u = (ang - 0.35 * np.sin(ang) * -1) * 0.075 * s
            uv[here] = np.stack([u, q[..., 2]], -1) * density * part.texel
        else:
            uv[here] *= part.texel
    layer = me.uv_layers[0]
    layer.data.foreach_set("uv", uv.astype(np.float32).ravel())
    me.polygons.foreach_set("select", np.ones(len(f), bool))
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.006, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    out = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get("uv", out)
    return out.reshape(-1, 3, 2).astype(float)


def raster(uv, v, n, f, pid, size):
    """UV 삼각형을 화소로 칠하며 3차원 위치와 법선을 기록한다."""
    pos, nrm = np.zeros((size, size, 3)), np.zeros((size, size, 3))
    part, mask = np.full((size, size), -1), np.zeros((size, size), bool)
    px = uv * size - 0.5
    for t in range(len(f)):
        a, b, c = px[t]
        lo = np.maximum(np.floor(px[t].min(0)).astype(int), 0)
        hi = np.minimum(np.ceil(px[t].max(0)).astype(int) + 1, size)
        if (hi <= lo).any():
            continue
        x, y = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1]))
        det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(det) < 1e-9:
            continue
        w1 = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det
        w2 = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det
        w0 = 1 - w1 - w2
        ok = (w0 > -0.02) & (w1 > -0.02) & (w2 > -0.02)
        if not ok.any():
            continue
        k = np.stack([w0, w1, w2], -1)[ok]
        yy, xx = y[ok], x[ok]
        pos[yy, xx] = k @ v[f[t]]
        nrm[yy, xx] = k @ n[f[t]]
        part[yy, xx] = pid[t]
        mask[yy, xx] = True
    return pos, nrm, part, mask


def shrink(img, mask, k):
    """k×k 화소를 하나로 모은다. 칠한 화소만, 빛의 양으로 평균해서 가장자리가 어두워지지 않는다."""
    if k == 1:
        return img, mask
    s = img.shape[0] // k
    m = mask.reshape(s, k, s, k).astype(float)
    total = ((img**2.2).reshape(s, k, s, k, 3) * m[..., None]).sum((1, 3))
    count = m.sum((1, 3))
    return (total / np.maximum(count, 1)[..., None]) ** (1 / 2.2), count > 0


def spread(img, mask):
    i = distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return img[i[0], i[1]]


def material(ob, image):
    m = bpy.data.materials.new("person")
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    bsdf = nodes["Principled BSDF"]
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    bsdf.inputs["Metallic"].default_value = 0.0
    ob.data.materials.clear()
    ob.data.materials.append(m)
    nodes.active = tex
    return m


def bake_ao(ob, size, samples):
    scene = bpy.context.scene
    image = bpy.data.images.new("ao", size, size, float_buffer=True, is_data=True)
    material(ob, image)
    if scene.world is None:
        scene.world = bpy.data.worlds.new("w")
    scene.world.light_settings.distance = 0.22
    scene.cycles.samples = samples
    scene.render.bake.margin = 3
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type="AO")
    px = np.empty(size * size * 4, np.float32)
    image.pixels.foreach_get(px)
    bpy.data.images.remove(image)
    return px.reshape(size, size, 4)[..., 0]


def finish(ob, weights, names, img, rig, clips, out: Path, name: str, order=ORDER):
    size = img.shape[0]
    image = bpy.data.images.new(f"{name}", size, size)
    image.pixels.foreach_set(np.dstack([img, np.ones((size, size))]).astype(np.float32).ravel())
    image.update()
    path = Path(bpy.app.tempdir) / f"{name}.png"
    image.filepath_raw, image.file_format = str(path), "PNG"
    image.save()
    image = bpy.data.images.load(str(path))
    ob.name = ob.data.name = name
    material(ob, image)
    arm = bpy.data.armatures.new(f"{name}-rig")
    ao = bpy.data.objects.new(f"{name}-rig", arm)
    bpy.context.collection.objects.link(ao)
    bpy.context.view_layer.objects.active = ao
    ob.select_set(False)
    ao.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for b in order:  # 모든 뼈의 기준 회전을 0으로 두어 실행 중 보정이 쉽게 한다.
        e = arm.edit_bones.new(b)
        e.head = rig.head[b]
        e.tail = rig.head[b] + np.array([0, 0.05, 0])
        e.roll = 0
    for b in order:
        if rig.parent[b]:
            arm.edit_bones[b].parent = arm.edit_bones[rig.parent[b]]
    bpy.ops.object.mode_set(mode="OBJECT")
    ob.parent = ao
    ob.modifiers.new("rig", "ARMATURE").object = ao
    for j, bone in enumerate(names):
        ids = np.nonzero(weights[:, j] > 1e-4)[0]
        if len(ids):
            g = ob.vertex_groups.new(name=bone)
            for i in ids:
                g.add([int(i)], float(weights[i, j]), "REPLACE")
    ao.animation_data_create()
    for clip, (delta, hips) in clips.items():
        action = bpy.data.actions.new(clip)
        ao.animation_data.action = action
        for b in order:
            pb = ao.pose.bones[b]
            pb.rotation_mode = "QUATERNION"
            q = rig.parent[b]
            last = None
            for i in range(FRAMES + 1):
                k = i % FRAMES
                local = delta[b][k] if q is None else delta[q][k].T @ delta[b][k]
                quat = Matrix(local.tolist()).to_quaternion()
                if last is not None and quat.dot(last) < 0:
                    quat = Quaternion([-c for c in quat])
                last = quat
                pb.rotation_quaternion = quat
                pb.keyframe_insert("rotation_quaternion", frame=i)
                if q is None:
                    pb.location = hips[k].tolist()
                    pb.keyframe_insert("location", frame=i)
        track = ao.animation_data.nla_tracks.new()
        track.name = clip
        strip = track.strips.new(clip, 0, action)
        strip.name = clip
        track.mute = True
        ao.animation_data.action = None
    for pb in ao.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    ao.select_set(True)
    target = out / f"{name}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(target), export_format="GLB", use_selection=True, export_yup=True,
        export_animations=True, export_animation_mode="NLA_TRACKS", export_force_sampling=True,
        export_optimize_animation_size=True, export_image_format="WEBP", export_image_quality=88,
        export_skins=True, export_def_bones=False, export_morph=False, export_extras=False,
        export_texcoords=True, export_normals=True, export_materials="EXPORT",
    )
    return ao, target
