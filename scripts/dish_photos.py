"""Prepare two gallery angles from an ImageGen spread and publish web assets.

python -m pip install pillow boto3 python-dotenv
python scripts/dish_photos.py prepare shakshuka /path/to/generated-spread.png
python scripts/dish_photos.py publish
"""

from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from re import fullmatch
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen
import os

from PIL import Image, ImageOps


PROJECT = Path(__file__).resolve().parents[1]
PHOTOS = PROJECT / "public" / "dishes"


def prepare(slug, source):
    if not fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        raise ValueError("Expected a lowercase dish slug")
    PHOTOS.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as photo:
        photo = ImageOps.exif_transpose(photo).convert("RGB")
        width, height = photo.size
        if width <= height:
            raise ValueError("The spread must have two photos side by side")
        center = width // 2
        for number, (left, right) in enumerate(((0, center), (center, width)), 1):
            # Remove two pixels at the panel boundary to exclude an occasional seam.
            view = photo.crop((left + 2, 0, right - 2, height))
            view.thumbnail((1200, 1200), Image.Resampling.LANCZOS)
            target = PHOTOS / f"{slug}-{number}.webp"
            view.save(target, "WEBP", quality=87, method=6)
            print(f"{target.name}: {view.width} × {view.height}")


def publish(filenames):
    import boto3
    from botocore.config import Config
    from dotenv import dotenv_values

    config = {**dotenv_values(PROJECT.parent / ".env"), **dotenv_values(PROJECT / ".env"), **os.environ}
    bucket = config["AWS_S3_BUCKET_NAME"]
    prefix = config["AWS_S3_ROOT_PATH"].strip("/")
    cdn = config["AWS_CLOUDFRONT_DOMAIN"].rstrip("/")
    if not urlsplit(cdn).scheme:
        cdn = "https://" + cdn
    client = boto3.client(
        "s3", endpoint_url=config["AWS_S3_ENDPOINT_URL"], region_name=config["AWS_S3_BUCKET_REGION"],
        aws_access_key_id=config["AWS_S3_ACCESS_KEY"], aws_secret_access_key=config["AWS_S3_SECRET_KEY"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}, retries={"max_attempts": 3}),
    )
    files = [PHOTOS / name for name in filenames] if filenames else sorted(PHOTOS.glob("*.webp"))
    if not files:
        raise SystemExit("No prepared photos found")

    def publish_one(path):
        if path.parent != PHOTOS or not fullmatch(r"[a-z0-9-]+-[12]\.webp", path.name):
            raise ValueError("Unexpected dish filename")
        key = "/".join(part for part in (prefix, "dishes", path.name) if part)
        content = path.read_bytes()
        client.put_object(Bucket=bucket, Key=key, Body=content, ContentType="image/webp", CacheControl="public, max-age=86400")
        # Check the public delivery route and actual bytes, not just S3 metadata.
        request = Request(f"{cdn}/{quote(key, safe='/')}", headers={"User-Agent": "SaffronTable-asset-check/1"})
        with urlopen(request, timeout=25) as response:
            received = response.read()
            if response.status != 200 or sha256(received).digest() != sha256(content).digest():
                raise RuntimeError(f"CloudFront returned different content for {path.name}")
        print(f"Verified {path.name}", flush=True)

    with ThreadPoolExecutor(max_workers=4) as executor:
        list(executor.map(publish_one, files))


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    split = commands.add_parser("prepare")
    split.add_argument("slug")
    split.add_argument("source", type=Path)
    upload = commands.add_parser("publish")
    upload.add_argument("filenames", nargs="*")
    args = parser.parse_args()
    if args.command == "prepare":
        prepare(args.slug, args.source)
    else:
        publish(args.filenames)
