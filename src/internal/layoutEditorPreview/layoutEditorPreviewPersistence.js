import {
  AUTO_MODE_CONDITION_TARGET,
  LINE_COMPLETED_CONDITION_TARGET,
  SKIP_MODE_CONDITION_TARGET,
  toVariableConditionTarget,
} from "../layoutConditions.js";
import { toRuntimeConditionTarget } from "../runtimeFields.js";
import { MAX_SAVE_LOAD_PREVIEW_SLOTS } from "./layoutEditorPreviewSaveLoad.js";

const DIALOGUE_RUNTIME_CONDITION_TARGETS = new Set([
  AUTO_MODE_CONDITION_TARGET,
  LINE_COMPLETED_CONDITION_TARGET,
  SKIP_MODE_CONDITION_TARGET,
]);

// The sample speaker names the Preview saved, in each language of the app,
// before it saved `customCharacterName`.
const SAVED_SAMPLE_CHARACTER_NAMES = new Set([
  "Character",
  "Karakter",
  "Nhân vật",
  "Personagem",
  "Personaggio",
  "Personaje",
  "Personnage",
  "Postać",
  "Персонаж",
  "الشخصية",
  "کردار",
  "ตัวละคร",
  "キャラクター",
  "角色",
  "캐릭터",
]);

const isPlainObject = (value) => {
  return value !== null && typeof value === "object" && !Array.isArray(value);
};

const getDialogueText = (dialogue = {}) => {
  return dialogue?.content?.[0]?.text ?? "";
};

// Whether the saved name was typed by the user, and so stays when another
// speaker is picked. Older data holds only the name: any but a sample name and
// the speaker's own counts as typed.
const isCustomCharacterName = (dialogue, speaker) => {
  if (typeof dialogue.customCharacterName === "boolean") {
    return dialogue.customCharacterName;
  }

  const name = dialogue.character?.name;
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name !== speaker?.name &&
    !SAVED_SAMPLE_CHARACTER_NAMES.has(name)
  );
};

const getDialogueLines = (dialogue = {}) => {
  return Array.isArray(dialogue?.lines) ? dialogue.lines : [];
};

const getChoiceItems = (choice = {}) => {
  return Array.isArray(choice?.items) ? choice.items : [];
};

const getHistoryLines = (historyDialogue) => {
  return Array.isArray(historyDialogue) ? historyDialogue : [];
};

const toSlotIndex = (slot, fallbackIndex) => {
  const slotId = Number(slot?.slotId);
  if (Number.isFinite(slotId) && slotId > 0) {
    return Math.trunc(slotId) - 1;
  }

  return fallbackIndex;
};

export const normalizePersistedPreviewData = (previewData) => {
  if (!isPlainObject(previewData)) {
    return {};
  }

  return structuredClone(previewData);
};

