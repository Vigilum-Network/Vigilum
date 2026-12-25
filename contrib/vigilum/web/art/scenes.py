# Pictures of the Vigilum website.  blender -b --factory-startup -P scenes.py -- <hero|tall|chain|coin|owl|owltall> <out.png> <width> <samples>
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector, noise

which, out, width, samples = sys.argv[sys.argv.index("--") + 1:]
width, samples = int(width), int(samples)
random.seed(54)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
cycles = scene.cycles
cycles.samples = samples
cycles.use_denoising = True
cycles.max_bounces, cycles.transmission_bounces, cycles.transparent_max_bounces = 10, 8, 24
cycles.caustics_reflective = cycles.caustics_refractive = False
cycles.sample_clamp_indirect = 4
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"


def material(name, build):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    end = tree.nodes.new("ShaderNodeOutputMaterial")
    build(tree, end)
    return mat


def node(tree, kind, **values):
    n = tree.nodes.new("ShaderNode" + kind)
    for key, value in values.items():
        if key in n.inputs:
            n.inputs[key].default_value = value
        else:
            setattr(n, key, value)
    return n


def principled(tree, end, **values):
    p = tree.nodes.new("ShaderNodeBsdfPrincipled")
    for key, value in values.items():
        p.inputs[key].default_value = value
    tree.links.new(p.outputs[0], end.inputs["Surface"])
    return p


def ice(tree, end, tint=(0.55, 0.86, 1, 1), rough=0.12, bumps=0.35, scale=2.2, density=0.35, shine=0.0):
    p = principled(tree, end, **{"Base Color": tint, "Roughness": rough, "Transmission Weight": 1.0, "IOR": 1.31, "Coat Weight": 0.6, "Coat Roughness": 0.04, "Emission Color": (0.10, 0.62, 1, 1), "Emission Strength": shine})
    where = node(tree, "TexCoord")
    big = node(tree, "TexNoise", Scale=scale, Detail=9.0, Roughness=0.62)
    crack = node(tree, "TexVoronoi", feature="DISTANCE_TO_EDGE", Scale=scale * 0.9)
    tree.links.new(where.outputs["Object"], big.inputs["Vector"])
    tree.links.new(where.outputs["Object"], crack.inputs["Vector"])
    ramp = node(tree, "ValToRGB")
    ramp.color_ramp.elements[1].position = 0.035
    tree.links.new(crack.outputs[0], ramp.inputs[0])
    add = node(tree, "Math", operation="ADD")
    small = node(tree, "Math", operation="MULTIPLY")
    small.inputs[1].default_value = 0.12
    tree.links.new(ramp.outputs[0], small.inputs[0])
    tree.links.new(big.outputs[0], add.inputs[0])
    tree.links.new(small.outputs[0], add.inputs[1])
    bump = node(tree, "Bump", Strength=bumps, Distance=0.12)
    tree.links.new(add.outputs[0], bump.inputs["Height"])
    tree.links.new(bump.outputs[0], p.inputs["Normal"])
    # Frost: rougher in some places
    frost = node(tree, "MapRange")
    frost.inputs[1].default_value, frost.inputs[2].default_value = 0.42, 0.72
    frost.inputs[3].default_value, frost.inputs[4].default_value = rough * 0.5, rough * 3.2
    tree.links.new(big.outputs[0], frost.inputs[0])
    tree.links.new(frost.outputs[0], p.inputs["Roughness"])
    fog = node(tree, "VolumeAbsorption", Density=density)
    fog.inputs["Color"].default_value = (0.25, 0.72, 0.95, 1)
    tree.links.new(fog.outputs[0], end.inputs["Volume"])


def glow(color, power):
    return lambda tree, end: tree.links.new(node(tree, "Emission", Color=color, Strength=power).outputs[0], end.inputs["Surface"])


def mesh(name, points, faces, mat, smooth=False):
    data = bpy.data.meshes.new(name)
    data.from_pydata(points, [], faces)
    data.update()
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    data.materials.append(mat)
    if smooth:
        data.shade_smooth()
    return ob


def bevel(ob, size, segments=3):
    mod = ob.modifiers.new("bevel", "BEVEL")
    mod.width, mod.segments, mod.limit_method = size, segments, "ANGLE"


