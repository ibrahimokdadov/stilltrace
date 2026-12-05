# Stilltrace

A local web app for finding the original video and approximate timestamp behind a screenshot. It works on an ordinary folder of video files; there is no account, backend index, hosted AI, telemetry, or required API key. Try the hosted app at https://stilltrace.whhite.com or run it on loopback. The host serves only the app and bundled demo assets. The folder and screenshot are read by the browser, not sent to the server.

## Run

With Node 20+ installed, open a terminal in this directory and run:

```sh
node server.mjs
```

Open `http://127.0.0.1:8794/`. The server defaults to the loopback address; set `PORT` to change the port. No `npm install` or build step is needed. Open in a regular desktop browser if your embedded browser restricts folder selection. Tested with desktop Chrome on Windows.

- **Try the demo** is a simulated walkthrough using five poster images and a preset boardwalk screenshot match. No indexing takes place; only pressing Play loads the matching video. No access to your files is needed.
- **Choose folder** imports video files from that location (subfolders optional). Read-only permission is sufficient. When supported, the browser can remember a folder handle; reconnecting can require a new permission prompt. The basic folder picker works without persistent handles: reselect the folder and its cached index is reused. **Check for folder changes** discovers added/changed/removed videos; there is no background folder watcher.
- **Drop, paste, or choose a screenshot.** Compare it with the source preview, select another candidate if needed, use **Refine timestamp** for a finer local check, or **Play near [timestamp]** to open the file at that moment. The timestamp is a visual estimate, not an edit decision list or an exact frame guarantee.
- You can search while scanning and pause/resume. A partial no-match result is labeled as such and the current query is rerun when indexing finishes. Multiple exports that contain the same shot may appear as alternatives rather than one arbitrary winner.
- **Library tools → Reset search index** clears cached indexes but keeps folder permission. Re-index the same folder to decode from scratch, ignoring prebuilt sidecars on the next scan. A basic-picker selection is retained only while this page is open.
- **Clear index and forget folder** removes this app's cached fingerprints, small reference images and remembered handle from this browser. It does not touch videos or optional sidecars. Source names and tiny previews persist in this browser profile until cleared or evicted; use a trusted device.

## Faster first import (optional)

The browser can build everything itself. Browser seeking is convenient but can be slow for H.264/long-GOP files. For a large local archive, install FFmpeg and FFprobe on PATH and run, from this project:

```sh
node tools/preindex.mjs "path/to/footage"
```

Then select that folder in the web app. The helper reads each new or changed video in one forward decode pass, selects actual shot changes and periodic frames, and writes a small adjacent `video.ext.stilltrace.gz` sidecar. It never edits original video bytes. It checks the sampled content signature, size, and timestamp before trusting a sidecar. An unchanged valid sidecar is skipped on later runs. `--shallow` omits subfolders; `--force` explicitly regenerates existing sidecars. Sidecars contain filenames, signatures, times, and small visual representations; do not share them if the source footage is sensitive. Remove a sidecar manually if no longer needed. In the browser, malformed/stale sidecars fall back to ordinary scanning.

## How it works

1. Enumerate only the chosen folder. The cache key includes relative path, fingerprint format version, file size, modification time, and a SHA-256 digest of three 4 KiB content samples. This is an incremental cache key, **not** a whole-file integrity hash. Removed videos never appear in the active index. Detached historical cache entries can be removed with Clear saved index.
2. **Browser index:** four quick overview samples per video, then detail in bounded round-robin windows. Compare frame changes and probe around suspected cuts; keep periodic anchor frames within long shots. This is sparse cut detection, not every-frame analysis. A brief event between probes can be missed. **FFmpeg index:** downscale every decoded frame, select shot changes and periodic coverage, store the selected frames' presentation timestamps.
3. Store a 192-byte color-layout descriptor and a 2 KiB RGB565 verification image per sample, plus timestamp/metadata and IndexedDB overhead. Cache checkpoints allow incremental and resumed scans. No full source video is cached. Video decoding is browser-native (detached video + canvas); descriptor building, candidate ranking and patch verification happen in a dedicated worker.
4. Rank clips by visual similarity under a limited set of crop alignments; check up to 12 promising timestamps in each of up to five candidates against finer spatial colors and local contrast. The verifier downweights a discrepant caption band. It can report a clear match, uncertain alternatives, or no confident match. These are heuristic decisions, not calibrated probabilities. The first preview is derived from the cached verification pixels, then replaced with a sharper original frame when available. Full-resolution search verification around the current result is optional (Refine timestamp).

## What the real-folder pilot showed

Same 12 H.264 videos (180.5 s total), same 32 queries, fresh browser contexts, Windows desktop Chrome. OS file cache not cleared. Inputs: a 160-pixel JPEG per source, another version of each with a centered crop plus a caption, and eight screenshots from a different batch. This small, single-collection pilot is not a guarantee for other hardware, video codecs, or image types.

| Measurement | Browser index | FFmpeg + browser |
|---|---:|---:|
| First index | 117.01 s | 17.86 s to prepare sidecars + 0.18 s to import |
| Reconnect unchanged folder | 0.15 s | 0.13 s |
| Median / p95 search & verification | 12 / 21 ms | 12 / 21 ms |
| 160-pixel screenshots: confident correct | 10/12; 2 uncertain | 12/12 |
| Cropped and captioned: confident correct | 9/12; 3 uncertain | 12/12 |
| Out-of-library screenshots | 7 no match; 1 uncertain | 7 no match; 1 uncertain |

No confident wrong file in these 32 trials in either path. Median timestamp error on confidently identified positives was 1.62 s (browser) or 0.38 s (FFmpeg); some shots had larger errors. Search timing starts after screenshot decoding and ends after candidate verification and preview preparation; it **excludes** UI paint, asynchronous preview sharpening, original-file playback and optional fine seeking. First import timings include a small test-driver overhead. Mobile speed, very long archives, extreme crops, indistinguishable scenes and unrelated cover art remain unvalidated. Playback requires browser codec support, even when a sidecar is readable. The in-memory search is linear; this version is not a million-video index.

## Verify

```sh
node --test tests/core.test.mjs
python tests/browser_test.py
python tests/preindex_test.py
```

The browser tests require Python Playwright and installed Chrome (or `STILLTRACE_CHROME` pointing to a Chromium executable). They run disposable local servers/profiles and use temporary copies of the bundled media. The optional preindex test also requires FFmpeg/FFprobe. `tools/benchmark.py --help` describes the repeatable real-video benchmark; requires Python OpenCV and an already running local server. Raw current receipts: `tests/browser-path-pilot.json` and `tests/fast-path-pilot.json`. `tests/desktop-pilot.json` is the **initial, superseded** approach that re-decoded multiple originals per search. `tools/make_demo.py` can regenerate the original synthetic regression-test clips (NumPy, OpenCV and FFmpeg; not needed to run the app).
