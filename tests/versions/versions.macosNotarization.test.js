import { describe, expect, it, vi } from "vitest";
import * as formStore from "../../node_modules/@rettangoli/ui/src/components/form/form.store.js";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import {
  handleDownloadMacosApplicationClick,
  handleExportConfirmationClose,
  handleFinishMacosExportClick,
  handleMacosExportFormAction,
  handleMacosExportFormChange,
} from "../../src/pages/versions/versions.handlers.js";
import * as versionsStore from "../../src/pages/versions/versions.store.js";
import { EN_I18N } from "../support/i18n.js";

const COPY = EN_I18N.versionsPage;
const OUTPUT_PATH = "/exports/Project One.app.zip";
const READY = { status: "ready", version: "27.2", minimumVersion: "26.0" };
const TEAMS = [
  { id: "COMPANY123", name: "Studio One", kind: "Company", free: false },
  { id: "STUDIO4567", name: "Studio Two", kind: "Company", free: false },
];
const PENDING = {
  id: "1700000000000-42",
  projectId: "project-1",
  versionId: "version-1",
  title: "Project One",
};

// The page's own store, so that the handlers and the form see the state the
// page really has.
const createStore = () => {
  const state = versionsStore.createInitialState();
  const store = { state };
  for (const [name, fn] of Object.entries(versionsStore)) {
    if (name === "createInitialState") continue;
    store[name] = (payload) => fn({ state, i18n: EN_I18N }, payload);
  }
  return store;
};

// The form component's own store. It only knows the form the page last
// rendered, and drops the values of fields that form doesn't show.
const createForm = () => {
  const state = { formValues: {} };
  const props = { form: undefined };
  const getFields = () =>
    formStore.collectAllNamedFields(
      formStore.selectForm({ state, props }).fields,
    );
  return {
    props,
    getValues: () => formStore.selectFormValues({ state, props }),
    getField: (name) => getFields().find((field) => field.name === name),
    getTexts: () =>
      formStore
        .selectForm({ state, props })
        .fields.filter(({ type }) => type === "read-only-text")
        .map(({ content }) => content),
    change: (name, value) =>
      formStore.setFormFieldValue({ state, props }, { name, value }),
    element: {
      reset: vi.fn(() => {
        state.formValues = {};
      }),
      setValues: vi.fn(({ values }) => {
        formStore.setFormValues({ state }, { values });
        formStore.pruneHiddenValues({ state, props });
      }),
    },
  };
};

const createDeps = ({
  teamId,
  requirements = { xcode: READY, teams: TEAMS },
  notarizations = [],
} = {}) => {
  const store = createStore();
  const form = createForm();
  store.setPlatform({ platform: "tauri" });
  store.setVersions({
    versions: [
      { id: "version-1", name: "1.2.3", actionIndex: 3 },
      { id: "version-2", name: "Version 2", actionIndex: 4 },
    ],
  });
  store.setSelectedItemId({ itemId: "version-1" });
  const progressDialog = {
    close: vi.fn(),
    update: vi.fn(),
    waitForPaint: vi.fn(async () => {}),
  };
  const deps = {
    appService: {
      closeAll: vi.fn(),
      getAppVersion: vi.fn(() => "1.0.0"),
      getCurrentProjectEntry: vi.fn(() => ({ name: "Project One" })),
      getFileDisplayPath: vi.fn((path) => path),
      getPayload: vi.fn(() => ({ p: "project-1" })),
      getPlatform: vi.fn(() => "tauri"),
      openUrl: vi.fn(async () => {}),
      showAlert: vi.fn(),
      showDialog: vi.fn(async () => false),
      showProgressDialog: vi.fn(() => progressDialog),
      showToast: vi.fn(),
    },
    projectService: {
      cancelMacosNotarization: vi.fn(async () => {}),
      createMacosApplicationToPath: vi.fn(async () => ({
        outputPath: OUTPUT_PATH,
      })),
      exportNotarizedMacosApplication: vi.fn(async () => ({
        status: "completed",
        outputPath: OUTPUT_PATH,
      })),
      finishMacosNotarization: vi.fn(async () => ({
        status: "completed",
        outputPath: OUTPUT_PATH,
      })),
      getCurrentPlatformDetails: vi.fn(async () => ({
        applicationName: "Project One",
        applicationIdentifier: "com.example.project-one",
        iconFileId: "icon-1",
        teamId,
      })),
      getCurrentProjectInfo: vi.fn(async () => ({
        namespace: "project-one",
        name: "Project One",
      })),
      getFileContent: vi.fn(async () => new Uint8Array([1])),
      getMacosExportAvailability: vi.fn(async () => ({
        application: true,
        templateAvailable: true,
        hostSupported: true,
      })),
      getMacosNotarizationRequirements: vi.fn(async () => requirements),
      listMacosNotarizations: vi.fn(async () => notarizations),
      loadRepositoryState: vi.fn(async () =>
        structuredClone(initialProjectData),
      ),
      promptMacosApplicationPath: vi.fn(async () => OUTPUT_PATH),
      updateCurrentPlatformDetails: vi.fn(async () => ({})),
    },
    i18n: EN_I18N,
    refs: { macosExportForm: form.element },
    render: vi.fn(() => {
      form.props.form = store.selectViewData().macosExportForm;
    }),
    store,
  };
  deps.render();
  return { deps, form, progressDialog, store };
};

