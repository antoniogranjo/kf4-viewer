"""Parser for King's Field IV NNN.map files (header, origins, records, VIF1 PosedModelFile geometry).

Struct layouts & matrix conventions match ref/holyland:
  - decomp/src/game/map/map.h, map.c (Map_ParseFile, Map_PlaceRecordModels)
  - decomp/src/game/model/model.h, model_matrix.c (ModelMatrix_BuildPartLocal)
  - port/render/render.cpp (parse_block, take_batch)
  - port/math/libvu0.c (sceVu0RotMatrix*, sceVu0TransMatrix, sceVu0MulMatrix)
"""

from __future__ import annotations

import math
import struct
from dataclasses import dataclass

import numpy as np

BUFFER_A = 0x080
BUFFER_B = 0x240

RECORD_FLAG_SKYBOX = 0x80000000
RECORD_FLAG_HIDDEN = 0x40000000

# KF4 VU0 (+X right, +Y down, +Z forward) -> glTF/Three.js (+X right, +Y up, -Z forward)
# 180° rotation about X: det = +1, preserves right-handedness without mirroring.
COORD_SCALE = 0.01


@dataclass
class MapOrigin:
    index: int
    target_map: int
    offset: tuple[float, float, float]  # KF4 units (x, y, z)
    referenced: bool
    is_zero_unused: bool


@dataclass
class MapHeader:
    file_size: int
    record_models_offset: int
    record_collision_offset: int
    record_model_count: int
    record_count: int
    flag_block_count: int
    object_count: int
    spawn_count: int
    item_count: int
    fog_color: tuple[int, int, int]
    player_start: tuple[float, float, float]
    player_heading: float


@dataclass
class MapRecord:
    index: int
    position: tuple[float, float, float]
    rotation: tuple[float, float, float]
    scale: tuple[float, float, float]
    model_index: int
    collision_mesh_index: int
    needs_neighbour: int
    neighbour_origin_index: int
    flags: int
    box_lowest: tuple[float, float, float]
    box_highest: tuple[float, float, float]
    lowest: tuple[float, float, float]
    highest: tuple[float, float, float]


@dataclass
class ExtractedMesh:
    positions: np.ndarray  # (N, 3) float32 in glTF/Three.js Y-up meters
    normals: np.ndarray    # (N, 3) float32 unit normals in glTF/Three.js Y-up
    colors: np.ndarray     # (N, 3) uint8 RGB [0..255]
    indices: np.ndarray    # (M, 3) uint32 CCW triangle indices
    kf4_bbox_min: tuple[float, float, float]
    kf4_bbox_max: tuple[float, float, float]
    gltf_bbox_min: tuple[float, float, float]
    gltf_bbox_max: tuple[float, float, float]
    records_used: int
    records_skipped_sky: int
    records_skipped_hidden: int
    records_skipped_nomodel: int
    vif_errors: int
    winding_flipped_tris: int
    degenerate_tris_dropped: int
    aabb_checks: list[tuple[int, float, tuple[float, float, float], tuple[float, float, float]]]


def parse_header(data: bytes) -> MapHeader:
    file_size, rec_mod_off, rec_col_off = struct.unpack_from("<iii", data, 0x00)
    rec_mod_cnt = struct.unpack_from("<H", data, 0x2C)[0]
    rec_cnt, flag_cnt, obj_cnt, spn_cnt, itm_cnt = struct.unpack_from("<HHHHH", data, 0x3C)
    fog_r, fog_g, fog_b = data[0x50], data[0x51], data[0x52]
    px, py, pz, heading = struct.unpack_from("<ffff", data, 0x60)
    return MapHeader(
        file_size=file_size,
        record_models_offset=rec_mod_off,
        record_collision_offset=rec_col_off,
        record_model_count=rec_mod_cnt,
        record_count=rec_cnt,
        flag_block_count=flag_cnt,
        object_count=obj_cnt,
        spawn_count=spn_cnt,
        item_count=itm_cnt,
        fog_color=(fog_r, fog_g, fog_b),
        player_start=(px, py, pz),
        player_heading=heading,
    )


def parse_records(data: bytes, header: MapHeader) -> list[MapRecord]:
    records: list[MapRecord] = []
    for i in range(header.record_count):
        off = 0x17C0 + i * 0x80
        pos = struct.unpack_from("<fff", data, off + 0x00)
        rot = struct.unpack_from("<fff", data, off + 0x10)
        scl = struct.unpack_from("<fff", data, off + 0x20)
        midx, cidx = struct.unpack_from("<HH", data, off + 0x30)
        needs_nbr = data[off + 0x39]
        noi = data[off + 0x3A]
        rflags = struct.unpack_from("<I", data, off + 0x3C)[0]
        box_lo = struct.unpack_from("<fff", data, off + 0x40)
        box_hi = struct.unpack_from("<fff", data, off + 0x50)
        lo = struct.unpack_from("<fff", data, off + 0x60)
        hi = struct.unpack_from("<fff", data, off + 0x70)
        records.append(
            MapRecord(
                index=i,
                position=pos,
                rotation=rot,
                scale=scl,
                model_index=midx,
                collision_mesh_index=cidx,
                needs_neighbour=needs_nbr,
                neighbour_origin_index=noi,
                flags=rflags,
                box_lowest=box_lo,
                box_highest=box_hi,
                lowest=lo,
                highest=hi,
            )
        )
    return records


