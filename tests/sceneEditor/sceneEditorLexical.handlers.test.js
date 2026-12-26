import { afterEach, describe, expect, it, vi } from "vitest";
import { Subject } from "rxjs";
import { applyBackgroundTransformResizeChange } from "../../src/internal/ui/sceneEditor/backgroundTransformEditor.js";
import { selectSceneEditorCopy } from "../../src/internal/ui/sceneEditor/sceneEditorCopy.js";
import {
  handleActionsDialogClose,
  handleActionTransformCustomize,
  handleAddActionsButtonClick,
  handleBackgroundTransformCustomize,
  handleBackgroundTransformEditorCancel,
  handleBackgroundTransformEditorCanvasResize,
  handleBackgroundTransformEditorChange,
  handleBackgroundTransformEditorCloseClick,
  handleBackgroundTransformEditorDragCancel,
  handleBackgroundTransformEditorPreview,
  handleBackgroundTransformEditorPreviewCancel,
  handleCommandLineSubmit,
  handleDownloadCanvasClick,
  handleDropdownMenuClickItem,
  handleEditorBlur,
  handleEditorDataChanged,
  handleBackClick,
  handleMobileKeyboardStateChange,
  handleNewLine,
  handlePreviewClick,
  handleSectionMoveSceneFormActionClick,
  handleSectionsEmptySpaceContextMenu,
  handleSelectedLineChanged,
  handleSystemActionsActionDelete,
  handleSystemActionsDialogOpen,
  handleTemporaryPresentationStateChange,
  prepareSceneEditorNavigation,
  scrollEntrySelectionIntoView,
  syncSceneEditorRoutePayload,
} from "../../src/pages/sceneEditorLexical/sceneEditorLexical.handlers.js";
import * as storeModule from "../../src/pages/sceneEditorLexical/sceneEditorLexical.store.js";
import {
  handleActionItemRightClick as handleSystemActionsItemRightClick,
  handleDropdownMenuClickItem as handleSystemActionsDropdownMenuClickItem,
} from "../../src/components/systemActions/systemActions.handlers.js";
import {
  createInitialState as createSystemActionsState,
  hideDropdownMenu as hideSystemActionsDropdownMenu,
  selectDropdownMenuActionType as selectSystemActionsDropdownMenuActionType,
  showDropdownMenu as showSystemActionsDropdownMenu,
} from "../../src/components/systemActions/systemActions.store.js";
import {
  EN_I18N,
  ES_I18N,
  FR_I18N,
  ID_I18N,
  IT_I18N,
  JA_I18N,
  PL_I18N,
  PT_I18N,
  RU_I18N,
  TH_I18N,
  UK_I18N,
  VI_I18N,
  ZH_HANS_I18N,
} from "../support/i18n.js";
import { createRetainedEditHistoryService } from "../../src/deps/services/shared/retainedEditHistoryService.js";
import { mountSceneEditorSubscriptions } from "../../src/internal/ui/sceneEditor/runtime.js";

// The real store module's selectors and actions, bound to a plain state.
const bindStore = (state) =>
  Object.fromEntries(
    Object.entries(storeModule)
      .filter(([, value]) => typeof value === "function")
      .map(([name, fn]) => [
        name,
        (payload) => fn({ state, i18n: EN_I18N }, payload),
      ]),
  );

// The page's undo history calls, for tests about other behavior. Line
// action commands read their line from the scene, by its id.
const editHistoryStore = ({ line } = {}) => ({
  selectScene: vi.fn(() =>
    line ? { sections: [{ id: "section-1", lines: [line] }] } : undefined,
  ),
  selectSelectedLineId: vi.fn(() => line?.id),
  selectPendingDraftSections: vi.fn(() => []),
  selectDraftSectionBySectionId: vi.fn(() => undefined),
  selectCommittedScene: vi.fn(() => undefined),
  selectLineEditBaselines: vi.fn(() => ({})),
  recordLineEdit: vi.fn(),
  setLineCommandRunning: vi.fn(),
  setEditHistoryBaselines: vi.fn(),
});

describe("sceneEditorLexical.handlers mobile keyboard state", () => {
  it("reports normalized keyboard visibility to the app shell", () => {
    const keyboardState = {
      isVisible: true,
      bottom: 0,
      keyboardInset: 255,
      visualOffsetTop: 0,
      pageTop: 0,
      visualHeight: 567,
      layoutHeight: 567,
    };
    const deps = {
      store: {
        setMobileKeyboardState: vi.fn(),
        selectMobileKeyboardState: vi.fn(() => keyboardState),
      },
      render: vi.fn(),
      dispatchEvent: vi.fn(),
    };

    handleMobileKeyboardStateChange(deps, {
      _event: {
        detail: keyboardState,
      },
    });

    expect(deps.store.setMobileKeyboardState).toHaveBeenCalledWith(
      keyboardState,
    );
    expect(deps.render).toHaveBeenCalledOnce();
    const [event] = deps.dispatchEvent.mock.calls[0];
    expect(event.type).toBe("mobile-keyboard-state-change");
    expect(event.detail).toEqual(keyboardState);
  });
});

describe("sceneEditorLexical.handlers navigation preparation", () => {
  it("awaits the current text-stats cache before leaving the editor", async () => {
    let finishCache;
    const cacheSceneTextStats = vi.fn(
      () =>
        new Promise((resolve) => {
          finishCache = resolve;
        }),
    );
    const deps = {
      store: {
        selectSceneId: vi.fn(() => "scene-1"),
        selectSelectedSectionId: vi.fn(() => undefined),
        selectDraftSaveTimerId: vi.fn(() => undefined),
        selectPendingDraftSections: vi.fn(() => []),
        selectDraftSection: vi.fn(() => undefined),
        setDraftSavePendingSinceAt: vi.fn(),
        selectSceneTextStatsRefreshHandle: vi.fn(() => undefined),
        refreshSceneTextStats: vi.fn(),
        selectShouldReadOtherScenes: () => false,
        selectSceneTextStats: vi.fn(() => ({
          lineCount: 3,
          wordCount: 12,
          characterCount: 48,
        })),
        selectProjectLanguage: vi.fn(() => "en"),
      },
      projectService: {
        cacheSceneTextStats,
      },
      refs: {},
      render: vi.fn(),
    };
    let didComplete = false;

    const preparation = prepareSceneEditorNavigation(deps, {
      path: "/project/scenes",
    });
    preparation.then(() => {
      didComplete = true;
    });
    await vi.waitFor(() => expect(cacheSceneTextStats).toHaveBeenCalledOnce());

    expect(didComplete).toBe(false);
    finishCache();
    await preparation;
    expect(cacheSceneTextStats).toHaveBeenCalledWith({
      sceneId: "scene-1",
      textStats: {
        lineCount: 3,
        wordCount: 12,
        characterCount: 48,
        language: "en",
      },
    });
    expect(didComplete).toBe(true);
  });

  it("does not flush when only the active scene-editor route changes", async () => {
    const deps = {
      store: {
        refreshSceneTextStats: vi.fn(),
      },
      projectService: {
        cacheSceneTextStats: vi.fn(),
        getEnsuredProjectId: vi.fn(() => "project-1"),
      },
    };

    await prepareSceneEditorNavigation(deps, {
      path: "/project/scene-editor",
      payload: { p: "project-1", s: "scene-2" },
    });

    expect(deps.store.refreshSceneTextStats).not.toHaveBeenCalled();
    expect(deps.projectService.cacheSceneTextStats).not.toHaveBeenCalled();
  });

  it("flushes before the scene-editor route switches projects", async () => {
    const deps = {
      store: {
        selectSceneId: vi.fn(() => "scene-1"),
        selectSelectedSectionId: vi.fn(() => undefined),
        selectDraftSaveTimerId: vi.fn(() => undefined),
        selectPendingDraftSections: vi.fn(() => []),
        selectDraftSection: vi.fn(() => undefined),
        setDraftSavePendingSinceAt: vi.fn(),
        selectSceneTextStatsRefreshHandle: vi.fn(() => undefined),
        refreshSceneTextStats: vi.fn(),
        selectShouldReadOtherScenes: () => false,
        selectSceneTextStats: vi.fn(() => ({
          lineCount: 3,
          wordCount: 12,
          characterCount: 48,
        })),
        selectProjectLanguage: vi.fn(() => "en"),
      },
      projectService: {
        cacheSceneTextStats: vi.fn(async () => {}),
        getEnsuredProjectId: vi.fn(() => "project-1"),
      },
      refs: {},
      render: vi.fn(),
    };

    await prepareSceneEditorNavigation(deps, {
      path: "/project/scene-editor",
      payload: { p: "project-2", s: "scene-2" },
    });

    expect(deps.store.selectPendingDraftSections).toHaveBeenCalled();
    expect(deps.projectService.cacheSceneTextStats).toHaveBeenCalledOnce();
  });
});

describe("sceneEditorLexical.handlers back navigation", () => {
  it("preserves the selected local project path", () => {
    const appService = {
      ...createRetainedEditHistoryService(),
      getPayload: vi.fn(() => ({
        p: "project-1",
        lp: "/projects/project-one",
        s: "scene-1",
      })),
      navigate: vi.fn(),
    };

    handleBackClick({ appService });

    expect(appService.navigate).toHaveBeenCalledWith(
      "/project/scenes",
      {
        p: "project-1",
        lp: "/projects/project-one",
        s: "scene-1",
      },
      {
        historyMode: "replace",
      },
    );
  });
});

const installAnimationFrameQueue = () => {
  const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
  const callbacks = [];
  globalThis.requestAnimationFrame = vi.fn((callback) => {
    callbacks.push(callback);
    return callbacks.length;
  });

  return {
    callbacks,
    restore() {
      if (previousRequestAnimationFrame === undefined) {
        delete globalThis.requestAnimationFrame;
      } else {
        globalThis.requestAnimationFrame = previousRequestAnimationFrame;
      }
    },
  };
};

const waitForAsyncHandler = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe("sceneEditorLexical.handlers preview", () => {
  it("blurs mounted line editors before showing fullscreen preview", async () => {
    const calls = [];
    const line = { id: "line-1", actions: {} };
    const draftSection = {
      sceneId: "scene-1",
      sectionId: "section-1",
      lines: [line],
    };
    const linesEditor = {
      dataset: { sectionId: "section-1" },
      getLines: vi.fn(() => [line]),
      getSelectedLineId: vi.fn(() => "line-1"),
      blurEditor: vi.fn(() => calls.push("editor-blur")),
      focusLine: vi.fn(),
    };
    const store = {
      selectSceneId: vi.fn(() => "scene-1"),
      selectSelectedSectionId: vi.fn(() => "section-1"),
      selectSelectedLineId: vi.fn(() => "line-1"),
      selectDraftSaveTimerId: vi.fn(() => undefined),
      clearDraftSaveTimer: vi.fn(),
      selectDraftSectionBySectionId: vi.fn(() => draftSection),
      selectDraftSection: vi.fn(() => draftSection),
      selectPendingDraftSections: vi.fn(() => []),
      setDraftSavePendingSinceAt: vi.fn(),
      setSkipNextEditorBlurDraftFlush: vi.fn(),
      selectIsCanvasUnavailable: () => false,
      selectIsScenePageLoading: () => false,
      showPreviewSceneId: vi.fn(() => calls.push("show-preview")),
      selectScene: vi.fn(() => ({
        sections: [{ id: "section-1", lines: [line] }],
      })),
      setRepositoryState: vi.fn(),
      setDomainState: vi.fn(),
      setRepositoryRevision: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      refs: {
        sectionEditor0: linesEditor,
      },
      appService: {
        ...createRetainedEditHistoryService(),
        blurActiveElement: vi.fn(() => calls.push("app-blur")),
        showAlert: vi.fn(),
      },
      projectService: {
        getRepositoryState: vi.fn(() => ({})),
        getDomainState: vi.fn(() => ({})),
        getRepositoryRevision: vi.fn(() => 1),
      },
      render: vi.fn(),
    };

    handlePreviewClick(deps, {});
    await waitForAsyncHandler();

    expect(linesEditor.blurEditor).toHaveBeenCalledWith({
      lineId: "line-1",
    });
    expect(deps.appService.blurActiveElement).toHaveBeenCalled();
    expect(store.showPreviewSceneId).toHaveBeenCalledWith({
      sceneId: "scene-1",
      sectionId: "section-1",
      lineId: "line-1",
    });
    expect(calls).toEqual(["editor-blur", "app-blur", "show-preview"]);
  });
});

