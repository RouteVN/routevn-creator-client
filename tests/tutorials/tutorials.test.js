import { describe, expect, it, vi } from "vitest";
import * as handlers from "../../src/pages/tutorials/tutorials.handlers.js";
import * as storeModule from "../../src/pages/tutorials/tutorials.store.js";
import tutorialVideos from "../../src/internal/tutorialVideos.json";
import {
  buildYouTubeWatchUrl,
  canEmbedYouTubeFrom,
} from "../../src/internal/youtube.js";
import defaultCapability from "../../src-tauri/capabilities/default.json";
import { createAppShellService } from "../../src/deps/services/shared/appShellService.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewYaml } from "../support/renderView.js";

const VIEW_PATH = "src/pages/tutorials/tutorials.view.yaml";
const FIRST_DESKTOP_VIDEO = tutorialVideos.folders[0].videos[0];

const createPage = ({ uiConfig, canEmbedYouTube = true } = {}) => {
  const state = storeModule.createInitialState();
  storeModule.setUiConfig({ state }, { uiConfig });

  const store = {};
  Object.entries(storeModule).forEach(([name, fn]) => {
    if (name !== "createInitialState") {
      store[name] = (payload) => fn({ state, i18n: EN_I18N }, payload);
    }
  });

  const deps = {
    store,
    render: vi.fn(),
    refs: {},
    appService: {
      canEmbedYouTube: () => canEmbedYouTube,
      openUrl: vi.fn(),
    },
  };

  return {
    state,
    deps,
    viewData: () => store.selectViewData(),
    html: () => renderViewYaml(VIEW_PATH, store.selectViewData()),
  };
};

const cardEvent = (videoId, extra = {}) => ({
  _event: {
    currentTarget: { dataset: { videoId } },
    preventDefault: vi.fn(),
    ...extra,
  },
});

