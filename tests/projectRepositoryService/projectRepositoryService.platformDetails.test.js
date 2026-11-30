import { describe, expect, it, vi } from "vitest";
import { createProjectRepositoryService } from "../../src/deps/services/shared/projectRepositoryService.js";

const clone = (value) =>
  value === undefined ? undefined : structuredClone(value);

const createHarness = ({
  projectInfo: initialProjectInfo,
  platformDetails: initialPlatformDetails = {},
  legacyPlatformDetails: initialLegacyPlatformDetails = {},
} = {}) => {
  let projectInfo = clone(
    initialProjectInfo ?? {
      id: "project-1",
      namespace: "namespace-1",
      nativeApplicationIdentifier: "vn.routevn.player.project-one",
      name: "Project One",
      description: "Project description",
      language: "en",
      iconFileId: "project-icon-1",
    },
  );
  const platformDetails = {
    web: clone(initialPlatformDetails.web),
    windows: clone(initialPlatformDetails.windows),
    macos: clone(initialPlatformDetails.macos),
    android: clone(initialPlatformDetails.android),
    ios: clone(initialPlatformDetails.ios),
  };
  const legacyPlatformDetails = {
    web: clone(initialLegacyPlatformDetails.web),
    windows: clone(initialLegacyPlatformDetails.windows),
    macos: clone(initialLegacyPlatformDetails.macos),
  };

  const store = {
    app: {
      get: vi.fn(async (key) => {
        if (key === "creatorVersion") {
          return 1;
        }
        if (key === "projectInfo") {
          return clone(projectInfo);
        }
        if (key === "platformDetails.web") {
          return clone(platformDetails.web);
        }
        if (key === "platformDetails.windows") {
          return clone(platformDetails.windows);
        }
        if (key === "platformDetails.android")
          return clone(platformDetails.android);
        if (key === "platformDetails.ios") return clone(platformDetails.ios);
        if (key === "platformDetails.macos") {
          return clone(platformDetails.macos);
        }
        if (key === "releaseInfo.web") {
          return clone(legacyPlatformDetails.web);
        }
        if (key === "releaseInfo.windows") {
          return clone(legacyPlatformDetails.windows);
        }
        if (key === "releaseInfo.macos") {
          return clone(legacyPlatformDetails.macos);
        }
        return undefined;
      }),
      set: vi.fn(async (key, value) => {
        if (key === "projectInfo") {
          projectInfo = clone(value);
        }
        if (key === "platformDetails.web") {
          platformDetails.web = clone(value);
        }
        if (key === "platformDetails.windows") {
          platformDetails.windows = clone(value);
        }
        if (key === "platformDetails.android")
          platformDetails.android = JSON.parse(JSON.stringify(value));
        if (key === "platformDetails.ios") platformDetails.ios = clone(value);
        if (key === "platformDetails.macos") {
          platformDetails.macos = clone(value);
        }
      }),
    },
  };
  const storageAdapter = {
    readCreatorVersionByReference: vi.fn(async () => 1),
    resolveProjectReferenceByProjectId: vi.fn(async ({ projectId }) => ({
      projectPath: `/projects/${projectId}`,
      cacheKey: `/projects/${projectId}`,
      repositoryProjectId: projectId,
    })),
    createStore: vi.fn(async () => store),
  };
  const service = createProjectRepositoryService({
    router: {
      getPayload: () => ({ p: "project-1" }),
    },
    db: {
      get: vi.fn(async () => []),
      set: vi.fn(async () => undefined),
    },
    creatorVersion: 1,
    storageAdapter,
    collabAdapter: {
      beforeCreateRepository: async () => undefined,
      afterCreateRepository: async () => undefined,
    },
  });

  return {
    getProjectInfo: () => clone(projectInfo),
    getPlatformDetails: (platform) => clone(platformDetails[platform]),
    service,
    store,
  };
};