const open = ({ deps }) =>
  handleDownloadMacosApplicationClick(deps, {
    _event: {
      stopPropagation: vi.fn(),
      currentTarget: { dataset: { versionId: "version-1" } },
    },
  });

const chooseSigning = ({ deps, form }, value) => {
  form.change("signing", value);
  return handleMacosExportFormChange(deps, {
    _event: { detail: { name: "signing", value, values: form.getValues() } },
  });
};

const submit = ({ deps, form }, values = {}) =>
  handleMacosExportFormAction(deps, {
    _event: {
      detail: {
        actionId: "submit",
        values: { ...form.getValues(), buildNumber: "7", ...values },
      },
    },
  });

const finish = ({ deps }) =>
  handleFinishMacosExportClick(deps, {
    _event: {
      stopPropagation: vi.fn(),
      currentTarget: { dataset: { notarizationId: PENDING.id } },
    },
  });

// Holds a service call until the test ends it.
const hold = (mock) => {
  const call = {};
  call.started = new Promise((resolveStarted) => {
    mock.mockImplementationOnce((...args) => {
      call.args = args;
      resolveStarted();
      return new Promise((resolve, reject) => {
        call.resolve = resolve;
        call.reject = reject;
      });
    });
  });
  return call;
};

const getStopButton = ({ deps }) =>
  deps.appService.showProgressDialog.mock.calls[0][0].cancel;

const getStepLabels = ({ deps }) =>
  deps.appService.showProgressDialog.mock.calls[0][0].steps.map(
    ({ label }) => label,
  );