describe("sceneEditorLexical.handlers canvas download", () => {
  it("captures the current canvas and saves it with a generic filename", async () => {
    const imageDataUrl = "data:image/png;base64,aGVsbG8=";
    const canvasRoot = {};
    const calls = [];
    const saveFilePicker = vi.fn(async (_blob, defaultPath) => defaultPath);
    const showToast = vi.fn();
    const deps = {
      i18n: EN_I18N,
      graphicsService: {
        extractBase64: vi.fn(async () => {
          calls.push("capture");
          return imageDataUrl;
        }),
      },
      appService: {
        ...createRetainedEditHistoryService(),
        saveFilePicker,
        showToast,
      },
      refs: {
        previewCanvasHost: {
          getCanvasRoot: vi.fn(() => canvasRoot),
        },
      },
      subject: {
        dispatch: vi.fn((_action, payload) => {
          calls.push("wait");
          payload.completion.resolve();
        }),
      },
      store: { selectIsCanvasUnavailable: () => false },
    };

    await handleDownloadCanvasClick(deps);

    expect(calls).toEqual(["wait", "capture"]);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        flush: true,
        waitOnly: true,
        completion: expect.any(Object),
      },
    );
    expect(deps.graphicsService.extractBase64).toHaveBeenCalledWith();
    expect(deps.refs.previewCanvasHost.getCanvasRoot).toHaveBeenCalledOnce();
    expect(saveFilePicker).toHaveBeenCalledOnce();
    const [blob, defaultPath, options] = saveFilePicker.mock.calls[0];
    expect(blob.type).toBe("image/png");
    expect(await blob.text()).toBe("hello");
    expect(defaultPath).toMatch(/^scene-canvas-\d{8}-\d{6}\.png$/);
    expect(options).toEqual({
      title: "Save canvas image",
      filters: [{ name: "PNG Image", extensions: ["png"] }],
    });
    expect(showToast).toHaveBeenCalledWith({
      message: "Canvas downloaded.",
      status: "success",
    });
  });

  // The canvas subscriptions the scene editor page mounts, with a store whose
  // first read in a canvas render records that a render ran.
  const mountCanvasDownload = () => {
    const calls = [];
    const subject = new Subject();
    subject.dispatch = (action, payload) => {
      subject.next({ action, payload });
    };
    const unmount = mountSceneEditorSubscriptions({
      subject,
      store: {
        selectIsScenePageLoading: () => {
          calls.push("render");
          return true;
        },
      },
    });
    const deps = {
      i18n: EN_I18N,
      graphicsService: {
        extractBase64: vi.fn(async () => {
          calls.push("capture");
          return "data:image/png;base64,aGVsbG8=";
        }),
      },
      appService: {
        ...createRetainedEditHistoryService(),
        saveFilePicker: vi.fn(async (_blob, defaultPath) => defaultPath),
        showToast: vi.fn(),
      },
      refs: {
        previewCanvasHost: {
          getCanvasRoot: () => ({}),
        },
      },
      subject,
      store: { selectIsCanvasUnavailable: () => false },
    };
    return { calls, deps, unmount };
  };

  it("saves the canvas as shown without starting it again from the selected line", async () => {
    // A menu opened by clicking in the canvas is not part of the selected
    // line. Rendering the canvas again before the capture closed it.
    const { calls, deps, unmount } = mountCanvasDownload();

    try {
      await handleDownloadCanvasClick(deps);
    } finally {
      unmount();
    }

    expect(calls).toEqual(["capture"]);
    expect(deps.appService.saveFilePicker).toHaveBeenCalledOnce();
  });

  it("renders an edit still waiting for the canvas before saving it", async () => {
    vi.useFakeTimers();
    const { calls, deps, unmount } = mountCanvasDownload();

    try {
      deps.subject.dispatch("sceneEditor.renderCanvas", {
        debounceMs: 100,
        skipRender: true,
      });
      await handleDownloadCanvasClick(deps);
      await vi.advanceTimersByTimeAsync(100);
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }

    expect(calls).toEqual(["render", "capture"]);
  });

  it("shows user-facing feedback when the current canvas cannot be captured", async () => {
    const showToast = vi.fn();
    const deps = {
      i18n: EN_I18N,
      graphicsService: {
        extractBase64: vi.fn(async () => undefined),
      },
      appService: {
        ...createRetainedEditHistoryService(),
        saveFilePicker: vi.fn(),
        showToast,
      },
      refs: {
        previewCanvasHost: {
          getCanvasRoot: vi.fn(() => undefined),
        },
      },
      subject: {
        dispatch: vi.fn((_action, payload) => {
          payload.completion.resolve();
        }),
      },
      store: { selectIsCanvasUnavailable: () => false },
    };

    await handleDownloadCanvasClick(deps);

    expect(deps.appService.saveFilePicker).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith({
      title: "Error",
      message: "Failed to download canvas.",
      status: "error",
    });
  });
});

