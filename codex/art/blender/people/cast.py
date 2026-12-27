"""동네 사람들. 체형·옷·머리·동작을 한 명씩 정한다. 실제 인물을 본뜨지 않았다."""

from dataclasses import dataclass, field

import numpy as np
from head import cap, face, glasses, hair, hands, rounded
from props import carrier, grip_pose, in_hand, merge, stroller, tube
from tailor import Body, Fit, Part, box, capsule, contour, ellipsoid, flat, grid, mix, noise, pants, rgb, shoes, smin, smoothstep, top


def features(eye=0.45, smile=0.55, **more) -> dict[str, float]:
    """작게 보여도 표정이 읽히도록 눈을 조금 키우고 입꼬리를 올린다. 나머지는 사람마다 다르게."""
    out = {"mouth/mouth-angles-up": smile, "mouth/mouth-scale-vert-decr": 0.25}
    for s in "lr":
        out[f"eyes/{s}-eye-scale-incr"] = eye
        out[f"eyes/{s}-eye-height2-incr"] = eye * 0.6
    for name, amount in more.items():
        folder, _, rest = name.partition("__")
        for s in ("l-", "r-") if folder in ("eyes", "cheek") else ("",):
            out[f"{folder}/{s}{rest.replace('_', '-')}"] = amount
    return out


@dataclass
class Person:
    label: str
    tall: float
    shape: dict
    dress: object
    head_scale: float = 1.06
    walk: str = "07_01"
    lean: dict = field(default_factory=dict)
    arms: float = 2.0  # 옷 두께만큼 팔을 벌리는 각도
    clips: tuple = ("walk", "idle")
    holds: dict = field(default_factory=dict)  # 손 → 쥔 물건. 모든 동작에 적용된다.


def cloth(body: Body, base: str, *, grain=0.035, trim=None, sleeve_end=1.95, hem=None, zip_=None, buttons=None,
          inner=None, gap=0.0, collar=None, collar_h=0.03, pocket=False, pattern=None, tone=0.0):
    """상의 색 칠하기: 결, 밑단, 앞섶, 단추, 안에 받쳐 입은 옷, 깃."""
    k = body.height / 1.7
    c0 = rgb(base)
    nb = body.neck_base

    def paint(p, n):
        c = np.tile(c0, (len(p), 1))
        along = body.along_arm(p)
        _, near = body.tree.query(p, workers=2)
        arm = body.attribute("arm", near) > 0.5
        x, y, z = p[:, 0] / k, p[:, 1], p[:, 2] / k
        if pattern:
            c = pattern(c, p / k, n, arm, along)
        c = c * (1 + grain * noise(p / k, 0.012, 1) + 0.03 * noise(p / k, 0.11, 2))[:, None]
        if tone:
            c = c * (1 - tone * smoothstep(1.25, 0.8, z))[:, None]
        front = (y < nb[1] + 0.01) & ~arm
        t = rgb(trim) if trim else c0 * 0.86
        if trim is not None or sleeve_end:
            cuff = arm & (along > sleeve_end - 0.13)
            c = np.where(cuff[:, None], t * (1 + 0.05 * np.sin(np.degrees(np.arctan2(p[:, 1], p[:, 2])) * 3))[:, None], c)
        if hem is not None:
            low = (body.hip / k - hem)
            c = np.where((~arm & (z < low + 0.045))[:, None], t, c)
        if inner:
            w = gap * (0.55 + 0.45 * smoothstep(body.waist / k, nb[2] / k, z))
            inside = front & (np.abs(x) < w)
            ic = inner(p, n) if callable(inner) else np.tile(rgb(inner), (len(p), 1))
            c = np.where(inside[:, None], ic, c)
            edge = front & (np.abs(np.abs(x) - w - 0.006) < 0.005)
            c = np.where(edge[:, None], c0 * 0.78, c)
        if collar:
            up = (z - nb[2] / k) * 0.94 - (y - nb[1]) / k * 0.42
            near_neck = np.hypot(x, (y - nb[1]) / k) < 0.092
            lapel = ~arm & (up > -collar_h) & near_neck
            c = np.where((lapel & ~(front & (np.abs(x) < gap * 0.9)))[:, None], rgb(collar), c)
        if zip_:
            line = front & (np.abs(x) < 0.0045)
            c = np.where(line[:, None], rgb(zip_), c)
        if buttons:
            zz = (z - (body.hip / k - 0.02)) / 0.085
            dot = front & (np.hypot(x - 0.0, (zz % 1 - 0.5) * 0.085) < 0.0065)
            placket = front & (np.abs(np.abs(x) - 0.016) < 0.0012)
            c = np.where(placket[:, None], c * 0.82, c)
            c = np.where(dot[:, None], rgb(buttons), c)
        if pocket:
            zz = z - (body.waist / k - 0.02)
            slit = front & (np.abs(zz + 0.55 * (np.abs(x) - 0.105)) < 0.0035) & (np.abs(np.abs(x) - 0.105) < 0.038)
            c = np.where(slit[:, None], c * 0.6, c)
        return c

    return paint


