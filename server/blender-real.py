#!/usr/bin/env python3
"""
Real Blender CLI Procedural 3D Model Synthesizer for Mist Isles.

Invoked headlessly by `server/blender.mjs`:
  blender -b --factory-startup --python-exit-code 1 --python server/blender-real.py -- --spec spec.json --out outDir

Capabilities:
  1. Synthesizes stylized low-poly architectural & fantasy models from multi-part JSON recipes
     using true Blender `bmesh` modeling, bevels, smooth shading, vertex-color ambient occlusion,
     grounded Z=0 alignment, automatic LOD1 (`<id>__lod1`) decimation, and official glTF 2.0 `.glb` export.
  2. Supports AST-sandboxed AI-authored `bpy_code` snippets (`bmesh` / `math` / `mathutils` / `random` ONLY)
     for bespoke landmarks that go beyond fixed part templates.
"""
import ast
import json
import math
import os
import random
import sys
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector


# --------------------------------------------------------------------------- CLI args

def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []
    spec_path = None
    out_dir = None
    i = 0
    while i < len(argv):
        if argv[i] == "--spec" and i + 1 < len(argv):
            spec_path = argv[i + 1]
            i += 2
        elif argv[i] == "--out" and i + 1 < len(argv):
            out_dir = argv[i + 1]
            i += 2
        else:
            i += 1
    if not spec_path or not out_dir:
        raise SystemExit("Usage: -- --spec <spec.json> --out <outDir>")
    return spec_path, out_dir


# --------------------------------------------------------------------------- AST sandbox for optional AI bpy_code

ALLOWED_MODULES = {"bpy", "bmesh", "math", "mathutils", "random"}
FORBIDDEN_NAMES = {
    "open", "eval", "exec", "compile", "__import__", "input", "breakpoint",
    "globals", "locals", "vars", "getattr", "setattr", "delattr",
    "os", "sys", "subprocess", "pathlib", "shutil", "socket", "urllib", "http", "ctypes",
}


def validate_bpy_code(code: str) -> None:
    """Strict AST whitelist check so AI-generated bmesh scripts cannot touch filesystem or network."""
    if not isinstance(code, str) or len(code) > 12000:
        raise ValueError("bpy_code exceeds size limit")
    tree = ast.parse(code, mode="exec")
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root not in ALLOWED_MODULES:
                    raise ValueError(f"Disallowed import: {alias.name}")
        elif isinstance(node, ast.ImportFrom):
            root = (node.module or "").split(".")[0]
            if root not in ALLOWED_MODULES:
                raise ValueError(f"Disallowed import-from: {node.module}")
        elif isinstance(node, ast.Name):
            if node.id in FORBIDDEN_NAMES or node.id.startswith("__"):
                raise ValueError(f"Disallowed identifier: {node.id}")
        elif isinstance(node, ast.Attribute):
            if node.attr.startswith("__") or node.attr in {"wm", "preferences", "app", "filepath"}:
                raise ValueError(f"Disallowed attribute access: {node.attr}")


# --------------------------------------------------------------------------- Color & Scene Helpers

def srgb_to_lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def parse_color(val, fallback=(0.72, 0.76, 0.70)):
    if isinstance(val, (list, tuple)) and len(val) >= 3:
        scale = 1.0 / 255.0 if max(val[:3]) > 1.01 else 1.0
        return tuple(srgb_to_lin(max(0.0, min(1.0, float(v) * scale))) for v in val[:3])
    if isinstance(val, str):
        s = val.strip().lstrip("#")
        if len(s) == 6:
            try:
                r = int(s[0:2], 16) / 255.0
                g = int(s[2:4], 16) / 255.0
                b = int(s[4:6], 16) / 255.0
                return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b))
            except ValueError:
                pass
    return tuple(srgb_to_lin(c) for c in fallback)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_vertex_color_material(name="Mist_VCol_Mat", roughness=0.78, emissive=False):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.25
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Color"
    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    if emissive and "Emission Color" in bsdf.inputs:
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 0.75
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def paint_bmesh(bm: bmesh.types.BMesh, color_lin, shade_top=1.10, shade_bot=0.72, glow=False):
    """Apply smooth height-based AO vertex color gradient to all loops in `bm`."""
    layer = bm.loops.layers.color.get("Color") or bm.loops.layers.color.new("Color")
    zs = [v.co.z for v in bm.verts]
    z0 = min(zs) if zs else 0.0
    z1 = max(zs) if zs else 1.0
    span = max(0.05, z1 - z0)
    for f in bm.faces:
        f.smooth = True
        for loop in f.loops:
            t = max(0.0, min(1.0, (loop.vert.co.z - z0) / span))
            ao = 1.0 if glow else (shade_bot + (shade_top - shade_bot) * (t ** 0.7))
            loop[layer] = (
                min(1.0, color_lin[0] * ao),
                min(1.0, color_lin[1] * ao),
                min(1.0, color_lin[2] * ao),
                1.0,
            )


