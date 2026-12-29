"""Pure-stdlib SRAM (2048B "ZBLD" + IEEE 802.3 CRC32) and hi-DPI PNG screenshot verifiers.

Uses Pillow (`PIL`) when available with a complete pure-stdlib `zlib`/`struct` PNG
decoder fallback (zero `numpy` or external native library requirement).
"""

from __future__ import annotations

import base64
import io
import json
import math
import struct
import zlib
from pathlib import Path
from typing import Any

SRAM_LEN = 2048
SRAM_MAGIC = b"ZBLD"
SRAM_VERSION = 1
SRAM_FLAGS = 0
SRAM_CRC_OFFSET = 2044
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def ieee_crc32(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFFFFFF


def verify_sram_bytes(raw: bytes, label: str = "sram") -> dict[str, Any]:
    if not isinstance(raw, (bytes, bytearray)):
        raise AssertionError(f"{label}: expected bytes, got {type(raw).__name__}")
    if len(raw) != SRAM_LEN:
        raise AssertionError(f"{label}: expected {SRAM_LEN} bytes, got {len(raw)}")
    magic = bytes(raw[0:4])
    if magic != SRAM_MAGIC:
        raise AssertionError(f"{label}: invalid magic {magic!r}, expected {SRAM_MAGIC!r}")
    version, flags = struct.unpack_from("<HH", raw, 4)
    if version != SRAM_VERSION:
        raise AssertionError(f"{label}: invalid schema version {version}, expected {SRAM_VERSION}")
    if flags != SRAM_FLAGS:
        raise AssertionError(f"{label}: invalid flags {flags}, expected {SRAM_FLAGS}")
    (stored_crc,) = struct.unpack_from("<I", raw, SRAM_CRC_OFFSET)
    computed_crc = ieee_crc32(raw[:SRAM_CRC_OFFSET])
    if stored_crc != computed_crc:
        raise AssertionError(
            f"{label}: CRC32 mismatch stored=0x{stored_crc:08x} computed=0x{computed_crc:08x}"
        )
    return {
        "length": len(raw),
        "magic": magic.decode("ascii"),
        "version": version,
        "flags": flags,
        "crc32": stored_crc,
    }


def decode_and_verify_sram_b64(b64_text: str, label: str = "localStorage[zelda_blood_sram_v1]") -> tuple[bytes, dict[str, Any]]:
    if not isinstance(b64_text, str) or not b64_text.strip():
        raise AssertionError(f"{label}: missing or empty Base64 string")
    try:
        raw = base64.b64decode(b64_text, validate=True)
    except Exception as exc:
        raise AssertionError(f"{label}: invalid Base64 payload: {exc}") from exc
    info = verify_sram_bytes(raw, label=label)
    return raw, info


def extract_and_verify_zsave_bytes(raw: bytes, label: str = "zsave") -> tuple[bytes, dict[str, Any]]:
    """Verify .zsave payload as either raw 2048B 'ZBLD'+CRC32 binary OR JSON envelope with 'sramBase64'."""
    if not isinstance(raw, (bytes, bytearray)):
        raise AssertionError(f"{label}: expected bytes, got {type(raw).__name__}")
    data = bytes(raw)
    if len(data) == SRAM_LEN and data[:4] == SRAM_MAGIC:
        return data, verify_sram_bytes(data, label=label)
    if data.lstrip().startswith(b"{"):
        try:
            obj = json.loads(data.decode("utf-8"))
        except Exception as exc:
            raise AssertionError(f"{label}: malformed JSON .zsave envelope: {exc}") from exc
        if isinstance(obj, dict) and isinstance(obj.get("sramBase64"), str):
            return decode_and_verify_sram_b64(obj["sramBase64"], label=f"{label}:sramBase64")
        raise AssertionError(f"{label}: JSON .zsave envelope missing string 'sramBase64' field")
    return data, verify_sram_bytes(data, label=label)


def build_valid_sram_bytes(payload_seed: bytes = b"") -> bytes:
    buf = bytearray(SRAM_LEN)
    buf[0:4] = SRAM_MAGIC
    struct.pack_into("<HH", buf, 4, SRAM_VERSION, SRAM_FLAGS)
    if payload_seed:
        n = min(len(payload_seed), SRAM_CRC_OFFSET - 8)
        buf[8 : 8 + n] = payload_seed[:n]
    crc = ieee_crc32(bytes(buf[:SRAM_CRC_OFFSET]))
    struct.pack_into("<I", buf, SRAM_CRC_OFFSET, crc)
    return bytes(buf)


def corrupt_sram_crc_bytes(raw: bytes) -> bytes:
    arr = bytearray(raw)
    arr[SRAM_CRC_OFFSET] ^= 0x01
    return bytes(arr)


def _decode_png_stdlib(data: bytes) -> tuple[int, int, list[tuple[int, int, int]]]:
    """Minimal pure-stdlib PNG RGB sampler fallback (8-bit RGB/RGBA non-interlaced)."""
    if len(data) < 24 or data[:8] != PNG_SIGNATURE:
        raise AssertionError("Invalid PNG signature")
    pos = 8
    width = height = bit_depth = color_type = 0
    idat_chunks: list[bytes] = []
    while pos + 8 <= len(data):
        (length,) = struct.unpack_from(">I", data, pos)
        ctype = data[pos + 4 : pos + 8]
        chunk_data = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _, _, _ = struct.unpack(">IIBBBBB", chunk_data)
        elif ctype == b"IDAT":
            idat_chunks.append(chunk_data)
        elif ctype == b"IEND":
            break
    if width <= 0 or height <= 0:
        raise AssertionError(f"Malformed PNG IHDR: {width}x{height}")
    bpp = 4 if color_type == 6 else 3 if color_type == 2 else 1
    if bit_depth != 8 or bpp not in (3, 4):
        raise AssertionError(f"Unsupported stdlib PNG format: depth={bit_depth} color_type={color_type}")
    raw = zlib.decompress(b"".join(idat_chunks))
    stride = width * bpp
    recon = bytearray(height * stride)
    src = 0
    for y in range(height):
        flt = raw[src]
        src += 1
        row_off = y * stride
        prev_off = (y - 1) * stride
        for x in range(stride):
            v = raw[src]
            src += 1
            a = recon[row_off + x - bpp] if x >= bpp else 0
            b = recon[prev_off + x] if y > 0 else 0
            c = recon[prev_off + x - bpp] if (y > 0 and x >= bpp) else 0
            if flt == 0:
                p = v
            elif flt == 1:
                p = (v + a) & 0xFF
            elif flt == 2:
                p = (v + b) & 0xFF
            elif flt == 3:
                p = (v + ((a + b) >> 1)) & 0xFF
            elif flt == 4:
                pa = abs(b - c)
                pb = abs(a - c)
                pc = abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                p = (v + pr) & 0xFF
            else:
                p = v
            recon[row_off + x] = p
    # Subsample up to ~16,384 pixels evenly across the image for fast variance check.
    step_y = max(1, height // 128)
    step_x = max(1, width // 128)
    pixels: list[tuple[int, int, int]] = []
    for y in range(0, height, step_y):
        row_off = y * stride
        for x in range(0, width, step_x):
            off = row_off + x * bpp
            pixels.append((recon[off], recon[off + 1], recon[off + 2]))
    return width, height, pixels


def verify_png_bytes(
    data: bytes,
    *,
    expected_min_width: int = 100,
    expected_min_height: int = 100,
    min_bytes: int = 2048,
    min_unique_colors: int = 4,
    min_stdev: float = 2.0,
    label: str = "screenshot",
) -> dict[str, Any]:
    if not data or len(data) < min_bytes:
        raise AssertionError(f"{label}: PNG too small ({len(data)} < {min_bytes} bytes)")
    if data[:8] != PNG_SIGNATURE:
        raise AssertionError(f"{label}: invalid PNG magic header")

    try:
        from PIL import Image  # type: ignore

        with Image.open(io.BytesIO(data)) as im:
            width, height = im.size
            rgb = im.convert("RGB")
            # Downsample gently only if huge to keep check <15ms while inspecting full visual grid.
            sample_im = rgb.resize((min(width, 256), min(height, 256))) if width * height > 262144 else rgb
            pixels = list(sample_im.getdata())
    except ImportError:
        width, height, pixels = _decode_png_stdlib(data)

    if width < expected_min_width or height < expected_min_height:
        raise AssertionError(
            f"{label}: unexpected PNG dimensions {width}x{height} "
            f"(expected >= {expected_min_width}x{expected_min_height})"
        )

    unique_colors = len(set(pixels))
    n = len(pixels)
    if n == 0:
        raise AssertionError(f"{label}: empty pixel buffer")
    mean_luma = sum(0.299 * r + 0.587 * g + 0.114 * b for r, g, b in pixels) / n
    var = sum(((0.299 * r + 0.587 * g + 0.114 * b) - mean_luma) ** 2 for r, g, b in pixels) / n
    stdev = math.sqrt(var)

    if unique_colors < min_unique_colors:
        raise AssertionError(
            f"{label}: screenshot looks blank/flat (unique_colors={unique_colors} < {min_unique_colors})"
        )
    if stdev <= min_stdev:
        raise AssertionError(
            f"{label}: screenshot luminance stdev too low ({stdev:.3f} <= {min_stdev})"
        )

    return {
        "width": width,
        "height": height,
        "bytes": len(data),
        "unique_colors": unique_colors,
        "luma_stdev": round(stdev, 3),
    }


def make_solid_or_pattern_png(width: int, height: int, rgb_a=(0, 168, 0), rgb_b=(248, 216, 120)) -> bytes:
    """Pure-stdlib PNG writer for valid multi-color test icons (no PIL required)."""
    raw_rows = bytearray()
    for y in range(height):
        raw_rows.append(0)  # Filter None
        for x in range(width):
            c = rgb_a if ((x // 8 + y // 8) % 2 == 0) else rgb_b
            raw_rows.extend((c[0], c[1], c[2], 255))

    def chunk(ctype: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(ctype + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=6)
    return PNG_SIGNATURE + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def save_and_verify_png(data: bytes, out_path: Path | None, **verify_kwargs) -> dict[str, Any]:
    info = verify_png_bytes(data, **verify_kwargs)
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(data)
        info["saved_path"] = str(out_path)
    return info