def area(place, target, size, power, color):
    light = bpy.data.lights.new("light", "AREA")
    light.energy, light.size, light.color = power, size, color
    ob = bpy.data.objects.new("light", light)
    ob.location = place
    ob.rotation_euler = (Vector(target) - Vector(place)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(ob)
    return ob


def camera(place, target, lens, ratio, stop=None, focus=None):
    cam = bpy.data.cameras.new("camera")
    cam.lens = lens
    ob = bpy.data.objects.new("camera", cam)
    ob.location = place
    ob.rotation_euler = (Vector(target) - Vector(place)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(ob)
    scene.camera = ob
    if stop:
        cam.dof.use_dof, cam.dof.aperture_fstop = True, stop
        cam.dof.focus_distance = (Vector(focus or target) - Vector(place)).length
    scene.render.resolution_x, scene.render.resolution_y = width, int(width / ratio)
    return ob


def letter_v(size, depth, mat):
    """The V of the logo: two bars with slanted tops and a ridge in the middle, like cut ice."""
    s = size
    # Outline of the right half: outer top, inner top, inner bottom, outer bottom
    right = [(1.02, 1.5), (0.58, 1.36), (0.0, 0.42), (0.0, 0.0)]
    ridge = [(0.80, 1.41), (0.0, 0.2)]
    points, faces = [], []
    for side in (1, -1):
        base = len(points)
        for y in (-0.55, 0.55):
            points += [(side * x * s, y * depth, z * s) for x, z in right]
        points += [(side * x * s, -depth, z * s) for x, z in ridge] + [(side * x * s, depth, z * s) for x, z in ridge]
        a = [base + i for i in range(12)]
        half = [(a[0], a[8], a[9], a[3]), (a[8], a[1], a[2], a[9]), (a[4], a[7], a[11], a[10]), (a[10], a[11], a[6], a[5]),
                (a[0], a[3], a[7], a[4]), (a[1], a[5], a[6], a[2]), (a[0], a[4], a[10], a[5], a[1], a[8])]
        faces += half if side == 1 else [f[::-1] for f in half]
    ob = mesh("V", points, faces, mat)
    weld = ob.modifiers.new("weld", "WELD")
    weld.merge_threshold = 0.001
    bevel(ob, 0.035 * s, 3)
    return ob


def berg(place, radius, height, mat, seed, spikes=1.0):
    """A block of broken ice: a sphere pushed out by noise with flat sides."""
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5, radius=1, location=place)
    ob = bpy.context.object
    for v in ob.data.vertices:
        d = v.co.normalized()
        cell = noise.voronoi(d * 1.5 + Vector((seed, 0, 0)))[0]
        push = 0.7 + 0.5 * (cell[1] - cell[0]) * spikes + 0.12 * noise.noise(d * 5 + Vector((0, seed, 0)))
        v.co = Vector((d.x * radius * push, d.y * radius * push, max(d.z, -0.3) * height * push))
    ob.data.materials.append(mat)
    return ob


def ridge_line(distance, tall, mat, seed, across=260, rough=1.0, steps=(420, 46), deep=60):
    points, faces = [], []
    nx, ny = steps
    for j in range(ny):
        for i in range(nx):
            x, y = (i / (nx - 1) - 0.5) * across, distance + j / (ny - 1) * deep
            up = math.sin(j / (ny - 1) * math.pi) ** 0.8
            p = Vector((x * 0.028, y * 0.03, seed))
            h = noise.ridged_multi_fractal(p, 0.95, 2.1, 8, 0.95, 2.0)
            h = max(0, h - 0.55) * tall * up * rough * (0.55 + 0.45 * noise.noise(Vector((x * 0.012, seed * 3, 0))) + 0.3)
            points.append((x, y, h - 0.6))
    for j in range(ny - 1):
        for i in range(nx - 1):
            a = j * nx + i
            faces.append((a, a + 1, a + nx + 1, a + nx))
    return mesh("ridge", points, faces, mat)


def snow_rock(tree, end):
    p = principled(tree, end, Roughness=0.75)
    shape = node(tree, "NewGeometry")
    split = node(tree, "SeparateXYZ")
    tree.links.new(shape.outputs["Normal"], split.inputs[0])
    where = node(tree, "TexCoord")
    fine = node(tree, "TexNoise", Scale=0.5, Detail=12.0, Roughness=0.7)
    tree.links.new(where.outputs["Object"], fine.inputs["Vector"])
    add = node(tree, "Math", operation="MULTIPLY_ADD")
    add.inputs[1].default_value = 0.55
    tree.links.new(fine.outputs[0], add.inputs[0])
    tree.links.new(split.outputs["Z"], add.inputs[2])
    ramp = node(tree, "ValToRGB")
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[0].color = 0.78, (0.012, 0.03, 0.06, 1)
    ramp.color_ramp.elements[1].position, ramp.color_ramp.elements[1].color = 0.92, (0.62, 0.8, 0.95, 1)
    tree.links.new(add.outputs[0], ramp.inputs[0])
    tree.links.new(ramp.outputs[0], p.inputs["Base Color"])
    bump = node(tree, "Bump", Strength=0.7, Distance=0.8)
    tree.links.new(fine.outputs[0], bump.inputs["Height"])
    tree.links.new(bump.outputs[0], p.inputs["Normal"])


def water(tree, end):
    p = principled(tree, end, **{"Base Color": (0.002, 0.012, 0.028, 1), "Roughness": 0.06, "IOR": 1.33, "Specular IOR Level": 0.7})
    where = node(tree, "TexCoord")
    stretch = node(tree, "Mapping")
    stretch.inputs["Scale"].default_value = (0.5, 1.0, 1)
    waves = node(tree, "TexNoise", Scale=1.3, Detail=6.0, Roughness=0.55)
    tree.links.new(where.outputs["Object"], stretch.inputs[0])
    tree.links.new(stretch.outputs[0], waves.inputs["Vector"])
    bump = node(tree, "Bump", Strength=0.16, Distance=0.12)
    tree.links.new(waves.outputs[0], bump.inputs["Height"])
    tree.links.new(bump.outputs[0], p.inputs["Normal"])


def aurora(curve, bottom, tall, power, colors, seed):
    """A curtain of light: bright along the lower edge, fading upwards, with fine vertical rays."""
    n, rows = 400, 2
    points, uvs, faces = [], [], []
    for i in range(n):
        x, y = curve(i / (n - 1))
        for j in range(rows):
            points.append((x, y + j * 6, bottom + 3 * math.sin(i * 0.021 + seed) + j * tall * (0.75 + 0.35 * noise.noise(Vector((i * 0.02, seed, 0))))))
            uvs.append((i / (n - 1), j))
    for i in range(n - 1):
        faces.append((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1))

    def build(tree, end):
        uv = node(tree, "UVMap", uv_map="uv")
        split = node(tree, "SeparateXYZ")
        tree.links.new(uv.outputs[0], split.inputs[0])
        fade = node(tree, "ValToRGB")
        fade.color_ramp.interpolation = "EASE"
        e = fade.color_ramp.elements
        e[0].position, e[0].color = 0.0, (0, 0, 0, 1)
        e[1].position, e[1].color = 1.0, (0, 0, 0, 1)
        for at, value in ((0.10, 1.0), (0.32, 0.42), (0.65, 0.1)):
            e.new(at).color = (value, value, value, 1)
        tree.links.new(split.outputs[1], fade.inputs[0])
        hue = node(tree, "ValToRGB")
        hue.color_ramp.elements[0].color, hue.color_ramp.elements[0].position = colors[0], 0.1
        hue.color_ramp.elements[1].color, hue.color_ramp.elements[1].position = colors[1], 0.65
        tree.links.new(split.outputs[1], hue.inputs[0])
        rays = node(tree, "TexNoise", Scale=1.0, Detail=5.0, Roughness=0.6)
        stretch = node(tree, "Mapping")
        stretch.inputs["Scale"].default_value = (46, 0.25, 1)
        stretch.inputs["Location"].default_value = (seed, 0, 0)
        tree.links.new(uv.outputs[0], stretch.inputs[0])
        tree.links.new(stretch.outputs[0], rays.inputs["Vector"])
        wide = node(tree, "TexNoise", Scale=1.0, Detail=2.0)
        stretch2 = node(tree, "Mapping")
        stretch2.inputs["Scale"].default_value = (5, 0.1, 1)
        stretch2.inputs["Location"].default_value = (seed * 2, 0, 0)
        tree.links.new(uv.outputs[0], stretch2.inputs[0])
        tree.links.new(stretch2.outputs[0], wide.inputs["Vector"])
        m = [node(tree, "MapRange") for _ in range(2)]
        for k, (source, low, high) in enumerate(((rays, 0.32, 0.72), (wide, 0.36, 0.66))):
            m[k].inputs[1].default_value, m[k].inputs[2].default_value = low, high
            tree.links.new(source.outputs[0], m[k].inputs[0])
        edges = node(tree, "ValToRGB")
        g = edges.color_ramp.elements
        g[0].color, g[1].color = (0, 0, 0, 1), (0, 0, 0, 1)
        g.new(0.12).color = g.new(0.88).color = (1, 1, 1, 1)
        tree.links.new(split.outputs[0], edges.inputs[0])
        total = None
        for source in (fade.outputs[0], m[0].outputs[0], m[1].outputs[0], edges.outputs[0]):
            if total is None:
                total = source
                continue
            times = node(tree, "Math", operation="MULTIPLY")
            tree.links.new(total, times.inputs[0])
            tree.links.new(source, times.inputs[1])
            total = times.outputs[0]
        times = node(tree, "Math", operation="MULTIPLY")
        times.inputs[1].default_value = power
        tree.links.new(total, times.inputs[0])
        light = node(tree, "Emission")
        tree.links.new(hue.outputs[0], light.inputs[0])
        tree.links.new(times.outputs[0], light.inputs[1])
        clear, both = node(tree, "BsdfTransparent"), node(tree, "AddShader")
        tree.links.new(light.outputs[0], both.inputs[0])
        tree.links.new(clear.outputs[0], both.inputs[1])
        tree.links.new(both.outputs[0], end.inputs["Surface"])

    ob = mesh("aurora", points, faces, material("aurora", build), smooth=True)
    layer = ob.data.uv_layers.new(name="uv")
    for loop in ob.data.loops:
        layer.data[loop.index].uv = uvs[loop.vertex_index]
    return ob


def sky(low, high, stars=0.0, strength=1.0):
    world = bpy.data.worlds.new("sky")
    scene.world = world
    world.use_nodes = True
    tree = world.node_tree
    back = tree.nodes["Background"]
    where = node(tree, "TexCoord")
    split = node(tree, "SeparateXYZ")
    tree.links.new(where.outputs["Generated"], split.inputs[0])
    ramp = node(tree, "ValToRGB")
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[0].color = 0.0, low
    ramp.color_ramp.elements[1].position, ramp.color_ramp.elements[1].color = 0.45, high
    tree.links.new(split.outputs["Z"], ramp.inputs[0])
    last = ramp.outputs[0]
    if stars:
        dots = node(tree, "TexVoronoi", Scale=230.0)
        tree.links.new(where.outputs["Generated"], dots.inputs["Vector"])
        near = node(tree, "MapRange")
        near.inputs[1].default_value, near.inputs[2].default_value = 0.09, 0.0
        tree.links.new(dots.outputs["Distance"], near.inputs[0])
        pick = node(tree, "SeparateColor")
        tree.links.new(dots.outputs["Color"], pick.inputs[0])
        power = node(tree, "Math", operation="POWER")
        power.inputs[1].default_value = 5
        tree.links.new(pick.outputs[0], power.inputs[0])
        times = node(tree, "Math", operation="MULTIPLY")
        tree.links.new(near.outputs[0], times.inputs[0])
        tree.links.new(power.outputs[0], times.inputs[1])
        mix = node(tree, "Mix", data_type="RGBA", blend_type="ADD")
        mix.inputs["Factor"].default_value = 1
        gain = node(tree, "VectorMath", operation="SCALE")
        gain.inputs[0].default_value = (0.8, 0.93, 1)
        tree.links.new(times.outputs[0], gain.inputs["Scale"])
        boost = node(tree, "VectorMath", operation="SCALE")
        boost.inputs["Scale"].default_value = stars
        tree.links.new(gain.outputs[0], boost.inputs[0])
        tree.links.new(last, mix.inputs[6])
        tree.links.new(boost.outputs[0], mix.inputs[7])
        last = mix.outputs[2]
    tree.links.new(last, back.inputs[0])
    back.inputs[1].default_value = strength


def iris(tree, end):
    """An eye that glows like in the logo, dark in the middle and at the edge. It looks along its Z."""
    where = node(tree, "TexCoord")
    split = node(tree, "SeparateXYZ")
    tree.links.new(where.outputs["Object"], split.inputs[0])
    far = node(tree, "MapRange")
    far.inputs[1].default_value, far.inputs[2].default_value = 0.146, 0.06
    tree.links.new(split.outputs["Z"], far.inputs[0])
    ramp = node(tree, "ValToRGB")
    e = ramp.color_ramp.elements
    e[0].position, e[0].color, e[1].position, e[1].color = 0.0, (0, 0, 0, 1), 1.0, (0, 0.02, 0.05, 1)
    e.new(0.36).color, e.new(0.40).color, e.new(0.80).color = (0, 0, 0, 1), (0.01, 0.62, 0.85, 1), (0.0, 0.22, 0.45, 1)
    tree.links.new(far.outputs[0], ramp.inputs[0])
    p = principled(tree, end, **{"Roughness": 0.05, "Coat Weight": 1.0, "Coat Roughness": 0.02, "Emission Strength": 1.5})
    tree.links.new(ramp.outputs[0], p.inputs["Base Color"])
    tree.links.new(ramp.outputs[0], p.inputs["Emission Color"])


clear_ice = material("ice", ice)
letter_ice = material("letter ice", lambda t, e: ice(t, e, tint=(0.8, 0.95, 1, 1), rough=0.22, bumps=0.3, scale=1.6, density=0.22, shine=0.16))
block_ice = material("block ice", lambda t, e: ice(t, e, tint=(0.7, 0.92, 1, 1), rough=0.05, bumps=0.13, scale=1.5, density=0.25))
snow_ice = material("snow ice", lambda t, e: ice(t, e, tint=(0.75, 0.93, 1, 1), rough=0.3, bumps=0.8, scale=1.4, density=0.9))

if which in ("hero", "tall"):
    sky((0.012, 0.055, 0.10, 1), (0.0015, 0.006, 0.02, 1), stars=9, strength=1.0)
    rock = material("rock", snow_rock)
    ridge_line(120, 21, rock, 3.1, across=420)
    ridge_line(78, 10, rock, 8.4, across=300, deep=34)
    bpy.ops.mesh.primitive_plane_add(size=900, location=(0, 300, 0))
    bpy.context.object.data.materials.append(material("water", water))
    # Floating ice, denser near the V
    for i in range(130):
        x, y = random.uniform(-60, 60), 2 + 75 * random.random() ** 1.4
        r = random.uniform(0.25, 1.5) * (0.6 + y / 45)
        if (abs(x - 6.4) < 4.5 and y < 14) or y < 6:
            continue
        n = random.randint(6, 9)
        turn = random.random() * 6
        ring = [(r * random.uniform(0.75, 1.1) * math.cos(turn + k / n * math.tau), r * random.uniform(0.75, 1.1) * math.sin(turn + k / n * math.tau)) for k in range(n)]
        thick = random.uniform(0.05, 0.22)
        floe = mesh("floe", [(a, b, -0.1) for a, b in ring] + [(a * 0.96, b * 0.96, thick) for a, b in ring], [tuple(range(n, 2 * n)), tuple(range(n))[::-1]] + [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)], snow_ice)
        floe.location = (x, y, 0)
    for x, y, r, h, s in ((-34, 62, 6, 7, 1), (30, 58, 8, 11, 2), (47, 66, 7, 6, 3), (-13, 70, 4, 3.4, 4), (15.5, 26, 2.1, 2.2, 5), (-24, 40, 2.4, 1.6, 7)):
        berg((x, y, 0), r, h, snow_ice, s * 7.3)
    # The V stands on a broken floe
    berg((6.4, 8.4, -0.25), 3.9, 0.75, snow_ice, 41, 0.5)
    for k in range(9):
        a = k / 9 * math.tau + 0.4
        if math.sin(a) < 0.2 and abs(math.cos(a)) < 0.75:
            continue # nothing in front of the V
        berg((6.4 + 2.5 * math.cos(a), 8.4 + 1.7 * math.sin(a), 0.35), random.uniform(0.25, 0.6), random.uniform(0.3, 0.95), clear_ice, 60 + k)
    v = letter_v(3.35, 0.62, letter_ice)
    v.location, v.rotation_euler = (6.4, 8.4, 0.22), (0, 0, math.radians(-14))
    green, blue, violet = (0.05, 1, 0.5, 1), (0.03, 0.45, 1, 1), (0.25, 0.2, 1, 1)
    aurora(lambda u: (-190 + 400 * u, 200 + 26 * math.sin(u * 9) + 12 * math.sin(u * 23)), 30, 80, 5.2, (green, blue), 1.7)
    aurora(lambda u: (-150 + 330 * u, 235 + 34 * math.sin(u * 7 + 2) + 10 * math.sin(u * 31)), 46, 95, 3.4, ((0.03, 0.85, 0.8, 1), violet), 5.2)
    aurora(lambda u: (-30 + 190 * u, 175 + 20 * math.sin(u * 11 + 1)), 22, 60, 4.2, (green, blue), 9.1)
    behind = area((13, 22, 9), (6.4, 8.4, 2.5), 7, 2600, (0.45, 0.95, 1)) # through the ice
    behind.visible_glossy = which == "hero"                           # its reflection would lie in the picture
    area((-6, 0, 9), (6.4, 8.4, 2), 6, 1100, (0.6, 0.85, 1))
    area((-90, 20, 60), (0, 110, 0), 40, 60000, (0.35, 0.75, 1))      # moonlight on the mountains
    area((6.4, 8.4, -0.02 + 0.05), (6.4, 8.4, 5), 1.6, 130, (0.1, 0.75, 1)) # a glow inside the floe
    if which == "hero":
        camera((0.2, -7.6, 1.75), (1.55, 9, 3.55), 30, 16 / 9, 4.0, (6.4, 8.0, 2))
    else: # for phones: the V below, sky for the text above
        camera((3.4, -9.5, 1.75), (5.95, 9, 6.6), 27, 10 / 17, 4.0, (6.4, 8.0, 2))