def denim(body: Body, base="#4d6480", fade=0.28, seam=True):
    k = body.height / 1.7
    c0 = rgb(base)

    def paint(p, n):
        x, y, z = np.abs(p[:, 0]) / k, p[:, 1] / k, p[:, 2] / k
        c = np.tile(c0, (len(p), 1))
        thigh = np.exp(-(((z - 0.62) / 0.13) ** 2)) * (n[:, 1] < -0.2)
        c = mix(c, np.minimum(c0 * 1.45 + 0.05, 1), thigh * fade)
        c = c * (1 + 0.05 * noise(p / k, 0.006, 3) + 0.05 * noise(p / k, 0.05, 8))[:, None]
        if seam:
            hip = body.sk["thigh_l"]["head"][0] / k
            leg = np.interp(z, [0.07, 0.46, 0.85], [body.sk["foot_l"]["head"][0] / k, body.sk["calf_l"]["head"][0] / k, hip])
            side = (np.abs(n[:, 1]) < 0.12) & (x > leg)
            c = np.where((side & (np.abs(y - np.interp(z, [0.07, 0.46, 0.85], [0.0, -0.01, 0.015])) < 0.003))[:, None], c * 0.72, c)
            c = np.where((np.abs(z - 0.068) < 0.004)[:, None], c * 0.75, c)
        return c

    return paint


def plain(base, grain=0.03, crease=0.0, body=None):
    c0 = rgb(base)

    def paint(p, n):
        c = np.tile(c0, (len(p), 1)) * (1 + grain * noise(p, 0.01, 1) + 0.03 * noise(p, 0.09, 5))[:, None]
        if crease and body is not None:
            leg = np.interp(p[:, 2], [body.sk["foot_l"]["head"][2], body.knee, body.hip],
                            [body.sk["foot_l"]["head"][0], body.sk["calf_l"]["head"][0], body.sk["thigh_l"]["head"][0]])
            line = (np.abs(np.abs(p[:, 0]) - leg) < 0.004) & (n[:, 1] < -0.6)
            c = np.where(line[:, None], c * (1 + crease), c)
        return c

    return paint


def stripes(dark: str, gap=0.026, width=0.36):
    d = rgb(dark)

    def pattern(c, q, n, arm, along):
        t = np.where(arm, along * 0.24, q[:, 2]) / gap
        on = np.abs(t % 1 - 0.5) < width / 2
        return np.where(on[:, None], d, c)

    return pattern


def check(a: str, b: str, gap=0.042):
    ca, cb = rgb(a), rgb(b)

    def pattern(c, q, n, arm, along):
        v = np.where(arm, along * 0.24, q[:, 2]) / gap
        ang = np.where(np.abs(n[:, 1]) > np.abs(n[:, 0]), q[:, 0], q[:, 1]) / gap
        h, w = np.abs(v % 1 - 0.5) < 0.2, np.abs(ang % 1 - 0.5) < 0.2
        c = np.where((h ^ w)[:, None], ca, c)
        return np.where((h & w)[:, None], cb, c)

    return pattern


