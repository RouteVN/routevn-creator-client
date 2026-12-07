// An upload code from RouteVN Publisher: eight characters from an alphabet
// without 0, O, 1 and I, so a code read aloud or retyped can't be misread.
const UPLOAD_CODE_PATTERN = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;

// A pasted code, uppercased with its spaces and dashes dropped, or undefined
// when what is left isn't a code, so it is refused without asking the API.
export const normalizeUploadCode = (input) => {
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  return UPLOAD_CODE_PATTERN.test(code) ? code : undefined;
};