describe("sceneEditorLexical.handlers editor changes", () => {
  it("keeps canvas playback running while refreshing typed text", async () => {
    vi.useFakeTimers();

    try {
      const state = {
        draftSection: {
          sceneId: "scene-1",
          sectionId: "section-1",
          baseRevision: 1,
          dirty: true,
          isComposing: false,
          lastSource: "text",
          lines: [
            {
              id: "line-1",
              sectionId: "section-1",
              actions: {},
            },
          ],
        },
        draftSavePendingSinceAt: 0,
        draftSaveTimerId: undefined,
        selectedLineId: "line-1",
      };
      const store = {
        ...editHistoryStore(),
        selectShouldReadOtherScenes: () => false,
        selectIsSectionsOverviewOpen: vi.fn(() => false),
        selectDraftSection: vi.fn(() => state.draftSection),
        selectDraftSectionBySectionId: vi.fn(() => state.draftSection),
        selectSceneId: vi.fn(() => "scene-1"),
        selectSelectedSectionId: vi.fn(() => "section-1"),
        selectSelectedLineId: vi.fn(() => state.selectedLineId),
        selectRepositoryRevision: vi.fn(() => 1),
        setDraftSection: vi.fn(({ draftSection }) => {
          state.draftSection = draftSection;
        }),
        setSelectedLineId: vi.fn(({ selectedLineId }) => {
          state.selectedLineId = selectedLineId;
        }),
        selectSceneTextStatsRefreshHandle: vi.fn(() => undefined),
        setSceneTextStatsRefreshHandle: vi.fn(),
        selectDraftSaveTimerId: vi.fn(() => state.draftSaveTimerId),
        clearDraftSaveTimer: vi.fn(() => {
          state.draftSaveTimerId = undefined;
        }),
        selectPendingDraftSections: vi.fn(() => [state.draftSection]),
        selectDraftSavePendingSinceAt: vi.fn(
          () => state.draftSavePendingSinceAt,
        ),
        setDraftSavePendingSinceAt: vi.fn(({ timestamp }) => {
          state.draftSavePendingSinceAt = timestamp;
        }),
        selectLastDraftFlushStartedAt: vi.fn(() => 0),
        setDraftSaveTimerId: vi.fn(({ timerId }) => {
          state.draftSaveTimerId = timerId;
        }),
      };
      const deps = {
        store,
        refs: {},
        render: vi.fn(),
        subject: {
          dispatch: vi.fn(),
        },
      };
      const nextLines = [
        {
          id: "line-1",
          sectionId: "section-1",
          actions: {
            dialogue: {
              content: {
                root: {
                  children: [],
                },
              },
            },
          },
        },
      ];

      await handleEditorDataChanged(deps, {
        _event: {
          currentTarget: {
            dataset: {
              sectionId: "section-1",
            },
          },
          detail: {
            lines: nextLines,
            reason: "text",
            selectedLineId: "line-1",
          },
        },
      });

      expect(deps.subject.dispatch).toHaveBeenCalledWith(
        "sceneEditor.renderCanvas",
        {
          debounceMs: 100,
          preserveAnimationPlayback: true,
          skipAnimations: true,
          skipRender: true,
          syncPresentationState: true,
        },
      );
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});

describe("sceneEditorLexical.handlers route payload sync", () => {
  it("switches scene state when the mounted editor receives a new scene route payload", async () => {
    const scenes = {
      "scene-1": {
        id: "scene-1",
        sections: [
          {
            id: "old-section",
            lines: [{ id: "old-line", actions: {} }],
          },
        ],
      },
      "scene-2": {
        id: "scene-2",
        sections: [
          {
            id: "new-section",
            initialLineId: "new-entry-line",
            lines: [
              { id: "new-line", actions: {} },
              { id: "new-entry-line", actions: {} },
            ],
          },
        ],
      },
    };
    let sceneId = "scene-1";
    let selectedSectionId = "old-section";
    let selectedLineId = "old-line";
    let draftSection;
    const store = {
      selectSceneId: vi.fn(() => sceneId),
      setSceneId: vi.fn(({ sceneId: nextSceneId }) => {
        sceneId = nextSceneId;
      }),
      selectEditHistory: vi.fn(() => ({ undo: [], redo: [] })),
      resumeEditHistory: vi.fn(),
      selectScene: vi.fn(() => scenes[sceneId]),
      selectCommittedScene: vi.fn(() => scenes[sceneId]),
      selectSelectedSectionId: vi.fn(() => selectedSectionId),
      setSelectedSectionId: vi.fn(({ selectedSectionId: nextSectionId }) => {
        selectedSectionId = nextSectionId;
      }),
      selectSelectedLineId: vi.fn(() => selectedLineId),
      setSelectedLineId: vi.fn(({ selectedLineId: nextLineId }) => {
        selectedLineId = nextLineId;
      }),
      selectDraftSaveTimerId: vi.fn(() => undefined),
      clearDraftSaveTimer: vi.fn(),
      selectDraftSection: vi.fn(() => draftSection),
      selectDraftSectionBySectionId: vi.fn(() => undefined),
      selectPendingDraftSections: vi.fn(() => []),
      setDraftSection: vi.fn(({ draftSection: nextDraftSection }) => {
        draftSection = nextDraftSection;
      }),
      clearDraftSection: vi.fn(),
      setDraftSavePendingSinceAt: vi.fn(),
      refreshSceneTextStats: vi.fn(),
      selectShouldReadOtherScenes: () => false,
      selectSceneTextStats: vi.fn(() => ({
        lineCount: 1,
        wordCount: 4,
        characterCount: 16,
      })),
      selectProjectLanguage: vi.fn(() => "en"),
      selectRepositoryRevision: vi.fn(() => 7),
      setRepositoryState: vi.fn(),
      setDomainState: vi.fn(),
      setRepositoryRevision: vi.fn(),
      setSectionLineChangesBySectionId: vi.fn(),
      setScenePageLoading: vi.fn(),
      startNextSceneLoad: vi.fn(),
      finishNextSceneLoad: vi.fn(),
      advanceSceneRequest: vi.fn(),
      selectSceneRequestCount: () => 1,
      selectIsScenePageLoading: () => false,
      selectIsSceneAssetLoading: () => false,
      hidePreviewScene: vi.fn(),
      closeSectionsOverviewPanel: vi.fn(),
      hideDropdownMenu: vi.fn(),
      hidePopover: vi.fn(),
      hideSectionCreateDialog: vi.fn(),
      hideSectionMoveSceneDialog: vi.fn(),
      hideSceneSettingsDialog: vi.fn(),
      closeBackgroundTransformEditor: vi.fn(),
      clearTemporaryPresentationState: vi.fn(),
      clearActionTargetLineId: vi.fn(),
    };
    const projectService = {
      setActiveSceneId: vi.fn(),
      cacheSceneTextStats: vi.fn(),
      getRepositoryState: vi.fn(() => ({ scenes: { items: scenes } })),
      getDomainState: vi.fn(() => ({ scenes })),
      getRepositoryRevision: vi.fn(() => 7),
    };
    const appService = {
      ...createRetainedEditHistoryService(),
      getPayload: vi.fn(() => ({
        p: "project-1",
        s: "scene-2",
        lineId: "old-line",
      })),
      setPayload: vi.fn(),
    };
    const deps = {
      store,
      projectService,
      appService,
      graphicsService: {
        engineSelectSectionLineChanges: vi.fn(() => ({})),
      },
      refs: {
        sceneEditorSectionsScroll: {
          scrollTop: 20,
          scrollLeft: 0,
          style: { scrollBehavior: "smooth" },
          scrollTo: vi.fn(),
        },
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    await syncSceneEditorRoutePayload(deps, {
      s: "scene-2",
    });

    expect(projectService.setActiveSceneId).toHaveBeenCalledWith("scene-2");
    expect(projectService.cacheSceneTextStats).toHaveBeenNthCalledWith(1, {
      sceneId: "scene-1",
      textStats: {
        lineCount: 1,
        wordCount: 4,
        characterCount: 16,
        language: "en",
      },
    });
    expect(projectService.cacheSceneTextStats).toHaveBeenNthCalledWith(2, {
      sceneId: "scene-2",
      textStats: {
        lineCount: 1,
        wordCount: 4,
        characterCount: 16,
        language: "en",
      },
    });
    expect(sceneId).toBe("scene-2");
    expect(selectedSectionId).toBe("new-section");
    expect(selectedLineId).toBe("new-entry-line");
    expect(appService.setPayload).toHaveBeenCalledWith({
      p: "project-1",
      s: "scene-2",
      sectionId: "new-section",
      lineId: "new-entry-line",
    });
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipAnimations: true,
      },
    );
  });
});

describe("sceneEditorLexical.handlers temporary presentation preview", () => {
  it("renders temporary action previews with animations enabled", () => {
    const stopPropagation = vi.fn();
    const store = {
      setTemporaryPresentationState: vi.fn(),
    };
    const subject = {
      dispatch: vi.fn(),
    };

    handleTemporaryPresentationStateChange(
      {
        store,
        subject,
      },
      {
        _event: {
          stopPropagation,
          detail: {
            presentationState: {
              character: {
                items: [
                  {
                    id: "character-hero",
                    sprites: [
                      {
                        id: "face",
                        resourceId: "sprite-blink",
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
      },
    );

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(store.setTemporaryPresentationState).toHaveBeenCalledWith({
      presentationState: {
        character: {
          items: [
            {
              id: "character-hero",
              sprites: [
                {
                  id: "face",
                  resourceId: "sprite-blink",
                },
              ],
            },
          ],
        },
      },
    });
    expect(subject.dispatch).toHaveBeenCalledWith("sceneEditor.renderCanvas", {
      skipRender: true,
      skipAnimations: false,
    });
  });
});

describe("sceneEditorLexical.handlers transform editor resize", () => {
  it("resets stale section scroll when entering the first section", () => {
    const scrollContainer = {
      id: "sceneEditorSectionsScroll",
      scrollTop: 420,
      scrollLeft: 0,
      style: {
        scrollBehavior: "smooth",
      },
      scrollTo: vi.fn(({ top }) => {
        scrollContainer.scrollTop = top;
      }),
    };
    const deps = {
      refs: {
        sceneEditorSectionsScroll: scrollContainer,
      },
      store: {
        selectSelectedSectionId: vi.fn(() => "section-1"),
        selectScene: vi.fn(() => ({
          sections: [
            {
              id: "section-1",
            },
          ],
        })),
      },
    };

    scrollEntrySelectionIntoView(deps);

    expect(scrollContainer.scrollTop).toBe(0);
    expect(scrollContainer.scrollTo).toHaveBeenCalledWith({
      top: 0,
      left: 0,
      behavior: "auto",
    });
    expect(scrollContainer.style.scrollBehavior).toBe("smooth");
  });

  it("keeps x and y fixed while scaling from the anchor", () => {
    const transform = {
      x: 100,
      y: 120,
      anchorX: 0.5,
      anchorY: 0.5,
      scaleX: 2,
      scaleY: 2,
      rotation: 0,
      originX: 50,
      originY: 25,
    };

    const updatedTransform = applyBackgroundTransformResizeChange({
      transform,
      dragStartPosition: {
        x: 300,
        y: 0,
        resizeEdge: "right",
        selectedElementMetrics: {
          width: 200,
          height: 100,
          anchorX: 0.5,
          anchorY: 0.5,
        },
        transformStartScaleX: 2,
        transformStartScaleY: 2,
      },
      x: 350,
      y: 0,
    });

    expect(updatedTransform).toEqual({
      ...transform,
      scaleX: 3,
      scaleY: 3,
    });
  });
});

describe("sceneEditorLexical.handlers actions dialog", () => {
  it("captures the target and releases editor focus before an existing action opens", () => {
    const calls = [];
    const linesEditor = {
      getLines: vi.fn(() => [{ id: "line-2" }]),
      getSelectedLineId: vi.fn(() => "line-2"),
      blurEditor: vi.fn(() => calls.push("editor-blur")),
    };

    handleSystemActionsDialogOpen(
      {
        refs: {
          sectionEditor0: linesEditor,
        },
        store: {
          selectSelectedLineId: vi.fn(() => "fallback-line"),
          setActionTargetLineId: vi.fn(({ lineId }) => {
            calls.push(`target:${lineId}`);
          }),
        },
        appService: {
          ...createRetainedEditHistoryService(),
          blurActiveElement: vi.fn(() => calls.push("app-blur")),
        },
      },
      {
        _event: {
          detail: {
            selectedLineId: "line-2",
            mode: "actions",
          },
        },
      },
    );

    expect(linesEditor.blurEditor).toHaveBeenCalledWith({
      lineId: "line-2",
    });
    expect(calls).toEqual(["target:line-2", "editor-blur", "app-blur"]);
  });

  it("releases editor focus before the Add Action entry point opens", () => {
    const calls = [];
    const linesEditor = {
      getLines: vi.fn(() => [{ id: "line-1" }]),
      getSelectedLineId: vi.fn(() => "line-1"),
      blurEditor: vi.fn(() => calls.push("editor-blur")),
    };
    const deps = {
      refs: {
        sectionEditor0: linesEditor,
        systemActions: {
          transformedHandlers: {
            open: vi.fn(() => calls.push("dialog-open")),
          },
        },
      },
      store: {
        selectSelectedLineId: vi.fn(() => "line-1"),
        setActionTargetLineId: vi.fn(({ lineId }) => {
          calls.push(`target:${lineId}`);
        }),
      },
      appService: {
        ...createRetainedEditHistoryService(),
        blurActiveElement: vi.fn(() => calls.push("app-blur")),
      },
      render: vi.fn(() => calls.push("render")),
    };

    handleAddActionsButtonClick(deps);

    expect(linesEditor.blurEditor).toHaveBeenCalledWith({
      lineId: "line-1",
    });
    expect(calls).toEqual([
      "target:line-1",
      "editor-blur",
      "app-blur",
      "dialog-open",
      "render",
    ]);
  });

  it("opens the background transform editor from the predefined transform when stale inline fields are present", () => {
    const openBackgroundTransformEditor = vi.fn();
    const open = vi.fn();
    const dispatch = vi.fn();

    handleBackgroundTransformCustomize(
      {
        store: {
          selectRepositoryState: vi.fn(() => ({
            project: {
              resolution: {
                width: 1920,
                height: 1080,
              },
            },
            images: {
              items: {
                "bg-school": {
                  id: "bg-school",
                  width: 1920,
                  height: 1080,
                },
              },
            },
            transforms: {
              items: {
                "bg-center": {
                  id: "bg-center",
                  type: "transform",
                  x: 100,
                  y: 120,
                  anchorX: 0.5,
                  anchorY: 0.5,
                  scaleX: 1,
                  scaleY: 1,
                  rotation: 0,
                },
              },
            },
          })),
          selectSelectedLine: vi.fn(() => ({
            actions: {},
          })),
          setTemporaryPresentationState: vi.fn(),
          openBackgroundTransformEditor,
        },
        refs: {
          systemActions: {
            transformedHandlers: {
              open,
            },
          },
        },
        render: vi.fn(),
        subject: {
          dispatch,
        },
      },
      {
        _event: {
          stopPropagation: vi.fn(),
          detail: {
            background: {
              resourceId: "bg-school",
              transformId: "bg-center",
              x: 1400,
              y: 800,
              anchorX: 0.5,
              anchorY: 0.5,
              scaleX: 1.2,
              scaleY: 1.2,
              rotation: 0,
            },
          },
        },
      },
    );

    expect(openBackgroundTransformEditor).toHaveBeenCalledWith({
      background: {
        resourceId: "bg-school",
        transformId: "bg-center",
        x: 1400,
        y: 800,
        anchorX: 0.5,
        anchorY: 0.5,
        scaleX: 1.2,
        scaleY: 1.2,
        rotation: 0,
      },
      transform: expect.objectContaining({
        x: 100,
        y: 120,
        scaleX: 1,
        scaleY: 1,
      }),
    });
    expect(open).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith("sceneEditor.renderCanvas", {
      skipRender: false,
      skipAnimations: true,
      skipAudio: true,
    });
  });

  it("opens the background transform editor around the center a scaled image draws at", () => {
    const openBackgroundTransformEditor = vi.fn();

    handleBackgroundTransformCustomize(
      {
        store: {
          selectRepositoryState: vi.fn(() => ({
            project: { resolution: { width: 1920, height: 1080 } },
            images: {
              items: {
                "bg-forest": {
                  id: "bg-forest",
                  width: 3840,
                  height: 2160,
                  scaleX: 0.5,
                  scaleY: 0.25,
                },
              },
            },
            transforms: { items: {} },
          })),
          selectSelectedLine: vi.fn(() => ({ actions: {} })),
          setTemporaryPresentationState: vi.fn(),
          openBackgroundTransformEditor,
        },
        refs: {},
        render: vi.fn(),
        subject: { dispatch: vi.fn() },
      },
      {
        _event: {
          stopPropagation: vi.fn(),
          detail: { background: { resourceId: "bg-forest" } },
        },
      },
    );

    expect(openBackgroundTransformEditor).toHaveBeenCalledWith(
      expect.objectContaining({
        transform: expect.objectContaining({
          x: 960,
          y: 540,
          originX: 960,
          originY: 270,
        }),
      }),
    );
  });

  it("applies dedicated transform editor updates to the scene preview", () => {
    const setBackgroundTransformEditorTransform = vi.fn();
    const deps = {
      store: {
        clearBackgroundTransformEditorDragStartPosition: vi.fn(),
        selectBackgroundTransformEditor: vi.fn(() => ({
          selectedElementMetrics: {
            width: 400,
            height: 600,
          },
        })),
        setBackgroundTransformEditorTransform,
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleBackgroundTransformEditorChange(deps, {
      _event: {
        stopPropagation: vi.fn(),
        detail: {
          transform: {
            x: 320,
            y: 180,
            anchorX: 0.5,
            anchorY: 1,
            scaleX: 1.2,
            scaleY: 0.8,
            originX: 0,
            originY: 0,
          },
        },
      },
    });

    expect(setBackgroundTransformEditorTransform).toHaveBeenCalledWith({
      transform: expect.objectContaining({
        x: 320,
        y: 180,
        anchorX: 0.5,
        anchorY: 1,
        scaleX: 1.2,
        scaleY: 0.8,
        originX: 200,
        originY: 600,
      }),
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipRender: false,
        skipAnimations: true,
        skipAudio: true,
        debounceMs: 0,
      },
    );
  });

  it("does not rerender the full editor for transient transform drag updates", () => {
    const deps = {
      store: {
        clearBackgroundTransformEditorDragStartPosition: vi.fn(),
        setBackgroundTransformEditorTransform: vi.fn(),
        selectIsCanvasUnavailable: () => false,
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleBackgroundTransformEditorChange(deps, {
      _event: {
        stopPropagation: vi.fn(),
        detail: {
          transient: true,
          transform: {
            x: 321,
            y: 181,
          },
        },
      },
    });

    expect(deps.store.setBackgroundTransformEditorTransform).toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipRender: false,
        skipAnimations: true,
        skipAudio: true,
        debounceMs: 0,
      },
    );
  });

  it("renders transient background movement without rebuilding the engine", () => {
    const editor = {
      isOpen: true,
      targetType: "background",
      background: { resourceId: "background-sprite" },
      transform: { x: 100, y: 120 },
    };
    const renderCanvas = vi.fn();
    const deps = {
      store: {
        clearBackgroundTransformEditorDragStartPosition: vi.fn(),
        setBackgroundTransformEditorTransform: vi.fn(({ transform }) => {
          editor.transform = transform;
        }),
        selectBackgroundTransformEditor: vi.fn(() => editor),
        selectIsCanvasUnavailable: () => false,
      },
      graphicsService: {
        engineSelectRenderState: vi.fn(() => ({
          id: "scene-editor",
          elements: [
            {
              id: "bg-cg-background-sprite",
              type: "rect",
              x: 10,
              y: 20,
              width: 1920,
              height: 1080,
            },
          ],
        })),
        parse: vi.fn(({ elements }) => ({ elements })),
        render: renderCanvas,
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleBackgroundTransformEditorChange(deps, {
      _event: {
        stopPropagation: vi.fn(),
        detail: {
          transient: true,
          startTransform: { x: 100, y: 120 },
          transform: { x: 300, y: 220 },
        },
      },
    });

    expect(renderCanvas).toHaveBeenCalledTimes(1);
    expect(renderCanvas.mock.calls[0][0].elements[0]).toMatchObject({
      x: 210,
      y: 120,
    });
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).not.toHaveBeenCalled();
  });

  it("shows an inspector preview on the canvas without rendering the page", () => {
    const calls = [];
    const stopPropagation = vi.fn();
    const transform = {
      x: 320,
      y: 180,
      anchorX: 0.5,
      anchorY: 1,
      scaleX: 2,
      scaleY: 2,
      rotation: 0,
      originX: 200,
      originY: 600,
    };
    const deps = {
      store: {
        setBackgroundTransformEditorPreviewTransform: vi.fn(() =>
          calls.push("setPreviewTransform"),
        ),
        setBackgroundTransformEditorTransform: vi.fn(),
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(() => calls.push("renderCanvas")),
      },
    };

    handleBackgroundTransformEditorPreview(deps, {
      _event: {
        stopPropagation,
        detail: { transform },
      },
    });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(
      deps.store.setBackgroundTransformEditorPreviewTransform,
    ).toHaveBeenCalledWith({ transform });
    // The preview is not a change, so the committed transform stays.
    expect(
      deps.store.setBackgroundTransformEditorTransform,
    ).not.toHaveBeenCalled();
    // New inspector values would rebuild the open popover and end its drag.
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipRender: true,
        skipAnimations: true,
        skipAudio: true,
        debounceMs: 0,
      },
    );
    // The canvas draws the preview, so it is stored before the render asks.
    expect(calls).toEqual(["setPreviewTransform", "renderCanvas"]);
  });

  it("puts the transform back on the canvas when an inspector preview is cancelled", () => {
    const calls = [];
    const stopPropagation = vi.fn();
    const deps = {
      store: {
        selectHasBackgroundTransformEditorPreviewTransform: vi.fn(() => true),
        clearBackgroundTransformEditorPreviewTransform: vi.fn(() =>
          calls.push("clearPreviewTransform"),
        ),
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(() => calls.push("renderCanvas")),
      },
    };

    handleBackgroundTransformEditorPreviewCancel(deps, {
      _event: { stopPropagation },
    });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(
      deps.store.clearBackgroundTransformEditorPreviewTransform,
    ).toHaveBeenCalledTimes(1);
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipRender: true,
        skipAnimations: true,
        skipAudio: true,
        debounceMs: 0,
      },
    );
    expect(calls).toEqual(["clearPreviewTransform", "renderCanvas"]);
  });

  it("leaves the canvas alone when an inspector preview is cancelled after a change replaced it", () => {
    const stopPropagation = vi.fn();
    const deps = {
      store: {
        selectHasBackgroundTransformEditorPreviewTransform: vi.fn(() => false),
        clearBackgroundTransformEditorPreviewTransform: vi.fn(),
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleBackgroundTransformEditorPreviewCancel(deps, {
      _event: { stopPropagation },
    });

    // The event still stops here, but nothing is left to put back.
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(
      deps.store.clearBackgroundTransformEditorPreviewTransform,
    ).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).not.toHaveBeenCalled();
  });

  it("draws an inspector preview until a change or a cancel replaces it", () => {
    const state = storeModule.createInitialState();
    const store = bindStore(state);
    store.openBackgroundTransformEditor({
      targetType: "background",
      background: { resourceId: "image-one" },
      transform: { x: 100, y: 120 },
    });
    // What the canvas render reads each time it is asked to draw.
    const drawnTransforms = [];
    const deps = {
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(() => {
          drawnTransforms.push(
            store.selectCanvasBackgroundTransformEditor().transform,
          );
        }),
      },
    };
    const event = (detail) => ({
      stopPropagation: vi.fn(),
      detail,
    });

    handleBackgroundTransformEditorPreview(deps, {
      _event: event({ transform: { x: 300, y: 120, scaleX: 2 } }),
    });
    handleBackgroundTransformEditorPreview(deps, {
      _event: event({ transform: { x: 320, y: 120, scaleX: 3 } }),
    });

    expect(drawnTransforms).toMatchObject([
      { x: 300, scaleX: 2 },
      { x: 320, scaleX: 3 },
    ]);
    expect(store.selectBackgroundTransformEditor().transform).toMatchObject({
      x: 100,
      y: 120,
      scaleX: 1,
    });

    handleBackgroundTransformEditorPreviewCancel(deps, {
      _event: event(),
    });

    expect(drawnTransforms).toHaveLength(3);
    expect(drawnTransforms[2]).toMatchObject({ x: 100, y: 120, scaleX: 1 });
    expect(store.selectHasBackgroundTransformEditorPreviewTransform()).toBe(
      false,
    );

    // A submitted value replaces the preview, so a late cancel has nothing
    // to put back.
    handleBackgroundTransformEditorPreview(deps, {
      _event: event({ transform: { x: 500, y: 120, scaleX: 4 } }),
    });
    handleBackgroundTransformEditorChange(deps, {
      _event: event({ transform: { x: 500, y: 120, scaleX: 4 } }),
    });
    const drawCountAfterChange = drawnTransforms.length;
    handleBackgroundTransformEditorPreviewCancel(deps, {
      _event: event(),
    });

    expect(drawnTransforms.at(-1)).toMatchObject({ x: 500, scaleX: 4 });
    expect(store.selectBackgroundTransformEditor().transform).toMatchObject({
      x: 500,
      scaleX: 4,
    });
    expect(store.selectHasBackgroundTransformEditorPreviewTransform()).toBe(
      false,
    );
    expect(drawnTransforms).toHaveLength(drawCountAfterChange);
  });

  it("draws the transform editor's canvas again when it changes size, without rendering the page", () => {
    const stopPropagation = vi.fn();
    const deps = {
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleBackgroundTransformEditorCanvasResize(deps, {
      _event: { stopPropagation },
    });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    // Only the canvas changed size, so the outline is drawn again for it.
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipRender: true,
        skipAnimations: true,
        skipAudio: true,
        debounceMs: 0,
      },
    );
  });

  it("drops the canvas drag, renders the page, then draws the canvas when the canvas cancels a pointer", () => {
    const calls = [];
    const stopPropagation = vi.fn();
    const deps = {
      store: {
        cancelBackgroundTransformEditorDrag: vi.fn(() =>
          calls.push("cancelDrag"),
        ),
      },
      render: vi.fn(() => calls.push("render")),
      subject: {
        dispatch: vi.fn(() => calls.push("renderCanvas")),
      },
    };

    handleBackgroundTransformEditorDragCancel(deps, {
      _event: { stopPropagation },
    });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(
      deps.store.cancelBackgroundTransformEditorDrag,
    ).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipRender: true,
        skipAnimations: true,
        skipAudio: true,
        debounceMs: 0,
      },
    );
    expect(calls).toEqual(["cancelDrag", "render", "renderCanvas"]);
  });

  it("shows the target back where the drag found it, in the page and on the canvas, after the canvas cancels a pointer", () => {
    const state = storeModule.createInitialState();
    const store = bindStore(state);
    store.openBackgroundTransformEditor({
      targetType: "background",
      background: { resourceId: "image-one" },
      transform: { x: 100, y: 120 },
    });
    // A drag that began with the target at 100, 120 and has moved it since.
    store.setBackgroundTransformEditorDragStartPosition({
      dragStartPosition: {
        x: 500,
        y: 400,
        transformStartX: 100,
        transformStartY: 120,
        transformStartScaleX: 1,
        transformStartScaleY: 1,
      },
    });
    store.setBackgroundTransformEditorTransform({
      transform: { x: 460, y: 300 },
    });
    // What the page and the canvas read each time they draw.
    const drawn = [];
    const deps = {
      store,
      render: vi.fn(() => {
        const { x, y } = store.selectBackgroundTransformEditor().transform;
        drawn.push({ page: { x, y } });
      }),
      subject: {
        dispatch: vi.fn(() => {
          const { x, y } =
            store.selectCanvasBackgroundTransformEditor().transform;
          drawn.push({ canvas: { x, y } });
        }),
      },
    };

    handleBackgroundTransformEditorDragCancel(deps, {
      _event: { stopPropagation: vi.fn() },
    });

    expect(drawn).toEqual([
      { page: { x: 100, y: 120 } },
      { canvas: { x: 100, y: 120 } },
    ]);
    // The rest of the pointer's drag is ignored until it lifts.
    expect(store.selectBackgroundTransformEditor()).toMatchObject({
      dragStartPosition: undefined,
      isDragCancelled: true,
    });
  });

  it("closes only the background transform editor when Done is clicked", () => {
    const callOrder = [];
    const handleSetBackgroundCustomTransform = vi.fn();
    const open = vi.fn(() => {
      callOrder.push("open");
    });
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const stopImmediatePropagation = vi.fn();
    const editor = {
      background: {
        resourceId: "bg-school",
        transformId: "bg-center",
      },
      transform: {
        x: 100,
        y: 120,
      },
    };
    const setTimeoutSpy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((callback) => {
        callback();
        return 1;
      });
    const deps = {
      refs: {
        systemActions: {
          transformedHandlers: {
            handleSetBackgroundCustomTransform,
            open,
          },
        },
      },
      store: {
        selectBackgroundTransformEditor: vi.fn(() => editor),
        selectSelectedLine: vi.fn(() => ({
          actions: {
            background: {
              resourceId: "bg-school",
              transformId: "bg-center",
            },
          },
        })),
        setTemporaryPresentationState: vi.fn(),
        closeBackgroundTransformEditor: vi.fn(),
        suppressNextActionsDialogClose: vi.fn(),
        clearSuppressNextActionsDialogClose: vi.fn(),
      },
      render: vi.fn(() => {
        callOrder.push("render");
      }),
      subject: {
        dispatch: vi.fn(),
      },
    };

    try {
      handleBackgroundTransformEditorCloseClick(deps, {
        _event: {
          preventDefault,
          stopPropagation,
          stopImmediatePropagation,
        },
      });
    } finally {
      setTimeoutSpy.mockRestore();
    }

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(stopImmediatePropagation).toHaveBeenCalledTimes(1);
    expect(deps.store.suppressNextActionsDialogClose).toHaveBeenCalledTimes(1);
    expect(
      deps.store.clearSuppressNextActionsDialogClose,
    ).toHaveBeenCalledTimes(1);
    expect(handleSetBackgroundCustomTransform).toHaveBeenCalledWith({
      background: editor.background,
      transform: editor.transform,
    });
    expect(deps.store.setTemporaryPresentationState).toHaveBeenCalledWith({
      presentationState: {
        background: {
          resourceId: "bg-school",
          x: 100,
          y: 120,
          anchorX: 0.5,
          anchorY: 0.5,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          originX: 0,
          originY: 0,
        },
      },
    });
    expect(open).toHaveBeenCalledWith({
      mode: "background",
      actions: {
        background: {
          resourceId: "bg-school",
          x: 100,
          y: 120,
          anchorX: 0.5,
          anchorY: 0.5,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          originX: 0,
          originY: 0,
        },
      },
    });
    expect(deps.store.closeBackgroundTransformEditor).toHaveBeenCalledTimes(1);
    expect(deps.render).toHaveBeenCalledTimes(2);
    // The command line mounts during the closing render, so it must be
    // reopened with the edited background first.
    expect(callOrder).toEqual(["open", "render", "render"]);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        skipRender: true,
        skipAnimations: true,
        skipAudio: true,
      },
    );
  });

  it("ignores actions dialog close events suppressed by transform Done", () => {
    const store = {
      selectSuppressNextActionsDialogClose: vi.fn(() => true),
      clearSuppressNextActionsDialogClose: vi.fn(),
      selectActionTargetLineId: vi.fn(),
      clearActionTargetLineId: vi.fn(),
      clearTemporaryPresentationState: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleActionsDialogClose(deps);

    expect(store.clearSuppressNextActionsDialogClose).toHaveBeenCalledTimes(1);
    expect(store.clearTemporaryPresentationState).not.toHaveBeenCalled();
    expect(store.clearActionTargetLineId).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).not.toHaveBeenCalled();
  });

  it("ignores actions dialog close events while the transform editor is open", () => {
    const store = {
      selectSuppressNextActionsDialogClose: vi.fn(() => false),
      selectIsBackgroundTransformEditorOpen: vi.fn(() => true),
      selectActionTargetLineId: vi.fn(),
      clearActionTargetLineId: vi.fn(),
      clearTemporaryPresentationState: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleActionsDialogClose(deps);

    expect(store.clearTemporaryPresentationState).not.toHaveBeenCalled();
    expect(store.clearActionTargetLineId).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).not.toHaveBeenCalled();
  });

  it("cancels the background transform editor back to the background command line", () => {
    const callOrder = [];
    const open = vi.fn(() => {
      callOrder.push("open");
    });
    let suppressNextClose = false;
    const setTimeoutCalls = [];
    const setTimeoutSpy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((callback, delay) => {
        setTimeoutCalls.push({ callback, delay });
        return 1;
      });
    const store = {
      selectSelectedLine: vi.fn(() => ({
        actions: {
          dialogue: {
            content: "line text",
          },
        },
      })),
      selectBackgroundTransformEditor: vi.fn(() => ({
        targetType: "background",
        background: {
          resourceId: "bg-school",
          transformId: "bg-center",
        },
        transform: {
          x: 1400,
          y: 800,
        },
      })),
      closeBackgroundTransformEditor: vi.fn(),
      suppressNextActionsDialogClose: vi.fn(() => {
        suppressNextClose = true;
      }),
      selectSuppressNextActionsDialogClose: vi.fn(() => suppressNextClose),
      clearSuppressNextActionsDialogClose: vi.fn(() => {
        suppressNextClose = false;
      }),
      selectActionTargetLineId: vi.fn(),
      clearActionTargetLineId: vi.fn(),
      clearTemporaryPresentationState: vi.fn(),
      setTemporaryPresentationState: vi.fn(),
    };
    const deps = {
      store,
      refs: {
        systemActions: {
          transformedHandlers: {
            open,
          },
        },
      },
      render: vi.fn(() => {
        callOrder.push("render");
      }),
      subject: {
        dispatch: vi.fn(),
      },
    };
    const event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    };

    try {
      handleBackgroundTransformEditorCancel(deps, {
        _event: event,
      });

      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(event.stopPropagation).toHaveBeenCalledTimes(1);
      expect(event.stopImmediatePropagation).toHaveBeenCalledTimes(1);
      expect(store.suppressNextActionsDialogClose).toHaveBeenCalledTimes(1);
      expect(store.closeBackgroundTransformEditor).toHaveBeenCalledTimes(1);
      expect(store.clearSuppressNextActionsDialogClose).not.toHaveBeenCalled();
      expect(store.clearTemporaryPresentationState).not.toHaveBeenCalled();
      expect(store.setTemporaryPresentationState).toHaveBeenCalledWith({
        presentationState: {
          background: {
            resourceId: "bg-school",
            transformId: "bg-center",
          },
        },
      });
      expect(open).toHaveBeenCalledWith({
        mode: "background",
        actions: {
          dialogue: {
            content: "line text",
          },
          background: {
            resourceId: "bg-school",
            transformId: "bg-center",
          },
        },
      });
      expect(deps.render).toHaveBeenCalledTimes(1);
      expect(callOrder).toEqual(["open", "render"]);
      expect(deps.subject.dispatch).toHaveBeenCalledWith(
        "sceneEditor.renderCanvas",
        {
          skipRender: true,
          skipAnimations: true,
        },
      );
      expect(setTimeoutCalls).toHaveLength(1);
      expect(setTimeoutCalls[0].delay).toBe(50);

      handleActionsDialogClose(deps);

      expect(store.clearSuppressNextActionsDialogClose).toHaveBeenCalledTimes(
        1,
      );
      expect(store.clearTemporaryPresentationState).not.toHaveBeenCalled();
      expect(deps.render).toHaveBeenCalledTimes(1);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("cancels an action transform editor back to the owning command line", () => {
    const callOrder = [];
    const open = vi.fn(() => {
      callOrder.push("open");
    });
    let suppressNextClose = false;
    const setTimeoutSpy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(() => 1);
    const selectedLineVisualAction = {
      items: [
        {
          id: "stale-visual",
          resourceId: "old-image",
          transformId: "old-preset",
        },
      ],
    };
    const editorVisualAction = {
      items: [
        {
          id: "visual-1",
          resourceId: "image-1",
          transformId: "preset",
        },
        {
          id: "visual-2",
          resourceId: "image-2",
          transformId: "preset",
        },
      ],
    };
    const store = {
      selectSelectedLine: vi.fn(() => ({
        actions: {
          visual: selectedLineVisualAction,
        },
      })),
      selectBackgroundTransformEditor: vi.fn(() => ({
        targetType: "visual",
        actionKey: "visual",
        action: editorVisualAction,
        itemIndex: 0,
        item: editorVisualAction.items[0],
        transform: {
          x: 1400,
          y: 800,
        },
      })),
      closeBackgroundTransformEditor: vi.fn(),
      suppressNextActionsDialogClose: vi.fn(() => {
        suppressNextClose = true;
      }),
      selectSuppressNextActionsDialogClose: vi.fn(() => suppressNextClose),
      clearSuppressNextActionsDialogClose: vi.fn(() => {
        suppressNextClose = false;
      }),
      setTemporaryPresentationState: vi.fn(),
    };
    const deps = {
      store,
      refs: {
        systemActions: {
          transformedHandlers: {
            open,
          },
        },
      },
      render: vi.fn(() => {
        callOrder.push("render");
      }),
      subject: {
        dispatch: vi.fn(),
      },
    };

    try {
      handleBackgroundTransformEditorCancel(deps);

      expect(store.suppressNextActionsDialogClose).toHaveBeenCalledTimes(1);
      expect(store.closeBackgroundTransformEditor).toHaveBeenCalledTimes(1);
      expect(store.setTemporaryPresentationState).toHaveBeenCalledWith({
        presentationState: {
          visual: editorVisualAction,
        },
      });
      expect(open).toHaveBeenCalledWith({
        mode: "visual",
        actions: {
          visual: editorVisualAction,
        },
      });
      expect(deps.subject.dispatch).toHaveBeenCalledWith(
        "sceneEditor.renderCanvas",
        {
          skipRender: true,
          skipAnimations: true,
        },
      );
      expect(deps.render).toHaveBeenCalledTimes(1);
      expect(callOrder).toEqual(["open", "render"]);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("saves an action transform back into the owning command line snapshot", () => {
    const handleSetActionCustomTransform = vi.fn();
    const open = vi.fn();
    const setTimeoutSpy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((callback) => {
        callback();
        return 1;
      });
    const editorVisualAction = {
      items: [
        {
          id: "visual-1",
          resourceId: "image-1",
          transformId: "preset",
        },
        {
          id: "visual-2",
          resourceId: "image-2",
          transformId: "preset",
        },
      ],
    };
    const store = {
      selectSelectedLine: vi.fn(() => ({
        actions: {
          visual: {
            items: [
              {
                id: "stale-visual",
                resourceId: "old-image",
                transformId: "old-preset",
              },
            ],
          },
        },
      })),
      selectBackgroundTransformEditor: vi.fn(() => ({
        targetType: "visual",
        actionKey: "visual",
        action: editorVisualAction,
        itemIndex: 0,
        item: editorVisualAction.items[0],
        transform: {
          x: 1400,
          y: 800,
        },
      })),
      closeBackgroundTransformEditor: vi.fn(),
      suppressNextActionsDialogClose: vi.fn(),
      clearSuppressNextActionsDialogClose: vi.fn(),
    };
    const deps = {
      store,
      refs: {
        systemActions: {
          transformedHandlers: {
            handleSetActionCustomTransform,
            open,
          },
        },
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    try {
      handleBackgroundTransformEditorCloseClick(deps, {
        _event: {
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
          stopImmediatePropagation: vi.fn(),
        },
      });

      expect(handleSetActionCustomTransform).toHaveBeenCalledWith({
        targetType: "visual",
        itemIndex: 0,
        item: editorVisualAction.items[0],
        transform: {
          x: 1400,
          y: 800,
        },
        action: editorVisualAction,
      });
      expect(open).toHaveBeenCalledWith({
        mode: "visual",
        actions: {
          visual: {
            items: [
              {
                id: "visual-1",
                resourceId: "image-1",
                transformId: "preset",
                x: 1400,
                y: 800,
                anchorX: 0.5,
                anchorY: 0.5,
                scaleX: 1,
                scaleY: 1,
                rotation: 0,
                originX: 0,
                originY: 0,
              },
              editorVisualAction.items[1],
            ],
          },
        },
      });
      expect(deps.store.closeBackgroundTransformEditor).toHaveBeenCalledTimes(
        1,
      );
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("stores the full action snapshot when opening an action transform editor", () => {
    const action = {
      items: [
        {
          id: "visual-1",
          resourceId: "image-1",
          transformId: "preset",
        },
      ],
    };
    const openBackgroundTransformEditor = vi.fn();
    const open = vi.fn();
    const store = {
      setTemporaryPresentationState: vi.fn(),
      openBackgroundTransformEditor,
      selectRepositoryState: vi.fn(() => ({
        project: {
          resolution: {
            width: 1920,
            height: 1080,
          },
        },
        images: {
          items: {
            "image-1": {
              id: "image-1",
              width: 1920,
              height: 1080,
            },
          },
        },
      })),
      selectSelectedLine: vi.fn(() => ({
        actions: {
          visual: {
            items: [],
          },
        },
      })),
    };
    const deps = {
      store,
      refs: {
        systemActions: {
          transformedHandlers: {
            open,
          },
        },
      },
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleActionTransformCustomize(deps, {
      _event: {
        stopPropagation: vi.fn(),
        detail: {
          targetType: "visual",
          actionKey: "visual",
          itemIndex: 0,
          item: action.items[0],
          action,
        },
      },
    });

    expect(openBackgroundTransformEditor).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: "visual",
        actionKey: "visual",
        action,
        itemIndex: 0,
        item: action.items[0],
      }),
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("starts the transform editor of a visual without a transform at the screen center", () => {
    const openBackgroundTransformEditor = vi.fn();
    const item = { id: "visual-1", layer: 50, layout: { elements: {} } };
    const action = { items: [item] };
    const store = {
      openBackgroundTransformEditor,
      setTemporaryPresentationState: vi.fn(),
      selectRepositoryState: vi.fn(() => ({
        project: { resolution: { width: 1280, height: 720 } },
        transforms: { items: {} },
      })),
      selectSelectedLine: vi.fn(() => ({ actions: { visual: action } })),
    };

    handleActionTransformCustomize(
      { store, render: vi.fn(), subject: { dispatch: vi.fn() } },
      {
        _event: {
          stopPropagation: vi.fn(),
          detail: {
            targetType: "visual",
            actionKey: "visual",
            itemIndex: 0,
            item,
            action,
          },
        },
      },
    );

    expect(
      openBackgroundTransformEditor.mock.calls[0][0].transform,
    ).toMatchObject({
      x: 640,
      y: 360,
      anchorX: 0.5,
      anchorY: 0.5,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
    });
  });

  it("clears temporary presentation state and refreshes the canvas when the actions dialog closes", () => {
    const store = {
      selectActionTargetLineId: vi.fn(() => "line-2"),
      setSelectedLineId: vi.fn(),
      clearActionTargetLineId: vi.fn(),
      clearTemporaryPresentationState: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
    };

    handleActionsDialogClose(deps);

    expect(store.setSelectedLineId).toHaveBeenCalledWith({
      selectedLineId: "line-2",
    });
    expect(store.clearActionTargetLineId).toHaveBeenCalledTimes(1);
    expect(store.clearTemporaryPresentationState).toHaveBeenCalledTimes(1);
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        preserveAnimationPlayback: true,
        skipRender: true,
        skipAnimations: true,
      },
    );
  });

  it("clears temporary presentation state and refreshes the canvas when action save fails", async () => {
    const saveError = new Error("save failed");
    const store = {
      ...editHistoryStore({ line: { id: "line-2", actions: {} } }),
      selectActionTargetLineId: vi.fn(() => "line-2"),
      selectSelectedLineId: vi.fn(() => "line-1"),
      selectDraftSection: vi.fn(() => undefined),
      setSelectedLineId: vi.fn(),
      clearTemporaryPresentationState: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
      projectService: {
        updateLineActions: vi.fn(async () => {
          throw saveError;
        }),
      },
      appService: {
        ...createRetainedEditHistoryService(),
        showAlert: vi.fn(),
      },
    };

    await expect(
      handleCommandLineSubmit(deps, {
        _event: {
          detail: {
            background: {
              resourceId: "bg-school",
            },
          },
        },
      }),
    ).rejects.toThrow("save failed");

    expect(store.setSelectedLineId).toHaveBeenCalledWith({
      selectedLineId: "line-2",
    });
    expect(store.clearTemporaryPresentationState).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      {
        preserveAnimationPlayback: true,
        skipRender: true,
        skipAnimations: true,
      },
    );
  });

  it("preserves dialogue content when submitting dialogue metadata changes", async () => {
    const saveError = new Error("stop after assertion");
    const updateLineDialogueAction = vi.fn(async () => {
      throw saveError;
    });
    const store = {
      ...editHistoryStore({ line: { id: "line-1", actions: {} } }),
      selectActionTargetLineId: vi.fn(() => undefined),
      selectSelectedLineId: vi.fn(() => "line-1"),
      selectDraftSection: vi.fn(() => undefined),
      setSelectedLineId: vi.fn(),
      clearTemporaryPresentationState: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
      projectService: {
        updateLineDialogueAction,
      },
      appService: {
        ...createRetainedEditHistoryService(),
        showAlert: vi.fn(),
      },
    };

    await expect(
      handleCommandLineSubmit(deps, {
        _event: {
          detail: {
            dialogue: {
              characterId: "character-2",
            },
          },
        },
      }),
    ).rejects.toThrow("stop after assertion");

    expect(updateLineDialogueAction).toHaveBeenCalledWith({
      lineId: "line-1",
      dialogue: {
        characterId: "character-2",
      },
      preserve: ["dialogue.content"],
    });
  });

  it("preserves dialogue content behind a clear marker when deleting from presentation state", async () => {
    const saveError = new Error("stop after assertion");
    const updateLineDialogueAction = vi.fn(async () => {
      throw saveError;
    });
    const selectedLine = {
      id: "line-1",
      actions: {
        dialogue: {
          ui: {
            resourceId: "dialogue-layout",
          },
          content: [{ text: "Keep writing" }],
        },
      },
    };
    const store = {
      ...editHistoryStore({ line: selectedLine }),
      selectSelectedLine: vi.fn(() => selectedLine),
      selectDraftSection: vi.fn(() => undefined),
    };

    await expect(
      handleSystemActionsActionDelete(
        {
          store,
          render: vi.fn(),
          i18n: {
            resourcePages: {},
            scenesPage: {},
            sceneEditorPage: {},
            commandLinePage: {},
          },
          subject: {
            dispatch: vi.fn(),
          },
          projectService: {
            updateLineDialogueAction,
          },
        },
        {
          _event: {
            detail: {
              actionType: "dialogue",
            },
          },
        },
      ),
    ).rejects.toThrow("stop after assertion");

    expect(updateLineDialogueAction).toHaveBeenCalledWith({
      lineId: "line-1",
      dialogue: {
        clear: true,
      },
      preserve: ["dialogue.content"],
    });
  });

  it("stops inherited persistent SFX when deleting its presentation card", async () => {
    const saveError = new Error("stop after assertion");
    const updateLineActions = vi.fn(async () => {
      throw saveError;
    });
    const selectedLine = {
      id: "line-1",
      actions: {
        dialogue: { content: [{ text: "Still raining" }] },
      },
    };
    const store = {
      ...editHistoryStore({ line: selectedLine }),
      selectSelectedLine: vi.fn(() => selectedLine),
      selectDraftSection: vi.fn(() => undefined),
    };

    await expect(
      handleSystemActionsActionDelete(
        {
          store,
          render: vi.fn(),
          subject: { dispatch: vi.fn() },
          projectService: { updateLineActions },
        },
        {
          _event: {
            detail: { actionType: "sfx" },
          },
        },
      ),
    ).rejects.toThrow("stop after assertion");

    expect(updateLineActions).toHaveBeenCalledWith({
      lineId: "line-1",
      data: {
        dialogue: { content: [{ text: "Still raining" }] },
        sfx: { channels: [] },
      },
      replace: true,
    });
  });

  // Deletes one action of a line that holds an Input action among others,
  // and returns what the page saved.
  const saveAfterDeleting = async (payload) => {
    const saveError = new Error("stop after assertion");
    const updateLineActions = vi.fn(async () => {
      throw saveError;
    });
    const selectedLine = {
      id: "line-1",
      actions: {
        dialogue: { content: [{ text: "What is your name?" }] },
        form: {
          resourceId: "layout-input",
          fields: { name: { variableId: "variable-name" } },
        },
        choice: { resourceId: "layout-choice", items: [{ content: "Go on" }] },
      },
    };
    const store = {
      ...editHistoryStore({ line: selectedLine }),
      selectSelectedLine: vi.fn(() => selectedLine),
      selectDraftSection: vi.fn(() => undefined),
    };

    await expect(
      handleSystemActionsActionDelete(
        {
          store,
          render: vi.fn(),
          subject: { dispatch: vi.fn() },
          projectService: { updateLineActions },
        },
        payload,
      ),
    ).rejects.toThrow("stop after assertion");

    return { updateLineActions, selectedLine };
  };

  it("removes the Input action when deleting its presentation card", async () => {
    const { updateLineActions, selectedLine } = await saveAfterDeleting({
      _event: { detail: { actionType: "form" } },
    });

    expect(updateLineActions).toHaveBeenCalledOnce();
    expect(updateLineActions).toHaveBeenCalledWith({
      lineId: "line-1",
      data: {
        dialogue: { content: [{ text: "What is your name?" }] },
        choice: { resourceId: "layout-choice", items: [{ content: "Go on" }] },
      },
      replace: true,
    });
    // The saved actions are a copy; the line itself is left for the refresh.
    expect(selectedLine.actions.form).toBeDefined();
  });

  it("removes the Input action through the presentation card's Delete menu", async () => {
    const menuState = createSystemActionsState();
    const menuEvents = [];
    const menuDeps = {
      store: {
        showDropdownMenu: (payload) =>
          showSystemActionsDropdownMenu({ state: menuState }, payload),
        hideDropdownMenu: () =>
          hideSystemActionsDropdownMenu({ state: menuState }),
        selectDropdownMenuActionType: () =>
          selectSystemActionsDropdownMenuActionType({ state: menuState }),
      },
      render: vi.fn(),
      dispatchEvent: (event) => menuEvents.push(event),
    };
    handleSystemActionsItemRightClick(menuDeps, {
      _event: {
        preventDefault: vi.fn(),
        clientX: 0,
        clientY: 0,
        currentTarget: { dataset: { mode: "input" } },
      },
    });
    handleSystemActionsDropdownMenuClickItem(menuDeps, {
      _event: { detail: { item: menuState.dropdownMenu.items[0] } },
    });
    expect(menuEvents).toHaveLength(1);

    const { updateLineActions } = await saveAfterDeleting({
      _event: menuEvents[0],
    });

    const { data } = updateLineActions.mock.calls[0][0];
    expect(Object.keys(data)).toEqual(["dialogue", "choice"]);
  });

  it("keeps the Input action when another presentation card is deleted", async () => {
    const { updateLineActions } = await saveAfterDeleting({
      _event: { detail: { actionType: "choice" } },
    });

    expect(updateLineActions).toHaveBeenCalledWith({
      lineId: "line-1",
      data: {
        dialogue: { content: [{ text: "What is your name?" }] },
        form: {
          resourceId: "layout-input",
          fields: { name: { variableId: "variable-name" } },
        },
      },
      replace: true,
    });
  });

  it("preserves dialogue content behind a clear marker when deleting from the line menu", async () => {
    const saveError = new Error("stop after assertion");
    const updateLineDialogueAction = vi.fn(async () => {
      throw saveError;
    });
    const selectedLine = {
      id: "line-1",
      actions: {
        dialogue: {
          ui: {
            resourceId: "dialogue-layout",
          },
          content: [{ text: "Keep writing" }],
        },
      },
    };
    const store = {
      ...editHistoryStore({ line: selectedLine }),
      selectDropdownMenu: vi.fn(() => ({
        actionsType: "dialogue",
        lineId: "line-1",
      })),
      selectSceneId: vi.fn(() => "scene-1"),
      hideDropdownMenu: vi.fn(),
      selectSelectedLineId: vi.fn(() => "line-1"),
      selectSelectedSectionId: vi.fn(() => "section-1"),
      selectSelectedLine: vi.fn(() => selectedLine),
      selectDraftSection: vi.fn(() => undefined),
    };

    await expect(
      handleDropdownMenuClickItem(
        {
          store,
          render: vi.fn(),
          i18n: {
            resourcePages: {},
            scenesPage: {},
            sceneEditorPage: {},
            commandLinePage: {},
          },
          subject: {
            dispatch: vi.fn(),
          },
          projectService: {
            updateLineDialogueAction,
          },
        },
        {
          _event: {
            detail: {
              item: {
                value: "delete-actions",
              },
            },
          },
        },
      ),
    ).rejects.toThrow("stop after assertion");

    expect(updateLineDialogueAction).toHaveBeenCalledWith({
      lineId: "line-1",
      dialogue: {
        clear: true,
      },
      preserve: ["dialogue.content"],
    });
  });

  it("debounces draft persistence on editor blur instead of flushing immediately", async () => {
    vi.useFakeTimers();
    const state = {
      draftSavePendingSinceAt: 0,
      draftSaveTimerId: undefined,
    };
    const store = {
      selectSkipNextEditorBlurDraftFlush: vi.fn(() => false),
      selectDraftSection: vi.fn(() => ({
        dirty: true,
        sceneId: "scene-1",
        sectionId: "section-1",
        lines: [
          {
            id: "line-1",
            actions: {
              dialogue: {
                content: [{ text: "Hello" }],
              },
            },
          },
        ],
      })),
      selectDraftSaveTimerId: vi.fn(() => state.draftSaveTimerId),
      clearDraftSaveTimer: vi.fn(() => {
        state.draftSaveTimerId = undefined;
      }),
      selectDraftSavePendingSinceAt: vi.fn(() => state.draftSavePendingSinceAt),
      setDraftSavePendingSinceAt: vi.fn(({ timestamp }) => {
        state.draftSavePendingSinceAt = timestamp;
      }),
      selectLastDraftFlushStartedAt: vi.fn(() => 0),
      setDraftSaveTimerId: vi.fn(({ timerId }) => {
        state.draftSaveTimerId = timerId;
      }),
    };
    const syncSectionLinesSnapshot = vi.fn(async () => {});

    try {
      handleEditorBlur({
        store,
        render: vi.fn(),
        projectService: {
          syncSectionLinesSnapshot,
        },
      });

      await vi.advanceTimersByTimeAsync(0);

      expect(store.setDraftSaveTimerId).toHaveBeenCalledTimes(1);
      expect(syncSectionLinesSnapshot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not copy control actions onto newly inserted draft lines", async () => {
    vi.useFakeTimers();
    const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
    const state = {
      draftSavePendingSinceAt: 0,
      draftSaveTimerId: undefined,
      selectedLineId: "line-1",
      draftSection: {
        sceneId: "scene-1",
        sectionId: "section-1",
        dirty: false,
        lines: [
          {
            id: "line-1",
            sectionId: "section-1",
            actions: {
              dialogue: {
                content: [{ text: "Hello" }],
              },
              control: {
                resourceId: "control-1",
                resourceType: "control",
              },
            },
          },
        ],
      },
    };
    const store = {
      ...editHistoryStore(),
      selectShouldReadOtherScenes: () => false,
      selectIsSectionsOverviewOpen: vi.fn(() => false),
      selectDraftSaveTimerId: vi.fn(() => state.draftSaveTimerId),
      clearDraftSaveTimer: vi.fn(() => {
        state.draftSaveTimerId = undefined;
      }),
      selectDraftSection: vi.fn(() => state.draftSection),
      setDraftSection: vi.fn(({ draftSection }) => {
        state.draftSection = draftSection;
      }),
      selectSelectedLineId: vi.fn(() => state.selectedLineId),
      setSelectedLineId: vi.fn(({ selectedLineId }) => {
        state.selectedLineId = selectedLineId;
      }),
      selectDraftSavePendingSinceAt: vi.fn(() => state.draftSavePendingSinceAt),
      setDraftSavePendingSinceAt: vi.fn(({ timestamp }) => {
        state.draftSavePendingSinceAt = timestamp;
      }),
      selectLastDraftFlushStartedAt: vi.fn(() => 0),
      setDraftSaveTimerId: vi.fn(({ timerId }) => {
        state.draftSaveTimerId = timerId;
      }),
    };

    globalThis.requestAnimationFrame = vi.fn(() => 1);

    try {
      await handleNewLine(
        {
          store,
          render: vi.fn(),
          subject: {
            dispatch: vi.fn(),
          },
          refs: {},
        },
        {
          _event: {
            detail: {
              lineId: "line-1",
              position: "after",
            },
          },
        },
      );

      expect(state.draftSection.lines).toHaveLength(2);
      expect(state.draftSection.lines[0].actions.control).toEqual({
        resourceId: "control-1",
        resourceType: "control",
      });
      expect(state.draftSection.lines[1].actions).toEqual({
        dialogue: {
          content: [{ text: "" }],
        },
      });
    } finally {
      vi.useRealTimers();
      if (previousRequestAnimationFrame === undefined) {
        delete globalThis.requestAnimationFrame;
      } else {
        globalThis.requestAnimationFrame = previousRequestAnimationFrame;
      }
    }
  });

  it.each([false, true])(
    "focuses the created line unless navigation supersedes it (moved=%s)",
    async (moved) => {
      const animationFrame = installAnimationFrameQueue();
      const state = {
        draftSavePendingSinceAt: 0,
        draftSaveTimerId: undefined,
        selectedLineId: "line-1",
        draftSection: {
          sceneId: "scene-1",
          sectionId: "section-1",
          dirty: false,
          lines: [
            {
              id: "line-1",
              sectionId: "section-1",
              actions: {
                dialogue: {
                  content: [{ text: "Hello" }],
                },
              },
            },
          ],
        },
      };
      const store = {
        ...editHistoryStore(),
        selectShouldReadOtherScenes: () => false,
        selectIsSectionsOverviewOpen: vi.fn(() => false),
        selectDraftSaveTimerId: vi.fn(() => state.draftSaveTimerId),
        clearDraftSaveTimer: vi.fn(() => {
          state.draftSaveTimerId = undefined;
        }),
        selectDraftSection: vi.fn(() => state.draftSection),
        setDraftSection: vi.fn(({ draftSection }) => {
          state.draftSection = draftSection;
        }),
        selectSelectedLineId: vi.fn(() => state.selectedLineId),
        setSelectedLineId: vi.fn(({ selectedLineId }) => {
          state.selectedLineId = selectedLineId;
        }),
        selectDraftSavePendingSinceAt: vi.fn(
          () => state.draftSavePendingSinceAt,
        ),
        setDraftSavePendingSinceAt: vi.fn(({ timestamp }) => {
          state.draftSavePendingSinceAt = timestamp;
        }),
        selectLastDraftFlushStartedAt: vi.fn(() => 0),
        setDraftSaveTimerId: vi.fn(({ timerId }) => {
          state.draftSaveTimerId = timerId;
        }),
      };
      const linesEditor = {
        focusContainer: vi.fn(),
        focusLine: vi.fn(),
        scrollLineIntoView: vi.fn(),
      };

      try {
        await handleNewLine(
          {
            store,
            render: vi.fn(),
            subject: {
              dispatch: vi.fn(),
            },
            refs: {
              linesEditor,
            },
          },
          {
            _event: {
              detail: {
                lineId: "line-1",
                position: "after",
              },
            },
          },
        );

        const createdLine = state.draftSection.lines[1];
        expect(state.selectedLineId).toBe(createdLine.id);
        if (moved) state.selectedLineId = "line-1";
        while (animationFrame.callbacks.length) {
          animationFrame.callbacks.shift()();
        }
        expect(linesEditor.focusLine).toHaveBeenCalledTimes(moved ? 0 : 1);
        if (!moved) {
          expect(linesEditor.focusLine).toHaveBeenCalledWith({
            sectionId: "section-1",
            lineId: createdLine.id,
            cursorPosition: 0,
          });
        }
        expect(linesEditor.focusContainer).not.toHaveBeenCalled();
      } finally {
        animationFrame.restore();
      }
    },
  );

  it("does not move the last section out of a scene", async () => {
    const store = {
      selectSectionMoveSceneDialog: vi.fn(() => ({
        sectionId: "section-1",
      })),
      selectSceneId: vi.fn(() => "scene-1"),
      selectWouldRemoveAllSections: vi.fn(() => true),
      hideSectionMoveSceneDialog: vi.fn(),
    };
    const moveSectionItem = vi.fn();
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
      projectService: {
        moveSectionItem,
      },
      appService: {
        ...createRetainedEditHistoryService(),
        showAlert: vi.fn(),
      },
    };

    await handleSectionMoveSceneFormActionClick(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            sceneId: "scene-2",
          },
        },
      },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "This scene must keep at least one section.",
      title: "Error",
    });
    expect(store.selectWouldRemoveAllSections).toHaveBeenCalledWith({
      sectionIds: ["section-1"],
    });
    expect(moveSectionItem).not.toHaveBeenCalled();
    expect(store.hideSectionMoveSceneDialog).not.toHaveBeenCalled();
  });

  it("selects the originating section when a line is clicked in another editor", () => {
    const state = {
      selectedSectionId: "section-1",
      selectedLineId: "line-1",
      payload: {
        sceneId: "scene-1",
        sectionId: "section-1",
        lineId: "line-1",
      },
    };
    const store = {
      selectSelectedSectionId: vi.fn(() => state.selectedSectionId),
      setSelectedSectionId: vi.fn(({ selectedSectionId }) => {
        state.selectedSectionId = selectedSectionId;
      }),
      selectSelectedLineId: vi.fn(() => state.selectedLineId),
      setSelectedLineId: vi.fn(({ selectedLineId }) => {
        state.selectedLineId = selectedLineId;
      }),
      selectScene: vi.fn(() => ({ sections: [] })),
    };
    const deps = {
      store,
      render: vi.fn(),
      subject: {
        dispatch: vi.fn(),
      },
      appService: {
        ...createRetainedEditHistoryService(),
        getPayload: vi.fn(() => state.payload),
        setPayload: vi.fn((payload) => {
          state.payload = payload;
        }),
      },
    };

    handleSelectedLineChanged(deps, {
      _event: {
        currentTarget: {
          dataset: {
            sectionId: "section-2",
          },
        },
        detail: {
          lineId: "line-3",
        },
      },
    });

    expect(state.selectedSectionId).toBe("section-2");
    expect(state.selectedLineId).toBe("line-3");
    expect(state.payload).toMatchObject({
      sectionId: "section-2",
      lineId: "line-3",
    });
    expect(deps.appService.setPayload).toHaveBeenCalledWith(
      expect.objectContaining({
        sectionId: "section-2",
        lineId: "line-3",
      }),
      { throttleMs: 250 },
    );
    expect(deps.render).toHaveBeenCalledOnce();
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "sceneEditor.renderCanvas",
      expect.objectContaining({ skipRender: true }),
    );
  });

  it("moves block selection to the next section without scroll animation", () => {
    const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });

    try {
      const state = {
        selectedSectionId: "section-1",
        selectedLineId: "line-2",
        payload: {
          sceneId: "scene-1",
          sectionId: "section-1",
          lineId: "line-2",
        },
      };
      const nextSectionEditor = {
        dataset: { sectionId: "section-2" },
        focusContainer: vi.fn(),
        scrollLineIntoView: vi.fn(),
      };
      const store = {
        selectSelectedSectionId: vi.fn(() => state.selectedSectionId),
        setSelectedSectionId: vi.fn(({ selectedSectionId }) => {
          state.selectedSectionId = selectedSectionId;
        }),
        selectSelectedLineId: vi.fn(() => state.selectedLineId),
        setSelectedLineId: vi.fn(({ selectedLineId }) => {
          state.selectedLineId = selectedLineId;
        }),
        selectScene: vi.fn(() => ({
          sections: [
            {
              id: "section-1",
              lines: [{ id: "line-1" }, { id: "line-2" }],
            },
            {
              id: "section-2",
              lines: [{ id: "line-3" }, { id: "line-4" }],
            },
          ],
        })),
      };
      const deps = {
        store,
        refs: {
          sectionEditor0: {
            dataset: { sectionId: "section-1" },
            focusContainer: vi.fn(),
            scrollLineIntoView: vi.fn(),
          },
          sectionEditor1: nextSectionEditor,
        },
        render: vi.fn(),
        subject: {
          dispatch: vi.fn(),
        },
        appService: {
          ...createRetainedEditHistoryService(),
          getPayload: vi.fn(() => state.payload),
          setPayload: vi.fn((payload) => {
            state.payload = payload;
          }),
        },
      };

      handleSelectedLineChanged(deps, {
        _event: {
          currentTarget: {
            dataset: {
              sectionId: "section-1",
            },
          },
          detail: {
            lineId: "line-2",
            mode: "block",
            navigationDirection: "down",
          },
        },
      });

      expect(state.selectedSectionId).toBe("section-2");
      expect(state.selectedLineId).toBe("line-3");
      expect(state.payload).toMatchObject({
        sectionId: "section-2",
        lineId: "line-3",
      });
      expect(deps.appService.setPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          sectionId: "section-2",
          lineId: "line-3",
        }),
        { throttleMs: 250 },
      );
      expect(deps.render).toHaveBeenCalledOnce();
      expect(nextSectionEditor.scrollLineIntoView).toHaveBeenCalledWith({
        lineId: "line-3",
        behavior: "instant",
      });
      expect(nextSectionEditor.focusContainer).toHaveBeenCalled();
      expect(deps.subject.dispatch).toHaveBeenCalledWith(
        "sceneEditor.renderCanvas",
        expect.objectContaining({
          skipRender: true,
          syncPresentationState: true,
        }),
      );
    } finally {
      if (previousRequestAnimationFrame === undefined) {
        delete globalThis.requestAnimationFrame;
      } else {
        globalThis.requestAnimationFrame = previousRequestAnimationFrame;
      }
    }
  });

  it("moves block selection to the previous section without scroll animation", () => {
    const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });

    try {
      const state = {
        selectedSectionId: "section-2",
        selectedLineId: "line-3",
        payload: {
          sceneId: "scene-1",
          sectionId: "section-2",
          lineId: "line-3",
        },
      };
      const previousSectionEditor = {
        dataset: { sectionId: "section-1" },
        focusContainer: vi.fn(),
        scrollLineIntoView: vi.fn(),
      };
      const store = {
        selectSelectedSectionId: vi.fn(() => state.selectedSectionId),
        setSelectedSectionId: vi.fn(({ selectedSectionId }) => {
          state.selectedSectionId = selectedSectionId;
        }),
        selectSelectedLineId: vi.fn(() => state.selectedLineId),
        setSelectedLineId: vi.fn(({ selectedLineId }) => {
          state.selectedLineId = selectedLineId;
        }),
        selectScene: vi.fn(() => ({
          sections: [
            {
              id: "section-1",
              lines: [{ id: "line-1" }, { id: "line-2" }],
            },
            {
              id: "section-2",
              lines: [{ id: "line-3" }, { id: "line-4" }],
            },
          ],
        })),
      };
      const deps = {
        store,
        refs: {
          sectionEditor0: previousSectionEditor,
          sectionEditor1: {
            dataset: { sectionId: "section-2" },
            focusContainer: vi.fn(),
            scrollLineIntoView: vi.fn(),
          },
        },
        render: vi.fn(),
        subject: {
          dispatch: vi.fn(),
        },
        appService: {
          ...createRetainedEditHistoryService(),
          getPayload: vi.fn(() => state.payload),
          setPayload: vi.fn((payload) => {
            state.payload = payload;
          }),
        },
      };

      handleSelectedLineChanged(deps, {
        _event: {
          currentTarget: {
            dataset: {
              sectionId: "section-2",
            },
          },
          detail: {
            lineId: "line-3",
            mode: "block",
            navigationDirection: "up",
          },
        },
      });

      expect(state.selectedSectionId).toBe("section-1");
      expect(state.selectedLineId).toBe("line-2");
      expect(state.payload).toMatchObject({
        sectionId: "section-1",
        lineId: "line-2",
      });
      expect(deps.appService.setPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          sectionId: "section-1",
          lineId: "line-2",
        }),
        { throttleMs: 250 },
      );
      expect(deps.render).toHaveBeenCalledOnce();
      expect(previousSectionEditor.scrollLineIntoView).toHaveBeenCalledWith({
        lineId: "line-2",
        behavior: "instant",
      });
      expect(previousSectionEditor.focusContainer).toHaveBeenCalled();
      expect(deps.subject.dispatch).toHaveBeenCalledWith(
        "sceneEditor.renderCanvas",
        expect.objectContaining({
          preserveAnimationPlayback: true,
          skipAnimations: true,
          skipRender: true,
          syncPresentationState: true,
        }),
      );
    } finally {
      if (previousRequestAnimationFrame === undefined) {
        delete globalThis.requestAnimationFrame;
      } else {
        globalThis.requestAnimationFrame = previousRequestAnimationFrame;
      }
    }
  });

  it("moves text selection from the last line to the next section first line", () => {
    const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });

    try {
      const state = {
        selectedSectionId: "section-1",
        selectedLineId: "line-2",
        payload: {
          sceneId: "scene-1",
          sectionId: "section-1",
          lineId: "line-2",
        },
      };
      const nextSectionEditor = {
        dataset: { sectionId: "section-2" },
        focusLine: vi.fn(),
        scrollLineIntoView: vi.fn(),
      };
      const store = {
        selectSelectedSectionId: vi.fn(() => state.selectedSectionId),
        setSelectedSectionId: vi.fn(({ selectedSectionId }) => {
          state.selectedSectionId = selectedSectionId;
        }),
        selectSelectedLineId: vi.fn(() => state.selectedLineId),
        setSelectedLineId: vi.fn(({ selectedLineId }) => {
          state.selectedLineId = selectedLineId;
        }),
        selectScene: vi.fn(() => ({
          sections: [
            {
              id: "section-1",
              lines: [{ id: "line-1" }, { id: "line-2" }],
            },
            {
              id: "section-2",
              lines: [{ id: "line-3" }, { id: "line-4" }],
            },
          ],
        })),
      };
      const deps = {
        store,
        refs: {
          sectionEditor0: {
            dataset: { sectionId: "section-1" },
            focusLine: vi.fn(),
            scrollLineIntoView: vi.fn(),
          },
          sectionEditor1: nextSectionEditor,
        },
        render: vi.fn(),
        subject: {
          dispatch: vi.fn(),
        },
        appService: {
          ...createRetainedEditHistoryService(),
          getPayload: vi.fn(() => state.payload),
          setPayload: vi.fn((payload) => {
            state.payload = payload;
          }),
        },
      };

      handleSelectedLineChanged(deps, {
        _event: {
          currentTarget: {
            dataset: {
              sectionId: "section-1",
            },
          },
          detail: {
            lineId: "line-2",
            mode: "text-editor",
            cursorPosition: 6,
            navigationDirection: "down",
            isBoundaryNavigation: true,
          },
        },
      });

      expect(state.selectedSectionId).toBe("section-2");
      expect(state.selectedLineId).toBe("line-3");
      expect(state.payload).toMatchObject({
        sectionId: "section-2",
        lineId: "line-3",
      });
      expect(nextSectionEditor.scrollLineIntoView).toHaveBeenCalledWith({
        lineId: "line-3",
        behavior: "auto",
      });
      expect(nextSectionEditor.focusLine).toHaveBeenCalledWith({
        sectionId: "section-2",
        lineId: "line-3",
        cursorPosition: 6,
        goalColumn: 6,
        direction: "down",
      });
      expect(deps.render).toHaveBeenCalledOnce();
    } finally {
      if (previousRequestAnimationFrame === undefined) {
        delete globalThis.requestAnimationFrame;
      } else {
        globalThis.requestAnimationFrame = previousRequestAnimationFrame;
      }
    }
  });

  it("does not focus a stale text boundary target after selection changes before the frame", () => {
    const animationFrame = installAnimationFrameQueue();

    try {
      const state = {
        selectedSectionId: "section-1",
        selectedLineId: "line-2",
        payload: {
          sceneId: "scene-1",
          sectionId: "section-1",
          lineId: "line-2",
        },
      };
      const nextSectionEditor = {
        dataset: { sectionId: "section-2" },
        focusLine: vi.fn(),
        scrollLineIntoView: vi.fn(),
      };
      const store = {
        selectSelectedSectionId: vi.fn(() => state.selectedSectionId),
        setSelectedSectionId: vi.fn(({ selectedSectionId }) => {
          state.selectedSectionId = selectedSectionId;
        }),
        selectSelectedLineId: vi.fn(() => state.selectedLineId),
        setSelectedLineId: vi.fn(({ selectedLineId }) => {
          state.selectedLineId = selectedLineId;
        }),
        selectScene: vi.fn(() => ({
          sections: [
            {
              id: "section-1",
              lines: [{ id: "line-1" }, { id: "line-2" }],
            },
            {
              id: "section-2",
              lines: [{ id: "line-3" }, { id: "line-4" }],
            },
          ],
        })),
      };
      const deps = {
        store,
        refs: {
          sectionEditor0: {
            dataset: { sectionId: "section-1" },
            focusLine: vi.fn(),
            scrollLineIntoView: vi.fn(),
          },
          sectionEditor1: nextSectionEditor,
        },
        render: vi.fn(),
        subject: {
          dispatch: vi.fn(),
        },
        appService: {
          ...createRetainedEditHistoryService(),
          getPayload: vi.fn(() => state.payload),
          setPayload: vi.fn((payload) => {
            state.payload = payload;
          }),
        },
      };

      handleSelectedLineChanged(deps, {
        _event: {
          currentTarget: {
            dataset: {
              sectionId: "section-1",
            },
          },
          detail: {
            lineId: "line-2",
            mode: "text-editor",
            cursorPosition: 6,
            navigationDirection: "down",
            isBoundaryNavigation: true,
          },
        },
      });

      expect(state.selectedSectionId).toBe("section-2");
      expect(state.selectedLineId).toBe("line-3");

      state.selectedSectionId = "section-1";
      state.selectedLineId = "line-1";
      animationFrame.callbacks.shift()();

      expect(nextSectionEditor.scrollLineIntoView).not.toHaveBeenCalled();
      expect(nextSectionEditor.focusLine).not.toHaveBeenCalled();
    } finally {
      animationFrame.restore();
    }
  });

  it("moves text selection from the first line to the previous section last line", () => {
    const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });

    try {
      const state = {
        selectedSectionId: "section-2",
        selectedLineId: "line-3",
        payload: {
          sceneId: "scene-1",
          sectionId: "section-2",
          lineId: "line-3",
        },
      };
      const previousSectionEditor = {
        dataset: { sectionId: "section-1" },
        focusLine: vi.fn(),
        scrollLineIntoView: vi.fn(),
      };
      const store = {
        selectSelectedSectionId: vi.fn(() => state.selectedSectionId),
        setSelectedSectionId: vi.fn(({ selectedSectionId }) => {
          state.selectedSectionId = selectedSectionId;
        }),
        selectSelectedLineId: vi.fn(() => state.selectedLineId),
        setSelectedLineId: vi.fn(({ selectedLineId }) => {
          state.selectedLineId = selectedLineId;
        }),
        selectScene: vi.fn(() => ({
          sections: [
            {
              id: "section-1",
              lines: [{ id: "line-1" }, { id: "line-2" }],
            },
            {
              id: "section-2",
              lines: [{ id: "line-3" }, { id: "line-4" }],
            },
          ],
        })),
      };
      const deps = {
        store,
        refs: {
          sectionEditor0: previousSectionEditor,
          sectionEditor1: {
            dataset: { sectionId: "section-2" },
            focusLine: vi.fn(),
            scrollLineIntoView: vi.fn(),
          },
        },
        render: vi.fn(),
        subject: {
          dispatch: vi.fn(),
        },
        appService: {
          ...createRetainedEditHistoryService(),
          getPayload: vi.fn(() => state.payload),
          setPayload: vi.fn((payload) => {
            state.payload = payload;
          }),
        },
      };

      handleSelectedLineChanged(deps, {
        _event: {
          currentTarget: {
            dataset: {
              sectionId: "section-2",
            },
          },
          detail: {
            lineId: "line-3",
            mode: "text-editor",
            cursorPosition: 4,
            navigationDirection: "up",
            isBoundaryNavigation: true,
          },
        },
      });

      expect(state.selectedSectionId).toBe("section-1");
      expect(state.selectedLineId).toBe("line-2");
      expect(state.payload).toMatchObject({
        sectionId: "section-1",
        lineId: "line-2",
      });
      expect(previousSectionEditor.scrollLineIntoView).toHaveBeenCalledWith({
        lineId: "line-2",
        behavior: "auto",
      });
      expect(previousSectionEditor.focusLine).toHaveBeenCalledWith({
        sectionId: "section-1",
        lineId: "line-2",
        cursorPosition: 4,
        goalColumn: 4,
        direction: "up",
      });
      expect(deps.render).toHaveBeenCalledOnce();
    } finally {
      if (previousRequestAnimationFrame === undefined) {
        delete globalThis.requestAnimationFrame;
      } else {
        globalThis.requestAnimationFrame = previousRequestAnimationFrame;
      }
    }
  });

  it("opens section create dialog with below placement from the section menu", async () => {
    const store = {
      selectDropdownMenu: vi.fn(() => ({
        sectionId: "section-1",
      })),
      hideDropdownMenu: vi.fn(),
      selectScene: vi.fn(() => ({
        sections: [{ id: "section-1" }, { id: "section-2" }],
      })),
      showSectionCreateDialog: vi.fn(),
      selectSceneId: vi.fn(() => "scene-1"),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      projectService: {},
      subject: {
        dispatch: vi.fn(),
      },
      appService: {},
    };

    await handleDropdownMenuClickItem(deps, {
      _event: {
        detail: {
          item: {
            value: "add-section-below",
          },
        },
      },
    });

    expect(store.hideDropdownMenu).toHaveBeenCalledOnce();
    expect(store.showSectionCreateDialog).toHaveBeenCalledWith({
      defaultName: "Section 3",
      placementPosition: "after",
      placementTargetSectionId: "section-1",
    });
    expect(deps.render).toHaveBeenCalledOnce();
  });

  it("opens an add-section dropdown from empty space below the sections", () => {
    const store = {
      selectIsSectionsOverviewOpen: vi.fn(() => false),
      showAddSectionDropdownMenu: vi.fn(),
    };
    const render = vi.fn();
    const event = {
      target: {
        closest: vi.fn(() => null),
      },
      clientX: 120,
      clientY: 240,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };

    handleSectionsEmptySpaceContextMenu({ store, render }, { _event: event });

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(store.showAddSectionDropdownMenu).toHaveBeenCalledWith({
      position: { x: 120, y: 240 },
    });
    expect(render).toHaveBeenCalledOnce();
  });

  it("keeps existing context-menu behavior inside a section", () => {
    const store = {
      selectIsSectionsOverviewOpen: vi.fn(() => false),
      showAddSectionDropdownMenu: vi.fn(),
    };
    const render = vi.fn();
    const event = {
      target: {
        closest: vi.fn(() => ({ dataset: { sectionBlockId: "section-1" } })),
      },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };

    handleSectionsEmptySpaceContextMenu({ store, render }, { _event: event });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(store.showAddSectionDropdownMenu).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  it("opens the section create dialog from the empty-space dropdown", async () => {
    const store = {
      selectDropdownMenu: vi.fn(() => ({ sectionId: null })),
      hideDropdownMenu: vi.fn(),
      selectScene: vi.fn(() => ({
        sections: [{ id: "section-1" }, { id: "section-2" }],
      })),
      showSectionCreateDialog: vi.fn(),
      selectSceneId: vi.fn(() => "scene-1"),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      projectService: {},
      subject: {
        dispatch: vi.fn(),
      },
      appService: {},
    };

    await handleDropdownMenuClickItem(deps, {
      _event: {
        detail: {
          item: {
            value: "add-section",
          },
        },
      },
    });

    expect(store.hideDropdownMenu).toHaveBeenCalledOnce();
    expect(store.showSectionCreateDialog).toHaveBeenCalledWith({
      defaultName: "Section 3",
    });
    expect(deps.render).toHaveBeenCalledOnce();
  });
});

