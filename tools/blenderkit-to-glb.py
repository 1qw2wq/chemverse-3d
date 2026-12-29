#!/usr/bin/env python3
"""
ChemVerse 3D — Headless Blender Asset Converter (BlenderKit / .blend / .fbx / .obj -> Draco .glb)

Usage:
  blender --background --python tools/blenderkit-to-glb.py -- \
    --input path/to/asset.blend \
    --output public/models/asset.glb \
    --target-height 0.12 \
    --max-tris 15000 \
    --bake-size 1024 \
    --draco-level 6

Features:
- Loads .blend, .fbx, .obj, or .glb/.gltf assets headlessly
- Applies transforms, joins meshes cleanly (optional --no-join)
- Normalizes scale to real-world lab metric height (meters)
- Shifts origin to bottom-center (Y-up after glTF export, Z=0 floor in Blender)
- Decimates meshes exceeding --max-tris (default 15,000 triangles)
- Bakes procedural Principled BSDF materials to BaseColor / Roughness / Metallic / Normal PBR maps when requested
- Exports glTF 2.0 binary (.glb) with Draco compression enabled
"""

from __future__ import annotations

import argparse
import math
import os
import sys
from pathlib import Path
from typing import List, Optional, Tuple

try:
    import bpy  # type: ignore
    from mathutils import Vector  # type: ignore
except ImportError:
    bpy = None  # Allows syntax checks (py_compile) outside Blender
    Vector = None


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    if argv is None:
        raw = sys.argv
        if "--" in raw:
            argv = raw[raw.index("--") + 1 :]
        else:
            argv = []

    parser = argparse.ArgumentParser(
        description="Convert Blender/3D lab assets to normalized, Draco-compressed GLB files."
    )
    parser.add_argument("--input", "-i", required=True, help="Input file (.blend, .fbx, .obj, .glb, .gltf)")
    parser.add_argument("--output", "-o", required=True, help="Output .glb path")
    parser.add_argument(
        "--target-height",
        type=float,
        default=0.12,
        help="Target real-world height in meters (default: 0.12m = 12cm)",
    )
    parser.add_argument(
        "--max-tris",
        type=int,
        default=15000,
        help="Maximum total triangle budget after decimation (default: 15000)",
    )
    parser.add_argument(
        "--bake-size",
        type=int,
        default=1024,
        help="Square texture resolution for procedural PBR baking (default: 1024)",
    )
    parser.add_argument(
        "--bake-pbr",
        action="store_true",
        help="Bake procedural Cycles PBR maps (Diffuse, Roughness, Normal) before export",
    )
    parser.add_argument(
        "--no-join",
        action="store_true",
        help="Keep separate mesh objects instead of joining into a single mesh",
    )
    parser.add_argument(
        "--draco-level",
        type=int,
        default=6,
        help="Draco compression level 0..10 (default: 6)",
    )
    parser.add_argument(
        "--keep-empty-check",
        action="store_true",
        help="Skip removing non-mesh helper objects",
    )
    return parser.parse_args(argv)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_asset(input_path: Path) -> None:
    ext = input_path.suffix.lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(input_path))
    elif ext == ".fbx":
        clear_scene()
        bpy.ops.import_scene.fbx(filepath=str(input_path))
    elif ext == ".obj":
        clear_scene()
        if hasattr(bpy.ops.wm, "obj_import"):
            bpy.ops.wm.obj_import(filepath=str(input_path))
        else:
            bpy.ops.import_scene.obj(filepath=str(input_path))
    elif ext in {".glb", ".gltf"}:
        clear_scene()
        bpy.ops.import_scene.gltf(filepath=str(input_path))
    else:
        raise ValueError(f"Unsupported input extension: {ext}")


def get_mesh_objects() -> List["bpy.types.Object"]:
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and obj.data is not None]


def remove_non_mesh_objects() -> None:
    to_remove = [obj for obj in list(bpy.context.scene.objects) if obj.type in {"LIGHT", "CAMERA", "SPEAKER"}]
    for obj in to_remove:
        bpy.data.objects.remove(obj, do_unlink=True)


def select_only(objects: List["bpy.types.Object"]) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    if objects:
        bpy.context.view_layer.objects.active = objects[0]


def apply_modifiers_and_transforms(meshes: List["bpy.types.Object"]) -> None:
    select_only(meshes)
    for obj in meshes:
        bpy.context.view_layer.objects.active = obj
        for mod in list(obj.modifiers):
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except RuntimeError:
                pass
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def compute_world_bounds(meshes: List["bpy.types.Object"]) -> Tuple["Vector", "Vector"]:
    min_v = Vector((math.inf, math.inf, math.inf))
    max_v = Vector((-math.inf, -math.inf, -math.inf))
    for obj in meshes:
        for corner in obj.bound_box:
            world_pt = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, world_pt.x)
            min_v.y = min(min_v.y, world_pt.y)
            min_v.z = min(min_v.z, world_pt.z)
            max_v.x = max(max_v.x, world_pt.x)
            max_v.y = max(max_v.y, world_pt.y)
            max_v.z = max(max_v.z, world_pt.z)
    return min_v, max_v


def normalize_scale_and_origin(meshes: List["bpy.types.Object"], target_height: float) -> None:
    if not meshes:
        raise RuntimeError("No mesh objects found to normalize.")

    min_v, max_v = compute_world_bounds(meshes)
    size = max_v - min_v
    height_z = max(size.z, 1e-6)
    scale_factor = target_height / height_z

    center_x = (min_v.x + max_v.x) * 0.5
    center_y = (min_v.y + max_v.y) * 0.5
    bottom_z = min_v.z

    for obj in meshes:
        obj.location.x = (obj.location.x - center_x) * scale_factor
        obj.location.y = (obj.location.y - center_y) * scale_factor
        obj.location.z = (obj.location.z - bottom_z) * scale_factor
        obj.scale.x *= scale_factor
        obj.scale.y *= scale_factor
        obj.scale.z *= scale_factor

    select_only(meshes)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Set every object origin to world origin (0, 0, 0) = bottom center
    bpy.context.scene.cursor.location = (0.0, 0.0, 0.0)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")


