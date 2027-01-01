import argparse
import os
import re
import stat
import subprocess
import tempfile
from PIL import Image, ImageDraw, ImageFont

DEST_DIR = os.path.abspath(os.path.join(os.getcwd(), "public", "images", "counters"))
SAFE_OUTPUT_NAME_RE = re.compile(r"\A[A-Za-z0-9_-]+\Z")
MAX_OUTPUT_NAME_LEN = 64
MAX_IMAGE_DIMENSION = 16384
MAX_IMAGE_PIXELS = 64_000_000
MAX_SOURCE_BYTES = 50 * 1024 * 1024
CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
WINDOWS_RESERVED_NAMES = frozenset(
    {"CON", "PRN", "AUX", "NUL", "CLOCK$"}
    | {f"COM{i}" for i in range(0, 10)}
    | {f"LPT{i}" for i in range(0, 10)}
)

def draw_totem(img_path, counter_id, total_count, out_name):
  if (
      not isinstance(out_name, str)
      or len(out_name) > MAX_OUTPUT_NAME_LEN
      or out_name.startswith(("-", "_"))
      or out_name.upper() in WINDOWS_RESERVED_NAMES
      or not SAFE_OUTPUT_NAME_RE.match(out_name)
  ):
    raise ValueError(f"Invalid output name: {out_name!r}")
  if not isinstance(counter_id, str) or not counter_id.strip() or CONTROL_CHARS_RE.search(counter_id):
    raise ValueError(f"Invalid counter_id: {counter_id!r}")
  if not isinstance(img_path, (str, os.PathLike)):
    raise FileNotFoundError(f"Source image not found: {img_path!r}")
  img_path_str = os.fspath(img_path)
  if (isinstance(img_path_str, str) and "\0" in img_path_str) or (isinstance(img_path_str, bytes) and b"\0" in img_path_str):
    raise ValueError(f"Invalid source image path: {img_path!r}")
  if not os.path.isfile(img_path):
    raise FileNotFoundError(f"Source image not found: {img_path!r}")
  src_stat = os.stat(img_path)
  if not stat.S_ISREG(src_stat.st_mode):
    raise ValueError(f"Source image is not a regular file: {img_path!r}")
  if src_stat.st_size <= 0 or src_stat.st_size > MAX_SOURCE_BYTES:
    raise ValueError(f"Invalid source image file size: {src_stat.st_size} bytes")
  os.makedirs(DEST_DIR, exist_ok=True)
  with Image.open(img_path) as raw_im:
    w, h = raw_im.size
    if w <= 0 or h <= 0:
      raise ValueError(f"Invalid source image dimensions: {w}x{h}")
    if w > MAX_IMAGE_DIMENSION or h > MAX_IMAGE_DIMENSION or w * h > MAX_IMAGE_PIXELS:
      raise ValueError(f"Invalid source image dimensions: {w}x{h}")
    im = raw_im.convert("RGBA")
  
  overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
  draw = ImageDraw.Draw(overlay)
  
  # Draw a sleek digital bike counter totem on the side of the bike path
  if "CB1101" in counter_id:
    # Place totem post on the left cobblestone sidewalk in CB1101 image
    tx1, ty1 = int(w * 0.16), int(h * 0.42)
    tx2, ty2 = int(w * 0.21), int(h * 0.78)
  else:
    # Place totem post near the green post in CEK31 image
    tx1, ty1 = int(w * 0.65), int(h * 0.45)
    tx2, ty2 = int(w * 0.70), int(h * 0.78)
    
  # Totem outer pillar (Dark Anthracite with green border)
  draw.rectangle([tx1, ty1, tx2, ty2], fill=(15, 23, 42, 235), outline=(16, 185, 129, 255), width=3)
  
  # Top Header LED Screen (Black background with Green LED Text)
  screen_margin = int((tx2 - tx1) * 0.1)
  sx1, sy1 = tx1 + screen_margin, ty1 + screen_margin
  sx2, sy2 = tx2 - screen_margin, ty1 + int((ty2 - ty1) * 0.38)
  draw.rectangle([sx1, sy1, sx2, sy2], fill=(0, 0, 0, 255), outline=(16, 185, 129, 200), width=2)
  
  # Draw Bike Icon Circle & Text (guarded for tiny source images)
  cy = sy1 + int((sy2 - sy1) * 0.3)
  if sx2 - 4 >= sx1 + 4 and cy >= sy1 + 4:
    draw.ellipse([sx1 + 4, sy1 + 4, sx2 - 4, cy], fill=(16, 185, 129, 220))
  
  # Digital Counter Text Box
  if sx2 - 4 >= sx1 + 4 and sy2 - 4 >= cy + 4:
    draw.rectangle([sx1 + 4, cy + 4, sx2 - 4, sy2 - 4], fill=(5, 5, 5, 255))
  
  # Draw "BRUSSELS BIKE COUNTER" text label below screen
  label_y = sy2 + 8
  if sx2 >= sx1 and label_y + 16 <= h:
    draw.rectangle([sx1, label_y, sx2, label_y + 16], fill=(16, 185, 129, 255))

  # Composite overlay
  out = Image.alpha_composite(im, overlay).convert("RGB")
  
  dest_dir_real = os.path.realpath(DEST_DIR)
  candidate_jpg = os.path.join(dest_dir_real, f"{out_name}.jpg")
  candidate_webp = os.path.join(dest_dir_real, f"{out_name}.webp")
  if os.path.islink(candidate_jpg) or os.path.islink(candidate_webp):
    raise ValueError(f"Refusing to overwrite symlink destination: {out_name!r}")
  if os.path.isdir(candidate_jpg) or os.path.isdir(candidate_webp):
    raise ValueError(f"Refusing to overwrite directory destination: {out_name!r}")
  for candidate in (candidate_jpg, candidate_webp):
    try:
      st = os.lstat(candidate)
    except FileNotFoundError:
      continue
    if stat.S_ISLNK(st.st_mode):
      raise ValueError(f"Refusing to overwrite symlink destination: {out_name!r}")
    if stat.S_ISDIR(st.st_mode):
      raise ValueError(f"Refusing to overwrite directory destination: {out_name!r}")
    if not stat.S_ISREG(st.st_mode):
      raise ValueError(f"Refusing to overwrite non-regular destination: {out_name!r}")
  dest_jpg = os.path.realpath(candidate_jpg)
  dest_webp = os.path.realpath(candidate_webp)
  try:
    jpg_common = os.path.commonpath([dest_dir_real, dest_jpg])
    webp_common = os.path.commonpath([dest_dir_real, dest_webp])
  except ValueError as exc:
    raise ValueError(f"Output path escapes destination directory: {out_name!r}") from exc
  if jpg_common != dest_dir_real or webp_common != dest_dir_real:
    raise ValueError(f"Output path escapes destination directory: {out_name!r}")

  open_flags = (
      os.O_WRONLY
      | os.O_CREAT
      | os.O_TRUNC
      | getattr(os, "O_NOFOLLOW", 0)
      | getattr(os, "O_NONBLOCK", 0)
  )
  jpg_fd = os.open(dest_jpg, open_flags, 0o644)
  try:
    if not stat.S_ISREG(os.fstat(jpg_fd).st_mode):
      raise ValueError(f"Refusing to overwrite non-regular destination: {out_name!r}")
    jpg_file = os.fdopen(jpg_fd, "wb")
  except Exception:
    os.close(jpg_fd)
    raise
  try:
    with jpg_file:
      out.save(jpg_file, "JPEG", quality=92)
  except Exception:
    if os.path.isfile(dest_jpg) and not os.path.islink(dest_jpg):
      try:
        os.unlink(dest_jpg)
      except OSError:
        pass
    raise
  print(f"Saved {dest_jpg}")

  # Convert to WebP using ffmpeg with a bounded timeout, explicit muxer,
  # local file protocol only, and atomic replace to avoid symlink TOCTOU.
  tmp_fd, tmp_webp = tempfile.mkstemp(prefix=f".{out_name}.", suffix=".webp", dir=dest_dir_real)
  os.close(tmp_fd)
  replaced = False
  try:
    subprocess.run(
        ["ffmpeg", "-y", "-nostdin", "-protocol_whitelist", "file", "-f", "mjpeg", "-i", f"file:{dest_jpg}", "-f", "webp", f"file:{tmp_webp}"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=60,
    )
    os.chmod(tmp_webp, 0o644)
    os.replace(tmp_webp, dest_webp)
    replaced = True
  except Exception:
    if os.path.isfile(tmp_webp) and not os.path.islink(tmp_webp):
      try:
        os.unlink(tmp_webp)
      except OSError:
        pass
    if os.path.isfile(dest_jpg) and not os.path.islink(dest_jpg):
      try:
        os.unlink(dest_jpg)
      except OSError:
        pass
    if replaced and os.path.isfile(dest_webp) and not os.path.islink(dest_webp):
      try:
        os.unlink(dest_webp)
      except OSError:
        pass
    raise
  print(f"Saved {dest_webp}")

def main():
  parser = argparse.ArgumentParser(
      description="Overlay mock Brussels bike counter totems onto station photos."
  )
  parser.add_argument(
      "--cb1101",
      default=os.environ.get("IMG_CB1101"),
      help="Path to source image for CB1101 (or set IMG_CB1101 env var)",
  )
  parser.add_argument(
      "--cek31",
      default=os.environ.get("IMG_CEK31"),
      help="Path to source image for CEK31 (or set IMG_CEK31 env var)",
  )
  args = parser.parse_args()

  cb1101_path = args.cb1101.strip() if isinstance(args.cb1101, str) else args.cb1101
  cek31_path = args.cek31.strip() if isinstance(args.cek31, str) else args.cek31

  if not cb1101_path and not cek31_path:
    parser.error("Provide at least one source image via --cb1101 / --cek31 or IMG_CB1101 / IMG_CEK31 env vars.")

  print("Processing station photos into WebP images with mock counter totems...")
  if cb1101_path:
    draw_totem(cb1101_path, "CB1101", 4890, "CB1101")
  if cek31_path:
    draw_totem(cek31_path, "CEK31", 3320, "CEK31")
  print("Done!")

if __name__ == "__main__":
  main()