def add_bm_to_obj(bm_acc: bmesh.types.BMesh, bm_part: bmesh.types.BMesh, mat4: Matrix):
    bmesh.ops.transform(bm_part, matrix=mat4, verts=bm_part.verts)
    tmp_mesh = bpy.data.meshes.new("_tmp_part")
    bm_part.to_mesh(tmp_mesh)
    bm_part.free()
    bm_acc.from_mesh(tmp_mesh)
    bpy.data.meshes.remove(tmp_mesh)


# --------------------------------------------------------------------------- True bmesh Part Builders (Z-up in Blender -> Y-up in glTF)

def bm_box(w, d, h, color, bevel=0.05):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0, 0, h * 0.5)) @ Matrix.Diagonal((w, d, h, 1.0)))
    if bevel > 0 and min(w, d, h) > bevel * 2.6:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect="EDGES")
    paint_bmesh(bm, color)
    return bm


def bm_cyl(r0, r1, h, segs, color, bevel=0.03):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=max(6, segs),
        radius1=r0, radius2=r1, depth=h, matrix=Matrix.Translation((0, 0, h * 0.5)),
    )
    if bevel > 0 and h > bevel * 3 and min(r0, r1) > bevel * 2:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect="EDGES")
    paint_bmesh(bm, color)
    return bm


def bm_sphere(rx, ry, rz, color, subdiv=2):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0, matrix=Matrix.Diagonal((rx, ry, rz, 1.0)))
    paint_bmesh(bm, color)
    return bm


