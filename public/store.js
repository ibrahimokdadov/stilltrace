// IndexedDB stores descriptors and small posters, never a copy of a user's video.
import { VERSION } from "./core.js";
const req = (r) =>
  new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
let opening;
function db() {
  if (!opening)
    opening = new Promise((ok, no) => {
      const r = indexedDB.open("stilltrace-library", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("indices");
        r.result.createObjectStore("prefs");
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  return opening;
}
export async function load(store, key) {
  return req((await db()).transaction(store).objectStore(store).get(key));
}
export async function save(store, key, val) {
  const conn = await db();
  await new Promise((ok, no) => {
    let tx = conn.transaction(store, "readwrite");
    tx.oncomplete = () => ok();
    tx.onerror = tx.onabort = () => no(tx.error || Error("Cannot save cache"));
    tx.objectStore(store).put(val, key);
  });
}
export async function clearIndices(keepFolder = false) {
  const conn = await db();
  await new Promise((ok, no) => {
    let tx = conn.transaction(["indices", "prefs"], "readwrite");
    tx.oncomplete = ok;
    tx.onerror = tx.onabort = () => no(tx.error);
    tx.objectStore("indices").clear();
    if (!keepFolder) tx.objectStore("prefs").clear();
  });
}
export async function identity(file, id) {
  const n = file.size,
    k = 4096;
  const slices = await Promise.all(
    [0, Math.max(0, Math.floor((n - k) / 2)), Math.max(0, n - k)].map((at) =>
      file.slice(at, at + k).arrayBuffer(),
    ),
  );
  const bytes = new Uint8Array(slices.reduce((a, s) => a + s.byteLength, 0));
  let off = 0;
  for (let s of slices) {
    bytes.set(new Uint8Array(s), off);
    off += s.byteLength;
  }
  const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return JSON.stringify([
    VERSION,
    id,
    n,
    file.lastModified,
    Array.from(sha.slice(0, 16), (n) => n.toString(16).padStart(2, "0")).join(
      "",
    ),
  ]);
}
export const isVideo = (f) =>
  /\.(mp4|m4v|mov|webm|mkv|ogv|avi|mpeg|mpg|mts|ts)$/i.test(f.name) ||
  /^video\//.test(f.type || "");
export async function walk(
  handle,
  deep = true,
  prefix = "",
  valid = () => true,
) {
  const sidecars = new Map();
  let found = [];
  for await (const [name, h] of handle.entries()) {
    if (!valid()) throw new DOMException("Superseded", "AbortError");
    let id = prefix + name;
    if (h.kind === "file" && name.endsWith(".stilltrace.gz"))
      sidecars.set(name, h);
    else if (h.kind === "file" && isVideo(h)) {
      found.push({
        id,
        getFile: () => h.getFile(),
        getSidecar: () => sidecars.get(name + ".stilltrace.gz")?.getFile(),
      });
    } else if (h.kind === "directory" && deep) {
      for (const row of await walk(h, deep, id + "/", valid)) found.push(row);
    }
  }
  return found;
}
