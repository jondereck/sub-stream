# Sub Stream — Imported Subtitle Sync (Tampermonkey Userscript)

A self-contained `.user.js` userscript version of **Sub Stream AI's Imported Sync** mode, designed for **Microsoft Edge on Android**, **Firefox Android**, and **Desktop Edge/Chrome** via Tampermonkey.

## Features (v1.6.0)
- **Direct In-Fullscreen Subtitle Search (Subtitle Cat):** Tap **`CC` → `Search`** right inside fullscreen (or **Find Subtitle** in the bottom sheet). Automatically detects the movie code/title from the page (e.g., `DLDSS-596`), searches Subtitle Cat via `GM_xmlhttpRequest`, and downloads + auto-syncs the `.srt` in one tap (**EN / FIL / ORIG**) without leaving fullscreen or switching tabs.
- **Local `.srt` & `.vtt` file import + auto-save on refresh:** Opens Android's native Files manager cleanly, supports UTF-8 & Windows-1252, strips HTML/ASS tags, and automatically restores & re-syncs your loaded subtitle for the current page across refreshes (up to 2 MB).
- **Cinema transparent default styling:** Pure white text with subtle layered drop-shadow (transparent background by default, optional Soft Box toggle), configurable size (`14–56px`), position (`Top` / `Middle` / `Bottom`), and 5 text colors (adjustable both in the bottom sheet and live in fullscreen).
- **Cross-origin iframe player support:** Works on embedded streaming players (JWPlayer / StreamSB / Voe / LuluStream / Vidguard / Doodstream / Video.js / Plyr / YouTube) with Auto-Arm (`Wait for Play`) and pre-play `<video>` detection.
- **Player control-bar `CC` integration:** In fullscreen, injects a clean SVG `CC` icon directly into the player's own control bar so it automatically hides and appears in sync with the player controls.
- **Fullscreen touch gestures (no emoji HUD — pure SVG icons):**
  - **Left side swipe up/down:** Brightness (`20%–150%`, CSS filter on `<video>`, resets on exit)
  - **Right side swipe up/down:** Volume (`0%–100%` via `video.volume`, auto-unmute)
  - **Horizontal swipe left/right:** Smooth video scrubbing with live timestamp + delta HUD
  - **Double-tap Left / Right:** `-10s` / `+10s` scrub (cumulative on rapid taps)
  - Toggleable On/Off inside the drawer.
- **Timing sync controls:** Coarse (`-5s`, `-1s`, `+1s`, `+5s`) and fine (`-0.5s`, `-0.1s`, `+0.1s`, `+0.5s`) hold-to-repeat nudges, live `Video MM:SS` readout, manual seconds input, slider, and reset.

---

## Install on Edge (Desktop + Android Sync)

### Option A: Sync from Desktop Edge → Edge Android (Recommended)
1. In **Desktop Edge**, open **Tampermonkey Dashboard → Utilities → Import from file** and select:
   - `userscript/sub-stream-imported-sync.user.js` (or `H:\My Drive\.backup\JonOS\3-Resources\tampermonkey\sub-stream-imported-sync.user.js`).
2. Confirm **Tampermonkey Dashboard → Settings → Userscript Sync** is enabled (**Google Drive**) on both Desktop Edge and Android Edge.
3. On **Android Edge**, open **Extensions → Tampermonkey → Settings → Sync Now**.

### Option B: Direct Import on Edge Android / Firefox Android
1. Copy `sub-stream-imported-sync.user.js` to your phone (via Google Drive or Downloads).
2. Open **Tampermonkey → Dashboard → Utilities → Import from file** (or create a new script and paste the contents), then Save.

---

## Quick Usage in Fullscreen
1. Start playing a video and enter fullscreen.
2. Tap the video to reveal controls, then tap the **`CC`** icon inside the player control bar.
3. Tap **`Search`** — the detected code/title is auto-filled and searched on Subtitle Cat. Tap a result to download and start syncing immediately.
4. Use **`-1s` / `-0.1s` / `+0.1s` / `+1s`**, **`A-` / `A+`**, and the **color swatches** right inside fullscreen anytime.

---

## Development & Tests

Run the automated test suites from the repo root:

```powershell
node --check userscript/sub-stream-imported-sync.user.js
node tests/userscript-imported-sync.test.js
node tests/subtitle-utils.test.js
```