def floral(colors, size=0.034, density=0.5):
    cs = [rgb(c) for c in colors]

    def pattern(c, q, n, arm, along):
        g = np.floor(q / size)
        f = q / size - g
        h = np.abs(np.sin(g @ np.array([12.9898, 78.233, 37.719])) * 43758.5453) % 1
        off = np.stack([(h * 7) % 1, (h * 13) % 1, (h * 29) % 1], -1) * 0.4 + 0.3
        r = np.linalg.norm(f - off, axis=1)
        ang = np.arctan2(f[:, 2] - off[:, 2], f[:, 0] - off[:, 0] + f[:, 1] - off[:, 1])
        petal = r < 0.3 * (0.75 + 0.25 * np.cos(ang * 5))
        on = petal & (h < density)
        pick = (h * 97 % len(cs)).astype(int)
        c = np.where(on[:, None], np.array(cs)[np.clip(pick, 0, len(cs) - 1)], c)
        return np.where((on & (r < 0.1))[:, None], rgb("#f2d489"), c)

    return pattern


def backpack(body: Body, color: str, size=(0.135, 0.075, 0.185), accent=None) -> list[Part]:
    k = body.height / 1.7
    back = body.surf[(np.abs(body.surf[:, 0]) < 0.05 * k) & (np.abs(body.surf[:, 2] - body.bone("spine_03", "tail")[2]) < 0.08 * k)][:, 1].max()
    half = np.array(size) * k
    c = np.array([0, back + half[1] + 0.012 * k, body.bone("spine_03", "tail")[2] - 0.045 * k])
    base = rgb(color)
    acc = rgb(accent) if accent else base * 0.8
    cell = 0.013 * k
    p, o = grid(c - half - 0.06 * k, c + half + 0.06 * k, cell)
    d = box(p, c, half, 0.05 * k)
    pocket = box(p, c + np.array([0, half[1] * 0.85, -half[2] * 0.4]), half * [0.78, 0.45, 0.45], 0.025 * k)
    d = smin(d, pocket, 0.01 * k)
    v, f, n = contour(d, o, cell)

    def paint(q, nn):
        cc = np.tile(base, (len(q), 1)) * (1 + 0.03 * noise(q, 0.01, 2))[:, None]
        zz = (q[:, 2] - c[2]) / half[2]
        cc = np.where((np.abs(zz - 0.32) < 0.035)[:, None], acc, cc)
        cc = np.where(((np.abs(zz + 0.02) < 0.025) & (nn[:, 1] > 0.4))[:, None], acc, cc)
        return cc

    return [Part("bag", v, f, n, paint, 1100, body.rigid(len(v), spine_03=0.7, spine_02=0.3), texel=0.7)]


def straps(body: Body, color: str):
    """배낭 끈을 상의 위에 도톰하게 얹는다(형상 + 색)."""
    k = body.height / 1.7

    def shape(d, p, _k):
        front = (body.arm < 0.35) & (p[..., 2] > body.waist + 0.06 * k) & (p[..., 1] < body.neck_base[1] + 0.06 * k)
        w = np.abs(np.abs(p[..., 0]) - 0.088 * k)
        return np.where(front, d - 0.009 * k * smoothstep(0.024 * k, 0.017 * k, w), d)

    def over(paint):
        def inner(q, n):
            c = paint(q, n)
            _, near = body.tree.query(q, workers=2)
            on = (body.attribute("arm", near) < 0.35) & (q[:, 2] > body.waist + 0.06 * k) & (q[:, 1] < body.neck_base[1] + 0.06 * k)
            on &= np.abs(np.abs(q[:, 0]) - 0.088 * k) < 0.019 * k
            return np.where(on[:, None], rgb(color), c)

        return inner

    return shape, over


# ─── 인물별 차림 ────────────────────────────────────────────────

