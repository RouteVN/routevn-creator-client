import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const viewSource = readFileSync(
  new URL(
    "../../src/components/resourceImportAction/resourceImportAction.view.yaml",
    import.meta.url,
  ),
  "utf8",
);

describe("resourceImportAction.view", () => {
  it("renders an Asset Store button, an optional three-dot menu and the pack import dialog", () => {
    expect(viewSource).toContain("$if showStoreButton:");
    expect(viewSource).toContain(
      'rtgl-button#storeButton sq pre=store v=ol aria-label="${storeLabel}" title="${storeLabel}"',
    );
    expect(viewSource).toContain("handler: handleStoreButtonClick");
    expect(viewSource).toContain("$if showMenuButton:");
    expect(viewSource).toContain("rtgl-button#menuButton sq pre=ellipsis v=ol");
    expect(viewSource).toContain("rtgl-dropdown-menu#menu");
    expect(viewSource).toContain("rvn-resource-import-dialog#importDialog");
  });

  it("ships the storefront icon the button uses", () => {
    expect(existsSync(new URL("../../svg/store.svg", import.meta.url))).toBe(
      true,
    );
  });
});