def parse_origins(data: bytes, header: MapHeader, records: list[MapRecord]) -> list[MapOrigin]:
    ref_indices = {r.neighbour_origin_index for r in records if r.neighbour_origin_index != 0xFF and r.neighbour_origin_index < 32}
    orig_off = 0x17C0 + header.record_count * 0x80 + header.flag_block_count * 0x40
    origins: list[MapOrigin] = []
    for i in range(32):
        ox, oy, oz, omap = struct.unpack_from("<fffH", data, orig_off + i * 0x10)
        is_zero_unused = omap == 0 and ox == 0.0 and oy == 0.0 and oz == 0.0
        origins.append(
            MapOrigin(
                index=i,
                target_map=omap,
                offset=(ox, oy, oz),
                referenced=(i in ref_indices),
                is_zero_unused=is_zero_unused,
            )
        )
    return origins


def _mat_rot_x(a: float) -> np.ndarray:
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0, 0], [0, c, -s, 0], [0, s, c, 0], [0, 0, 0, 1]], dtype=np.float64)


def _mat_rot_y(a: float) -> np.ndarray:
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s, 0], [0, 1, 0, 0], [-s, 0, c, 0], [0, 0, 0, 1]], dtype=np.float64)


def _mat_rot_z(a: float) -> np.ndarray:
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], dtype=np.float64)


def _mat_trans(t: tuple[float, float, float]) -> np.ndarray:
    m = np.eye(4, dtype=np.float64)
    m[0, 3], m[1, 3], m[2, 3] = t[0], t[1], t[2]
    return m


def _mat_scale(s: tuple[float, float, float]) -> np.ndarray:
    return np.diag([s[0], s[1], s[2], 1.0]).astype(np.float64)


def build_record_matrix(rec: MapRecord) -> np.ndarray:
    """Matches Map_PlaceRecordModels: S -> RotX -> RotY -> RotZ -> T (column-vector math)."""
    return (
        _mat_trans(rec.position)
        @ _mat_rot_z(rec.rotation[2])
        @ _mat_rot_y(rec.rotation[1])
        @ _mat_rot_x(rec.rotation[0])
        @ _mat_scale(rec.scale)
    )


def build_part_matrix(
    pos: tuple[float, float, float],
    rot: tuple[float, float, float],
    scl: tuple[float, float, float],
) -> np.ndarray:
    """Matches ModelMatrix_BuildPartLocal: S -> RotX -> RotZ -> RotY -> T (column-vector math)."""
    return (
        _mat_trans(pos)
        @ _mat_rot_y(rot[1])
        @ _mat_rot_z(rot[2])
        @ _mat_rot_x(rot[0])
        @ _mat_scale(scl)
    )


def kf4_to_gltf_point(p: tuple[float, float, float], scale: float = COORD_SCALE) -> list[float]:
    return [round(p[0] * scale, 4), round(-p[1] * scale, 4), round(-p[2] * scale, 4)]


