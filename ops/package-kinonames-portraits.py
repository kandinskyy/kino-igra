#!/usr/bin/env python3
"""Package the already-reviewed Kinonames portrait selection for local serving.

Uses only priority-selection.json and the exact manually selected local files.
It does not search for, choose, or approve images. Rights remain unverified.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
import time
import ssl
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SELECTION = ROOT / "design-previews/kinonames-images/multi-source/priority-selection.json"
MANUAL_ROOT = ROOT / "design-previews/kinonames-images/manual-web"
OUT = ROOT / "frontend/public/kinonames/portraits"
MANIFEST = ROOT / "frontend/src/kinonames/portraits.json"
REPORT = ROOT / "design-previews/kinonames-images/portrait-package-report.json"
WIDTH, HEIGHT = 384, 576
MAX_BYTES = 18 * 1024 * 1024


def binding_fingerprint(record):
    candidate = record["candidate"]
    binding = f"{candidate['imageUrl']}\0{record.get('objectPosition') or '50% 50%'}"
    return hashlib.sha256(binding.encode("utf-8")).hexdigest()


def source_bytes(record):
    candidate = record["candidate"]
    if candidate["provider"] == "manual-web":
        local_url = candidate.get("imageUrl", "")
        if not re.fullmatch(r"/manual-assets/[a-z0-9/-]+\.(?:jpg|jpeg|png|webp)", local_url):
            raise ValueError(f"unsafe manual asset path for {record['localId']}")
        path = (MANUAL_ROOT / local_url.removeprefix("/manual-assets/")).resolve()
        if not path.is_relative_to(MANUAL_ROOT.resolve()):
            raise ValueError(f"manual asset escapes source directory for {record['localId']}")
        if not path.is_file():
            raise FileNotFoundError(f"selected manual asset missing: {record['localId']}")
        return path.read_bytes(), "manual-web"
    url = candidate.get("imageUrl", "")
    if not url.startswith("https://"):
        raise ValueError(f"unsupported source URL for {record['localId']}")
    request = urllib.request.Request(url, headers={"User-Agent": "OverratedKino portrait packager/1.0"})
    last_error = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=25) as response:
                data = response.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    raise ValueError("source image exceeds 18 MiB")
                content_type = response.headers.get("Content-Type", "")
                if not content_type.startswith("image/"):
                    raise ValueError(f"source returned non-image content type {content_type!r}")
            break
        except (OSError, ssl.SSLError) as exc:
            last_error = exc
            if attempt == 3:
                raise
            time.sleep(0.6 * (attempt + 1))
    return data, url


def crop_portrait(image, position):
    image = ImageOps.exif_transpose(image).convert("RGB")
    target_ratio = WIDTH / HEIGHT
    ratio = image.width / image.height
    if ratio > target_ratio:
        crop_width = max(1, round(image.height * target_ratio))
        px = int(position.split()[0].rstrip("%")) / 100
        left = round((image.width - crop_width) * min(1, max(0, px)))
        image = image.crop((left, 0, left + crop_width, image.height))
    elif ratio < target_ratio:
        crop_height = max(1, round(image.width / target_ratio))
        py = int(position.split()[1].rstrip("%")) / 100
        top = round((image.height - crop_height) * min(1, max(0, py)))
        image = image.crop((0, top, image.width, top + crop_height))
    return image.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)


def package_one(record, previous):
    target = OUT / f"{record['localId']}.webp"
    old = previous.get(record["localId"])
    if target.is_file() and old and old.get("bindingFingerprint") == binding_fingerprint(record):
        with Image.open(target) as existing:
            existing.verify()
        data = target.read_bytes()
        return record, old["source"], old["sourceBytes"], len(data), hashlib.sha256(data).hexdigest()
    raw, source = source_bytes(record)
    with Image.open(io.BytesIO(raw)) as opened:
        if opened.width < 96 or opened.height < 96:
            raise ValueError(f"source too small: {opened.size}")
        image = crop_portrait(opened, record.get("objectPosition") or "50% 50%")
    target.parent.mkdir(parents=True, exist_ok=True)
    image.save(target, "WEBP", quality=82, method=6)
    data = target.read_bytes()
    return record, source, len(raw), len(data), hashlib.sha256(data).hexdigest()


def main():
    records = json.loads(SELECTION.read_text(encoding="utf-8"))
    if len(records) != 336 or len({r["localId"] for r in records}) != len(records):
        raise SystemExit(f"Expected 336 unique reviewed portraits, got {len(records)}")
    missing = [r["localId"] for r in records if not r.get("candidate", {}).get("imageUrl")]
    if missing:
        raise SystemExit(f"Missing selected images: {missing[:8]}")
    previous = {}
    if REPORT.exists():
        try:
            previous = {r["localId"]: r for r in json.loads(REPORT.read_text(encoding="utf-8"))["records"]}
        except (KeyError, ValueError, OSError):
            previous = {}
    results, errors = [], []
    with ThreadPoolExecutor(max_workers=5) as pool:
        futures = {pool.submit(package_one, row, previous): row for row in records}
        for future in as_completed(futures):
            row = futures[future]
            try:
                results.append(future.result())
                print(f"OK {row['localId']} ({len(results)}/{len(records)})", flush=True)
            except Exception as exc:
                errors.append({"id": row["localId"], "name": row["name"], "error": str(exc)})
                print(f"FAIL {row['localId']}: {exc}", flush=True)

    by_id = {row[0]["localId"]: row for row in results}
    manifest = {}
    report_rows = []
    for row in records:
        result = by_id.get(row["localId"])
        if not result:
            continue
        _, source, source_bytes_count, output_bytes, digest = result
        manifest[row["localId"]] = {
            "src": f"/kinonames/portraits/{row['localId']}.webp",
            "objectPosition": row.get("objectPosition") or "50% 50%",
        }
        report_rows.append({
            "localId": row["localId"], "name": row["name"], "provider": row["candidate"]["provider"],
            "source": source, "selectedImageUrl": row["candidate"]["imageUrl"],
            "sourceBytes": source_bytes_count, "outputBytes": output_bytes,
            "sha256": digest, "rights": row["candidate"].get("publicationRights", "unverified"),
            "reviewStatus": row.get("reviewStatus"), "bindingFingerprint": binding_fingerprint(row),
        })
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report = {"date": time.strftime("%Y-%m-%d"), "selectedCount": len(records), "packagedCount": len(results),
              "outputSize": [WIDTH, HEIGHT], "format": "webp", "errors": errors, "records": report_rows}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"selected": len(records), "packaged": len(results), "failed": len(errors),
                      "bytes": sum(r[3] for r in results)}, ensure_ascii=False))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
