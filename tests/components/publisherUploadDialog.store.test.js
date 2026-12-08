import { describe, expect, it } from "vitest";
import * as dialogStore from "../../src/components/publisherUploadDialog/publisherUploadDialog.store.js";
import { EN_I18N, JA_I18N } from "../support/i18n.js";

const prepared = (overrides = {}) => ({
  publicationType: "VISUAL_NOVEL_STORE",
  publicationName: "Story One",
  versionName: "0.2.0",
  storageKey: "Xk4bP9sLq2Wm7TzA",
  upload: { url: "https://uploads.example/", fields: { key: "incoming/x" } },
  expiresAt: 1796644800000,
  ...overrides,
});

const createStore = (
  i18n = EN_I18N,
  props = { open: true, version: { id: "v1" } },
) => {
  const state = dialogStore.createInitialState();
  const store = Object.fromEntries(
    Object.entries(dialogStore)
      .filter(([name]) => name !== "createInitialState")
      .map(([name, fn]) => [name, (payload) => fn({ state, i18n }, payload)]),
  );
  store.syncFromProps({ props });
  return { state, store };
};

const createAssetPackStore = () =>
  createStore(EN_I18N, { open: true, assetPackId: "pack-1" });

const stepStates = (view) =>
  view.steps.map(({ label, state, detail }) => ({ label, state, detail }));

