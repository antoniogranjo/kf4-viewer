"""Zero-dependency glTF 2.0 binary (.glb) writer and validator."""

from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np

GLB_MAGIC = 0x46546C67  # b"glTF"
GLB_VERSION = 2
CHUNK_JSON = 0x4E4F534A  # b"JSON"
CHUNK_BIN = 0x004E4942   # b"BIN\0"


def _pad4(data: bytes, pad_byte: bytes) -> bytes:
    rem = len(data) % 4
    return data if rem == 0 else data + pad_byte * (4 - rem)


def write_glb(
    out_path: str | Path,
    positions: np.ndarray,
    normals: np.ndarray,
    colors: np.ndarray,
    indices: np.ndarray,
    name: str = "KF4Map",
    double_sided: bool = False,
) -> Path:
    """Write a single-mesh glTF 2.0 binary file with POSITION, NORMAL, COLOR_0, and indices."""
    pos = np.ascontiguousarray(positions, dtype=np.float32)
    nrm = np.ascontiguousarray(normals, dtype=np.float32)
    col = np.ascontiguousarray(colors, dtype=np.uint8)
    idx_flat = np.ascontiguousarray(indices.reshape(-1))
    vert_count = int(pos.shape[0])
    idx_count = int(idx_flat.shape[0])

    if vert_count <= 65535:
        idx_arr = idx_flat.astype(np.uint16, copy=False)
        idx_component_type = 5123  # UNSIGNED_SHORT
    else:
        idx_arr = idx_flat.astype(np.uint32, copy=False)
        idx_component_type = 5125  # UNSIGNED_INT

    pos_bytes = _pad4(pos.tobytes(), b"\0")
    nrm_bytes = _pad4(nrm.tobytes(), b"\0")
    col_bytes = _pad4(col.tobytes(), b"\0")
    idx_bytes = _pad4(idx_arr.tobytes(), b"\0")

    off_pos = 0
    off_nrm = off_pos + len(pos_bytes)
    off_col = off_nrm + len(nrm_bytes)
    off_idx = off_col + len(col_bytes)
    bin_blob = pos_bytes + nrm_bytes + col_bytes + idx_bytes

    pmin = [float(x) for x in pos.min(axis=0)]
    pmax = [float(x) for x in pos.max(axis=0)]

    gltf = {
        "asset": {
            "version": "2.0",
            "generator": "kf4-viewer/extractor",
        },
        "scene": 0,
        "scenes": [{"name": name, "nodes": [0]}],
        "nodes": [{"name": name, "mesh": 0}],
        "materials": [
            {
                "name": f"{name}_mat",
                "doubleSided": bool(double_sided),
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.92,
                },
            }
        ],
        "meshes": [
            {
                "name": name,
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": 0,
                            "NORMAL": 1,
                            "COLOR_0": 2,
                        },
                        "indices": 3,
                        "material": 0,
                        "mode": 4,  # TRIANGLES
                    }
                ],
            }
        ],
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": off_pos, "byteLength": pos.nbytes, "target": 34962},
            {"buffer": 0, "byteOffset": off_nrm, "byteLength": nrm.nbytes, "target": 34962},
            {"buffer": 0, "byteOffset": off_col, "byteLength": col.nbytes, "target": 34962},
            {"buffer": 0, "byteOffset": off_idx, "byteLength": idx_arr.nbytes, "target": 34963},
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,  # FLOAT
                "count": vert_count,
                "type": "VEC3",
                "min": pmin,
                "max": pmax,
            },
            {
                "bufferView": 1,
                "componentType": 5126,  # FLOAT
                "count": vert_count,
                "type": "VEC3",
            },
            {
                "bufferView": 2,
                "componentType": 5121,  # UNSIGNED_BYTE
                "normalized": True,
                "count": vert_count,
                "type": "VEC3",
            },
            {
                "bufferView": 3,
                "componentType": idx_component_type,
                "count": idx_count,
                "type": "SCALAR",
            },
        ],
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


def validate_glb(path: str | Path) -> dict:
    """Validate GLB framing, buffer bounds, index range, and finiteness of vertex positions."""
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

    prim = gltf["meshes"][0]["primitives"][0]
    bvs = gltf["bufferViews"]
    accs = gltf["accessors"]

    pos_acc = accs[prim["attributes"]["POSITION"]]
    pos_bv = bvs[pos_acc["bufferView"]]
    pos = np.frombuffer(bin_data, dtype=np.float32, count=pos_acc["count"] * 3, offset=pos_bv["byteOffset"]).reshape(-1, 3)
    if not np.all(np.isfinite(pos)):
        raise ValueError(f"{p}: non-finite POSITION values")

    idx_acc = accs[prim["indices"]]
    idx_bv = bvs[idx_acc["bufferView"]]
    idtype = np.uint16 if idx_acc["componentType"] == 5123 else np.uint32
    idx = np.frombuffer(bin_data, dtype=idtype, count=idx_acc["count"], offset=idx_bv["byteOffset"])
    if idx.size > 0 and int(idx.max()) >= pos_acc["count"]:
        raise ValueError(f"{p}: index out of bounds ({idx.max()} >= {pos_acc['count']})")

    return {
        "bytes": len(raw),
        "vertices": int(pos_acc["count"]),
        "triangles": int(idx_acc["count"] // 3),
        "min": [round(float(x), 3) for x in pos.min(axis=0)],
        "max": [round(float(x), 3) for x in pos.max(axis=0)],
    }