describe("tutorials page", () => {
  it("lists every tutorial with a title and a unique YouTube id", () => {
    const videos = tutorialVideos.folders.flatMap((folder) => folder.videos);
    const ids = videos.map((video) => video.youtubeId);

    expect(videos.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    videos.forEach((video) => {
      expect(video.youtubeId).toMatch(/^[\w-]{11}$/);
      expect(video.title).toBeTruthy();
    });
  });

  it("shows every video of the RouteVN Mobile Tutorials playlist in the Mobile folder", () => {
    // The playlist on YouTube, in its order.
    const playlistVideoIds = [
      "vpIG6jQqo9c",
      "7_U-GN0UGXA",
      "yIbe1GWUvgk",
      "LjKw3fx84BM",
      "Sngq78OLSB8",
      "-6kjV9KdKeA",
      "HViLPTto-D4",
      "LBxMxhVSPMs",
      "15fFRZErtdc",
      "ohnQGGLFBwQ",
      "P8hoSc3TWjY",
      "YJGxVcbbq8Q",
      "Mt-E-3YR-W8",
      "4jl43TW5-0w",
      "hIrLmx98EfM",
      "t8bC-Yt8Yj0",
    ];
    const page = createPage({ uiConfig: { id: "touch", inputMode: "touch" } });
    const mobileGroup = page
      .viewData()
      .groups.find((group) => group.id === "mobile");
    const html = page.html();

    expect(mobileGroup.videos.map((video) => video.id)).toEqual(
      expect.arrayContaining(playlistVideoIds),
    );
    playlistVideoIds.forEach((youtubeId) => {
      expect(html).toContain(
        `src="https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg"`,
      );
    });
    expect(html).toContain("How to Customise Title Screen Layout on Mobile");
    expect(html).toContain(
      "How to Navigate Scene Map and Scene Editor on Mobile",
    );
    expect(html).toContain(
      "How to Connect Scenes and Sections using Section Transitions on Mobile",
    );
    expect(html).toContain("How to Add Choices on Mobile");
    expect(html).toContain(
      "How to Change Image Size and Position using Transforms on Mobile",
    );
    expect(html).toContain("How to Create Particle Effects on Mobile");
    expect(html).toContain(
      "How to Animate Images Using Spritesheets on Mobile",
    );
    expect(html).toContain(
      "How to Add a Click-to-Continue Indicator on Mobile",
    );
  });

  it("shows folders and video cards with YouTube thumbnails", () => {
    const page = createPage({ uiConfig: { inputMode: "pointer" } });
    const html = page.html();

    expect(page.viewData().groups.map((group) => group.name)).toEqual([
      "Desktop",
      "Mobile",
    ]);
    expect(html).toContain(
      `src="https://i.ytimg.com/vi/${FIRST_DESKTOP_VIDEO.youtubeId}/hqdefault.jpg"`,
    );
    expect(html).toContain(FIRST_DESKTOP_VIDEO.title);
    expect(html).not.toContain('svg="play"');
    expect(html).not.toContain("<iframe");
  });

  it("keeps the settings list on the left without a file explorer", () => {
    const html = createPage({ uiConfig: { inputMode: "pointer" } }).html();

    expect(html).toContain("<rvn-resource-types");
    expect(html).not.toContain("<rvn-base-file-explorer");
  });

  it("gives every title the same two-line block", () => {
    const html = createPage({ uiConfig: { inputMode: "pointer" } }).html();
    const videoCount = tutorialVideos.folders.flatMap(
      (folder) => folder.videos,
    ).length;

    expect(html.match(/class="tutorialTitle"/g)).toHaveLength(videoCount);
  });

  it("keeps at least two video columns in a narrow window", () => {
    const { gridColumns } = createPage({
      uiConfig: { inputMode: "pointer" },
    }).viewData();

    expect(gridColumns).toBe(
      "repeat(auto-fill, minmax(min(240px, calc(50% - var(--spacing-md))), 1fr))",
    );
  });

  it("lists the mobile tutorials first in touch mode", () => {
    const page = createPage({ uiConfig: { id: "touch", inputMode: "touch" } });

    expect(page.viewData().groups.map((group) => group.id)).toEqual([
      "mobile",
      "desktop",
    ]);
    expect(page.html()).not.toContain("<rvn-resource-types");
  });

  it("plays a clicked video in the app", () => {
    const page = createPage({ uiConfig: { inputMode: "pointer" } });
    const { youtubeId, title } = FIRST_DESKTOP_VIDEO;

    handlers.handleVideoCardClick(page.deps, cardEvent(youtubeId));

    expect(page.deps.appService.openUrl).not.toHaveBeenCalled();
    expect(page.viewData().playingVideo).toEqual({ youtubeId, title });
    expect(page.html()).toContain("<rvn-youtube-player");
  });

  it("opens the video on YouTube where the player cannot play in the app", () => {
    const page = createPage({
      uiConfig: { inputMode: "pointer" },
      canEmbedYouTube: false,
    });
    const { youtubeId } = FIRST_DESKTOP_VIDEO;

    handlers.handleVideoCardClick(page.deps, cardEvent(youtubeId));

    expect(page.deps.appService.openUrl).toHaveBeenCalledWith(
      `https://www.youtube.com/watch?v=${youtubeId}`,
    );
    expect(page.viewData().playingVideo).toBeUndefined();
  });

  it("does not mark a played video as selected", () => {
    const page = createPage({ uiConfig: { inputMode: "pointer" } });
    const before = page.html();

    handlers.handleVideoCardClick(
      page.deps,
      cardEvent(FIRST_DESKTOP_VIDEO.youtubeId),
    );
    handlers.handleVideoPlayerClose(page.deps);

    expect(page.html()).toBe(before);
  });

  it("plays a focused card with Enter or Space only", () => {
    const page = createPage({ uiConfig: { inputMode: "pointer" } });
    const { youtubeId } = FIRST_DESKTOP_VIDEO;

    handlers.handleVideoCardKeyDown(
      page.deps,
      cardEvent(youtubeId, { key: "Tab" }),
    );
    expect(page.viewData().playingVideo).toBeUndefined();

    const enter = cardEvent(youtubeId, { key: "Enter" });
    handlers.handleVideoCardKeyDown(page.deps, enter);
    expect(enter._event.preventDefault).toHaveBeenCalled();
    expect(page.viewData().playingVideo).toBeDefined();

    handlers.handleVideoPlayerClose(page.deps);
    handlers.handleVideoCardKeyDown(
      page.deps,
      cardEvent(youtubeId, { key: " " }),
    );
    expect(page.viewData().playingVideo).toBeDefined();
  });

  it("collapses and expands a folder from its header", () => {
    const page = createPage({ uiConfig: { inputMode: "pointer" } });
    const headerClick = {
      _event: { currentTarget: { dataset: { folderId: "desktop" } } },
    };

    handlers.handleFolderHeaderClick(page.deps, headerClick);
    expect(page.viewData().groups[0].isCollapsed).toBe(true);
    expect(page.html()).not.toContain(
      `vi/${FIRST_DESKTOP_VIDEO.youtubeId}/hqdefault.jpg`,
    );

    handlers.handleFolderHeaderClick(page.deps, headerClick);
    expect(page.viewData().groups[0].isCollapsed).toBe(false);
  });

  it("closes the player", () => {
    const page = createPage({ uiConfig: { inputMode: "pointer" } });

    handlers.handleVideoCardClick(
      page.deps,
      cardEvent(FIRST_DESKTOP_VIDEO.youtubeId),
    );
    handlers.handleVideoPlayerClose(page.deps);

    expect(page.html()).not.toContain("<rvn-youtube-player");
  });
});

describe("YouTube embeds", () => {
  // The desktop app opens only links its opener allowlist matches, as globs.
  it("lets the desktop app open every tutorial on YouTube", () => {
    const { allow } = defaultCapability.permissions.find(
      (permission) => permission.identifier === "opener:allow-open-url",
    );
    const globToRegExp = (glob) =>
      new RegExp(
        `^${glob
          .split("")
          .map((char) =>
            char === "*"
              ? ".*"
              : char === "?"
                ? "."
                : char.replace(/[.+^${}()|[\]\\/]/g, "\\$&"),
          )
          .join("")}$`,
      );
    const isAllowed = (href) =>
      allow.some(({ url }) => globToRegExp(url).test(href));

    const blocked = tutorialVideos.folders
      .flatMap((folder) => folder.videos)
      .map((video) => buildYouTubeWatchUrl(video.youtubeId))
      .filter((href) => !isAllowed(href));

    expect(blocked).toEqual([]);
    expect(isAllowed("http://www.youtube.com/watch?v=someone")).toBe(false);
  });

  it.each([
    ["https:", true],
    ["http:", true],
    ["tauri:", false],
    ["routevn:", false],
  ])("from a %s page: %s", (protocol, expected) => {
    expect(canEmbedYouTubeFrom({ protocol })).toBe(expected);
  });

  it("are off unless the platform turns them on", () => {
    const deps = { router: {}, subject: {}, globalUI: {} };

    expect(createAppShellService(deps).canEmbedYouTube()).toBe(false);
    expect(
      createAppShellService({
        ...deps,
        youtubeEmbedsSupported: true,
      }).canEmbedYouTube(),
    ).toBe(true);
  });
});
