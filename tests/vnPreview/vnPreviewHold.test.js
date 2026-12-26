import { produce } from "immer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vnPreviewStore from "../../src/components/vnPreview/vnPreview.store.js";
import {
  handleAfterMount,
  handlePreviewSurfaceClick,
  handlePreviewSurfaceKeyDown,
} from "../../src/components/vnPreview/vnPreview.handlers.js";
import { cancelPreviewStartup } from "../../src/components/vnPreview/support/vnPreviewStartup.js";
import { EN_I18N, JA_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

const toCollection = (items) => ({
  items: Object.fromEntries(items.map((item) => [item.id, item])),
  tree: items.map(({ id }) => ({ id })),
});

const createProject = (lineActions) => ({
  project: { resolution: { width: 1920, height: 1080 } },
  story: { initialSceneId: "scene-1" },
  controls: toCollection([
    {
      id: "control-1",
      type: "control",
      name: "Control One",
      elements: toCollection([
        {
          id: "area",
          type: "rect",
          click: { payload: { actions: { nextLine: {} } } },
        },
      ]),
    },
  ]),
  layouts: toCollection([]),
  scenes: toCollection([
    {
      id: "scene-1",
      type: "scene",
      name: "Scene One",
      sections: toCollection([
        {
          id: "section-1",
          name: "Section One",
          lines: toCollection(
            lineActions.map((actions, index) => ({
              id: `line-${index + 1}`,
              actions,
            })),
          ),
        },
      ]),
    },
  ]),
});

const mountedStores = [];

// The preview on its real store and project data. The test plays the engine:
// it reports the states the engine draws and the actions the player starts.
const mountPreview = async ({ lines = [{}, {}], i18n = EN_I18N } = {}) => {
  let state = vnPreviewStore.createInitialState();
  const props = { sceneId: "scene-1", sectionId: "section-1" };
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return vnPreviewStore[name]({ state, props, i18n }, payload);
        }
        state = produce(state, (draft) => {
          vnPreviewStore[name]({ state: draft }, payload);
        });
      },
    },
  );
  mountedStores.push(store);
  const project = createProject(lines);
  let graphicsOptions;
  let engineOptions;
  const deps = {
    store,
    props,
    i18n,
    render: vi.fn(),
    dispatchEvent: vi.fn(),
    refs: { canvas: {} },
    appService: { showAlert: vi.fn() },
    projectService: {
      ensureRepository: async () => ({ getContextState: async () => project }),
      getRepositoryState: () => project,
    },
    graphicsService: {
      init: async (options) => {
        graphicsOptions = options;
      },
      initRouteEngine: (_projectData, options) => {
        engineOptions = options;
      },
      loadAssets: async () => {},
      setEnginePlaybackHeld: vi.fn(),
    },
  };
  const mounted = handleAfterMount(deps);
  await vi.advanceTimersByTimeAsync(1000);
  await mounted;
  expect(deps.appService.showAlert).not.toHaveBeenCalled();

  const surface = {};
  const waitForNotice = () => vi.advanceTimersByTimeAsync(200);
  const viewData = () => vnPreviewStore.selectViewData({ state, props, i18n });
  return {
    deps,
    draw: (lineId, global = {}) =>
      engineOptions.onRenderState({
        systemState: {
          global,
          contexts: [
            {
              currentPointerMode: "read",
              pointers: { read: { sectionId: "section-1", lineId } },
            },
          ],
        },
      }),
    interact: (actions) => graphicsOptions.beforeHandleActions(actions, {}),
    press: async () => {
      handlePreviewSurfaceClick(deps);
      await waitForNotice();
    },
    pressKey: async (key, target = surface) => {
      handlePreviewSurfaceKeyDown(deps, {
        _event: { key, target, currentTarget: surface },
      });
      await waitForNotice();
    },
    notice: () => viewData().holdNotice,
    isNoticeRendered: () =>
      viewElements(
        renderViewTree(
          "src/components/vnPreview/vnPreview.view.yaml",
          viewData(),
        ),
      ).some((element) => element.data?.attrs?.id === "holdNotice"),
  };
};

const CONTROL_NOTICE =
  "The story can't continue here because this line has no Control that goes to the next line. Close the preview to add one.";
const INPUT_NOTICE =
  "The story can't continue here because no line follows this Input. Close the preview to add one.";
const control = { resourceId: "control-1", resourceType: "control" };

