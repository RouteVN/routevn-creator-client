import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountNewsAnnouncement } from "../../src/pages/projects/support/newsAnnouncement.js";
import {
  createAnnouncement,
  createDb,
  createFeed,
  createNews,
  createPost,
} from "../news/newsHarness.js";
import { EN_I18N } from "../support/i18n.js";

const button = (id, action, fields = {}) => ({
  id,
  label: id,
  variant: "se",
  action,
  ...fields,
});

let cleanups;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  cleanups = [];
});

afterEach(() => {
  cleanups.forEach((cleanup) => cleanup());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pass = (ms = 600) => vi.advanceTimersByTimeAsync(ms);

/** Projects with the real news behind it and the app's form dialog faked. */
const openProjects = async ({ buttons, db, platform = "tauri" } = {}) => {
  const { news, server, subject } = await createNews({
    db,
    feed: createFeed([createAnnouncement("important", { buttons })]),
  });
  const page = { isBusy: false, isDialogOpen: false };
  const dialogs = [];
  const appService = {
    ...news,
    getPlatform: () => platform,
    openUrl: vi.fn(async () => {}),
    // As the app's global dialogs do it: once none is open.
    runWhenIdle: vi.fn(async (showUI) => {
      while (page.isDialogOpen) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return showUI();
    }),
    showFormDialog: vi.fn(
      (options) =>
        new Promise((resolve) => {
          dialogs.push({
            options,
            close: async (actionId) => {
              resolve(actionId ? { actionId } : undefined);
              await pass();
            },
          });
        }),
    ),
  };
  const deps = {
    appService,
    subject,
    i18n: EN_I18N,
    updaterService: { checkForUpdates: vi.fn(async () => {}) },
  };
  const openPost = vi.fn();
  const cleanup = mountNewsAnnouncement(deps, {
    isBusy: () => page.isBusy,
    openPost,
  });
  cleanups.push(cleanup);
  return { cleanup, deps, dialogs, news, openPost, page, server };
};

describe("the big announcement on Projects", () => {
  it("shows once the news is refreshed, with its own buttons", async () => {
    const { dialogs, news } = await openProjects({
      buttons: [
        button("later", { type: "CLOSE" }, { align: "left" }),
        button("read", { type: "OPEN_POST", postId: "important" }),
      ],
    });
    await pass();
    expect(dialogs).toHaveLength(0);

    await news.refreshNews();
    await pass();
    expect(dialogs).toHaveLength(1);
    const { form, mount } = dialogs[0].options;
    expect(form.actions).toEqual({
      layout: "split",
      buttons: [
        { id: "later", label: "later", variant: "se", align: "left" },
        { id: "read", label: "read", variant: "se" },
      ],
    });

    const content = {};
    const append = vi.fn();
    const style = {};
    mount({ ownerDocument: { createElement: () => content }, append, style });
    expect(style.display).toBe("block");
    expect(content.post.id).toBe("important");
    expect(content.slot).toBe(form.fields[0].slot);
    expect(append).toHaveBeenCalledWith(content);
  });

  it("waits while the page or the app shows something else", async () => {
    const { dialogs, news, page } = await openProjects();
    page.isBusy = true;
    await news.refreshNews();
    await pass(3000);
    expect(dialogs).toHaveLength(0);

    page.isBusy = false;
    page.isDialogOpen = true;
    await pass(3000);
    expect(dialogs).toHaveLength(0);

    page.isDialogOpen = false;
    await pass();
    expect(dialogs).toHaveLength(1);
  });

  it.each([
    ["its button", "ok"],
    ["Escape or a tap outside", undefined],
  ])("never shows again once closed with %s", async (_how, actionId) => {
    const db = createDb();
    const first = await openProjects({ db });
    await first.news.refreshNews();
    await pass();
    await first.dialogs[0].close(actionId);
    await first.news.refreshNews();
    await pass(3000);
    expect(first.dialogs).toHaveLength(1);

    const second = await openProjects({ db });
    await second.news.refreshNews();
    await pass(3000);
    expect(second.dialogs).toHaveLength(0);
  });

  it("doesn't show on another page", async () => {
    const { cleanup, dialogs, news } = await openProjects();
    cleanup();
    await news.refreshNews();
    await pass(3000);

    expect(dialogs).toHaveLength(0);
    expect(news.hasNewsAnnouncement()).toBe(true);
  });

  it("runs the pressed button after it closed", async () => {
    const buttons = [
      button("read", { type: "OPEN_POST", postId: "important" }),
      button("site", { type: "OPEN_URL", url: "https://routevn.com/en/a" }),
      button("update", { type: "CHECK_FOR_UPDATES" }),
    ];
    const press = async (actionId) => {
      const projects = await openProjects({ buttons });
      await projects.news.refreshNews();
      await pass();
      await projects.dialogs[0].close(actionId);
      return projects;
    };

    const read = await press("read");
    expect(read.openPost).toHaveBeenCalledWith({ postId: "important" });
    expect(read.deps.appService.openUrl).not.toHaveBeenCalled();

    const site = await press("site");
    expect(site.deps.appService.openUrl).toHaveBeenCalledWith(
      "https://routevn.com/en/a",
    );
    expect(site.openPost).not.toHaveBeenCalled();

    const update = await press("update");
    expect(update.deps.updaterService.checkForUpdates).toHaveBeenCalledWith(
      false,
      { copy: EN_I18N.appPage },
    );
  });

  it("offers OK when no button of it works here", async () => {
    const { dialogs, news } = await openProjects({
      platform: "web",
      buttons: [button("update", { type: "CHECK_FOR_UPDATES" })],
    });
    await news.refreshNews();
    await pass();

    expect(dialogs[0].options.form.actions.buttons).toEqual([
      { id: "ok", label: "OK", variant: "pr" },
    ]);
  });

  it("stops waiting when the announcement is taken down", async () => {
    const { dialogs, news, page, server } = await openProjects();
    page.isBusy = true;
    await news.refreshNews();
    await pass();
    server.feed = createFeed([createPost("other")], { feedHash: "feed-2" });
    await news.refreshNews();
    page.isBusy = false;
    await pass(3000);

    expect(dialogs).toHaveLength(0);
  });
});