elif which == "chain":
    sky((0.03, 0.12, 0.2, 1), (0.004, 0.02, 0.05, 1), strength=0.8)
    scene.render.film_transparent = True
    link = material("link", lambda t, e: principled(t, e, **{"Base Color": (0.5, 0.72, 0.86, 1), "Metallic": 1.0, "Roughness": 0.22}))
    for i in range(6):
        x = (i - 2.5) * 2.5
        bpy.ops.mesh.primitive_cube_add(size=1.55, location=(x, 0.14 * math.sin(i * 2.1), 0.1 * math.sin(i * 1.7)), rotation=(0.12 * math.sin(i * 3), 0.1 * math.cos(i * 2), -0.30 + 0.10 * math.sin(i * 5)))
        cube = bpy.context.object
        bevel(cube, 0.09, 4)
        cube.data.materials.append(block_ice)
        core = letter_v(0.46, 0.06, material("core", glow((0.02, 0.55, 1, 1), 5)))
        core.location, core.rotation_euler = cube.location + Vector((-0.06, -0.40, -0.37)), (0, 0, cube.rotation_euler.z)
        if i < 5:
            for k, turn in ((0.95, 0), (1.25, math.pi / 2), (1.55, 0)):
                bpy.ops.mesh.primitive_torus_add(major_radius=0.2, minor_radius=0.05, major_segments=64, minor_segments=24, location=(x + k, 0, 0), rotation=(math.pi / 2 + turn, 0, 0))
                ring = bpy.context.object
                ring.scale = (1.25, 0.85, 1)
                ring.data.shade_smooth()
                ring.data.materials.append(link)
    area((-6, -5, 7), (0, 0, 0), 6, 900, (0.7, 0.9, 1))
    area((5, 6, 3), (0, 0, 0), 8, 1500, (0.15, 0.95, 0.75))
    area((0, -3, -6), (0, 0, 0), 8, 260, (0.15, 0.45, 1))
    camera((-7.5, -12.5, 4.6), (0.15, 0, -0.05), 46, 21 / 9, 2.8, (-2, -0.6, 0))

