import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ callAndroidBridge: vi.fn() }));

vi.mock("../../src/deps/clients/android/bridge.js", async (importActual) => ({
  ...(await importActual()),
  callAndroidBridge: state.callAndroidBridge,
}));
vi.mock("../../src/deps/services/shared/appServiceCore.js", () => ({
  createAppServiceCore: ({ platformAdapter, filePicker }) => ({
    getAppCopy: () => ({}),
    pickFiles: (options = {}) =>
      platformAdapter.selectFiles({
        options,
        multiple: options.multiple ?? false,
        filePicker,
      }),
  }),
}));

const IMAGES_STACK = [
  "/projects",
  "/project?p=project-1",
  "/project/images?p=project-1",
];
const RESUME = { type: "upload", groupId: "folder-1" };

// What native code keeps when the page goes away. `calls` lists every bridge
// call except the one that takes the pick.
const createShell = () => {
  let opened;
  let result;
  const calls = [];
  state.callAndroidBridge.mockImplementation(async (method, payload) => {
    if (method === "takeInterruptedPick") {
      const taken = opened;
      opened = undefined;
      return taken
        ? { requestId: taken.requestId, context: taken.context, result }
        : null;
    }
    calls.push([method, payload]);
    if (method.startsWith("open")) {
      opened = payload;
    }
    return true;
  });

  const toResult = (answer) => ({ requestId: opened.requestId, ...answer });
  return {
    calls,
    getRequestId: () => opened.requestId,
    toResult,
    // The user picks while no page is there to be told.
    pickWithoutPage: (answer) => {
      result = toResult(answer);
    },
    pickedFile: (name) => ({
      requestId: opened.requestId,
      fileId: name,
      name,
      type: "image/png",
      url: `https://appassets.androidplatform.net/android-files/picker/${opened.requestId}/files/${name}`,
    }),
  };
};

