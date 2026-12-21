// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { beforeAll, describe, expect, it } from "vitest";
import * as handlers from "../../src/components/resource-import-dialog/resource-import-dialog.handlers.js";
import * as store from "../../src/components/resource-import-dialog/resource-import-dialog.store.js";
import Subject from "../../src/deps/subject.js";
import createText from "../../node_modules/@rettangoli/ui/src/primitives/text.js";

const readYaml = (path) =>
  yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));

const view = readYaml(
  "../../src/components/resource-import-dialog/resource-import-dialog.view.yaml",
);
view.template = parse(view.template);
const schema = readYaml(
  "../../src/components/resource-import-dialog/resource-import-dialog.schema.yaml",
);

const creator = {
  id: "creator-1",
  name: "Creator One",
  avatarUrl: "https://files.example/avatar.png",
};

// A card whose summary runs well past two lines on a phone.
const longSummary = Array.from(
  { length: 12 },
  (_, index) => `Background ${index + 1} in day, sunset and night.`,
).join(" ");

const pack = {
  id: "pack-1",
  title: "Pack One",
  summary: longSummary,
  assetCounts: [{ assetType: "IMAGES", count: 2 }],
  assetCount: 2,
  coverUrl: "https://files.example/pack-1.png",
  creator,
};

// jsdom does not apply the constructed stylesheet. Check the rule against
// the elements rendered by both real grids.
const expectClamped = (element) => {
  const rule = Object.keys(view.styles).find(
    (selector) =>
      selector.includes(".cardSummary") && element.matches(selector),
  );
  expect(rule).toBeDefined();
  expect(view.styles[rule]).toMatchObject({
    "-webkit-line-clamp": "2",
    overflow: "hidden",
  });
};

beforeAll(() => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  // The app's rtgl-text, which resets its own inline overflow when it
  // connects.
  customElements.define("rtgl-text", createText({}));
  const ResourceImportDialog = createComponent(
    { handlers, schema, store, view },
    {
      appService: {},
      subject: new Subject(),
      projectService: {
        cancelResourceImport() {},
        discardResourceImportPlan() {},
      },
    },
  );
  customElements.define(
    "rvn-resource-import-dialog-cards-test",
    ResourceImportDialog,
  );
});

// The summary box of each card in a grid, by pack id.
const summaryBoxes = (grid) =>
  Object.fromEntries(
    [...grid.querySelectorAll("[data-pack-id]")].map((card) => [
      card.dataset.packId,
      card.querySelector(".cardSummary"),
    ]),
  );

describe("resource-import-dialog store cards", () => {
  it("keeps the picker title inset at the inline start in RTL on desktop and phone", () => {
    const styles = view.styles;
    for (const [rules, inset] of [
      [styles, "24px 14px"],
      [styles["@media (max-width: 768px)"], "16px 10px"],
    ]) {
      expect(rules[".pickerHeader"]["padding-inline"]).toBe(inset);
      expect(rules[".pickerHeader"].padding).toBeUndefined();
    }
  });

  it("omits blank summaries and aligns creator bylines within a row", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-cards-test",
    );
    document.body.append(dialog);
    const packs = [
      pack,
      { ...pack, id: "pack-2", summary: "One line." },
      { ...pack, id: "pack-3", summary: "" },
    ];

    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.store.setCatalogPage({ packs });
    dialog.render();
    const storeBoxes = summaryBoxes(
      dialog.shadowRoot.querySelector("#packGrid"),
    );

    dialog.store.startCreatorLoad({
      requestId: "request-2",
      creatorId: "creator-1",
    });
    dialog.store.setCreatorPage({
      profile: { ...creator, description: [], links: [] },
      packs,
    });
    dialog.render();
    const creatorBoxes = summaryBoxes(
      dialog.shadowRoot.querySelector("#creatorPackGrid"),
    );

    for (const boxes of [storeBoxes, creatorBoxes]) {
      expect(Object.keys(boxes)).toEqual(["pack-1", "pack-2", "pack-3"]);
      expect(boxes["pack-1"].textContent.trim()).toBe(longSummary);
      expect(boxes["pack-2"].textContent.trim()).toBe("One line.");
      expect(boxes["pack-3"]).toBeNull();
      for (const box of [boxes["pack-1"], boxes["pack-2"]]) {
        expect(box.nextElementSibling.textContent).toContain("Creator One");
      }
    }
    expect(view.styles[".cardByline"]["margin-top"]).toBe("auto");

    dialog.remove();
  });

  it("allows two title lines and truncates the creator on both grids", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-cards-test",
    );
    document.body.append(dialog);
    const longCreator = {
      ...creator,
      name: "Creator One With A Name Longer Than Any Card",
    };
    const longPack = {
      ...pack,
      title: "Pack One With A Title Longer Than Any Card",
      creator: longCreator,
    };
    // A title or name as rtgl-text styles it once connected.
    const lineOf = (text) => ({
      whiteSpace: text.style.whiteSpace,
      overflow: text.style.overflow,
      textOverflow: text.style.textOverflow,
      minWidth: text.style.minWidth,
    });
    const oneLine = {
      whiteSpace: "nowrap",
      overflow: "hidden",
      textOverflow: "ellipsis",
      minWidth: "0",
    };
    const expectTitleAndCreator = (card) => {
      const title = card.querySelector(".cardTitle");
      const creatorName = card.querySelector(".cardByline rtgl-text");
      expect(title.textContent).toBe(longPack.title);
      expectClamped(title);
      expect(creatorName.textContent).toBe(longCreator.name);
      // The name shrinks beside the avatar, so its ellipsis shows.
      expect(lineOf(creatorName)).toEqual(oneLine);
    };

    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.store.setCatalogPage({ packs: [longPack] });
    dialog.render();
    expectTitleAndCreator(
      dialog.shadowRoot.querySelector("#packGrid [data-pack-id]"),
    );

    dialog.store.startCreatorLoad({
      requestId: "request-2",
      creatorId: "creator-1",
    });
    dialog.store.setCreatorPage({
      profile: { ...longCreator, description: [], links: [] },
      packs: [longPack],
    });
    dialog.render();
    expectTitleAndCreator(
      dialog.shadowRoot.querySelector("#creatorPackGrid [data-pack-id]"),
    );

    dialog.remove();
  });

  it("keeps a long summary's hidden lines inside its card on the store list", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-cards-test",
    );
    document.body.append(dialog);
    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.store.setCatalogPage({ packs: [pack] });
    dialog.render();

    const card = dialog.shadowRoot.querySelector("#packGrid [data-pack-id]");
    expect(card.textContent).toContain("Creator One");
    expectClamped(card.querySelector(".cardSummary"));

    dialog.remove();
  });

  it("keeps a long summary's hidden lines inside its card on a creator page", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-cards-test",
    );
    document.body.append(dialog);
    dialog.store.startCreatorLoad({
      requestId: "request-1",
      creatorId: "creator-1",
    });
    dialog.store.setCreatorPage({
      profile: { ...creator, description: [], links: [] },
      packs: [pack],
    });
    dialog.render();

    const card = dialog.shadowRoot.querySelector(
      "#creatorPackGrid [data-pack-id]",
    );
    expect(card.textContent).toContain("Creator One");
    expectClamped(card.querySelector(".cardSummary"));

    dialog.remove();
  });
});
