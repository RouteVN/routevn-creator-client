import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import {
  handleAppVersionMenuClickItem,
  handleBeforeMount,
  handleDropdownMenuClickItem,
  handleImportSourceMenuClickItem,
  handleMobileActionMenuClickItem,
  handleNewsButtonClick,
  handleNewsCardOpenPost,
  handleNewsDialogClose,
  handleProjectsClick,
} from "../../src/pages/projects/projects.handlers.js";
import * as projectsStore from "../../src/pages/projects/projects.store.js";
import {
  createAnnouncement,
  createFeed,
  createNews,
  settle,
} from "../news/newsHarness.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewYaml } from "../support/renderView.js";

// The Projects page on its real store, with the real news behind it.
const openProjects = async ({ hasBody = true, platform = "web" } = {}) => {
  let state = projectsStore.createInitialState();
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return projectsStore[name]({ state, i18n: EN_I18N }, payload);
        }
        state = produce(state, (draft) => {
          projectsStore[name]({ state: draft }, payload);
        });
      },
    },
  );
  const { news, subject } = await createNews({
    feed: createFeed([
      createAnnouncement("important", {
        hasBody,
        buttons: [
          {
            id: "read",
            label: "Read",
            variant: "pr",
            action: { type: "OPEN_POST", postId: "important" },
          },
        ],
      }),
    ]),
  });
  const deps = {
    props: {},
    store,
    subject,
    i18n: EN_I18N,
    render: vi.fn(),
    appService: {
      ...news,
      getPlatform: () => platform,
      getAppVersion: () => "1.0.0",
      getCachedProjects: () => [],
      getTheme: () => "dark",
      getUserConfig: () => undefined,
      runWhenIdle: async (showUI) => showUI(),
      showFormDialog: vi.fn(async () => ({ actionId: "read" })),
      showAlert: vi.fn(async () => {}),
      openUrl: vi.fn(async () => {}),
    },
    locale: { current: () => "en" },
  };
  const cleanup = handleBeforeMount(deps);
  return {
    cleanup,
    deps,
    news,
    store,
    html: () =>
      renderViewYaml("src/pages/projects/projects.view.yaml", {
        ...projectsStore.selectViewData({ state, i18n: EN_I18N }),
        i18n: EN_I18N,
      }),
  };
};

const menuItem = (value) => ({ _event: { detail: { item: { value } } } });

describe("news on Projects", () => {
  it("opens on the list from the bell, and closes", async () => {
    const { cleanup, deps, html } = await openProjects();
    expect(html()).toContain('aria-label="RouteVN News"');
    expect(html()).not.toContain("rvn-news-dialog");

    handleNewsButtonClick(deps);
    expect(html()).toContain("rvn-news-dialog");
    handleNewsDialogClose(deps);
    expect(html()).not.toContain("rvn-news-dialog");
    cleanup();
  });

  it("opens on the card's post, and then on the list again", async () => {
    const { cleanup, deps, store } = await openProjects();
    const openPostId = () => store.selectViewData().newsDialog.postId;

    handleNewsCardOpenPost(deps, {
      _event: { detail: { postId: "important" } },
    });
    expect(openPostId()).toBe("important");
    handleNewsDialogClose(deps);
    handleNewsButtonClick(deps);
    expect(openPostId()).toBeUndefined();
    cleanup();
  });

  it("holds the big announcement while one of its dialogs is open", async () => {
    const { cleanup, deps, news, store } = await openProjects();
    store.openTemplateDialog();
    expect(store.selectIsBusy()).toBe(true);
    await news.refreshNews();
    await settle();
    expect(deps.appService.showFormDialog).not.toHaveBeenCalled();

    store.closeTemplateDialog();
    await vi.waitFor(() => {
      expect(deps.appService.showFormDialog).toHaveBeenCalledTimes(1);
      expect(store.selectViewData().newsDialog).toEqual({
        isOpen: true,
        postId: "important",
      });
    });
    cleanup();
  });

  it("holds the big announcement while a project opens", async () => {
    const { cleanup, deps, news, store } = await openProjects();
    let failOpening;
    deps.projectService = {
      ensureProjectCompatibleById: () =>
        new Promise((_resolve, reject) => {
          failOpening = reject;
        }),
    };
    const opening = handleProjectsClick(deps, {
      _event: { currentTarget: { dataset: { projectId: "project-1" } } },
    });
    await news.refreshNews();
    await settle();
    expect(deps.appService.showFormDialog).not.toHaveBeenCalled();

    failOpening(new Error("The project is gone"));
    await opening;
    expect(store.selectIsBusy()).toBe(false);
    await vi.waitFor(() =>
      expect(deps.appService.showFormDialog).toHaveBeenCalledTimes(1),
    );
    cleanup();
  });

  it("holds the big announcement while help is open over it", async () => {
    const { cleanup, deps, news } = await openProjects();
    deps.props.isHelpOpen = true;
    await news.refreshNews();
    await settle();
    expect(deps.appService.showFormDialog).not.toHaveBeenCalled();

    deps.props.isHelpOpen = false;
    await vi.waitFor(() =>
      expect(deps.appService.showFormDialog).toHaveBeenCalledTimes(1),
    );
    cleanup();
  });

  // Each waits for something outside the page, with no dialog of it open.
  it.each([
    [
      "a folder is picked to import",
      "openFolderPicker",
      (deps) =>
        handleImportSourceMenuClickItem(deps, menuItem("import-folder")),
    ],
    [
      "a folder is picked to import, on a phone",
      "openFolderPicker",
      (deps) =>
        handleMobileActionMenuClickItem(deps, menuItem("import-folder")),
    ],
    [
      "a place is picked to export to",
      "saveFilePicker",
      (deps) => {
        deps.store.openDropdownMenu({
          x: 0,
          y: 0,
          scope: "local",
          projectId: "project-1",
          items: [],
        });
        return handleDropdownMenuClickItem(deps, menuItem("export"));
      },
    ],
    [
      "updates are looked for",
      "checkForUpdates",
      (deps) => handleAppVersionMenuClickItem(deps, menuItem("check-update")),
    ],
  ])("holds the big announcement while %s", async (_name, waitsFor, start) => {
    const { cleanup, deps, news, store } = await openProjects({
      platform: "tauri",
    });
    let fail;
    const wait = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error("It failed"));
        }),
    );
    deps.appService[waitsFor] = wait;
    deps.appService.getUpdatesEnabled = () => true;
    deps.projectService = { [waitsFor]: wait };
    deps.updaterService = { isSupported: () => true, [waitsFor]: wait };

    const task = start(deps).catch(() => {});
    await news.refreshNews();
    await settle();
    expect(wait).toHaveBeenCalledTimes(1);
    expect(deps.appService.showFormDialog).not.toHaveBeenCalled();

    fail();
    await task;
    expect(store.selectIsBusy()).toBe(false);
    await vi.waitFor(() =>
      expect(deps.appService.showFormDialog).toHaveBeenCalledTimes(1),
    );
    cleanup();
  });

  it("opens an announced post without a body in the browser", async () => {
    const { cleanup, deps, news, store } = await openProjects({
      hasBody: false,
    });
    await news.refreshNews();
    await vi.waitFor(() =>
      expect(deps.appService.openUrl).toHaveBeenCalledWith(
        "https://routevn.com/en/blog/important",
      ),
    );
    expect(store.selectViewData().newsDialog.isOpen).toBe(false);
    cleanup();
  });
});
