# Scene text editor specifications and bug register

This is the maintained behavior and regression register for
`src/pages/sceneEditorLexical` and its `lexicalSceneDocumentEditor` primitive.
Update this file and the matching regression coverage whenever an editing
contract changes or a bug is reproduced. Preserve resolved bug entries.

A **scene line** is a project line/paragraph with its own ID and actions. A
**soft break** is a newline inside that line, inserted with Shift+Enter in
desktop/pointer mode. In touch mode, Return and Shift+Return always create a
scene line.
Selections across scene lines in this document are within one section/editor.
Selections across separate section editors are outside this contract.

## Behavior specifications

| ID | Required behavior | Automated coverage |
| --- | --- | --- |
| TXT-001 | Enter splits a scene line. Touch mode always creates a scene line, including Shift+Enter and beforeinput-only insertLineBreak; desktop/pointer mode supports Shift+Enter soft breaks. Replace a selection once. A matching beforeinput must not duplicate the keyboard edit. | `lexicalNewlineInput.test.js`; `lexicalLineEditing.test.js`; `lexicalMultilineEditing.browser.mjs`; `lexicalTouchReturn.browser.mjs` |
| TXT-002 | Typing, replacement input, soft breaks, paste, Cut, and deletion replace the entire selected range, including forward/backward selections across scene lines. A supplied event target range, including a collapsed caret, wins over a stale live selection. Fall back to the live selection only when no target was resolved. Preserve the first surviving line ID. | `lexicalNewlineInput.test.js` TXT-002/TXT-B009; `lexicalEditingContracts.browser.mjs` TXT-002/TXT-B009 |
| TXT-003 | A real soft break counts as one logical character. Invisible caret anchors and trailing DOM placeholders do not. Text after a soft break uses the correct text-node selection boundary. One Left or Right, from a key or the keyboard toolbar, leaves an empty line; Up and Down keep their column across it. | `lexicalNewlineInput.test.js`; `lexicalMultilineEditing.browser.mjs`; `lexicalSceneDocumentReferences.test.js`; `lexicalEmptyLineArrows.browser.mjs` |
| TXT-004 | Deletion must not leave an unpaired UTF-16 surrogate. The app's collapsed Backspace fallback deletes a complete grapheme, including emoji modifiers, flags, and joined family emoji. A browser-supplied deletion range remains authoritative; native combining-accent behavior can differ by engine. | `lexicalNewlineInput.test.js` TXT-004; `lexicalEditingContracts.browser.mjs` TXT-004 |
| TXT-005 | Plain-text paste normalizes CR/CRLF to LF and creates one scene line per pasted row, preserving blank rows. Replace all selected scene lines. Keep the untouched prefix/suffix and their formatting. Preserve the starting line's actions; do not copy its unrelated actions to newly created lines. | `lexicalNewlineInput.test.js` TXT-005/006; `lexicalEditingContracts.browser.mjs` TXT-005 |
| TXT-006 | After paste, the caret follows the pasted text and precedes any existing suffix. Subsequent typing inserts there. | `lexicalNewlineInput.test.js` TXT-005/006; `lexicalEditingContracts.browser.mjs` TXT-006 |
| TXT-007 | Pending focus recovery after entering text mode, blur, or Backspace must not overwrite newer text, composition, arrow/Home/End movement, a keyboard selection, or a mouse/touch selection. A new primary pointerdown cancels the old recovery target before compatibility mouse events; later blur must not revive it. Escape cancels pending text-mode recovery so later block navigation stays selected. Recovery with no intervening action still works. | `lexicalMultilineEditing.browser.mjs`; `lexicalEditingContracts.browser.mjs` TXT-007; `lexicalShortcutFocus.browser.mjs` TXT-B011; `lexicalLineEditing.test.js` |
| TXT-008 | Cut copies the selected content to the clipboard and removes that same range. Retain Lexical's rich clipboard representations. | `lexicalEditingContracts.browser.mjs` TXT-002 cut cases; `lexicalNewlineInput.test.js` |
| TXT-009 | Untouched text retains formatting; reference chips remain atomic, with navigable caret boundaries. Desktop/pointer formatting context menus retain their behavior; touch editing uses native selection as specified in TXT-014. | `lexicalSceneDocumentReferences.test.js`; `lexicalLineEditing.test.js`; `lexicalNewlineInput.test.js`; `richTextContextMenu.browser.mjs` |
| TXT-010 | Active IME composition remains native. Committed composition persists, and Enter confirming an IME candidate must not also create a scene line. Space or digit process keys used to confirm a candidate must not be inserted again by the printable fallback; a later ordinary Space still inserts. | `lexicalLineEditing.test.js`; `lexicalNewlineInput.test.js` |
| TXT-011 | Block mode suppresses ordinary native text edits while preserving its explicit navigation/edit shortcuts. | `lexicalLineEditing.test.js`; `lexicalNewlineInput.test.js` |
| TXT-012 | Serialized dialogue preserves edits, soft breaks, line IDs, and retained actions. Reloading the serialized document must preserve content. Draft persistence remains covered separately from browser input. | `lexicalDraftPersistence.test.js`; `lexicalEditingContracts.browser.mjs`; `lexicalNewlineInput.test.js` |
| TXT-013 | In block mode, `o` inserts a scene line after the selected line and `O` inserts before it, then enters text mode on the new line. A line that takes the first line's place, here or by moving lines, also takes its Control action. A newer selection supersedes pending page focus; after focus succeeds, subsequent typing, arrow movement, or Escape must not be undone by a second page focus. | `lexicalShortcutFocus.browser.mjs` TXT-B011; `sceneEditorLexical.handlers.test.js`; `sectionControl.test.js` |
| TXT-014 | In touch text-editing mode, long-press/right-click must keep native selection and the native context menu. Do not open rich-text/furigana/reference dropdowns, cancel the contextmenu event, or replace the selected range. Desktop/pointer menus remain available. | `lexicalTouchSelection.browser.mjs`; `richTextContextMenu.browser.mjs` |
| TXT-015 | Outside iOS (TXT-019), each printable key inserts once when a matching beforeinput follows the keydown fallback within the duplicate-suppression window, including software-keyboard events whose timestamp is zero. Preserve legitimate repeated characters, beforeinput-only edits after the duplicate window, caret position, and serialized content. | `lexicalLineEditing.test.js` TXT-B018; `lexicalTouchTyping.browser.mjs` |
| TXT-016 | In touch block mode, holding the selected line opens the line menu instead of starting native selection, focusing the editor, or raising the keyboard. The editor opts in to the shared long-press recognizer only in block mode (`data-long-press-menu="true"`) and makes the selected block line unselectable. Tapping still enters text mode with native caret placement; text mode keeps TXT-014. | Recognizer opt-in: `../resourcePages/longPressGesture.test.js`; editor hold: manual physical iPad check |
| TXT-017 | A delete that arrives while a keyboard composes (a Backspace/Delete key the keyboard did not process, or a delete beforeinput such as Android's deleteSurroundingText) is applied by the browser when it stays inside the text node holding the caret. The composition shrinks with the text, and the keyboard's next update or commit replaces only its own range. A delete across text nodes, such as joining lines, goes through the editor and ends the composition. Composition updates and process keys (keyCode 229) stay native. When the browser shows that a composition ended without compositionend (insertText, or a key it did not process while it reports no composition), the editor leaves composition mode. A key sent by the page, such as a keyboard toolbar arrow, says nothing about the composition and leaves it alone. Rebuilding the lines ends Lexical's composition, so its selection follows later taps. | `lexicalImeComposition.browser.mjs` |
| TXT-018 | In touch text-editing mode, Backspace or a software keyboard's delete input removes the variable directly before the caret in one press, and deletes a selection together with the variables in it. A tapped variable is removed by the next delete. When the delete input carries no caret, the caret from the keyboard's preceding key (keyCode 229) is used. Desktop/pointer Backspace first selects the variable and removes it on the next press, from a key or a delete input. The caret then stays at once where the variable was, also when its menu removes it. | `lexicalVariableBackspace.browser.mjs`; `lexicalTouchTyping.browser.mjs` |
| TXT-019 | On iOS (touch text-editing mode in WebKit), a key does not edit from keydown when the keyboard sends an edit for it: printable keys, Return, and Backspace after a character. The keydown is left uncancelled, and its beforeinput events make the edit, each with its own target range: a delete, a whole-word delete while the delete key is held, a replacement, an insertion or a newline. Keyboards that rewrite letters (Vietnamese, Korean), autocorrect and the double-space full stop then produce the same text as in a plain editable element. Backspace at a line start, after a variable or over a selection still edits from keydown. | `lexicalTouchTyping.browser.mjs`; `lexicalNewlineInput.test.js`; `lexicalTouchReturn.browser.mjs` |

All test paths above are under `tests/sceneEditor/`.

## Bug register

Status: the fixes below are implemented and have automated regression coverage.
Use the check command below to verify the current checkout. Packaged desktop and
physical mobile verification remain pending unless recorded for an individual
bug below; browser coverage is not a substitute for those release checks.

| Bug | Reproduction and former result | Cause/fix | Specs and regression |
| --- | --- | --- | --- |
| TXT-B001 | `alpha` + Shift+Enter + `beta`; select only `b` and type `X`. Produced `alpha↵bX` rather than `alpha↵Xeta`. Chromium/WebKit. | Map the soft-break boundary to the following text node at offset zero. | TXT-002/003; newline unit tests and multiline browser suite |
| TXT-B002 | Backspace, type `X` before the recovery frame, then `YZ` afterward. Produced `YZX`. WebKit. | New input invalidates the pending caret recovery sequence. | TXT-007; multiline browser suite |
| TXT-B003 | Forward Delete with a valid native input range but missing/stale Lexical selection did nothing. WebKit. | Restore the event/native range, including cross-line ranges, before deleting. | TXT-002; newline unit tests and multiline browser suite |
| TXT-B004 | `A😀B`, caret before `B`, Backspace. Left a lone surrogate, often rendered as `A�B`. Also affected family emoji. WebKit. | Use grapheme boundaries instead of subtracting one UTF-16 code unit. | TXT-004; unit and browser cases for emoji, family, skin tone, and flag |
| TXT-B005 | Scene lines `alpha`, `beta`; select from after `al` through `be`, then type, paste, or cut. The original selection remained unchanged. WebKit. | Restore both endpoints of native selections across scene lines. Cut restores the captured range for both copying and deletion. | TXT-002/008; browser cases in both selection directions, clipboard-content assertions, event-target unit tests |
| TXT-B006 | Over the same selection, paste `one` newline `two`. Produced `alone`, `two`, `beta` instead of `alone`, `twota`. Chromium. | Replace the whole range before creating the pasted paragraphs, retaining the final suffix. | TXT-005; unit and browser multiline paste cases |
| TXT-B007 | Paste `one` newline `two` at `alpha\|beta`, then type `X`. Produced `twobetaX` on the final line instead of `twoXbeta`. Both engines. | Position the caret after the pasted final fragment, before the suffix; remove the later unconditional focus jump. | TXT-006; unit and browser paste cases including leading/trailing/blank rows |
| TXT-B008 | From `abc\|d`, Backspace then Left before the recovery frame, then type `X`. Produced `abXd` instead of `aXbd`. WebKit. | Cursor movement/selection invalidates delayed recovery. | TXT-007; browser arrow and range-selection races |
| TXT-B009 | Scene lines `alpha`, `beta`; leave a live selection from `al\|pha` through `be\|ta`, then supply an `insertText("X")` target at `bet\|a`. Produced `alXta` instead of `alpha`, `betXa`. Also affected soft breaks, single-line paste, forward deletion, and Cut. | A resolved single-line target suppresses the fallback to a live cross-line selection, including when the target is collapsed. Forward Delete also extends from that DOM caret and reads the resulting selection through the shadow-aware range helper. An absent target still uses the live range. | TXT-002; newline unit cases for collapsed/absent targets; browser cases for typing, replacement, composition commit, both newline types, paste, and deletion, followed by native typing and caret/content/reload assertions |
| TXT-B010 | At `abc\|d`, enter text mode (or queue programmatic blur recovery), type `Y` before its recovery frame, then `X` afterward. Produced `abcXYd` instead of `abcYXd`. Under load, typing `alpha`, Enter, `beta` could become `lpha`, `betaa`. | Guard both deferred focus callbacks with the focus-restore sequence so later input invalidates them. | TXT-007; controlled-frame browser cases for text-mode entry and blur recovery; reproduced in a constrained Linux WebKit fixture |
| TXT-B011 | Enter text mode on the first line, then Escape and `j`/Down before the next frame: selection jumped back to the first line and text mode resumed. After `o`/`O`, move the caret or type between the page's first and second focus frames: the second focus undid the movement or rewound the caret. Escape and block navigation could also be undone. Reproduced in Chromium and macOS WebKit. | Entering block mode invalidates pending caret recovery, and deferred text-mode entry verifies its mode and target. Page structural edits request focus once, only while that line remains selected; the primitive owns subsequent recovery. | TXT-007/011/013; `lexicalShortcutFocus.browser.mjs` exercises production page handlers, wrapper methods, and primitive with controlled frames, both insertion directions, block/text navigation, exact content/caret, and subsequent typing/draft assertions |
| TXT-B012 | On a physical iPhone 13 Pro / iOS 16.3.1, activate software Return four times 70ms apart after `alpha`. Produced four scene lines with a soft break in the third instead of five scene lines. | The third Enter keydown had `shiftKey: true` without a Shift keydown: iOS automatic capitalization was mistaken for Shift+Enter. Use the app's touch input mode to create a scene line for every Return, regardless of Shift or insertLineBreak. Desktop/pointer Shift+Enter retains soft breaks. | TXT-001; `lexicalNewlineInput.test.js` covers touch modifiers, deferred target ranges, beforeinput-only newlines, and deduplication; `lexicalTouchReturn.browser.mjs` replays the captured modifiers and checks subsequent native typing/caret in Chromium/WebKit. Physical-device reproduction uses the production primitive with dummy text only. |
| TXT-B013 | In touch mode, beforeinput-only `insertLineBreak`, type `X` before the split recovery frame, then `Y` afterward. Produced `YX` in the new scene line instead of `XY`. Reproduced in Chromium. | Guard the split's deferred focus reset with the existing focus-restore sequence; newer input invalidates it. | TXT-007; `lexicalTouchReturn.browser.mjs` freezes animation frames and asserts subsequent native typing and caret in Chromium/WebKit. |
| TXT-B014 | Focus line 1 offset 5, tap line 2 offset 4, then deliver a transient blur. Recovery jumped back to line 1 offset 5. Reproduced in Chromium and through a synthetic event replay on the physical iPhone. | Cancel both the old target and queued recovery on every primary pointerdown, including inside the editor, and on mousedown. Deferred pointer fallback validates the recovery sequence. | TXT-007; `lexicalCaretRecovery.browser.mjs` checks native taps, replayed blur, exact caret, and subsequent native typing in Chromium/WebKit; `lexicalPointerSelection.test.js` checks early cancellation and stale fallback timers. See `notes/lexical-pointer-selection.md` for device replay and its limits. |
| TXT-B015 | On macOS with Apple Pinyin, type `ni` then Space at `a\|b`. The candidate committed but an extra space produced `a你 b` instead of `a你b`. | WebKit delivers the confirming Space after compositionend with `isComposing: false` but keyCode/which 229. Exclude process keys from the printable fallback. | TXT-010; `lexicalImeConfirmation.browser.mjs` checks committed text, deferred Space, subsequent ordinary Space/typing, and exact caret in both engines. Unit tests cover both process-key markers and digit keys. Native Apple Pinyin before/after verification is recorded in `notes/macos-tauri-lexical-selection.md`. |
| TXT-B016 | On Android/Gboard, place the caret at the start of a loaded empty scene line and press Backspace once. The line remained; a second press merged it. | Lexical deleted the invisible caret anchor before the app handler ran. Handle collapsed logical line-start Backspace in the existing window capture path, before Lexical character deletion. Preserve IME composition, modified keys, and native text selections. | `lexicalEmptyLineBackspace.browser.mjs` covers loaded/new empty lines, deleting the last character, consecutive empty lines, nonempty line starts, and subsequent typing/caret in Chromium and WebKit. Verified on the connected Vivo V2309A using native Gboard taps. |
| TXT-B017 | Leave an unchanged scene editor open with Android backups enabled. Each scheduled check rewrote the text-statistics checkpoint and made the database appear dirty. | Backup preparation passes an explicit backup reason and only flushes pending drafts; actual saves retain their normal statistics update, while navigation still caches statistics before leaving. | `sceneEditorLexical.handlers.test.js` checks repeated unchanged preparation; `projectEntryLanguagePlatforms.test.js` checks the Android preparation payload; `lexicalDraftPersistence.test.js` covers save/cache completion. |
| TXT-B018 | On the iPad Air simulator / iPadOS 17.5, tap the software keyboard to type `hello hi yay`. Letters doubled (`hello` became `hheelllloo`); the same keys worked in a plain textarea. | Software keydown reported timeStamp 0, while a matching beforeinput arrived about 30ms later with a page-relative timestamp. The fallback inserted first, but the mixed timestamps made the later event appear outside the duplicate window. Normalize zero timestamps to performance.now() before comparing ages. | TXT-015; unit tests cover positive/zero timestamp pairs. `lexicalTouchTyping.browser.mjs` replays the observed ordering in Chromium/WebKit and checks repeated letters, fallback-only input, expiry, exact content/caret, subsequent native browser typing, and serialized reload. |
| TXT-B019 | Paste about 400 lines (33,000 characters) of dialogue, then leave the editor. In web and desktop collaboration projects the pasted lines were gone on return, with no message. | The sync client rejects any single event over 64 KiB, and the save put every pasted line into one line create command. Line creates and deletes are now split into commands of at most 32 KiB of JSON, counted in UTF-8 bytes; section duplicates and cross-scene moves are split the same way. | `tests/commandApi/storyCommandApi.test.js` covers splitting, indexes, order, UTF-8 sizing, duplicates and moves, and applies the split commands through the project model. `tests/commandApi/largeLineSaveStorage.test.js` submits a 700-line paste through the real sync client and SQLite server: the unsplit command is refused, the split commands are all stored in order. |
| TXT-B020 | On a tablet, with the caret in a line, tap a bottom tab such as Assets while the keyboard is still changing that line, then come back. A change that reached the editor after it lost focus stayed on screen for a moment, was replaced by the older lines, and was never saved. Reproduced on the Android 16 tablet emulator by changing the caret line's text at the blur; typing with Gboard alone did not trigger it, because Gboard sends each character while the editor still has focus. | The editor reports line changes only while it has focus, and the page's render right after a blur loaded the draft's older lines into it. On blur, the page now takes the blurred section editor's lines into its draft before that render, then schedules the save as before; preview's blur, which follows preview's own save, schedules one only when such a change arrived. A blur from the previous scene's editor during a scene switch is left alone. | `tests/sceneEditor/sceneEditorBlurKeepsEditorLines.test.js` runs the page handlers on the real store: the change survives the render and is saved on navigation, only the blurred section's editor is read, a change that arrives after preview's own save is saved by the autosave (also through the real preview click), a blur handled after a scene switch changes nothing, and an editor with nothing new changes nothing. |
| TXT-B021 | A user on an Android 16 phone reported that deleting a word made lines duplicate themselves. Replayed in Chromium with an Android WebView user agent: give `beta gamma` a composing region over `gamma`, then three times press Backspace (keyCode 8) and let the keyboard compose its shorter word. Produced `beta gammagammgamga` instead of `beta ga`. With the whole line as the composing region, one Backspace appended the line after itself. A delete beforeinput without a key while composing `word`, then `wor`, produced `wordwor`. The editor could also stay in composition mode: a later commit left the model behind the DOM, and the next Backspace raised a Lexical selection error. | Lexical 0.22 handles a delete during a composition itself: it ends its composition, cancels the event and, on Android, leaves the deletion to the browser. Ending the composition rewrites the text node, which drops Chromium's composition without a compositionend, so the keyboard's next update started a new composition at the caret. The editor now lets the browser delete inside the caret's text node and keeps the event from Lexical, which reads the result from the input event. Other deletes during a composition go through the editor, which ends the composition when it replaced the composing text. Plain input or an unprocessed key after a lost composition ends the editor's composition state, and rebuilding the lines ends Lexical's. | TXT-017; `lexicalImeComposition.browser.mjs` replays Chromium IME input (composing regions, commits, key events, a delete beforeinput) under Android WebView and desktop user agents: repeated Backspace while the word shortens, a whole-line region, a delete without a key, a commit after Backspace, deleting a whole composed word or line, text replaced underneath followed by a commit or a key, and a join at the start of a composing word, each followed by typing and DOM, line, change-event, composition-state and caret checks |
| TXT-B022 | On the iPad, in the layout editor's Text dialog, select the last word, such as `NOVEL` in `MY VISUAL NOVEL`, and tap B, I or U on the keyboard's shortcut bar. The text before the word was deleted, and `NOVEL` was saved. A dialogue line lost text the same way. In WebKit, a selection across two lines lost text from both lines, and Cmd+B and Cmd+I formatted nothing. | In WebKit, a selection inside the editor's shadow roots reads as a point outside the editor, so Lexical finds no selection and leaves a format input to the browser. The browser splits the text node and wraps the word in its own element. When the last key was more than 100 ms earlier, Lexical takes the shortened text node into its state and removes the nodes it does not know. The scene editor now cancels format inputs and formats through the editor. When the page selection reads as outside the editor, its format command first applies the range selected on the page; otherwise Lexical's selection is kept, with its direction. The layout text editor cancels format inputs, because layout text is plain. | `lexicalFormatInput.browser.mjs` selects with native keys, then sends WebKit's format input (Chromium sends none for this, so the test sends it there) for bold, italic and underline, across two lines, and twice to remove bold; it also checks the bold and italic shortcuts, and in Chromium that a backward selection keeps its direction. `tests/layoutEditor/lexicalLayoutTextFormatInput.browser.mjs` checks that layout text, with and without a variable, stays unchanged and unformatted. Both run in Chromium and WebKit. |
| TXT-B023 | Put the caret at the start of a section's first line and press Backspace. In Chromium, the line was removed with its actions, such as its background, when its text was empty or began with spaces: after deleting all of its text, in a line that is only a space, or before a space followed by bold text or a variable. Deleting a selection that starts there, such as all of its text or a range into the next line, removed the line too. With a software keyboard's delete input, in Chromium and WebKit, the space or soft break after the caret was deleted, and in Chromium a variable after the caret was selected, so typing went after it. | Backspace at a line start merges the line into the previous one, and the first line has none, so Lexical's own delete ran. Lexical removes the first paragraph when Backspace at its start finds its first text blank, and when deleting a selection leaves it empty. The editor now handles a Backspace that starts at the beginning of the first line: a caret deletes nothing, and a selection deletes only its text. The editor's own Backspace, used for delete inputs, deleted a leading space for a caret before or after it; it now does so only after it. A caret at a line start no longer selects a variable, which Lexical can place the caret inside. | `lexicalFirstLineBackspace.browser.mjs` presses Backspace in pointer mode and sends delete inputs in touch mode, in Chromium and WebKit: a caret before text, a leading space, a line that is only a space, a space before bold text, a variable, a space before a variable and a soft break; Backspace after deleting all the text; and deleting all the text or a range into the next line. The line, its text, its background and the caret stay, and typing lands at the line start. |
| TXT-B024 | A user reported that a variable inserted with `/` into a dialogue line could not be deleted on a phone. On an Android 15 emulator with Gboard, put the caret after `Hello [Player Name]` and press Backspace. The variable was highlighted and the keyboard closed. Tapping the line to open the keyboard and pressing Backspace highlighted it again, and it was never removed. In Chromium and WebKit, delete inputs in touch mode only ever selected the variable. | Backspace selects a variable and removes it on the next press, but each delete input cleared the selected variable before handling the delete, so the next one selected it again. On Android, Chromium also clears the page selection before a delete input when the caret follows a variable (the input carries no caret and deletes nothing) and closes the keyboard; the tap that opens it again drops a selected variable. The software keyboard's key (keyCode 229) cleared the selected variable as well. Delete inputs now keep the selected variable, the caret and selected variable from the keyboard's key are used when the input has no caret, and touch editing removes the variable before the caret in one press, after which the keyboard stays open. Deleting a character so that the caret lands after a variable still closes the keyboard on Android, and a tap after the variable opens it again. | TXT-018; `lexicalVariableBackspace.browser.mjs` sends delete inputs in touch mode in Chromium and WebKit: a caret after a variable at the line end, after the space that follows it, before more text and before a variable; a key with keyCode 229 followed by an input with no page selection; a tapped variable, with and without that key; and a selection across a variable. It also presses Backspace in touch mode, and sends delete inputs in pointer mode, where the first selects the variable and the second removes it. Each checks the text, the caret and typing afterward. Verified on an Android 15 emulator with Gboard in the packaged debug app: a caret after a variable, inserting one with `/` and pressing Backspace, a tapped variable, and a selection dragged across a variable. Holding a variable shows no menu, because Chromium on Android starts no selection on a non-editable element; holding the text beside it and dragging the selection handle across it selects it, and Backspace deletes it. iOS remains untested. |
| TXT-B025 | With an iPad's Vietnamese Telex keyboard, type `Chusng tooi ddax nhaajn`. Produced `Chuúng toôi dđaã nhaâận` instead of `Chúng tôi đã nhận`. The VNI keyboard failed the same way, Korean `한국` came out as `ㅎ하한ㄱ구국`, and in English autocorrect and the double-space full stop did nothing. | The iOS keyboard answers a key with its own edit, about 5 ms after keydown: for `s` after `u`, a delete of `u` and an insertion of `ú`. The printable-key fallback had already inserted `s`, so the delete removed that `s` and the `u` stayed. The full stop's replacement was skipped as the fallback's duplicate, and autocorrect sent no replacement once the page had inserted the space. The keyboard also keeps its own copy of the word, which a key cancelled by the page does not reach. After a Return or Backspace handled from keydown, the next rewritten letter deleted too much: `chu`, Return, `s` changed the previous line, and `chuu`, Backspace, `s` gave `cúu`. On iOS these keys are now left to the keyboard's beforeinput events. After a Return there, the split itself places the caret, and neither the editor nor the page places it again a frame later, which would move it in front of a letter typed at once. A delete that follows a further key, also another Backspace, is no longer dropped as the duplicate of a Backspace that was handled from its keydown within the last second. | TXT-019; `lexicalTouchTyping.browser.mjs` replays the recorded edits in WebKit: Telex, VNI, a rewrite of several letters, the first letter of a line, a correction, a new line, Korean with a letter taken back, autocorrect, the full stop and a held delete key, each followed by native typing and a reload. It also presses Backspace several times within a second after a join of two lines and after the deletion of a selection, a variable, a soft line break and the first letter after bold text, and holds it across lines. Verified on an iPad mini (6th generation) with iPadOS 27.2.1, and on an iPad simulator with iPadOS 27.0, by tapping the software keyboard: Telex, VNI, Korean, Japanese, Chinese and English. Earlier iPadOS versions remain untested. Still wrong, as before: when the app's toolbar moves the caret or undoes in the middle of a word, the keyboard keeps its old copy, and the next key that rewrites letters edits the wrong ones. |

TXT-B018 was reproduced on an iPad Air (5th generation) simulator with iPadOS
17.5 (21F79). On 2026-09-28, the fix passed native software typing and prediction
in the isolated primitive, plus typing, single-character Backspace, and scene
reopening in the packaged Debug app. The same checks passed on iPad Air 11-inch
(M4) simulators running 26.5 (23F77) and 27.0 (24A434), which reported positive
keyboard timestamps. Exact iPadOS 17.6.1 and a physical iPad remain untested.

A heavily instrumented 27.0 run duplicated a letter when beforeinput arrived
934ms after keydown, beyond the existing 250ms duplicate window. Replaying that
timestamp pair against baseline and fixed suppression logic gave the same
result. Buffered diagnostics and the packaged app passed; the contribution of
logging to the stall was not measured. This long-stall limitation remains.

The 17.5 rerun also lost a final edit on a forced app restart before the preview
updated. Retyping, leaving text mode, and restarting preserved it. Persistence
of an edit still pending when the app is terminated has not been established.

TXT-B012 was verified in a packaged Debug app on that same physical iPhone on
2026-09-17. Four native software Return activations, including automatically
shifted Enter events, produced five scene lines without soft breaks. Subsequent
native `X` and `y` keys produced `Xy` in the final line. The final touch-mode
policy also makes hardware Shift+Enter create a scene line; this behavior is covered with native browser keys. A physical hardware keyboard
has not been checked on the phone. The fixture did not read or write project
dialogue.

The final touch-mode build was rechecked on the iPhone after installation:
four native Return presses produced five scene lines and subsequent `x`/`y`
keys produced `xy` in the final line. For TXT-014, replayed touch and mouse
contextmenu events on dummy styled/furigana text remained uncancelled, left the
custom menu closed, and preserved the selected offsets 1–4. Browser tests also
cover native right-click and replacement typing. An actual finger long-press
was not automated. No Android device was connected for verification.

## Failed save regression

| Bug | Reproduction and former result | Cause/fix | Regression |
| --- | --- | --- | --- |
| SAVE-B001 | Have the project storage refuse a section save, then keep typing or leave the editor. Android, iOS and desktop return a failed local write the same way; a 400-line paste in a collaboration project is one natural case. The draft was marked saved and the typed lines vanished on the next reload, with no message, and later edits built on lines that were never stored. | Saving reports a refusal as `{ valid: false }`, which the draft saver ignored. A failed save now drops only that section's unsaved changes: the draft and the section's own editor go back to the stored lines, undo history is reset, and an alert names the section and scene at once. It is not saved again, because a failed save may be partly stored. Automatic saves read only the section's own editor, and a flush queued before the drop does not save the lines it was handed. | `lexicalDraftPersistence.test.js` covers the policy, both races (an alert waiting on another section's save, a queued preview saving the dropped text) and no repeated save. `sceneEditorFailedSaveRevert.test.js` runs the page handlers on the real store: revert, names, recovery, a deleted section, a scene switch with the previous scene's editors still mounted, and preview during a failing save. `sceneEditorUndoRedo.test.js` covers a line action after a failed save. |

