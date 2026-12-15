#!/usr/bin/env python3
"""Download one published asset version from the private S3 bucket into a site directory.

    python tools/fetch_assets_s3.py --out .cache/local-scene

The counterpart of upload_assets_s3.py, for the remote harness runner
(.github/workflows/world-harness.yml). Credentials and the version prefix come
from WYD_ASSET_S3_* variables (the same names the gateway uses) and stay in
memory; they are never printed. The manifest of the prefix lists every object;
each one is streamed to disk and checked against the manifest's size and
SHA-256. Nothing downloaded here may be committed, cached or published.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import sys
import urllib.parse
from pathlib import Path, PurePosixPath

sys.path.insert(0, str(Path(__file__).resolve().parent))
from upload_assets_s3 import Bucket, creds_from_env  # noqa: E402

EMPTY = hashlib.sha256(b"").hexdigest()


def get(bucket: Bucket, key: str, dest: Path | None = None) -> tuple[bytes | None, str, int]:
    """GET key; streams to dest when given. Returns (body or None, sha256, bytes)."""
    path = bucket.prefix + "/" + urllib.parse.quote(key, safe="/-_.~")
    conn = http.client.HTTPSConnection(bucket.host, timeout=600)
    try:
        conn.request("GET", path, headers=bucket._headers("GET", path, EMPTY, {}))
        resp = conn.getresponse()
        if resp.status != 200:
            resp.read()
            # The key is a version path, not a secret; the body may echo request details, so it is withheld.
            raise SystemExit(f"GET {key}: HTTP {resp.status} (403 = credential refused, 404 = wrong prefix)")
        h, n, chunks = hashlib.sha256(), 0, []
        out = dest.open("wb") if dest else None
        try:
            while chunk := resp.read(1 << 20):
                h.update(chunk)
                n += len(chunk)
                if out:
                    out.write(chunk)
                else:
                    chunks.append(chunk)
        finally:
            if out:
                out.close()
        return (None if dest else b"".join(chunks)), h.hexdigest(), n
    finally:
        conn.close()


def safe_rel(rel: str) -> PurePosixPath:
    p = PurePosixPath(rel)
    if p.is_absolute() or not p.parts or any(part in ("", ".", "..") for part in p.parts):
        raise SystemExit(f"unsafe path in manifest: {rel!r}")
    return p


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, required=True, help="site directory (e.g. .cache/local-scene)")
    ap.add_argument("--prefix", default=os.environ.get("WYD_ASSET_S3_PREFIX", ""),
                    help="version prefix, e.g. assets-<manifest>; default WYD_ASSET_S3_PREFIX")
    args = ap.parse_args()
    prefix = args.prefix.strip().strip("/")
    if not prefix:
        raise SystemExit("WYD_ASSET_S3_PREFIX (or --prefix) is required")
    try:
        bucket = Bucket(creds_from_env())
    except KeyError as e:
        raise SystemExit(f"missing variable {e.args[0]}")
    body, _, _ = get(bucket, f"{prefix}/manifest.json")
    manifest = json.loads(body)
    files = manifest["files"]
    if not any(e["path"] == "openwyd_assets.data" for e in files):
        raise SystemExit("manifest has no openwyd_assets.data")
    rels = [safe_rel(e["path"]) for e in files]  # all checked before anything is written
    args.out.mkdir(parents=True, exist_ok=True)
    total = 0
    for e, rel in zip(files, rels):
        dest = args.out.joinpath(*rel.parts)
        dest.parent.mkdir(parents=True, exist_ok=True)
        _, digest, n = get(bucket, f"{prefix}/{rel.as_posix()}", dest)
        if n != e["bytes"] or digest != e["sha256"]:
            dest.unlink(missing_ok=True)
            raise SystemExit(f"{rel}: {n} bytes / sha256 {digest[:12]} differ from the manifest")
        total += n
    print(json.dumps({"version": manifest.get("version"), "files": len(files), "bytes": total, "verified": True}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
