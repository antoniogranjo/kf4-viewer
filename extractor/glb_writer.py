"""Zero-dependency glTF 2.0 binary (.glb) writer and validator supporting multiple named meshes."""

from __future__ import annotations

import json
import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np

GLB_MAGIC = 0x46546C67  # b"glTF"
GLB_VERSION = 2
CHUNK_JSON = 0x4E4F534A  # b"JSON"
CHUNK_BIN = 0x004E4942   # b"BIN\0"


@dataclass
class MeshData:
    name: str
    positions: np.ndarray  # (N, 3) float32
    normals: np.ndarray    # (N, 3) float32
    colors: np.ndarray     # (N, 3) uint8
    indices: np.ndarray    # (M, 3) uint32
    double_sided: bool = False


def _pad4(data: bytes, pad_byte: bytes) -> bytes:
    rem = len(data) % 4
    return data if rem == 0 else data + pad_byte * (4 - rem)


def write_glb_meshes(
    out_path: str | Path,
    meshes: list[MeshData],
    scene_name: str = "KF4Map",
) -> Path:
    """Write one or more named meshes as separate nodes into a single glTF 2.0 binary (.glb)."""
    if not meshes:
        raise ValueError("write_glb_meshes requires at least one mesh")

    bin_parts: list[bytes] = []
    bin_offset = 0
    buffer_views: list[dict] = []
    accessors: list[dict] = []
    materials: list[dict] = []
    gltf_meshes: list[dict] = []
    nodes: list[dict] = []

    for mi, md in enumerate(meshes):
        pos = np.ascontiguousarray(md.positions, dtype=np.float32)
        nrm = np.ascontiguousarray(md.normals, dtype=np.float32)
        col = np.ascontiguousarray(md.colors, dtype=np.uint8)
        idx_flat = np.ascontiguousarray(md.indices.reshape(-1))
        vert_count = int(pos.shape[0])
        idx_count = int(idx_flat.shape[0])

        if vert_count <= 65535:
            idx_arr = idx_flat.astype(np.uint16, copy=False)
            idx_component_type = 5123  # UNSIGNED_SHORT
        else:
            idx_arr = idx_flat.astype(np.uint32, copy=False)
            idx_component_type = 5125  # UNSIGNED_INT

        bv_base = len(buffer_views)
        acc_base = len(accessors)

        for arr, target in ((pos, 34962), (nrm, 34962), (col, 34962), (idx_arr, 34963)):
            raw = arr.tobytes()
            padded = _pad4(raw, b"\0")
            buffer_views.append(
                {
                    "buffer": 0,
                    "byteOffset": bin_offset,
                    "byteLength": len(raw),
                    "target": target,
                }
            )
            bin_parts.append(padded)
            bin_offset += len(padded)

        pmin = [float(x) for x in pos.min(axis=0)]
        pmax = [float(x) for x in pos.max(axis=0)]

        accessors.extend(
            [
                {
                    "bufferView": bv_base + 0,
                    "componentType": 5126,
                    "count": vert_count,
                    "type": "VEC3",
                    "min": pmin,
                    "max": pmax,
                },
                {
                    "bufferView": bv_base + 1,
                    "componentType": 5126,
                    "count": vert_count,
                    "type": "VEC3",
                },
                {
                    "bufferView": bv_base + 2,
                    "componentType": 5121,
                    "normalized": True,
                    "count": vert_count,
                    "type": "VEC3",
                },
                {
                    "bufferView": bv_base + 3,
                    "componentType": idx_component_type,
                    "count": idx_count,
                    "type": "SCALAR",
                },
            ]
        )

        materials.append(
            {
                "name": f"{md.name}_mat",
                "doubleSided": bool(md.double_sided),
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.92,
                },
            }
        )
        gltf_meshes.append(
            {
                "name": md.name,
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": acc_base + 0,
                            "NORMAL": acc_base + 1,
                            "COLOR_0": acc_base + 2,
                        },
                        "indices": acc_base + 3,
                        "material": mi,
                        "mode": 4,
                    }
                ],
            }
        )
        nodes.append({"name": md.name, "mesh": mi})

    bin_blob = b"".join(bin_parts)
    gltf = {
        "asset": {"version": "2.0", "generator": "kf4-viewer/extractor"},
        "scene": 0,
        "scenes": [{"name": scene_name, "nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "materials": materials,
        "meshes": gltf_meshes,
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }

    json_bytes = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)

    dst = Path(out_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    with dst.open("wb") as f:
        f.write(struct.pack("<III", GLB_MAGIC, GLB_VERSION, total_len))
        f.write(struct.pack("<II", len(json_bytes), CHUNK_JSON))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_blob), CHUNK_BIN))
        f.write(bin_blob)
    return dst


