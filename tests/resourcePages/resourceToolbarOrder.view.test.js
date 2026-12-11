import { describe, expect, it } from "vitest";
import * as catalogStore from "../../src/components/catalogResourcesView/catalogResourcesView.store.js";
import * as charactersStore from "../../src/components/charactersResourcesView/charactersResourcesView.store.js";
import * as variablesStore from "../../src/components/groupVariablesView/groupVariablesView.store.js";
import * as mediaStore from "../../src/components/mediaResourcesView/mediaResourcesView.store.js";
import * as textStyleStore from "../../src/components/textStyleResourcesView/textStyleResourcesView.store.js";
import { EN_I18N } from "../support/i18n.js";
import { renderedElementIds, renderViewYaml } from "../support/renderView.js";

// The resource page toolbars, with the props their pages pass. Every page
// asks for Filter, and the grid pages also ask for Zoom.
const toolbars = [
  {
    name: "media (images, sounds, videos and others)",
    component: "mediaResourcesView",
    store: mediaStore,
    props: { showZoomControls: true, zoomControlMode: "columns" },
  },
  {
    name: "catalog (colors, fonts, transforms and others)",
    component: "catalogResourcesView",
    store: catalogStore,
    props: { showZoomControls: true, zoomControlMode: "columns" },
  },
  {
    name: "text styles",
    component: "textStyleResourcesView",
    store: textStyleStore,
    props: { showZoomControls: true, zoomControlMode: "columns" },
  },
  {
    name: "characters",
    component: "charactersResourcesView",
    store: charactersStore,
    props: {},
  },
  {
    name: "variables",
    component: "groupVariablesView",
    store: variablesStore,
    props: {},
  },
];

const desktopProps = {
  navTitle: "Resources",
  searchInFilterPopover: true,
  showTagFilter: true,
};

const phoneProps = {
  ...desktopProps,
  mobileLayout: true,
  showMenuButton: true,
  menuButtonPlacement: "trailing",
  showSearch: false,
};

// The ids of the toolbar's actions, in the order they show. The three-dot
// menu is inside rvn-resource-import-action, so it is not listed here; the
// menuButton listed is the phone's file explorer button.
const TOOLBAR_ACTION_IDS = new Set([
  "resourceImportAction",
  "zoomOut",
  "zoomButton",
  "searchInput",
  "tagFilterButton",
  "menuButton",
]);

const renderToolbarActions = ({ component, store, props }) => {
  const state = store.createInitialState({ props });
  const ids = renderedElementIds(
    renderViewYaml(
      `src/components/${component}/${component}.view.yaml`,
      store.selectViewData({ state, props, i18n: EN_I18N }),
    ),
  );
  return ids
    .slice(0, ids.indexOf("scrollContainer"))
    .filter((id) => TOOLBAR_ACTION_IDS.has(id));
};

describe("resource page toolbar order", () => {
  it.each(toolbars)(
    "puts the Asset Store first on wide layouts: $name",
    (toolbar) => {
      const actions = renderToolbarActions({
        ...toolbar,
        props: { ...desktopProps, ...toolbar.props },
      });

      expect(actions[0]).toBe("resourceImportAction");
      expect(actions).toContain("tagFilterButton");
      if (toolbar.props.showZoomControls) {
        expect(actions).toContain("zoomButton");
      }
    },
  );

  it.each(toolbars)(
    "puts the Asset Store first and the file explorer button last on phones: $name",
    (toolbar) => {
      const actions = renderToolbarActions({
        ...toolbar,
        props: { ...phoneProps, ...toolbar.props },
      });

      // Zoom and Filter are in the three-dot menu, after the Asset Store
      // button inside rvn-resource-import-action.
      expect(actions).toEqual(["resourceImportAction", "menuButton"]);
    },
  );
});
