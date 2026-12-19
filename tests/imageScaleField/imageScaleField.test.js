import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import * as fieldStore from "../../src/components/imageScaleField/imageScaleField.store.js";
import {
  handleCancelClick,
  handleFormChange,
  handleFormInput,
  handleFormKeyDown,
  handleOverlayClick,
  handlePresetsButtonClick,
  handlePreviewDialogClose,
  handleStepPress,
  handleSubmitClick,
  handleValueClick,
  handleValueKeyDown,
} from "../../src/components/imageScaleField/imageScaleField.handlers.js";
import { EN_I18N, FR_I18N } from "../support/i18n.js";
import { renderViewYaml } from "../support/renderView.js";

const TEMPLATE = "src/components/imageScaleField/imageScaleField.view.yaml";

const createField = ({ menuResult, i18n = EN_I18N, ...propOverrides } = {}) => {
  let state = fieldStore.createInitialState();
  const props = {
    value: 1,
    label: "Scale",
    image: { fileId: "figure-file", width: 1240, height: 1920 },
    projectResolution: { width: 1920, height: 1080 },
    ...propOverrides,
  };
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return fieldStore[name]({ state, props, i18n }, payload);
        }
        state = produce(state, (draft) => {
          fieldStore[name]({ state: draft }, payload);
        });
      },
    },
  );
  const events = [];
  // What is typed in the number input, when it differs from the preview's
  // scale: an emptied input gives null, and Enter submits before it clamps.
  let typedValue;
  const deps = {
    store,
    props,
    render: vi.fn(),
    dispatchEvent: (event) => events.push([event.type, event.detail]),
    refs: {
      form: {
        setValues: vi.fn(),
        getValues: () => ({
          value: typedValue === undefined ? state.preview.value : typedValue,
        }),
      },
    },
    appService: {
      getDocumentDirection: () => "ltr",
      showDropdownMenu: vi.fn(async () => menuResult),
    },
  };
  const target = {
    getBoundingClientRect: () => ({ left: 100, width: 40, bottom: 40 }),
  };
  return {
    deps,
    events,
    view: () => fieldStore.selectViewData({ state, props, i18n }),
    open: () => handleValueClick(deps, { _event: { currentTarget: target } }),
    input: (value) =>
      handleFormInput(deps, { _event: { detail: { values: { value } } } }),
    type: (value) => {
      typedValue = value;
      handleFormInput(deps, { _event: { detail: { values: { value } } } });
    },
    step: (delta) =>
      handleStepPress(deps, {
        _event: { currentTarget: { dataset: { delta: String(delta) } } },
      }),
    pickPreset: () =>
      handlePresetsButtonClick(deps, { _event: { currentTarget: target } }),
    pressKey: ({ path = [{ tagName: "INPUT" }], ...event } = {}) => {
      const _event = {
        key: "Enter",
        composedPath: () => path,
        preventDefault: vi.fn(),
        ...event,
      };
      handleFormKeyDown(deps, { _event });
      return _event;
    },
  };
};

