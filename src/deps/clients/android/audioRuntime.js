import { runAsyncOperation } from "../../../internal/asyncOperation.js";
import { createMobileAudioRuntime } from "../mobileAudioRuntime.js";

export const createAndroidAudioRuntime = (options = {}) => {
  const runtime = createMobileAudioRuntime(options);
  const windowTarget = options.windowTarget ?? globalThis.window;

  // The project file handler supports byte ranges. Let WebView read the MP3
  // directly so even a short preview doesn't decode the entire recording.
  const createPreviewStream = (url, { signal, onEnded, onError, onTime }) => {
    if (
      !url.startsWith(
        "https://appassets.androidplatform.net/android-files/projects/",
      ) ||
      !url.endsWith("/asset.mp3")
    )
      return;

    const audio = new windowTarget.Audio();
    audio.preload = "metadata";
    let wanted = false;
    let request = 0;
    const updatePlayback = async () => {
      const id = ++request;
      if (!wanted || !runtime.isActive()) {
        audio.pause();
        return;
      }
      try {
        await audio.play();
      } catch (error) {
        // A pause, navigation or background transition cancels a pending play.
        if (id === request) onError(error);
      }
    };
    const unsubscribe = runtime.subscribeActivity(updatePlayback);
    const ready = runAsyncOperation(
      () =>
        new Promise((resolve, reject) => {
          audio.onerror = () => reject(audio.error);
          audio.onloadedmetadata = () => {
            if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
              reject(new Error("Invalid audio duration."));
              return;
            }
            audio.onerror = () => onError(audio.error);
            audio.onended = onEnded;
            audio.ontimeupdate = () => onTime(audio.currentTime);
            resolve(audio.duration);
          };
          audio.src = url;
        }),
      { signal, label: "Load audio metadata" },
    );

    return {
      ready,
      play() {
        wanted = true;
        return updatePlayback();
      },
      pause() {
        wanted = false;
        request += 1;
        audio.pause();
        return audio.currentTime;
      },
      seek(time) {
        audio.currentTime = time;
      },
      setVolume(volume) {
        audio.volume = volume;
      },
      close() {
        unsubscribe();
        request += 1;
        audio.onloadedmetadata = null;
        audio.onerror = null;
        audio.onended = null;
        audio.ontimeupdate = null;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      },
    };
  };

  return { ...runtime, createPreviewStream };
};
