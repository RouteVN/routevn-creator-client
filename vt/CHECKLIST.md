# VT Coverage Checklist

The VT suite is maintained directly in YAML under `vt/specs/`.
Current target: one broader spec per page, with responsive coverage folded into the owning page spec where possible.

## Projects And Shell

- Projects page responsive states on wide, laptop, tablet, and mobile viewports in one spec.
- Project overview page with edit submit coverage.
- About page route coverage.
- Appearance page route, theme cards, and theme switching coverage.
- Versions page empty, create, macOS export signing choice, and edit coverage.
- Web server release route and web-platform empty state coverage.
- Scenes page map creation, preview, scene editor, and sections overview coverage.
- Scene editor Random action: empty Submit warning, outcome weights and chances, submit, and reopen.
- Scene editor Set to random operation: a number range from 1 to 6, the List rows, saving, and the action summary.
- Scene editor first line: the line menu's Delete on a first line that has a Control action, the warning on wide and phone layouts, and deleting the line once the Control action is removed.
- Project template page under the RouteVN Asset License: the license's name with its codes and its four summary lines, on laptop and mobile, left to right and right to left.

## Asset Pack Import

- Import from a zip on Config: a text style's two colors and its font start at the pack's own, Import goes through without a choice, and the font arrives in a folder named after the pack.
- Asset Store pack page under the RouteVN Asset License: the license's name with its codes as a link, and its four summary lines, on wide and mobile, left to right and right to left.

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
- Controls page detail and keyboard action coverage.

## Variables

- One merged variables workflow covering empty state, string variable create/detail/edit/search, number variable create/detail/edit, and boolean variable create/detail/edit.
- Computed variable values: an If whose Equal conditions compare a String and a Boolean variable with values. Each value popover opens with the input for its own type, editing a value shows that value, and the variable saves.
