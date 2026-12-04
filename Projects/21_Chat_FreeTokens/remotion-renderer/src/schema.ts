// Shape of the scenes.json exported by FreeTokens Studio
// (the "⬇️ Export Scenes (JSON for Remotion)" button in the Video Generator tab).
// https://freetokensai.pages.dev/

export type Scene = {
  id: string;
  caption: string;
  imagePrompt?: string;
  narration?: string;
  seed?: number;
  /** Resolved image URL (Pollinations.ai) — fetched at render time. */
  imageUrl: string;
};

export type VideoData = {
  title?: string;
  source?: string;
  generatedAt?: string;
  aspect?: string;
  width: number;
  height: number;
  fps: number;
  sceneDurationInSeconds: number;
  showCaptions: boolean;
  /** Optional background music / voiceover. Absolute URL, or a filename placed in public/. */
  audioUrl?: string | null;
  scenes: Scene[];
};

/** Seconds of crossfade between scenes. */
export const FADE_SECONDS = 0.4;

/** Derive frame timings so Root.tsx (metadata) and Video.tsx (layout) always agree. */
export function getTimings(data: VideoData) {
  const fps = data.fps || 30;
  const n = Math.max(1, data.scenes.length);
  const per = Math.max(1, Math.round((data.sceneDurationInSeconds || 4) * fps));
  // A transition overlaps its two neighbours, so it can't exceed half a scene.
  const trans = Math.min(Math.round(FADE_SECONDS * fps), Math.floor(per / 2));
  // TransitionSeries total = sum(sequences) - sum(transitions).
  const total = n > 1 ? per * n - trans * (n - 1) : per;
  return { fps, n, per, trans, total };
}

/** Sample data so `npm run studio` shows something before you export your own. */
export const defaultData: VideoData = {
  title: "FreeTokens AI Video (sample)",
  source: "https://freetokensai.pages.dev/",
  aspect: "9:16",
  width: 1080,
  height: 1920,
  fps: 30,
  sceneDurationInSeconds: 4,
  showCaptions: true,
  audioUrl: null,
  scenes: [
    {
      id: "scn_0",
      caption: "Every great Short starts with a single idea.",
      imagePrompt: "a glowing lightbulb floating over a dark desk, cinematic, volumetric light",
      narration: "Every great Short starts with a single idea.",
      seed: 1234,
      imageUrl:
        "https://image.pollinations.ai/prompt/a%20glowing%20lightbulb%20floating%20over%20a%20dark%20desk%2C%20cinematic%2C%20volumetric%20light?width=1080&height=1920&nologo=true&seed=1234",
    },
    {
      id: "scn_1",
      caption: "FreeTokens turns that idea into scenes, images, and video.",
      imagePrompt: "a futuristic film studio made of light, neon, ultra detailed, cinematic",
      narration: "FreeTokens turns that idea into scenes, images, and video.",
      seed: 2468,
      imageUrl:
        "https://image.pollinations.ai/prompt/a%20futuristic%20film%20studio%20made%20of%20light%2C%20neon%2C%20ultra%20detailed%2C%20cinematic?width=1080&height=1920&nologo=true&seed=2468",
    },
    {
      id: "scn_2",
      caption: "Render it here, locally, for free.",
      imagePrompt: "a rocket launching into a starry sky, triumphant, cinematic lighting",
      narration: "Render it here, locally, for free.",
      seed: 3702,
      imageUrl:
        "https://image.pollinations.ai/prompt/a%20rocket%20launching%20into%20a%20starry%20sky%2C%20triumphant%2C%20cinematic%20lighting?width=1080&height=1920&nologo=true&seed=3702",
    },
  ],
};