elif which == "coin":
    sky((0.5, 0.72, 0.86, 1), (0.85, 0.95, 1, 1), strength=0.55)
    scene.render.film_transparent = True
    metal = material("metal", lambda t, e: principled(t, e, **{"Base Color": (0.62, 0.83, 0.95, 1), "Metallic": 1.0, "Roughness": 0.2}))
    picture = bpy.data.images.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), "logo.png"))

    def logo(tree, end):
        """The logo as enamel: light parts are higher and shine like metal, and blue parts glow."""
        p = principled(tree, end, Roughness=0.42, **{"Coat Weight": 0.12, "Coat Roughness": 0.1})
        image = node(tree, "TexImage", interpolation="Cubic")
        image.image = picture
        tree.links.new(node(tree, "UVMap", uv_map="uv").outputs[0], image.inputs[0])
        tree.links.new(image.outputs[0], p.inputs["Base Color"])
        tree.links.new(image.outputs[0], p.inputs["Emission Color"])
        p.inputs["Emission Strength"].default_value = 0.9
        gray = node(tree, "RGBToBW")
        tree.links.new(image.outputs[0], gray.inputs[0])
        metal_part = node(tree, "MapRange")
        metal_part.inputs[1].default_value, metal_part.inputs[2].default_value, metal_part.inputs[4].default_value = 0.2, 0.6, 0.55
        tree.links.new(gray.outputs[0], metal_part.inputs[0])
        tree.links.new(metal_part.outputs[0], p.inputs["Metallic"])
        bump = node(tree, "Bump", Strength=0.75, Distance=0.05)
        tree.links.new(gray.outputs[0], bump.inputs["Height"])
        tree.links.new(bump.outputs[0], p.inputs["Normal"])

    face = material("logo", logo)
    dark = material("dark", lambda t, e: principled(t, e, **{"Base Color": (0.008, 0.05, 0.12, 1), "Metallic": 0.6, "Roughness": 0.42}))

    def coin(place, turn, scale=1.0):
        holder = bpy.data.objects.new("coin", None)
        scene.collection.objects.link(holder)
        bpy.ops.mesh.primitive_cylinder_add(vertices=256, radius=1.86, depth=0.24)
        disc = bpy.context.object
        disc.data.materials.append(dark)
        parts = [disc]
        # The rim, with small teeth
        n, points, faces = 432, [], []
        for i in range(n):
            a = i / n * math.tau
            r = 2.06 + (0.022 if i % 4 < 2 else 0)
            for rr, z in ((1.8, 0.19), (r - 0.05, 0.19), (r, 0.14), (r, -0.14), (r - 0.05, -0.19), (1.8, -0.19)):
                points.append((rr * math.cos(a), rr * math.sin(a), z))
        for i in range(n):
            for k in range(6):
                faces.append((i * 6 + k, i * 6 + (k + 1) % 6, (i + 1) % n * 6 + (k + 1) % 6, (i + 1) % n * 6 + k))
        parts.append(mesh("rim", points, faces, metal))
        # The face: a disc with the logo. In the picture the ring has its middle at (624, 619) and a radius of 598, of 1254 pixels.
        n = 256
        ring = [(math.cos(i / n * math.tau), math.sin(i / n * math.tau)) for i in range(n)]
        disc = mesh("face", [(1.83 * a, 1.83 * b, 0.135) for a, b in ring], [tuple(range(n))], face)
        layer = disc.data.uv_layers.new(name="uv")
        for loop in disc.data.loops:
            a, b = ring[loop.vertex_index]
            layer.data[loop.index].uv = ((624 + 598 * a) / 1254, 1 - (619 - 598 * b) / 1254)
        parts.append(disc)
        for part in parts:
            part.parent = holder
        holder.location, holder.rotation_euler, holder.scale = place, turn, (scale,) * 3

    coin((0.35, 0, 0.25), (math.radians(80), math.radians(5), math.radians(-16)))
    coin((-1.55, 2.6, -0.1), (math.radians(82), math.radians(-12), math.radians(24)), 0.92)
    coin((-0.6, -1.5, -2.02), (math.radians(14), math.radians(4), 0.15), 0.85)
    for x, y, z, r, s in ((2.0, -0.7, -1.75, 0.7, 3), (-2.4, -0.4, -1.85, 0.6, 9), (1.05, -1.7, -2.0, 0.35, 12), (2.6, 0.9, -1.6, 0.9, 15)):
        berg((x, y, z), r, r * 1.1, clear_ice, s * 3.7)
    area((-5, -6, 7), (0, 0, 0), 5, 700, (1, 1, 1))
    area((6, -2, 2), (0, 0, 0), 4, 420, (0.4, 0.85, 1))
    area((2, 7, 5), (0, 0, 0), 5, 900, (0.6, 0.95, 1))
    camera((0, -11.5, 1.1), (0.05, 0, -0.35), 57, 1.06)

