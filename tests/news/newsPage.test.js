import { describe, expect, it } from "vitest";
import * as newsPageStore from "../../src/pages/news/news.store.js";
import { handleBeforeMount } from "../../src/pages/news/news.handlers.js";
import { renderViewYaml } from "../support/renderView.js";

const openPage = (uiConfig) => {
  const state = newsPageStore.createInitialState();
  handleBeforeMount({
    uiConfig,
    store: {
      setUiConfig: (payload) => newsPageStore.setUiConfig({ state }, payload),
    },
  });
  return renderViewYaml(
    "src/pages/news/news.view.yaml",
    newsPageStore.selectViewData({ state }),
  );
};

describe("the News page in Settings", () => {
  it("shows the Settings menu beside the news, except on touch", () => {
    expect(openPage({ id: "normal" })).toContain("rvn-resource-types");
    expect(openPage({ id: "touch" })).not.toContain("rvn-resource-types");
    for (const id of ["normal", "touch"]) {
      expect(openPage({ id })).toContain('surface="page"');
    }
  });
});
