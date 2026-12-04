// Remotion CLI config. See https://www.remotion.dev/docs/config
import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
Config.setOverwriteOutput(true);
// H.264 MP4 is the default codec; these keep output broadly compatible.
Config.setPixelFormat("yuv420p");
Config.setCodec("h264");