describe("the macOS export's signing choice", () => {
  it("exports without Apple by default, and never checks Xcode", async () => {
    const page = createDeps();
    await open(page);
    expect(page.form.getValues()).toEqual({
      version: "1.2.3",
      buildNumber: "",
      signing: "unnotarized",
    });
    expect(page.form.getField("teamId")).toBeUndefined();
    expect(page.form.getTexts()).toEqual([COPY.macosNotNotarizedNotice]);

    await submit(page);
    const { projectService } = page.deps;
    expect(projectService.createMacosApplicationToPath).toHaveBeenCalledTimes(
      1,
    );
    expect(
      projectService.getMacosNotarizationRequirements,
    ).not.toHaveBeenCalled();
    expect(
      projectService.exportNotarizedMacosApplication,
    ).not.toHaveBeenCalled();
    expect(projectService.updateCurrentPlatformDetails).not.toHaveBeenCalled();
  });

  it("closes open dialogs when choosing where to save is cancelled", async () => {
    for (const signing of ["unnotarized", "notarized"]) {
      const page = createDeps();
      page.deps.projectService.promptMacosApplicationPath.mockResolvedValue(
        null,
      );
      await open(page);
      await chooseSigning(page, signing);
      await submit(page);
      expect(page.deps.appService.closeAll).toHaveBeenCalledTimes(1);
      expect(page.deps.appService.showProgressDialog).not.toHaveBeenCalled();
    }
  });

  it("waits for the Xcode check before it can export", async () => {
    const page = createDeps();
    await open(page);
    const check = hold(
      page.deps.projectService.getMacosNotarizationRequirements,
    );
    const choosing = chooseSigning(page, "notarized");
    await check.started;
    expect(page.form.getTexts()).toEqual([
      COPY.macosNotarizedNotice,
      COPY.macosCheckingXcode,
    ]);
    await submit(page);
    expect(page.deps.appService.showToast).toHaveBeenCalledWith({
      message: COPY.macosCheckingXcode,
    });
    expect(
      page.deps.projectService.promptMacosApplicationPath,
    ).not.toHaveBeenCalled();

    check.resolve({ xcode: READY, teams: TEAMS });
    await choosing;
    expect(page.form.getTexts()).toEqual([COPY.macosNotarizedNotice]);
    expect(page.form.getField("teamId").options).toEqual([
      { value: "COMPANY123", label: "Studio One (COMPANY123)" },
      { value: "STUDIO4567", label: "Studio Two (STUDIO4567)" },
    ]);
    expect(page.form.getValues().teamId).toBe("COMPANY123");
  });

  it("selects the team used last, again after switching back and forth", async () => {
    const page = createDeps({ teamId: "STUDIO4567" });
    await open(page);
    await chooseSigning(page, "notarized");
    expect(page.form.getValues().teamId).toBe("STUDIO4567");
    await chooseSigning(page, "unnotarized");
    expect(page.form.getValues()).not.toHaveProperty("teamId");
    await chooseSigning(page, "notarized");
    expect(page.form.getValues().teamId).toBe("STUDIO4567");
    const { getMacosNotarizationRequirements } = page.deps.projectService;
    expect(getMacosNotarizationRequirements).toHaveBeenCalledTimes(1);

    // Xcode may have changed by the next export.
    handleExportConfirmationClose(page.deps);
    await open(page);
    expect(page.form.getValues().signing).toBe("unnotarized");
    await chooseSigning(page, "notarized");
    expect(getMacosNotarizationRequirements).toHaveBeenCalledTimes(2);
  });

  it("selects the team when Notarized is chosen again during the check", async () => {
    const page = createDeps();
    await open(page);
    const check = hold(
      page.deps.projectService.getMacosNotarizationRequirements,
    );
    const choosing = chooseSigning(page, "notarized");
    await check.started;
    await chooseSigning(page, "unnotarized");
    await chooseSigning(page, "notarized");
    check.resolve({ xcode: READY, teams: TEAMS });
    await choosing;
    expect(page.form.getValues().teamId).toBe("COMPANY123");
    expect(
      page.deps.projectService.getMacosNotarizationRequirements,
    ).toHaveBeenCalledTimes(1);
  });

  it("takes a typed team ID when Xcode lists no teams", async () => {
    const page = createDeps({ requirements: { xcode: READY, teams: [] } });
    await open(page);
    await chooseSigning(page, "notarized");
    expect(page.form.getField("teamId").type).toBe("input-text");

    for (const [teamId, message] of [
      ["", COPY.iosTeamRequired],
      ["ABC", COPY.iosTeamIdInvalid],
    ]) {
      await submit(page, { teamId });
      expect(page.deps.appService.showAlert).toHaveBeenLastCalledWith({
        message,
        title: COPY.warningTitle,
      });
    }
    await submit(page, { teamId: " abcde12345 " });
    const { exportNotarizedMacosApplication } = page.deps.projectService;
    expect(exportNotarizedMacosApplication).toHaveBeenCalledTimes(1);
    expect(exportNotarizedMacosApplication.mock.calls[0][3].teamId).toBe(
      "ABCDE12345",
    );
  });

  it.each([
    ["needsSetup", COPY.iosXcodeSetupMessage],
    ["unsupportedHost", COPY.macosNotarizationHostUnsupported],
    ["unknownStatus", COPY.macosXcodeNotReady],
  ])("goes back when Xcode is not ready: %s", async (status, message) => {
    const page = createDeps({ requirements: { xcode: { status }, teams: [] } });
    await open(page);
    await chooseSigning(page, "notarized");
    expect(page.deps.appService.showAlert).toHaveBeenCalledWith({
      message,
      title: COPY.iosXcodeRequiredTitle,
    });
    expect(page.form.getValues().signing).toBe("unnotarized");

    // Choosing it again checks again, as Xcode may be ready by then.
    await chooseSigning(page, "notarized");
    expect(
      page.deps.projectService.getMacosNotarizationRequirements,
    ).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "notInstalled",
      "Notarizing uses Xcode to sign the app. Install Xcode 26.0 or later",
    ],
    ["outdated", "Notarizing needs Xcode 26.0 or later, and this Mac has"],
  ])("offers to get Xcode: %s", async (status, message) => {
    const page = createDeps({
      requirements: {
        xcode: { status, version: "16.4", minimumVersion: "26.0" },
        teams: [],
      },
    });
    page.deps.appService.showDialog.mockResolvedValue(true);
    await open(page);
    await chooseSigning(page, "notarized");
    expect(page.deps.appService.showDialog).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining(message) }),
    );
    expect(page.deps.appService.openUrl).toHaveBeenCalledExactlyOnceWith(
      "https://apps.apple.com/app/xcode/id497799835",
    );
    expect(page.form.getValues().signing).toBe("unnotarized");
  });

  it("goes back and shows the details when the check fails", async () => {
    const page = createDeps();
    page.deps.projectService.getMacosNotarizationRequirements.mockRejectedValue(
      new Error("no answer"),
    );
    await open(page);
    await chooseSigning(page, "notarized");
    const { message } = page.deps.appService.showAlert.mock.calls[0][0];
    expect(message).toContain(COPY.iosRequirementsFailed);
    expect(message).toContain("no answer");
    expect(page.form.getValues().signing).toBe("unnotarized");
  });

  it.each([
    ["the dialog is closed", ({ deps }) => handleExportConfirmationClose(deps)],
    ["Not Notarized is chosen", (page) => chooseSigning(page, "unnotarized")],
  ])("ignores the check when %s meanwhile", async (_name, leave) => {
    const page = createDeps();
    await open(page);
    const check = hold(
      page.deps.projectService.getMacosNotarizationRequirements,
    );
    const choosing = chooseSigning(page, "notarized");
    await check.started;
    await leave(page);
    page.form.element.setValues.mockClear();
    check.resolve({ xcode: { status: "needsSetup" }, teams: [] });
    await choosing;
    expect(page.deps.appService.showAlert).not.toHaveBeenCalled();
    expect(page.form.element.setValues).not.toHaveBeenCalled();
  });
});

