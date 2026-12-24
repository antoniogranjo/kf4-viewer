"""Analyze all 64 KF4 maps, determine BFS extraction order & world coordinates, and emit metadata."""

from __future__ import annotations

import collections
import json
from pathlib import Path

from iso_reader import DEFAULT_ISO_PATH, KF4Archive
from kf4_map import COORD_SCALE, kf4_to_gltf_point, parse_header, parse_origins, parse_records
from map_names import get_map_meta

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
MAPS_CACHE_DIR = DATA_DIR / "maps"
WEB_DIR = ROOT / "web"
EXTRACTOR_DIR = ROOT / "extractor"


def build_world_graph(iso_path: Path = DEFAULT_ISO_PATH, use_cache: bool = True) -> dict:
    archive = KF4Archive(iso_path)
    cache_dir = MAPS_CACHE_DIR if use_cache else None
    all_ids = sorted(archive.maps.keys())

    # 1. Extract headers, records metadata, and referenced origin links
    map_headers = {}
    directed_edges: dict[tuple[int, int], tuple[float, float, float]] = {}
    directed_meta: list[dict] = []
    skipped_zero_slots: list[dict] = []

    for mid in all_ids:
        data = archive.read_map_bytes(mid, cache_dir=cache_dir)
        hdr = parse_header(data)
        recs = parse_records(data, hdr)
        origs = parse_origins(data, hdr, recs)
        map_headers[mid] = {
            "fileSize": hdr.file_size,
            "recordCount": hdr.record_count,
            "recordModelCount": hdr.record_model_count,
            "objectCount": hdr.object_count,
            "spawnCount": hdr.spawn_count,
            "itemCount": hdr.item_count,
            "fogColor": list(hdr.fog_color),
            "playerStartKF4": list(hdr.player_start),
        }

        for o in origs:
            if not o.referenced:
                continue
            if o.is_zero_unused:
                skipped_zero_slots.append({"map": mid, "originIndex": o.index})
                continue
            if o.target_map not in archive.maps or o.target_map == mid:
                continue
            key = (mid, o.target_map)
            if key not in directed_edges:
                directed_edges[key] = o.offset
                directed_meta.append(
                    {
                        "from": mid,
                        "to": o.target_map,
                        "originIndex": o.index,
                        "offsetKF4": [round(c, 2) for c in o.offset],
                    }
                )

    # 2. Build undirected adjacency (world_pos(v) = world_pos(u) - req_uv.offset)
    undir: dict[int, list[tuple[int, tuple[float, float, float]]]] = collections.defaultdict(list)
    seen_pairs: set[tuple[int, int]] = set()
    reciprocal_mismatches: list[dict] = []

    for (u, v), off in sorted(directed_edges.items()):
        rev = directed_edges.get((v, u))
        if rev is not None:
            err = max(abs(off[k] + rev[k]) for k in range(3))
            if err > 0.5:
                reciprocal_mismatches.append(
                    {"u": u, "v": v, "fwd": list(off), "rev": list(rev), "errKF4": round(err, 2)}
                )
        pair = (min(u, v), max(u, v))
        if pair not in seen_pairs:
            seen_pairs.add(pair)
            undir[u].append((v, (-off[0], -off[1], -off[2])))
            undir[v].append((u, (off[0], off[1], off[2])))

    # 3. Deterministic BFS spanning tree per connected component
    # Seed 099 (Palace of Oath Exterior, New Game start) first, then lowest Prima num.
    # Within each BFS level, sort neighbours by (is_variant, primaNum, map_id) so canonical
    # maps in player progression order come first and Forge variants (018/019) stay cleanly grouped.
    def sort_key(mid: int) -> tuple[int, int, int]:
        m = get_map_meta(mid)
        return (1 if m["variantOf"] is not None else 0, m["primaNum"], mid)

    components: list[dict] = []
    positions_kf4: dict[int, tuple[float, float, float]] = {}
    parent_map: dict[int, int | None] = {}
    depth_map: dict[int, int] = {}
    comp_id_map: dict[int, int] = {}
    order_list: list[int] = []
    seams: list[dict] = []

    seeds = [99] + sorted([m for m in all_ids if m != 99], key=sort_key)
    for seed in seeds:
        if seed in positions_kf4:
            continue
        cid = len(components)
        q = collections.deque([seed])
        positions_kf4[seed] = (0.0, 0.0, 0.0)
        parent_map[seed] = None
        depth_map[seed] = 0
        comp_id_map[seed] = cid
        comp_maps = [seed]
        order_list.append(seed)

        while q:
            u = q.popleft()
            pu = positions_kf4[u]
            nbrs = sorted(undir[u], key=lambda item: sort_key(item[0]))
            for v, delta in nbrs:
                pv = (pu[0] + delta[0], pu[1] + delta[1], pu[2] + delta[2])
                if v not in positions_kf4:
                    positions_kf4[v] = pv
                    parent_map[v] = u
                    depth_map[v] = depth_map[u] + 1
                    comp_id_map[v] = cid
                    comp_maps.append(v)
                    order_list.append(v)
                    q.append(v)
                elif parent_map[u] != v and u < v:
                    ev = positions_kf4[v]
                    diff = (pv[0] - ev[0], pv[1] - ev[1], pv[2] - ev[2])
                    err = max(abs(x) for x in diff)
                    if err > 0.5:
                        seams.append(
                            {
                                "a": u,
                                "b": v,
                                "deltaKF4": [round(x, 2) for x in diff],
                                "deltaMeters": [round(diff[0] * COORD_SCALE, 2), round(-diff[1] * COORD_SCALE, 2), round(-diff[2] * COORD_SCALE, 2)],
                                "maxErrorKF4": round(err, 2),
                                "maxErrorMeters": round(err * COORD_SCALE, 2),
                            }
                        )

        components.append(
            {
                "id": cid,
                "name": "Main Seamless World" if seed == 99 else "The Dark Reality (Disconnected Finale)",
                "seed": seed,
                "mapCount": len(comp_maps),
                "maps": comp_maps,
            }
        )

    # 4. Separate display offset for Component 1 (Dark Reality) so it doesn't overlap Component 0
    comp0_xs = [positions_kf4[m][0] for m in components[0]["maps"]]
    comp0_zs = [positions_kf4[m][2] for m in components[0]["maps"]]
    dark_offset_kf4 = (max(comp0_xs) + 38000.0, 0.0, sum(comp0_zs) / len(comp0_zs))
    comp_display_offsets_kf4 = {0: (0.0, 0.0, 0.0)}
    for comp in components[1:]:
        comp_display_offsets_kf4[comp["id"]] = dark_offset_kf4

    # 5. Assemble ordered entries
    maps_out: list[dict] = []
    for order_idx, mid in enumerate(order_list, start=1):
        meta = get_map_meta(mid)
        hdr = map_headers[mid]
        cid = comp_id_map[mid]
        lkf4 = positions_kf4[mid]
        doff = comp_display_offsets_kf4[cid]
        wkf4 = (lkf4[0] + doff[0], lkf4[1] + doff[1], lkf4[2] + doff[2])
        pstart_local = hdr["playerStartKF4"]
        pstart_world = (wkf4[0] + pstart_local[0], wkf4[1] + pstart_local[1], wkf4[2] + pstart_local[2])

        maps_out.append(
            {
                "order": order_idx,
                "id": mid,
                "file": f"{mid:03d}.glb",
                "name": meta["name"],
                "primaNum": meta["primaNum"],
                "zone": meta["zone"],
                "zoneColor": meta["zoneColor"],
                "component": cid,
                "depth": depth_map[mid],
                "parent": parent_map[mid],
                "variantOf": meta["variantOf"],
                "localOffsetKF4": [round(x, 2) for x in lkf4],
                "worldOffsetKF4": [round(x, 2) for x in wkf4],
                "worldOffset": kf4_to_gltf_point(wkf4),
                "playerStartLocalKF4": [round(x, 2) for x in pstart_local],
                "playerStart": kf4_to_gltf_point(pstart_world),
                "recordCount": hdr["recordCount"],
                "recordModelCount": hdr["recordModelCount"],
                "bbox": None,
                "anchor": kf4_to_gltf_point(pstart_world),
                "stats": None,
            }
        )

    # Undirected unique links for drawing graph lines in the viewer
    links_out: list[dict] = []
    seam_pairs = {(min(s["a"], s["b"]), max(s["a"], s["b"])): s for s in seams}
    for u, v in sorted(seen_pairs):
        s = seam_pairs.get((u, v))
        links_out.append(
            {
                "a": u,
                "b": v,
                "isTreeEdge": (parent_map[v] == u or parent_map[u] == v),
                "isSeam": s is not None,
                "seamErrorMeters": s["maxErrorMeters"] if s else 0.0,
            }
        )
    # Also record the logical (script/warp) link from Dark Sanctuary (38) -> Dark Reality Entrance (39)
    if 38 in comp_id_map and 39 in comp_id_map:
        links_out.append(
            {
                "a": 38,
                "b": 39,
                "isTreeEdge": False,
                "isSeam": False,
                "isWarp": True,
                "seamErrorMeters": 0.0,
            }
        )

    # 6. Write outputs
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    WEB_DIR.mkdir(parents=True, exist_ok=True)
    EXTRACTOR_DIR.mkdir(parents=True, exist_ok=True)

    full_graph = {
        "isoPath": str(iso_path),
        "coordScale": COORD_SCALE,
        "coordTransform": "(x, y, z)_gltf = (x, -y, -z)_kf4 * 0.01",
        "components": components,
        "directedEdgeCount": len(directed_meta),
        "undirectedEdgeCount": len(seen_pairs),
        "skippedZeroOriginSlots": skipped_zero_slots,
        "reciprocalMismatches": reciprocal_mismatches,
        "seams": seams,
        "maps": maps_out,
        "links": links_out,
        "directedEdges": directed_meta,
    }
    (DATA_DIR / "world_graph.json").write_text(json.dumps(full_graph, indent=2), encoding="utf-8")

    # Static viewer landmarks.json (no local paths)
    landmarks = {
        "title": "King's Field IV (SLUS-20318) World Map",
        "coordScale": COORD_SCALE,
        "components": components,
        "seams": seams,
        "maps": maps_out,
        "links": links_out,
    }
    (WEB_DIR / "landmarks.json").write_text(json.dumps(landmarks, indent=2), encoding="utf-8")

    # Human-readable extraction order markdown
    md_lines = [
        "# King's Field IV — Map Extraction Order & World Graph",
        "",
        "Generated automatically by `extractor/build_world_graph.py` from `KF4.DAT`'s referenced `origins[]` tables (`MapRecordInfo.neighbour_origin_index != 0xFF`).",
        "",
        "## Summary",
        f"- **Total `.map` files:** {len(maps_out)} (60 canonical main-world spaces + 2 Forge story variants + 2 Dark Reality finale maps)",
        f"- **Connected components:** {len(components)}",
    ]
    for c in components:
        md_lines.append(f"  - **Component {c['id']} — {c['name']}:** {c['mapCount']} maps (seed `{c['seed']:03d}.map`)")
    md_lines += [
        f"- **Directed origin links:** {len(directed_meta)} ({len(seen_pairs)} unique undirected connections)",
        f"- **Skipped unused zero-origin slot:** " + ", ".join(f"`{s['map']:03d}.map` slot {s['originIndex']}" for s in skipped_zero_slots),
        f"- **Non-Euclidean loop seams (>0.5 KF4 units):** {len(seams)}",
        "",
        "## Non-Euclidean Loop Seams",
        "When closing BFS spanning-tree loops, 6 edges disagree slightly (1.75 m – 7.50 m) because FromSoftware slightly nudged a handful of origin offsets between zones:",
        "",
        "| Map A | Map B | Delta (KF4 units) | Delta (Three.js m) | Max Error (m) |",
        "| --- | --- | --- | --- | --- |",
    ]
    for s in sorted(seams, key=lambda x: -x["maxErrorMeters"]):
        md_lines.append(
            f"| `{s['a']:03d}` | `{s['b']:03d}` | `{s['deltaKF4']}` | `{s['deltaMeters']}` | {s['maxErrorMeters']:.2f} m |"
        )
    md_lines += [
        "",
        "## Recommended BFS Extraction Order",
        "Seeded from **`099.map` (Palace of Oath Exterior)**, the New Game start. Tie-breaking orders canonical maps by Prima guide progression number before Forge alternate states (`018`, `019`).",
        "",
        "| # | Map | Area Name | Zone | Comp | Depth | Parent | World Offset (Three.js m) | Notes |",
        "| ---: | :---: | --- | --- | :---: | :---: | :---: | --- | --- |",
    ]
    for m in maps_out:
        parent_str = f"`{m['parent']:03d}`" if m["parent"] is not None else "ROOT"
        notes = []
        if m["variantOf"] is not None:
            notes.append(f"Story variant of `{m['variantOf']:03d}`")
        if m["component"] == 1 and m["parent"] is None:
            notes.append("Disconnected warp from `038`")
        md_lines.append(
            f"| {m['order']} | `{m['id']:03d}` | {m['name']} | {m['zone']} | {m['component']} | {m['depth']} | {parent_str} | `{m['worldOffset']}` | {'; '.join(notes)} |"
        )
    (EXTRACTOR_DIR / "MAP_EXTRACTION_ORDER.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")

    return full_graph


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Analyze KF4 map connectivity and build world graph")
    parser.add_argument("--iso", type=Path, default=DEFAULT_ISO_PATH, help="Path to KingsField_AncientCity.ISO")
    args = parser.parse_args()
    g = build_world_graph(args.iso)
    print(f"World graph built: {len(g['maps'])} maps, {len(g['components'])} components, {len(g['seams'])} loop seams.")
    print(f"Wrote: {DATA_DIR / 'world_graph.json'}")
    print(f"Wrote: {WEB_DIR / 'landmarks.json'}")
    print(f"Wrote: {EXTRACTOR_DIR / 'MAP_EXTRACTION_ORDER.md'}")
