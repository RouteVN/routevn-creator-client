import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createInitialState,
  selectViewData,
} from "../../src/components/mediaResourcesView/mediaResourcesView.store.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

describe("mediaResourcesView view", () => {
  it("distinguishes grid background clicks from cards and controls", () => {
    const view = readFileSync(
      new URL(
        "../../src/components/mediaResourcesView/mediaResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(view).toContain("handler: handleScrollContainerClick");
    expect(view).toContain("data-resource-view-item=true");
    expect(view).toContain("data-resource-view-control=true");
  });

  it("renders the optional back action as an outline navbar icon", () => {
    const view = readFileSync(
      new URL(
        "../../src/components/mediaResourcesView/mediaResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(view).toContain(
      'rtgl-button#backButton sq pre=chevronLeft v=ol aria-label="${backButtonLabel}" title="${backButtonLabel}"',
    );
  });

  it("places filter and zoom popovers below and right-aligned to their buttons", () => {
    const view = readFileSync(
      new URL(
        "../../src/components/mediaResourcesView/mediaResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(view).toContain("rtgl-popover#tagFilterPopover");
    expect(view).toContain("rtgl-popover#zoomPopover");
    expect(view.match(/place=be/g)).toHaveLength(2);
  });

  it("passes ordered overflow actions through the import menu", () => {
    const view = readFileSync(
      new URL(
        "../../src/components/mediaResourcesView/mediaResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(view).toContain("resourceImportAction:");
    expect(view).toContain("handler: handleResourceImportMenuAction");
    const props = {
      storeContext: "videos",
      mobileLayout: true,
      showZoomControls: true,
      zoomControlMode: "columns",
      showTagFilter: true,
    };
    const tree = renderViewTree(
      "src/components/mediaResourcesView/mediaResourcesView.view.yaml",
      selectViewData({ state: createInitialState({ props }), props }),
    );
    const action = viewElements(tree).find(
      (node) => node.data?.attrs?.id === "resourceImportAction",
    );
    expect(action.data.props.storeContext).toBe("videos");
    expect(
      action.data.props.additionalMenuItems.map((item) => item.value),
    ).toEqual(["zoom", "filter"]);
    expect(view).toContain("$if showZoomPopover:");
  });

  it("passes font family names to previews without interpolating selector text", () => {
    const view = readFileSync(
      new URL(
        "../../src/components/mediaResourcesView/mediaResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(view.match(/:fontFamily=\$\{item\.fontFamily\}/g)).toHaveLength(2);
    expect(view).not.toContain(" fontFamily=${item.fontFamily}");
  });
});
