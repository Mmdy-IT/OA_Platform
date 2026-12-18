from __future__ import annotations

import re
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError


MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024
MAX_INLINE_IMAGES_PER_CONTRACT = 30
MAX_INLINE_IMAGES_PER_CELL = 3
MAX_INLINE_IMAGE_SIDE = 1600
MAX_INLINE_IMAGE_PIXELS = 50_000_000
WEBP_QUALITY = 82
ALLOWED_EXTENSIONS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".bmp",
    ".tif",
    ".tiff",
}
ALLOWED_FORMATS = {"JPEG", "MPO", "PNG", "WEBP", "BMP", "TIFF"}
INLINE_IMAGE_ID_RE = re.compile(r"^[0-9a-f]{32}$")
INLINE_IMAGE_FILENAME_RE = re.compile(r"^([0-9a-f]{32})\.webp$")


class InlineImageError(ValueError):
    pass


def normalize_image_name(value: str | None) -> str:
    name = Path(str(value or "图片")).name.replace("\x00", "").strip()
    if not name:
        name = "图片"
    return name[:255]


def process_image(payload: bytes) -> tuple[bytes, int, int]:
    if not payload:
        raise InlineImageError("图片文件为空")
    if len(payload) > MAX_INLINE_IMAGE_BYTES:
        raise InlineImageError("单张图片不能超过 10MB")
    try:
        with Image.open(BytesIO(payload)) as source:
            if (source.format or "").upper() not in ALLOWED_FORMATS:
                raise InlineImageError(
                    "表格图片仅支持 JPG、PNG、WebP、BMP、TIFF 格式"
                )
            width, height = source.size
            if width <= 0 or height <= 0:
                raise InlineImageError("图片尺寸无效")
            if width * height > MAX_INLINE_IMAGE_PIXELS:
                raise InlineImageError("图片分辨率过高，请压缩后再上传")
            if getattr(source, "is_animated", False):
                source.seek(0)
            oriented = ImageOps.exif_transpose(source)
            has_alpha = oriented.mode in {"RGBA", "LA"} or (
                oriented.mode == "P" and "transparency" in oriented.info
            )
            if has_alpha:
                rgba = oriented.convert("RGBA")
                working = Image.new("RGB", rgba.size, (255, 255, 255))
                working.paste(rgba, mask=rgba.getchannel("A"))
            else:
                working = oriented.convert("RGB")
            working.thumbnail(
                (MAX_INLINE_IMAGE_SIDE, MAX_INLINE_IMAGE_SIDE),
                Image.Resampling.LANCZOS,
            )
            output = BytesIO()
            working.save(
                output,
                format="WEBP",
                quality=WEBP_QUALITY,
                method=4,
            )
            return output.getvalue(), working.width, working.height
    except InlineImageError:
        raise
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InlineImageError(
            "无法识别图片内容，请上传 JPG、PNG、WebP、BMP 或 TIFF 图片"
        ) from exc