## Preview navigation regression

| Bug | Reproduction and former result | Cause/fix | Regression |
| --- | --- | --- | --- |
| PREVIEW-B001 | Start a line with a music fade, select a later line using the same sound, then return. The canvas froze and clicks could not advance it. | The new engine emitted an entry fade for retained audio. Use Route Graphics snapshot rendering so the renderer applies fades only to the actual audio lifecycle. | `previewNavigation.browser.mjs` checks repainting and click advancement, mute/unmute, and sound replacement with the real engine and renderer. Service tests cover snapshot mode and mute; Route Graphics tests cover audio lifecycle reconciliation. |

## Running the regression gate

For the preview music-fade regression, keep `bun run watch:web` running and run
`node tests/sceneEditor/previewNavigation.browser.mjs`. Set
`SCENE_EDITOR_TEST_ORIGIN` if the watch server is not on port 3001.
`node tests/sceneEditor/audioEffectPreview.browser.mjs` needs no server: it
bundles the scene editor runtime with the real engine and renderer, decodes
generated audio in Chromium, and checks that fade-ins, crossfades, re-renders,
and muted renders of BGM audio effects all render.

Install the matching browser engines once (CI installs them with OS dependencies):

```bash
bunx playwright install chromium webkit
bun run test:scene-editor
```

