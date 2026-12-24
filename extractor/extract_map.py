"""CLI extractor for converting King's Field IV NNN.map files into glTF 2.0 (.glb) chunks."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

from build_world_graph import DATA_DIR, MAPS_CACHE_DIR, WEB_DIR, build_world_graph
from glb_writer import MeshData, validate_glb, write_glb_meshes
from iso_reader import DEFAULT_ISO_PATH, KF4Archive
from kf4_map import (
    COORD_SCALE,
    extract_map_liquids,
    extract_map_mesh,
    extract_map_objects_mesh,
    extract_map_pois,
    kf4_to_gltf_point,
)
from map_names import get_map_meta


def extract_one(
    archive: KF4Archive,
    map_id: int,
    out_path: Path,
    obj_prm: bytes | None = None,
    verify_aabb: bool = False,
    include_skybox: bool = False,
    include_hidden: bool = False,
    include_objects: bool = True,
    dedup: bool = True,
) -> dict:
    data = archive.read_map_bytes(map_id, cache_dir=MAPS_CACHE_DIR)
    mesh = extract_map_mesh(
        data,
        include_skybox=include_skybox,
        include_hidden=include_hidden,
        verify_aabb=verify_aabb,
        dedup=dedup,
    )
    meta = get_map_meta(map_id)
    scene_name = f"map_{map_id:03d}_{meta['name'].replace(' ', '_')}"

    glb_meshes = [
        MeshData(
            name="architecture",
            positions=mesh.positions,
            normals=mesh.normals,
            colors=mesh.colors,
            indices=mesh.indices,
            double_sided=False,
        )
    ]
    arch_verts = int(mesh.positions.shape[0])
    arch_tris = int(mesh.indices.shape[0])
    obj_verts = 0
    obj_tris = 0
    objects_used = 0
    obj_vif_errors = 0

    if include_objects and obj_prm is not None:
        ores = extract_map_objects_mesh(data, obj_prm, scale=COORD_SCALE, dedup=dedup)
        if ores is not None:
            op, on, oc, oi, objects_used, obj_vif_errors = ores
            glb_meshes.append(
                MeshData(
                    name="objects",
                    positions=op,
                    normals=on,
                    colors=oc,
                    indices=oi,
                    double_sided=False,
                )
            )
            obj_verts = int(op.shape[0])
            obj_tris = int(oi.shape[0])

    write_glb_meshes(out_path, glb_meshes, scene_name=scene_name)
    vinfo = validate_glb(out_path)

    pois = extract_map_pois(data, obj_prm) if obj_prm is not None else []

    aabb_summary = None
    if verify_aabb and mesh.aabb_checks:
        errs = [c[1] for c in mesh.aabb_checks]
        within_5 = sum(1 for e in errs if e <= 5.0)
        worst = max(mesh.aabb_checks, key=lambda c: c[1])
        aabb_summary = {
            "checked": len(errs),
            "within5": within_5,
            "maxErrKF4": round(worst[1], 3),
            "worstRecord": worst[0],
        }

    return {
        "mapId": map_id,
        "name": meta["name"],
        "out": str(out_path),
        "bytes": vinfo["bytes"],
        "meshes": vinfo["meshes"],
        "vertices": vinfo["vertices"],
        "triangles": vinfo["triangles"],
        "archVerts": arch_verts,
        "archTris": arch_tris,
        "objVerts": obj_verts,
        "objTris": obj_tris,
        "objectsUsed": objects_used,
        "recordsUsed": mesh.records_used,
        "recordsSkippedSky": mesh.records_skipped_sky,
        "recordsSkippedHidden": mesh.records_skipped_hidden,
        "vifErrors": mesh.vif_errors + obj_vif_errors,
        "windingFlipped": mesh.winding_flipped_tris,
        "degenerateDropped": mesh.degenerate_tris_dropped,
        "kf4BboxMin": [round(x, 2) for x in mesh.kf4_bbox_min],
        "kf4BboxMax": [round(x, 2) for x in mesh.kf4_bbox_max],
        "gltfBboxMin": [round(x, 3) for x in mesh.gltf_bbox_min],
        "gltfBboxMax": [round(x, 3) for x in mesh.gltf_bbox_max],
        "aabbSummary": aabb_summary,
        "localPois": pois,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract KF4 maps from ISO to .glb")
    parser.add_argument("--iso", type=Path, default=DEFAULT_ISO_PATH, help="Path to KingsField_AncientCity.ISO")
    parser.add_argument("--single", type=int, help="Extract a single map ID (e.g. 99)")
    parser.add_argument("--out", type=Path, default=WEB_DIR / "test_room.glb", help="Output path for --single")
    parser.add_argument("--all", action="store_true", help="Extract all 64 maps in BFS order into web/maps/")
    parser.add_argument("--verify-aabb", action="store_true", help="Compare computed record AABBs against MapRecordBounds")
    parser.add_argument("--include-skybox", action="store_true", help="Include skybox records (flag 0x80000000)")
    parser.add_argument("--include-hidden", action="store_true", help="Include initially hidden records (flag 0x40000000)")
    parser.add_argument("--no-objects", action="store_true", help="Skip static plain MapObject meshes")
    parser.add_argument("--no-dedup", action="store_true", help="Disable exact vertex deduplication")
    args = parser.parse_args()

    archive = KF4Archive(args.iso)
    obj_prm = archive.read_archive_file("param/obj.prm", cache_dir=DATA_DIR)

    if args.single is not None:
        t0 = time.perf_counter()
        res = extract_one(
            archive,
            args.single,
            args.out,
            obj_prm=obj_prm,
            verify_aabb=args.verify_aabb,
            include_skybox=args.include_skybox,
            include_hidden=args.include_hidden,
            include_objects=not args.no_objects,
            dedup=not args.no_dedup,
        )
        dt = time.perf_counter() - t0
        print(f"Extracted {res['mapId']:03d}.map ({res['name']}) -> {res['out']} in {dt:.2f}s")
        print(f"  File size:   {res['bytes']:,} bytes ({res['bytes']/1024/1024:.2f} MB) | meshes={res['meshes']}")
        print(f"  Vertices:    {res['vertices']:,} (arch={res['archVerts']:,}, obj={res['objVerts']:,})")
        print(f"  Triangles:   {res['triangles']:,} (arch={res['archTris']:,}, obj={res['objTris']:,}, objs={res['objectsUsed']})")
        print(f"  Records:     used={res['recordsUsed']}, sky={res['recordsSkippedSky']}, hidden={res['recordsSkippedHidden']}, vif_errors={res['vifErrors']}")
        print(f"  POIs:        {len(res['localPois'])} ({[(p['type'], p['name']) for p in res['localPois']]})")
        print(f"  glTF BBox:   min={res['gltfBboxMin']}  max={res['gltfBboxMax']}  (meters, Y-up)")
        if res["aabbSummary"]:
            a = res["aabbSummary"]
            print(f"  AABB Verify: {a['within5']}/{a['checked']} records within 5 KF4 units (max err={a['maxErrKF4']} on record {a['worstRecord']})")
        return 0

    if args.all:
        landmarks_path = WEB_DIR / "landmarks.json"
        if not landmarks_path.is_file():
            build_world_graph(args.iso)
        landmarks = json.loads(landmarks_path.read_text(encoding="utf-8"))
        maps_out_dir = WEB_DIR / "maps"
        maps_out_dir.mkdir(parents=True, exist_ok=True)

        t_start = time.perf_counter()
        total_bytes = 0
        total_verts = 0
        total_arch_verts = 0
        total_obj_verts = 0
        total_tris = 0
        total_obj_tris = 0
        total_objs = 0
        total_vif_errs = 0
        aabb_bad = []
        results = []
        all_pois: list[dict] = []
        liquid_pos: dict[str, list[np.ndarray]] = {"water": [], "lava": [], "poison": []}

        for entry in landmarks["maps"]:
            mid = entry["id"]
            out_path = maps_out_dir / entry["file"]
            res = extract_one(
                archive,
                mid,
                out_path,
                obj_prm=obj_prm,
                verify_aabb=args.verify_aabb,
                include_skybox=args.include_skybox,
                include_hidden=args.include_hidden,
                include_objects=not args.no_objects,
                dedup=not args.no_dedup,
            )
            results.append(res)
            total_bytes += res["bytes"]
            total_verts += res["vertices"]
            total_arch_verts += res["archVerts"]
            total_obj_verts += res["objVerts"]
            total_tris += res["triangles"]
            total_obj_tris += res["objTris"]
            total_objs += res["objectsUsed"]
            total_vif_errs += res["vifErrors"]

            wo = entry["worldOffset"]
            # Aggregate world-space liquids across canonical maps (skip Forge variants 018/019)
            if entry["variantOf"] is None:
                raw_map = archive.read_map_bytes(mid, cache_dir=MAPS_CACHE_DIR)
                liq = extract_map_liquids(raw_map, scale=COORD_SCALE)
                wo_arr = np.array(wo, dtype=np.float32)
                for kind, (lpos, _lidx) in liq.items():
                    liquid_pos[kind].append(lpos + wo_arr)
            wmin = [round(wo[i] + res["gltfBboxMin"][i], 3) for i in range(3)]
            wmax = [round(wo[i] + res["gltfBboxMax"][i], 3) for i in range(3)]
            center = [round((wmin[i] + wmax[i]) * 0.5, 2) for i in range(3)]
            entry["bbox"] = {"min": wmin, "max": wmax}
            ps = entry["playerStart"]
            in_xz = (wmin[0] <= ps[0] <= wmax[0]) and (wmin[2] <= ps[2] <= wmax[2])
            if in_xz and (wmin[1] - 5 <= ps[1] <= wmax[1] + 15):
                entry["anchor"] = [round(ps[0], 2), round(max(ps[1] + 6.0, center[1] + 4.0), 2), round(ps[2], 2)]
            else:
                entry["anchor"] = [center[0], round(center[1] + 6.0, 2), center[2]]
            entry["stats"] = {
                "bytes": res["bytes"],
                "meshes": res["meshes"],
                "vertices": res["vertices"],
                "archVerts": res["archVerts"],
                "objVerts": res["objVerts"],
                "triangles": res["triangles"],
                "archTris": res["archTris"],
                "objTris": res["objTris"],
                "objectsUsed": res["objectsUsed"],
                "recordsUsed": res["recordsUsed"],
                "vifErrors": res["vifErrors"],
                "windingFlipped": res["windingFlipped"],
            }

            # World-space POIs (skip duplicate Save Points / Passages on Forge story variants 018/019;
            # keep Earth King boss on Forge Stage 2 visible under map 17 canonical view)
            wkf4 = entry["worldOffsetKF4"]
            for lp in res["localPois"]:
                if entry["variantOf"] is not None and lp["type"] in ("save", "passage"):
                    continue
                pos_kf4 = (
                    wkf4[0] + lp["localKF4"][0],
                    wkf4[1] + lp["localKF4"][1],
                    wkf4[2] + lp["localKF4"][2],
                )
                wpos = kf4_to_gltf_point(pos_kf4)
                poi_name = lp["name"]
                if entry["variantOf"] is not None and lp["type"] == "boss":
                    poi_name = f"{lp['name']} (Stage 2)"
                all_pois.append(
                    {
                        "type": lp["type"],
                        "name": poi_name,
                        "mapId": entry["variantOf"] if (entry["variantOf"] is not None and lp["type"] == "boss") else mid,
                        "component": entry["component"],
                        "position": [wpos[0], round(wpos[1] + 2.5, 2), wpos[2]],
                    }
                )

            if res["aabbSummary"] and res["aabbSummary"]["within5"] < res["aabbSummary"]["checked"]:
                aabb_bad.append((mid, res["aabbSummary"]))

            print(
                f"[{entry['order']:2d}/64] {mid:03d}.glb  "
                f"verts={res['vertices']:6,} (obj={res['objVerts']:5,})  "
                f"tris={res['triangles']:6,}  size={res['bytes']/1024:6.1f} KB  "
                f"errs={res['vifErrors']}  {res['name']}"
            )

        # Build combined liquids.glb overlay (water, lava, poison)
        liquid_meshes: list[MeshData] = []
        liquid_stats: dict[str, int] = {"waterTris": 0, "lavaTris": 0, "poisonTris": 0, "bytes": 0}
        for kind, chunks in liquid_pos.items():
            if not chunks:
                continue
            pos = np.concatenate(chunks, axis=0).astype(np.float32)
            nrm = np.tile(np.array([[0.0, 1.0, 0.0]], dtype=np.float32), (pos.shape[0], 1))
            col = np.full((pos.shape[0], 3), 255, dtype=np.uint8)
            idx = np.arange(pos.shape[0], dtype=np.uint32).reshape(-1, 3)
            liquid_meshes.append(MeshData(name=kind, positions=pos, normals=nrm, colors=col, indices=idx, double_sided=True))
            liquid_stats[f"{kind}Tris"] = int(idx.shape[0])
        if liquid_meshes:
            liq_path = WEB_DIR / "liquids.glb"
            write_glb_meshes(liq_path, liquid_meshes, scene_name="kf4_liquids")
            lv = validate_glb(liq_path)
            liquid_stats["bytes"] = lv["bytes"]
            print(
                f"Wrote web/liquids.glb: {lv['bytes']:,} bytes "
                f"(water={liquid_stats['waterTris']} tris, lava={liquid_stats['lavaTris']} tris, poison={liquid_stats['poisonTris']} tris)"
            )

        c0 = [e for e in landmarks["maps"] if e["component"] == 0 and e["bbox"]]
        world_min = [round(min(e["bbox"]["min"][i] for e in c0), 2) for i in range(3)]
        world_max = [round(max(e["bbox"]["max"][i] for e in c0), 2) for i in range(3)]
        landmarks["worldBounds"] = {"min": world_min, "max": world_max}
        landmarks["pois"] = all_pois
        landmarks["totals"] = {
            "maps": len(results),
            "bytes": total_bytes,
            "vertices": total_verts,
            "archVerts": total_arch_verts,
            "objVerts": total_obj_verts,
            "triangles": total_tris,
            "objTris": total_obj_tris,
            "objectsUsed": total_objs,
            "savePoints": sum(1 for p in all_pois if p["type"] == "save"),
            "passages": sum(1 for p in all_pois if p["type"] == "passage"),
            "bosses": sum(1 for p in all_pois if p["type"] == "boss"),
            "liquids": liquid_stats,
            "vifErrors": total_vif_errs,
        }
        landmarks_path.write_text(json.dumps(landmarks, indent=2), encoding="utf-8")

        dt = time.perf_counter() - t_start
        print(f"\nDone in {dt:.2f}s:")
        print(f"  Total maps:      {len(results)}")
        print(f"  Total bytes:     {total_bytes:,} ({total_bytes/1024/1024:.2f} MB)")
        print(f"  Total vertices:  {total_verts:,} (arch={total_arch_verts:,}, obj={total_obj_verts:,})")
        print(f"  Total triangles: {total_tris:,} (obj={total_obj_tris:,} across {total_objs:,} placed objects)")
        print(f"  POIs:            {len(all_pois)} ({landmarks['totals']['savePoints']} save points, {landmarks['totals']['passages']} passages, {landmarks['totals']['bosses']} bosses)")
        print(f"  Total VIF errs:  {total_vif_errs}")
        print(f"  World bounds C0: min={world_min} max={world_max} (meters)")
        if aabb_bad:
            print(f"  AABB mismatches (>5 KF4 units): {len(aabb_bad)} maps")
            for mid, info in aabb_bad[:10]:
                print(f"    {mid:03d}: {info}")
        elif args.verify_aabb:
            print("  AABB verify: 100% of checked records matched within 5 KF4 units!")
        return 0

    parser.print_help()
    return 1


if __name__ == "__main__":
    sys.exit(main())
