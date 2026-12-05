// Optional compact read-only index, generated alongside an explicitly chosen source video.
import { VERSION, BYTES } from "./core.js";
export const SUFFIX = ".stilltrace.gz",
  LIMIT = 64 * 1024 * 1024;
export async function fromSidecar(blob, file, key) {
  if (
    !blob ||
    blob.size < 20 ||
    blob.size > LIMIT ||
    typeof DecompressionStream === "undefined"
  )
    return null;
  const stream = blob
      .stream()
      .pipeThrough(new DecompressionStream("gzip"))
      .getReader(),
    parts = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await stream.read();
      if (done) break;
      size += value.length;
      if (size > LIMIT) {
        await stream.cancel();
        return null;
      }
      parts.push(value);
    }
  } finally {
    stream.releaseLock();
  }
  const x = JSON.parse(await new Blob(parts).text()),
    [, id, bytes, mtime, sig] = JSON.parse(key);
  if (
    x.v !== VERSION ||
    x.src?.name !== file.name ||
    x.src.size !== bytes ||
    Math.abs(x.src.mtime - mtime) > 2 ||
    x.src.sig !== sig ||
    !Number.isFinite(x.duration) ||
    x.duration <= 0 ||
    !(x.aspect >= 0.03 && x.aspect <= 32) ||
    !Array.isArray(x.times) ||
    !x.times.length ||
    x.times.length > 20000
  )
    return null;
  if (
    x.times.some(
      (t, i) =>
        !Number.isFinite(t) ||
        t < 0 ||
        t > x.duration + 0.2 ||
        (i && t <= x.times[i - 1]),
    )
  )
    return null;
  const stride = BYTES + 2048;
  if (
    typeof x.data !== "string" ||
    x.data.length !== 4 * Math.ceil((stride * x.times.length) / 3)
  )
    return null;
  const b = Uint8Array.from(atob(x.data), (s) => s.charCodeAt(0));
  if (b.length !== x.times.length * stride) return null;
  return {
    id,
    key,
    file,
    aspect: x.aspect,
    duration: x.duration,
    done: true,
    cursor: x.duration,
    poster: "",
    samples: x.times.map((t, i) => {
      const off = i * stride;
      return {
        t,
        d: b.slice(off, off + BYTES),
        v: new Uint16Array(b.buffer, off + BYTES, 1024),
      };
    }),
  };
}
