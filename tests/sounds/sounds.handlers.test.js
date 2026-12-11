import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/internal/ui/audioUnavailableNotice.js", () => ({
  warnIfAudioUnavailable: vi.fn(() => false),
}));
import { EN_I18N } from "../support/i18n.js";
import {
  handleAfterMount,
  handleFilesDropped,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleFileExplorerAction,
  handleFileExplorerKeyboardScopeKeyDown,
  handleItemDelete,
  handleMobileDeleteDialogCancel,
  handleMobileDeleteDialogConfirm,
  handleMobileDetailDeleteClick,
  handleMobileDetailPlayClick,
  handleSoundItemClick,
  handleSoundItemPreview,
} from "../../src/pages/sounds/sounds.handlers.js";
import * as soundsStore from "../../src/pages/sounds/sounds.store.js";

const UNUSED_SOUND_USAGE = { usages: [], blocksDelete: false };
const USED_SOUND_USAGE = {
  usages: [{ type: "scene", id: "scene-1", name: "Scene One", lines: [] }],
  blocksDelete: true,
};

describe("sounds handlers", () => {
  it("rejects oversized dropped audio before creating any processing cards", async () => {
    const showAlert = vi.fn();
    await handleFilesDropped(
      { appService: { showAlert }, i18n: EN_I18N },
      {
        _event: {
          detail: { files: [{ name: "theme.ogg", size: 52_428_801 }] },
        },
      },
    );
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert.mock.calls[0][0].message).toBe(
      "theme.ogg exceeds the 50 MB limit.\nTry exporting a smaller .ogg file.",
    );
  });

  it.each([
    ["refreshes the page after", async () => true, 1, 0],
    ["does not refresh the page after a skipped", async () => false, 0, 0],
    [
      "shows a toast after a failed",
      async () => {
        throw new Error("Failed to repair sound file type.");
      },
      0,
      1,
    ],
  ])(
    "%s sound file type repair on tap",
    async (_label, repairSoundFileType, refreshCount, toastCount) => {
      const deps = {
        i18n: EN_I18N,
        appService: { showToast: vi.fn() },
        projectService: {
          getState: () => ({ sounds: { tree: [], items: {} } }),
          repairSoundFileType: vi.fn(repairSoundFileType),
        },
        store: {
          setSelectedItemId: vi.fn(),
          setTagsData: vi.fn(),
          setItems: vi.fn(),
        },
        refs: { fileExplorer: { selectItem: vi.fn() } },
        render: vi.fn(),
      };

      handleSoundItemClick(deps, {
        _event: { detail: { itemId: "sound-1" } },
      });
      // Let the repair and the follow-up refresh settle.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
        itemId: "sound-1",
      });
      expect(deps.projectService.repairSoundFileType).toHaveBeenCalledWith({
        soundId: "sound-1",
      });
      expect(deps.store.setItems).toHaveBeenCalledTimes(refreshCount);
      expect(deps.appService.showToast).toHaveBeenCalledTimes(toastCount);
      if (toastCount > 0) {
        expect(deps.appService.showToast).toHaveBeenCalledWith({
          message: "Failed to update sound.",
        });
      }
    },
  );

  it("hydrates sound file metadata from repository files on refresh", async () => {
    const repositoryState = {
      files: {
        tree: [],
        items: {
          "file-1": {
            id: "file-1",
            mimeType: "audio/ogg",
            size: 4096,
          },
        },
      },
      sounds: {
        tree: [{ id: "sound-1" }],
        items: {
          "sound-1": {
            id: "sound-1",
            type: "sound",
            name: "Theme",
            fileId: "file-1",
          },
        },
      },
    };
    const deps = {
      i18n: EN_I18N,
      projectService: {
        getState: () => repositoryState,
      },
      store: {
        setTagsData: vi.fn(),
        setItems: vi.fn(),
        setSelectedItemId: vi.fn(),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    await handleDataChanged(deps);

    expect(deps.store.setItems).toHaveBeenCalledWith({
      data: {
        tree: [{ id: "sound-1" }],
        items: {
          "sound-1": {
            id: "sound-1",
            type: "sound",
            name: "Theme",
            fileId: "file-1",
            fileType: "audio/ogg",
            fileSize: 4096,
            resolvedTags: [],
          },
        },
      },
    });
  });

  it("plays mobile long-press previews without opening the detail sheet", () => {
    const unlock = vi.fn(() => Promise.resolve());
    const deps = {
      i18n: EN_I18N,
      appService: {
        getAudioService: vi.fn(() => ({ unlock })),
      },
      store: {
        selectSoundItemById: vi.fn(({ itemId }) => ({
          id: itemId,
          type: "sound",
          name: "Theme",
          fileId: "sound-file-1",
        })),
        setSelectedItemId: vi.fn(),
        openAudioPlayer: vi.fn(),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    handleSoundItemPreview(deps, {
      _event: {
        detail: {
          itemId: "sound-1",
          source: "long-press",
        },
      },
    });

    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "sound-1",
      suppressMobileDetailSheet: true,
    });
    expect(deps.refs.fileExplorer.selectItem).toHaveBeenCalledWith({
      itemId: "sound-1",
    });
    expect(deps.store.openAudioPlayer).toHaveBeenCalledWith({
      fileId: "sound-file-1",
      fileName: "Theme",
    });
    expect(deps.appService.getAudioService).toHaveBeenCalledTimes(1);
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(unlock.mock.invocationCallOrder[0]).toBeLessThan(
      deps.store.openAudioPlayer.mock.invocationCallOrder[0],
    );
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it("plays selected mobile detail sounds", () => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const unlock = vi.fn(() => Promise.resolve());
    const deps = {
      i18n: EN_I18N,
      appService: {
        getAudioService: vi.fn(() => ({ unlock })),
      },
      store: {
        selectSelectedItemId: vi.fn(() => "sound-1"),
        selectSoundItemById: vi.fn(({ itemId }) => ({
          id: itemId,
          type: "sound",
          name: "Theme",
          fileId: "sound-file-1",
        })),
        setSelectedItemId: vi.fn(),
        openAudioPlayer: vi.fn(),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    handleMobileDetailPlayClick(deps, {
      _event: {
        preventDefault,
        stopPropagation,
      },
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "sound-1",
      suppressMobileDetailSheet: true,
    });
    expect(deps.refs.fileExplorer.selectItem).toHaveBeenCalledWith({
      itemId: "sound-1",
    });
    expect(deps.store.openAudioPlayer).toHaveBeenCalledWith({
      fileId: "sound-file-1",
      fileName: "Theme",
    });
    expect(deps.appService.getAudioService).toHaveBeenCalledTimes(1);
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(unlock.mock.invocationCallOrder[0]).toBeLessThan(
      deps.store.openAudioPlayer.mock.invocationCallOrder[0],
    );
  });

  it("plays, pauses, resumes, and switches selected sounds with Enter", () => {
    let selectedItemId = "sound-1";
    let playingFileId;
    let isPlaying = false;
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const audioService = {
      unlock: vi.fn(() => Promise.resolve()),
      isPlaying: vi.fn(() => isPlaying),
      pause: vi.fn(() => {
        isPlaying = false;
      }),
      play: vi.fn(() => {
        isPlaying = true;
        return Promise.resolve();
      }),
    };
    const deps = {
      i18n: EN_I18N,
      appService: {
        getAudioService: vi.fn(() => audioService),
      },
      store: {
        selectSelectedItemId: vi.fn(() => selectedItemId),
        selectSoundItemById: vi.fn(({ itemId }) => ({
          id: itemId,
          name: itemId === "sound-1" ? "Theme" : "Ambience",
          fileId: itemId === "sound-1" ? "file-1" : "file-2",
        })),
        selectPlayingSoundFileId: vi.fn(() => playingFileId),
        setSelectedItemId: vi.fn(),
        openAudioPlayer: vi.fn(({ fileId }) => {
          playingFileId = fileId;
          isPlaying = true;
        }),
      },
      refs: {
        fileExplorer: {
          getSelectedItem: vi.fn(() => ({
            itemId: selectedItemId,
            isFolder: false,
          })),
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };
    const pressEnter = () => {
      handleFileExplorerKeyboardScopeKeyDown(deps, {
        _event: {
          key: "Enter",
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          preventDefault,
          stopPropagation,
        },
      });
    };

    pressEnter();

    expect(deps.store.openAudioPlayer).toHaveBeenNthCalledWith(1, {
      fileId: "file-1",
      fileName: "Theme",
    });
    expect(deps.refs.fileExplorer.selectItem).toHaveBeenCalledWith({
      itemId: "sound-1",
    });

    pressEnter();

    expect(audioService.pause).toHaveBeenCalledTimes(1);
    expect(deps.store.openAudioPlayer).toHaveBeenCalledTimes(1);

    pressEnter();

    expect(audioService.play).toHaveBeenCalledTimes(1);

    selectedItemId = "sound-2";
    pressEnter();

    expect(deps.store.openAudioPlayer).toHaveBeenNthCalledWith(2, {
      fileId: "file-2",
      fileName: "Ambience",
    });
    expect(preventDefault).toHaveBeenCalledTimes(4);
    expect(stopPropagation).toHaveBeenCalledTimes(4);
  });

  it("opens the selected sound edit dialog when e is pressed", () => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "sound-1"),
        selectSoundItemById: vi.fn(() => ({
          id: "sound-1",
          name: "Theme",
          description: "Opening theme",
          tagIds: ["tag-1"],
          waveformDataFileId: "waveform-1",
        })),
        setSelectedItemId: vi.fn(),
        openEditDialog: vi.fn(),
      },
      refs: {
        fileExplorer: {
          getSelectedItem: vi.fn(() => ({
            itemId: "sound-1",
            isFolder: false,
          })),
          selectItem: vi.fn(),
        },
        editForm: {
          reset: vi.fn(),
          setValues: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    handleFileExplorerKeyboardScopeKeyDown(deps, {
      _event: {
        key: "e",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault,
        stopPropagation,
      },
    });

    expect(deps.store.openEditDialog).toHaveBeenCalledWith({
      itemId: "sound-1",
      defaultValues: {
        name: "Theme",
        description: "Opening theme",
        tagIds: ["tag-1"],
      },
      previewFileId: "waveform-1",
    });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(stopPropagation).toHaveBeenCalledOnce();
  });

  it("opens a confirmation dialog for selected mobile detail sound deletes", async () => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const deps = {
      i18n: EN_I18N,
      appService: { showAlert: vi.fn() },
      projectService: {
        getResourceUsage: vi.fn(async () => UNUSED_SOUND_USAGE),
      },
      store: {
        selectSelectedItemId: vi.fn(() => "sound-1"),
        openMobileDeleteDialog: vi.fn(),
      },
      render: vi.fn(),
    };

    await handleMobileDetailDeleteClick(deps, {
      _event: {
        preventDefault,
        stopPropagation,
      },
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(deps.store.openMobileDeleteDialog).toHaveBeenCalledWith({
      itemId: "sound-1",
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it("cancels selected mobile detail sound deletes without deleting", () => {
    const deps = {
      i18n: EN_I18N,
      projectService: {
        deleteSoundIfUnused: vi.fn(),
      },
      store: {
        closeMobileDeleteDialog: vi.fn(),
      },
      render: vi.fn(),
    };

    handleMobileDeleteDialogCancel(deps);

    expect(deps.store.closeMobileDeleteDialog).toHaveBeenCalledTimes(1);
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(deps.projectService.deleteSoundIfUnused).not.toHaveBeenCalled();
  });

  it("deletes confirmed mobile detail sounds and clears the selection", async () => {
    const repositoryState = {
      sounds: {
        tree: [],
        items: {},
      },
      files: {
        tree: [],
        items: {},
      },
      tags: {},
    };
    let selectedItemId = "sound-1";
    const deps = {
      i18n: EN_I18N,
      projectService: {
        getResourceUsage: vi.fn(async () => UNUSED_SOUND_USAGE),
        deleteSoundIfUnused: vi.fn(async () => ({
          deleted: true,
        })),
        getRepositoryState: vi.fn(() => repositoryState),
      },
      appService: {
        showAlert: vi.fn(),
      },
      store: {
        selectMobileDeleteDialogItemId: vi.fn(() => "sound-1"),
        closeMobileDeleteDialog: vi.fn(),
        selectSelectedItemId: vi.fn(() => selectedItemId),
        setSelectedItemId: vi.fn(({ itemId }) => {
          selectedItemId = itemId;
        }),
        setTagsData: vi.fn(),
        setItems: vi.fn(),
      },
      render: vi.fn(),
      refs: {},
    };

    await handleMobileDeleteDialogConfirm(deps);

    expect(deps.store.closeMobileDeleteDialog).toHaveBeenCalledTimes(1);
    expect(deps.projectService.deleteSoundIfUnused).toHaveBeenCalledWith({
      soundId: "sound-1",
      checkTargets: [],
    });
    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(selectedItemId).toBeUndefined();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("shows a failure alert when deleteSoundIfUnused fails without usage", async () => {
    const deps = {
      i18n: EN_I18N,
      projectService: {
        getResourceUsage: vi.fn(async () => UNUSED_SOUND_USAGE),
        deleteSoundIfUnused: vi.fn(async () => ({
          deleted: false,
          usage: {
            isUsed: false,
          },
        })),
      },
      appService: {
        showAlert: vi.fn(),
      },
      store: {
        selectSelectedItemId: vi.fn(() => "sound-1"),
      },
      render: vi.fn(),
    };

    await handleItemDelete(deps, {
      _event: {
        detail: {
          itemId: "sound-1",
        },
      },
    });

    expect(deps.projectService.deleteSoundIfUnused).toHaveBeenCalledWith({
      soundId: "sound-1",
      checkTargets: [],
    });
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "Failed to delete resource.",
    });
    expect(deps.render).toHaveBeenCalled();
  });

  describe("deleting a sound that is used", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // The page's real store over one project, bound to its state the way the
    // framework binds it for handlers. `selectView` is the page's view data.
    const createDeleteDeps = ({
      usage = UNUSED_SOUND_USAGE,
      folderUsage,
    } = {}) => {
      const repositoryState = {
        sounds: {
          tree: [{ id: "folder-1", children: [{ id: "sound-1" }] }],
          items: {
            "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
            "sound-1": {
              id: "sound-1",
              type: "sound",
              name: "Sound One",
              parentId: "folder-1",
            },
          },
        },
        files: { tree: [], items: {} },
      };
      const context = {
        state: soundsStore.createInitialState(),
        i18n: EN_I18N,
      };
      const store = {};
      for (const [name, storeFunction] of Object.entries(soundsStore)) {
        if (typeof storeFunction === "function") {
          store[name] = vi.fn((payload) => storeFunction(context, payload));
        }
      }
      store.setItems({ data: repositoryState.sounds });

      return {
        deps: {
          i18n: EN_I18N,
          appService: { showAlert: vi.fn(), showToast: vi.fn() },
          projectService: {
            ensureRepository: vi.fn(async () => {}),
            getState: vi.fn(() => repositoryState),
            getRepositoryState: vi.fn(() => repositoryState),
            getResourceUsage: vi.fn(async () => usage),
            getResourceFolderUsage: vi.fn(async () => folderUsage),
            prepareResourceUsage: vi.fn(async () => {}),
            deleteSoundIfUnused: vi.fn(async () => ({ deleted: true })),
            deleteSounds: vi.fn(async () => ({ valid: true })),
          },
          store,
          refs: {},
          render: vi.fn(),
        },
        selectView: () => soundsStore.selectViewData(context),
      };
    };

    it("lists where it is used instead of deleting it from the grid", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_SOUND_USAGE,
      });

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "sound-1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "sounds",
        resourceId: "sound-1",
      });
      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "sound-1",
        blockedDeleteItemName: "Sound One",
      });
      expect(deps.render).toHaveBeenCalled();
      expect(deps.projectService.deleteSoundIfUnused).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used from the mobile detail sheet without asking to confirm", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_SOUND_USAGE,
      });
      deps.store.setSelectedItemId({ itemId: "sound-1" });

      await handleMobileDetailDeleteClick(deps, {
        _event: { preventDefault: vi.fn(), stopPropagation: vi.fn() },
      });

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "sound-1",
        mobileDeleteDialogOpen: false,
      });
      expect(deps.projectService.deleteSoundIfUnused).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("stops a confirmed delete when the sound came into use meanwhile", async () => {
      const { deps, selectView } = createDeleteDeps();
      deps.projectService.getResourceUsage
        .mockResolvedValueOnce(UNUSED_SOUND_USAGE)
        .mockResolvedValueOnce(USED_SOUND_USAGE);
      deps.store.setSelectedItemId({ itemId: "sound-1" });

      await handleMobileDetailDeleteClick(deps, {
        _event: { preventDefault: vi.fn(), stopPropagation: vi.fn() },
      });
      expect(selectView().mobileDeleteDialogOpen).toBe(true);

      await handleMobileDeleteDialogConfirm(deps);

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "sound-1",
        mobileDeleteDialogOpen: false,
      });
      expect(deps.projectService.deleteSoundIfUnused).not.toHaveBeenCalled();
    });

    it("deletes a sound nothing uses from the grid", async () => {
      const { deps, selectView } = createDeleteDeps();

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "sound-1" } },
      });

      expect(deps.projectService.deleteSoundIfUnused).toHaveBeenCalledWith({
        soundId: "sound-1",
        checkTargets: [],
      });
      expect(selectView().blockedDeleteItemId).toBeUndefined();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when the file explorer deletes it", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_SOUND_USAGE,
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "sound-1", item: { value: "delete-item" } },
        },
      });

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "sound-1",
        blockedDeleteItemName: "Sound One",
      });
      expect(deps.projectService.deleteSounds).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists the used sounds of a folder instead of deleting it", async () => {
      const { deps, selectView } = createDeleteDeps({
        folderUsage: {
          items: [
            {
              id: "sound-1",
              name: "Sound One",
              usages: USED_SOUND_USAGE.usages,
            },
          ],
          blocksDelete: true,
        },
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "folder-1", item: { value: "delete-item" } },
        },
      });

      expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
        resourceType: "sounds",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(selectView()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: "folder-1",
        blockedDeleteFolderName: "Folder One",
      });
      expect(deps.projectService.deleteSounds).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("closes the list", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_SOUND_USAGE,
      });
      await handleItemDelete(deps, {
        _event: { detail: { itemId: "sound-1" } },
      });
      deps.render.mockClear();

      handleBlockedDeleteDialogClose(deps);

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: undefined,
      });
      expect(deps.render).toHaveBeenCalledOnce();
    });

    it("starts finding where sounds are used when the page mounts", () => {
      vi.stubGlobal("requestAnimationFrame", (callback) => callback());
      const { deps } = createDeleteDeps();

      handleAfterMount(deps);

      expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
    });
  });
});
