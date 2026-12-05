import { fromSidecar } from "./sidecar.js";
import { coarseTimes, stepFor, delta, nextTick } from "./core.js";
import { reader, check } from "./media.js";
import { identity, load, save } from "./store.js";
const pause = (s) => new Promise((r) => setTimeout(r, s));
export class Engine {
  constructor() {
    this.worker = new Worker(new URL("./worker.js", import.meta.url), {
      type: "module",
    });
    this.pending = new Map();
    this.seq = 0;
    this.worker.onmessage = ({ data: m }) => {
      const p = this.pending.get(m.seq);
      if (!p) return;
      this.pending.delete(m.seq);
      if (m.error) p[1](Error(m.error));
      else p[0](m.value);
    };
    this.worker.onerror = (e) => {
      for (const [, v] of this.pending)
        v[1](Error(e.message || "Search worker stopped"));
      this.pending.clear();
    };
  }
  call(op, args = {}, transfer = []) {
    return new Promise((ok, no) => {
      const seq = ++this.seq;
      this.pending.set(seq, [ok, no]);
      this.worker.postMessage({ op, ...args, seq }, transfer);
    });
  }
}
export class Library {
  constructor(engine, update, activity = () => {}) {
    this.activity = activity;
    this.engine = engine;
    this.update = update;
    this.controller = new AbortController();
    this.clips = new Map();
    this.paused = false;
    this.cacheWarning = false;
    this.phase = "empty";
    this.reused = 0;
    this.skipped = [];
    this.prebuilt = 0;
    this.cacheHits = 0;
  }
  stop() {
    this.controller.abort();
  }
  get searchable() {
    return [...this.clips.values()].filter((c) => c.samples.length).length;
  }
  get sampleCount() {
    let n = 0;
    for (const c of this.clips.values()) n += c.samples.length;
    return n;
  }
  get scanning() {
    return this.phase === "overview" || this.phase === "detail";
  }
  async gate() {
    const sig = this.controller.signal;
    check(sig);
    while (this.paused) {
      await pause(100);
      check(sig);
    }
  }
  async store(c) {
    if (this.cacheWarning) return;
    try {
      const { id, duration, aspect, samples, poster, done, cursor } = c;
      await save("indices", c.key, {
        id,
        duration,
        aspect,
        samples,
        poster,
        done,
        cursor,
      });
    } catch {
      this.cacheWarning = true;
    }
  }
  async run(files, fresh = false, demoPace = false) {
    const sig = this.controller.signal;
    try {
      await this.engine.call("reset");
      check(sig);
      this.total = files.length;
      this.phase = "overview";
      this.update();
      for (const entry of files) {
        await this.gate();
        try {
          this.activity(entry.id);
          const file = await entry.getFile();
          check(sig);
          const id = entry.id,
            key = await identity(file, id);
          let cached = null;
          try {
            if (!fresh) cached = await load("indices", key);
          } catch {
            this.cacheWarning = true;
          }
          check(sig);
          let side = null;
          if (!fresh && !cached?.done && entry.getSidecar) {
            try {
              side = await fromSidecar(await entry.getSidecar(), file, key);
            } catch {}
            check(sig);
          }
          let c;
          if (side) {
            c = side;
            this.prebuilt++;
            await this.store(c);
          } else if (cached?.samples?.length) {
            c = { ...cached, id, file, key };
            this.reused++;
            if (c.done) this.cacheHits++;
          } else {
            const v = await reader(file, sig);
            try {
              c = {
                id,
                key,
                file,
                aspect: v.aspect,
                duration: v.duration,
                poster: "",
                samples: [],
                done: false,
                cursor: 0,
              };
              const times = coarseTimes(v.duration);
              for (const [i, t] of times.entries()) {
                await this.gate();
                const p = await v.sample(t);
                const desc = await this.engine.call("frame", { p }, [p.buffer]);
                c.samples.push({ t, ...desc });
                this.activity(id, i + 1, times.length);
                if (!c.poster) c.poster = v.poster(200);
              }
              await this.store(c);
            } finally {
              v.close();
            }
          }
          check(sig);
          this.clips.set(id, c);
          await this.engine.call("put", {
            clip: { id, aspect: c.aspect, samples: c.samples },
          });
        } catch (e) {
          if (sig.aborted) throw e;
          this.skipped.push({ id: entry.id, reason: e.message });
        }
        this.update();
        if (demoPace) await pause(850);
        await nextTick();
      }
      check(sig);
      this.phase = "detail";
      this.update();
      let queue = [...this.clips.values()].filter((c) => !c.done);
      while (queue.length) {
        await this.gate();
        const c = queue.shift();
        try {
          await this.enrich(c);
          if (!c.done) queue.push(c);
        } catch (e) {
          if (sig.aborted) throw e;
          this.skipped.push({
            id: c.id,
            reason: "Detailed scan incomplete: " + e.message,
          });
        }
        this.update();
        if (demoPace) await pause(850);
        await nextTick();
      }
      check(sig);
      this.phase = "ready";
      this.update();
    } catch (e) {
      if (!sig.aborted) {
        this.phase = "error";
        this.skipped.push({ id: "Index", reason: e.message });
        this.update();
      }
    }
  }
  async enrich(c) {
    const sig = this.controller.signal;
    this.activity(c.id, c.cursor, c.duration);
    const v = await reader(c.file, sig);
    try {
      const step = stepFor(c.duration),
        end = Math.max(0, c.duration - 0.04),
        last = c.cursor,
        until = Math.min(end, last + step * 24);
      const existing = new Set(c.samples.map((f) => Math.round(f.t * 20)));
      const frames = [];
      let prev = null,
        prevT = 0,
        kept = -Infinity;
      const read = async (t) => {
        const p = await v.sample(t);
        return this.engine.call("frame", { p }, [p.buffer]);
      };
      const add = (t, d) => {
        let bin = Math.round(t * 20);
        if (!existing.has(bin)) {
          frames.push({ t, ...d });
          existing.add(bin);
        }
      };
      for (let t = last; t < until + 0.0001; t += step) {
        await this.gate();
        const d = await read(t);
        if (!prev || delta(prev.d, d.d) > 7 || t - kept >= 4) {
          add(t, d);
          kept = t;
        }
        // Look on both sides of a large sampled change, not merely at the later probe.
        if (prev && delta(prev.d, d.d) > 24) {
          let lo = prevT,
            hi = t;
          for (let j = 0; j < 2; j++) {
            const mid = (lo + hi) / 2,
              m = await read(mid);
            add(mid, m);
            if (delta(prev.d, m.d) > delta(m.d, d.d)) hi = mid;
            else lo = mid;
          }
        }
        prev = d;
        prevT = t;
        this.activity(c.id, t, c.duration);
      }
      if (until >= end - 0.001 && end > 0) add(end, await read(end));
      check(sig);
      c.cursor = until;
      c.done = until >= end - 0.001;
      c.samples.push(...frames);
      if (frames.length) await this.engine.call("add", { id: c.id, frames });
      await this.store(c);
    } finally {
      v.close();
    }
  }
}
export async function findCandidates(engine, lib, query, signal, stage) {
  check(signal);
  stage("Verifying indexed source frames…");
  const { texture, rows } = await engine.call("rank", {
    p: query.p,
    aspect: query.aspect,
  });
  check(signal);
  for (const r of rows) {
    const c = lib.clips.get(r.id),
      can = document.createElement("canvas");
    can.width = can.height = 48;
    can.getContext("2d").putImageData(new ImageData(r.px, 48, 48), 0, 0);
    const poster = document.createElement("canvas");
    poster.width =
      c.aspect >= 1 ? 200 : Math.max(1, Math.round(200 * c.aspect));
    poster.height =
      c.aspect >= 1 ? Math.max(1, Math.round(200 / c.aspect)) : 200;
    poster.getContext("2d").drawImage(can, 0, 0, poster.width, poster.height);
    r.image = poster.toDataURL("image/jpeg", 0.8);
    delete r.px;
  }
  return { texture, rows };
}
export async function refine(engine, c, query, at, signal) {
  const v = await reader(c.file, signal);
  try {
    let best = null;
    const tested = new Set();
    const probe = async (t) => {
      t = Math.max(0, Math.min(c.duration - 0.035, t));
      const k = Math.round(t * 50);
      if (tested.has(k)) return;
      tested.add(k);
      const f = await v.sample(t),
        score = await engine.call(
          "verify",
          { q: query.p, f, qa: query.aspect, sa: c.aspect },
          [f.buffer],
        );
      if (!best || score < best.score)
        best = { t, score, image: v.poster(560) };
    };
    const step = stepFor(c.duration);
    for (const off of [-1, -0.5, 0, 0.5, 1]) await probe(at + off * step);
    const t = best.t;
    for (const off of [-0.18, 0.18]) await probe(t + off);
    check(signal);
    return best;
  } finally {
    v.close();
  }
}
