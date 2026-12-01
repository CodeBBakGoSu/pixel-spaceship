# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy>=1.24", "Pillow>=10", "scipy>=1.11", "trimesh>=4.5"]
# ///
"""Bake a textured Tripo GLB into the normal fleet's indexed voxel grid.

uv run tools/voxelize-wing.py twin-chaser path/to/model.glb --task TASK_ID
Canonical glTF axes are Y up, nose toward -Z. Inspect the contact sheet and
pass --turns 1/2/3 if the model generator chose a different heading.
"""
import argparse
import io
import subprocess
import base64
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_fill_holes
import trimesh

ROOT = Path(__file__).resolve().parents[1]
ROSTER = json.loads((ROOT / "art/wing-fleet/roster.json").read_text())
GENERATED = ROOT / "src/data/wing-grid.json"


def load_instances(path, turns):
    raw = subprocess.check_output(["node", str(ROOT / "tools/decode-wing-glb.mjs"), str(path)])
    scene = trimesh.load(io.BytesIO(raw), file_type="glb", force="scene", process=False)
    rotation = trimesh.transformations.rotation_matrix(np.pi * turns / 2, [0, 1, 0])
    instances = []
    for node in sorted(scene.graph.nodes_geometry):
        transform, name = scene.graph[node]
        mesh = scene.geometry[name]
        if not isinstance(mesh, trimesh.Trimesh) or not len(mesh.faces):
            continue
        points = trimesh.transform_points(mesh.vertices, rotation @ transform)
        # Game data stores across, nose-to-tail, up.
        instances.append((mesh, points[:, [0, 2, 1]]))
    if not instances:
        raise ValueError("No triangle geometry in input")
    return instances


def sample_colors(mesh, ids, weights):
    visual = mesh.visual
    faces = mesh.faces[ids]
    if visual.kind == "texture":
        uv = getattr(visual, "uv", None)
        material = visual.material
        if uv is not None:
            coords = np.einsum("fvc,sv->fsc", uv[faces], weights)
            colors = material.to_color(coords.reshape(-1, 2))
            return colors[:, :3].reshape(len(ids), len(weights), 3)
        factor = getattr(material, "baseColorFactor", None)
        base = material.main_color if factor is None else factor
        return np.broadcast_to(np.asarray(base)[:3], (len(ids), len(weights), 3))
    if visual.kind == "vertex":
        return np.einsum("fvc,sv->fsc", visual.vertex_colors[faces, :3], weights)
    return np.broadcast_to(visual.face_colors[ids, :3, None].transpose(0, 2, 1), (len(ids), len(weights), 3))


