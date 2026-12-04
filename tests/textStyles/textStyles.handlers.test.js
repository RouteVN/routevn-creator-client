import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import * as textStylesStore from "../../src/pages/textStyles/textStyles.store.js";
import {
  handleAddFormAction,
  handleAddFormAddOptionClick,
  handleAddTextStyleClick,
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleCreateTagFormAction,
  handleDataChanged,
  handleDetailHeaderClick,
  handleDetailPreviewClick,
  handleEditFormAction,
  handleFileExplorerAction,
  handleFileExplorerKeyboardScopeKeyDown,
  handleItemDelete,
  handleItemDuplicate,
  handleMobileDetailDeleteClick,
  handleMobileDetailDuplicateClick,
  handleMobileDetailOpenClick,
  handleTextStyleItemDoubleClick,
  handleTextStyleItemEdit,
} from "../../src/pages/textStyles/textStyles.handlers.js";
import { EN_I18N } from "../support/i18n.js";

const createTextStyle = () => ({
  id: "text-style-1",
  type: "textStyle",
  name: "Text Style One",
  description: "Dialogue text.",
  tagIds: ["tag-1"],
  fontId: ["font-1"],
  colorId: "color-1",
  fontSize: 24,
  lineHeight: 1.5,
  fontWeight: "400",
  previewText: "Preview One",
});

// The page on its real store, with a project of one text style.
const createPage = async ({ fonts, colors } = {}) => {
  let state = textStylesStore.createInitialState();
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return textStylesStore[name]({ state, i18n: EN_I18N }, payload);
        }
        let result;
        state = produce(state, (draft) => {
          result = textStylesStore[name]({ state: draft }, payload);
        });
        return result;
      },
    },
  );
  const repositoryState = {
    tags: {
      textStyles: {
        items: { "tag-1": { id: "tag-1", type: "tag", name: "Dialogue" } },
        tree: [{ id: "tag-1" }],
      },
    },
    colors: colors ?? {
      items: {
        "color-1": { id: "color-1", type: "color", name: "White", hex: "#fff" },
      },
      tree: [{ id: "color-1" }],
    },
    fonts: fonts ?? {
      items: {
        "font-1": {
          id: "font-1",
          type: "font",
          name: "font-1.ttf",
          fontFamily: "Font One",
          fileId: "file-1",
        },
        "font-2": {
          id: "font-2",
          type: "font",
          name: "font-2.ttf",
          fontFamily: "Font Two",
          fileId: "file-2",
          minWeight: 700,
          defaultWeight: 700,
          maxWeight: 700,
        },
      },
      tree: [{ id: "font-1" }, { id: "font-2" }],
    },
    files: { items: {}, tree: [] },
    textStyles: {
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "text-style-1": createTextStyle(),
      },
      tree: [{ id: "folder-1", children: [{ id: "text-style-1" }] }],
    },
  };
  // The store keeps what it reads, frozen, so the project changes by
  // replacing its collections.
  const withItem = (collection, id, data) => ({
    items: { ...collection.items, [id]: { id, ...data } },
    tree: [...collection.tree, { id }],
  });
  const deps = {
    store,
    i18n: EN_I18N,
    render: vi.fn(),
    refs: {
      fileExplorer: {
        selectItem: vi.fn(),
        getSelectedItem: vi.fn(() => ({
          itemId: "text-style-1",
          isFolder: false,
        })),
      },
      addForm: { getValues: vi.fn(() => ({ tagIds: [] })), setValues: vi.fn() },
      editForm: { reset: vi.fn(), setValues: vi.fn() },
    },
    appService: {
      getPayload: vi.fn(() => ({ p: "project-1" })),
      navigate: vi.fn(),
      showAlert: vi.fn(),
      showToast: vi.fn(),
      reportError: vi.fn(),
    },
    projectService: {
      getRepositoryState: vi.fn(() => repositoryState),
      getState: vi.fn(() => repositoryState),
      createTextStyle: vi.fn(async ({ textStyleId, data }) => {
        repositoryState.textStyles = withItem(
          repositoryState.textStyles,
          textStyleId,
          data,
        );
        return { valid: true };
      }),
      updateTextStyle: vi.fn(async ({ textStyleId, data }) => {
        const { items, tree } = repositoryState.textStyles;
        repositoryState.textStyles = {
          items: {
            ...items,
            [textStyleId]: { ...items[textStyleId], ...data },
          },
          tree,
        };
        return { valid: true };
      }),
      duplicateTextStyle: vi.fn(async ({ textStyleId }) => {
        repositoryState.textStyles = withItem(
          repositoryState.textStyles,
          "text-style-copy",
          { ...repositoryState.textStyles.items[textStyleId] },
        );
        return "text-style-copy";
      }),
      createTag: vi.fn(async ({ scopeKey, tagId, data }) => {
        repositoryState.tags = {
          ...repositoryState.tags,
          [scopeKey]: withItem(repositoryState.tags[scopeKey], tagId, data),
        };
        return { valid: true };
      }),
    },
  };
  await handleDataChanged(deps);
  return {
    deps,
    state: () => state,
    view: () => textStylesStore.selectViewData({ state, i18n: EN_I18N }),
    repositoryState,
  };
};