def build_part_bmesh(part: dict, bm_acc: bmesh.types.BMesh):
    """Build high-craft stylized low-poly Blender bmesh geometry for one recipe part."""
    ptype = str(part.get("type", "box")).lower()
    at = part.get("at", [0, 0, 0])
    # Recipe coordinates are Y-up (x, y, z) -> Blender Z-up is (x, -z, y)
    bx, by, bz = float(at[0]), -float(at[2]), float(at[1])
    rot = part.get("rot", [0, 0, 0])
    base_xf = Matrix.Translation((bx, by, bz)) @ Euler((float(rot[0]), -float(rot[2]), float(rot[1])), "XYZ").to_matrix().to_4x4()

    c1 = parse_color(part.get("color"), (0.86, 0.84, 0.78))
    c2 = parse_color(part.get("color2"), (0.76, 0.34, 0.28))
    glow = bool(part.get("glow", False))

    def emit(sub_bm, local_xf=Matrix.Identity(4)):
        add_bm_to_obj(bm_acc, sub_bm, base_xf @ local_xf)

    if ptype in ("box", "wall", "plinth", "beam"):
        w = float(part.get("w", part.get("size", 2.0)))
        d = float(part.get("d", w))
        h = float(part.get("h", 1.5))
        emit(bm_box(w, d, h, c1, bevel=min(0.08, min(w, d, h) * 0.08)))

    elif ptype in ("cylinder", "pillar", "column", "barrel"):
        r0 = float(part.get("r0", part.get("r", 0.6)))
        r1 = float(part.get("r1", r0 * 0.92))
        h = float(part.get("h", 3.0))
        segs = int(part.get("sides", 10))
        emit(bm_cyl(r0, r1, h, segs, c1))

    elif ptype in ("cone", "spire", "roof"):
        r = float(part.get("r", 1.6))
        h = float(part.get("h", 2.4))
        segs = int(part.get("sides", 8))
        emit(bm_cyl(r, 0.03, h, segs, c1, bevel=0.0))

    elif ptype in ("dome", "sphere", "orb"):
        r = float(part.get("r", 1.0))
        emit(bm_sphere(r, r, r * float(part.get("scaleY", 1.0)), c1, subdiv=2), Matrix.Translation((0, 0, r)))

    elif ptype in ("torus", "ring"):
        R = float(part.get("r", 1.5))
        t = float(part.get("tube", 0.16))
        bm = bmesh.new()
        maj, mn = 24, 10
        verts = []
        for i in range(maj):
            u = (i / maj) * math.tau
            cu, su = math.cos(u), math.sin(u)
            ring = []
            for j in range(mn):
                v = (j / mn) * math.tau
                cv, sv = math.cos(v), math.sin(v)
                ring.append(bm.verts.new(((R + t * cv) * cu, (R + t * cv) * su, t * sv)))
            verts.append(ring)
        for i in range(maj):
            ni = (i + 1) % maj
            for j in range(mn):
                nj = (j + 1) % mn
                bm.faces.new((verts[i][j], verts[ni][j], verts[ni][nj], verts[i][nj]))
        paint_bmesh(bm, c1, glow=glow)
        emit(bm)

    elif ptype in ("house", "cottage"):
        w = float(part.get("w", 3.6))
        d = float(part.get("d", 3.0))
        h = float(part.get("h", 2.6))
        stone = parse_color("#9ea19b")
        wood = parse_color("#6c4a32")
        # Beveled stone plinth + plaster walls + pitched gable roof + chimney + timber frame + warm lit door
        emit(bm_box(w + 0.35, d + 0.35, 0.36, stone, bevel=0.06))
        emit(bm_box(w, d, h * 0.62, c1, bevel=0.05), Matrix.Translation((0, 0, 0.34)))
        # Pitched triangular prism roof with generous eaves overhang
        rw, rd, rh = w * 0.58, d * 0.58, h * 0.48
        bm_roof = bmesh.new()
        v0 = bm_roof.verts.new((-rw, -rd, 0))
        v1 = bm_roof.verts.new((rw, -rd, 0))
        v2 = bm_roof.verts.new((rw, rd, 0))
        v3 = bm_roof.verts.new((-rw, rd, 0))
        r0 = bm_roof.verts.new((0, -rd - 0.12, rh))
        r1 = bm_roof.verts.new((0, rd + 0.12, rh))
        bm_roof.faces.new((v0, v1, v2, v3))
        bm_roof.faces.new((v0, r0, r1, v3))
        bm_roof.faces.new((v1, v2, r1, r0))
        bm_roof.faces.new((v0, v1, r0))
        bm_roof.faces.new((v2, v3, r1))
        bmesh.ops.bevel(bm_roof, geom=list(bm_roof.edges), offset=0.05, segments=1, affect="EDGES")
        paint_bmesh(bm_roof, c2)
        emit(bm_roof, Matrix.Translation((0, 0, 0.32 + h * 0.60)))
        emit(bm_box(0.45, 0.45, h * 0.45, stone, bevel=0.04), Matrix.Translation((w * 0.25, -d * 0.18, h * 0.72)))
        emit(bm_box(0.76, 0.12, 1.32, wood, bevel=0.03), Matrix.Translation((0, -d * 0.5 - 0.02, 0.35)))
        # Glowing cozy window panes on front & side
        win_col = parse_color("#ffe79b")
        for sx in (-w * 0.28, w * 0.28):
            bm_w = bm_box(0.48, 0.08, 0.48, win_col, bevel=0.02)
            paint_bmesh(bm_w, win_col, glow=True)
            emit(bm_w, Matrix.Translation((sx, -d * 0.5 - 0.02, 0.92)))

    elif ptype in ("lighthouse", "tower"):
        r = float(part.get("r", 1.7))
        h = float(part.get("h", 9.0))
        stone = parse_color("#8b8e8a")
        emit(bm_cyl(r * 1.24, r * 1.12, 0.9, 12, stone, bevel=0.05))
        bands = 4
        band_h = (h * 0.72) / bands
        for i in range(bands):
            rb0 = r * (1.0 - i * 0.11)
            rb1 = r * (1.0 - (i + 1) * 0.11)
            emit(bm_cyl(rb0, rb1, band_h, 12, c1 if i % 2 == 0 else c2, bevel=0.03), Matrix.Translation((0, 0, 0.88 + i * band_h)))
        deck_z = 0.88 + h * 0.72
        emit(bm_cyl(r * 0.78, r * 0.86, 0.36, 12, stone, bevel=0.04), Matrix.Translation((0, 0, deck_z)))
        lan = bm_cyl(r * 0.52, r * 0.52, h * 0.14, 10, parse_color("#fff0a8"), bevel=0.02)
        paint_bmesh(lan, parse_color("#fff0a8"), glow=True)
        emit(lan, Matrix.Translation((0, 0, deck_z + 0.34)))
        emit(bm_cyl(r * 0.72, 0.05, h * 0.16, 10, c2, bevel=0.0), Matrix.Translation((0, 0, deck_z + 0.34 + h * 0.13)))

    elif ptype == "windmill":
        r = float(part.get("r", 1.8))
        h = float(part.get("h", 6.8))
        wood = parse_color("#7d5636")
        sail = parse_color("#f7f1e3")
        emit(bm_cyl(r * 1.1, r * 0.62, h * 0.78, 10, c1, bevel=0.04))
        emit(bm_cyl(r * 0.74, 0.06, h * 0.26, 10, c2, bevel=0.0), Matrix.Translation((0, 0, h * 0.76)))
        hub_z = h * 0.66
        hub_y = -r * 0.76
        emit(bm_cyl(0.24, 0.24, 0.5, 8, wood), Matrix.Translation((0, hub_y, hub_z)) @ Euler((math.pi / 2, 0, 0)).to_matrix().to_4x4())
        for k in range(4):
            ang = k * math.pi * 0.5 + 0.35
            xf = Matrix.Translation((0, hub_y - 0.18, hub_z)) @ Euler((0, ang, 0)).to_matrix().to_4x4()
            emit(bm_box(0.14, 0.12, r * 1.85, wood, bevel=0.02), xf)
            emit(bm_box(0.68, 0.05, r * 1.45, sail, bevel=0.01), xf @ Matrix.Translation((0.36, -0.02, r * 0.35)))

    elif ptype in ("torii", "shrine"):
        w = float(part.get("w", 4.4))
        h = float(part.get("h", 4.8))
        stone = parse_color("#686b6e")
        for sx in (-w * 0.34, w * 0.34):
            emit(bm_cyl(0.32, 0.26, 0.55, 8, stone), Matrix.Translation((sx, 0, 0)))
            emit(bm_cyl(0.22, 0.19, h * 0.88, 10, c1, bevel=0.02), Matrix.Translation((sx, 0, 0.48)))
        emit(bm_box(w * 0.92, 0.24, 0.28, c1, bevel=0.04), Matrix.Translation((0, 0, h * 0.72)))
        emit(bm_box(w * 1.16, 0.42, 0.34, c1, bevel=0.06), Matrix.Translation((0, 0, h * 0.90)))
        emit(bm_box(w * 1.24, 0.54, 0.20, c2, bevel=0.05), Matrix.Translation((0, 0, h * 0.98)))

    elif ptype == "pagoda":
        r = float(part.get("r", 2.6))
        h = float(part.get("h", 8.4))
        tiers = 3
        cur_z = 0.0
        for t in range(tiers):
            s = 1.0 - t * 0.20
            th = (h * 0.78) / tiers
            emit(bm_box(r * 1.45 * s, r * 1.45 * s, th * 0.72, c1, bevel=0.05), Matrix.Translation((0, 0, cur_z)))
            emit(bm_cyl(r * 1.38 * s, r * 0.35 * s, th * 0.45, 4, c2, bevel=0.03), Matrix.Translation((0, 0, cur_z + th * 0.68)) @ Euler((0, 0, math.pi / 4)).to_matrix().to_4x4())
            cur_z += th * 0.96
        emit(bm_cyl(0.14, 0.03, h * 0.24, 8, parse_color("#e6c465"), bevel=0.0), Matrix.Translation((0, 0, cur_z)))

    elif ptype == "castle":
        r = float(part.get("r", 3.4))
        h = float(part.get("h", 9.6))
        is_rainbow = bool(part.get("rainbow", False))
        wall_col = parse_color("#fff8f2") if is_rainbow else c1
        trim_col = parse_color("#f2e6ff") if is_rainbow else parse_color("#b8b5ad")
        plinth_col = parse_color("#e6dff0") if is_rainbow else parse_color("#8e918d")
        gold_col = parse_color("#ffd966")
        door_col = parse_color("#8f55d6") if is_rainbow else parse_color("#5c3a24")
        win_cols = [parse_color("#fff2a6"), parse_color("#ff9ec7"), parse_color("#7ee8ff")] if is_rainbow else [parse_color("#ffe79b")]
        turret_roofs = (
            [parse_color("#ff6b8b"), parse_color("#ffa94d"), parse_color("#4fd9a8"), parse_color("#58b8ff")]
            if is_rainbow else [c2, c2, c2, c2]
        )
        main_roof = parse_color("#a87cff") if is_rainbow else c2
        gate_roof = parse_color("#ffd84d") if is_rainbow else c2
        band_cols = ["#ff6b8b", "#ffa94d", "#ffe066", "#58e0a8", "#5cc8ff", "#a87cff"]

        # 1. Stepped foundation terrace + grand front entry steps (-Y is front in Blender -> +Z in glTF)
        emit(bm_box(r * 2.55, r * 2.55, 0.55, plinth_col, bevel=0.08))
        emit(bm_box(r * 0.92, 0.95, 0.28, plinth_col, bevel=0.04), Matrix.Translation((0, -r * 1.48, 0.0)))
        emit(bm_box(r * 0.78, 0.55, 0.52, plinth_col, bevel=0.04), Matrix.Translation((0, -r * 1.28, 0.0)))

        # 2. Outer curtain walls + colorful rainbow cornice trim + battlements (merlons)
        wall_z = 0.52
        wall_h = h * 0.36
        cw = r * 2.05
        emit(bm_box(cw, cw, wall_h, wall_col, bevel=0.07), Matrix.Translation((0, 0, wall_z)))
        emit(bm_box(cw + 0.16, cw + 0.16, 0.24, trim_col, bevel=0.04), Matrix.Translation((0, 0, wall_z + wall_h - 0.12)))
        parapet_z = wall_z + wall_h + 0.08
        merlon_n = 5
        for side_i in range(4):
            for mi in range(merlon_n):
                u = ((mi + 0.5) / merlon_n - 0.5) * (cw - 0.7)
                mcol = parse_color(band_cols[(mi + side_i) % len(band_cols)]) if is_rainbow else wall_col
                if side_i == 0:
                    pos = (u, -cw * 0.48, parapet_z)
                elif side_i == 1:
                    pos = (u, cw * 0.48, parapet_z)
                elif side_i == 2:
                    pos = (-cw * 0.48, u, parapet_z)
                else:
                    pos = (cw * 0.48, u, parapet_z)
                emit(bm_box(0.46, 0.38, 0.52, mcol, bevel=0.04), Matrix.Translation(pos))

        # 3. Grand front gatehouse: twin pilasters + arched doorway + decorative golden/rainbow crown
        gh_y = -cw * 0.52
        emit(bm_box(r * 0.96, 0.72, wall_h * 1.28, wall_col, bevel=0.06), Matrix.Translation((0, gh_y, wall_z)))
        emit(bm_box(r * 0.52, 0.22, wall_h * 0.68, door_col, bevel=0.04), Matrix.Translation((0, gh_y - 0.30, wall_z + 0.02)))
        emit(bm_cyl(r * 0.26, r * 0.26, 0.22, 12, door_col, bevel=0.0), Matrix.Translation((0, gh_y - 0.30, wall_z + wall_h * 0.68)) @ Euler((math.pi / 2, 0, 0)).to_matrix().to_4x4())
        # Rainbow arch rim framing the portal
        if is_rainbow:
            for bi, bhex in enumerate(band_cols):
                br = r * 0.32 + bi * 0.075
                for ai in range(7):
                    ang = ((ai + 0.5) / 7.0) * math.pi
                    ax = math.cos(ang) * br
                    az = wall_z + wall_h * 0.64 + math.sin(ang) * br * 0.92
                    bm_dot = bm_box(0.18, 0.14, 0.12, parse_color(bhex), bevel=0.02)
                    paint_bmesh(bm_dot, parse_color(bhex), glow=True)
                    emit(bm_dot, Matrix.Translation((ax, gh_y - 0.38, az)) @ Euler((0, -(ang - math.pi * 0.5), 0)).to_matrix().to_4x4())
        else:
            emit(bm_box(r * 0.68, 0.18, 0.22, gold_col, bevel=0.03), Matrix.Translation((0, gh_y - 0.36, wall_z + wall_h * 0.86)))
        # Gatehouse twin mini-turrets + pitched crest
        emit(bm_cyl(r * 0.42, 0.05, h * 0.22, 6, gate_roof, bevel=0.0), Matrix.Translation((0, gh_y, wall_z + wall_h * 1.26)))

        # 4. Central grand keep (2 stepped stories + warm glowing stained-glass windows + tall spire + pennant)
        keep_z = wall_z + wall_h * 0.72
        keep_w = r * 1.18
        keep_h = h * 0.44
        emit(bm_box(keep_w, keep_w, keep_h, wall_col, bevel=0.07), Matrix.Translation((0, 0.12 * r, keep_z)))
        emit(bm_box(keep_w + 0.22, keep_w + 0.22, 0.28, trim_col, bevel=0.04), Matrix.Translation((0, 0.12 * r, keep_z + keep_h - 0.14)))
        # Glowing arched windows on all 4 sides of the central keep
        for wi, (wx, wy, wrot) in enumerate([
            (0, 0.12 * r - keep_w * 0.5 - 0.03, 0.0),
            (0, 0.12 * r + keep_w * 0.5 + 0.03, 0.0),
            (-keep_w * 0.5 - 0.03, 0.12 * r, math.pi / 2),
            (keep_w * 0.5 + 0.03, 0.12 * r, math.pi / 2),
        ]):
            wc = win_cols[wi % len(win_cols)]
            for sx in (-keep_w * 0.24, keep_w * 0.24):
                dx = sx * math.cos(wrot)
                dy = sx * math.sin(wrot)
                bm_w = bm_box(0.42, 0.12, 0.92, wc, bevel=0.02)
                paint_bmesh(bm_w, wc, glow=True)
                emit(bm_w, Matrix.Translation((wx + dx, wy + dy, keep_z + keep_h * 0.42)) @ Euler((0, 0, wrot)).to_matrix().to_4x4())
        # Upper central belfry + tall conical spire + golden finial + pennant flag
        belfry_z = keep_z + keep_h + 0.06
        emit(bm_cyl(r * 0.56, r * 0.52, h * 0.16, 10, wall_col, bevel=0.03), Matrix.Translation((0, 0.12 * r, belfry_z)))
        spire_z = belfry_z + h * 0.15
        spire_h = h * 0.34
        emit(bm_cyl(r * 0.72, 0.04, spire_h, 10, main_roof, bevel=0.0), Matrix.Translation((0, 0.12 * r, spire_z)))
        emit(bm_cyl(0.05, 0.03, 1.05, 6, gold_col, bevel=0.0), Matrix.Translation((0, 0.12 * r, spire_z + spire_h - 0.08)))
        emit(bm_box(0.85, 0.06, 0.42, parse_color("#ff6b8b") if is_rainbow else gold_col, bevel=0.01), Matrix.Translation((0.44, 0.12 * r, spire_z + spire_h + 0.62)))

        # 5. Four corner cylindrical turrets with corbel balconies, individual colored roofs & flags
        corners = [(-1, -1), (1, -1), (-1, 1), (1, 1)]
        for idx, (cx_s, cy_s) in enumerate(corners):
            tx = cx_s * r * 1.04
            ty = cy_s * r * 1.04
            th = h * (0.58 if cy_s < 0 else 0.64)
            tr = r * 0.36
            t_roof = turret_roofs[idx]
            emit(bm_cyl(tr * 1.06, tr * 0.96, th, 12, wall_col, bevel=0.03), Matrix.Translation((tx, ty, wall_z)))
            # Corbel balcony collar
            emit(bm_cyl(tr * 1.20, tr * 1.26, 0.34, 12, trim_col, bevel=0.03), Matrix.Translation((tx, ty, wall_z + th - 0.16)))
            # Glowing turret window facing outward
            wc = win_cols[(idx + 1) % len(win_cols)]
            bm_tw = bm_box(0.28, 0.14, 0.62, wc, bevel=0.02)
            paint_bmesh(bm_tw, wc, glow=True)
            emit(bm_tw, Matrix.Translation((tx + cx_s * tr * 0.75, ty + cy_s * tr * 0.75, wall_z + th * 0.60)) @ Euler((0, 0, math.atan2(cy_s, cx_s) + math.pi / 2)).to_matrix().to_4x4())
            # Conical roof + finial + mini pennant
            roof_z = wall_z + th + 0.14
            roof_h = h * 0.26
            emit(bm_cyl(tr * 1.42, 0.04, roof_h, 12, t_roof, bevel=0.0), Matrix.Translation((tx, ty, roof_z)))
            emit(bm_cyl(0.04, 0.02, 0.72, 6, gold_col, bevel=0.0), Matrix.Translation((tx, ty, roof_z + roof_h - 0.05)))
            emit(bm_box(0.56, 0.05, 0.28, t_roof, bevel=0.01), Matrix.Translation((tx + 0.28, ty, roof_z + roof_h + 0.42)))

    elif ptype == "lantern":
        h = float(part.get("h", 2.2))
        emit(bm_cyl(0.42, 0.32, h * 0.16, 6, c1))
        emit(bm_cyl(0.16, 0.14, h * 0.46, 6, c1), Matrix.Translation((0, 0, h * 0.15)))
        bulb = bm_cyl(0.26, 0.26, h * 0.24, 6, c2)
        paint_bmesh(bulb, c2, glow=True)
        emit(bulb, Matrix.Translation((0, 0, h * 0.60)))
        emit(bm_cyl(0.56, 0.08, h * 0.20, 6, c1, bevel=0.02), Matrix.Translation((0, 0, h * 0.82)))

    elif ptype in ("bridge", "arch"):
        span = float(part.get("span", 6.0))
        h = float(part.get("h", 2.4))
        thick = float(part.get("thick", 0.72))
        segs = 12
        for i in range(segs):
            t0 = (i / segs) * math.pi
            t1 = ((i + 1) / segs) * math.pi
            tm = 0.5 * (t0 + t1)
            x = -math.cos(tm) * (span * 0.5)
            z = math.sin(tm) * h
            ang = math.atan2(math.cos(tm) * h, math.sin(tm) * span * 0.5)
            seg_len = (math.pi * span * 0.5) / segs * 1.15
            emit(bm_box(seg_len, thick * 2.2, thick * 0.55, c1, bevel=0.05), Matrix.Translation((x, 0, z)) @ Euler((0, -ang, 0)).to_matrix().to_4x4())

    elif ptype in ("ship", "boat"):
        w = float(part.get("w", 6.2))
        h = float(part.get("h", 5.2))
        emit(bm_sphere(w * 0.52, w * 0.24, h * 0.22, c1, subdiv=2), Matrix.Translation((0, 0, h * 0.16)))
        emit(bm_cyl(0.11, 0.07, h * 0.88, 8, c1), Matrix.Translation((0, 0, h * 0.20)))
        emit(bm_box(w * 0.52, 0.08, h * 0.42, c2, bevel=0.02), Matrix.Translation((0, -0.14, h * 0.44)))

    elif ptype in ("crystal", "prism"):
        r = float(part.get("r", 0.65))
        h = float(part.get("h", 4.5))
        count = int(part.get("count", 5))
        rainbow_cols = ["#ff6884", "#ffb25c", "#fff06e", "#6ef0b4", "#6ad8ff", "#b88cff"]
        for i in range(count):
            ang = (i / max(1, count)) * math.tau
            sc = 1.0 if i == 0 else (0.55 + (i % 3) * 0.14)
            col = parse_color(rainbow_cols[i % len(rainbow_cols)]) if ptype == "prism" else c1
            bm = bm_cyl(r * sc, 0.03, h * sc, 6, col, bevel=0.0)
            paint_bmesh(bm, col, glow=True)
            off_r = 0.0 if i == 0 else r * 0.72
            tilt = 0.0 if i == 0 else 0.34
            emit(bm, Matrix.Translation((math.cos(ang) * off_r, math.sin(ang) * off_r, 0)) @ Euler((math.sin(ang) * tilt, -math.cos(ang) * tilt, 0)).to_matrix().to_4x4())

    elif ptype in ("rainbow", "rainbow_arch"):
        span = float(part.get("span", 22.0))
        h = float(part.get("h", 11.0))
        thick = float(part.get("thick", 0.46))
        bands = ["#ff5b7f", "#ff9e4a", "#ffe666", "#5de8a5", "#5cd4ff", "#a57cff"]
        segs = 28
        tube_sides = 6
        for bi, bhex in enumerate(bands):
            bc = parse_color(bhex)
            rad_off = (bi - (len(bands) - 1) * 0.5) * thick * 0.96
            rx = span * 0.5 + rad_off
            rz = h + rad_off
            tr = thick * 0.48
            bm = bmesh.new()
            rings = []
            for i in range(segs + 1):
                tm = (i / segs) * math.pi
                cx = -math.cos(tm) * rx
                cz = math.sin(tm) * rz
                # Unit normal pointing radially outward in X-Z plane
                nx = -math.cos(tm)
                nz = math.sin(tm)
                ring = []
                for j in range(tube_sides):
                    va = (j / tube_sides) * math.tau
                    ca, sa = math.cos(va) * tr, math.sin(va) * tr
                    ring.append(bm.verts.new((cx + nx * ca, sa, cz + nz * ca)))
                rings.append(ring)
            for i in range(segs):
                for j in range(tube_sides):
                    jn = (j + 1) % tube_sides
                    bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(rings[-1])
            paint_bmesh(bm, bc, glow=True)
            emit(bm)

    elif ptype == "statue":
        h = float(part.get("h", 5.0))
        emit(bm_box(2.2, 2.2, h * 0.22, c1, bevel=0.08))
        emit(bm_cyl(0.68, 0.52, h * 0.45, 8, c1, bevel=0.04), Matrix.Translation((0, 0, h * 0.20)))
        emit(bm_sphere(0.55, 0.55, 0.62, c1, subdiv=2), Matrix.Translation((0, 0, h * 0.78)))

    else:
        # Organic sculpted fallback (never raw harsh cubes)
        r = float(part.get("r", 1.2))
        h = float(part.get("h", 2.0))
        emit(bm_sphere(r, r, h * 0.55, c1, subdiv=2), Matrix.Translation((0, 0, h * 0.5)))