def count_triangles(meshes: List["bpy.types.Object"]) -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in meshes:
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        eval_obj.to_mesh_clear()
    return total


def decimate_to_budget(meshes: List["bpy.types.Object"], max_tris: int) -> Tuple[int, int]:
    before = count_triangles(meshes)
    if before <= max_tris or before == 0:
        return before, before

    ratio = max(0.05, min(1.0, (max_tris * 0.96) / before))
    for obj in meshes:
        bpy.context.view_layer.objects.active = obj
        mod = obj.modifiers.new(name="ChemVerseDecimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)

    after = count_triangles(meshes)
    return before, after


def ensure_uvs(meshes: List["bpy.types.Object"]) -> None:
    for obj in meshes:
        if len(obj.data.uv_layers) == 0:
            select_only([obj])
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.02)
            bpy.ops.object.mode_set(mode="OBJECT")


def bake_pbr_maps(obj: "bpy.types.Object", bake_size: int, temp_dir: Path) -> None:
    """Bakes procedural shader outputs into BaseColor / Roughness / Normal PNG textures."""
    temp_dir.mkdir(parents=True, exist_ok=True)
    ensure_uvs([obj])

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False

    if not obj.data.materials:
        mat = bpy.data.materials.new(name=f"{obj.name}_PBR")
        mat.use_nodes = True
        obj.data.materials.append(mat)

    mat = obj.data.materials[0]
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    def bake_channel(label: str, bake_type: str, colorspace: str, pass_filter=None) -> "bpy.types.Image":
        img = bpy.data.images.new(name=f"{obj.name}_{label}", width=bake_size, height=bake_size, alpha=False)
        img.colorspace_settings.name = colorspace
        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.image = img
        for n in nt.nodes:
            n.select = False
        tex_node.select = True
        nt.nodes.active = tex_node

        select_only([obj])
        kwargs = {"type": bake_type, "margin": 8, "use_clear": True}
        if pass_filter is not None:
            kwargs["pass_filter"] = pass_filter
        bpy.ops.object.bake(**kwargs)

        out_path = temp_dir / f"{obj.name}_{label}.png"
        img.filepath_raw = str(out_path)
        img.file_format = "PNG"
        img.save()
        nt.nodes.remove(tex_node)
        return img

    albedo_img = bake_channel("basecolor", "DIFFUSE", "sRGB", pass_filter={"COLOR"})
    rough_img = bake_channel("roughness", "ROUGHNESS", "Non-Color")
    normal_img = bake_channel("normal", "NORMAL", "Non-Color")

    # Rebuild clean glTF-compatible Principled BSDF graph
    nt.nodes.clear()
    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    new_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(new_bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    albedo_tex = nt.nodes.new("ShaderNodeTexImage")
    albedo_tex.image = albedo_img
    nt.links.new(albedo_tex.outputs["Color"], new_bsdf.inputs["Base Color"])

    rough_tex = nt.nodes.new("ShaderNodeTexImage")
    rough_tex.image = rough_img
    nt.links.new(rough_tex.outputs["Color"], new_bsdf.inputs["Roughness"])

    normal_tex = nt.nodes.new("ShaderNodeTexImage")
    normal_tex.image = normal_img
    normal_map = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(normal_tex.outputs["Color"], normal_map.inputs["Color"])
    nt.links.new(normal_map.outputs["Normal"], new_bsdf.inputs["Normal"])


def export_glb(output_path: Path, draco_level: int) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(output_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=max(0, min(10, draco_level)),
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )


def main() -> int:
    args = parse_args()
    if bpy is None:
        print("Error: This script must be run inside Blender:", file=sys.stderr)
        print("  blender --background --python tools/blenderkit-to-glb.py -- --input in.blend --output out.glb", file=sys.stderr)
        return 1

    input_path = Path(args.input).resolve()
    output_path = Path(args.output).resolve()
    if not input_path.exists():
        print(f"Error: Input file not found: {input_path}", file=sys.stderr)
        return 1

    print(f"[chemverse] Importing {input_path} ...")
    import_asset(input_path)

    if not args.keep_empty_check:
        remove_non_mesh_objects()

    meshes = get_mesh_objects()
    if not meshes:
        print("Error: No mesh objects present in input file.", file=sys.stderr)
        return 1

    apply_modifiers_and_transforms(meshes)

    if not args.no_join and len(meshes) > 1:
        select_only(meshes)
        bpy.ops.object.join()
        meshes = get_mesh_objects()

    normalize_scale_and_origin(meshes, args.target_height)
    tris_before, tris_after = decimate_to_budget(meshes, args.max_tris)
    print(f"[chemverse] Triangles: {tris_before} -> {tris_after} (budget: {args.max_tris})")

    if args.bake_pbr and meshes:
        temp_dir = output_path.parent / ".bake_tmp"
        print(f"[chemverse] Baking {args.bake_size}x{args.bake_size} PBR textures ...")
        for obj in meshes:
            bake_pbr_maps(obj, args.bake_size, temp_dir)

    select_only(meshes)
    print(f"[chemverse] Exporting Draco GLB to {output_path} ...")
    export_glb(output_path, args.draco_level)

    size_kb = os.path.getsize(output_path) / 1024.0 if output_path.exists() else 0.0
    print(f"[chemverse] Done! {output_path.name} ({size_kb:.1f} KiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