describe("a notarized macOS export", () => {
  const openNotarized = async (options) => {
    const page = createDeps(options);
    await open(page);
    await chooseSigning(page, "notarized");
    return page;
  };

  it("saves the approved game and remembers its team", async () => {
    const page = await openNotarized();
    await submit(page);
    const { appService, projectService } = page.deps;
    const [, , outputPath, metadata] =
      projectService.exportNotarizedMacosApplication.mock.calls[0];
    expect(outputPath).toBe(OUTPUT_PATH);
    expect(metadata).toEqual({
      projectId: "project-1",
      versionId: "version-1",
      title: "Project One",
      shortVersion: "1.2.3",
      bundleVersion: "7",
      applicationIdentifier: "com.example.project-one",
      iconFileId: "icon-1",
      teamId: "COMPANY123",
    });
    expect(getStepLabels(page)).toEqual([
      COPY.iosPrepareProjectStep,
      COPY.iosPackGameStep,
      COPY.iosBuildAppStep,
      COPY.macosSubmitAppStep,
      COPY.macosWaitForAppleStep,
      COPY.macosSaveAppStep,
    ]);
    expect(page.progressDialog.close).toHaveBeenCalledTimes(1);
    expect(appService.showAlert).toHaveBeenCalledWith({
      message: `Notarized macOS app exported.\nSaved to: ${OUTPUT_PATH}`,
      title: COPY.exportCompletedTitle,
    });
    expect(projectService.updateCurrentPlatformDetails).toHaveBeenCalledWith(
      "macos",
      { teamId: "COMPANY123" },
    );
    expect(projectService.createMacosApplicationToPath).not.toHaveBeenCalled();
  });

  it("doesn't save the team again when it is the same", async () => {
    const page = await openNotarized({ teamId: "STUDIO4567" });
    await submit(page);
    expect(
      page.deps.projectService.updateCurrentPlatformDetails,
    ).not.toHaveBeenCalled();
  });

  it("can be cancelled until Apple has the game, then finished later", async () => {
    const page = await openNotarized();
    const { appService, projectService } = page.deps;
    const run = hold(projectService.exportNotarizedMacosApplication);
    const submitting = submit(page);
    await run.started;
    const { onProgress } = run.args[4];
    const stop = getStopButton(page);
    expect(stop.label).toBe(COPY.cancelButton);

    onProgress({ phase: "submitApplication", current: 0, total: 0 });
    expect(page.progressDialog.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ cancel: expect.anything() }),
    );
    onProgress({ phase: "waitNotarization", current: 0, total: 0 });
    expect(page.progressDialog.update).toHaveBeenCalledWith({
      cancel: { label: COPY.macosFinishLaterButton, disabled: false },
    });

    await stop.onCancel();
    await stop.onCancel();
    expect(projectService.cancelMacosNotarization).toHaveBeenCalledTimes(1);
    expect(page.progressDialog.update).toHaveBeenLastCalledWith({
      cancel: { label: COPY.macosFinishLaterButton, disabled: true },
    });
    expect(page.store.selectViewData().pendingMacosNotarizationId).toBe(
      undefined,
    );

    projectService.listMacosNotarizations.mockResolvedValue([PENDING]);
    run.resolve({ status: "pending", id: PENDING.id });
    await submitting;
    expect(appService.showAlert).toHaveBeenCalledWith({
      message: COPY.macosNotarizationPendingMessage,
      title: COPY.macosNotarizationPendingTitle,
    });
    expect(COPY.macosNotarizationPendingMessage).toContain(
      COPY.macosFinishExportButton,
    );
    expect(projectService.listMacosNotarizations).toHaveBeenCalledWith(
      "project-1",
    );
    expect(page.store.selectViewData().pendingMacosNotarizationId).toBe(
      PENDING.id,
    );
    expect(projectService.updateCurrentPlatformDetails).toHaveBeenCalledWith(
      "macos",
      { teamId: "COMPANY123" },
    );
  });

  it("reports a cancelled export without an error", async () => {
    const page = await openNotarized();
    const { appService, projectService } = page.deps;
    const run = hold(projectService.exportNotarizedMacosApplication);
    const submitting = submit(page);
    await run.started;
    await getStopButton(page).onCancel();
    expect(page.progressDialog.update).toHaveBeenLastCalledWith({
      cancel: { label: COPY.iosExportCancellingButton, disabled: true },
    });
    run.reject({ code: "cancelled", message: "Cancelled.", pending: false });
    await submitting;
    expect(appService.showToast).toHaveBeenCalledWith({
      message: COPY.macosNotarizedExportCancelled,
    });
    expect(appService.showAlert).not.toHaveBeenCalled();
    expect(projectService.updateCurrentPlatformDetails).not.toHaveBeenCalled();
  });

  it("never starts the exporter when cancelled while preparing", async () => {
    const page = await openNotarized();
    const { projectService } = page.deps;
    const preparing = hold(projectService.loadRepositoryState);
    const submitting = submit(page);
    await preparing.started;
    await getStopButton(page).onCancel();
    preparing.resolve(structuredClone(initialProjectData));
    await submitting;
    expect(
      projectService.exportNotarizedMacosApplication,
    ).not.toHaveBeenCalled();
    expect(page.deps.appService.showToast).toHaveBeenCalledWith({
      message: COPY.macosNotarizedExportCancelled,
    });
  });

  it("lets the creator try again when stopping fails", async () => {
    const page = await openNotarized();
    const { projectService } = page.deps;
    const run = hold(projectService.exportNotarizedMacosApplication);
    const submitting = submit(page);
    await run.started;
    projectService.cancelMacosNotarization.mockRejectedValueOnce(
      new Error("no answer"),
    );
    const stop = getStopButton(page);
    await stop.onCancel();
    expect(page.deps.appService.showToast).toHaveBeenCalledWith({
      message: COPY.macosNotarizedExportCancelFailed,
    });
    expect(page.progressDialog.update).toHaveBeenLastCalledWith({
      cancel: { label: COPY.cancelButton, disabled: false },
    });
    await stop.onCancel();
    expect(projectService.cancelMacosNotarization).toHaveBeenCalledTimes(2);
    run.resolve({ status: "completed", outputPath: OUTPUT_PATH });
    await submitting;
  });

  it.each([
    ["team-cannot-notarize", false, "macosTeamCannotNotarize"],
    ["notarization-rejected", false, "macosNotarizationRejected"],
    ["status-unavailable", true, "macosStatusUnavailable"],
    ["not-enough-space", false, "macosExportNotEnoughSpace"],
    ["something-new", true, "macosNotarizedExportFailed"],
  ])("explains a failure: %s", async (code, pending, key) => {
    const page = await openNotarized();
    const { appService, projectService } = page.deps;
    projectService.exportNotarizedMacosApplication.mockRejectedValue({
      code,
      message: "Line 1\nLine 2",
      pending,
    });
    await submit(page);
    const { message, title } = appService.showAlert.mock.calls[0][0];
    expect(title).toBe(COPY.errorTitle);
    expect(message.startsWith(COPY[key])).toBe(true);
    expect(message).toContain("Line 1\nLine 2");
    // When Apple has the game, say how to go on, and remember the team.
    expect(message.includes(COPY.macosNotarizationKeptNotice)).toBe(pending);
    expect(
      projectService.updateCurrentPlatformDetails.mock.calls.length > 0,
    ).toBe(pending);
  });
});

