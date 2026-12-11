import { describe, expect, it, vi } from "vitest";
import * as handlers from "../../src/components/squareImageCropDialog/squareImageCropDialog.handlers.js";
import * as dialogStore from "../../src/components/squareImageCropDialog/squareImageCropDialog.store.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";
import { withSelectors } from "../support/storeFake.js";

const createStore = (state) => {
  const actions = Object.fromEntries(
    Object.entries(dialogStore)
      .filter(
        ([name]) => !name.startsWith("select") && name !== "createInitialState",
      )
      .map(([name, action]) => [name, (payload) => action({ state }, payload)]),
  );
  return withSelectors({ getState: () => state, ...actions }, dialogStore);
};

// Whether the rendered Use Crop button is disabled.
const isConfirmDisabled = (state) => {
  const button = viewElements(
    renderViewTree(
      "src/components/squareImageCropDialog/squareImageCropDialog.view.yaml",
      dialogStore.selectViewData({ state, i18n: EN_I18N }),
    ),
  ).find((node) => node.data?.attrs?.id === "confirmButton");
  expect(button).toBeDefined();
  return Object.hasOwn(button.data.attrs, "disabled");
};

const readyEvent = (isReady) => ({ _event: { detail: { isReady } } });

const openDialog = () => {
  const state = dialogStore.createInitialState();
  const deps = {
    dispatchEvent: vi.fn(),
    props: { open: true, file: { name: "icon.png" }, outputSize: 512 },
    render: vi.fn(),
    store: createStore(state),
  };
  handlers.handleBeforeMount(deps);
  return { deps, state };
};

describe("square image crop dialog", () => {
  it("disables Use Crop until the cropper has the image", () => {
    const { deps, state } = openDialog();

    expect(isConfirmDisabled(state)).toBe(true);

    handlers.handleCropperReadyStateChanged(deps, readyEvent(true));
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(isConfirmDisabled(state)).toBe(false);

    handlers.handleCropperReadyStateChanged(deps, readyEvent(false));
    expect(deps.render).toHaveBeenCalledTimes(2);
    expect(isConfirmDisabled(state)).toBe(true);
  });

  it("confirms only once the crop is ready", () => {
    const { deps } = openDialog();

    handlers.handleConfirmClick(deps);
    expect(deps.dispatchEvent).not.toHaveBeenCalled();

    handlers.handleCropperReadyStateChanged(deps, readyEvent(true));
    handlers.handleConfirmClick(deps);
    expect(deps.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("confirm");
  });

  it("disables Use Crop again for a new image", () => {
    const { deps, state } = openDialog();
    handlers.handleCropperReadyStateChanged(deps, readyEvent(true));

    handlers.handleOnUpdate(deps, {
      oldProps: deps.props,
      newProps: { ...deps.props, file: { name: "other.png" } },
    });
    expect(isConfirmDisabled(state)).toBe(true);
  });
});