describe("projectRepositoryService platform details", () => {
  it("creates iOS details and keeps the team through later edits", async () => {
    const { service, getPlatformDetails } = createHarness();
    await service.createCurrentPlatformDetails("ios", {
      applicationIdentifier: "com.example.project-one",
    });
    expect(getPlatformDetails("ios")).toEqual({
      applicationName: "Project One",
      applicationIdentifier: "com.example.project-one",
      iconFileId: "project-icon-1",
      teamId: "",
    });
    await service.updateCurrentPlatformDetails("ios", { teamId: "ABCDE12345" });
    await service.updateCurrentPlatformDetails("ios", {
      applicationName: "Project One HD",
      applicationIdentifier: "com.example.project-one",
      iconFileId: "ios-icon-1",
    });
    expect(await service.getCurrentPlatformDetails("ios")).toEqual({
      applicationName: "Project One HD",
      applicationIdentifier: "com.example.project-one",
      iconFileId: "ios-icon-1",
      teamId: "ABCDE12345",
    });
  });

  it("keeps the macOS team of a notarized export through later edits", async () => {
    const { service, getPlatformDetails } = createHarness();
    await service.createCurrentPlatformDetails("macos", {
      applicationIdentifier: "com.example.project-one",
    });
    expect(getPlatformDetails("macos").teamId).toBe("");
    await service.updateCurrentPlatformDetails("macos", {
      teamId: "ABCDE12345",
    });
    // An edit from Platform Details, which has no team field for macOS.
    await service.updateCurrentPlatformDetails("macos", {
      applicationName: "Project One HD",
      applicationIdentifier: "com.example.project-one",
      iconFileId: "mac-icon-1",
    });
    expect(await service.getCurrentPlatformDetails("macos")).toMatchObject({
      applicationName: "Project One HD",
      iconFileId: "mac-icon-1",
      teamId: "ABCDE12345",
    });
  });

  it("persists optional Android icons and clears them on a later save", async () => {
    const { service, getPlatformDetails } = createHarness();
    await service.createCurrentPlatformDetails("android", {
      adaptiveIconFileId: "adaptive-1",
      splashIconFileId: "splash-1",
    });
    expect(await service.getCurrentPlatformDetails("android")).toMatchObject({
      adaptiveIconFileId: "adaptive-1",
      splashIconFileId: "splash-1",
    });
    await service.updateCurrentPlatformDetails("android", {
      adaptiveIconFileId: undefined,
      splashIconFileId: undefined,
    });
    expect(getPlatformDetails("android").adaptiveIconFileId).toBeUndefined();
    expect(getPlatformDetails("android").splashIconFileId).toBeUndefined();
    expect(await service.getCurrentPlatformDetails("android")).toMatchObject({
      adaptiveIconFileId: undefined,
      splashIconFileId: undefined,
    });
  });
  it("persists the Web screen backgrounds and clears them on a later save", async () => {
    const { service, getPlatformDetails } = createHarness();
    await service.createCurrentPlatformDetails("web", {
      applicationName: "Web Project",
      applicationIdentifier: "com.example.web-project",
      loadingBackgroundFileId: "loading-background-1",
      startBackgroundFileId: "start-background-1",
    });
    expect(await service.getCurrentPlatformDetails("web")).toMatchObject({
      loadingBackgroundFileId: "loading-background-1",
      startBackgroundFileId: "start-background-1",
      loadingFadeDuration: 0,
      startFadeDuration: 0,
    });

    await service.updateCurrentPlatformDetails("web", {
      loadingFadeDuration: 1200,
      startFadeDuration: 99999,
    });
    expect(getPlatformDetails("web")).toMatchObject({
      loadingFadeDuration: 1200,
      startFadeDuration: 2000,
    });

    // A save that does not mention the backgrounds keeps them.
    await service.updateCurrentPlatformDetails("web", {
      applicationName: "Web Project Two",
    });
    expect(getPlatformDetails("web")).toMatchObject({
      applicationName: "Web Project Two",
      loadingBackgroundFileId: "loading-background-1",
      startBackgroundFileId: "start-background-1",
      loadingFadeDuration: 1200,
    });

    await service.updateCurrentPlatformDetails("web", {
      loadingBackgroundFileId: undefined,
      startBackgroundFileId: undefined,
    });
    expect(getPlatformDetails("web").loadingBackgroundFileId).toBeUndefined();
    expect(getPlatformDetails("web").startBackgroundFileId).toBeUndefined();
  });

  it("starts empty and explicitly creates each platform once", async () => {
    const harness = createHarness();

    await expect(
      harness.service.getCurrentPlatformDetails("web"),
    ).resolves.toBeUndefined();
    await expect(
      harness.service.getCurrentPlatformDetails("windows"),
    ).resolves.toBeUndefined();
    await expect(
      harness.service.getCurrentPlatformDetails("macos"),
    ).resolves.toBeUndefined();
    await expect(
      harness.service.updateCurrentPlatformDetails("web", {
        applicationName: "Web Project",
      }),
    ).rejects.toThrow("do not exist");
    await expect(
      harness.service.getCurrentPlatformDetailsDefaults("web"),
    ).resolves.toEqual({
      applicationName: "Project One",
      applicationIdentifier: "",
      loadingFadeDuration: 0,
      startFadeDuration: 0,
    });
    await expect(
      harness.service.getCurrentPlatformDetailsDefaults("macos"),
    ).resolves.toMatchObject({
      iconFileId: "project-icon-1",
      applicationIdentifier: "",
    });
    await expect(
      harness.service.getCurrentPlatformDetailsDefaults("windows"),
    ).resolves.toMatchObject({
      iconFileId: null,
      applicationIdentifier: "",
    });
    expect(harness.getPlatformDetails("web")).toBeUndefined();

    await expect(
      harness.service.createCurrentPlatformDetails("web", {
        applicationName: "Web Release",
      }),
    ).resolves.toEqual({
      applicationName: "Web Release",
      applicationIdentifier: "",
      loadingFadeDuration: 0,
      startFadeDuration: 0,
    });
    await expect(
      harness.service.createCurrentPlatformDetails("windows"),
    ).resolves.toEqual({
      applicationName: "Project One",
      iconFileId: null,
      applicationIdentifier: "",
      publisher: "",
      description: "",
      copyright: "",
    });
    await expect(
      harness.service.createCurrentPlatformDetails("macos"),
    ).resolves.toEqual({
      applicationName: "Project One",
      iconFileId: "project-icon-1",
      applicationIdentifier: "",
      teamId: "",
    });
    await expect(
      harness.service.createCurrentPlatformDetails("web"),
    ).rejects.toThrow("already exist");

    await harness.service.updateCurrentProjectInfo({
      name: "Project Two",
      iconFileId: "project-icon-2",
    });

    expect(harness.getPlatformDetails("web")).toMatchObject({
      applicationName: "Web Release",
    });
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("iconFileId");
    expect(harness.getPlatformDetails("windows")).toMatchObject({
      applicationName: "Project One",
      iconFileId: null,
    });
    expect(harness.getPlatformDetails("macos")).toMatchObject({
      applicationName: "Project One",
      iconFileId: "project-icon-1",
    });
    expect(harness.store.app.get).not.toHaveBeenCalledWith("platformDetails");
    expect(harness.store.app.set).not.toHaveBeenCalledWith(
      "platformDetails",
      expect.anything(),
    );
  });

  it("migrates preview storage keys into the platform details namespace", async () => {
    const harness = createHarness({
      legacyPlatformDetails: {
        web: {
          applicationName: "Web Project",
          iconFileId: "web-icon-1",
          shortName: "Project",
          description: "Web description",
          themeColorId: "theme-color-1",
          backgroundColorId: "background-color-1",
        },
      },
    });

    await expect(
      harness.service.getCurrentPlatformDetails("web"),
    ).resolves.toMatchObject({
      applicationName: "Web Project",
    });
    expect(harness.getPlatformDetails("web")).toMatchObject({
      applicationName: "Web Project",
      applicationIdentifier: "namespace-1",
    });
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("iconFileId");
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("shortName");
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("description");
    expect(harness.getPlatformDetails("web")).not.toHaveProperty(
      "themeColorId",
    );
    expect(harness.getPlatformDetails("web")).not.toHaveProperty(
      "backgroundColorId",
    );
    expect(harness.store.app.set).toHaveBeenCalledWith(
      "platformDetails.web",
      expect.objectContaining({
        applicationName: "Web Project",
        applicationIdentifier: "namespace-1",
      }),
    );
  });

  it("preserves and updates the editable Web application identifier", async () => {
    const harness = createHarness({
      platformDetails: {
        web: {
          applicationName: "Web Project",
          applicationIdentifier: "com.example.web-project",
          iconFileId: "web-icon-1",
          themeColorId: "theme-color-1",
          backgroundColorId: "background-color-1",
        },
      },
    });

    await expect(
      harness.service.getCurrentPlatformDetails("web"),
    ).resolves.toMatchObject({
      applicationIdentifier: "com.example.web-project",
    });
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("shortName");
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("description");
    expect(harness.getPlatformDetails("web")).not.toHaveProperty(
      "themeColorId",
    );
    expect(harness.getPlatformDetails("web")).not.toHaveProperty(
      "backgroundColorId",
    );
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("iconFileId");

    await harness.service.updateCurrentPlatformDetails("web", {
      applicationIdentifier: "com.example.web-project-two",
      iconFileId: "ignored-web-icon",
    });
    expect(harness.getPlatformDetails("web")).toMatchObject({
      applicationIdentifier: "com.example.web-project-two",
    });
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("iconFileId");
  });

  it("preserves hidden macOS metadata while updating the identifier", async () => {
    const harness = createHarness({
      platformDetails: {
        macos: {
          applicationName: "Mac Project",
          iconFileId: "mac-icon-1",
          applicationIdentifier: "com.changed.mac-project",
          applicationVersion: "2.4.1",
          publisher: "Studio One",
          description: "Mac release",
          copyright: "Copyright Studio One",
          category: "public.app-category.games",
        },
      },
    });

    await expect(
      harness.service.getCurrentPlatformDetails("macos"),
    ).resolves.toMatchObject({
      applicationIdentifier: "com.changed.mac-project",
    });
    expect(harness.getPlatformDetails("macos")).toMatchObject({
      applicationIdentifier: "com.changed.mac-project",
      applicationVersion: "2.4.1",
      publisher: "Studio One",
      description: "Mac release",
      copyright: "Copyright Studio One",
      category: "public.app-category.games",
    });
    expect(harness.store.app.set).not.toHaveBeenCalledWith(
      "platformDetails.macos",
      expect.anything(),
    );

    await harness.service.updateCurrentPlatformDetails("macos", {
      applicationIdentifier: "com.another.changed-identity",
    });
    expect(harness.getPlatformDetails("macos")).toMatchObject({
      applicationIdentifier: "com.another.changed-identity",
      applicationVersion: "2.4.1",
      publisher: "Studio One",
      description: "Mac release",
      copyright: "Copyright Studio One",
      category: "public.app-category.games",
    });
  });

  it("fills only an empty macOS platform icon from the next project icon upload", async () => {
    const harness = createHarness({
      projectInfo: {
        id: "project-1",
        namespace: "namespace-1",
        nativeApplicationIdentifier: "vn.routevn.player.project-one",
        name: "Project One",
        description: "Project description",
        language: "en",
        iconFileId: null,
      },
    });

    await Promise.all([
      harness.service.createCurrentPlatformDetails("web"),
      harness.service.createCurrentPlatformDetails("windows"),
      harness.service.createCurrentPlatformDetails("macos"),
    ]);

    await harness.service.updateCurrentProjectInfo({
      iconFileId: "project-icon-1",
    });
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("iconFileId");
    expect(harness.getPlatformDetails("windows").iconFileId).toBeNull();
    expect(harness.getPlatformDetails("macos").iconFileId).toBe(
      "project-icon-1",
    );

    await harness.service.updateCurrentPlatformDetails("windows", {
      iconFileId: "windows-icon-1",
    });
    await harness.service.updateCurrentPlatformDetails("macos", {
      iconFileId: null,
    });
    await harness.service.updateCurrentProjectInfo({
      iconFileId: "project-icon-2",
    });

    expect(harness.getProjectInfo().iconFileId).toBe("project-icon-2");
    expect(harness.getPlatformDetails("web")).not.toHaveProperty("iconFileId");
    expect(harness.getPlatformDetails("windows").iconFileId).toBe(
      "windows-icon-1",
    );
    expect(harness.getPlatformDetails("macos").iconFileId).toBe(
      "project-icon-2",
    );
  });

  it("updates platform release keys independently", async () => {
    const harness = createHarness();
    await Promise.all([
      harness.service.createCurrentPlatformDetails("web"),
      harness.service.createCurrentPlatformDetails("windows"),
      harness.service.createCurrentPlatformDetails("macos"),
    ]);

    await harness.service.updateCurrentPlatformDetails("web", {
      applicationName: "Web Project",
    });

    await harness.service.updateCurrentPlatformDetails("windows", {
      applicationName: "Windows Project",
      iconFileId: "windows-icon-1",
      applicationIdentifier: "com.example.windows-project",
      publisher: "Example Publisher",
      description: "Windows description",
      copyright: "Copyright Example Publisher",
    });

    expect(harness.getPlatformDetails("windows")).toEqual({
      applicationName: "Windows Project",
      iconFileId: "windows-icon-1",
      applicationIdentifier: "com.example.windows-project",
      publisher: "Example Publisher",
      description: "Windows description",
      copyright: "Copyright Example Publisher",
    });

    await harness.service.updateCurrentPlatformDetails("windows", {
      applicationName: "Windows Project Renamed",
    });

    expect(harness.getPlatformDetails("windows")).toEqual({
      applicationName: "Windows Project Renamed",
      iconFileId: "windows-icon-1",
      applicationIdentifier: "com.example.windows-project",
      publisher: "Example Publisher",
      description: "Windows description",
      copyright: "Copyright Example Publisher",
    });
    expect(harness.getPlatformDetails("web").applicationName).toBe(
      "Web Project",
    );
    expect(harness.getPlatformDetails("macos").applicationName).toBe(
      "Project One",
    );
  });
});