def parse_vif_block(data: bytes, off: int, qwc: int) -> tuple[list[tuple[int, list]], int]:
    """Decode one ModelPartData VIF1 block into (ptype, vertices) batches.

    Each vertex is (pos4, norm4, st4, col4). Matches port/render/render.cpp parse_block.
    """
    end = off + qwc * 16
    pos = off
    cl, wl, mode = 1, 1, 0
    tops = BUFFER_A
    dbf = False
    row = [0, 0, 0, 0]
    mem: dict[int, list[int]] = {}
    batches: list[tuple[int, list]] = []
    errors = 0

    while pos < end:
        code = struct.unpack_from("<I", data, pos)[0]
        pos += 4
        cmd = (code >> 24) & 0x7F
        num = (code >> 16) & 0xFF
        imm = code & 0xFFFF

        if cmd >= 0x60:
            n = num if num else 256
            vn = (cmd >> 2) & 3
            vl = cmd & 3
            masked = (cmd & 0x10) != 0
            usn = (imm >> 14) & 1
            flg = (imm >> 15) & 1
            if masked or wl == 0 or cl < wl:
                errors += 1
                break
            bits = 16 if vl == 3 else (vn + 1) * (32 >> vl)
            need_words = (n * bits + 31) // 32
            if pos + need_words * 4 > end:
                errors += 1
                break
            addr = (imm & 0x3FF) + (tops if flg else 0)
            p0 = pos
            if vl == 3:
                for k in range(n):
                    q = (addr + (k // wl) * cl + (k % wl)) & 0x3FF
                    h = struct.unpack_from("<H", data, p0 + k * 2)[0]
                    v = [
                        (h & 0x1F) << 3,
                        ((h >> 5) & 0x1F) << 3,
                        ((h >> 10) & 0x1F) << 3,
                        ((h >> 15) & 1) << 7,
                    ]
                    if mode == 1:
                        v = [(v[j] + row[j]) & 0xFFFFFFFF for j in range(4)]
                    elif mode == 2:
                        row = [(row[j] + v[j]) & 0xFFFFFFFF for j in range(4)]
                        v = list(row)
                    mem[q] = v
            else:
                esize = 4 >> vl
                cnt = vn + 1
                if vl == 0:
                    fmt_ch = "I" if usn else "i"
                elif vl == 1:
                    fmt_ch = "H" if usn else "h"
                else:
                    fmt_ch = "B" if usn else "b"
                total_elems = n * cnt
                unpacked = struct.unpack_from(f"<{total_elems}{fmt_ch}", data, p0)
                for k in range(n):
                    q = (addr + (k // wl) * cl + (k % wl)) & 0x3FF
                    base = k * cnt
                    if vn == 0:
                        val = unpacked[base]
                        v = [val, val, val, val]
                    elif vn == 1:
                        v = [unpacked[base], unpacked[base + 1], unpacked[base], unpacked[base + 1]]
                    elif vn == 2:
                        v = [unpacked[base], unpacked[base + 1], unpacked[base + 2], 0]
                    else:
                        v = [unpacked[base], unpacked[base + 1], unpacked[base + 2], unpacked[base + 3]]
                    if mode == 1:
                        v = [(v[j] + row[j]) & 0xFFFFFFFF for j in range(4)]
                    elif mode == 2:
                        row = [(row[j] + v[j]) & 0xFFFFFFFF for j in range(4)]
                        v = list(row)
                    mem[q] = v
            pos += need_words * 4
        elif cmd in (0x00, 0x06, 0x07, 0x10, 0x11, 0x13):
            pass
        elif cmd == 0x01:  # STCYCL
            cl = imm & 0xFF
            wl = (imm >> 8) & 0xFF
        elif cmd == 0x05:  # STMOD
            mode = imm & 3
        elif cmd in (0x14, 0x15, 0x17):  # MSCAL / MSCALF / MSCNT
            tag = mem.get(tops)
            if tag is None:
                errors += 1
            else:
                tag0 = (tag[0] & 0xFFFFFFFF) | ((tag[1] & 0xFFFFFFFF) << 32)
                nloop = tag0 & 0x7FFF
                prim = (tag0 >> 47) & 0x7FF
                ptype = prim & 7
                verts = []
                for k in range(nloop):
                    p = mem.get((tops + 1 + 4 * k) & 0x3FF)
                    nrm = mem.get((tops + 2 + 4 * k) & 0x3FF)
                    col = mem.get((tops + 4 + 4 * k) & 0x3FF)
                    if p is None or nrm is None:
                        errors += 1
                        break
                    if col is None:
                        col = [128, 128, 128, 128]
                    verts.append((p, nrm, col))
                else:
                    batches.append((ptype, verts))
            dbf = not dbf
            tops = BUFFER_B if dbf else BUFFER_A
        elif cmd == 0x20:  # STMASK
            pos += 4
        elif cmd == 0x30:  # STROW
            if pos + 16 > end:
                errors += 1
                break
            row = list(struct.unpack_from("<4I", data, pos))
            pos += 16
        elif cmd == 0x31:  # STCOL
            pos += 16
        else:
            errors += 1
            break

    return batches, errors


# Canonical boss chr.prm type IDs (from ref/holyland/game/automap_guide.c)
BOSS_NAMES: dict[int, str] = {
    7: "Giant Spider",
    15: "Fire Lord",
    34: "Earth King",
    45: "Widda Queen",
    57: "Ancient King",
    64: "Giant Leader",
    71: "Dark Succubus",
    72: "Dark Knight",
    74: "Fire Genie",
    78: "Dark Sorcerer",
    99: "The Dark One",
}


def build_object_matrix(
    pos: tuple[float, float, float],
    rot: tuple[float, float, float],
    scl: tuple[float, float, float],
) -> np.ndarray:
    """Matches ModelMatrix_Build: S -> RotZ -> RotX -> RotY -> T (column-vector math)."""
    return (
        _mat_trans(pos)
        @ _mat_rot_y(rot[1])
        @ _mat_rot_x(rot[0])
        @ _mat_rot_z(rot[2])
        @ _mat_scale(scl)
    )


def deduplicate_mesh(
    positions: np.ndarray,
    normals: np.ndarray,
    colors: np.ndarray,
    indices: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Exact vertex deduplication on quantized (position, normal, color) tuples."""
    if positions.shape[0] == 0 or indices.shape[0] == 0:
        return positions, normals, colors, indices

    pq = np.rint(positions.astype(np.float64) * 10000.0).astype(np.int32)
    nq = np.rint(normals.astype(np.float64) * 1000.0).astype(np.int16)
    cu = colors.astype(np.uint8, copy=False)

    n = positions.shape[0]
    key_dtype = np.dtype([
        ("px", np.int32), ("py", np.int32), ("pz", np.int32),
        ("nx", np.int16), ("ny", np.int16), ("nz", np.int16),
        ("r", np.uint8), ("g", np.uint8), ("b", np.uint8),
    ])
    keys = np.empty(n, dtype=key_dtype)
    keys["px"], keys["py"], keys["pz"] = pq[:, 0], pq[:, 1], pq[:, 2]
    keys["nx"], keys["ny"], keys["nz"] = nq[:, 0], nq[:, 1], nq[:, 2]
    keys["r"], keys["g"], keys["b"] = cu[:, 0], cu[:, 1], cu[:, 2]

    _uniq, first_idx, inv = np.unique(keys, return_index=True, return_inverse=True)
    new_pos = positions[first_idx].astype(np.float32, copy=False)
    new_nrm = normals[first_idx].astype(np.float32, copy=False)
    new_col = colors[first_idx].astype(np.uint8, copy=False)
    new_idx = inv[indices].astype(np.uint32)

    # Drop any triangles collapsed to duplicate vertex indices
    keep = (new_idx[:, 0] != new_idx[:, 1]) & (new_idx[:, 1] != new_idx[:, 2]) & (new_idx[:, 2] != new_idx[:, 0])
    new_idx = new_idx[keep]
    return new_pos, new_nrm, new_col, new_idx


def _finalize_geometry(
    pos_chunks: list[np.ndarray],
    nrm_chunks: list[np.ndarray],
    col_chunks: list[np.ndarray],
    idx_chunks: list[np.ndarray],
    scale: float,
    dedup: bool,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, int, int]:
    all_p_kf4 = np.concatenate(pos_chunks, axis=0)
    all_n_kf4 = np.concatenate(nrm_chunks, axis=0)
    all_c = np.concatenate(col_chunks, axis=0)
    all_i = np.concatenate(idx_chunks, axis=0)

    # Convert KF4 (+X right, +Y down, +Z forward) -> glTF (+X right, +Y up, -Z forward)
    all_p = np.empty_like(all_p_kf4, dtype=np.float32)
    all_p[:, 0] = (all_p_kf4[:, 0] * scale).astype(np.float32)
    all_p[:, 1] = (-all_p_kf4[:, 1] * scale).astype(np.float32)
    all_p[:, 2] = (-all_p_kf4[:, 2] * scale).astype(np.float32)

    all_n = np.empty_like(all_n_kf4, dtype=np.float32)
    all_n[:, 0] = all_n_kf4[:, 0].astype(np.float32)
    all_n[:, 1] = (-all_n_kf4[:, 1]).astype(np.float32)
    all_n[:, 2] = (-all_n_kf4[:, 2]).astype(np.float32)

    # Winding verification & degenerate drop
    p0 = all_p[all_i[:, 0]]
    p1 = all_p[all_i[:, 1]]
    p2 = all_p[all_i[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    area2 = np.linalg.norm(fn, axis=1)
    keep = area2 > 1e-10
    dropped = int(np.sum(~keep))
    all_i = all_i[keep]
    fn = fn[keep]

    vn_avg = all_n[all_i[:, 0]] + all_n[all_i[:, 1]] + all_n[all_i[:, 2]]
    dots = np.einsum("ij,ij->i", fn, vn_avg)
    flip = dots < 0.0
    flipped_count = int(np.sum(flip))
    if flipped_count:
        tmp = all_i[flip, 1].copy()
        all_i[flip, 1] = all_i[flip, 2]
        all_i[flip, 2] = tmp

    all_i = all_i.astype(np.uint32)
    if dedup:
        all_p, all_n, all_c, all_i = deduplicate_mesh(all_p, all_n, all_c, all_i)
    return all_p, all_n, all_c, all_i, flipped_count, dropped


def extract_map_objects_mesh(
    data: bytes,
    obj_prm: bytes,
    scale: float = COORD_SCALE,
    dedup: bool = True,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, int, int] | None:
    """Extract all static plain (non-skinned) MapObjects placed in a map.

    Returns (positions, normals, colors, indices, objects_used, vif_errors) or None if empty.
    """
    header = parse_header(data)
    obj_mod_off = struct.unpack_from("<i", data, 0x0C)[0]
    plain_cnt = struct.unpack_from("<H", data, 0x30)[0]
    if plain_cnt == 0 or header.object_count == 0 or obj_mod_off <= 0:
        return None

    # Walk plain_object_model_count pairs of (PosedModelFile, texture_block)
    model_offsets: list[tuple[int, int]] = []
    cur = obj_mod_off
    for _ in range(plain_cnt):
        if cur + 8 > len(data):
            break
        msz = struct.unpack_from("<i", data, cur)[0]
        if msz <= 0 or cur + msz + 4 > len(data):
            break
        model_offsets.append((cur, msz))
        cur += msz
        tsz = struct.unpack_from("<i", data, cur)[0]
        cur += tsz

    obj_off = 0x17C0 + header.record_count * 0x80 + header.flag_block_count * 0x40 + 0x200
    pos_chunks: list[np.ndarray] = []
    nrm_chunks: list[np.ndarray] = []
    col_chunks: list[np.ndarray] = []
    idx_chunks: list[np.ndarray] = []
    vertex_cursor = 0
    objects_used = 0
    vif_errors = 0

    for oi in range(header.object_count):
        oo = obj_off + oi * 0x80
        pos = struct.unpack_from("<fff", data, oo + 0x00)
        rot = struct.unpack_from("<fff", data, oo + 0x10)
        scl = struct.unpack_from("<fff", data, oo + 0x20)
        def_idx, mod_idx = struct.unpack_from("<HH", data, oo + 0x30)
        if def_idx * 0x80 + 0x80 > len(obj_prm):
            continue
        def_word = struct.unpack_from("<I", obj_prm, def_idx * 0x80)[0]
        def_mod = struct.unpack_from("<H", obj_prm, def_idx * 0x80 + 4)[0]
        if def_mod == 0xFFFF or (def_word & 0x100) != 0:
            continue
        if mod_idx >= len(model_offsets):
            continue
        if scl[0] == 0.0 and scl[1] == 0.0 and scl[2] == 0.0:
            continue

        mo, _msz = model_offsets[mod_idx]
        part_count = struct.unpack_from("<H", data, mo + 0x04)[0]
        m_obj = build_object_matrix(pos, rot, scl)
        obj_added = False

        for pi in range(part_count):
            po = mo + 0x10 + pi * 0x30
            p_pos = struct.unpack_from("<fff", data, po + 0x00)
            p_rot = struct.unpack_from("<fff", data, po + 0x0C)
            p_scl = struct.unpack_from("<fff", data, po + 0x18)
            data_off, data_cnt = struct.unpack_from("<iH", data, po + 0x24)
            if p_scl[0] == 0.0 and p_scl[1] == 0.0 and p_scl[2] == 0.0:
                continue

            m_part = build_part_matrix(p_pos, p_rot, p_scl)
            m_comb = m_obj @ m_part
            r3 = m_comb[:3, :3]
            t3 = m_comb[:3, 3]
            try:
                nrm_mat = np.linalg.inv(r3).T
            except np.linalg.LinAlgError:
                nrm_mat = r3

            bo = mo + data_off
            for _bi in range(data_cnt):
                qwc = struct.unpack_from("<H", data, bo)[0]
                batches, errs = parse_vif_block(data, bo + 0x10, qwc)
                vif_errors += errs
                for ptype, verts in batches:
                    n = len(verts)
                    if n < 3:
                        continue
                    tris = []
                    for k in range(2, n):
                        if ptype == 3 and (k % 3) != 2:
                            continue
                        if verts[k][1][3] & 0x8000:
                            continue
                        if ptype == 3 or ptype == 4:
                            a, b = k - 2, k - 1
                        elif ptype == 5:
                            a, b = 0, k - 1
                        else:
                            continue
                        tris.append((a, b, k))
                    if not tris:
                        continue
                    vp = np.array([v[0][:3] for v in verts], dtype=np.float64)
                    vn = np.array([v[1][:3] for v in verts], dtype=np.float64) / 4096.0
                    vc = np.array([v[2][:3] for v in verts], dtype=np.float64)
                    world_p = vp @ r3.T + t3
                    world_n = vn @ nrm_mat.T
                    nlen = np.linalg.norm(world_n, axis=1, keepdims=True)
                    world_n = np.where(nlen > 1e-8, world_n / np.maximum(nlen, 1e-8), np.array([0.0, -1.0, 0.0]))
                    vc_u8 = np.clip(np.rint(vc), 0, 255).astype(np.uint8)
                    ti = np.array(tris, dtype=np.int64) + vertex_cursor
                    pos_chunks.append(world_p)
                    nrm_chunks.append(world_n)
                    col_chunks.append(vc_u8)
                    idx_chunks.append(ti)
                    vertex_cursor += n
                    obj_added = True
                bo += (qwc + 1) * 16
        if obj_added:
            objects_used += 1

    if not idx_chunks:
        return None
    all_p, all_n, all_c, all_i, _flipped, _dropped = _finalize_geometry(
        pos_chunks, nrm_chunks, col_chunks, idx_chunks, scale=scale, dedup=dedup
    )
    if all_i.shape[0] == 0:
        return None
    return all_p, all_n, all_c, all_i, objects_used, vif_errors


def extract_map_liquids(
    data: bytes,
    scale: float = COORD_SCALE,
    y_lift: float = 0.06,
) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """Extract water, lava, and poison surfaces from CollisionMesh strips in glTF Y-up meters.

    Returns dict mapping kind ('water'|'lava'|'poison') -> (positions Nx3 float32, indices Mx3 uint32).
    """
    header = parse_header(data)
    records = parse_records(data, header)
    max_cidx = max((r.collision_mesh_index for r in records if r.collision_mesh_index != 0xFFFF), default=-1)
    if max_cidx < 0 or header.record_collision_offset <= 0:
        return {}

    c_offs: list[int] = []
    cur = header.record_collision_offset
    for _ in range(max_cidx + 1):
        if cur + 0x50 > len(data):
            break
        msz = struct.unpack_from("<i", data, cur + 0x14)[0]
        if msz < 0x50:
            break
        c_offs.append(cur)
        cur += msz

    buckets: dict[str, list[tuple[np.ndarray, np.ndarray, np.ndarray]]] = {
        "water": [],
        "lava": [],
        "poison": [],
    }

    for rec in records:
        if rec.collision_mesh_index == 0xFFFF or rec.collision_mesh_index >= len(c_offs):
            continue
        if rec.flags & RECORD_FLAG_HIDDEN:
            continue

        at = c_offs[rec.collision_mesh_index]
        strip_cnt, _s_off, _p_off, pt_cnt = struct.unpack_from("<IIII", data, at)
        if pt_cnt == 0:
            continue
        pcur = at + 0x50
        valid = True
        for _ in range(strip_cnt):
            if pcur + 0x20 > len(data):
                valid = False
                break
            n = struct.unpack_from("<H", data, pcur)[0]
            pcur += 0x20 + n * 16
        if not valid or pcur + pt_cnt * 16 > len(data):
            continue
        pts_off = pcur

        pts_local = np.frombuffer(data, dtype=np.float32, count=pt_cnt * 4, offset=pts_off).reshape(-1, 4)[:, :3]
        m_rec = build_record_matrix(rec)
        r3 = m_rec[:3, :3]
        t3 = m_rec[:3, 3]
        pts_kf4 = pts_local.astype(np.float64) @ r3.T + t3
        pts_gltf = np.empty_like(pts_kf4, dtype=np.float32)
        pts_gltf[:, 0] = (pts_kf4[:, 0] * scale).astype(np.float32)
        pts_gltf[:, 1] = (-pts_kf4[:, 1] * scale + y_lift).astype(np.float32)
        pts_gltf[:, 2] = (-pts_kf4[:, 2] * scale).astype(np.float32)

        haz_off, wat_off = struct.unpack_from("<II", data, at + 0x28)
        haz_cnt, wat_cnt = struct.unpack_from("<HH", data, at + 0x40)

        for soff, scnt, is_water in ((wat_off, wat_cnt, True), (haz_off, haz_cnt, False)):
            if scnt == 0 or soff == 0:
                continue
            scur = at + soff
            for _ in range(scnt):
                if scur + 0x20 > len(data):
                    break
                n = struct.unpack_from("<H", data, scur)[0]
                if scur + 0x20 + n * 16 > len(data):
                    break
                for k in range(2, n):
                    idx0 = struct.unpack_from("<I", data, scur + 0x20 + (k - 2) * 16)[0]
                    idx1 = struct.unpack_from("<I", data, scur + 0x20 + (k - 1) * 16)[0]
                    idx2 = struct.unpack_from("<I", data, scur + 0x20 + k * 16)[0]
                    if idx0 >= pt_cnt or idx1 >= pt_cnt or idx2 >= pt_cnt:
                        continue
                    if is_water:
                        kind = "water"
                    else:
                        m0, m1, m2 = struct.unpack_from("<iii", data, scur + 0x20 + (k - 2) * 16 + 4)
                        eff = m0 if (0 <= m0 < 8 and m1 == 0xFF and m2 == 0xFF) else 6
                        if eff == 4:
                            kind = "lava"
                        elif 1 <= eff <= 3:
                            kind = "poison"
                        else:
                            continue
                    p0, p1, p2 = pts_gltf[idx0], pts_gltf[idx1], pts_gltf[idx2]
                    ny = float(np.cross(p1 - p0, p2 - p0)[1])
                    if abs(ny) < 1e-8 and np.linalg.norm(np.cross(p1 - p0, p2 - p0)) < 1e-6:
                        continue
                    if ny < 0.0:
                        buckets[kind].append((p0, p2, p1))
                    else:
                        buckets[kind].append((p0, p1, p2))
                scur += 0x20 + n * 16

    out: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for kind, tris in buckets.items():
        if not tris:
            continue
        arr = np.array(tris, dtype=np.float32).reshape(-1, 3)
        idx = np.arange(arr.shape[0], dtype=np.uint32).reshape(-1, 3)
        out[kind] = (arr, idx)
    return out


def extract_map_pois(data: bytes, obj_prm: bytes) -> list[dict]:
    """Extract high-signal POIs (Save Points, Symbols of Passage & Boss Chambers) in local KF4 coordinates."""
    header = parse_header(data)
    pois: list[dict] = []

    obj_off = 0x17C0 + header.record_count * 0x80 + header.flag_block_count * 0x40 + 0x200
    for oi in range(header.object_count):
        oo = obj_off + oi * 0x80
        px, py, pz = struct.unpack_from("<fff", data, oo)
        def_idx = struct.unpack_from("<H", data, oo + 0x30)[0]
        if def_idx * 0x80 + 0x80 <= len(obj_prm):
            def_word = struct.unpack_from("<I", obj_prm, def_idx * 0x80)[0]
            kind = def_word & 0xFF
            if kind == 20:
                pois.append(
                    {
                        "type": "save",
                        "name": "Save Point",
                        "localKF4": [round(px, 2), round(py, 2), round(pz, 2)],
                    }
                )
            elif kind == 12:
                pois.append(
                    {
                        "type": "passage",
                        "name": "Symbol of Passage",
                        "localKF4": [round(px, 2), round(py, 2), round(pz, 2)],
                    }
                )

    spn_off = obj_off + header.object_count * 0x80
    for si in range(header.spawn_count):
        so = spn_off + si * 0x60
        px, py, pz = struct.unpack_from("<fff", data, so)
        tid = struct.unpack_from("<H", data, so + 0x30)[0]
        if tid in BOSS_NAMES:
            pois.append(
                {
                    "type": "boss",
                    "name": BOSS_NAMES[tid],
                    "entityType": tid,
                    "localKF4": [round(px, 2), round(py, 2), round(pz, 2)],
                }
            )
    return pois


def extract_map_mesh(
    data: bytes,
    include_skybox: bool = False,
    include_hidden: bool = False,
    scale: float = COORD_SCALE,
    verify_aabb: bool = False,
    dedup: bool = True,
) -> ExtractedMesh:
    """Extract all visual geometry from a NNN.map buffer into Y-up Three.js/glTF arrays."""
    header = parse_header(data)
    records = parse_records(data, header)

    # Index PosedModelFile blocks back to back
    model_offsets: list[tuple[int, int]] = []
    cur = header.record_models_offset
    for _ in range(header.record_model_count):
        msize = struct.unpack_from("<i", data, cur)[0]
        model_offsets.append((cur, msize))
        cur += msize

    pos_chunks: list[np.ndarray] = []
    nrm_chunks: list[np.ndarray] = []
    col_chunks: list[np.ndarray] = []
    idx_chunks: list[np.ndarray] = []
    vertex_cursor = 0

    records_used = 0
    skipped_sky = 0
    skipped_hidden = 0
    skipped_nomodel = 0
    vif_errors = 0
    aabb_checks: list[tuple[int, float, tuple[float, float, float], tuple[float, float, float]]] = []

    kf4_min = np.array([np.inf, np.inf, np.inf], dtype=np.float64)
    kf4_max = np.array([-np.inf, -np.inf, -np.inf], dtype=np.float64)

    for rec in records:
        if rec.model_index == 0xFFFF or rec.model_index >= len(model_offsets):
            skipped_nomodel += 1
            continue
        if (rec.flags & RECORD_FLAG_SKYBOX) and not include_skybox:
            skipped_sky += 1
            continue
        if (rec.flags & RECORD_FLAG_HIDDEN) and not include_hidden:
            skipped_hidden += 1
            continue

        mo, _msz = model_offsets[rec.model_index]
        part_count = struct.unpack_from("<H", data, mo + 0x04)[0]
        m_rec = build_record_matrix(rec)

        rec_pos_list: list[np.ndarray] = []
        rec_nrm_list: list[np.ndarray] = []
        rec_col_list: list[np.ndarray] = []
        rec_idx_list: list[np.ndarray] = []
        rec_vert_cursor = 0

        for pi in range(part_count):
            po = mo + 0x10 + pi * 0x30
            p_pos = struct.unpack_from("<fff", data, po + 0x00)
            p_rot = struct.unpack_from("<fff", data, po + 0x0C)
            p_scl = struct.unpack_from("<fff", data, po + 0x18)
            data_off, data_cnt = struct.unpack_from("<iH", data, po + 0x24)

            if p_scl[0] == 0.0 and p_scl[1] == 0.0 and p_scl[2] == 0.0:
                continue

            m_part = build_part_matrix(p_pos, p_rot, p_scl)
            m_comb = m_rec @ m_part
            r3 = m_comb[:3, :3]
            t3 = m_comb[:3, 3]
            try:
                nrm_mat = np.linalg.inv(r3).T
            except np.linalg.LinAlgError:
                nrm_mat = r3

            bo = mo + data_off
            for _bi in range(data_cnt):
                qwc = struct.unpack_from("<H", data, bo)[0]
                batches, errs = parse_vif_block(data, bo + 0x10, qwc)
                vif_errors += errs
                for ptype, verts in batches:
                    n = len(verts)
                    if n < 3:
                        continue
                    # Build triangle index triples matching render.cpp
                    tris = []
                    for k in range(2, n):
                        if ptype == 3 and (k % 3) != 2:
                            continue
                        if verts[k][1][3] & 0x8000:  # ADC / strip cut
                            continue
                        if ptype == 3:
                            a, b = k - 2, k - 1
                        elif ptype == 4:
                            a, b = k - 2, k - 1
                        elif ptype == 5:
                            a, b = 0, k - 1
                        else:
                            continue
                        tris.append((a, b, k))
                    if not tris:
                        continue

                    vp = np.array([v[0][:3] for v in verts], dtype=np.float64)
                    vn = np.array([v[1][:3] for v in verts], dtype=np.float64) / 4096.0
                    vc = np.array([v[2][:3] for v in verts], dtype=np.float64)

                    world_p = vp @ r3.T + t3
                    world_n = vn @ nrm_mat.T
                    nlen = np.linalg.norm(world_n, axis=1, keepdims=True)
                    world_n = np.where(nlen > 1e-8, world_n / np.maximum(nlen, 1e-8), np.array([0.0, -1.0, 0.0]))
                    vc_u8 = np.clip(np.rint(vc), 0, 255).astype(np.uint8)

                    ti = np.array(tris, dtype=np.int64) + rec_vert_cursor
                    rec_pos_list.append(world_p)
                    rec_nrm_list.append(world_n)
                    rec_col_list.append(vc_u8)
                    rec_idx_list.append(ti)
                    rec_vert_cursor += n
                bo += (qwc + 1) * 16

        if not rec_idx_list:
            continue

        records_used += 1
        rp = np.concatenate(rec_pos_list, axis=0)
        rn = np.concatenate(rec_nrm_list, axis=0)
        rc = np.concatenate(rec_col_list, axis=0)
        ri = np.concatenate(rec_idx_list, axis=0)

        rmin = rp.min(axis=0)
        rmax = rp.max(axis=0)
        kf4_min = np.minimum(kf4_min, rmin)
        kf4_max = np.maximum(kf4_max, rmax)

        if verify_aabb:
            # Compare against MapRecordBounds.box_lowest/box_highest (0x40/0x50: visual mesh AABB)
            lo_err = float(np.max(np.abs(rmin - np.array(rec.box_lowest))))
            hi_err = float(np.max(np.abs(rmax - np.array(rec.box_highest))))
            max_err = max(lo_err, hi_err)
            aabb_checks.append((rec.index, max_err, tuple(rmin), tuple(rmax)))

        pos_chunks.append(rp)
        nrm_chunks.append(rn)
        col_chunks.append(rc)
        idx_chunks.append(ri + vertex_cursor)
        vertex_cursor += rp.shape[0]

    if not idx_chunks:
        raise ValueError("No geometry extracted from map")

    all_p, all_n, all_c, all_i, flipped_count, dropped = _finalize_geometry(
        pos_chunks, nrm_chunks, col_chunks, idx_chunks, scale=scale, dedup=dedup
    )
    gmin = all_p.min(axis=0)
    gmax = all_p.max(axis=0)

    return ExtractedMesh(
        positions=all_p,
        normals=all_n,
        colors=all_c,
        indices=all_i,
        kf4_bbox_min=tuple(float(x) for x in kf4_min),
        kf4_bbox_max=tuple(float(x) for x in kf4_max),
        gltf_bbox_min=tuple(float(x) for x in gmin),
        gltf_bbox_max=tuple(float(x) for x in gmax),
        records_used=records_used,
        records_skipped_sky=skipped_sky,
        records_skipped_hidden=skipped_hidden,
        records_skipped_nomodel=skipped_nomodel,
        vif_errors=vif_errors,
        winding_flipped_tris=flipped_count,
        degenerate_tris_dropped=dropped,
        aabb_checks=aabb_checks,
    )
