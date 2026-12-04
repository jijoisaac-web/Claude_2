import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { getTimings, Scene, VideoData } from "./schema";

const captionStyle: React.CSSProperties = {
  fontFamily:
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  fontSize: 54,
  lineHeight: 1.25,
  fontWeight: 800,
  color: "#fff",
  textAlign: "center",
  textShadow: "0 2px 16px rgba(0,0,0,0.85), 0 1px 2px rgba(0,0,0,0.9)",
  background: "rgba(0,0,0,0.35)",
  padding: "18px 26px",
  borderRadius: 18,
  maxWidth: "88%",
};

const SceneView: React.FC<{
  scene: Scene;
  durationInFrames: number;
  showCaption: boolean;
}> = ({ scene, durationInFrames, showCaption }) => {
  const frame = useCurrentFrame();
  // Ken Burns: slow zoom-in across the scene.
  const scale = interpolate(frame, [0, durationInFrames], [1, 1.12], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // If an image URL fails (e.g. the free Pollinations endpoint rate-limits with
  // a 402), fall back to a gradient instead of cancelling the whole render.
  const [failed, setFailed] = React.useState(false);

  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <AbsoluteFill style={{ transform: `scale(${scale})` }}>
        {failed ? (
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(135deg, #1a2238 0%, #0b0f1a 60%, #241a2e 100%)",
            }}
          />
        ) : (
          <Img
            src={scene.imageUrl}
            onError={() => setFailed(true)}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        )}
      </AbsoluteFill>
      {showCaption && scene.caption ? (
        <AbsoluteFill
          style={{
            justifyContent: "flex-end",
            alignItems: "center",
            paddingBottom: "9%",
          }}
        >
          <div style={captionStyle}>{scene.caption}</div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

export const FreeTokensVideo: React.FC<VideoData> = (data) => {
  const { per, trans, n } = getTimings(data);

  const audioSrc = data.audioUrl
    ? data.audioUrl.startsWith("http")
      ? data.audioUrl
      : staticFile(data.audioUrl)
    : null;

  // Build a flat list of Sequence / Transition children for TransitionSeries.
  const children: React.ReactNode[] = [];
  data.scenes.forEach((scene, i) => {
    children.push(
      <TransitionSeries.Sequence key={`s${i}`} durationInFrames={per}>
        <SceneView
          scene={scene}
          durationInFrames={per}
          showCaption={Boolean(data.showCaptions)}
        />
      </TransitionSeries.Sequence>
    );
    if (i < n - 1 && trans > 0) {
      children.push(
        <TransitionSeries.Transition
          key={`t${i}`}
          presentation={fade()}
          timing={linearTiming({ durationInFrames: trans })}
        />
      );
    }
  });

  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <TransitionSeries>{children}</TransitionSeries>
      {audioSrc ? <Audio src={audioSrc} /> : null}
    </AbsoluteFill>
  );
};