def dress_man(b: Body):
    tee = plain("#f1ede4")
    return [
        *face(b, skin="#e3b796", brow="#241c18", brow_width=1.25, stubble=0.18, lash=0.35),
        *hands(b, "#e3b796"), *hair(b, "short", "#231c19"),
        top(b, Fit(ease=0.018, hem=0.015, sleeve=1.97, collar=0.03, cuff=0.004, open=0.052, fold=0.005),
            cloth(b, "#34455c", trim="#2a384b", hem=0.015, inner=tee, gap=0.052, collar="#2a384b", collar_h=0.02, pocket=True)),
        pants(b, plain("#b8a37f", body=b, crease=0.0), ease=(0.013, 0.018, 0.024)),
        *shoes(b, "#eeeae2", "#ffffff"),
    ]


def dress_woman(b: Body):
    knit = cloth(b, "#efe6d6", sleeve_end=0)
    return [
        *face(b, skin="#edc6a8", lips="#c0605a", brow="#3a2a22", brow_width=0.85, blush=0.42, lash=0.85),
        *hands(b, "#edc6a8", tris=230), *hair(b, "long", "#2f211b", tris=1000),
        top(b, Fit(ease=0.02, hem=0.25, sleeve=1.96, collar=0.03, open=0.062, skirt=0.035, fold=0.004, tris=1700),
            cloth(b, "#b78a5c", sleeve_end=1.95, inner=knit, gap=0.062, collar="#a87c50", collar_h=0.026, pocket=True)),
        pants(b, denim(b, "#566f8d"), ease=(0.008, 0.01, 0.018), upto=b.hip - 0.13, tris=800),
        *shoes(b, "#5a463a", "#d9cbb4"),
    ]


def dress_grandma(b: Body):
    blouse = floral(["#d4748c", "#b9566c", "#7fa38b"], 0.036, 0.8)
    vest = cloth(b, "#8a6a94", sleeve_end=0, zip_="#4d3856", pocket=True)
    sleeve = cloth(b, "#e9ddd0", sleeve_end=1.9, pattern=blouse)

    def upper(p, n):
        _, near = b.tree.query(p, workers=2)
        out = b.along_arm(p) > 0.17
        on = (b.attribute("arm", near) > 0.42) & out
        return np.where(on[:, None], sleeve(p, n), vest(p, n))

    def quilt(d, p, k):  # 조끼 몸판은 도톰한 가로 누빔, 소매는 얇은 블라우스
        wave = np.abs(np.sin(np.pi * p[..., 2] / (0.062 * k)))
        return d - (1 - smoothstep(0.3, 0.6, b.arm)) * (0.004 + 0.011 * np.sqrt(wave)) * k

    bottom = floral(["#c8646e", "#dcb978", "#7fa594"], 0.05, 0.75)

    def momppe(p, n):
        c = np.tile(rgb("#4a4058"), (len(p), 1))
        return bottom(c, p, n, np.zeros(len(p), bool), np.zeros(len(p)))

    return [
        *face(b, skin="#dcae8c", lips="#b5655c", brow="#6b5d55", brow_width=0.9, blush=0.35, age=1.0, lash=0.3),
        *hands(b, "#d8a986"), *hair(b, "perm", "#8f8a86", tris=1500),
        top(b, Fit(ease=0.013, hem=0.05, sleeve=1.9, collar=0.028, extra=quilt, tris=1700), upper),
        pants(b, momppe, ease=(0.02, 0.026, 0.02), fold=0.005),
        *shoes(b, "#6d5a72", "#e8e2d8"),
    ]


def dress_girl(b: Body):
    shape, over = straps(b, "#c65f6b")
    hood = cloth(b, "#e8b94a", trim="#d4a238", hem=0.02, sleeve_end=1.95)
    return [
        *face(b, skin="#efc9ab", lips="#cc7168", brow="#3b2b22", brow_width=0.75, blush=0.6, lash=0.6),
        *hands(b, "#efc9ab", tris=200), *hair(b, "twin", "#2c1f19", tris=950),
        top(b, Fit(ease=0.02, hem=0.02, sleeve=1.95, collar=0.012, hood=True, extra=shape, tris=1500), over(hood)),
        pants(b, denim(b, "#6c86a6", fade=0.2), ease=(0.014, 0.018, 0.02)),
        *shoes(b, "#f0f0ee", "#e58a8f"), *backpack(b, "#c65f6b", accent="#f1d9a8"),
    ]