The command runs:

1. All scene-editor unit tests plus the neighboring layout text-editor suite.
2. The existing multiline keyboard/caret regression suite in Chromium and WebKit.
3. The editing-contract browser suite in both engines, using native typing,
   selection, clipboard copy/paste/cut, controlled frame timing, serialized
   content checks, native caret checks, and reload checks.
4. The shortcut-focus browser suite in both engines, including page-created
   lines and input before/between scheduled focus frames. Cases cover `o`/`O`,
   Enter/`i`/Shift+I/Shift+A, Escape, arrows, `j`, and subsequent typing.
5. The captured iPhone Return modifier sequence in both engines, followed by
   native typing and exact content/caret checks, plus touch beforeinput-only
   line breaks and native Shift+Enter in both touch and pointer modes.
6. Touch context menus remain uncancelled, custom dropdowns stay closed, and
   subsequent native typing replaces the preserved selection in both engines.
   Long-press contextmenu is replayed; this is not a native iOS long-press test.
7. Native touch taps followed by replayed transient blur preserve the tapped
   caret and subsequent typing in both engines.
8. Replayed IME confirmation Space does not insert whitespace, while a later
   native Space and ordinary typing retain their normal content/caret behavior.
9. Single Backspace merges empty and nonempty scene lines at the logical start;
   subsequent typing stays at the join, including after consecutive empty lines.