describe("sceneEditorLexical.handlers refused section commands", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The command layer words this refusal in English, for logs.
  const sectionReferencedResult = () => ({
    valid: false,
    error: {
      message:
        "This section can't be deleted because another section references it.",
      code: "section_referenced",
      details: {
        sceneId: "scene-2",
        sceneName: "Scene 2",
        sectionId: "section-2",
        sectionName: "Branch",
        lineId: "line-1",
        referencedSectionId: "section-1",
      },
    },
  });

  const menuItemPayload = (value) => ({
    _event: { detail: { item: { value } } },
  });

  const createSectionMenuDeps = ({
    i18n = EN_I18N,
    sectionId = "section-1",
    projectService,
  }) => ({
    i18n,
    store: {
      selectDropdownMenu: vi.fn(() => ({ sectionId })),
      hideDropdownMenu: vi.fn(),
      selectSceneId: vi.fn(() => "scene-1"),
      selectSelectedSectionId: vi.fn(() => sectionId),
      selectScene: vi.fn(() => ({
        sections: [{ id: "section-1" }, { id: "section-2" }],
      })),
      setSelectedSectionId: vi.fn(),
      selectDraftSaveTimerId: vi.fn(() => undefined),
      selectDraftSectionBySectionId: vi.fn(() => ({
        sceneId: "scene-1",
        sectionId,
        dirty: false,
        lines: [],
      })),
      selectPendingDraftSections: vi.fn(() => []),
      setDraftSavePendingSinceAt: vi.fn(),
    },
    render: vi.fn(),
    refs: {},
    projectService: { getRepositoryState: vi.fn(), ...projectService },
    subject: { dispatch: vi.fn() },
    appService: { showAlert: vi.fn() },
  });

  // After a command succeeds the page reloads the saved project, reselects a
  // section and redraws the canvas. None of that applies to a refused one.
  const expectNothingFollowedTheFailedSave = ({
    store,
    projectService,
    subject,
  }) => {
    expect(projectService.getRepositoryState).not.toHaveBeenCalled();
    expect(store.setSelectedSectionId).not.toHaveBeenCalled();
    expect(subject.dispatch).not.toHaveBeenCalled();
  };

  const deleteReferencedSection = async (i18n) => {
    const deps = createSectionMenuDeps({
      i18n,
      projectService: {
        deleteSectionItem: vi.fn(async () => sectionReferencedResult()),
      },
    });

    await expect(
      handleDropdownMenuClickItem(deps, menuItemPayload("delete-section")),
    ).resolves.toBeUndefined();

    expect(
      deps.projectService.deleteSectionItem,
    ).toHaveBeenCalledExactlyOnceWith({
      sceneId: "scene-1",
      sectionIds: ["section-1"],
    });
    expect(deps.store.hideDropdownMenu).toHaveBeenCalledOnce();
    expect(deps.render.mock.invocationCallOrder[0]).toBeLessThan(
      deps.appService.showAlert.mock.invocationCallOrder[0],
    );
    expectNothingFollowedTheFailedSave(deps);
    return deps;
  };

  it("tells the user a referenced section can't be deleted, and ends the action without throwing", async () => {
    const { appService } = await deleteReferencedSection(EN_I18N);

    expect(appService.showAlert).toHaveBeenCalledExactlyOnceWith({
      message:
        "This section can't be deleted because another section links to it. Remove those links first.",
      title: "Error",
    });
  });

  it.each([
    ["Spanish", ES_I18N],
    ["Japanese", JA_I18N],
    ["Thai", TH_I18N],
    ["Russian", RU_I18N],
    ["Portuguese", PT_I18N],
    ["French", FR_I18N],
    ["Vietnamese", VI_I18N],
    ["Indonesian", ID_I18N],
    ["Ukrainian", UK_I18N],
    ["Italian", IT_I18N],
    ["Polish", PL_I18N],
    ["Simplified Chinese", ZH_HANS_I18N],
  ])(
    "tells the user in %s that a referenced section can't be deleted",
    async (_language, i18n) => {
      const { appService } = await deleteReferencedSection(i18n);
      const copy = selectSceneEditorCopy(i18n);

      expect(appService.showAlert).toHaveBeenCalledExactlyOnceWith({
        message: copy.cannotDeleteReferencedSection,
        title: copy.errorTitle,
      });
      expect(copy.cannotDeleteReferencedSection).not.toBe(
        EN_I18N.sceneEditorPage.cannotDeleteReferencedSection,
      );
    },
  );

  it("leads with the localized fallback and adds the technical details for any other refusal", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const deps = createSectionMenuDeps({
      i18n: JA_I18N,
      projectService: {
        deleteSectionItem: vi.fn(async () => ({
          valid: false,
          error: {
            message: "Section store is read-only.",
            code: "store_read_only",
          },
        })),
      },
    });
    const copy = selectSceneEditorCopy(JA_I18N);

    await expect(
      handleDropdownMenuClickItem(deps, menuItemPayload("delete-section")),
    ).resolves.toBeUndefined();

    expect(deps.appService.showAlert).toHaveBeenCalledExactlyOnceWith({
      message: `${copy.failedDeleteSection}\n\n${copy.errorDetailsLabel}\nSection store is read-only.`,
      title: copy.errorTitle,
    });
    expect(consoleError).toHaveBeenCalledOnce();
    expectNothingFollowedTheFailedSave(deps);
  });

  it("shows only the localized fallback when a refusal says nothing more", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = createSectionMenuDeps({
      projectService: {
        deleteSectionItem: vi.fn(async () => ({ valid: false })),
      },
    });

    await expect(
      handleDropdownMenuClickItem(deps, menuItemPayload("delete-section")),
    ).resolves.toBeUndefined();

    expect(deps.appService.showAlert).toHaveBeenCalledExactlyOnceWith({
      message: "Failed to delete section",
      title: "Error",
    });
    expectNothingFollowedTheFailedSave(deps);
  });

  it("still throws when saving fails unexpectedly", async () => {
    const storageError = new Error("storage unavailable");
    const deps = createSectionMenuDeps({
      projectService: {
        deleteSectionItem: vi.fn(async () => {
          throw storageError;
        }),
      },
    });

    await expect(
      handleDropdownMenuClickItem(deps, menuItemPayload("delete-section")),
    ).rejects.toBe(storageError);

    expectNothingFollowedTheFailedSave(deps);
  });

  it("ends a refused section duplicate without throwing, with the menu drawn closed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = createSectionMenuDeps({
      projectService: {
        duplicateSectionItem: vi.fn(async () => ({
          valid: false,
          error: { message: "Section not found." },
        })),
      },
    });

    await expect(
      handleDropdownMenuClickItem(deps, menuItemPayload("duplicate-section")),
    ).resolves.toBeUndefined();

    expect(deps.appService.showAlert).toHaveBeenCalledExactlyOnceWith({
      message: "Failed to duplicate section\n\nDetails:\nSection not found.",
      title: "Error",
    });
    expect(deps.store.hideDropdownMenu).toHaveBeenCalledOnce();
    expect(deps.render).toHaveBeenCalled();
    expectNothingFollowedTheFailedSave(deps);
  });

  it("ends a refused section move within the scene without throwing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = createSectionMenuDeps({
      sectionId: "section-2",
      projectService: {
        moveSectionItem: vi.fn(async () => ({
          valid: false,
          error: { message: "Target section not found." },
        })),
      },
    });

    await expect(
      handleDropdownMenuClickItem(deps, menuItemPayload("move-section-up")),
    ).resolves.toBeUndefined();

    expect(deps.projectService.moveSectionItem).toHaveBeenCalledExactlyOnceWith(
      {
        sectionId: "section-2",
        position: "before",
        positionTargetId: "section-1",
      },
    );
    expect(deps.appService.showAlert).toHaveBeenCalledExactlyOnceWith({
      message: "Failed to move section\n\nDetails:\nTarget section not found.",
      title: "Error",
    });
    expect(deps.render).toHaveBeenCalledOnce();
    expectNothingFollowedTheFailedSave(deps);
  });

  it("ends a refused section move to another scene without throwing, with the dialog drawn closed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = {
      selectSectionMoveSceneDialog: vi.fn(() => ({ sectionId: "section-1" })),
      selectSceneId: vi.fn(() => "scene-1"),
      selectWouldRemoveAllSections: vi.fn(() => false),
      hideSectionMoveSceneDialog: vi.fn(),
      setSelectedSectionId: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      subject: { dispatch: vi.fn() },
      projectService: {
        getRepositoryState: vi.fn(),
        moveSectionItem: vi.fn(async () => ({
          valid: false,
          error: { message: "Scene not found." },
        })),
      },
      appService: { showAlert: vi.fn() },
    };

    await expect(
      handleSectionMoveSceneFormActionClick(deps, {
        _event: {
          detail: { actionId: "submit", values: { sceneId: "scene-2" } },
        },
      }),
    ).resolves.toBeUndefined();

    expect(deps.appService.showAlert).toHaveBeenCalledExactlyOnceWith({
      message: "Failed to move section\n\nDetails:\nScene not found.",
      title: "Error",
    });
    expect(store.hideSectionMoveSceneDialog).toHaveBeenCalledOnce();
    expect(deps.render).toHaveBeenCalledOnce();
    expectNothingFollowedTheFailedSave(deps);
  });

  describe("from the command line", () => {
    const createCommandLineDeps = ({ updateLineActions }) => ({
      i18n: EN_I18N,
      store: {
        ...editHistoryStore({ line: { id: "line-2", actions: {} } }),
        selectActionTargetLineId: vi.fn(() => "line-2"),
        selectSelectedLineId: vi.fn(() => "line-1"),
        selectDraftSection: vi.fn(() => undefined),
        setSelectedLineId: vi.fn(),
        clearActionTargetLineId: vi.fn(),
        clearTemporaryPresentationState: vi.fn(),
        setSelectedSectionId: vi.fn(),
      },
      render: vi.fn(),
      subject: { dispatch: vi.fn() },
      projectService: { getRepositoryState: vi.fn(), updateLineActions },
      appService: { showAlert: vi.fn() },
    });

    it("ends a refused section transition without throwing", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const deps = createCommandLineDeps({
        updateLineActions: vi.fn(async () => ({
          valid: false,
          error: { message: "Section not found." },
        })),
      });

      await expect(
        handleCommandLineSubmit(deps, {
          _event: {
            detail: {
              sectionTransition: { sceneId: "scene-1", sectionId: "section-9" },
            },
          },
        }),
      ).resolves.toBeUndefined();

      expect(deps.appService.showAlert).toHaveBeenCalledExactlyOnceWith({
        message:
          "Failed to save section transition\n\nDetails:\nSection not found.",
        title: "Error",
      });
      // The dialog hides on submit, so its line is let go: undo stays usable.
      expect(deps.store.clearActionTargetLineId).toHaveBeenCalledOnce();
      expect(deps.render).not.toHaveBeenCalled();
      expectNothingFollowedTheFailedSave(deps);
    });

    it("ends the temporary preview of a refused line action without throwing", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const deps = createCommandLineDeps({
        updateLineActions: vi.fn(async () => ({
          valid: false,
          error: { message: "Resource not found." },
        })),
      });

      await expect(
        handleCommandLineSubmit(deps, {
          _event: {
            detail: { background: { resourceId: "bg-school" } },
          },
        }),
      ).resolves.toBeUndefined();

      expect(deps.appService.showAlert).toHaveBeenCalledExactlyOnceWith({
        message: "Failed to save line actions\n\nDetails:\nResource not found.",
        title: "Error",
      });
      expect(deps.store.clearTemporaryPresentationState).toHaveBeenCalledOnce();
      expect(deps.subject.dispatch).toHaveBeenCalledExactlyOnceWith(
        "sceneEditor.renderCanvas",
        {
          preserveAnimationPlayback: true,
          skipRender: true,
          skipAnimations: true,
        },
      );
      // The dialog hides on submit, so its line is let go: undo stays usable.
      expect(deps.store.clearActionTargetLineId).toHaveBeenCalledOnce();
      expect(deps.render).not.toHaveBeenCalled();
      expect(deps.projectService.getRepositoryState).not.toHaveBeenCalled();
    });

    it.each([
      [
        "a section transition",
        { sectionTransition: { sceneId: "scene-1", sectionId: "section-2" } },
      ],
      ["a pushed overlay", { pushOverlay: { resourceId: "layout-1" } }],
      ["a popped overlay", { popOverlay: {} }],
    ])(
      "renders the canvas through the canvas render queue after saving %s",
      async (_name, detail) => {
        vi.useFakeTimers();
        try {
          const deps = createCommandLineDeps({
            updateLineActions: vi.fn(async () => ({ valid: true })),
          });
          Object.assign(deps.store, {
            selectSceneId: vi.fn(() => undefined),
            selectSelectedSectionId: vi.fn(() => undefined),
            setRepositoryState: vi.fn(),
            setDomainState: vi.fn(),
            setRepositoryRevision: vi.fn(),
            clearDraftSection: vi.fn(),
            setSectionLineChanges: vi.fn(),
            selectShouldReadOtherScenes: () => false,
          });
          Object.assign(deps.projectService, {
            getDomainState: vi.fn(),
            getRepositoryRevision: vi.fn(),
          });
          // Refreshing after the save reads the scene's line changes.
          deps.graphicsService = {
            engineSelectSectionLineChanges: vi.fn(() => ({ lines: [] })),
          };
          await handleCommandLineSubmit(deps, { _event: { detail } });

          // The queue reports a failed render and alerts once, which a render
          // started from a timer could not do.
          expect(deps.subject.dispatch).toHaveBeenCalledExactlyOnceWith(
            "sceneEditor.renderCanvas",
            {},
          );
          expect(vi.getTimerCount()).toBe(0);
        } finally {
          vi.useRealTimers();
        }
      },
    );
  });
});
