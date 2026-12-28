# Tauri WebKit Lexical Selection and IME Notes

## Symptoms

In the scene document Lexical editor on macOS Tauri, the editor can be focused
and receive keyboard events while printable typing or Enter-based line splitting
does not visibly update the document.

On Linux and macOS, Chinese IME commits could also appear at the caret and then
disappear when the user pressed Space or entered another ordinary character.
On macOS, pressing Enter to confirm a Chinese or Japanese IME choice could also
confirm the text and immediately split the current scene line.

Observed selection/focus behavior:

- `keydown` reaches the contenteditable editor.
- `beforeinput` reaches the contenteditable editor with valid `inputType` and
  `data`.
- The native DOM selection points at the visible caret.
- Lexical's internal range selection can be missing or stale.
- WebKit can emit blur after the editor has already been programmatically
  focused again; at that point `document.activeElement` may still be the
  contenteditable editor.

Regressions seen in this branch:

- deleting a character worked, but deleting or merging a line could drop editor
  focus
- Backspace/Enter over a native multi-line selection could become a no-op
- pressing Enter from block mode could switch to text mode and then lose focus
  instead of placing the caret at the end of the selected line
- double-clicking the trailing empty area of a non-final line could briefly
  paint a full-width bottom selection artifact, then a faster click could select
  the full line
- clicking a line from block mode needed to enter normal text mode at the exact
  pointer position, not force the caret to the line end
- `o`/`O` block-mode shortcuts needed to create a line and move focus into that
  new line in text mode
- delayed page-level focus restoration could target a line before Lexical had
  mounted it, producing `focus-line-missing-key`

## Cause

The macOS Tauri WebKit path can leave Lexical's internal selection out of sync
with the native DOM selection. Editor commands that rely only on
`$getSelection()` may become no-ops even though the browser has a valid caret.
It can also deliver native blur/selection events after our own focus
restoration, so focus code must check whether the target line is still mounted
before touching Lexical selection.

## Current Workaround

`src/primitives/lexicalSceneDocumentEditor.js` treats the native DOM selection
as the source of truth before selection-sensitive text edits:

- printable `beforeinput` text insertion syncs Lexical selection from the native
  line selection before inserting text
- Backspace deletion uses the native line selection for collapsed caret and
  selected-range deletes
- Backspace deletion now handles native selections spanning multiple lines,
  merging the remaining start/end content into one line
- Plain Backspace is handled from `keydown` and the matching
  `deleteContentBackward` `beforeinput` is skipped, preventing double deletes
  and selection races
- Backspace prevents the native event before mutating Lexical, then reinforces
  the native and Lexical selections from the primitive
- Blur events are ignored when the editor is still the active element, covering
  WebKit blur events emitted after programmatic caret restoration
- A short programmatic-focus window ignores follow-up blur events after
  `focusLine`, then reapplies the last caret target
- Programmatic blur restoration first checks that the target line still exists
  in Lexical. Stale focus targets are cleared instead of calling `focusLine`.
- Component-level `focusLine` waits a few render frames for freshly-created
  lines to mount before forwarding the request into the primitive.
- Character Backspace does not call `focusLine` when the editor is already
  active; it only validates focus on the next frame to avoid triggering WebKit
  blur loops
- Backspace at the start of a line merges that line into the previous line and
  sets the caret at the join point during the Lexical update without using
  page-level repeated focus restore or native range rewriting while active
- Enter line splitting prefers native line selection
- Enter over a native selection spanning multiple lines removes the selected
  content and creates a new line from the remaining trailing content
- Shift+Enter soft line breaks sync native selection before inserting the line
  break
- Newline `beforeinput` prefers its target range, and caret offsets count actual
  soft breaks. See [scene editor newline input](lexical-newline-input.md) for the
  missing-selection, duplicate-event, and post-newline typing regressions.
- after splitting a line, the new line is immediately marked selected and the
  caret/focus pass reinforces selection on the new line
- line split change events include a `focusTarget`, so the page can restore the
  caret after its render pass
- block mode keeps DOM focus on the contenteditable editor instead of moving it
  to the outer surface; block-mode keydown/beforeinput paths suppress native
  editing while still handling block shortcuts
- pressing Enter in block mode enters text mode and restores the selected line
  caret at the requested position, normally the end of the line
- clicking a line in block mode switches to text mode without preventing the
  native pointer event, so WebKit can place the caret at the exact clicked
  position
- `o` and `O` new-line shortcuts select the created line and request text-mode
  focus at the start of the line after render
- the non-final-line trailing-boundary double-click artifact is suppressed
  before native selection paints; double-click selects the trailing word and a
  third click selects the full line content, while regular word selection and
  final-line selection stay native
- final `insertFromComposition` commits are prevented from mutating only the
  contenteditable DOM and are inserted through Lexical at the native target
  range instead
- a post-composition Enter with `keyCode` or `which` equal to `229` is consumed
  as an IME process event instead of splitting the current scene line

## IME Composition Commits

