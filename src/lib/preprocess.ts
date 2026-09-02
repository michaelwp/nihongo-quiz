/**
 * Crops a canvas down to the bounding box of the drawn ink (with padding)
 * and returns it as a PNG data URL. Tesseract recognizes an isolated,
 * tightly-cropped glyph far more reliably than one lost in a big blank canvas.
 */
export function cropToInk(canvas: HTMLCanvasElement): string | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  // Ink is drawn near-black on a white background, so flag any pixel that's
  // noticeably darker than white as part of the glyph.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r < 200 || g < 200 || b < 200) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const padding = Math.round(Math.max(maxX - minX, maxY - minY) * 0.3) + 20;
  const cropX = Math.max(0, minX - padding);
  const cropY = Math.max(0, minY - padding);
  const cropW = Math.min(width, maxX + padding) - cropX;
  const cropH = Math.min(height, maxY + padding) - cropY;

  const out = document.createElement("canvas");
  // Kanji pack many close strokes into a small area, so upscale generously
  // to keep them from blurring together once Tesseract downsamples internally.
  const scale = 6;
  out.width = cropW * scale;
  out.height = cropH * scale;
  const outCtx = out.getContext("2d");
  if (!outCtx) return null;

  outCtx.fillStyle = "#ffffff";
  outCtx.fillRect(0, 0, out.width, out.height);
  outCtx.imageSmoothingEnabled = true;
  outCtx.drawImage(
    canvas,
    cropX,
    cropY,
    cropW,
    cropH,
    0,
    0,
    out.width,
    out.height,
  );

  return out.toDataURL("image/png");
}
