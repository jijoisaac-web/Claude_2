import React from "react";
import { Composition } from "remotion";
import { FreeTokensVideo } from "./Video";
import { defaultData, getTimings, VideoData } from "./schema";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Video"
      component={FreeTokensVideo}
      defaultProps={defaultData}
      // Placeholder metadata — overwritten per-input by calculateMetadata below.
      durationInFrames={300}
      fps={30}
      width={1080}
      height={1920}
      calculateMetadata={({ props }) => {
        const data = props as VideoData;
        const { fps, total } = getTimings(data);
        return {
          durationInFrames: total,
          fps,
          width: data.width || 1080,
          height: data.height || 1920,
          props: data,
        };
      }}
    />
  );
};