export const createPersistedPreviewState = (
  previewData,
  { charactersData } = {},
) => {
  const normalizedPreviewData = normalizePersistedPreviewData(previewData);
  const dialogue = normalizedPreviewData.dialogue ?? {};
  const hasDialoguePreview = isPlainObject(normalizedPreviewData.dialogue);
  const speaker = charactersData?.items?.[dialogue.characterId];
  const hasCustomCharacterName = isCustomCharacterName(dialogue, speaker);
  const savedCharacterName = dialogue.character?.name ?? "";
  const dialogueLines = getDialogueLines(dialogue);
  const historyDialogue = getHistoryLines(
    normalizedPreviewData.historyDialogue,
  );
  const choiceItems = getChoiceItems(normalizedPreviewData.choice);
  const saveSlots = Array.isArray(normalizedPreviewData.saveSlots)
    ? normalizedPreviewData.saveSlots
    : [];
  const previewVariableValues = {};
  const previewInputFieldValues = {};

  for (const [field, value] of Object.entries(
    isPlainObject(normalizedPreviewData.form?.values)
      ? normalizedPreviewData.form.values
      : {},
  )) {
    previewInputFieldValues[field] = value;
  }

  for (const [variableId, value] of Object.entries(
    normalizedPreviewData.variables ?? {},
  )) {
    const target = toVariableConditionTarget(variableId);
    if (!target) {
      continue;
    }
    previewVariableValues[target] = value;
  }

  for (const [runtimeId, value] of Object.entries(
    normalizedPreviewData.runtime ?? {},
  )) {
    const target = toRuntimeConditionTarget(runtimeId);
    if (
      !target ||
      (hasDialoguePreview && DIALOGUE_RUNTIME_CONDITION_TARGETS.has(target))
    ) {
      continue;
    }
    previewVariableValues[target] = value;
  }

  let maxSlotIndex = -1;
  const saveImageIds = [];
  const saveDates = [];

  saveSlots.forEach((slot, fallbackIndex) => {
    const slotIndex = toSlotIndex(slot, fallbackIndex);
    // A slot past the last one the Preview shows would make the arrays below
    // as long as its number, which can be more than an array can hold.
    if (slotIndex < 0 || slotIndex >= MAX_SAVE_LOAD_PREVIEW_SLOTS) {
      return;
    }

    maxSlotIndex = Math.max(maxSlotIndex, slotIndex);
    saveImageIds[slotIndex] = slot?.image;
    saveDates[slotIndex] =
      slot?.date ??
      slot?.saveDate ??
      (Number.isFinite(Number(slot?.savedAt))
        ? new Date(Number(slot.savedAt)).toISOString()
        : "");
  });

  const slotCount = maxSlotIndex + 1;
  for (let index = 0; index < slotCount; index += 1) {
    if (!Object.hasOwn(saveImageIds, index)) {
      saveImageIds[index] = undefined;
    }

    if (!Object.hasOwn(saveDates, index)) {
      saveDates[index] = "";
    }
  }

  return {
    dialogueDefaultValues: isPlainObject(normalizedPreviewData.dialogue)
      ? {
          "dialogue-character-id":
            dialogue?.characterId === "" ? undefined : dialogue?.characterId,
          "dialogue-custom-character-name": hasCustomCharacterName,
          "dialogue-character-name": hasCustomCharacterName
            ? savedCharacterName
            : (speaker?.name ?? savedCharacterName),
          "dialogue-character-sprite-id":
            dialogue.character?.sprite?.items?.[0]?.resourceId,
          "dialogue-character-sprite-transform-id":
            dialogue.character?.sprite?.transformId,
          "dialogue-content": getDialogueText(dialogue),
          "dialogue-auto-mode":
            normalizedPreviewData.runtime?.autoMode ?? false,
          "dialogue-skip-mode":
            normalizedPreviewData.runtime?.skipMode ?? false,
          "dialogue-is-line-completed":
            normalizedPreviewData.runtime?.isLineCompleted ?? false,
        }
      : undefined,
    nvlDefaultValues:
      dialogueLines.length > 0
        ? {
            linesNum: dialogueLines.length,
            characterNames: dialogueLines.map(
              (line) => line?.characterName ?? "",
            ),
            lines: dialogueLines.map((line, index) => {
              return line?.content?.[0]?.text ?? `Line ${index + 1}`;
            }),
          }
        : undefined,
    previewRevealingSpeed: normalizedPreviewData.runtime?.dialogueTextSpeed,
    choiceDefaultValues:
      normalizedPreviewData.choice !== undefined
        ? {
            choicesNum: choiceItems.length,
            choices: choiceItems.map((item) => item?.content ?? ""),
          }
        : undefined,
    historyDefaultValues:
      normalizedPreviewData.historyDialogue !== undefined
        ? {
            linesNum: historyDialogue.length,
            characterNames: historyDialogue.map(
              (line) => line?.characterName ?? "",
            ),
            texts: historyDialogue.map((line) => line?.text ?? ""),
          }
        : undefined,
    saveLoadDefaultValues:
      slotCount > 0
        ? {
            slotsNum: slotCount,
            saveImageIds,
            saveDates,
          }
        : undefined,
    previewVariableValues,
    previewInputFieldValues,
    previewBackgroundImageId:
      typeof normalizedPreviewData.backgroundImageId === "string" &&
      normalizedPreviewData.backgroundImageId.length > 0
        ? normalizedPreviewData.backgroundImageId
        : undefined,
  };
};