it("normalizes Android defaults and preserves platform details across reads and updates", async () => {
  const harness = createHarness();
  expect(
    await harness.service.getCurrentPlatformDetails("android"),
  ).toBeUndefined();
  const defaults =
    await harness.service.getCurrentPlatformDetailsDefaults("android");
  expect(defaults).toEqual({
    applicationName: "Project One",
    applicationIdentifier: "",
    iconFileId: "project-icon-1",
    iconBackgroundColor: "#FFFFFF",
    splashBackgroundColor: "#000000",
  });
  await harness.service.createCurrentPlatformDetails("android", {
    applicationIdentifier: "com.example.project_one",
    iconBackgroundColor: "#aabbcc",
  });
  expect(await harness.service.getCurrentPlatformDetails("android")).toEqual({
    ...defaults,
    applicationIdentifier: "com.example.project_one",
    iconBackgroundColor: "#AABBCC",
  });
  await harness.service.updateCurrentPlatformDetails("android", {
    splashBackgroundColor: "#abcdef",
  });
  expect(harness.getPlatformDetails("android")).toMatchObject({
    iconBackgroundColor: "#AABBCC",
    splashBackgroundColor: "#ABCDEF",
    applicationIdentifier: "com.example.project_one",
  });
  await expect(
    harness.service.updateCurrentPlatformDetails("android", {
      iconBackgroundColor: "#fff",
    }),
  ).rejects.toThrow("#RRGGBB");
  expect(harness.getPlatformDetails("android").iconBackgroundColor).toBe(
    "#AABBCC",
  );
  expect(harness.store.app.get).not.toHaveBeenCalledWith(undefined);
});

it("normalizes older Android metadata without background colors", async () => {
  const harness = createHarness({
    platformDetails: {
      android: {
        applicationName: "Project One",
        iconFileId: "icon-1",
        applicationIdentifier: "com.example.project_one",
      },
    },
  });
  expect(
    await harness.service.getCurrentPlatformDetails("android"),
  ).toMatchObject({
    iconBackgroundColor: "#FFFFFF",
    splashBackgroundColor: "#000000",
  });
});