describe("rvn-image-scale-field", () => {
  it("shows the scale, and 1 for an image without one", () => {
    expect(createField({ value: 0.5 }).view().valueText).toBe("0.5");
    expect(createField({ value: undefined }).view().valueText).toBe("1");
    expect(createField({ value: 0.5, i18n: FR_I18N }).view().valueText).toBe(
      "0,5",
    );

    const html = renderViewYaml(TEMPLATE, createField().view());
    expect(html).toContain('id="valueButton"');
    expect(html).toContain('aria-label="Scale"');
    expect(html).not.toContain('id="previewDialog"');
  });

  it("opens the image on the project's canvas at its scale, with the slider and its buttons", () => {
    const field = createField({ value: 0.5 });

    field.open();

    const view = field.view();
    expect(view.previewOpen).toBe(true);
    expect(view.formDefaultValues).toEqual({ value: 0.5 });
    // Half of 1240 × 1920 on a 1920 × 1080 canvas.
    expect(view.imageWrapperStyle).toContain(`width: ${(620 / 1920) * 100}%`);
    expect(view.imageWrapperStyle).toContain(`height: ${(960 / 1080) * 100}%`);
    expect(view.sizeText).toBe("620 × 960");
    expect(view.form.fields[0]).toMatchObject({
      name: "value",
      type: "slider-with-input",
      min: 0.01,
      max: 10,
      sliderMin: 0.1,
      sliderMax: 3,
      step: 0.01,
    });
    expect(view.stepButtons.map((button) => button.text)).toEqual([
      "−0.1",
      "−0.01",
      "+0.01",
      "+0.1",
    ]);

    const html = renderViewYaml(TEMPLATE, view);
    expect(html).toContain('id="previewDialog"');
    expect(html).toContain('fileid="figure-file"');
    expect(html).toContain('id="submitButton"');
    expect(html).toContain('id="cancelButton"');
    expect(html).toContain('id="presetsButton"');
  });

  it("opens from the keyboard with Enter or Space", () => {
    for (const key of ["Enter", " "]) {
      const field = createField();
      const preventDefault = vi.fn();
      handleValueKeyDown(field.deps, { _event: { key, preventDefault } });
      expect(field.view().previewOpen).toBe(true);
      expect(preventDefault).toHaveBeenCalled();
    }

    const field = createField();
    handleValueKeyDown(field.deps, {
      _event: { key: "a", preventDefault: vi.fn() },
    });
    expect(field.view().previewOpen).toBe(false);
  });

  it("redraws the image as the slider or the number changes, without changing the scale yet", () => {
    const field = createField();
    field.open();

    field.input(0.25);
    expect(field.view().sizeText).toBe("310 × 480");
    expect(field.deps.render).toHaveBeenCalledTimes(2);

    handleFormChange(field.deps, {
      _event: { detail: { values: { value: 2 } } },
    });
    expect(field.view().sizeText).toBe("2480 × 3840");
    // An emptied number keeps the last scale; one below the minimum shows
    // the minimum.
    field.input(null);
    expect(field.view().formDefaultValues).toEqual({ value: 2 });
    field.input(0);
    expect(field.view().formDefaultValues).toEqual({ value: 0.01 });
    expect(field.events).toEqual([]);
  });

  it("steps the preview's scale and puts it in the form, within the bounds", () => {
    const field = createField({ value: 0.5 });
    field.open();

    field.step(0.1);
    expect(field.view().formDefaultValues).toEqual({ value: 0.6 });
    expect(field.deps.refs.form.setValues).toHaveBeenLastCalledWith({
      values: { value: 0.6 },
    });
    field.step(-0.01);
    expect(field.view().formDefaultValues).toEqual({ value: 0.59 });

    const atMin = createField({ value: 0.05 });
    atMin.open();
    atMin.step(-0.1);
    expect(atMin.view().formDefaultValues).toEqual({ value: 0.01 });
  });

  it("offers presets and shows the one picked", async () => {
    const field = createField({ menuResult: { item: { key: "0.5" } } });
    field.open();

    await field.pickPreset();

    const [{ items }] = field.deps.appService.showDropdownMenu.mock.calls[0];
    expect(items.map((item) => item.key)).toEqual([
      "0.25",
      "0.5",
      "0.75",
      "1",
      "1.5",
      "2",
    ]);
    expect(field.view().formDefaultValues).toEqual({ value: 0.5 });
    expect(field.deps.refs.form.setValues).toHaveBeenLastCalledWith({
      values: { value: 0.5 },
    });

    const dismissed = createField();
    dismissed.open();
    await dismissed.pickPreset();
    expect(dismissed.view().formDefaultValues).toEqual({ value: 1 });
  });

  it("changes the scale on Submit, and closes the preview", () => {
    const field = createField();
    field.open();
    field.input(0.5);

    handleSubmitClick(field.deps);

    expect(field.events).toEqual([["value-change", { value: 0.5 }]]);
    expect(field.view().previewOpen).toBe(false);
  });

  it("submits a typed scale on Enter, kept within the bounds", () => {
    const tooSmall = createField();
    tooSmall.open();
    tooSmall.type(0);
    const enter = tooSmall.pressKey();
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(tooSmall.events).toEqual([["value-change", { value: 0.01 }]]);

    const tooLarge = createField();
    tooLarge.open();
    tooLarge.type(20);
    tooLarge.pressKey();
    expect(tooLarge.events).toEqual([["value-change", { value: 10 }]]);

    // An emptied number submits the scale the preview shows.
    const emptied = createField();
    emptied.open();
    emptied.input(0.75);
    emptied.type(null);
    emptied.pressKey();
    expect(emptied.events).toEqual([["value-change", { value: 0.75 }]]);

    // Enter on a button presses the button instead.
    const onButton = createField();
    onButton.open();
    onButton.pressKey({ path: [{ tagName: "RTGL-BUTTON" }] });
    expect(onButton.events).toEqual([]);
  });

  it("leaves the scale as it was on Cancel, Escape, or a click beside the canvas", () => {
    const cancelled = createField({ value: 0.5 });
    cancelled.open();
    cancelled.input(2);
    handleCancelClick(cancelled.deps);
    expect(cancelled.view().previewOpen).toBe(false);
    expect(cancelled.events).toEqual([]);

    // Escape closes the preview, and the edit dialog under it stays open.
    const escaped = createField();
    escaped.open();
    const stopPropagation = vi.fn();
    handlePreviewDialogClose(escaped.deps, { _event: { stopPropagation } });
    expect(stopPropagation).toHaveBeenCalled();
    expect(escaped.view().previewOpen).toBe(false);
    expect(escaped.events).toEqual([]);

    const clicked = createField();
    clicked.open();
    const overlay = {};
    handleOverlayClick(clicked.deps, {
      _event: { target: { id: "previewFrame" }, currentTarget: overlay },
    });
    expect(clicked.view().previewOpen).toBe(true);
    handleOverlayClick(clicked.deps, {
      _event: { target: overlay, currentTarget: overlay },
    });
    expect(clicked.view().previewOpen).toBe(false);
    expect(clicked.events).toEqual([]);
  });

  it("opens again at the field's scale after a cancelled change", () => {
    const field = createField({ value: 0.5 });
    field.open();
    field.input(2);
    handleCancelClick(field.deps);

    field.open();

    expect(field.view().formDefaultValues).toEqual({ value: 0.5 });
  });
});
