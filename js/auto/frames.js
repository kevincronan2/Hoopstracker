// Frame access for a local video file: seeking, region signatures and JPEG frames.

export class FrameGrabber {
  constructor(url) {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.preload = 'auto';
    this.video.playsInline = true;
    this.video.src = url;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  async ready() {
    const v = this.video;
    if (v.readyState < 1) await once(v, 'loadedmetadata');
    // Browser recordings (MediaRecorder .webm) report an Infinity duration until the end is found.
    if (!Number.isFinite(v.duration)) {
      v.currentTime = 1e7;
      await once(v, 'durationchange', 8000).catch(() => {});
      v.currentTime = 0;
      await once(v, 'seeked', 8000).catch(() => {});
    }
    this.duration = v.duration;
    this.width = v.videoWidth;
    this.height = v.videoHeight;
    return this;
  }

  async seek(t) {
    const v = this.video;
    const target = Math.min(Math.max(0, t), Math.max(0, this.duration - 0.05));
    if (Math.abs(v.currentTime - target) < 0.01 && v.readyState >= 2) return;
    v.currentTime = target;
    await once(v, 'seeked', 15000);
  }

  /** Small grayscale thumbnail of a normalized region {x,y,w,h} as a Uint8Array. */
  signature(region, w = 48, h = 16) {
    const c = this.canvas;
    c.width = w;
    c.height = h;
    const v = this.video;
    this.ctx.drawImage(v, region.x * v.videoWidth, region.y * v.videoHeight, region.w * v.videoWidth, region.h * v.videoHeight, 0, 0, w, h);
    const px = this.ctx.getImageData(0, 0, w, h).data;
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
    return out;
  }

  /** Draw a normalized region of the current frame onto ctx at (dx, dy) scaled to height dh. */
  drawRegion(ctx, region, dx, dy, dh) {
    const v = this.video;
    const sw = region.w * v.videoWidth;
    const sh = region.h * v.videoHeight;
    const dw = Math.round((sw / sh) * dh);
    ctx.drawImage(v, region.x * v.videoWidth, region.y * v.videoHeight, sw, sh, dx, dy, dw, dh);
    return dw;
  }

  /** Current frame as base64 JPEG resized to `maxWidth`. */
  async jpeg(maxWidth = 1280, quality = 0.8) {
    const v = this.video;
    const scale = Math.min(1, maxWidth / v.videoWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return canvasToBase64(c, quality);
  }

  destroy() {
    this.video.removeAttribute('src');
    this.video.load();
  }
}

export function meanDiff(a, b) {
  if (!a || !b) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

export async function canvasToBase64(canvas, quality = 0.85) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

function once(el, event, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      el.removeEventListener(event, done);
      reject(new Error(`Timed out waiting for video ${event}`));
    }, timeout);
    function done() {
      clearTimeout(timer);
      resolve();
    }
    el.addEventListener(event, done, { once: true });
  });
}
