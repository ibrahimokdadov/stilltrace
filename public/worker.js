import {
  grid,
  rank,
  verify,
  detail,
  pack,
  unpack,
  proxyScore,
} from "./core.js";
const clips = new Map();
self.onmessage = ({ data: m }) => {
  try {
    let value = null;
    switch (m.op) {
      case "reset":
        clips.clear();
        break;
      case "put":
        clips.set(m.clip.id, m.clip);
        break;
      case "add": {
        let c = clips.get(m.id);
        if (c) c.samples.push(...m.frames);
        break;
      }
      case "frame":
        value = { d: grid(m.p), v: pack(m.p) };
        break;
      case "rank": {
        const texture = detail(m.p);
        if (texture < 5) {
          value = { rows: [], texture };
          break;
        }
        const candidates = rank(grid(m.p), m.aspect, clips.values()).slice(
          0,
          5,
        );
        const rows = [];
        for (const k of candidates) {
          if (k.rough > 50) continue;
          const c = clips.get(k.id);
          const set = new Set(k.near);
          let winner = null;
          for (const f of c.samples) {
            if (!set.has(f.t)) continue;
            const px = unpack(f.v),
              score = proxyScore(m.p, px, m.aspect, c.aspect);
            if (!winner || score < winner.score)
              winner = { id: c.id, t: f.t, score, px, times: k.times };
          }
          if (winner) rows.push(winner);
        }
        value = {
          rows: rows.sort((a, b) => a.score - b.score).slice(0, 3),
          texture,
        };
        break;
      }
      case "verify":
        value = proxyScore(m.q, m.f, m.qa, m.sa);
        break;
      default:
        throw Error("Unknown operation");
    }
    self.postMessage({ seq: m.seq, value });
  } catch (e) {
    self.postMessage({ seq: m.seq, error: e.message });
  }
};
