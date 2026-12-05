// Local optional fast path: one FFmpeg decode pass for shot changes AND periodic coverage.
import { spawn } from "node:child_process";
import { promisify } from "node:util";
import { gzip as zip, createGunzip } from "node:zlib";
import { createReadStream } from "node:fs";
import {
  open,
  stat,
  readdir,
  writeFile,
  rename,
  unlink,
} from "node:fs/promises";
import { resolve, basename, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { grid, pack, stepFor, VERSION, BYTES } from "../public/core.js";
import { SUFFIX } from "../public/sidecar.js";
const gzip = promisify(zip);
const file = process.argv[2];
if (!file || file === "--help") {
  console.log(
    "Usage: node tools/preindex.mjs <video folder> [--force] [--shallow]\nWrites a .stilltrace.gz sidecar beside each video, never edits the video. Requires ffmpeg and ffprobe on PATH.",
  );
  process.exit(file ? 0 : 1);
}
const root = resolve(file),
  force = process.argv.includes("--force"),
  deep = !process.argv.includes("--shallow");
if (!(await stat(root)).isDirectory()) throw Error("Select a folder");
async function* walk(dir) {
  for (const f of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    if (f.isDirectory() && deep) yield* walk(p);
    else if (
      f.isFile() &&
      /\.(mp4|m4v|webm|mkv|mov|ogv|avi|mpeg|mpg|mts|ts)$/i.test(f.name)
    )
      yield p;
  }
}
async function stamp(p) {
  const s = await stat(p),
    fd = await open(p, "r"),
    digest = createHash("sha256");
  try {
    for (const at of [
      0,
      Math.max(0, Math.floor((s.size - 4096) / 2)),
      Math.max(0, s.size - 4096),
    ]) {
      const b = Buffer.alloc(Math.min(4096, s.size));
      const r = await fd.read(b, 0, b.length, at);
      digest.update(b.subarray(0, r.bytesRead));
    }
  } finally {
    await fd.close();
  }
  return {
    name: basename(p),
    size: s.size,
    mtime: Math.round(s.mtimeMs),
    sig: digest.digest("hex").slice(0, 32),
  };
}
function checkProcess(cmd, args, onout, onerr) {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    p.once("error", no);
    p.stdout.on("data", (b) => {
      try {
        onout(b);
      } catch (e) {
        p.kill();
        no(e);
      }
    });
    p.stderr.on("data", (b) => {
      try {
        onerr(b);
      } catch (e) {
        p.kill();
        no(e);
      }
    });
    p.once("close", (code) =>
      code === 0 ? ok() : no(Error(`${cmd} exited ${code}`)),
    );
  });
}
async function header(path) {
  const input = createReadStream(path),
    inflate = createGunzip();
  input.on("error", (e) => inflate.destroy(e));
  input.pipe(inflate);
  let prefix = "";
  try {
    for await (const chunk of inflate) {
      prefix += chunk.toString("utf8");
      const end = prefix.indexOf(',"duration":');
      if (end >= 0) return JSON.parse(prefix.slice(0, end) + "}");
      if (prefix.length > 65536) break;
    }
    throw Error("Invalid index header; use --force to replace it");
  } finally {
    input.destroy();
    inflate.destroy();
  }
}
async function build(p) {
  const dest = p + SUFFIX,
    src = await stamp(p);
  if (!force) {
    try {
      await stat(dest);
      const old = await header(dest);
      if (
        old.v === VERSION &&
        old.src?.sig === src.sig &&
        old.src.size === src.size &&
        Math.abs(old.src.mtime - src.mtime) <= 2 &&
        old.src.name === src.name
      ) {
        console.log("Unchanged:", p);
        return;
      }
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  let meta = "";
  await checkProcess(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "V:0",
      "-show_entries",
      "stream=width,height,sample_aspect_ratio:stream_side_data=rotation:format=duration",
      "-of",
      "json",
      p,
    ],
    (b) => {
      meta += b;
    },
    () => {},
  );
  const info = JSON.parse(meta),
    v = info.streams[0],
    duration = Number(info.format.duration);
  if (!v || !(duration > 0 && Number.isFinite(duration)))
    throw Error("Unknown duration or format");
  const sar = (v.sample_aspect_ratio || "1:1").split(":").map(Number);
  let aspect = (v.width / v.height) * (sar[0] / sar[1] || 1);
  if (v.side_data_list?.some((d) => Math.abs(d.rotation) % 180 === 90))
    aspect = 1 / aspect;
  const frameSize = 48 * 48 * 4,
    stride = BYTES + 2048,
    times = [],
    descs = [];
  let carry = Buffer.alloc(0),
    line = "";
  const filter = `setpts=PTS-STARTPTS,scale=48:48:flags=area,select='isnan(prev_selected_t)+gte(t-prev_selected_t,${stepFor(duration)})+gt(scene,0.28)',showinfo`;
  await checkProcess(
    "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-nostats",
      "-loglevel",
      "info",
      "-threads",
      "4",
      "-i",
      p,
      "-map",
      "0:V:0",
      "-an",
      "-sn",
      "-filter_threads",
      "1",
      "-vf",
      filter,
      "-fps_mode",
      "vfr",
      "-pix_fmt",
      "rgba",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    (b) => {
      let all = carry.length ? Buffer.concat([carry, b]) : b;
      let i = 0;
      for (; i + frameSize <= all.length; i += frameSize) {
        if (descs.length >= 20000)
          throw Error("Index too large for one sidecar");
        let f = all.subarray(i, i + frameSize),
          d = grid(f),
          px = pack(f),
          store = Buffer.allocUnsafe(stride);
        store.set(d);
        for (let k = 0; k < px.length; k++)
          store.writeUInt16LE(px[k], BYTES + 2 * k);
        descs.push(store);
      }
      carry = all.subarray(i);
    },
    (b) => {
      line += b.toString();
      let lines = line.split(/[\r\n]/);
      line = lines.pop();
      for (const l of lines) {
        let m = /\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:([\d.eE+-]+)/.exec(l);
        if (m) times.push(Number(m[1]));
      }
    },
  );
  if (!descs.length || times.length !== descs.length || carry.length)
    throw Error("Inconsistent decoded samples");
  if (JSON.stringify(src) !== JSON.stringify(await stamp(p)))
    throw Error("Source changed during decoding");
  const raw = {
    v: VERSION,
    src,
    duration,
    aspect,
    times,
    data: Buffer.concat(descs).toString("base64"),
  };
  const tmp = dest + "." + randomUUID() + ".tmp";
  try {
    await writeFile(
      tmp,
      await gzip(Buffer.from(JSON.stringify(raw)), { level: 3 }),
      { flag: "wx" },
    );
    await rename(tmp, dest);
  } finally {
    await unlink(tmp).catch(() => {});
  }
  console.log(`${times.length} frames · ${basename(p)}`);
}
let bad = 0;
const begin = Date.now();
for await (const p of walk(root)) {
  try {
    await build(p);
  } catch (e) {
    console.error(`${basename(p)}: ${e.message}`);
    bad++;
  }
}
console.log(
  `Finished in ${((Date.now() - begin) / 1000).toFixed(1)}s · ${bad} errors`,
);
process.exitCode = bad ? 1 : 0;
