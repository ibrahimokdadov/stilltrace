// Pure, deterministic image operations. Pixels are 48x48 RGBA; an indexed frame costs 192 bytes plus its timestamp.
export const SIDE = 48,
  GRID = 8,
  BYTES = GRID * GRID * 3,
  VERSION = 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const nextTick = () => new Promise((r) => setTimeout(r, 0));
export function grid(p) {
  const a = new Uint8Array(BYTES);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      let r = 0,
        g = 0,
        b = 0;
      for (let j = 0; j < 6; j++) {
        let i = ((y * 6 + j) * 48 + x * 6) * 4;
        for (let k = 0; k < 6; k++, i += 4) {
          r += p[i];
          g += p[i + 1];
          b += p[i + 2];
        }
      }
      let o = (y * 8 + x) * 3;
      a[o] = Math.round(r / 36);
      a[o + 1] = Math.round(g / 36);
      a[o + 2] = Math.round(b / 36);
    }
  return a;
}
export function delta(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / a.length;
}
export function coarseTimes(duration) {
  const end = Math.max(0, duration - 0.06);
  return [
    ...new Set(
      [0.06, 0.32, 0.63, 0.9].map((v) => Math.round(end * v * 100) / 100),
    ),
  ];
}
export function stepFor(duration) {
  return duration <= 60 ? 0.75 : duration <= 600 ? 1.5 : 2.5;
}
// Map a query's content into the source frame. Aspect change is treated as a crop, never a rotation.
export function layouts(sa = 1, qa = 1) {
  const ratio = clamp(qa / sa, 0.15, 6.67),
    w = Math.min(1, ratio),
    h = Math.min(1, 1 / ratio);
  const a = [];
  for (const scale of [1, 0.8]) {
    const W = w * scale,
      H = h * scale;
    const anchors = [[0.5, 0.5]];
    if (W < 0.93) anchors.push([0.17, 0.5], [0.83, 0.5]);
    if (H < 0.93) anchors.push([0.5, 0.17], [0.5, 0.83]);
    for (const [x, y] of anchors)
      a.push({ x: (1 - W) * x, y: (1 - H) * y, w: W, h: H });
  }
  return a;
}
const snap = (v, n) => clamp(Math.floor(v * n), 0, n - 1);
// Candidate retrieval excludes annoying top/bottom text but still compares spatial layout.
function lookup(sa, qa) {
  return layouts(sa, qa).map((box) => {
    const ids = [];
    for (let y = 1; y <= 5; y++)
      for (let x = 1; x <= 6; x++)
        ids.push(
          3 *
            (snap(box.y + ((y + 0.5) / 8) * box.h, 8) * 8 +
              snap(box.x + ((x + 0.5) / 8) * box.w, 8)),
        );
    return ids;
  });
}
export function rank(query, qa, library) {
  const out = [],
    maps = new Map();
  for (const clip of library) {
    if (!clip.samples.length) continue;
    const key = clip.aspect.toFixed(3);
    if (!maps.has(key)) maps.set(key, lookup(clip.aspect, qa));
    let best = Infinity,
      peaks = [];
    for (const frame of clip.samples) {
      let e = Infinity;
      for (const ids of maps.get(key)) {
        let sum = 0,
          k = 0;
        for (let y = 1; y <= 5; y++)
          for (let x = 1; x <= 6; x++) {
            let i = (8 * y + x) * 3,
              j = ids[k++];
            sum +=
              Math.abs(query[i] - frame.d[j]) +
              Math.abs(query[i + 1] - frame.d[j + 1]) +
              Math.abs(query[i + 2] - frame.d[j + 2]);
          }
        e = Math.min(e, sum / 90);
      }
      if (e < best) best = e;
      peaks.push([frame.t, e]);
    }
    peaks.sort((a, b) => a[1] - b[1]);
    const times = [peaks[0][0]];
    const alt = peaks.find((f) => Math.abs(f[0] - times[0]) > 1);
    if (alt) times.push(alt[0]);
    out.push({
      id: clip.id,
      rough: best,
      times,
      near: peaks.slice(0, 12).map((f) => f[0]),
    });
  }
  return out.sort((a, b) => a.rough - b.rough);
}
export function detail(p) {
  let s = 0,
    s2 = 0,
    n = 0;
  for (let y = 5; y < 40; y++)
    for (let x = 3; x < 45; x++) {
      let i = 4 * (48 * y + x),
        v = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
      s += v;
      s2 += v * v;
      n++;
    }
  return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
}
// Local verification compares 9 regions. Color distance prevents unrelated colors matching;
// normalized luminance correlation helps with compression/exposure. Discard two worst tiles (captions).
export function verify(q, f, qa, sa) {
  let best = Infinity;
  for (const box of layouts(sa, qa)) {
    let patches = [];
    for (let py = 0; py < 3; py++)
      for (let px = 0; px < 3; px++) {
        let diff = 0,
          a = 0,
          b = 0,
          aa = 0,
          bb = 0,
          ab = 0,
          n = 0;
        for (let y = 3 + py * 14; y < 17 + py * 14; y += 2)
          for (let x = 3 + px * 14; x < 17 + px * 14; x += 2) {
            const i = (48 * y + x) * 4,
              j =
                4 *
                (48 * snap(box.y + ((y + 0.5) / 48) * box.h, 48) +
                  snap(box.x + ((x + 0.5) / 48) * box.w, 48));
            const A = (q[i] + 2 * q[i + 1] + q[i + 2]) / 4,
              B = (f[j] + 2 * f[j + 1] + f[j + 2]) / 4;
            diff +=
              (Math.abs(q[i] - f[j]) +
                Math.abs(q[i + 1] - f[j + 1]) +
                Math.abs(q[i + 2] - f[j + 2])) /
              3;
            a += A;
            b += B;
            aa += A * A;
            bb += B * B;
            ab += A * B;
            n++;
          }
        let va = Math.max(0, aa - (a * a) / n),
          vb = Math.max(0, bb - (b * b) / n);
        let corr =
          Math.sqrt(va * vb) > n * 10
            ? clamp((ab - (a * b) / n) / Math.sqrt(va * vb), -1, 1)
            : 1;
        patches.push(diff / n + 12 * (1 - corr));
      }
    const core = patches.slice(0, 6),
      bottom = patches.slice(6);
    const caption =
      Math.max(...core) < 12 && Math.min(...bottom) > Math.max(...core) + 15;
    patches.sort((a, b) => a - b);
    const loss = caption
      ? core.reduce((a, b) => a + b, 0) / 6 + 2
      : patches.slice(0, 7).reduce((a, b) => a + b, 0) / 7 + 0.12 * patches[7];
    best = Math.min(best, loss);
  }
  return best;
}
export function verdict(rows, texture) {
  if (!rows.length || texture < 5) return "none";
  const a = rows[0].score,
    b = rows[1]?.score ?? Infinity;
  if (a > 25) return "none";
  if ((b - a < Math.max(3, a * 0.22) && b < 27) || a > 15) return "possible";
  return "match";
}
// 32x32 RGB565 preview for independent pixel-level verification (2 KiB per sample).
export function pack(p) {
  const out = new Uint16Array(1024);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      let i =
        4 * (Math.floor((y + 0.5) * 1.5) * 48 + Math.floor((x + 0.5) * 1.5));
      out[y * 32 + x] =
        ((p[i] >> 3) << 11) | ((p[i + 1] >> 2) << 5) | (p[i + 2] >> 3);
    }
  return out;
}
export function unpack(px) {
  let p = new Uint8ClampedArray(48 * 48 * 4);
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 48; x++) {
      let v = px[Math.floor((y * 2) / 3) * 32 + Math.floor((x * 2) / 3)],
        i = (y * 48 + x) * 4;
      p[i] = (((v >>> 11) & 31) * 255) / 31;
      p[i + 1] = (((v >>> 5) & 63) * 255) / 63;
      p[i + 2] = ((v & 31) * 255) / 31;
      p[i + 3] = 255;
    }
  return p;
}
// Verify coarse hits with aligned spatial color/texture. Compare smoothed cells as well as fine detail:
// the same scene can lose pixel-level correlation after it is cropped, then shrunk to thumbnail size.
export function proxyScore(q, f, qa, sa) {
  const fine = verify(q, f, qa, sa);
  let best = Infinity;
  for (const box of layouts(sa, qa)) {
    let errors = [],
      qv = [],
      fv = [];
    for (let gy = 0; gy < 5; gy++)
      for (let gx = 0; gx < 6; gx++) {
        const a = [0, 0, 0],
          b = [0, 0, 0];
        let n = 0;
        for (let sy = 1; sy <= 3; sy++)
          for (let sx = 1; sx <= 3; sx++) {
            const x = 0.04 + (0.92 * (gx + sx / 4)) / 6,
              y = 0.07 + (0.64 * (gy + sy / 4)) / 5;
            let i = (snap(y, 48) * 48 + snap(x, 48)) * 4,
              j =
                (snap(box.y + y * box.h, 48) * 48 +
                  snap(box.x + x * box.w, 48)) *
                4;
            for (let k = 0; k < 3; k++) {
              a[k] += q[i + k];
              b[k] += f[j + k];
            }
            n++;
          }
        errors.push(
          (Math.abs(a[0] - b[0]) +
            Math.abs(a[1] - b[1]) +
            Math.abs(a[2] - b[2])) /
            (3 * n),
        );
        qv.push((a[0] + 2 * a[1] + a[2]) / (4 * n));
        fv.push((b[0] + 2 * b[1] + b[2]) / (4 * n));
      }
    errors.sort((a, b) => a - b);
    let N = qv.length,
      aq = qv.reduce((s, v) => s + v, 0) / N,
      af = fv.reduce((s, v) => s + v, 0) / N,
      cov = 0,
      vq = 0,
      vf = 0;
    for (let i = 0; i < N; i++) {
      const x = qv[i] - aq,
        y = fv[i] - af;
      cov += x * y;
      vq += x * x;
      vf += y * y;
    }
    const corr = vq * vf > 1 ? clamp(cov / Math.sqrt(vq * vf), -1, 1) : 0;
    const e =
      errors.slice(0, 26).reduce((n, v) => n + v, 0) / 26 + 15 * (1 - corr);
    best = Math.min(best, e);
  }
  return 0.75 * best + 0.25 * fine;
}
