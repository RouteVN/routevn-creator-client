import { describe, expect, it } from "vitest";
import { prepareRenderStateAudioChannelsForGraphics } from "../../src/internal/audioRenderState.js";

describe("prepareRenderStateAudioChannelsForGraphics", () => {
  it("applies canonical channel loops without erasing individual sound loops", () => {
    const renderState = {
      audio: [
        {
          id: "channel:bgm",
          type: "audio-channel",
          children: [
            { id: "bgm:intro", type: "sound", loop: true },
            { id: "bgm:theme", type: "sound", loop: true },
          ],
        },
        {
          id: "channel:voice",
          type: "audio-channel",
          children: [{ id: "voice:line", type: "sound", loop: false }],
        },
      ],
    };

    const result = prepareRenderStateAudioChannelsForGraphics({
      renderState,
      presentationState: {
        bgm: {
          loop: false,
          sounds: [
            { id: "intro", resourceId: "intro" },
            { id: "theme", resourceId: "theme" },
          ],
        },
        voice: {
          loop: true,
          sounds: [{ id: "line", resourceId: "line" }],
        },
      },
    });

    expect(result.audio).toEqual([
      {
        id: "channel:bgm",
        type: "audio-channel",
        loop: false,
        children: [
          { id: "bgm:intro", type: "sound", loop: true },
          { id: "bgm:theme", type: "sound", loop: true },
        ],
      },
      {
        id: "channel:voice",
        type: "audio-channel",
        loop: true,
        children: [{ id: "voice:line", type: "sound", loop: false }],
      },
    ]);
    expect(renderState.audio[0].children[0].loop).toBe(true);
  });

  it.each([
    { startDelayMs: 150 },
    { beginEffect: { id: "fade-in" } },
    { endEffect: { id: "fade-out" } },
    { startAt: 1 },
    { endAt: 2 },
    { playback: { operation: "pause" } },
  ])("keeps timeline looping for a BGM sound with %j", (settings) => {
    const sound = { id: "bgm:theme", type: "sound", loop: false, ...settings };
    const channel = {
      id: "channel:bgm",
      type: "audio-channel",
      children: [sound],
    };
    const result = prepareRenderStateAudioChannelsForGraphics({
      renderState: { audio: [channel] },
      presentationState: { bgm: { loop: true, sounds: [sound] } },
    });
    expect(result.audio).toEqual([{ ...channel, loop: true }]);
  });

  it("leaves legacy audio channels unchanged", () => {
    const renderState = {
      audio: [
        {
          id: "channel:bgm",
          type: "audio-channel",
          children: [{ id: "bgm:default", type: "sound", loop: true }],
        },
      ],
    };

    expect(
      prepareRenderStateAudioChannelsForGraphics({
        renderState,
        presentationState: {
          bgm: {
            resourceId: "theme",
            loop: true,
          },
        },
      }),
    ).toBe(renderState);
  });
});
