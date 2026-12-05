import test from "node:test";
import assert from "node:assert/strict";
import {
  grid,
  delta,
  coarseTimes,
  stepFor,
  rank,
  detail,
  verify,
  verdict,
  layouts,
} from "../public/core.js";
import { identity, isVideo } from "../public/store.js";
function image(variant = 0) {
  const p = new Uint8ClampedArray(48 * 48 * 4);
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 48; x++) {
      const i = 4 * (y * 48 + x);
      p[i] = (x * 4 + y + variant) % 256;
      p[i + 1] = (y * 5 + variant) % 256;
      p[i + 2] = (x ^ y) * 4;
      p[i + 3] = 255;
    }
  return p;
}
test("fingerprints retain spatial information and same pixels verify at zero error", () => {
  let p = image(),
    q = image(130);
  assert.equal(grid(p).length, 192);
  assert.equal(delta(grid(p), grid(p)), 0);
  assert.equal(verify(p, p, 1, 1), 0);
  assert.ok(verify(p, q, 1, 1) > 25);
  assert.ok(detail(p) > 5);
});
test("sample coverage has a bounded early pass regardless of runtime", () => {
  for (let dur of [0.02, 2, 14400]) {
    let pts = coarseTimes(dur);
    assert.ok(pts.length <= 4 && pts.every((t) => t >= 0 && t < dur));
  }
  assert.ok(stepFor(7200) <= 3);
});
test("low-texture, duplicate candidates and unrelated scenes are not certain hits", () => {
  assert.equal(verdict([{ score: 1 }], 0), "none");
  assert.equal(verdict([{ score: 1 }, { score: 1 }], 50), "possible");
  assert.equal(verdict([{ score: 30 }], 55), "none");
  assert.equal(verdict([{ score: 5 }, { score: 35 }], 50), "match");
});
test("shortlist ranks distinct source files (not repeated frames) and finds the right file", () => {
  let a = grid(image()),
    b = grid(image(130));
  let result = rank(a, 1, [
    { id: "wrong", aspect: 1, samples: [{ d: b, t: 1 }] },
    {
      id: "right",
      aspect: 1,
      samples: [
        { d: a, t: 2 },
        { d: a, t: 4 },
      ],
    },
  ]);
  assert.equal(result[0].id, "right");
  assert.equal(result.length, 2);
  assert.equal(result[0].times[0], 2);
});
test("crop layouts remain in-frame and tolerate a changed caption band", () => {
  for (let { x, y, w, h } of layouts(16 / 9, 9 / 16))
    assert.ok(x >= 0 && y >= 0 && x + w <= 1.0001 && y + h <= 1.0001);
  let q = image(),
    f = image();
  q.fill(0, 4 * 48 * 39);
  assert.ok(verify(q, f, 1, 1) < 10);
});
test("cache identities distinguish edits with the same path, length and mtime", async () => {
  let mk = (v) =>
    new File([new Uint8Array(24000).fill(v)], "a.webm", { lastModified: 100 });
  assert.notEqual(
    await identity(mk(2), "a.webm"),
    await identity(mk(3), "a.webm"),
  );
  assert.equal(
    await identity(mk(2), "a.webm"),
    await identity(mk(2), "a.webm"),
  );
  assert.ok(isVideo(mk(2)));
  assert.ok(!isVideo({ name: "notes.pdf", type: "application/pdf" }));
});
