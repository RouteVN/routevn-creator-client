# VT Coverage Checklist

The VT suite is maintained directly in YAML under `vt/specs/`.
Current target: one broader spec per page, with responsive coverage folded into the owning page spec where possible.

## Projects And Shell

- Projects page responsive states on wide, laptop, tablet, and mobile viewports in one spec.
- Project overview page with edit submit coverage.
- RouteVN Blog: the card on Projects, the list, the tag filter, a post, its link to another post, going back, and closing the card, on wide and phone layouts; the big announcement; and the list that can't load. In Settings, the News page on the wide layout and in Arabic on a phone.
- About page route, the RouteVN visual novel cards with their menu on the wide layout and their dialog on phones, and the phone Community grid.
- Appearance page route, theme cards, and theme switching coverage.
- Versions page empty, create, macOS export signing choice, and edit coverage.
- Web server release route and web-platform empty state coverage.
- Scenes page map creation, preview, scene editor, and sections overview coverage.
- Scene editor Random action: empty Submit warning, outcome weights and chances, submit, and reopen.
- Scene editor Set to random operation: a number range from 1 to 6, the List rows, saving, and the action summary.
- Scene editor first line: the line menu's Delete on a first line that has a Control action, the warning on wide and phone layouts, and deleting the line once the Control action is removed.
- Scene editor Characters: the remove button beside each character, on a line that shows characters from an earlier line, with Submit and Undo on wide and phone layouts, and cancel on the wide layout.
- Scene editor section without a Control action: a line added before the first one, the notice above the lines, what the preview says, and adding the default Control, plus the Input action's warning on the section's last line, on wide and in Arabic on a phone.

## Asset Pack Import

- Import from a zip on Config: a text style's two colors and its font start at the pack's own, Import goes through without a choice, and the font arrives in a folder named after the pack.

## Images

- One merged images workflow covering seeded detail/preview/edit, explorer empty-space deselection, explorer keyboard selection auto-scroll, explorer drag/drop, empty search, upload, uploaded preview, rename, and filtered search.

## Asset Pages

- Characters page create/detail/edit/search coverage.
- Character sprites page upload/detail/preview/edit/search coverage.
- Sounds page upload/detail/audio preview/edit/search coverage.
- Videos page upload/detail/video preview/edit/search coverage.
- Transforms page detail/preview/edit/search coverage.
- Animations page detail/edit/search and editor route coverage.
- Spritesheets page import/detail/preview/search coverage.
- Particles page create/detail/edit/search coverage.

## UI Resource Pages

- Colors page detail/preview/edit/search coverage.
- Fonts page detail/glyph preview/edit/search coverage.
- Text styles page detail/dialog/search coverage.
- Layouts page detail/edit/search and editor route coverage.
- Layout editor Preview speaker: the sample name in the default ADV layout, the name of a picked speaker, and the same name after the layout is opened again.
- Layout editor Scroll note: shown under Scroll when a container's Direction and size leave nothing to scroll, and gone once the size is fixed.
- Layout editor text alignment of ADV dialogue content and NVL line content.
- Controls page detail and keyboard action coverage.

## Variables

- One merged variables workflow covering empty state, string variable create/detail/edit/search, number variable create/detail/edit, and boolean variable create/detail/edit.
- Computed variable values: an If whose Equal conditions compare a String and a Boolean variable with values. Each value popover opens with the input for its own type, editing a value shows that value, and the variable saves.