elif which in ("owl", "owltall"):
    sky((0.012, 0.055, 0.10, 1), (0.0015, 0.006, 0.02, 1), stars=9, strength=1.0)
    rock = material("rock", snow_rock)
    ridge_line(120, 17, rock, 5.3, across=420)
    ridge_line(70, 8, rock, 2.2, across=300, deep=34)
    bpy.ops.mesh.primitive_plane_add(size=900, location=(0, 300, -1.2))
    bpy.context.object.data.materials.append(material("water", water))

    def plumage(dark, tip):
        """White, with a dark bar near the end of some feathers, as snowy owls have."""
        def build(tree, end):
            p = principled(tree, end, Roughness=0.62, **{"Subsurface Weight": 0.25, "Subsurface Radius": (0.05, 0.07, 0.1), "Sheen Weight": 0.4})
            along = node(tree, "SeparateXYZ")
            tree.links.new(node(tree, "UVMap", uv_map="uv").outputs[0], along.inputs[0])
            bar = node(tree, "ValToRGB")
            e = bar.color_ramp.elements
            e[0].position, e[0].color, e[1].position, e[1].color = tip - 0.12, (0, 0, 0, 1), tip + 0.12, (0, 0, 0, 1)
            e.new(tip).color = (1, 1, 1, 1)
            tree.links.new(along.outputs[1], bar.inputs[0])
            some = node(tree, "MapRange")
            some.inputs[1].default_value, some.inputs[2].default_value = 1 - dark, 1 - dark + 0.12
            tree.links.new(node(tree, "ObjectInfo").outputs["Random"], some.inputs[0])
            much = node(tree, "Math", operation="MULTIPLY")
            tree.links.new(bar.outputs[0], much.inputs[0])
            tree.links.new(some.outputs[0], much.inputs[1])
            mix = node(tree, "Mix", data_type="RGBA")
            mix.inputs[6].default_value, mix.inputs[7].default_value = (0.95, 0.97, 1, 1), (0.02, 0.03, 0.05, 1)
            tree.links.new(much.outputs[0], mix.inputs[0])
            tree.links.new(mix.outputs[2], p.inputs["Base Color"])
            barbs = node(tree, "TexWave", Scale=9.0, Distortion=1.5)
            slant = node(tree, "Mapping")
            slant.inputs["Rotation"].default_value = (0, 0, 0.9)
            tree.links.new(node(tree, "UVMap", uv_map="uv").outputs[0], slant.inputs[0])
            tree.links.new(slant.outputs[0], barbs.inputs["Vector"])
            bump = node(tree, "Bump", Strength=0.35, Distance=0.01)
            tree.links.new(barbs.outputs[1], bump.inputs["Height"])
            tree.links.new(bump.outputs[0], p.inputs["Normal"])
        return build

    def feather(name, width, mat, curl=0.10, sharp=0.75):
        """One feather of length 1 along Y, with its outside to Z."""
        rows, across = 10, 5
        points, uvs, faces = [], [], []
        for j in range(rows):
            v = j / (rows - 1)
            half = width * (math.sin(math.pi * min(1, 0.12 + 0.88 * v) ** sharp) ** 0.7 if j < rows - 1 else 0.04)
            for i in range(across):
                u = i / (across - 1) * 2 - 1
                points.append((u * half, v - 0.10 * abs(u) * v, 0.05 * (1 - u * u) * width * 4 - curl * v * v))
                uvs.append((i / (across - 1), v))
        for j in range(rows - 1):
            for i in range(across - 1):
                a = j * across + i
                faces.append((a, a + 1, a + across + 1, a + across))
        data = bpy.data.meshes.new(name)
        data.from_pydata(points, [], faces)
        layer = data.uv_layers.new(name="uv")
        for loop in data.loops:
            layer.data[loop.index].uv = uvs[loop.vertex_index]
        data.materials.append(mat)
        data.shade_smooth()
        return data

    holder = bpy.data.objects.new("owl", None)
    scene.collection.objects.link(holder)

    def put(data, place, along, out_, size, lift=0.16, wide=1.0):
        out_ = Vector(out_).normalized()
        along = Vector(along)
        along = (along - out_ * along.dot(out_)).normalized()
        y = (along + out_ * lift).normalized()
        x = y.cross(out_).normalized()
        z = x.cross(y)
        ob = bpy.data.objects.new("feather", data)
        turn = Matrix((x, y, z)).transposed().to_4x4()
        ob.matrix_world = Matrix.Translation(place) @ turn @ Matrix.Diagonal((size * wide, size, size, 1))
        ob.parent = holder
        scene.collection.objects.link(ob)

    def cover(middle, radii, data, size, rows, low, high, skip=None, lift=0.16, jitter=0.10):
        """Rows of feathers over an egg, each over the one below it."""
        middle, radii = Vector(middle), Vector(radii)
        for r in range(rows):
            polar = low + (high - low) * r / (rows - 1) # from the bottom to the top
            ring = max(0.05, math.sin(polar)) * (radii.x + radii.y) / 2 * math.tau
            n = max(5, int(ring / (size * 0.30)))
            for k in range(n):
                a = (k + 0.5 * (r % 2) + random.uniform(-0.15, 0.15)) / n * math.tau
                unit = Vector((math.sin(polar) * math.sin(a), -math.sin(polar) * math.cos(a), -math.cos(polar)))
                place = Vector((unit.x * radii.x, unit.y * radii.y, unit.z * radii.z))
                if skip and skip(place + middle):
                    continue
                normal = Vector((unit.x / radii.x, unit.y / radii.y, unit.z / radii.z)).normalized()
                put(data, middle + place, Vector((random.uniform(-jitter, jitter), random.uniform(-jitter, jitter), -1)), normal, size * random.uniform(0.88, 1.12), lift)

    chest = feather("chest", 0.26, material("chest", plumage(0.42, 0.80)))
    down = feather("down", 0.30, material("down", plumage(0.0, 0.8)))
    crown = feather("crown", 0.24, material("crown", plumage(0.22, 0.75)))
    wing = feather("wing", 0.17, material("wing", plumage(0.75, 0.78)), curl=0.06)
    base = material("base", lambda t, e: principled(t, e, **{"Base Color": (0.6, 0.7, 0.8, 1), "Roughness": 0.9}))
    for place, radii in (((0, 0.1, 1.62), (0.92, 0.80, 1.55)), ((0, -0.06, 3.18), (0.80, 0.72, 0.70))):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, location=place)
        egg = bpy.context.object
        egg.scale = [r * 0.985 for r in radii]
        egg.data.materials.append(base)
        egg.data.shade_smooth()
        egg.parent = holder
    eyes = [Vector((side * 0.285, -0.60, 3.22)) for side in (1, -1)]
    cover((0, 0.1, 1.62), (0.92, 0.80, 1.55), chest, 0.42, 27, 0.35, 2.75)
    cover((0, -0.06, 3.18), (0.80, 0.72, 0.70), crown, 0.23, 24, 0.55, 3.10, skip=lambda p: p.y < -0.35 and min((p - e).length for e in eyes) < 0.33)
    # Wings, folded against the sides
    for side in (1, -1):
        for r in range(15):
            v = r / 14
            for k in range(8):
                u = k / 7
                a = 0.55 + 1.35 * u
                z = 0.62 + 1.75 * v - 0.25 * u
                swell = math.sin(min(1, 0.25 + v * 0.75) * math.pi) ** 0.5
                out_ = Vector((side * math.sin(a), -math.cos(a) * 0.9, 0.12))
                place = Vector((side * (0.30 + 0.76 * swell * math.sin(a)), 0.10 - 0.78 * swell * math.cos(a), z))
                put(wing, place, (side * -0.10, 0.22, -1), out_, (0.95 - 0.40 * v) * random.uniform(0.93, 1.07), 0.05)
    # The face: feathers that lie around each eye
    for eye, side in zip(eyes, (1, -1)):
        for r, (radius, size, lift) in enumerate(((0.36, 0.22, 0.25), (0.29, 0.22, 0.22), (0.22, 0.21, 0.20), (0.155, 0.20, 0.18))):
            n = 40 - 5 * r
            for k in range(n):
                a = (k + 0.5 * (r % 2)) / n * math.tau
                away = Vector((math.cos(a), 0, math.sin(a)))
                place = eye + away * radius * 0.9 + Vector((0, 0.02 - 0.06 * r + 0.55 * max(0, side * away.x) * radius, 0))
                if side * place.x < 0.01:
                    continue
                put(down, place, away, (side * 0.30 + 0.3 * away.x, -1, 0.25 * away.z), size * random.uniform(0.9, 1.1), lift)
        # Brows in a V, as in the logo
        for k in range(11):
            u = k / 10
            put(crown, (side * (0.03 + 0.44 * u), -0.84 + 0.20 * u, 3.24 + 0.24 * u), (side * 1.0, 0.25, 0.50), (side * 0.15, -1, 0.55), 0.26 + 0.26 * u, 0.10, 1.0)
        for radius, forward, mat, flat in ((0.165, 0.0, material("rim", lambda t, e: principled(t, e, **{"Base Color": (0.004, 0.006, 0.01, 1), "Roughness": 0.25})), 1.0),
                                     (0.146, 0.040, material("iris", iris), 1.0)):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=48, radius=radius, location=eye + Vector((0, -0.03 - forward, 0)))
            ob = bpy.context.object
            ob.rotation_euler = (math.pi / 2, 0, side * 0.12)
            ob.data.materials.append(mat)
            ob.data.shade_smooth()
            ob.parent = holder
    # The beak
    horn = material("horn", lambda t, e: principled(t, e, **{"Base Color": (0.01, 0.014, 0.02, 1), "Roughness": 0.22, "Coat Weight": 0.6}))
    rings, points, faces = 14, [], []
    for j in range(rings):
        v = j / (rings - 1)
        r = 0.098 * (1 - v) ** 0.55 + 0.002
        for k in range(20):
            a = k / 20 * math.tau
            points.append((r * 0.8 * math.cos(a), -0.86 - 0.17 * math.sin(v * 2.0) + r * 0.8 * math.sin(a), 3.13 - 0.27 * v ** 1.35))
    for j in range(rings - 1):
        for k in range(20):
            faces.append((j * 20 + k, j * 20 + (k + 1) % 20, (j + 1) * 20 + (k + 1) % 20, (j + 1) * 20 + k))
    mesh("beak", points, faces, horn, smooth=True).parent = holder
    for side in (1, -1): # feathers next to the beak
        for k in range(9):
            put(down, (side * 0.055, -0.80 - 0.012 * k, 3.26 - 0.028 * k), (side * 0.35, -0.1, -1), (side * 0.75, -1, 0.1), 0.20, 0.12)
        cover((side * 0.36, -0.28, 0.20), (0.27, 0.32, 0.30), down, 0.26, 9, 0.5, 2.6)
    holder.location, holder.rotation_euler, holder.scale = (3.3, 6.2, 0.35), (0, 0, math.radians(-24)), (1.12,) * 3
    # Its perch: a ridge of clear ice
    for x, y, z, r, h, s in ((3.3, 6.5, -0.95, 1.9, 1.45, 41), (5.2, 7.3, -1.2, 1.7, 1.9, 12), (1.5, 7.4, -1.3, 1.5, 1.3, 17), (4.5, 5.0, -1.3, 1.0, 1.05, 23), (7.3, 8.6, -1.3, 1.8, 2.7, 31), (2.2, 5.1, -1.35, 0.8, 0.9, 52)):
        berg((x, y, z), r, h, snow_ice if s % 2 else clear_ice, s * 7.3, 0.8)
    for x, y, r, h, s in ((-20, 52, 6, 5, 1), (24, 50, 7, 8, 2), (-6, 60, 4, 2.6, 4), (13, 34, 2.6, 2.6, 5)):
        berg((x, y, -1.2), r, h, snow_ice, s * 7.3)
    green, blue, violet = (0.05, 1, 0.5, 1), (0.03, 0.45, 1, 1), (0.25, 0.2, 1, 1)
    aurora(lambda u: (-190 + 400 * u, 200 + 26 * math.sin(u * 8 + 1) + 12 * math.sin(u * 21)), 24, 85, 5.0, (green, blue), 3.4)
    aurora(lambda u: (-150 + 330 * u, 235 + 34 * math.sin(u * 6) + 10 * math.sin(u * 29)), 44, 95, 3.6, ((0.03, 0.85, 0.8, 1), violet), 7.7)
    area((-3.5, -1, 6.5), (3.3, 6.2, 2.6), 2.5, 1250, (0.86, 0.94, 1))  # moon
    area((8.5, 10.5, 5.5), (3.3, 6.2, 2.6), 3, 2600, (0.25, 1, 0.75)) # aurora from behind
    area((-1.5, 11, 5), (3.3, 6.2, 3), 3, 700, (0.25, 0.6, 1))
    area((-90, 20, 60), (0, 110, 0), 40, 60000, (0.35, 0.75, 1))
    if which == "owl":
        camera((0.4, -4.4, 2.2), (0.75, 6.2, 2.45), 38, 16 / 9, 2.8, (3.0, 5.3, 3.6))
    else:
        camera((2.3, -5.2, 2.0), (3.15, 6.2, 4.6), 34, 10 / 17, 2.8, (3.0, 5.3, 3.6))

try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "HIP"
    prefs.get_devices()
    gpus = [d for d in prefs.devices if d.type == "HIP"]
    for d in prefs.devices:
        d.use = d.type == "HIP"
    if gpus and "cpu" not in out:
        cycles.device = "GPU"
except Exception as error:
    print("no GPU:", error)
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA" if scene.render.film_transparent else "RGB"
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
