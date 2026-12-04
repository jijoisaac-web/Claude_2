import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export type CaptionCue = {
  startSec: number;
  endSec: number;
  text: string;
};

export type HistoryShortProps = {
  title: string;
  kicker: string;
  endHeading: string;
  endSummary: string;
  audioFile: string;
  scenes: [string, string, string];
  broll?: (string | null)[];
  cues: CaptionCue[];
};

// Portrait b-roll clip that fills the frame; narration is the only audio, so
// the clip is muted. It loops to cover scenes longer than the source footage.
const BrollClip: React.FC<{ src: string }> = ({ src }) => (
  <OffthreadVideo
    src={staticFile(src)}
    muted
    loop
    style={{ width: "100%", height: "100%", objectFit: "cover" }}
  />
);

const kenBurns = (
  localFrame: number,
  totalFrames: number,
  fromScale: number,
  toScale: number,
  fromX: number,
  toX: number,
  fromY: number,
  toY: number
) => {
  const safeTotal = Math.max(1, totalFrames);
  const scale = interpolate(localFrame, [0, safeTotal], [fromScale, toScale], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const x = interpolate(localFrame, [0, safeTotal], [fromX, toX], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const y = interpolate(localFrame, [0, safeTotal], [fromY, toY], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return `scale(${scale.toFixed(4)}) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
};

export const HistoryShort: React.FC<HistoryShortProps> = ({
  title,
  kicker,
  endHeading,
  endSummary,
  audioFile,
  scenes,
  broll,
  cues,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const currentSec = frame / fps;

  // Scene cross-fade points scale with the actual video length. Root.tsx sets
  // durationInFrames from each project's real narration audio duration, so split
  // the three scenes evenly instead of using Apollo-specific hardcoded times
  // (previously 15.6s / 31.5s, which only lined up with the ~47s Apollo clip).
  const totalSec = durationInFrames / fps;
  const sceneSpan = totalSec / 3;
  const scene2StartSec = sceneSpan;
  const scene3StartSec = sceneSpan * 2;
  const fadeOutCaptionsSec = Math.max(1, durationInFrames / fps - 3.9);
  const endCardStartSec = Math.max(1.5, durationInFrames / fps - 3.6);

  const scene1Opacity = interpolate(
    currentSec,
    [scene2StartSec - 0.5, scene2StartSec + 0.1],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const scene2Opacity = interpolate(
    currentSec,
    [
      scene2StartSec - 0.5,
      scene2StartSec + 0.1,
      scene3StartSec - 0.5,
      scene3StartSec + 0.1,
    ],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const scene3Opacity = interpolate(
    currentSec,
    [scene3StartSec - 0.5, scene3StartSec + 0.1],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const titleOpacity = interpolate(currentSec, [3.0, 3.6], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const captionZoneOpacity = interpolate(
    currentSec,
    [fadeOutCaptionsSec - 0.3, fadeOutCaptionsSec + 0.1],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const endCardOpacity = interpolate(
    currentSec,
    [endCardStartSec, endCardStartSec + 0.6],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const activeCue = cues.find(
    (c) => currentSec >= c.startSec && currentSec < c.endSec
  );

  const sceneList = scenes && scenes.length >= 3 ? scenes : ["1.png", "2.png", "3.png"];

  return (
    <AbsoluteFill style={{ backgroundColor: "#070a10", overflow: "hidden", zIndex: 0 }}>
      {audioFile ? <Audio src={staticFile(audioFile)} /> : null}

      <AbsoluteFill style={{ opacity: scene1Opacity, overflow: "hidden", zIndex: 1 }}>
        {broll?.[0] ? (
          <BrollClip src={broll[0]} />
        ) : (
          <Img
            src={staticFile(sceneList[0])}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: kenBurns(
                frame,
                Math.round(scene2StartSec * fps),
                1.04,
                1.14,
                0,
                -20,
                8,
                -12
              ),
            }}
          />
        )}
      </AbsoluteFill>

      <AbsoluteFill style={{ opacity: scene2Opacity, overflow: "hidden", zIndex: 1 }}>
        {broll?.[1] ? (
          <BrollClip src={broll[1]} />
        ) : (
          <Img
            src={staticFile(sceneList[1])}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: kenBurns(
                frame - Math.round(scene2StartSec * fps),
                Math.round((scene3StartSec - scene2StartSec) * fps),
                1.04,
                1.14,
                16,
                -16,
                10,
                -10
              ),
            }}
          />
        )}
      </AbsoluteFill>

      <AbsoluteFill style={{ opacity: scene3Opacity, overflow: "hidden", zIndex: 1 }}>
        {broll?.[2] ? (
          <BrollClip src={broll[2]} />
        ) : (
          <Img
            src={staticFile(sceneList[2])}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: kenBurns(
                frame - Math.round(scene3StartSec * fps),
                Math.max(1, durationInFrames - Math.round(scene3StartSec * fps)),
                1.04,
                1.14,
                0,
                16,
                12,
                -10
              ),
            }}
          />
        )}
      </AbsoluteFill>

      <AbsoluteFill
        style={{
          zIndex: 2,
          pointerEvents: "none",
          background:
            "linear-gradient(to bottom, rgba(7,9,14,0.35) 0%, rgba(7,9,14,0) 24%, rgba(7,9,14,0) 68%, rgba(7,9,14,0.72) 85%, rgba(7,9,14,0.88) 100%)",
        }}
      />

      <div
        style={{
          zIndex: 3,
          position: "absolute",
          top: 210,
          left: 72,
          right: 150,
          opacity: titleOpacity,
          textAlign: "center",
          padding: "16px 24px",
          backgroundColor: "rgba(9, 12, 18, 0.76)",
          borderBottom: "2px solid rgba(226, 184, 104, 0.78)",
          borderRadius: 10,
        }}
      >
        <div
          style={{
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
            fontSize: 24,
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: "#e5bc6b",
            marginBottom: 6,
          }}
        >
          {kicker}
        </div>
        <div
          style={{
            fontFamily: "Georgia, 'Times New Roman', serif",
            fontSize: 42,
            lineHeight: 1.15,
            fontWeight: 700,
            color: "#fff8eb",
          }}
        >
          {title}
        </div>
      </div>

      <div
        style={{
          zIndex: 4,
          position: "absolute",
          left: 72,
          right: 150,
          bottom: 270,
          opacity: captionZoneOpacity,
          textAlign: "center",
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
            fontSize: 42,
            lineHeight: 1.26,
            fontWeight: 700,
            color: "#ffffff",
            textShadow: "0 2px 10px rgba(0,0,0,0.95), 0 0 24px rgba(0,0,0,0.85)",
          }}
        >
          {currentSec <= fadeOutCaptionsSec ? activeCue?.text ?? "" : ""}
        </div>
      </div>

      <AbsoluteFill
        style={{
          zIndex: 5,
          opacity: endCardOpacity,
          backgroundColor: "rgba(7, 9, 14, 0.93)",
          justifyContent: "center",
          alignItems: "center",
          padding: "120px 160px 120px 80px",
          textAlign: "center",
        }}
      >
        <div
          style={{
            fontFamily: "Georgia, 'Times New Roman', serif",
            fontSize: 54,
            fontWeight: 700,
            color: "#e5bc6b",
            marginBottom: 18,
          }}
        >
          {endHeading}
        </div>
        <div
          style={{
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
            fontSize: 34,
            lineHeight: 1.4,
            color: "#efe5d2",
            maxWidth: 760,
          }}
        >
          {endSummary}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};