10. Replayed iPad software-keyboard events with zero keydown timestamps insert
    each character once even when the fallback runs before beforeinput. Check
    repeated letters, fallback-only input, expiry, subsequent native typing,
    exact caret/content, and serialized reload in both engines. In WebKit touch
    mode, replays of recorded iPad keyboards that rewrite letters (Vietnamese,
    Korean, autocorrect) give the text those keyboards intend.
11. Software-keyboard input replayed through Chromium's own IME input (DevTools
    `Input.imeSetComposition` with replacement ranges for composing regions,
    `Input.insertText`, raw key events) under Android WebView and desktop user
    agents. Deletes while composing and lost compositions keep the DOM, the
    lines, the last change event and the composition state in agreement, and
    the next character lands at the caret. Composing keyboards, desktop IME
    Backspace (keyCode 229), Enter after a commit, keyboards without
    composition, and keys sent by the page, such as keyboard toolbar arrows,
    are unchanged.
12. Bold, italic and underline from a format input, as the iPad keyboard's
    B/I/U buttons send, and from the shortcuts format only the selected text in
    both engines, including across lines. In the layout text editor they change
    nothing and keep the text.
13. Backspace at the start of a section's first line, from a key or a software
    keyboard's delete input, keeps the line, its text and its actions in both
    engines. A selection that starts there loses only its text.