const editorCall = (textStyleId) => [
  "/project/text-style-editor",
  { p: "project-1", ts: textStyleId },
];

const submitAdd = (deps, values) =>
  handleAddFormAction(deps, {
    _event: { detail: { actionId: "submit", values } },
  });

describe("textStyles handlers", () => {
  it("opens text styles in the editor", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.store.setSelectedItemId({ itemId: "text-style-1" });

    handleTextStyleItemDoubleClick(deps, {
      _event: { detail: { itemId: "text-style-1" } },
    });
    handleTextStyleItemEdit(deps, {
      _event: { detail: { itemId: "text-style-1" } },
    });
    handleMobileDetailOpenClick(deps);
    handleDetailPreviewClick(deps);
    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "text-style-1", item: { value: "edit-item" } },
      },
    });
    const keyEvent = {
      key: "e",
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      composedPath: () => [],
    };
    handleFileExplorerKeyboardScopeKeyDown(deps, { _event: keyEvent });
    handleTextStyleItemDoubleClick(deps, {
      _event: { detail: { itemId: "folder-1", isFolder: true } },
    });

    expect(deps.appService.navigate.mock.calls).toEqual([
      editorCall("text-style-1"),
      editorCall("text-style-1"),
      editorCall("text-style-1"),
      editorCall("text-style-1"),
      editorCall("text-style-1"),
      editorCall("text-style-1"),
    ]);
    expect(keyEvent.preventDefault).toHaveBeenCalled();
  });

  it("adds a text style with the first font and color, and opens it", async () => {
    const page = await createPage();
    const { deps } = page;
    handleAddTextStyleClick(deps, {
      _event: { detail: { groupId: "folder-1" } },
    });
    expect(page.view().isAddDialogOpen).toBe(true);

    await submitAdd(deps, {
      name: " Text Style Two ",
      description: "Narration.",
      tagIds: ["tag-1"],
    });

    const [{ textStyleId, data, parentId, position }] =
      deps.projectService.createTextStyle.mock.calls[0];
    expect(data).toEqual({
      type: "textStyle",
      name: "Text Style Two",
      description: "Narration.",
      tagIds: ["tag-1"],
      fontId: ["font-1"],
      colorId: "color-1",
      fontSize: 16,
      lineHeight: 1.5,
      fontWeight: "400",
    });
    expect(parentId).toBe("folder-1");
    expect(position).toBe("last");
    expect(page.view().isAddDialogOpen).toBe(false);
    expect(deps.appService.navigate).toHaveBeenCalledWith(
      ...editorCall(textStyleId),
    );
  });

  it("starts a new text style at its font's own weight, without empty tags", async () => {
    const page = await createPage({
      fonts: {
        items: {
          "font-2": {
            id: "font-2",
            type: "font",
            fontFamily: "Font Two",
            fileId: "file-2",
            minWeight: 700,
            defaultWeight: 700,
            maxWeight: 700,
          },
        },
        tree: [{ id: "font-2" }],
      },
    });
    handleAddTextStyleClick(page.deps, {
      _event: { detail: { groupId: "_root" } },
    });

    await submitAdd(page.deps, { name: "Text Style Two", tagIds: [] });

    const [{ data, parentId }] =
      page.deps.projectService.createTextStyle.mock.calls[0];
    expect(data).toMatchObject({ fontId: ["font-2"], fontWeight: "700" });
    expect(data).not.toHaveProperty("tagIds");
    expect(parentId).toBeUndefined();
  });

  it("asks for a name, and for a font and a color in the project", async () => {
    const page = await createPage({ colors: { items: {}, tree: [] } });
    const { deps } = page;

    await submitAdd(deps, { name: " " });
    expect(deps.appService.showAlert).toHaveBeenLastCalledWith({
      message: "Text style name is required.",
      title: "Warning",
    });

    await submitAdd(deps, { name: "Text Style Two" });
    expect(deps.appService.showAlert).toHaveBeenLastCalledWith({
      message:
        "Add a font and a color to the project before adding a text style.",
      title: "Warning",
    });
    expect(deps.projectService.createTextStyle).not.toHaveBeenCalled();
    expect(deps.appService.navigate).not.toHaveBeenCalled();
  });

  it("puts a tag created from the add form into the form", async () => {
    const page = await createPage();
    const { deps } = page;

    handleAddFormAddOptionClick(deps);
    expect(page.view().isCreateTagDialogOpen).toBe(true);
    await handleCreateTagFormAction(deps, {
      _event: {
        detail: { actionId: "submit", values: { name: "Narration" } },
      },
    });

    const [{ tagId }] = deps.projectService.createTag.mock.calls[0];
    expect(deps.refs.addForm.setValues).toHaveBeenCalledWith({
      values: { tagIds: [tagId] },
    });
  });

  it("edits the name, description and tags from the detail header", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.store.setSelectedItemId({ itemId: "text-style-1" });

    handleDetailHeaderClick(deps);

    const values = {
      name: "Text Style One",
      description: "Dialogue text.",
      tagIds: ["tag-1"],
    };
    expect(page.view()).toMatchObject({
      isEditDialogOpen: true,
      editDefaultValues: values,
    });
    expect(deps.refs.editForm.reset).toHaveBeenCalledOnce();
    expect(deps.refs.editForm.setValues).toHaveBeenCalledWith({ values });

    await handleEditFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: { name: " Text Style Renamed ", description: "", tagIds: [] },
        },
      },
    });

    expect(deps.projectService.updateTextStyle).toHaveBeenCalledWith({
      textStyleId: "text-style-1",
      data: { name: "Text Style Renamed", description: "", tagIds: [] },
    });
    expect(page.view()).toMatchObject({
      isEditDialogOpen: false,
      selectedItemId: "text-style-1",
      selectedDetailName: "Text Style Renamed",
    });
  });

  describe("deleting a text style that is used", () => {
    // A visual on a line can hold its own layout, with text in a text style.
    const SCENE_USAGE = {
      type: "scene",
      id: "scene-1",
      name: "Scene One",
      lines: [],
    };

    // The project has a second text style, so the minimum does not apply,
    // and text-style-1 is used.
    const createDeletePage = async () => {
      const page = await createPage();
      const { deps, repositoryState } = page;
      repositoryState.textStyles = {
        items: {
          ...repositoryState.textStyles.items,
          "text-style-2": {
            ...createTextStyle(),
            id: "text-style-2",
            name: "Caption",
          },
        },
        tree: [...repositoryState.textStyles.tree, { id: "text-style-2" }],
      };
      await handleDataChanged(deps);
      deps.projectService.ensureRepository = vi.fn(async () => {});
      deps.projectService.prepareResourceUsage = vi.fn(async () => {});
      deps.projectService.getResourceUsage = vi.fn(async ({ resourceId }) => ({
        usages: resourceId === "text-style-1" ? [SCENE_USAGE] : [],
        blocksDelete: resourceId === "text-style-1",
      }));
      deps.projectService.getResourceFolderUsage = vi.fn(async () => ({
        items: [
          {
            id: "text-style-1",
            name: "Text Style One",
            usages: [SCENE_USAGE],
          },
        ],
        blocksDelete: true,
      }));
      deps.projectService.deleteTextStyles = vi.fn(async () => ({
        valid: true,
      }));
      return page;
    };

    const deleteFromExplorer = (deps, itemId) =>
      handleFileExplorerAction(deps, {
        _event: { detail: { itemId, item: { value: "delete-item" } } },
      });

    it("starts finding where text styles are used when the page opens", async () => {
      const { deps } = await createDeletePage();
      // Opening also focuses the explorer on the next frame.
      vi.stubGlobal("requestAnimationFrame", vi.fn());

      try {
        handleAfterMount(deps);
      } finally {
        vi.unstubAllGlobals();
      }

      expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
    });

    it("lists where it is used instead of deleting it from the center menu", async () => {
      const page = await createDeletePage();
      const { deps } = page;

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "text-style-1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "textStyles",
        resourceId: "text-style-1",
      });
      expect(page.view()).toMatchObject({
        blockedDeleteItemId: "text-style-1",
        blockedDeleteItemName: "Text Style One",
        blockedDeleteFolderId: undefined,
      });
      expect(deps.render).toHaveBeenCalled();
      expect(deps.projectService.deleteTextStyles).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when deleted from the phone detail sheet", async () => {
      const page = await createDeletePage();
      const { deps } = page;
      deps.store.setSelectedItemId({ itemId: "text-style-1" });

      await handleMobileDetailDeleteClick(deps);

      expect(page.view().blockedDeleteItemId).toBe("text-style-1");
      expect(deps.projectService.deleteTextStyles).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("deletes a text style nothing uses", async () => {
      const page = await createDeletePage();
      const { deps } = page;

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "text-style-2" } },
      });

      expect(page.view().blockedDeleteItemId).toBeUndefined();
      expect(deps.projectService.deleteTextStyles).toHaveBeenCalledWith({
        textStyleIds: ["text-style-2"],
      });
    });

    it("still keeps the project's last text style, with an alert", async () => {
      const page = await createPage();
      const { deps } = page;
      deps.projectService.getResourceUsage = vi.fn(async () => ({
        usages: [],
        blocksDelete: false,
      }));
      deps.projectService.deleteTextStyles = vi.fn(async () => ({
        valid: true,
      }));

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "text-style-1" } },
      });

      expect(deps.appService.showAlert).toHaveBeenCalledWith({
        message: "At least one text style must remain.",
      });
      expect(page.view().blockedDeleteItemId).toBeUndefined();
      expect(deps.projectService.deleteTextStyles).not.toHaveBeenCalled();
    });

    it("reports a check that fails and deletes nothing", async () => {
      const page = await createDeletePage();
      const { deps } = page;
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      deps.projectService.getResourceUsage = vi.fn(async () => {
        throw new Error("Scene could not be read");
      });

      try {
        await handleItemDelete(deps, {
          _event: { detail: { itemId: "text-style-1" } },
        });
      } finally {
        consoleError.mockRestore();
      }

      expect(deps.appService.showAlert).toHaveBeenCalledWith({
        message: expect.stringContaining("Failed to delete resource."),
        title: "Error",
      });
      expect(page.view().blockedDeleteItemId).toBeUndefined();
      expect(deps.projectService.deleteTextStyles).not.toHaveBeenCalled();
    });

    it("lists where it is used when the file explorer deletes it", async () => {
      const page = await createDeletePage();
      const { deps } = page;

      await deleteFromExplorer(deps, "text-style-1");

      expect(page.view().blockedDeleteItemId).toBe("text-style-1");
      expect(deps.projectService.deleteTextStyles).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists the used text styles of a folder instead of deleting it", async () => {
      const page = await createDeletePage();
      const { deps } = page;

      await deleteFromExplorer(deps, "folder-1");

      expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
        resourceType: "textStyles",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(page.view()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: "folder-1",
        blockedDeleteFolderName: "Folder One",
      });
      expect(deps.projectService.deleteTextStyles).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("closes the list", async () => {
      const page = await createDeletePage();
      const { deps } = page;
      await handleItemDelete(deps, {
        _event: { detail: { itemId: "text-style-1" } },
      });
      deps.render.mockClear();

      handleBlockedDeleteDialogClose(deps);

      expect(page.view().blockedDeleteItemId).toBeUndefined();
      expect(deps.render).toHaveBeenCalledOnce();
    });
  });

  it("duplicates a text style from the center menu and the phone detail sheet", async () => {
    const page = await createPage();
    const { deps } = page;

    await handleItemDuplicate(deps, {
      _event: { detail: { itemId: "text-style-1" } },
    });
    expect(deps.projectService.duplicateTextStyle).toHaveBeenCalledWith({
      textStyleId: "text-style-1",
    });
    expect(page.view().selectedItemId).toBe("text-style-copy");
    expect(deps.refs.fileExplorer.selectItem).toHaveBeenLastCalledWith({
      itemId: "text-style-copy",
    });

    deps.store.setSelectedItemId({ itemId: "text-style-1" });
    await handleMobileDetailDuplicateClick(deps);
    expect(deps.projectService.duplicateTextStyle).toHaveBeenCalledTimes(2);
  });
});