def dress_mom(b: Body):
    return [
        *face(b, skin="#e9c0a0", lips="#bf665e", brow="#33251f", brow_width=0.9, blush=0.35, lash=0.8),
        *hands(b, "#e9c0a0", tris=230), *hair(b, "bob", "#2a1e19", tris=950),
        top(b, Fit(ease=0.017, hem=0.045, sleeve=1.9, collar=0.012, tris=1300),
            cloth(b, "#f3efe6", trim="#f3efe6", pattern=stripes("#2f3f5c", 0.03, 0.34))),
        pants(b, denim(b, "#7390b3", fade=0.2), ease=(0.017, 0.034, 0.05), soft=0.022),
        *shoes(b, "#f4f1ea", "#d9b48a"),
    ]


def dress_dad(b: Body):
    return [
        *face(b, skin="#ddb08e", brow="#1f1815", brow_width=1.35, stubble=0.35, lash=0.35),
        glasses(b), *hands(b, "#ddb08e"), *hair(b, "side", "#1f1916"),
        top(b, Fit(ease=0.022, hem=0.03, sleeve=1.95, collar=0.012, hood=True, tris=1500), cloth(b, "#8d9396", hem=0.03, trim="#7d8386")),
        pants(b, plain("#33363b"), ease=(0.016, 0.02, 0.022)),
        *shoes(b, "#5b6268", "#f2f2ee"), *carrier(b),
    ]


def dress_boy(b: Body):
    return [
        *face(b, skin="#ebc09e", lips="#c26e64", brow="#2b201b", brow_width=1.0, blush=0.5, lash=0.45),
        *hands(b, "#ebc09e", tris=200), *hair(b, "bowl", "#241b17", tris=800),
        top(b, Fit(ease=0.02, hem=0.03, sleeve=1.93, collar=0.014, tris=1200),
            cloth(b, "#5f9a86", trim="#4d8271", hem=0.03, pattern=lambda c, q, n, arm, along: np.where((~arm & (np.abs(q[:, 2] - 1.12) < 0.045))[:, None], rgb("#f1e6cf"), c))),
        pants(b, plain("#4a4f63"), ease=(0.017, 0.022, 0.022)),
        *shoes(b, "#e2694f", "#ffffff"),
    ]


CANE = 0.80


def dress_grandpa(b: Body):
    turn = grip_pose(b.sk, "r", (0, -0.94, -0.34), (0, 0.0, -1))
    cane = lambda: merge(
        tube([[0, -0.07, -0.02], [0, -0.07, -CANE]], [0.0105, 0.0085], 8),
        tube([[0, 0.02, -0.02], [0, -0.03, -0.008], [0, -0.085, -0.012], [0, -0.125, -0.03]], 0.0135, 8),
        tube([[0, -0.07, -CANE], [0, -0.07, -CANE - 0.02]], 0.0145, 8))
    shirt = check("#8c5a4f", "#6d443c")
    vest = cloth(b, "#8a8a63", sleeve_end=0, zip_="#5d5d42", pocket=True)
    sleeve = cloth(b, "#d8cdb8", sleeve_end=1.95, pattern=shirt)

    def upper(p, n):
        _, near = b.tree.query(p, workers=2)
        on = (b.attribute("arm", near) > 0.42) & (b.along_arm(p) > 0.15)
        return np.where(on[:, None], sleeve(p, n), vest(p, n))

    return [
        *face(b, skin="#d3a27f", lips="#a9665b", brow="#8a817b", brow_width=1.3, blush=0.3, age=1.0, stubble=0.25, lash=0.25),
        glasses(b, "#7d6a4c"), *hands(b, "#cf9f7d"), *hair(b, "thin", "#c9c5c0", tris=500), cap(b, "#5c5648", "ball", tris=600),
        top(b, Fit(ease=0.018, hem=0.05, sleeve=1.95, collar=0.026, tris=1500), upper),
        pants(b, plain("#5a5c60", body=b, crease=-0.12), ease=(0.017, 0.026, 0.032), soft=0.02),
        *shoes(b, "#4a4540", "#2b2826"),
        in_hand(b, "r", turn, cane, "cane", "#7a5234"),
    ]