def build_model_entry(spec_item: dict, out_dir: str) -> dict:
    mid = "".join(ch if (ch.isalnum() or ch == "_") else "_" for ch in str(spec_item.get("id", "ai_model"))).lower()
    label = str(spec_item.get("name", mid))
    kind = str(spec_item.get("kind", "landmark"))
    target_h = float(spec_item.get("target_height", 0) or 0)

    clear_scene()
    bm_acc = bmesh.new()

    # Optional AI-authored sandboxed bmesh Python script (executed ONLY in real Blender CLI!)
    bpy_code = spec_item.get("bpy_code")
    used_bpy_code = False
    if isinstance(bpy_code, str) and bpy_code.strip():
        try:
            validate_bpy_code(bpy_code)
            sandbox = {
                "__builtins__": {
                    "range": range, "len": len, "min": min, "max": max, "abs": abs,
                    "float": float, "int": int, "round": round, "enumerate": enumerate, "zip": zip,
                },
                "bpy": bpy, "bmesh": bmesh, "math": math,
                "Vector": Vector, "Matrix": Matrix, "Euler": Euler, "random": random,
                "bm": bm_acc, "paint_bmesh": paint_bmesh, "parse_color": parse_color,
            }
            exec(compile(bpy_code, "<ai_bpy_code>", "exec"), sandbox, sandbox)
            if len(bm_acc.verts) >= 12:
                used_bpy_code = True
                print(f"[blender-real] executed sandboxed bpy_code for {mid} ({len(bm_acc.verts)} verts)")
        except Exception as exc:
            print(f"[blender-real] bpy_code rejected/failed for {mid}, falling back to parts: {exc}")
            bm_acc.clear()

    if not used_bpy_code:
        for part in spec_item.get("parts", []):
            build_part_bmesh(part, bm_acc)

    if len(bm_acc.verts) < 3:
        bm_acc.free()
        bm_acc = bm_sphere(1.0, 1.0, 1.0, parse_color("#90b8a8"))

    # Normalize grounding (min Z = 0, centered XY) & optional target height scaling
    xs = [v.co.x for v in bm_acc.verts]
    ys = [v.co.y for v in bm_acc.verts]
    zs = [v.co.z for v in bm_acc.verts]
    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    z0 = min(zs)
    cur_h = max(0.2, max(zs) - z0)
    scale = (target_h / cur_h) if target_h > 0.3 else 1.0
    bmesh.ops.transform(
        bm_acc,
        matrix=Matrix.Diagonal((scale, scale, scale, 1.0)) @ Matrix.Translation((-cx, -cy, -z0)),
        verts=bm_acc.verts,
    )

    xs = [v.co.x for v in bm_acc.verts]
    ys = [v.co.y for v in bm_acc.verts]
    zs = [v.co.z for v in bm_acc.verts]
    size_x = max(0.2, max(xs) - min(xs))
    size_y = max(0.2, max(ys) - min(ys))
    size_z = max(0.2, max(zs) - min(zs))

    mesh0 = bpy.data.meshes.new(mid)
    bm_acc.to_mesh(mesh0)
    bm_acc.free()

    mat = make_vertex_color_material(f"M_{mid}", roughness=0.76, emissive=any(p.get("glow") for p in spec_item.get("parts", [])))
    mesh0.materials.append(mat)

    obj0 = bpy.data.objects.new(mid, mesh0)
    bpy.context.scene.collection.objects.link(obj0)

    # Create genuine decimated LOD1 node matching assets.ts convention (`<id>__lod1`)
    mesh1 = mesh0.copy()
    mesh1.name = f"{mid}__lod1"
    obj1 = bpy.data.objects.new(f"{mid}__lod1", mesh1)
    bpy.context.scene.collection.objects.link(obj1)
    dec = obj1.modifiers.new("LOD1_Decimate", "DECIMATE")
    dec.ratio = 0.42
    bpy.context.view_layer.objects.active = obj1
    bpy.ops.object.modifier_apply(modifier=dec.name)

    glb_path = os.path.join(out_dir, f"{mid}.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_attributes=True,
    )

    col_r = round(max(0.35, min(size_x, size_y) * 0.42), 3)
    return {
        "id": mid,
        "label": label,
        "kind": kind,
        "source": "blender",
        "engine": "blender-cli",
        "bpyCodeUsed": used_bpy_code,
        "url": f"/generated/{mid}.glb",
        "size": [round(size_x, 3), round(size_z, 3), round(size_y, 3)],
        "scale": [0.94, 1.08],
        "sink": 0.08,
        "collide": {"r": col_r, "top": round(size_z, 3)},
        "material": {"roughness": 0.76, "metalness": 0.04},
        "lod": {"lod0": len(mesh0.polygons), "lod1": len(mesh1.polygons)},
    }


def main():
    spec_path, out_dir = parse_args()
    os.makedirs(out_dir, exist_ok=True)
    with open(spec_path, "r", encoding="utf-8") as f:
        spec = json.load(f)

    catalog_path = os.path.join(out_dir, "models.json")
    catalog = {"models": {}}
    if os.path.exists(catalog_path):
        try:
            with open(catalog_path, "r", encoding="utf-8") as f:
                catalog = json.load(f)
        except Exception:
            catalog = {"models": {}}
    if "models" not in catalog or not isinstance(catalog["models"], dict):
        catalog["models"] = {}

    for item in spec.get("models", []):
        entry = build_model_entry(item, out_dir)
        catalog["models"][entry["id"]] = entry
        print(f"[blender-real] built {entry['id']}.glb (LOD0={entry['lod']['lod0']}f, LOD1={entry['lod']['lod1']}f)")

    with open(catalog_path, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