describe("finishing a notarized macOS export", () => {
  const createPending = () => {
    const page = createDeps();
    page.store.setPendingMacosNotarizations({ notarizations: [PENDING] });
    page.deps.projectService.listMacosNotarizations.mockResolvedValue([]);
    return page;
  };

  it("is offered for the version that Apple has", () => {
    const { store } = createPending();
    expect(store.selectViewData()).toMatchObject({
      pendingMacosNotarizationId: PENDING.id,
      finishMacosExportButton: COPY.macosFinishExportButton,
    });
    store.setSelectedItemId({ itemId: "version-2" });
    expect(store.selectViewData().pendingMacosNotarizationId).toBe(undefined);
  });

  it("asks where to save the game, then waits for Apple", async () => {
    const page = createPending();
    const { appService, projectService } = page.deps;
    await finish(page);
    expect(projectService.promptMacosApplicationPath).toHaveBeenCalledWith(
      "Project One_1.2.3",
      expect.any(Object),
    );
    expect(projectService.finishMacosNotarization).toHaveBeenCalledWith(
      { id: PENDING.id, outputPath: OUTPUT_PATH },
      { onProgress: expect.any(Function) },
    );
    expect(getStepLabels(page)).toEqual([
      COPY.macosWaitForAppleStep,
      COPY.macosSaveAppStep,
    ]);
    expect(getStopButton(page).label).toBe(COPY.macosFinishLaterButton);
    expect(appService.showAlert).toHaveBeenCalledWith({
      message: `Notarized macOS app exported.\nSaved to: ${OUTPUT_PATH}`,
      title: COPY.exportCompletedTitle,
    });
    expect(page.store.selectViewData().pendingMacosNotarizationId).toBe(
      undefined,
    );
  });

  it("does nothing when choosing where to save is cancelled", async () => {
    const page = createPending();
    page.deps.projectService.promptMacosApplicationPath.mockResolvedValue(null);
    await finish(page);
    expect(
      page.deps.projectService.finishMacosNotarization,
    ).not.toHaveBeenCalled();
    expect(page.deps.appService.showProgressDialog).not.toHaveBeenCalled();
  });

  // The exporter forgets requests made before it starts, so starting it
  // anyway would wait for Apple with the button disabled.
  it("never starts waiting when Finish Later is chosen right away", async () => {
    const page = createPending();
    const { appService, projectService } = page.deps;
    const painting = hold(page.progressDialog.waitForPaint);
    const finishing = finish(page);
    await painting.started;
    await getStopButton(page).onCancel();
    painting.resolve();
    await finishing;
    expect(projectService.finishMacosNotarization).not.toHaveBeenCalled();
    expect(appService.showAlert).toHaveBeenCalledWith({
      message: COPY.macosNotarizationPendingMessage,
      title: COPY.macosNotarizationPendingTitle,
    });
  });
});
