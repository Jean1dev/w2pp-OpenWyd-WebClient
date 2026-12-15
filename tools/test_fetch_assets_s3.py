"""fetch_assets_s3.py against an in-memory bucket (no network, synthetic bytes)."""
from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_assets_s3  # noqa: E402

ENV = {"WYD_ASSET_S3_ENDPOINT": "https://s3.example.invalid", "WYD_ASSET_S3_BUCKET": "b",
       "WYD_ASSET_S3_ACCESS_KEY_ID": "AKIDEXAMPLE", "WYD_ASSET_S3_SECRET_ACCESS_KEY": "not-a-secret",
       "WYD_ASSET_S3_PREFIX": "assets-0123"}


def manifest(files: dict[str, bytes], **override) -> bytes:
    entries = [{"path": p, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest(), **override.get(p, {})}
               for p, b in files.items()]
    return json.dumps({"version": "0123", "files": entries}).encode()


class FakeConn:
    objects: dict[str, bytes] = {}
    seen: list[dict] = []

    def __init__(self, host, timeout=None):
        self.host = host

    def request(self, method, path, body=None, headers=None):
        self.path = path
        FakeConn.seen.append(headers)

    def getresponse(self):
        key = self.path.lstrip("/")
        body = FakeConn.objects.get(key)
        resp = io.BytesIO(body or b"<Error/>")
        resp.status = 200 if body is not None else 404
        return resp

    def close(self):
        pass


class FetchTest(unittest.TestCase):
    def run_fetch(self, objects: dict[str, bytes]):
        FakeConn.objects, FakeConn.seen = objects, []
        out = Path(self.tmp.name) / "site"
        with mock.patch.dict(os.environ, ENV), \
             mock.patch.object(fetch_assets_s3.http.client, "HTTPSConnection", FakeConn), \
             mock.patch.object(sys, "argv", ["fetch", "--out", str(out)]), \
             mock.patch("sys.stdout", new_callable=io.StringIO):
            return fetch_assets_s3.main(), out

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.tmp.cleanup()

    def test_downloads_and_verifies(self):
        files = {"openwyd_assets.data": b"\x00" * 3000, "openwyd_assets.js": b"loader", "music/a.mp3": b"mp3"}
        objects = {f"assets-0123/{p}": b for p, b in files.items()}
        objects["assets-0123/manifest.json"] = manifest(files)
        code, out = self.run_fetch(objects)
        self.assertEqual(code, 0)
        for p, b in files.items():
            self.assertEqual((out / p).read_bytes(), b)
        # Requests are signed, and the secret never travels in a header.
        for h in FakeConn.seen:
            self.assertIn("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/", h["Authorization"])
            self.assertNotIn("not-a-secret", json.dumps(h))

    def test_hash_mismatch_removes_the_file(self):
        files = {"openwyd_assets.data": b"good"}
        objects = {"assets-0123/openwyd_assets.data": b"evil", "assets-0123/manifest.json": manifest(files)}
        with self.assertRaises(SystemExit) as e:
            self.run_fetch(objects)
        self.assertIn("differ from the manifest", str(e.exception))
        self.assertFalse((Path(self.tmp.name) / "site/openwyd_assets.data").exists())

    def test_rejects_path_traversal(self):
        files = {"openwyd_assets.data": b"x", "../escape.js": b"y"}
        objects = {f"assets-0123/{p}": b for p, b in files.items()}
        objects["assets-0123/manifest.json"] = manifest(files)
        with self.assertRaises(SystemExit) as e:
            self.run_fetch(objects)
        self.assertIn("unsafe path", str(e.exception))
        self.assertFalse((Path(self.tmp.name) / "escape.js").exists())

    def test_missing_object_names_the_status_only(self):
        with self.assertRaises(SystemExit) as e:
            self.run_fetch({})
        self.assertIn("HTTP 404", str(e.exception))
        self.assertNotIn("not-a-secret", str(e.exception))


if __name__ == "__main__":
    unittest.main()
