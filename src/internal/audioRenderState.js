const CANONICAL_AUDIO_CHANNELS = [
  { actionKey: "bgm", renderId: "channel:bgm" },
  { actionKey: "voice", renderId: "channel:voice" },
];

export const prepareRenderStateAudioChannelsForGraphics = ({
  renderState,
  presentationState,
}) => {
  if (!Array.isArray(renderState?.audio)) {
    return renderState;
  }

  const channelLoopByRenderId = new Map();
  CANONICAL_AUDIO_CHANNELS.forEach(({ actionKey, renderId }) => {
    const channel = presentationState?.[actionKey];
    if (Array.isArray(channel?.sounds) && typeof channel.loop === "boolean") {
      channelLoopByRenderId.set(renderId, channel.loop);
    }
  });

  if (channelLoopByRenderId.size === 0) {
    return renderState;
  }

  let changed = false;
  const audio = renderState.audio.map((element) => {
    if (
      element?.type !== "audio-channel" ||
      !channelLoopByRenderId.has(element.id)
    ) {
      return element;
    }

    changed = true;
    const loop = channelLoopByRenderId.get(element.id);
    const sound = element.children?.[0];
    // A channel restart waits for an ended event. Loop a plain BGM source
    // on the audio clock instead, preserving any authored timeline behavior.
    if (
      element.id === "channel:bgm" &&
      loop &&
      presentationState.bgm.sounds.length === 1 &&
      element.children?.length === 1 &&
      sound?.type === "sound" &&
      !sound.playback &&
      !sound.startDelayMs &&
      !sound.startAt &&
      sound.endAt == null &&
      !sound.beginEffect &&
      !sound.endEffect
    ) {
      return { ...element, loop: false, children: [{ ...sound, loop: true }] };
    }
    return {
      ...element,
      loop,
    };
  });

  if (!changed) {
    return renderState;
  }

  return {
    ...renderState,
    audio,
  };
};