def write_glb(
    out_path: str | Path,
    positions: np.ndarray,
    normals: np.ndarray,
    colors: np.ndarray,
    indices: np.ndarray,
    name: str = "KF4Map",
    double_sided: bool = False,
) -> Path:
    """Write a single-mesh glTF 2.0 binary file."""
    return write_glb_meshes(
        out_path,
        [MeshData(name=name, positions=positions, normals=normals, colors=colors, indices=indices, double_sided=double_sided)],
        scene_name=name,
    )


def validate_glb(path: str | Path) -> dict:
    """Validate GLB framing, every mesh's buffer bounds, index range, and finiteness."""
    p = Path(path)
    raw = p.read_bytes()
    if len(raw) < 28:
        raise ValueError(f"{p}: too small ({len(raw)} bytes)")
    magic, version, total_len = struct.unpack_from("<III", raw, 0)
    if magic != GLB_MAGIC or version != GLB_VERSION or total_len != len(raw):
        raise ValueError(f"{p}: invalid GLB header")

    j_len, j_type = struct.unpack_from("<II", raw, 12)
    if j_type != CHUNK_JSON:
        raise ValueError(f"{p}: missing JSON chunk")
    gltf = json.loads(raw[20 : 20 + j_len].decode("utf-8"))

    b_off = 20 + j_len
    b_len, b_type = struct.unpack_from("<II", raw, b_off)
    if b_type != CHUNK_BIN or b_off + 8 + b_len != len(raw):
        raise ValueError(f"{p}: invalid BIN chunk")
    bin_data = raw[b_off + 8 : b_off + 8 + b_len]

    bvs = gltf["bufferViews"]
    accs = gltf["accessors"]
    total_verts = 0
    total_tris = 0
    gmin = np.array([np.inf, np.inf, np.inf], dtype=np.float32)
    gmax = np.array([-np.inf, -np.inf, -np.inf], dtype=np.float32)

    for mesh in gltf["meshes"]:
        for prim in mesh["primitives"]:
            pos_acc = accs[prim["attributes"]["POSITION"]]
            pos_bv = bvs[pos_acc["bufferView"]]
            pos = np.frombuffer(
                bin_data, dtype=np.float32, count=pos_acc["count"] * 3, offset=pos_bv["byteOffset"]
            ).reshape(-1, 3)
            if not np.all(np.isfinite(pos)):
                raise ValueError(f"{p}: non-finite POSITION values in {mesh.get('name')}")

            idx_acc = accs[prim["indices"]]
            idx_bv = bvs[idx_acc["bufferView"]]
            idtype = np.uint16 if idx_acc["componentType"] == 5123 else np.uint32
            idx = np.frombuffer(bin_data, dtype=idtype, count=idx_acc["count"], offset=idx_bv["byteOffset"])
            if idx.size > 0 and int(idx.max()) >= pos_acc["count"]:
                raise ValueError(f"{p}: index out of bounds in {mesh.get('name')} ({idx.max()} >= {pos_acc['count']})")

            total_verts += int(pos_acc["count"])
            total_tris += int(idx_acc["count"] // 3)
            if pos.size > 0:
                gmin = np.minimum(gmin, pos.min(axis=0))
                gmax = np.maximum(gmax, pos.max(axis=0))

    return {
        "bytes": len(raw),
        "meshes": len(gltf["meshes"]),
        "vertices": total_verts,
        "triangles": total_tris,
        "min": [round(float(x), 3) for x in gmin],
        "max": [round(float(x), 3) for x in gmax],
    }