14. A software keyboard's delete input or Backspace in touch mode removes the
    variable before the caret, or a tapped variable, in one press in both
    engines, also when the keyboard's key leaves the input without a caret, and
    deletes a selection with a variable in it. In pointer mode a delete input
    selects the variable first and removes it on the next.
15. One Left or Right, from a key or the keyboard toolbar, leaves an empty line
    in both engines, after Return and in a loaded line, also in right-to-left
    text. Up and Down keep their column across it. Subsequent typing lands at
    the caret.

The browser suites bundle the production primitive into temporary fixtures with
nested shadow roots. They need no app build, running development server, or user
projects. Browser exceptions, assertion failures, or missing browser installations
fail the command. `.github/workflows/ci.yaml` runs it on pull requests.

Use `node tests/sceneEditor/richTextContextMenu.browser.mjs` as the additional
native browser check when changing rich-text formatting or context menus.

## Maintaining the list

- Give new behaviors a stable TXT ID and new defects a stable TXT-B ID.
- Record the exact input sequence, expected/actual content and caret, affected
  engine/device, and the responsible test before marking a bug resolved.
- Keep tests tied to observable editing behavior, not implementation details.
- Add a native browser case for input/selection/timing bugs; use unit tests for
  target-range fallbacks and data/metadata edge cases.
