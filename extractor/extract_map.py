"""CLI extractor for converting King's Field IV NNN.map files into glTF 2.0 (.glb) chunks."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from build_world_graph import DATA_DIR, MAPS_CACHE_DIR, WEB_DIR, build_world_graph
from glb_writer import validate_glb, write_glb
from iso_reader import DEFAULT_ISO_PATH, KF4Archive
from kf4_map import extract_map_mesh
from map_names import get_map_meta


def extract_one(
    archive: KF4Archive,
    map_id: int,
    out_path: Path,
    verify_aabb: bool = False,
    include_skybox: bool = False,
    include_hidden: bool = False,
) -> dict:
    data = archive.read_map_bytes(map_id, cache_dir=MAPS_CACHE_DIR)
    mesh = extract_map_mesh(
        data,
        include_skybox=include_skybox,
        include_hidden=include_hidden,
        verify_aabb=verify_aabb,
    )
    meta = get_map_meta(map_id)
    name = f"map_{map_id:03d}_{meta['name'].replace(' ', '_')}"
    write_glb(
        out_path,
        positions=mesh.positions,
        normals=mesh.normals,
        colors=mesh.colors,
        indices=mesh.indices,
        name=name,
        double_sided=False,
    )
    vinfo = validate_glb(out_path)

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
        "vertices": vinfo["vertices"],
        "triangles": vinfo["triangles"],
        "recordsUsed": mesh.records_used,
        "recordsSkippedSky": mesh.records_skipped_sky,
        "recordsSkippedHidden": mesh.records_skipped_hidden,
        "vifErrors": mesh.vif_errors,
        "windingFlipped": mesh.winding_flipped_tris,
        "degenerateDropped": mesh.degenerate_tris_dropped,
        "kf4BboxMin": [round(x, 2) for x in mesh.kf4_bbox_min],
        "kf4BboxMax": [round(x, 2) for x in mesh.kf4_bbox_max],
        "gltfBboxMin": [round(x, 3) for x in mesh.gltf_bbox_min],
        "gltfBboxMax": [round(x, 3) for x in mesh.gltf_bbox_max],
        "aabbSummary": aabb_summary,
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
    args = parser.parse_args()

    archive = KF4Archive(args.iso)

    if args.single is not None:
        t0 = time.perf_counter()
        res = extract_one(
            archive,
            args.single,
            args.out,
            verify_aabb=args.verify_aabb,
            include_skybox=args.include_skybox,
            include_hidden=args.include_hidden,
        )
        dt = time.perf_counter() - t0
        print(f"Extracted {res['mapId']:03d}.map ({res['name']}) -> {res['out']} in {dt:.2f}s")
        print(f"  File size:   {res['bytes']:,} bytes ({res['bytes']/1024/1024:.2f} MB)")
        print(f"  Vertices:    {res['vertices']:,}")
        print(f"  Triangles:   {res['triangles']:,} (flipped winding: {res['windingFlipped']:,}, degenerate dropped: {res['degenerateDropped']:,})")
        print(f"  Records:     used={res['recordsUsed']}, sky={res['recordsSkippedSky']}, hidden={res['recordsSkippedHidden']}, vif_errors={res['vifErrors']}")
        print(f"  KF4 BBox:    min={res['kf4BboxMin']}  max={res['kf4BboxMax']}")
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
        total_tris = 0
        total_vif_errs = 0
        aabb_bad = []
        results = []

        for entry in landmarks["maps"]:
            mid = entry["id"]
            out_path = maps_out_dir / entry["file"]
            res = extract_one(
                archive,
                mid,
                out_path,
                verify_aabb=args.verify_aabb,
                include_skybox=args.include_skybox,
                include_hidden=args.include_hidden,
            )
            results.append(res)
            total_bytes += res["bytes"]
            total_verts += res["vertices"]
            total_tris += res["triangles"]
            total_vif_errs += res["vifErrors"]

            wo = entry["worldOffset"]
            wmin = [round(wo[i] + res["gltfBboxMin"][i], 3) for i in range(3)]
            wmax = [round(wo[i] + res["gltfBboxMax"][i], 3) for i in range(3)]
            center = [round((wmin[i] + wmax[i]) * 0.5, 2) for i in range(3)]
            entry["bbox"] = {"min": wmin, "max": wmax}
            # Place floating landmark anchor slightly above bbox center or playerStart if inside bbox
            ps = entry["playerStart"]
            in_xz = (wmin[0] <= ps[0] <= wmax[0]) and (wmin[2] <= ps[2] <= wmax[2])
            if in_xz and (wmin[1] - 5 <= ps[1] <= wmax[1] + 15):
                entry["anchor"] = [round(ps[0], 2), round(max(ps[1] + 6.0, center[1] + 4.0), 2), round(ps[2], 2)]
            else:
                entry["anchor"] = [center[0], round(center[1] + 6.0, 2), center[2]]
            entry["stats"] = {
                "bytes": res["bytes"],
                "vertices": res["vertices"],
                "triangles": res["triangles"],
                "recordsUsed": res["recordsUsed"],
                "vifErrors": res["vifErrors"],
                "windingFlipped": res["windingFlipped"],
            }
            if res["aabbSummary"] and res["aabbSummary"]["within5"] < res["aabbSummary"]["checked"]:
                aabb_bad.append((mid, res["aabbSummary"]))

            print(
                f"[{entry['order']:2d}/64] {mid:03d}.glb  "
                f"verts={res['vertices']:6,}  tris={res['triangles']:6,}  "
                f"size={res['bytes']/1024:6.1f} KB  errs={res['vifErrors']}  {res['name']}"
            )

        # Compute overall world bounds for canonical component 0
        c0 = [e for e in landmarks["maps"] if e["component"] == 0 and e["bbox"]]
        world_min = [round(min(e["bbox"]["min"][i] for e in c0), 2) for i in range(3)]
        world_max = [round(max(e["bbox"]["max"][i] for e in c0), 2) for i in range(3)]
        landmarks["worldBounds"] = {"min": world_min, "max": world_max}
        landmarks["totals"] = {
            "maps": len(results),
            "bytes": total_bytes,
            "vertices": total_verts,
            "triangles": total_tris,
            "vifErrors": total_vif_errs,
        }
        landmarks_path.write_text(json.dumps(landmarks, indent=2), encoding="utf-8")

        dt = time.perf_counter() - t_start
        print(f"\nDone in {dt:.2f}s:")
        print(f"  Total maps:      {len(results)}")
        print(f"  Total bytes:     {total_bytes:,} ({total_bytes/1024/1024:.2f} MB)")
        print(f"  Total vertices:  {total_verts:,}")
        print(f"  Total triangles: {total_tris:,}")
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
