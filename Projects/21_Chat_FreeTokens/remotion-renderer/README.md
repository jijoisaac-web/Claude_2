# 🎬 FreeTokens Remotion Renderer (local companion tool)

A free, open-source **local video renderer** for [**FreeTokens Studio**](https://freetokensai.pages.dev/).

The website is zero-backend and static, so it can only assemble quick drafts in the browser. This tool runs on **your machine** with [**Remotion**](https://www.remotion.dev/) (MIT) + **ffmpeg**, giving you:

- ✅ Full resolution (1080×1920, 1920×1080, 1080×1080, …)
- ✅ **Ken Burns** motion + real **crossfade transitions**
- ✅ On-screen **captions**
- ✅ An optional **audio track** (background music or voiceover) baked into the MP4
- ✅ 100% free & offline rendering (images are fetched once from Pollinations)

It renders a `scenes.json` file exported straight from the site.

---

## 1. Prerequisites

- **Node.js 18+** (check with `node -v`)
- No separate ffmpeg install needed — Remotion downloads its own.

## 2. Install

```bash
cd remotion-renderer
npm install
```

## 3. Get your `scenes.json`

On [freetokensai.pages.dev](https://freetokensai.pages.dev/):

1. Open the **🎥 Video Generator** tab.
2. Paste a script/topic → **✨ Break Into Scenes**.
3. (Recommended) **🖼️ Generate All Images** — this locks in a seed per scene so the local render uses the *same* images.
4. Click **⬇️ Export Scenes (JSON for Remotion)** → it downloads **`scenes.json`**.
5. Move that file into this `remotion-renderer/` folder (replacing the sample).

## 4. Preview (optional)

```bash
npm run studio
```

Opens the Remotion Studio at http://localhost:3000 — it loads the built-in sample. To preview your own data, pass it as props (see below) or edit `src/schema.ts`'s `defaultData`.

## 5. Render to MP4

```bash
npm run render -- --props=scenes.json
```

Output: **`out/video.mp4`**.

Render a different file or output path:

```bash
npx remotion render Video out/my-short.mp4 --props=path/to/scenes.json
```

---

## 🎧 Adding audio (music or voiceover)

The site exports `"audioUrl": null` (browsers can't capture speech-synthesis audio to a file). To add sound locally, set `audioUrl` in `scenes.json` to **either**:

- an absolute URL — `"audioUrl": "https://example.com/music.mp3"`, **or**
- a filename placed in a `public/` folder next to this README — `"audioUrl": "music.mp3"`
  (create the folder: `mkdir public` then drop the file in).

For per-scene **voiceover**, generate clips with a free TTS tool (e.g. an ElevenLabs free-tier export) and either concatenate them into one track set as `audioUrl`, or ask to extend the tool to support per-scene `audioUrl` fields.

The track is trimmed to the video length automatically.

---

## 📐 `scenes.json` schema

| Field | Type | Notes |
| :--- | :--- | :--- |
| `width`, `height` | number | Output pixels (even numbers). |
| `fps` | number | Frames per second (default 30). |
| `sceneDurationInSeconds` | number | How long each scene is shown. |
| `showCaptions` | boolean | Overlay `caption` text on each scene. |
| `audioUrl` | string \| null | Optional music/VO (URL or `public/` filename). |
| `scenes[]` | array | One entry per scene (below). |
| `scenes[].caption` | string | On-screen / spoken line. |
| `scenes[].imageUrl` | string | Image fetched at render time (Pollinations). |
| `scenes[].imagePrompt` | string | The prompt (reference only). |
| `scenes[].seed` | number | Pollinations seed — keeps the image reproducible. |

Total video length = `sceneDurationInSeconds × sceneCount − fade overlaps`.

---

## 🛠️ Customizing

- **Motion / transitions / caption style:** `src/Video.tsx`
- **Duration & dimensions logic:** `src/schema.ts` (`getTimings`)
- **Transition length:** `FADE_SECONDS` in `src/schema.ts`

## Troubleshooting

**Some scenes render as a gradient instead of the image.**
The free Pollinations image endpoint rate-limits bursts of requests (HTTP 402 / `ERR_BLOCKED_BY_ORB`). By default Remotion renders 4 frames in parallel, which can trip that limit. The renderer falls back to a gradient for any image it can't load, so the render still completes. To get every image, render with lower concurrency:

```bash
npx remotion render Video out/video.mp4 --props=scenes.json --concurrency=1
```

(`--concurrency=2` is a good speed/reliability compromise.) Re-running also helps, since Pollinations caches by prompt+seed after the first successful fetch.

## Notes

- Image URLs are fetched over the network during render; a connection is needed the first time.
- This folder is a **local dev tool** — it is not part of the deployed website (its `node_modules/` and `out/` are git-ignored).

## License

MIT — same as the rest of FreeTokens Studio. Remotion is MIT; note Remotion's own company-license terms apply only to larger companies (see remotion.dev/license).