- Do not accept a content-only test as proof of a caret fix. Type again afterward
  and assert both serialized content and the native insertion position.
- Mark untested platforms explicitly. Before a release, repeat applicable cases
  on the packaged desktop app and physical mobile keyboards, including IME.

Historical investigation: [newline input notes](notes/lexical-newline-input.md).

## Background and quit save regression

| Bug | Reproduction and former result | Cause/fix | Regression |
| --- | --- | --- | --- |
| BG-B001 | Type a line, then switch to another app within about two seconds, and let the system end RouteVN in the background; or confirm Quit on desktop right after typing. The line was gone on reopening. | Typed text is saved two to ten seconds after typing, and nothing saved it when the app left the foreground. `appService.saveBeforeSuspend` now saves the open page when the Android or iOS app goes inactive and after the desktop quit confirmation, before the window closes (at most five seconds). It also waits for saves already queued, such as a line action still being written, and saves lines typed while it writes. A second close request during the save is held back. | `tests/app/mobileLifecycle.test.js` drives the real activity runtime; `tests/updates/mobileUpdateSetup.test.js` checks the Android and iOS setups wire it; `tests/app/saveBeforeSuspend.test.js` covers the app service; `tests/tauri/windowClose.test.js` covers confirm, cancel, a hung or failing save, a second close request and the window's own close; `tests/sceneEditor/sceneEditorSaveBeforeSuspend.test.js` saves through the real store and handlers, from the activity signal on, including lines typed during the save and a line action still being written. |
