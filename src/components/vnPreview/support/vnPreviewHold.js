import { isPlayerHeldAtLine } from "../../../internal/sectionAdvance.js";
import { selectPreviewSection } from "./vnPreviewProjectData.js";
import { getPreviewSignal } from "./vnPreviewStartup.js";

// A press on the scene runs the interaction it hit a moment later. A press
// that has run none by then did nothing.
const INTERACTION_WAIT_MS = 100;

const isPlayerHeld = ({ projectData, lines, lineId, pointerMode, global }) =>
  pointerMode === "read" &&
  !global.autoMode &&
  !global.skipMode &&
  !global.confirmDialog &&
  !global.overlayStack?.length &&
  isPlayerHeldAtLine({
    lines,
    lineId,
    nextLineConfig: global.nextLineConfig,
    controls: projectData.resources?.controls,
    layouts: projectData.resources?.layouts,
  });

// Called for every state the engine draws. Notes whether the player is held
// there, and says so at once when they submitted an Input that no line follows.
export const syncPreviewHold = (
  { store, render },
  { projectData, systemState, pointer, pointerMode },
) => {
  const { sectionId, lineId } = pointer ?? {};
  const global = systemState?.global ?? {};
  const lines = selectPreviewSection(projectData, sectionId)?.lines ?? [];
  const submittedFormKey = store.selectSubmittedFormKey();
  const previousNotice = store.selectHoldNotice();
  store.setPlaybackPosition({
    lineKey: `${sectionId}:${lineId}`,
    isHeld: isPlayerHeld({ projectData, lines, lineId, pointerMode, global }),
    // The engine drops what the player typed once it accepts it.
    isInputEnd:
      submittedFormKey !== undefined &&
      global.formDrafts?.[submittedFormKey] === undefined &&
      lines.at(-1)?.id === lineId,
  });
  if (store.selectHoldNotice() !== previousNotice) {
    render();
  }
};

// Called when the player presses the scene, or Enter. Says why nothing
// happens where nothing can take them to the next line.
export const explainPreviewHold = ({ store, render }) => {
  if (!store.selectIsPlayerHeld()) {
    return;
  }

  const interactionCount = store.selectInteractionCount();
  setTimeout(() => {
    if (
      getPreviewSignal(store)?.aborted ||
      !store.selectIsPlayerHeld() ||
      store.selectInteractionCount() !== interactionCount
    ) {
      return;
    }
    store.showControlNotice();
    render();
  }, INTERACTION_WAIT_MS);
};
