import {
  runAsyncOperation,
  getAssetTimeoutMs,
} from "../../internal/asyncOperation.js";

const getOggCodec = (bytes) => {
  // Inspect the container/identification packet: native pickers and stored URLs
  // do not always supply an OGG MIME type or filename extension.
  if (
    bytes.length < 28 ||
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) !== 0x4f676753
  ) {
    return undefined;
  }

  const packetStart = 27 + bytes[26];
  const header = new TextDecoder().decode(
    bytes.subarray(packetStart, packetStart + 8),
  );
  if (header.startsWith("\x01vorbis")) {
    return "vorbis";
  }
  return header === "OpusHead" ? "opus" : undefined;
};

const createOggDecoder = async (codec) => {
  if (codec === "vorbis") {
    const { OggVorbisDecoder } = await import(
      "@wasm-audio-decoders/ogg-vorbis"
    );
    return new OggVorbisDecoder();
  }
  const { OggOpusDecoder } = await import("ogg-opus-decoder");
  return new OggOpusDecoder();
};

const decodeOgg = async (audioContext, bytes, codec, timeoutMs) => {
  const decoder = await runAsyncOperation(() => createOggDecoder(codec), {
    timeoutMs,
    label: "Initialize OGG decoder",
    onLateResolve: (decoder) => decoder?.free(),
  });

  try {
    await runAsyncOperation(() => decoder.ready, {
      timeoutMs,
      label: "Prepare OGG decoder",
    });
    const { channelData, samplesDecoded, sampleRate, errors } =
      await runAsyncOperation(() => decoder.decodeFile(bytes), {
        timeoutMs,
        label: "Decode OGG audio",
      });
    if (!samplesDecoded || channelData.length === 0 || errors.length > 0) {
      throw new Error("Unable to decode OGG audio.");
    }

    const buffer = audioContext.createBuffer(
      channelData.length,
      samplesDecoded,
      sampleRate,
    );
    channelData.forEach((channel, index) => {
      buffer.getChannelData(index).set(channel.subarray(0, samplesDecoded));
    });
    return buffer;
  } finally {
    decoder.free();
  }
};

export const decodeAudioBuffer = async ({ audioContext, arrayBuffer }) => {
  const timeoutMs = getAssetTimeoutMs({ size: arrayBuffer.byteLength });
  const bytes = new Uint8Array(arrayBuffer);
  const codec = getOggCodec(bytes);
  // Some browsers include Vorbis padding in a successful decode. The file
  // decoder honors the final granule position so repeats stay on time.
  if (codec === "vorbis") {
    try {
      return await decodeOgg(audioContext, bytes, codec, timeoutMs);
    } catch (error) {
      if (error.name === "TimeoutError") throw error;
      // Keep native playback available if the bundled decoder cannot run.
    }
  }

  try {
    // Native decoding may detach its input even when it fails.
    return await runAsyncOperation(
      () => audioContext.decodeAudioData(arrayBuffer.slice(0)),
      { timeoutMs, label: "Decode audio" },
    );
  } catch (error) {
    if (error.name === "TimeoutError" || codec !== "opus") throw error;
    return decodeOgg(audioContext, bytes, codec, timeoutMs);
  }
};