// A page as Android starts it: its own copy of the app's modules, so nothing
// of the previous page is left in memory.
const startPage = async (stack) => {
  vi.resetModules();
  vi.stubGlobal("window", {});
  const { createAndroidFilePicker } = await import(
    "../../src/deps/clients/android/filePicker.js"
  );
  const { createAppService } = await import(
    "../../src/deps/services/android/appService.js"
  );
  const router = { stack };
  const filePicker = createAndroidFilePicker({
    getRouteStack: () => router.stack,
  });
  const interruptedPick = await filePicker.takeInterruptedPick();
  router.stack = interruptedPick?.routeStack ?? stack;
  const showFormDialog = vi.fn(async () => ({ actionId: "gallery" }));
  const appService = createAppService({
    router,
    filePicker,
    interruptedPick,
    globalUI: { showFormDialog },
  });
  return { appService, filePicker, router, showFormDialog };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a pick interrupted by Android", () => {
  let shell;

  beforeEach(() => {
    state.callAndroidBridge.mockReset();
    shell = createShell();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => new Response(new Blob([url.split("/").at(-1)]))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Opens the picker for an Upload and then loses the page behind it.
  const uploadAndLosePage = async (options = {}) => {
    const { appService } = await startPage(IMAGES_STACK);
    void appService.pickFiles({
      accept: "image/png",
      multiple: true,
      resume: RESUME,
      ...options,
    });
    await flush();
  };

  it("gives the next page the picked files at the same route", async () => {
    await uploadAndLosePage();
    shell.pickWithoutPage({
      files: [shell.pickedFile("one.png"), shell.pickedFile("two.png")],
    });
    const requestId = shell.getRequestId();

    const page = await startPage(["/projects"]);
    expect(page.router.stack).toEqual(IMAGES_STACK);

    const interruptedPick = page.appService.takeInterruptedPick("upload");
    expect(interruptedPick.resume).toEqual(RESUME);
    const files = await page.appService.pickFiles({
      accept: "image/png",
      multiple: true,
      interruptedPick,
    });

    expect(files.map(({ name }) => name)).toEqual(["one.png", "two.png"]);
    // The next page asks nothing again, and removes the copies it has read.
    expect(page.showFormDialog).not.toHaveBeenCalled();
    expect(shell.calls.map(([method]) => method)).toEqual([
      "openFilePicker",
      "deletePickerRequest",
    ]);
    expect(shell.calls[1][1]).toEqual({ requestId });
  });

  it("waits for a picker that is still open", async () => {
    await uploadAndLosePage();
    const file = shell.pickedFile("one.png");
    const answer = shell.toResult({ files: [file] });

    const page = await startPage(["/projects"]);
    const picked = page.appService.pickFiles({
      accept: "image/png",
      multiple: true,
      interruptedPick: page.appService.takeInterruptedPick("upload"),
    });
    window.__routeVNAndroidFilePickerResult(answer);

    expect((await picked).map(({ name }) => name)).toEqual(["one.png"]);
  });

  it("hands the pick out once", async () => {
    await uploadAndLosePage();
    shell.pickWithoutPage({ files: [shell.pickedFile("one.png")] });
    const { appService } = await startPage(["/projects"]);

    expect(appService.takeInterruptedPick("upload")).toBeDefined();
    expect(appService.takeInterruptedPick("upload")).toBeUndefined();
    await expect(appService.discardInterruptedPick()).resolves.toBe(false);
    expect((await startPage(["/projects"])).router.stack).toEqual([
      "/projects",
    ]);
  });

  it.each([
    ["another project", "/project/images?p=project-2", "upload"],
    ["another page", "/project/sounds?p=project-1", "upload"],
    ["another kind of pick", IMAGES_STACK.at(-1), "project-import"],
  ])("keeps the pick from %s", async (_label, route, type) => {
    await uploadAndLosePage();
    shell.pickWithoutPage({ files: [shell.pickedFile("one.png")] });
    const { appService, router } = await startPage(["/projects"]);
    router.stack = ["/projects", route];

    expect(appService.takeInterruptedPick(type)).toBeUndefined();
    // It is still there to be reported as lost, and its copies are removed.
    await expect(appService.discardInterruptedPick()).resolves.toBe(true);
    expect(shell.calls.at(-1)[0]).toBe("deletePickerRequest");
  });

  it("does not hand a pick for a dialog to the page's Upload", async () => {
    await uploadAndLosePage({ resume: undefined });
    shell.pickWithoutPage({ files: [shell.pickedFile("one.png")] });
    const { appService, router } = await startPage(["/projects"]);

    expect(router.stack).toEqual(IMAGES_STACK);
    expect(appService.takeInterruptedPick("upload")).toBeUndefined();
    await expect(appService.discardInterruptedPick()).resolves.toBe(true);
  });

  it("reports nothing as lost when the picker was cancelled", async () => {
    await uploadAndLosePage({ resume: undefined });
    shell.pickWithoutPage({ files: [] });
    const { appService, router } = await startPage(["/projects"]);

    expect(router.stack).toEqual(IMAGES_STACK);
    await expect(appService.discardInterruptedPick()).resolves.toBe(false);
  });

  it("rejects the next page's pick when the files could not be read", async () => {
    await uploadAndLosePage();
    shell.pickWithoutPage({ error: { message: "File is unavailable." } });
    const { appService } = await startPage(["/projects"]);

    await expect(
      appService.pickFiles({
        multiple: true,
        interruptedPick: appService.takeInterruptedPick("upload"),
      }),
    ).rejects.toThrow("File is unavailable.");
  });

  it.each([
    ["openFolderPicker", { folder: { uri: "content://projects/one" } }],
    ["openArchivePicker", { archive: { uri: "content://archives/one.zip" } }],
  ])("gives the next page the answer of %s", async (method, answer) => {
    const resume = { type: "project-import" };
    const first = await startPage(["/projects"]);
    void first.filePicker[method]({ resume });
    await flush();
    shell.pickWithoutPage(answer);

    const { appService, filePicker } = await startPage(["/projects"]);
    const interruptedPick = appService.takeInterruptedPick("project-import");

    await expect(filePicker[method]({ interruptedPick })).resolves.toEqual(
      Object.values(answer)[0],
    );
    expect(shell.calls.map(([name]) => name)).toEqual([method]);
  });

  it("removes the empty file of an export that was interrupted", async () => {
    const first = await startPage(["/project/versions?p=project-1"]);
    void first.filePicker.saveFilePicker({ defaultPath: "project-one.zip" });
    await flush();
    shell.pickWithoutPage({ uri: "content://exports/project-one.zip" });

    const { appService } = await startPage(["/projects"]);

    await expect(appService.discardInterruptedPick()).resolves.toBe(true);
    expect(shell.calls.at(-1)).toEqual([
      "discardPendingSaveDocument",
      { uri: "content://exports/project-one.zip", onlyIfEmpty: true },
    ]);
  });
});