describe("vnPreview: a line the player can't get past", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback) =>
      setTimeout(callback, 16),
    );
    vi.stubGlobal(
      "CustomEvent",
      class CustomEvent {
        constructor(type) {
          this.type = type;
        }
      },
    );
  });

  afterEach(() => {
    mountedStores.splice(0).forEach(cancelPreviewStartup);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("says why pressing the scene does nothing, until the line changes", async () => {
    const preview = await mountPreview({ lines: [{}, {}, {}] });
    preview.draw("line-1");
    expect(preview.isNoticeRendered()).toBe(false);

    preview.deps.render.mockClear();
    await preview.press();
    expect(preview.notice()).toBe(CONTROL_NOTICE);
    expect(preview.isNoticeRendered()).toBe(true);
    expect(preview.deps.render).toHaveBeenCalled();

    preview.draw("line-1");
    expect(preview.notice()).toBe(CONTROL_NOTICE);
    preview.deps.render.mockClear();
    preview.draw("line-2");
    expect(preview.notice()).toBeUndefined();
    expect(preview.deps.render).toHaveBeenCalled();
  });

  it("says so for Enter too, but not for other keys or Enter on a button", async () => {
    const preview = await mountPreview();
    preview.draw("line-1");
    await preview.pressKey("a");
    await preview.pressKey("Enter", { id: "rotatePreviewButton" });
    expect(preview.notice()).toBeUndefined();
    await preview.pressKey("Enter");
    expect(preview.notice()).toBe(CONTROL_NOTICE);
  });

  it("stays quiet when the press ran something, such as a dialogue button", async () => {
    const preview = await mountPreview();
    preview.draw("line-1");
    handlePreviewSurfaceClick(preview.deps);
    await preview.interact({ toggleAutoMode: {} });
    await vi.advanceTimersByTimeAsync(200);
    expect(preview.notice()).toBeUndefined();
  });

  it("goes away when Auto mode takes over", async () => {
    const preview = await mountPreview();
    preview.draw("line-1");
    await preview.press();
    expect(preview.notice()).toBe(CONTROL_NOTICE);
    preview.draw("line-1", { autoMode: true });
    expect(preview.notice()).toBeUndefined();
  });

  it("does nothing once the preview was closed", async () => {
    const preview = await mountPreview();
    preview.draw("line-1");
    handlePreviewSurfaceClick(preview.deps);
    cancelPreviewStartup(preview.deps.store);
    preview.deps.render.mockClear();
    await vi.advanceTimersByTimeAsync(200);
    expect(preview.deps.render).not.toHaveBeenCalled();
  });

  it.each([
    ["the line has a Control", { lines: [{ control }, {}] }],
    ["the line is the section's last", { lines: [{}] }],
    ["the line has a choice", { lines: [{ choice: { resourceId: "c" } }, {}] }],
    ["Auto mode is on", { global: { autoMode: true } }],
    ["Skip is on", { global: { skipMode: true } }],
    ["a menu is open", { global: { overlayStack: [{ resourceId: "menu" }] } }],
    ["a dialog is open", { global: { confirmDialog: { resourceId: "ask" } } }],
    [
      "the lines advance by themselves",
      { global: { nextLineConfig: { auto: { enabled: true } } } },
    ],
    [
      "manual advance is turned off",
      { global: { nextLineConfig: { manual: { enabled: false } } } },
    ],
  ])("stays quiet when %s", async (_name, { lines, global }) => {
    const preview = await mountPreview({ lines });
    preview.draw("line-1", global);
    await preview.press();
    expect(preview.notice()).toBeUndefined();
  });

  describe("an Input", () => {
    const form = { id: "form-1", resourceId: "input", fields: {} };
    const formKey = "section-1:line-2:form-1";
    const submit = { submitForm: { formKey, actions: { nextLine: {} } } };

    it("on the last line is explained once it is submitted", async () => {
      const preview = await mountPreview({ lines: [{ control }, { form }] });
      preview.draw("line-2", { formDrafts: { [formKey]: { values: {} } } });
      expect(preview.notice()).toBeUndefined();

      await preview.interact(submit);
      preview.draw("line-2", { formDrafts: {} });
      expect(preview.notice()).toBe(INPUT_NOTICE);
    });

    it("stays quiet when the engine refuses what was typed", async () => {
      const preview = await mountPreview({ lines: [{ control }, { form }] });
      preview.draw("line-2");
      await preview.interact(submit);
      preview.draw("line-2", {
        formDrafts: { [formKey]: { errors: { name: "required" } } },
      });
      // Leaving the Input later is not a submission.
      preview.draw("line-2", { formDrafts: {} });
      expect(preview.notice()).toBeUndefined();
    });

    it("stays quiet when a line follows", async () => {
      const preview = await mountPreview({
        lines: [{ control }, { form }, {}],
      });
      preview.draw("line-2");
      await preview.interact(submit);
      preview.draw("line-3");
      expect(preview.notice()).toBeUndefined();
    });
  });

  it("is translated", async () => {
    const preview = await mountPreview({ i18n: JA_I18N });
    preview.draw("line-1");
    await preview.press();
    expect(preview.notice()).toBe(JA_I18N.vnPreview.noControlNotice);
  });
});
