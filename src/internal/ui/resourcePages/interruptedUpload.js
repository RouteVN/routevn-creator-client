const UPLOAD_PICK_TYPE = "upload";

// What the page needs to carry on with an Upload if Android ends it while the
// file picker is open.
export const createUploadResume = (groupId) => ({
  type: UPLOAD_PICK_TYPE,
  groupId,
});

// Android can end the page while the file picker is open. The app then opens
// again at the same route, and the page runs the Upload the user had started
// with the files they picked. Call this while the page mounts: the app drops a
// pick that no page has taken by then.
export const resumeInterruptedUpload = (deps, handleUploadClick) => {
  const interruptedPick =
    deps.appService.takeInterruptedPick?.(UPLOAD_PICK_TYPE);
  if (!interruptedPick) {
    return undefined;
  }

  return handleUploadClick(deps, {
    _event: {
      detail: { groupId: interruptedPick.resume.groupId, interruptedPick },
    },
  });
};