describe("publisherUploadDialog store", () => {
  it.each([
    [
      { open: true, version: { id: "v1" } },
      ["VISUAL_NOVEL_STORE", "VISUAL_NOVEL_DIRECT"],
    ],
    [{ open: true, assetPackId: "pack-1" }, ["ASSET_PACK"]],
    [
      { open: true, projectTemplate: { name: "Project One", description: "" } },
      ["PROJECT_TEMPLATE"],
    ],
  ])(
    "prepares a code for only the publications its source can build: %#",
    (props, types) => {
      const { store } = createStore(EN_I18N, props);
      expect(store.selectPublicationTypes()).toEqual(types);
    },
  );

  it("opens on the code step", () => {
    const { store } = createStore();
    const view = store.selectViewData();
    expect(view.isCodeStep).toBe(true);
    expect(view.copy.title).toBe("Upload to RouteVN Publisher");
    expect(view.errorMessage).toBeUndefined();
  });

  it("shows where a Visual Novel Store code's build goes, and that package.bin is sent", () => {
    const { store } = createStore();
    store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });

    const view = store.selectViewData();
    expect(view.isConfirmStep).toBe(true);
    expect(view.destinationRows).toEqual([
      { label: "Publication", value: "Story One" },
      { label: "Version", value: "0.2.0" },
      { label: "Listing", value: "Visual Novel Store" },
      { label: "Creator sends", value: "The Web export's package.bin" },
    ]);
    expect(store.selectBuildKind()).toBe("package");
  });

  it("sends the whole Web export ZIP for a Direct Link", () => {
    const { store } = createStore();
    store.setPrepared({
      code: "K7QM4XRT",
      prepared: prepared({ publicationType: "VISUAL_NOVEL_DIRECT" }),
    });

    expect(store.selectViewData().destinationRows.slice(2)).toEqual([
      { label: "Listing", value: "Direct Link" },
      { label: "Creator sends", value: "The whole Web export ZIP" },
    ]);
    expect(store.selectBuildKind()).toBe("zip");
  });

  it.each([
    ["ASSET_PACK", /asset pack/],
    ["PROJECT_TEMPLATE", /Export as template/],
  ])(
    "names where a %s code goes when RouteVN refuses it for this source",
    (type, message) => {
      const { store } = createStore();
      store.showCodeError({ reason: "wrongType", publicationType: type });

      const view = store.selectViewData();
      expect(view.isCodeStep).toBe(true);
      expect(view.errorMessage).toMatch(message);
    },
  );

  it("shows Build, Upload and Check as steps, with Cancel until the check", () => {
    const { store } = createStore();
    store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    store.startRun({ runId: "run-1" });
    store.setProgress({ current: 1, total: 4 });

    let view = store.selectViewData();
    expect(view.isUploadStep).toBe(true);
    expect(view.destination).toBe("To Story One 0.2.0");
    expect(stepStates(view)).toEqual([
      { label: "Build", state: "active", detail: "25%" },
      { label: "Upload", state: "pending", detail: undefined },
      { label: "Check", state: "pending", detail: undefined },
    ]);
    expect(view.canCancel).toBe(true);
    expect(view.isChecking).toBe(false);

    store.setStage({ stage: "upload" });
    store.setProgress({ current: 1024 * 1024, total: 4 * 1024 * 1024 });
    expect(stepStates(store.selectViewData())[1]).toEqual({
      label: "Upload",
      state: "active",
      detail: "1 MB of 4 MB",
    });

    store.setStage({ stage: "check" });
    view = store.selectViewData();
    expect(view.steps.map(({ state }) => state)).toEqual([
      "done",
      "done",
      "active",
    ]);
    expect(view.canCancel).toBe(false);
    expect(view.isChecking).toBe(true);
    expect(view.copy.checkingNote).toBe(
      "You can close this. The build attaches when the check passes.",
    );
  });

  it("says the upload was successful, offering only Close", () => {
    const { store } = createStore();
    store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    store.startRun({ runId: "run-1" });
    store.finishRun();

    const view = store.selectViewData();
    expect(view.isDone).toBe(true);
    expect(view.copy.doneTitle).toBe("Upload successful");
    expect(view.canCancel).toBe(false);
    expect(view.isChecking).toBe(false);
  });

  it("shows a rejection as Publisher does, on the step that failed, with Try again", () => {
    const { store } = createStore();
    store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    store.startRun({ runId: "run-1" });
    store.setStage({ stage: "check" });
    store.failRun({ reason: "rejected", rejectionCode: "HASH_MISMATCH" });

    const view = store.selectViewData();
    expect(view.steps.map(({ state }) => state)).toEqual([
      "done",
      "done",
      "failed",
    ]);
    expect(view.errorMessage).toBe(
      "The file didn't arrive complete. Try again.",
    );
    expect(view.canRetry).toBe(true);
    expect(view.canCancel).toBe(false);
    expect(store.selectRunId()).toBeUndefined();
  });

  it("explains an unplayable Visual Novel Store build", () => {
    const { store } = createStore();
    store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    store.startRun({ runId: "run-1" });
    store.failRun({ reason: "rejected", rejectionCode: "CONTENT_INVALID" });

    const view = store.selectViewData();
    expect(view.errorMessage).toMatch(/can't play/);
    // The version's build stays the same, so sending it again can't pass.
    expect(view.canRetry).toBe(false);
  });

  it("asks for a new code when the code stops working during an upload", () => {
    const { store } = createStore();
    store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    store.startRun({ runId: "run-1" });
    store.failRun({ reason: "uploadNotFound" });

    let view = store.selectViewData();
    expect(view.canRetry).toBe(false);
    expect(view.needsNewCode).toBe(true);

    store.backToCode();
    view = store.selectViewData();
    expect(view.isCodeStep).toBe(true);
    expect(view.codeInput).toBe("");
  });

  it("starts over when it opens again", () => {
    const { store } = createStore();
    store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    store.startRun({ runId: "run-1" });
    store.finishRun();
    store.syncFromProps({ props: { open: false } });
    store.syncFromProps({ props: { open: true, version: { id: "v1" } } });

    expect(store.selectViewData().isCodeStep).toBe(true);
    expect(store.selectPrepared()).toBeUndefined();
  });

  describe("opened from an asset pack", () => {
    it("shows where the asset pack goes, and that its ZIP is sent", () => {
      const { store } = createAssetPackStore();
      store.setPrepared({
        code: "K7QM4XRT",
        prepared: prepared({
          publicationType: "ASSET_PACK",
          publicationName: "Pack One",
          versionName: "1.0.0",
        }),
      });

      const view = store.selectViewData();
      expect(view.isConfirmStep).toBe(true);
      expect(view.destinationRows).toEqual([
        { label: "Publication", value: "Pack One" },
        { label: "Version", value: "1.0.0" },
        { label: "Listing", value: "Asset pack" },
        { label: "Creator sends", value: "The asset pack ZIP" },
      ]);
      expect(store.selectBuildKind()).toBe("assetPack");
      expect(store.selectAssetPackId()).toBe("pack-1");
    });

    it.each([
      ["VISUAL_NOVEL_STORE", /Versions/],
      ["VISUAL_NOVEL_DIRECT", /Versions/],
      ["PROJECT_TEMPLATE", /Export as template/],
    ])(
      "names where a %s code goes when RouteVN refuses it for this source",
      (type, message) => {
        const { store } = createAssetPackStore();
        store.showCodeError({ reason: "wrongType", publicationType: type });

        const view = store.selectViewData();
        expect(view.isCodeStep).toBe(true);
        expect(view.errorMessage).toMatch(message);
      },
    );

    it.each([
      ["CONTENT_INVALID", /can't import this asset pack/],
      ["POLICY_VIOLATION", /over the limits/],
    ])(
      "names a %s rejection as Publisher does, with no Try again",
      (rejectionCode, message) => {
        const { store } = createAssetPackStore();
        store.setPrepared({
          code: "K7QM4XRT",
          prepared: prepared({ publicationType: "ASSET_PACK" }),
        });
        store.startRun({ runId: "run-1" });
        store.setStage({ stage: "check" });
        store.failRun({ reason: "rejected", rejectionCode });

        const view = store.selectViewData();
        expect(view.errorMessage).toMatch(message);
        // The pack's saved picks build the same ZIP again.
        expect(view.canRetry).toBe(false);
      },
    );
  });

  describe("opened from Export as template", () => {
    const projectTemplate = {
      name: "Project One",
      description: "A starter story.",
    };
    const createTemplateStore = () =>
      createStore(EN_I18N, { open: true, projectTemplate });

    it("shows where the template goes, and that its ZIP is sent", () => {
      const { store } = createTemplateStore();
      store.setPrepared({
        code: "K7QM4XRT",
        prepared: prepared({
          publicationType: "PROJECT_TEMPLATE",
          publicationName: "Template One",
          versionName: "1.0.0",
        }),
      });

      const view = store.selectViewData();
      expect(view.isConfirmStep).toBe(true);
      expect(view.destinationRows).toEqual([
        { label: "Publication", value: "Template One" },
        { label: "Version", value: "1.0.0" },
        { label: "Listing", value: "Project template" },
        { label: "Creator sends", value: "The project template ZIP" },
      ]);
      expect(store.selectBuildKind()).toBe("projectTemplate");
      expect(store.selectProjectTemplate()).toEqual(projectTemplate);
    });

    it.each([
      ["VISUAL_NOVEL_STORE", /Versions/],
      ["VISUAL_NOVEL_DIRECT", /Versions/],
      ["ASSET_PACK", /asset pack/],
    ])(
      "names where a %s code goes when RouteVN refuses it for this source",
      (type, message) => {
        const { store } = createTemplateStore();
        store.showCodeError({ reason: "wrongType", publicationType: type });

        const view = store.selectViewData();
        expect(view.isCodeStep).toBe(true);
        expect(view.errorMessage).toMatch(message);
      },
    );

    it.each([
      ["CONTENT_INVALID", /can't open this project template/],
      ["POLICY_VIOLATION", /over the limits/],
    ])(
      "names a %s rejection as Publisher does, with no Try again",
      (rejectionCode, message) => {
        const { store } = createTemplateStore();
        store.setPrepared({
          code: "K7QM4XRT",
          prepared: prepared({ publicationType: "PROJECT_TEMPLATE" }),
        });
        store.startRun({ runId: "run-1" });
        store.setStage({ stage: "check" });
        store.failRun({ reason: "rejected", rejectionCode });

        const view = store.selectViewData();
        expect(view.errorMessage).toMatch(message);
        // The same project makes the same ZIP again.
        expect(view.canRetry).toBe(false);
      },
    );
  });

  it("has its copy in other locales", () => {
    const { store } = createStore(JA_I18N);
    expect(store.selectViewData().copy.title).not.toBe(
      "Upload to RouteVN Publisher",
    );
  });
});
