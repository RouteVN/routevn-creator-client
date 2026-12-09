// An upload code from RouteVN Publisher: eight characters from an alphabet
// without 0, O, 1 and I, so a code read aloud or retyped can't be misread.
const UPLOAD_CODE_PATTERN = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;

// A prepared upload's form is signed for ten minutes. An upload has to start
// before then, so a form with under a minute left is prepared again.
const FORM_MARGIN_MS = 60_000;

export const isUploadFormExpiring = ({ expiresAt }, now) =>
  now > expiresAt - FORM_MARGIN_MS;

// A pasted code, uppercased with its spaces and dashes dropped, or undefined
// when what is left isn't a code, so it is refused without asking the API.
export const normalizeUploadCode = (input) => {
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  return UPLOAD_CODE_PATTERN.test(code) ? code : undefined;
};

// The platforms that build and send an upload from disk, so a build of up to
// 2 GB never passes through the webview.
const PUBLISHER_UPLOAD_PLATFORMS = new Set(["tauri", "android", "ios"]);

export const canUploadToPublisher = (platform) =>
  PUBLISHER_UPLOAD_PLATFORMS.has(platform);
