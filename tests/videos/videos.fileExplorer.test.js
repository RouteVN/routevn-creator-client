import { describe, expect, it, vi } from "vitest";
import { createResourceFileExplorerHandlers } from "../../src/internal/ui/fileExplorer.js";
import { EN_I18N } from "../support/i18n.js";

describe("videos file explorer", () => {
  it("refreshes after deleting a folder nothing in which is used", async () => {
    const refresh = vi.fn(async () => {});
    const deleteVideos = vi.fn(async () => ({ valid: true }));
    const getResourceFolderUsage = vi.fn(async () => ({
      items: [],
      blocksDelete: false,
    }));
    const deps = {
      i18n: EN_I18N,
      appService: {
        showAlert: vi.fn(),
      },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        getState: () => ({
          videos: {
            items: {
              "folder-1": {
                id: "folder-1",
                type: "folder",
                name: "Folder One",
              },
            },
          },
        }),
        getResourceFolderUsage,
        deleteVideos,
      },
    };
    const handlers = createResourceFileExplorerHandlers({
      resourceType: "videos",
      refresh,
    });

    await handlers.handleFileExplorerAction(deps, {
      _event: {
        detail: {
          itemId: "folder-1",
          item: {
            value: "delete-item",
          },
        },
      },
    });

    expect(getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "videos",
      folderId: "folder-1",
      characterId: undefined,
    });
    expect(deleteVideos).toHaveBeenCalledWith({
      videoIds: ["folder-1"],
    });
    expect(refresh).toHaveBeenCalledWith(deps, {
      deletedItemId: "folder-1",
    });
  });
});
