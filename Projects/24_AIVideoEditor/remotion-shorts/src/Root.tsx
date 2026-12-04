import React from "react";
import { Composition } from "remotion";
import { HistoryShort, HistoryShortProps } from "./HistoryShort";
import captions from "./captions.json";

const defaultProps: HistoryShortProps = {
  title: "Apollo 11: First Steps on the Moon",
  kicker: "July 20, 1969 \u2022 Sea of Tranquility",
  endHeading: "Apollo 11: First Steps on the Moon",
  endSummary: "After four days in space and minutes of low-fuel descent, Apollo 11 touched down on the lunar surface.",
  audioFile: "narration.wav",
  scenes: ["1.png", "2.png", "3.png"],
  broll: [null, null, null],
  cues: captions,
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="HistoryShort"
      component={HistoryShort}
      durationInFrames={1557}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={defaultProps}
    />
  );
};
