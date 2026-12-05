#!/usr/bin/env python3
"""Read a local raster artwork file from a single opened file descriptor.

Prevents TOCTOU races between file checks and decoding by opening the path once
with O_NONBLOCK | O_CLOEXEC, validating fstat(fd) (regular file, bounded size),
reading bounded bytes from the exact same fd, verifying raster magic bytes, and
emitting a data: URI on stdout for Qt Image to decode directly.
"""

import base64
import os
import stat
import sys

DEFAULT_MAX_BYTES = 2 * 1024 * 1024  # 2 MiB
MAX_ALLOWED_LIMIT = 5 * 1024 * 1024  # hard upper bound


def detect_raster_mime(data: bytes) -> str:
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if len(data) >= 6 and data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if len(data) >= 2 and data[:2] == b"BM":
        return "image/bmp"
    return ""


def load_artwork(path: str, max_bytes: int = DEFAULT_MAX_BYTES) -> str:
    if not path or not path.startswith("/") or "\x00" in path:
        return ""
    if max_bytes <= 0 or max_bytes > MAX_ALLOWED_LIMIT:
        return ""

    flags = os.O_RDONLY
    if hasattr(os, "O_NONBLOCK"):
        flags |= os.O_NONBLOCK
    if hasattr(os, "O_CLOEXEC"):
        flags |= os.O_CLOEXEC

    fd = -1
    try:
        fd = os.open(path, flags)
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return ""
        if st.st_size <= 0 or st.st_size > max_bytes:
            return ""

        chunks = []
        total = 0
        while total <= max_bytes:
            chunk = os.read(fd, min(65536, max_bytes + 1 - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)

        if total == 0 or total > max_bytes:
            return ""

        data = b"".join(chunks)
        mime = detect_raster_mime(data)
        if not mime:
            return ""

        encoded = base64.b64encode(data).decode("ascii")
        return f"data:{mime};base64,{encoded}"
    except OSError:
        return ""
    finally:
        if fd >= 0:
            try:
                os.close(fd)
            except OSError:
                pass


def main(argv: list[str]) -> int:
    if len(argv) < 2 or len(argv) > 3:
        return 1
    path = argv[1]
    max_bytes = DEFAULT_MAX_BYTES
    if len(argv) == 3:
        try:
            max_bytes = int(argv[2])
        except ValueError:
            return 1

    uri = load_artwork(path, max_bytes)
    if not uri:
        return 1
    sys.stdout.write(uri)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
