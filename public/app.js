import { SearchDeck } from "./search-deck.js?v=guided-2";
import { verdict } from "./core.js";
import { load, save, walk, isVideo, clearIndices } from "./store.js";
import { imageData, reader } from "./media.js";
import { Engine, Library, findCandidates, refine } from "./library.js";
const $ = (id) => document.getElementById(id),
  show = (id, on) => {
    $(id).hidden = !on;
  },
  text = (id, s) => {
    $(id).textContent = s;
  };
const clock = (t) =>
  `${Math.floor(t / 3600) ? Math.floor(t / 3600) + ":" : ""}${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const basename = (s) => s.split("/").pop();
const engine = new Engine();
const deck = new SearchDeck($("search-deck"));
let lib = null,
  root = null,
  prior = null,
  listMode = "",
  fallbackFiles = [],
  folderEpoch = 0,
  queryEpoch = 0,
  searchCtrl = null,
  current = null,
  selected = null,
  playerURL = null,
  lastStatus = "",
  lastRows = [],
  lastVerdict = "",
  activeFileRead = 0,
  searching = false;
function alertMsg(s = "") {
  text("alert", s);
  show("alert", !!s);
}
function stopPlayer() {
  let video = $("original");
  video.pause();
  video.onloadedmetadata = null;
  video.removeAttribute("src");
  video.load();
  if (playerURL) {
    URL.revokeObjectURL(playerURL);
    playerURL = null;
  }
  if ($("player").open) $("player").close();
}
let previewTimer, previewController;
function endPreview() {
  clearTimeout(previewTimer);
  previewController?.abort();
}
function sharpen(c, s, epoch) {
  endPreview();
  const ctrl = new AbortController();
  previewController = ctrl;
  previewTimer = setTimeout(async () => {
    let v;
    try {
      v = await reader(c.file, ctrl.signal);
      await v.sample(s.t);
      if (!ctrl.signal.aborted && queryEpoch === epoch && selected === s)
        $("match-img").src = v.poster(560);
    } catch {
      /* The indexed preview remains valid if the original cannot be decoded. */
    } finally {
      v?.close();
    }
  }, 320);
}
function resetResults() {
  deck.clear();
  text("repeat", "Search again");
  endPreview();
  queryEpoch++;
  searchCtrl?.abort();
  searching = false;
  selected = null;
  lastRows = [];
  lastVerdict = "";
  $("alternates").replaceChildren();
  show("open-original", false);
  show("refine", false);
  $("refine").disabled = false;
  text("refine", "Refine timestamp");
  show("repeat", false);
  show("match-img", false);
  $("match-img").removeAttribute("src");
  show("empty-match", true);
  text("empty-match", "Waiting for a source");
  text("latency", "");
  text("result-note", "");
}
function scanActivity(id, at, total) {
  show("scan-work", true);
  const bar = $("bar"),
    file = $("scan-file");
  if (file.title !== id) {
    file.title = id;
    file.textContent = basename(id);
  }
  const preview = $("atlas-preview"), poster = lib?.clips.get(id)?.poster;
  if (poster && preview.getAttribute("href") !== poster) {
    preview.setAttribute("href", poster);
  } else if (!poster && preview.hasAttribute("href")) {
    preview.removeAttribute("href");
  }
  if (total > 0) {
    bar.max = total;
    bar.value = at;
  } else bar.removeAttribute("value");
  const label = !total
    ? "Opening video…"
    : lib.phase === "detail"
      ? `${clock(at)} / ${clock(total)} · video scanned`
      : `${at} of ${total} preview frames`;
  text("scan-position", label);
  bar.setAttribute("aria-valuetext", label);
}
function scanMode(mode, step = "") {
  $("index-panel").dataset.mode = mode;
  const detail = lib?.phase === "detail";
  $("index-panel").dataset.lens = detail ? "detail" : "wide";
  text("atlas-lens", detail ? "DETAIL" : "WIDE");
  if (mode === "reading") $("atlas-preview").removeAttribute("href");
  text("scan-step", step);
  if (mode !== "active" && mode !== "paused") show("scan-work", false);
}
function drawIndex() {
  if (!lib) return;
  const count = lib.searchable,
    total = lib.total || 0,
    errors = lib.skipped.length;
  let state =
    lib.phase === "ready"
      ? count
        ? "Index ready"
        : "No searchable videos"
      : lib.phase === "detail"
        ? "Checking for scene changes"
        : lib.phase === "error"
          ? "Index stopped"
          : "Finding preview frames";
  if (lib.paused) state = "Indexing paused";
  text("index-status", state);
  show("index-panel", true);
  scanMode(
    lib.scanning ? (lib.paused ? "paused" : "active") : lib.phase,
    lib.scanning ? (lib.phase === "detail" ? "PASS 2 / 2" : "PASS 1 / 2") : "",
  );
  text("availability", `${count} of ${total} searchable`);
  text(
    "scan-stats",
    `${lib.sampleCount.toLocaleString()} frames · ${lib.reused} reused${lib.prebuilt ? ` · ${lib.prebuilt} prebuilt` : ""}${lib.cacheWarning ? " · cache unavailable" : ""}`,
  );
  show("pause", lib.scanning);
  text("pause", lib.paused ? "Resume indexing" : "Pause indexing");
  show("rescan", lib.phase === "ready" && listMode !== "demo");
  let ul = $("errors").querySelector("ul");
  if (ul.childElementCount !== errors) {
    ul.replaceChildren(
      ...lib.skipped.map((x) => {
        let li = document.createElement("li");
        li.textContent = x.id + ": " + x.reason;
        return li;
      }),
    );
  }
  show("errors", !!errors);
  if (current && count && !searching && lastVerdict === "waiting")
    void search();
  if (
    current &&
    lib.phase === "ready" &&
    lastStatus === "partial" &&
    !searching
  )
    void search();
}
function preparing() {
  if (listMode === "demo" && !current) {
    show("search-area", false); show("welcome", true);
    $("query-img").removeAttribute("src"); text("query-type", "Image search");
  }
  $("sample2").disabled = false;
  text("sample2", "Try the demo →");
  folderEpoch++;
  activeFileRead++;
  lib?.stop();
  lib = null;
  stopPlayer();
  resetResults();
  alertMsg();
  lastStatus = "";
  lastVerdict = current ? "waiting" : "";
  text("index-status", "Reading folder…");
  scanMode("reading");
  text("availability", "Looking for videos…");
  text("scan-stats", "");
  show("index-panel", true);
  show("rebuild", false);
  show("pause", false);
  show("rescan", false);
  show("errors", false);
  if (current) {
    text("result-title", "Waiting for this library");
    text("state-badge", "SEARCH");
  }
  return folderEpoch;
}
async function startList(entries, name, epoch) {
  if (epoch !== folderEpoch) return;
  const l = new Library(
    engine,
    () => {
      if (l === lib) drawIndex();
    },
    (...args) => {
      if (l === lib) scanActivity(...args);
    },
  );
  lib = l;
  text("library-name", name);
  text(
    "library-description",
    entries.length
      ? `${entries.length.toLocaleString()} video ${entries.length === 1 ? "file" : "files"} selected. Search as soon as the first one is ready.`
      : "No supported video files found in this selection.",
  );
  entries.sort((a, b) => a.id.localeCompare(b.id));
  $("errors").querySelector("ul").replaceChildren();
  const fresh = sessionStorage.getItem("stilltrace-fresh") === "1";
  if (fresh) sessionStorage.removeItem("stilltrace-fresh");
  l.finished = l.run(entries, fresh);
  await l.finished;
  if (
    l === lib &&
    current &&
    l.phase === "ready" &&
    lastVerdict === "waiting" &&
    !l.searchable
  ) {
    lastVerdict = "none";
    text("result-title", "No searchable videos");
    text(
      "result-note",
      "Choose a folder containing videos your browser can play.",
    );
  }
}
async function fromHandle(h) {
  const epoch = preparing();
  listMode = "folder";
  root = h;
  fallbackFiles = [];
  text("library-name", h.name);
  try {
    const entries = await walk(
      h,
      $("deep").checked,
      "",
      () => epoch === folderEpoch,
    );
    if (epoch !== folderEpoch) return;
    try {
      await save("prefs", "last", h);
      prior = h;
    } catch {}
    if (epoch !== folderEpoch) return;
    show("reconnect", false);
    await startList(entries, h.name, epoch);
  } catch (e) {
    if (epoch === folderEpoch) {
      alertMsg(e.message);
      scanMode("error");
      text("availability", "");
      text("index-status", "Could not read this folder");
    }
  }
}
function startFallback(files) {
  if (!files.length) return;
  const epoch = preparing();
  root = null;
  listMode = "files";
  fallbackFiles = files;
  const name = files[0].webkitRelativePath.split("/")[0] || "Selected files";
  show("basic-picker", false);
  const sidecars = new Map(
    files
      .filter((f) => f.name.endsWith(".stilltrace.gz"))
      .map((f) => [f.webkitRelativePath, f]),
  );
  const rows = files
    .filter(isVideo)
    .map((file) => ({
      id: file.webkitRelativePath.split("/").slice(1).join("/") || file.name,
      getFile: async () => file,
      getSidecar: () =>
        sidecars.get(file.webkitRelativePath + ".stilltrace.gz"),
    }))
    .filter((e) => $("deep").checked || !e.id.includes("/"));
  show("reconnect", false);
  void startList(rows, name, epoch);
}
$("choose").onclick = async () => {
  if (!window.showDirectoryPicker) {
    $("folder-input").click();
    return;
  }
  try {
    const h = await window.showDirectoryPicker({
      mode: "read",
      id: "stilltrace-library",
    });
    await fromHandle(h);
  } catch (e) {
    if (e.name === "AbortError") return;
    if (e.name === "SecurityError" || e.name === "NotAllowedError") {
      show("basic-picker", true);
      alertMsg(
        "Folder access was unavailable. Use the basic folder picker below.",
      );
    } else alertMsg(e.message);
  }
};
$("basic-picker").onclick = () => {
  $("folder-input").click();
};
$("folder-input").onchange = (e) => {
  const files = Array.from(e.target.files);
  e.target.value = "";
  startFallback(files);
};
$("deep").onchange = () => {
  if (root) void fromHandle(root);
  else if (listMode === "files") startFallback(fallbackFiles);
};
$("rescan").onclick = () => {
  if (root) void fromHandle(root);
  else $("folder-input").click();
};
$("pause").onclick = () => {
  if (lib) {
    lib.paused = !lib.paused;
    drawIndex();
  }
};
load("prefs", "last")
  .then((h) => {
    if (h && !lib && !listMode) {
      prior = h;
      text("reconnect", "Reconnect " + h.name);
      show("reconnect", true);
    }
  })
  .catch(() => {});
$("reconnect").onclick = async () => {
  try {
    if ((await prior.requestPermission({ mode: "read" })) !== "granted")
      throw Error("Permission was not granted. Choose a folder to continue.");
    await fromHandle(prior);
  } catch (e) {
    alertMsg(e.message);
  }
};
const demoPath = "demo/travel/";
const sampleCards = [31,32,33,34,35].map(n => {
  const name = `CAM_00${n}`;
  return {id: name + ".mp4", poster: demoPath + name + ".jpg"};
});
const sampleMatch = {id: "CAM_0034.mp4", t: 1.5, image: demoPath + "screenshot.jpg"};
async function demo() {
  preparing();
  const epoch = queryEpoch;
  listMode = "demo";
  root = null; fallbackFiles = [];
  if (current) URL.revokeObjectURL(current.url);
  current = null;
  show("reconnect", false); show("welcome", false); show("search-area", true);
  text("library-name", "Travel footage");
  text("library-description", "Sample folder ? 5 videos");
  scanMode("active", "DEMO");
  text("index-status", "Guided preview");
  text("availability", "5 sample clips ? no indexing");
  $("query-img").src = sampleMatch.image;
  text("query-type", "Sample screenshot"); text("state-badge", "GUIDED DEMO");
  text("result-title", "Comparing sample frames?");
  deck.start(sampleCards, true);
  demoFocus("search-area");
  if (!deck.motion.matches) await new Promise(resolve => setTimeout(resolve, deck.browseMs));
  if (epoch !== queryEpoch) return;
  selected = sampleMatch;
  deck.finish(selected);
  scanMode("ready"); text("index-status", "Demo complete");
  text("state-badge", "DEMO MATCH"); text("result-title", selected.id);
  text("result-note", "This sample screenshot comes from the boardwalk clip. Choose your own folder for a real search.");
  $("match-img").src = selected.image; show("match-img", true); show("empty-match", false);
  text("open-original", `?  Play near ${clock(selected.t)}`); show("open-original", true);
  text("repeat", "Replay demo"); show("repeat", true);
}
function demoFocus(id) {
  $(id).scrollIntoView({block:"nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
}

$("sample2").onclick = demo;
async function chooseQuery(f, guided = false) {
  if (!f) return;
  if (listMode === "demo") {
    preparing(); listMode = ""; show("index-panel", false);
    text("library-name", "Your footage"); text("library-description", "Choose a video folder to search.");
  }
  const id = ++activeFileRead;
  try {
    const q = await imageData(f);
    if (id !== activeFileRead) {
      URL.revokeObjectURL(q.url);
      return;
    }
    resetResults();
    if (current) URL.revokeObjectURL(current.url);
    current = q;
    alertMsg();
    $("query-img").src = q.url;
    show("welcome", false);
    show("search-area", true);
    text("query-type", `${q.width} × ${q.height}`);
    void search(guided);
    if (guided) demoFocus("search-area");
  } catch (e) {
    if (id === activeFileRead) alertMsg(e.message);
  }
}
$("image-input").onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  void chooseQuery(f);
};
const drop = $("drop");
for (const ev of ["dragover", "dragleave", "drop"])
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.toggle("over", ev === "dragover");
    if (ev === "drop") void chooseQuery(e.dataTransfer.files[0]);
  });
window.addEventListener("paste", (e) => {
  const f = Array.from(e.clipboardData?.items || [])
    .find((i) => i.type.startsWith("image/"))
    ?.getAsFile();
  if (f) {
    e.preventDefault();
    void chooseQuery(f);
  }
});
function displayResult(index) {
  selected = lastRows[index];
  const c = lib?.clips.get(selected?.id);
  if (!c) return;
  show("match-img", true);
  show("empty-match", false);
  $("match-img").src = selected.image;
  if (!selected.refined && lib.phase === "ready")
    sharpen(c, selected, queryEpoch);
  text("result-title", basename(c.id));
  text(
    "result-note",
    `${lastVerdict === "possible" ? "Not a confirmed match. Compare the preview before using it." : "Closest matching frame in your library."} ${c.id}${lastStatus === "partial" ? " · Still indexing" : ""}`,
  );
  text("open-original", `▶  Play near ${clock(selected.t)}`);
  show("open-original", true);
  show("refine", true);
  $("refine").disabled = false;
  text("refine", "Refine timestamp");
  text("player-note", "Approximate source time: " + clock(selected.t));
  [...$("alternates").children].forEach((b, i) =>
    b.setAttribute("aria-pressed", String(i === index)),
  );
}
async function search(guided = false) {
  if (!current) return;
  resetResults();
  const epoch = queryEpoch,
    scope = lib;
  if (!scope || !scope.searchable) {
    lastVerdict = "waiting";
    text("state-badge", "SCREENSHOT READY");
    text(
      "result-title",
      scope?.phase === "ready"
        ? "No searchable videos"
        : scope?.scanning
          ? "Waiting for the first video"
          : "Choose a video folder to search",
    );
    text(
      "result-note",
      scope?.scanning
        ? "Waiting for the first indexed clip."
        : "Your screenshot stays on this device.",
    );
    return;
  }
  const ctrl = new AbortController();
  searchCtrl = ctrl;
  searching = true;
  let partial = scope.scanning;
  lastStatus = partial ? "partial" : "full";
  deck.start(scope.clips, guided === true);
  const start = performance.now();
  text("result-title", "Searching the index…");
  text("state-badge", "SEARCHING");
  try {
    const r = await findCandidates(engine, scope, current, ctrl.signal, (s) => {
      if (epoch === queryEpoch) text("result-title", s);
    });
    if (epoch !== queryEpoch || scope !== lib) return;
    lastVerdict = verdict(r.rows, r.texture);
    if (r.failures?.length && lastVerdict === "match") lastVerdict = "possible";
    lastRows = r.rows;
    const spent = Math.round(performance.now() - start);
    text("latency", `Search took ${spent.toLocaleString()} ms`);
    if (lastVerdict === "none") {
      text("state-badge", partial ? "PARTIAL INDEX" : "SEARCH COMPLETE");
      text("result-title", partial ? "No match yet" : "No confident match");
      text("empty-match", "No verified source");
      text(
        "result-note",
        r.texture < 5
          ? "This frame has too little visual detail. Try a frame with a recognizable shape or object."
          : r.failures?.length
            ? "Some source videos could not be verified. Try again or reconnect the folder."
            : partial
              ? "More frames are being indexed. The final index will be checked again."
              : "Try another frame, a less cropped image, or a different folder.",
      );
    } else {
      const possible = lastVerdict === "possible";
      text("state-badge", possible ? "POSSIBLE SOURCES" : "SOURCE FOUND");
      if (possible) {
        lastRows = r.rows.filter(
          (v, i) => !i || v.score <= Math.min(28, r.rows[0].score + 8),
        );
        lastRows.forEach((v, i) => {
          let b = document.createElement("button");
          b.className = "alt";
          b.textContent = `${i + 1}. ${v.id} · ${clock(v.t)}`;
          b.onclick = () => { deck.clear(); displayResult(i); };
          $("alternates").append(b);
        });
      }
      displayResult(0);
    }
    deck.finish(lastVerdict === "match" ? selected : null);
    show("repeat", true);
  } catch (e) {
    if (!ctrl.signal.aborted && epoch === queryEpoch) {
      deck.clear();
      text("result-title", "Could not verify this search");
      alertMsg(e.message);
      show("repeat", true);
    }
  } finally {
    if (epoch === queryEpoch) {
      searching = false;
      if (partial && lib?.phase === "ready") void search();
    }
  }
}
$("repeat").onclick = () => listMode === "demo" ? demo() : search();
$("refine").onclick = async () => {
  deck.clear();
  const s = selected,
    c = lib?.clips.get(s?.id),
    ep = queryEpoch;
  if (!c) return;
  endPreview();
  const btn = $("refine");
  btn.disabled = true;
  text("refine", "Checking original…");
  try {
    const v = await refine(engine, c, current, s.t, searchCtrl.signal);
    if (selected !== s || ep !== queryEpoch) return;
    s.t = v.t;
    s.image = v.image;
    s.refined = true;
    displayResult(lastRows.indexOf(s));
    text("refine", "Timestamp refined");
    btn.disabled = true;
  } catch (e) {
    if (ep === queryEpoch && selected === s) {
      alertMsg(e.message);
      btn.disabled = false;
      text("refine", "Refine timestamp");
    }
  }
};
$("open-original").onclick = async () => {
  const s = selected,
    c = lib?.clips.get(s?.id);
  const sample = listMode === "demo" && s === sampleMatch;
  if (!c && !sample) return;
  stopPlayer();
  const video = $("original");
  text("player-title", basename(s.id));
  text("player-note", `Original file · starting near ${clock(s.t)}`);
  if (!sample) playerURL = URL.createObjectURL(c.file);
  video.onloadedmetadata = () => {
    video.currentTime = Math.min(s.t, Math.max(0, video.duration - 0.04));
    video.play().catch(() => {});
  };
  video.src = sample ? demoPath + s.id : playerURL;
  $("player").showModal();
};
$("close-player").onclick = stopPlayer;
$("player").addEventListener("cancel", (e) => {
  e.preventDefault();
  stopPlayer();
});
$("original").addEventListener("error", () => {
  if (playerURL)
    text("player-note", "This browser could not play the original.");
});
$("reset-cache").onclick = () => $("reset-dialog").showModal();
$("cancel-reset").onclick = () => $("reset-dialog").close();
$("confirm-reset").onclick = async () => {
  const btn = $("confirm-reset");
  btn.disabled = true;
  const pending = lib?.finished;
  const epoch = preparing();
  try {
    await pending; // Finish any in-flight cache write before clearing.
    await clearIndices(true);
    if (epoch !== folderEpoch) return;
    sessionStorage.setItem("stilltrace-fresh", "1");
    scanMode("reset");
    text("index-status", "Index cleared");
    text("availability", "No videos indexed");
    const known = root || fallbackFiles.length || listMode === "demo" || prior;
    text(
      "library-description",
      known
        ? "Your selection is kept. Start a fresh scan when ready."
        : "Choose your folder to start a fresh scan.",
    );
    if (current) text("result-title", "Re-index your footage to search again");
    show("rebuild", !!known);
    show("reconnect", false);
  } catch (e) {
    scanMode("error");
    text("index-status", "Reset failed");
    text("availability", "Try resetting again");
    alertMsg(e.message);
  } finally {
    btn.disabled = false;
    $("reset-dialog").close();
  }
};
$("rebuild").onclick = () => {
  if (root) void fromHandle(root);
  else if (fallbackFiles.length) startFallback(fallbackFiles);
  else if (listMode === "demo") void demo();
  else if (prior) $("reconnect").click();
};
$("forget").onclick = async () => {
  if (
    !window.confirm(
      "Clear Stilltrace’s saved fingerprints and disconnect the library? Your original videos will not be changed.",
    )
  )
    return;
  preparing();
  try {
    await clearIndices();
  } catch (e) {
    alertMsg(e.message);
    return;
  }
  location.reload();
};

// A deep link opens the prompt, never performs a reset without confirmation.
if (location.hash === "#reset-index") {
  $("reset-dialog").showModal();
  history.replaceState(null, "", location.pathname + location.search);
}