def dress_student(b: Body):
    shape, over = straps(b, "#3f5a78")
    return [
        *face(b, skin="#e6bb99", brow="#1f1815", brow_width=1.15, blush=0.35, lash=0.4),
        *hands(b, "#e6bb99"), *hair(b, "short", "#1d1714"),
        top(b, Fit(ease=0.026, hem=0.27, sleeve=1.97, collar=0.06, quilt=0.012, quilt_gap=0.085, soft=0.015, fold=0.0, extra=shape, tris=2100),
            over(cloth(b, "#3b3e45", sleeve_end=0, zip_="#23252a", grain=0.02))),
        pants(b, plain("#6d7178"), ease=(0.016, 0.02, 0.026), upto=b.hip - 0.15, tris=800),
        *shoes(b, "#f2f1ec", "#c9d3dc"), *backpack(b, "#3f5a78", accent="#d6dde4"),
    ]


def dress_walker(b: Body):
    return [
        *face(b, skin="#ecc4a5", lips="#c4655f", brow="#3a2920", brow_width=0.9, blush=0.4, lash=0.8),
        *hands(b, "#ecc4a5", tris=230), *hair(b, "ponytail", "#3a271d", tris=850), cap(b, "#e9e2d2", "ball", tris=600),
        top(b, Fit(ease=0.02, hem=0.06, sleeve=1.95, collar=0.05, quilt=0.01, quilt_gap=0.06, fold=0.0, tris=1800),
            cloth(b, "#7f8c67", sleeve_end=0, zip_="#565f45", grain=0.02)),
        pants(b, plain("#33353c", grain=0.02), ease=(0.009, 0.009, 0.012), soft=0.012, fold=0.002),
        *shoes(b, "#f0a08c", "#ffffff"),
    ]


def dress_worker(b: Body):
    turn = grip_pose(b.sk, "l", (0, 0, -1), (-1, 0, 0))

    def bag():
        half = np.array([0.045, 0.19, 0.135])
        p, o = grid([-0.08, -0.24, -0.46], [0.08, 0.24, -0.1], 0.01)
        v, f, _ = contour(np.minimum(box(p, [0, 0, -0.27], half, 0.025), FAR_BAG), o, 0.01)
        return merge((v, f), tube([[0, -0.07, -0.145], [0, -0.06, -0.095], [0, 0.06, -0.095], [0, 0.07, -0.145]], 0.009, 6))

    def front(p, n):
        """와이셔츠와 넥타이"""
        k = b.height / 1.7
        c = np.tile(rgb("#eef0f2"), (len(p), 1))
        z = (b.neck_base[2] - p[:, 2]) / k
        w = np.where(z < 0.035, 0.013 + 0.012 * np.clip(z / 0.035, 0, 1), 0.014 + 0.05 * z)
        tie = (np.abs(p[:, 0]) / k < np.minimum(w, 0.036)) & (z > -0.02)
        band = np.abs(((z * 1.0 + p[:, 0] / k) / 0.03) % 1 - 0.5) < 0.14
        return np.where(tie[:, None], np.where(band[:, None], rgb("#c9b27c"), rgb("#6d2f3a")), c)

    return [
        *face(b, skin="#d9ab88", brow="#211a17", brow_width=1.3, stubble=0.3, age=0.35, lash=0.3),
        *hands(b, "#d9ab88"), *hair(b, "side", "#2b2523"),
        top(b, Fit(ease=0.018, hem=0.085, sleeve=1.93, collar=0.03, open=0.05, fold=0.003, tris=1600),
            cloth(b, "#4a4f59", trim="#454a54", inner=front, gap=0.05, collar="#3f444d", collar_h=0.05, pocket=True)),
        pants(b, plain("#454a54", body=b, crease=0.16), ease=(0.015, 0.02, 0.026), soft=0.019),
        *shoes(b, "#3a2c25", "#1f1815"),
        in_hand(b, "l", turn, bag, "case", "#7a5a40"),
    ]


