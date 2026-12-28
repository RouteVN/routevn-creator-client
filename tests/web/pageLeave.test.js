import { describe, expect, it, vi } from "vitest";
import { setupSaveBeforeLeaving } from "../../src/deps/clients/web/pageLeave.js";
import Subject from "../../src/deps/subject.js";
import { createAppServiceCore } from "../../src/deps/services/shared/appServiceCore.js";

// The real app service with an open page, on a fake window and document.
const createHarness = () => {
  const windowTarget = new EventTarget();
  const documentTarget = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  const appService = createAppServiceCore({
    db: { get: async () => undefined, set: async () => {} },
    subject: new Subject(),
    projectService: { getEnsuredProjectId: () => undefined },
    router: { getPathName: () => "/projects", getPayload: () => ({}) },
    globalUI: { showToast: vi.fn() },
    platform: "web",
  });
  const page = { unsaved: false };
  const save = vi.fn(async () => {
    page.unsaved = false;
  });
  const closePage = appService.registerBeforeNavigation(save, {
    hasUnsavedChanges: () => page.unsaved,
  });
  setupSaveBeforeLeaving({ appService, windowTarget, documentTarget });
  return {
    page,
    save,
    closePage,
    appService,
    setVisibility: (visibilityState) => {
      documentTarget.visibilityState = visibilityState;
      documentTarget.dispatchEvent(new Event("visibilitychange"));
    },
    // Whether the browser would ask before leaving.
    leave: () => {
      const event = new Event("beforeunload", { cancelable: true });
      windowTarget.dispatchEvent(event);
      return event.defaultPrevented;
    },
  };
};

describe("leaving the web app", () => {
  it("saves the open page when its tab is hidden, and not when it is shown", () => {
    const { save, setVisibility } = createHarness();

    setVisibility("hidden");
    expect(save.mock.calls).toEqual([[{ reason: "background" }]]);

    setVisibility("visible");
    expect(save).toHaveBeenCalledOnce();
  });

  it("asks before leaving while something is unsaved, and saves it", async () => {
    const { page, save, leave } = createHarness();
    page.unsaved = true;

    expect(leave()).toBe(true);
    expect(save.mock.calls).toEqual([[{ reason: "background" }]]);

    // Someone who stayed can leave without a question now.
    await vi.waitFor(() => expect(page.unsaved).toBe(false));
    expect(leave()).toBe(false);
    expect(save).toHaveBeenCalledOnce();
  });

  it("does not ask when everything is saved, or once the page is closed", () => {
    const { page, closePage, save, leave } = createHarness();

    expect(leave()).toBe(false);

    page.unsaved = true;
    closePage();
    expect(leave()).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it("asks when only one of several pages and uploads has something unsaved", () => {
    const { appService, leave } = createHarness();
    const finishUpload = appService.registerBeforeNavigation(vi.fn(), {
      hasUnsavedChanges: () => true,
    });
    // A handler without a check has nothing to ask about.
    appService.registerBeforeNavigation(vi.fn());

    expect(leave()).toBe(true);

    finishUpload();
    expect(leave()).toBe(false);
    expect(appService.hasUnsavedChanges()).toBe(false);
  });
});
