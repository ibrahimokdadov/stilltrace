import { SIDE } from "./core.js";
export function check(signal) {
  if (signal?.aborted) throw new DOMException("Canceled", "AbortError");
}
function wait(v, event, act, signal, timeout = 10000) {
  return new Promise((ok, no) => {
    check(signal);
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      v.removeEventListener(event, done);
      v.removeEventListener("error", fail);
      signal?.removeEventListener("abort", cancel);
    };
    const done = () => {
        cleanup();
        ok();
      },
      fail = () => {
        cleanup();
        no(
          Error(v.error?.message || "Video cannot be decoded by this browser"),
        );
      },
      cancel = () => {
        cleanup();
        no(new DOMException("Canceled", "AbortError"));
      };
    v.addEventListener(event, done);
    v.addEventListener("error", fail);
    signal?.addEventListener("abort", cancel, { once: true });
    timer = setTimeout(() => {
      cleanup();
      no(Error("Timed out reading a video frame"));
    }, timeout);
    try {
      act();
    } catch (e) {
      cleanup();
      no(e);
    }
  });
}
export async function reader(file, signal) {
  check(signal);
  const el = document.createElement("video"),
    url = URL.createObjectURL(file);
  el.preload = "auto";
  el.muted = true;
  el.playsInline = true;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.removeAttribute("src");
    el.load();
    URL.revokeObjectURL(url);
  };
  try {
    await wait(
      el,
      "loadeddata",
      () => {
        el.src = url;
        el.load();
      },
      signal,
    );
    if (!(el.duration > 0 && Number.isFinite(el.duration) && el.videoWidth > 0))
      throw Error("Unknown video duration or unsupported format");
  } catch (e) {
    close();
    throw e;
  }
  const can = document.createElement("canvas");
  can.width = can.height = SIDE;
  const ctx = can.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  return {
    duration: el.duration,
    aspect: el.videoWidth / el.videoHeight,
    close,
    async sample(t) {
      check(signal);
      const to = Math.max(0, Math.min(t, el.duration - 0.025));
      if (Math.abs(el.currentTime - to) > 0.001)
        await wait(
          el,
          "seeked",
          () => {
            el.currentTime = to;
          },
          signal,
        );
      check(signal);
      ctx.drawImage(el, 0, 0, SIDE, SIDE);
      return ctx.getImageData(0, 0, SIDE, SIDE).data;
    },
    poster(max = 340) {
      const c = document.createElement("canvas");
      const f = Math.min(max / el.videoWidth, max / el.videoHeight, 1);
      c.width = Math.max(1, Math.round(el.videoWidth * f));
      c.height = Math.max(1, Math.round(el.videoHeight * f));
      c.getContext("2d").drawImage(el, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.79);
    },
  };
}
export async function imageData(file) {
  if (
    !file ||
    file.size > 24 * 1024 * 1024 ||
    (!/^image\/(png|jpeg|webp|avif|bmp)$/i.test(file.type) &&
      !/\.(png|jpe?g|webp|avif|bmp)$/i.test(file.name))
  )
    throw Error("Choose a PNG, JPEG, WebP, AVIF or BMP image under 24 MB.");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.height = c.width = SIDE;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, SIDE, SIDE);
    return {
      p: ctx.getImageData(0, 0, SIDE, SIDE).data,
      aspect: img.naturalWidth / img.naturalHeight,
      url,
      name: file.name,
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw Error("This image could not be decoded.");
  }
}