FAR_BAG = 0.1


def dress_baby(b: Body):
    parts, b.offset = stroller(b)
    return [
        *face(b, skin="#f1ceb2", lips="#d17f76", brow="#6b5144", brow_width=0.6, blush=0.7, lash=0.45, tris=1100),
        cap(b, "#e2c391", "beanie", tris=320), *parts,
    ]


CAST = {
    "man": Person("30대 남", 1.75, dict(male=1, years=30, muscle=0.5, weight=0.42, details=features(chin__chin_width_decr=0.2, head__head_oval=0.3)),
                  dress_man, clips=("walk", "idle", "hold_r")),
    "woman": Person("30대 여", 1.62, dict(male=0, years=27, muscle=0.45, weight=0.36, details=features(0.6, head__head_oval=0.6, chin__chin_width_decr=0.4, chin__chin_height_decr=0.2)),
                    dress_woman, walk="16_15", arms=5, clips=("walk", "idle", "hold_l")),
    "mom": Person("30대 엄마", 1.63, dict(male=0, years=33, muscle=0.45, weight=0.44, details=features(0.5, 0.6, head__head_round=0.3, nose__nose_scale_vert_decr=0.3)),
                  dress_mom, walk="16_15", arms=4, clips=("walk", "idle", "push", "hold_l")),
    "dad": Person("30대 아빠", 1.77, dict(male=1, years=35, muscle=0.5, weight=0.56, details=features(0.35, head__head_square=0.35)),
                  dress_dad, walk="35_01", arms=5),
    "girl": Person("일곱 살", 1.21, dict(male=0.25, years=7, weight=0.5, details=features(0.5, 0.6, head__head_round=0.4)),
                   dress_girl, head_scale=1.03, walk="16_15", arms=6, clips=("walk", "idle", "hold_r")),
    "boy": Person("여섯 살", 1.15, dict(male=0.8, years=6, weight=0.45, details=features(0.45, 0.8, head__head_round=0.5)),
                  dress_boy, head_scale=1.03, arms=4, clips=("walk", "idle", "hold_r")),
    "grandma": Person("70대 여", 1.53, dict(male=0, years=70, muscle=0.4, weight=0.66, details=features(0.35, 0.8, head__head_round=0.6, cheek__cheek_volume_incr=0.4)),
                      dress_grandma, walk="37_01", lean={"spine_01": 5, "spine_03": 4, "neck_01": -6}, arms=11),
    "grandpa": Person("70대 남", 1.66, dict(male=1, years=74, muscle=0.35, weight=0.4, details=features(0.3, 0.5, head__head_rectangular=0.4)),
                      dress_grandpa, walk="37_01", lean={"spine_01": 5, "spine_03": 5, "neck_01": -7}, arms=5, holds={"r": "cane"}),
    "student": Person("고등학생", 1.71, dict(male=1, years=17, muscle=0.45, weight=0.36, details=features(0.45, head__head_oval=0.4)),
                      dress_student, walk="35_01", arms=9),
    "walker": Person("반려견 보호자", 1.65, dict(male=0, years=28, muscle=0.55, weight=0.38, details=features(0.55, 0.7, head__head_oval=0.5)),
                     dress_walker, walk="16_15", arms=6, holds={"r": "leash"}),
    "worker": Person("40대 직장인", 1.73, dict(male=1, years=43, muscle=0.45, weight=0.56, details=features(0.3, 0.2, head__head_square=0.3)),
                     dress_worker, arms=4, holds={"l": "case"}),
    "stroller": Person("유모차와 아기", 0.78, dict(male=0.5, years=1.2, weight=0.55, details=features(0.3, 0.6)),
                       dress_baby, head_scale=1.0, clips=()),
}

# 강아지: 북슬북슬한지, 등·배 털색, 목줄 색
DOGS = {"dog": (False, "#c98f55", "#f2e4cd", "#4d7a86"), "puppy": (True, "#f3ece0", "#fbf7ef", "#c65f6b")}