def voxelize(instances, spec, resolution=None):
    max_cells = resolution or spec["resolution"]
    bounds = np.concatenate([np.array([pts.min(axis=0), pts.max(axis=0)]) for _, pts in instances])
    lo, hi = bounds.min(axis=0), bounds.max(axis=0)
    longest = float(np.max(hi - lo))
    pitch = longest / max_cells
    dimensions = np.maximum(1, np.ceil((hi - lo) / pitch - 1e-8).astype(int))
    width, length, height = map(int, dimensions)
    palette = np.array([tuple(bytes.fromhex(v)) for v in spec["palette"]], dtype=float)
    votes = np.zeros((width * length * height, len(palette)), dtype=np.int64)
    for mesh, points in instances:
        triangles = (points[mesh.faces] - lo) / pitch
        longest_edge = np.linalg.norm(np.roll(triangles, 1, axis=1) - triangles, axis=2).max(axis=1)
        subdivisions = np.maximum(1, np.ceil(2.5 * longest_edge).astype(int))
        for n in np.unique(subdivisions):
            matches = np.flatnonzero(subdivisions == n)
            # Stratified barycentric samples; even microscopic textured triangles get a centroid.
            weights = np.array([(i/n, j/n, (n-i-j)/n) for i in range(n+1) for j in range(n+1-i)] + [(1/3, 1/3, 1/3)])
            batch = max(1, 24000 // len(weights))
            for offset in range(0, len(matches), batch):
                ids = matches[offset:offset+batch]
                samples = np.einsum("fvc,sv->fsc", triangles[ids], weights)
                xyz = np.clip(np.floor(samples).astype(int), 0, dimensions - 1).reshape(-1, 3)
                rgb = sample_colors(mesh, ids, weights).reshape(-1, 3)
                # Use perceptual channel weights when snapping sampled UV/vertex/material colors.
                diff = rgb[:, None, :] - palette
                nearest = (diff**2 @ np.array([0.30, 0.59, 0.11])).argmin(axis=1)
                slots = (xyz[:, 2] * length + xyz[:, 1]) * width + xyz[:, 0]
                np.add.at(votes, (slots, nearest), 1)
    occupied = (votes.sum(axis=1) > 0).reshape(height, length, width)
    interior = binary_fill_holes(occupied)
    grid = np.where(occupied.reshape(-1), 1 + votes.argmax(axis=1), interior.reshape(-1)).astype(np.uint8)
    return grid.reshape(height, length, width), float(spec["span"] / max_cells)


def finish_role(grid, kind, pitch):
    """Preserve the sampled hull and edit the local voxels that carry gameplay information."""
    h, length, width = grid.shape
    if kind == "twin-chaser":
        cut = round(length * 0.47)
        fork = grid.copy()
        fork[:, :cut] = 0
        for y in range(cut):
            gap = max(1, round(width * 0.25 * min(1, (cut-y)/4)))
            z, x = np.nonzero(grid[:, y])
            mid = (width-1)/2
            for side in (-1, 1):
                tip = np.clip(np.rint(mid + side*gap + (x-mid)*0.55).astype(int), 0, width-1)
                fork[z, y, tip] = grid[z, y, x] if y > 2 else 3
        # Raise the spar ridges slightly so both tips project above the intervening fuselage head-on.
        for y in range(cut):
            for x in range(width):
                ridge = np.flatnonzero(fork[:,y,x])
                if len(ridge):
                    top = min(h-1, ridge[-1]+max(1, round(2*(1-y/cut))))
                    fork[ridge[-1]:top+1,y,x] = 3 if y < 4 else 2
        grid = fork
    if kind == "aegis":
        # Widen the sampled nose plating into a glacis while leaving the sides and aft exhaust bare.
        extra = int(round(width*0.5))
        plate = np.pad(grid, ((0,0),(0,0),(extra,extra)))
        for y in range(round(length*0.42)):
            wing = round(extra * (1-y/(length*0.44)))
            mapped = np.rint(np.linspace(0, width-1, width+2*wing)).astype(int)
            front = grid[:, y, :][:, mapped]
            paint = front.copy()
            if y < 3:
                paint[paint != 0] = 3 if y == 0 else 2
            plate[:, y, extra-wing:extra+width+wing] = paint
        grid = plate
    if kind == "bomber":
        # Keep the port rings visible at this grid resolution: material 4 is the magenta barrel rim.
        for x in range(width):
            if abs(x-(width-1)/2) < width*0.30: continue
            faces = np.argwhere(grid[:, :, x])
            if not len(faces): continue
            first = faces[:,1].min()
            for y in range(first, min(first+2,length)):
                solid = np.flatnonzero(grid[:,y,x])
                if len(solid): grid[solid[[0,-1]],y,x] = 4
    if kind == "afterimage":
        # Sweep the two sampled outriggers backwards. Their connected roots and center mass stay intact.
        swept = np.zeros((h,length+4,width), dtype=grid.dtype)
        for x in range(width):
            t = abs(x-(width-1)/2)/((width-1)/2)
            offset = round(max(0,(t-0.35)/0.65)*4)
            swept[:,offset:offset+length,x] = grid[:,:,x]
            if t>0.76:
                z,y = np.nonzero(swept[:,:,x])
                if len(y): swept[z[y==max(y)],max(y),x] = 4
        # Fold the long center empennage into two trailing vanes. Each inherits its
        # neighboring section of the generated wing and tapers toward an exhaust tip.
        waist = round(length*0.62)
        for x in range(width):
            spread = abs(x-(width-1)/2) / ((width-1)/2)
            if spread < 0.53:
                swept[:, waist+1:, x] = 0
            else:
                ys = np.flatnonzero(swept[:,:,x].any(axis=0))
                if not len(ys): continue
                end = int(ys[-1])
                extra = round((length*0.39) * max(0, 1-abs(spread-0.79)*3.8))
                sleeve = swept[:,end,x].copy()
                for y in range(end+1,min(end+extra+1,swept.shape[1])):
                    swept[:,y,x] = sleeve
                    if y >= end+extra-1: swept[sleeve>0,y,x] = 4
        grid = swept[:, :np.nonzero(swept)[1].max()+1, :]
    if kind == "ace":
        # A recessed dorsal service hatch sits directly under the sim's aft vent target.
        for y in range(length):
            if abs((y - (length-1)/2)*pitch - 6) > 2.5: continue
            for x in range(width):
                if abs((x - (width-1)/2)*pitch) > 2.4: continue
                for z in range(h-1, -1, -1):
                    if (z - (h-1)/2)*pitch > 1.6:
                        grid[z,y,x] = 0
                    elif grid[z,y,x]:
                        grid[z,y,x] = 1
                        break
    return grid


def sheet(grid, palette, destination, kind):
    colors = np.array([[14, 21, 32]] + [list(bytes.fromhex(c)) for c in palette], dtype=np.uint8)
    panels = []
    for label, rays in [("TOP", grid[::-1]), ("FRONT", grid.transpose(1, 0, 2)[:, ::-1]), ("REAR", grid.transpose(1, 0, 2)[::-1, ::-1, ::-1])]:
        seen = rays > 0
        nearest = seen.argmax(axis=0)
        ids = np.take_along_axis(rays, nearest[None], axis=0)[0]
        panel = Image.fromarray(colors[ids]).resize((ids.shape[1]*7, ids.shape[0]*7), Image.Resampling.NEAREST)
        panels.append((label, panel))
    image = Image.new("RGB", (sum(p.width + 18 for _, p in panels), max(p.height for _, p in panels) + 44), (14,21,32))
    draw = ImageDraw.Draw(image)
    draw.text((8,3), kind, fill=(230,240,243))
    x = 8
    for label, panel in panels:
        draw.text((x,20), label, fill=(152,208,224))
        image.paste(panel, (x,36))
        x += panel.width + 18
    image.save(destination)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("kind", choices=ROSTER)
    cli.add_argument("glb", type=Path)
    cli.add_argument("--task", required=True, help="Tripo generation/task ID for provenance")
    cli.add_argument("--turns", type=int, choices=range(4))
    cli.add_argument("--resolution", type=int, help="Grid cells across longest dimension")
    cli.add_argument("--output", type=Path, default=GENERATED)
    cli.add_argument("--sheet", type=Path)
    args = cli.parse_args()
    if args.resolution and not 3 <= args.resolution <= 80:
        cli.error("--resolution must be between 3 and 80")
    spec = ROSTER[args.kind]
    grid, size = voxelize(load_instances(args.glb, spec.get("turns", 0) if args.turns is None else args.turns), spec, args.resolution)
    grid = finish_role(grid, args.kind, size)
    height, length, width = grid.shape
    entries = json.loads(args.output.read_text()) if args.output.exists() else {}
    entries[args.kind] = {
        "task": args.task, "sha256": hashlib.sha256(args.glb.read_bytes()).hexdigest(),
        "width": width, "length": length, "height": height, "size": size, "palette": spec["palette"],
        "cells": base64.b64encode(grid.tobytes()).decode(),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temp = args.output.with_suffix(".json.tmp")
    temp.write_text(json.dumps(entries, indent=2, sort_keys=True) + "\n")
    temp.replace(args.output)
    sheet(grid, spec["palette"], args.sheet or args.glb.with_name(args.kind + "-views.png"), args.kind)
    print(f"{args.kind}: {width} × {length} × {height}, {np.count_nonzero(grid)} solid, {len(np.unique(grid)) - 1} colors")


if __name__ == "__main__":
    main()