WebKitGTK and macOS WebKit can emit a final, cancelable `beforeinput` event with
`inputType: "insertFromComposition"`, the committed text in `data`, and
`isComposing: true`. In the failing path, WebKit inserted that text into the
contenteditable DOM and advanced the native caret, but Lexical's editor state
did not change. The next controlled `insertText` operation reconciled the DOM
from stale Lexical state, which removed every untracked IME commit before the
caret.

The primitive handles this final commit before the general composing-event
early return. It resolves only the event's committed text, prevents the native
DOM mutation, maps the event target range to a line selection, clears Lexical's
composition key, and calls `insertPlainText` so the DOM, Lexical state,
serialized scene lines, and caret advance together. Ongoing composition events
remain browser-managed.

Regression coverage must include both the `insertFromComposition` commit and a
following ordinary Space insertion. Checking only that the Chinese text appears
in the DOM does not catch the stale-state failure.

## IME Confirmation Enter

macOS WebKit can queue the Enter `keydown` used to confirm an IME choice until
after it has emitted the final `insertFromComposition` event and
`compositionend`. When Lexical receives that queued event, the native event,
the primitive, and Lexical all report that composition has ended. A guard based
only on `isComposing` therefore mistakes the confirmation key for an ordinary
Enter and calls `splitCurrentLine()`.

The queued event retains the browser's IME process-key marker: both `keyCode`
and `which` are `229`. `handleLexicalEnterCommand` first leaves active
composition events to the IME. Once composition is no longer active, it
prevents and consumes an event carrying the `229` marker. A normal Enter uses
key code `13` and continues through the regular line-splitting path.

Do not replace this marker check with a short post-composition timeout. The
observed WebKit event timestamp can precede the later composition events even
though the event reaches Lexical after them, and a timing-based suppression can
consume the Enter that Japanese IME still needs to confirm its candidate.

`tests/sceneEditor/lexicalLineEditing.test.js` covers all three required paths:
active-composition Enter is left to the IME, a deferred `229` Enter is consumed
without splitting, and a regular `13` Enter still splits the line.

## IME Confirmation Space (2026-09-17)

Apple Simplified Pinyin also delivers the Space used to select a candidate
after `compositionend`, with `isComposing: false` and `keyCode`/`which: 229`.
The printable-key fallback previously accepted that Space and inserted it on
its next timer, even though the IME had already consumed the physical key.
This produced an unwanted space after the committed Chinese characters.

`getPrintableKeyText` now excludes IME process keys using the same marker as
the Enter guard. No post-composition timeout or whitespace removal is involved:
a subsequent ordinary Space (`keyCode: 32`) still inserts normally, and active
composition remains browser-managed. The check also excludes printable digit
keys carrying the IME process marker.

Native reproduction used the production editor in nested shadow roots inside
an isolated AppKit/WKWebView window on macOS 26.6.2, with Apple Pinyin and OS
keyboard events. At `a|b`, typing `ni` then Space previously produced `a你 b`
with the caret at offset 3. After the fix it produces `a你b`, offset 2. A second
Space followed by ordinary `x` produces `a你 xb`, offset 4. The fixture used
only dummy text and restored the original input method on exit.

`lexicalImeConfirmation.browser.mjs` replays the committed-text/deferred-key
sequence in Chromium and WebKit, then uses native Space and typing to verify
the content and caret. Unit coverage checks both `keyCode` and `which` markers
for Space and digit keys. Browser event replay complements the native Pinyin
check; it does not itself run an operating-system IME.

## Composition in the Layout Text Field (2026-12-28)

The layout editor's text field sits in the dialog's shadow roots too. There,
Lexical finds no selection at all, so it never knows that a composition is
going on. WebKit writes composed text into the page itself. Recorded in an
isolated WKWebView window on macOS, with text composed through
`NSTextInputClient`:

1. `compositionstart`, before the page changes.
2. For each change: `beforeinput` with `insertCompositionText`, which cannot be
   cancelled, then the change to the page, then `input`.
3. To confirm: `beforeinput` and `input` with `deleteCompositionText`, then a
   cancelable `beforeinput` with `insertFromComposition`, then `compositionend`.

WebKit goes on writing into the same text node for as long as that node is in
the page. Beside a variable, in an empty row or over a selection there is no
such node, or Lexical takes it out again, and the first letter stays behind or
the text lands elsewhere. `handleCompositionStart` in
`src/primitives/lexicalLayoutTextEditor.js` therefore puts an invisible
character at the caret, or in place of the selection, before WebKit writes. The
final `insertFromComposition` is inserted through Lexical, as in the scene
editor.

The composition also ends early when the page's selection is set between two
changes. WebKit then starts over at that place and leaves the last change in the
text, so `n`, `ni` becomes `nin`. Lexical sets the selection after each change as
long as it knows one. The handler therefore tells Lexical the selection, which
its history keeps for Undo, and takes it away again before WebKit writes. The
browser test imitates this: observers run before `input`, and a selection set
there ends the composition.

An input method also gets keys such as the arrows, to choose what it converts.
WebKit sends their `keydown` with `keyCode` 229, after the composition events
that they caused. The one that ends a composition comes after `compositionend`,
so its `isComposing` is false. The field leaves all of these keys alone. If it
moved the caret for one, the composition would end early. If it deleted for a
Backspace that took back the last composed letter, it would delete one more.
