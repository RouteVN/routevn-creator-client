// Pages keep edits in memory for a few seconds before saving them, and the
// browser gives a page that is reloading or closing no time to save. So the
// open page is saved once its tab is hidden, and the browser asks before
// leaving while something is not saved.
export const setupSaveBeforeLeaving = ({
  appService,
  windowTarget = window,
  documentTarget = document,
}) => {
  documentTarget.addEventListener("visibilitychange", () => {
    if (documentTarget.visibilityState === "hidden") {
      void appService.saveBeforeSuspend("background");
    }
  });

  windowTarget.addEventListener("beforeunload", (event) => {
    if (!appService.hasUnsavedChanges()) {
      return;
    }
    event.preventDefault();
    // Browsers from before 2024 only ask when this is set.
    event.returnValue = true;
    // Someone who stays has their edits saved at once.
    void appService.saveBeforeSuspend("background");
  });
};
