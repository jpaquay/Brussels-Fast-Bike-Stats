import os
import subprocess
from PIL import Image, ImageDraw, ImageFont

IMG_CB1101 = "/usr/local/google/home/jpaquay/.gemini/jetski/brain/4824d3c1-51ee-4110-932c-3ba1feb5380a/.user_uploaded/media_1785257364970.jpg"
IMG_CEK31 = "/usr/local/google/home/jpaquay/.gemini/jetski/brain/4824d3c1-51ee-4110-932c-3ba1feb5380a/.user_uploaded/media_1785257365120.jpg"

DEST_DIR = os.path.join(os.cwd(), "public", "images", "counters")

def draw_totem(img_path, counter_id, total_count, out_name):
  im = Image.open(img_path).convert("RGBA")
  w, h = im.size
  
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
  
  # Draw Bike Icon Circle & Text
  cy = sy1 + int((sy2 - sy1) * 0.3)
  draw.ellipse([sx1 + 4, sy1 + 4, sx2 - 4, cy], fill=(16, 185, 129, 220))
  
  # Digital Counter Text Box
  draw.rectangle([sx1 + 4, cy + 4, sx2 - 4, sy2 - 4], fill=(5, 5, 5, 255))
  
  # Draw "BRUSSELS BIKE COUNTER" text label below screen
  label_y = sy2 + 8
  draw.rectangle([sx1, label_y, sx2, label_y + 16], fill=(16, 185, 129, 255))

  # Composite overlay
  out = Image.alpha_composite(im, overlay).convert("RGB")
  
  dest_jpg = os.path.join(DEST_DIR, f"{out_name}.jpg")
  dest_webp = os.path.join(DEST_DIR, f"{out_name}.webp")
  
  out.save(dest_jpg, "JPEG", quality=92)
  print(f"Saved {dest_jpg}")
  
  # Convert to WebP using ffmpeg
  subprocess.run(["ffmpeg", "-i", dest_jpg, dest_webp, "-y"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
  print(f"Saved {dest_webp}")

def main():
  print("Processing uploaded photos into official station WebP images with mock counter totems...")
  draw_totem(IMG_CB1101, "CB1101", 4890, "CB1101")
  draw_totem(IMG_CEK31, "CEK31", 3320, "CEK31")
  print("Done!")

if __name__ == "__main__":
  main()
