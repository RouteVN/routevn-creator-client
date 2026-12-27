import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("projects view", () => {
  it("shows loading before the settled empty-project state", () => {
    const projectsView = readFileSync(
      new URL("../../src/pages/projects/projects.view.yaml", import.meta.url),
      "utf8",
    );

    const loadingIndex = projectsView.indexOf("$if isProjectsLoading:");
    const emptyIndex = projectsView.indexOf("$elif localEmptyMessage:");

    expect(loadingIndex).toBeGreaterThan(-1);
    expect(emptyIndex).toBeGreaterThan(loadingIndex);
    expect(projectsView).toContain("rtgl-text s=lg c=mu-fg: ${loadingMessage}");
  });

  it("uses the shared navbar style for the projects title and mobile create action", () => {
    const projectsView = readFileSync(
      new URL("../../src/pages/projects/projects.view.yaml", import.meta.url),
      "utf8",
    );

    expect(projectsView).toContain(
      "rtgl-view h=48 w=f bgc=bg bwb=xs ph=md av=c",
    );
    expect(projectsView).toContain("rtgl-text: ${localTitle}");
    expect(projectsView).toContain(
      'rtgl-button#mobileCreateMenuButton pre=plus title="${createButtonText}" aria-label="${createButtonText}"\': ${createButtonText}',
    );
    expect(projectsView).not.toContain("rtgl-button#mobileCreateMenuButton v=");
    expect(projectsView).not.toContain("rtgl-button#mobileCreateMenuButton sq");
    expect(projectsView).not.toContain("rtgl-text s=h3: ${localTitle}");
    expect(projectsView).not.toContain("pt=lg pb=md");
    expect(projectsView).not.toContain(
      'rtgl-button#mobileCreateMenuButton sq pre=plus v="gh"',
    );
  });

  it("keeps the app version visible outside the scrollable project list", () => {
    const projectsView = readFileSync(
      new URL("../../src/pages/projects/projects.view.yaml", import.meta.url),
      "utf8",
    );

    const scrollContainerIndex = projectsView.indexOf(
      "rtgl-view#projectsScroll data-platform=${platform}",
    );
    const footerContainerIndex = projectsView.indexOf(
      'rtgl-view w=f ah=c bgc=bg style="flex-shrink: 0;"',
    );
    const footerTextIndex = projectsView.indexOf(
      "rtgl-text s=xs c=mu-fg: RouteVN Creator ${appVersion}",
    );

    expect(scrollContainerIndex).toBeGreaterThan(-1);
    expect(footerContainerIndex).toBeGreaterThan(scrollContainerIndex);
    expect(projectsView).toContain(
      "rtgl-view.footer sm-w=f w=640 ph=md pv=lg ah=c",
    );
    expect(projectsView).toContain("$if platform != 'web'");
    expect(projectsView).toContain("rtgl-view#appVersionButton");
    // The gear sits on the right, and a spacer as wide sits on the left, so
    // the name and version stay centered. The whole row opens the menu.
    const versionButtonIndex = projectsView.indexOf(
      "rtgl-view#appVersionButton.appVersionButton role=button aria-haspopup=menu d=h av=c ah=c g=sm",
    );
    const versionButtonRow = projectsView.slice(
      versionButtonIndex,
      projectsView.indexOf("$else:", versionButtonIndex),
    );
    expect(versionButtonIndex).toBeGreaterThan(-1);
    expect(versionButtonRow).toContain(
      `'rtgl-view w=16 h=16 aria-hidden=true style="flex-shrink: 0;"': null`,
    );
    expect(versionButtonRow).toContain(
      "rtgl-svg svg=settings wh=16 c=mu-fg aria-hidden=true: null",
    );
    expect(versionButtonRow.indexOf("rtgl-view w=16 h=16")).toBeLessThan(
      versionButtonRow.indexOf("RouteVN Creator ${appVersion}"),
    );
    expect(
      versionButtonRow.indexOf("RouteVN Creator ${appVersion}"),
    ).toBeLessThan(versionButtonRow.indexOf("svg=settings"));
    expect(projectsView).toContain('".appVersionButton:active":');
    expect(projectsView).toContain(
      "rtgl-dropdown-menu#appVersionDropdownMenu ?open=${appVersionMenu.isOpen} x=${appVersionMenu.x} y=${appVersionMenu.y} place=t :items=${appVersionMenu.items}",
    );
    expect(projectsView).toContain("handler: handleAppVersionClick");
    expect(projectsView).toContain("handler: handleAppVersionMenuClickItem");
    expect(projectsView).toContain("handler: handleLanguageDialogClose");
    expect(projectsView).toContain("handler: handleLanguageFormAction");
    // The language suggestion sits above the footer, on every platform.
    expect(projectsView).toContain(
      "rvn-language-suggestion#languageSuggestion",
    );
    expect(projectsView).toContain("handler: handleLocaleSuggestionChange");
    expect(projectsView).toContain("rtgl-dialog#languageDialog");
    // Language and Appearance use the item editor dialog layout, as on the
    // images page.
    expect(projectsView).toContain(
      "rtgl-dialog#languageDialog ?open=${languageDialog.isOpen} s=md md-layout=fixed-top:",
    );
    expect(projectsView).toContain(
      "rtgl-form#languageForm key=${languageDialog.formKey} :form=${languageForm} :defaultValues=${languageDialog.defaultValues} sticky sbv=touch bottom-spacer=96 w=f h=f: null",
    );
    expect(projectsView).toContain(
      "rtgl-dialog#appearanceDialog ?open=${appearanceDialog.isOpen} s=md md-layout=fixed-top:",
    );
    expect(projectsView).toContain(
      "rtgl-form#appearanceForm key=${appearanceDialog.formKey} :form=${appearanceForm} :defaultValues=${appearanceDialog.defaultValues} sticky sbv=touch bottom-spacer=96 w=f h=f: null",
    );
    expect(projectsView).toContain("rtgl-form#languageForm");
    expect(footerTextIndex).toBeGreaterThan(footerContainerIndex);
    expect(projectsView).not.toContain("rtgl-view w=f ah=c pb=lg");
  });

  it("gives project items symmetric horizontal padding", () => {
    const projectsView = readFileSync(
      new URL("../../src/pages/projects/projects.view.yaml", import.meta.url),
      "utf8",
    );

    expect(projectsView).toContain(
      'rtgl-view w=f d=v ph=md style="max-width: 1280px; box-sizing: border-box;"',
    );
    expect(projectsView).not.toContain(
      'rtgl-view w=f d=v pl=md style="max-width: 1280px;"',
    );
    expect(projectsView).not.toContain(
      'rtgl-view w=f d=v ph=lg style="max-width: 1280px;"',
    );
  });

  it("uses the resource form dialog layout for project creation", () => {
    const projectsView = readFileSync(
      new URL("../../src/pages/projects/projects.view.yaml", import.meta.url),
      "utf8",
    );
    const projectCreateDialogView = readFileSync(
      new URL(
        "../../src/components/projectCreateDialog/projectCreateDialog.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(projectsView).toContain(
      "rtgl-dialog#createProjectDialog ?open=${createDialog.isOpen} s=md md-layout=fixed-top:",
    );
    expect(projectsView).toContain(
      "rtgl-view slot=content d=v w=f h=f overflow=hidden",
    );
    // Check the sticky layout attributes on the form's line, so other
    // attributes can be added to the form without breaking this test.
    const createProjectFormLine = projectCreateDialogView
      .split("\n")
      .find((line) =>
        line.includes(
          "rtgl-form#createProjectForm key=${formKey} :defaultValues=${defaultValues} :form=${form} :context=${context} ",
        ),
      );
    expect(createProjectFormLine).toContain(" sticky ");
    expect(createProjectFormLine).toContain("w=f h=f");
    expect(projectsView).toContain("handler: handleCreateDialogSubmit");
    expect(projectsView).not.toContain("createProjectSubmitButton");
    expect(projectsView).not.toContain("h=80 aria-hidden=true");
  });

  it("shows a hard destructive confirmation for Android project deletion", () => {
    const projectsView = readFileSync(
      new URL("../../src/pages/projects/projects.view.yaml", import.meta.url),
      "utf8",
    );

    expect(projectsView).toContain("rtgl-button#deleteConfirmButton v=pr");
    expect(projectsView).toContain(
      "rtgl-button#deleteConfirmButton v=de ?disabled=${deleteDialogConfirmDisabled}",
    );
    expect(projectsView).toContain("rtgl-input#deleteConfirmationInput");
    expect(projectsView).toContain(
      "aria-label=${deleteDialogConfirmationPlaceholder}",
    );
    expect(projectsView).not.toContain(
      'aria-label="${deleteDialogConfirmationLabel}"',
    );
    expect(projectsView).toContain("handler: handleDeleteConfirmationInput");
    expect(projectsView).toContain("role=alert");
    expect(projectsView).not.toContain("deleteCancelButton");
    expect(projectsView).not.toContain("handleDeleteDialogCancel");
  });
});
