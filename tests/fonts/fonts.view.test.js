import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";
import * as fontsStore from "../../src/pages/fonts/fonts.store.js";

const FONTS_VIEW_PATH = "src/pages/fonts/fonts.view.yaml";

// The fonts page rendered after `setup` runs on its store.
const renderFontsView = (setup) => {
  const context = { state: fontsStore.createInitialState(), i18n: EN_I18N };
  fontsStore.setItems(context, {
    data: {
      tree: [{ id: "folder-1", children: [{ id: "font-1" }] }],
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "font-1": {
          id: "font-1",
          type: "font",
          name: "Font One",
          parentId: "folder-1",
        },
      },
    },
  });
  setup(context);

  return renderViewTree(FONTS_VIEW_PATH, fontsStore.selectViewData(context));
};

// The "Used in" lists in `tree`, as the props each one gets.
const selectResourceUsages = (tree) =>
  viewElements(tree)
    .filter((element) => element.sel === "rvn-resource-usage")
    .map((element) => ({ id: element.data.attrs.id, ...element.data.props }));

const findElementById = (tree, id) =>
  viewElements(tree).find((element) => element.data?.attrs?.id === id);

describe("fonts view usage", () => {
  it("lists where the selected font is used in the detail panel", () => {
    const tree = renderFontsView((context) => {
      fontsStore.setSelectedItemId(context, { itemId: "font-1" });
    });

    expect(selectResourceUsages(findElementById(tree, "detailView"))).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "fonts",
        resourceId: "font-1",
        resourceName: "Font One",
      }),
    ]);
  });

  it("lists where the selected font is used in the mobile detail sheet", () => {
    const tree = renderFontsView((context) => {
      fontsStore.setUiConfig(context, { uiConfig: { id: "touch" } });
      fontsStore.setSelectedItemId(context, { itemId: "font-1" });
    });

    expect(
      selectResourceUsages(findElementById(tree, "mobileDetailView")),
    ).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "fonts",
        resourceId: "font-1",
        resourceName: "Font One",
      }),
    ]);
  });

  it("lists no usage for a selected folder", () => {
    const tree = renderFontsView((context) => {
      fontsStore.setSelectedFolderId(context, { folderId: "folder-1" });
    });

    expect(findElementById(tree, "detailView")).toBeDefined();
    expect(selectResourceUsages(tree)).toEqual([]);
  });

  it("shows why a font or a folder cannot be deleted", () => {
    expect(
      selectResourceUsages(
        renderFontsView((context) => {
          fontsStore.openBlockedDeleteDialog(context, { itemId: "font-1" });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedDeleteDialog",
        mode: "blocked-delete",
        resourceType: "fonts",
        resourceId: "font-1",
        resourceName: "Font One",
      }),
    ]);
    expect(
      selectResourceUsages(
        renderFontsView((context) => {
          fontsStore.openBlockedFolderDeleteDialog(context, {
            folderId: "folder-1",
          });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedFolderDeleteDialog",
        mode: "blocked-folder-delete",
        resourceType: "fonts",
        folderId: "folder-1",
        folderName: "Folder One",
      }),
    ]);

    const { refs } = yaml.load(
      readFileSync(new URL(`../../${FONTS_VIEW_PATH}`, import.meta.url)),
    );
    for (const refName of [
      "blockedDeleteDialog",
      "blockedFolderDeleteDialog",
    ]) {
      expect(refs[refName].eventListeners.close.handler).toBe(
        "handleBlockedDeleteDialogClose",
      );
    }
  });
});

describe("fonts view", () => {
  it("renders one fixed glyph grid in the preview dialog", () => {
    const fontsView = readFileSync(
      new URL("../../src/pages/fonts/fonts.view.yaml", import.meta.url),
      "utf8",
    );

    expect(fontsView).not.toContain("modalPreviewRows");
    expect(fontsView.match(/\$for glyph in/g)).toEqual(["$for glyph in"]);
    expect(fontsView).toContain("$for glyph in modalGlyphList");
  });

  it("passes the edit-preview font family as a property binding", () => {
    const fontsView = readFileSync(
      new URL("../../src/pages/fonts/fonts.view.yaml", import.meta.url),
      "utf8",
    );

    expect(fontsView).toContain(":fontFamily=${editPreviewFontFamily}");
    expect(fontsView).not.toContain(" fontFamily=${editPreviewFontFamily}");
  });

  it("keeps the edit preview within the form width", () => {
    const fontsView = readFileSync(
      new URL("../../src/pages/fonts/fonts.view.yaml", import.meta.url),
      "utf8",
    );

    expect(fontsView).toContain(
      'rtgl-view#editDialogFontPreview slot="font-slot" w=f bw=xs bc=bo br=md p=md cur=pointer style="min-width: 0; max-width: 100%; box-sizing: border-box; overflow: hidden;"',
    );
    expect(fontsView).toContain(
      'previewText="Aa" fontSize=60 width=f height=120 av=c ah=c',
    );
    expect(fontsView).not.toContain('previewText="Aa" fontSize=60 width=320');
  });

  it("keeps a scroll filler below the desktop font grid", () => {
    const fontsView = readFileSync(
      new URL("../../src/pages/fonts/fonts.view.yaml", import.meta.url),
      "utf8",
    );

    expect(fontsView).toContain("scroll-bottom-padding=32vh");
  });

  it("does not refocus the explorer after detail-panel clicks", () => {
    const fontsView = readFileSync(
      new URL("../../src/pages/fonts/fonts.view.yaml", import.meta.url),
      "utf8",
    );
    const blockStart = fontsView.indexOf("  fileExplorerDetailKeyboardScope:");
    const blockEnd = fontsView.indexOf("  fontDialog:", blockStart);
    const detailKeyboardScopeBlock = fontsView.slice(blockStart, blockEnd);

    expect(detailKeyboardScopeBlock).toContain("keydown:");
    expect(detailKeyboardScopeBlock).not.toContain("click:");
    expect(detailKeyboardScopeBlock).not.toContain(
      "handler: handleFileExplorerKeyboardScopeClick",
    );
  });
});
