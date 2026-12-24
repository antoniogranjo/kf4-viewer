"""Pure-Python ISO9660 + KF4.DAT archive reader for King's Field IV (SLUS-20318)."""

from __future__ import annotations

import os
import struct
from dataclasses import dataclass
from pathlib import Path

DEFAULT_ISO_PATH = Path(r"C:\Games\Holyland-0.3.0-win-x64\KingsField_AncientCity.ISO")
SECTOR_SIZE = 2048
TOC_READ_SIZE = 0x20000


@dataclass(frozen=True)
class MapEntry:
    map_id: int
    name: str
    size: int
    offset: int  # byte offset inside KF4.DAT
    rounded_size: int


def _iso_walk(f, lba: int, size: int, prefix: str = "") -> list[tuple[str, int, int]]:
    f.seek(lba * SECTOR_SIZE)
    data = f.read(((size + SECTOR_SIZE - 1) // SECTOR_SIZE) * SECTOR_SIZE)
    out: list[tuple[str, int, int]] = []
    off = 0
    while off < size:
        rec_len = data[off]
        if rec_len == 0:
            off = ((off // SECTOR_SIZE) + 1) * SECTOR_SIZE
            continue
        flags = data[off + 25]
        nlen = data[off + 32]
        if not (nlen == 1 and data[off + 33] in (0, 1)):
            name = data[off + 33 : off + 33 + nlen].decode("ascii", "replace").split(";")[0]
            elba = struct.unpack_from("<I", data, off + 2)[0]
            esize = struct.unpack_from("<I", data, off + 10)[0]
            path = f"{prefix}/{name}"
            if flags & 2:
                out.extend(_iso_walk(f, elba, esize, path))
            else:
                out.append((path, elba, esize))
        off += rec_len
    return out


class KF4Archive:
    """Reads NNN.map files directly from KingsField_AncientCity.ISO (or cached /data/maps)."""

    def __init__(self, iso_path: str | Path = DEFAULT_ISO_PATH):
        self.iso_path = Path(iso_path)
        self.kf4_lba = 0
        self.kf4_size = 0
        self.maps: dict[int, MapEntry] = {}
        self._load_toc()

    def _load_toc(self) -> None:
        if not self.iso_path.is_file():
            raise FileNotFoundError(f"ISO not found: {self.iso_path}")
        self.files: dict[str, MapEntry] = {}
        with self.iso_path.open("rb") as f:
            f.seek(16 * SECTOR_SIZE)
            pvd = f.read(SECTOR_SIZE)
            if pvd[0] != 1 or pvd[1:6] != b"CD001":
                raise ValueError("Not a valid ISO9660 primary volume descriptor")
            root_lba = struct.unpack_from("<I", pvd, 156 + 2)[0]
            root_size = struct.unpack_from("<I", pvd, 156 + 10)[0]
            files = _iso_walk(f, root_lba, root_size)
            kf4 = next((x for x in files if x[0].upper() == "/DATA/KF4.DAT"), None)
            if kf4 is None:
                raise FileNotFoundError("/DATA/KF4.DAT not found inside ISO")
            _, self.kf4_lba, self.kf4_size = kf4

            f.seek(self.kf4_lba * SECTOR_SIZE)
            toc = f.read(TOC_READ_SIZE)
            _unk0, count, _lsn = struct.unpack_from("<IIi", toc, 0)
            for i in range(count):
                base = 0x40 + i * 0x40
                entry = toc[base : base + 0x40]
                name = entry[:0x34].split(b"\0", 1)[0].decode("ascii", "replace")
                size, rounded_size, offset = struct.unpack_from("<III", entry, 0x34)
                norm = name.replace("\\", "/").lower()
                if norm:
                    self.files[norm] = MapEntry(
                        map_id=-1,
                        name=name,
                        size=size,
                        offset=offset,
                        rounded_size=rounded_size,
                    )
                if norm.endswith(".map") and len(norm) == 7 and norm[:3].isdigit():
                    mid = int(norm[:3])
                    self.maps[mid] = MapEntry(
                        map_id=mid,
                        name=name,
                        size=size,
                        offset=offset,
                        rounded_size=rounded_size,
                    )

    def read_archive_file(self, rel_path: str, cache_dir: str | Path | None = None) -> bytes:
        """Read any KF4.DAT archive member (e.g. 'param/obj.prm'), optionally caching on disk."""
        norm = rel_path.replace("\\", "/").lstrip("/").lower()
        if cache_dir is not None:
            cached = Path(cache_dir) / norm
            if cached.is_file():
                return cached.read_bytes()
        entry = self.files[norm]
        with self.iso_path.open("rb") as f:
            f.seek(self.kf4_lba * SECTOR_SIZE + entry.offset)
            data = f.read(entry.size)
        if len(data) != entry.size:
            raise IOError(f"Short read for {entry.name}: got {len(data)} / {entry.size}")
        if cache_dir is not None:
            dst = Path(cache_dir) / norm
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
        return data

    def read_map_bytes(self, map_id: int, cache_dir: str | Path | None = None) -> bytes:
        """Read raw NNN.map bytes from cache_dir if present, else from the ISO."""
        if cache_dir is not None:
            cached = Path(cache_dir) / f"{map_id:03d}.map"
            if cached.is_file():
                return cached.read_bytes()

        entry = self.maps[map_id]
        with self.iso_path.open("rb") as f:
            f.seek(self.kf4_lba * SECTOR_SIZE + entry.offset)
            data = f.read(entry.size)
        if len(data) != entry.size:
            raise IOError(f"Short read for {entry.name}: got {len(data)} / {entry.size}")
        if cache_dir is not None:
            os.makedirs(cache_dir, exist_ok=True)
            (Path(cache_dir) / f"{map_id:03d}.map").write_bytes(data)
        return data

    def extract_maps_to_dir(
        self, out_dir: str | Path, map_ids: list[int] | None = None
    ) -> list[Path]:
        out = Path(out_dir)
        out.mkdir(parents=True, exist_ok=True)
        ids = sorted(self.maps.keys()) if map_ids is None else map_ids
        written: list[Path] = []
        with self.iso_path.open("rb") as f:
            for mid in ids:
                entry = self.maps[mid]
                dst = out / f"{mid:03d}.map"
                if not dst.is_file() or dst.stat().st_size != entry.size:
                    f.seek(self.kf4_lba * SECTOR_SIZE + entry.offset)
                    dst.write_bytes(f.read(entry.size))
                written.append(dst)
        return written
