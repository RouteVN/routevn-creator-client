# Product

## Purpose

RouteVN Creator exists to let non-technical users create visual novels without writing code.

The product must keep the experience easy, clear, and delightful while still giving users powerful functionality.

## Core Tension

Easy-to-use tools often become limited tools.

RouteVN should not solve that by becoming technical, script-heavy, or intimidating.
It should solve it by keeping the default experience simple while allowing users to go deeper when they need more control.

## Product Principles

### 1. No-Code Authoring

- Users must be able to build and edit visual novels without writing code.
- Core workflows must be represented through clear UI actions, forms, selectors, and structured editors.
- If a feature depends on technical knowledge to be usable, the product design is wrong.

### 2. Consistency

- Consistency is critical.
- Users should learn an interaction once and reuse it across the product.
- Similar concepts must use similar controls, terminology, feedback, and navigation patterns.
- Avoid surprising exceptions unless there is a strong product reason.

### 3. Start Simple, Go Advanced

- The default UI should show the plain minimum necessary to complete the task.
- Advanced options should be available without making the basic path feel heavy or cluttered.
- Progressive disclosure is preferred over putting every option on screen at once.
- Beginner users should feel safe starting.
- Advanced users should not feel blocked once they want more control.

### 4. Keyboard Support

- The product should support complete keyboard-based operation for core workflows.
- Advanced users who spend long periods in the editor must be able to work efficiently without relying on the mouse.
- Mouse interactions must still be available and first-class.
- Keyboard support is not an enhancement layer. It is part of the product contract.

### 5. Speed Is A Feature

- Users should not wait for routine actions.
- Core editing flows should feel immediate.
- Loading, blocking transitions, and visible waiting should be treated as product failures unless there is no practical alternative.
- The product should optimize for perceived instant response, especially in workflows that users repeat many times.

### 6. Reliability And Longevity

- Reliability is a high-priority product feature.
- During early development there may be churn, but the long-term standard is stability.
- Once features and formats are established, they should keep working for many years.
- Data formats, project behavior, and core workflows should not break casually.
- User trust depends on the product being dependable over time, not only pleasant in the moment.
- A damaged media asset should not prevent users from opening the editor to repair it. Show a clear warning and keep unaffected editing and preview content available when safe. Continue only when the failure can be isolated; operations that cannot complete correctly must still fail visibly, without claiming success or changing saved data to hide the problem. See the [asset failure policy](engineering.md#asset-failure-policy).
- Product concepts should exist as real product data, not as UI-only reinterpretations of a different underlying resource.
- If users see and manage a first-class concept such as `controls`, the repository/model should also represent it as a first-class concept.
- We should not hide schema gaps by treating one resource as another in the UI and translating it later during export or projection.

### 7. Documentation Over UI Clutter

- The product should not overload the interface with tutorials, onboarding flows, coach marks, or persistent guidance noise.
- Inline help should be used only where users need frequent reference while doing the work.
- When users need deeper explanation, the default solution should usually be a clear link to documentation.
- The UI should stay focused on creation work, not on constantly teaching itself.

### 8. Familiarity

- The product should feel familiar to users.
- We should learn from other strong products instead of inventing unnecessary new interaction patterns.
- When a common pattern already exists and works well, prefer using it.
- Familiarity reduces learning cost and helps users build confidence quickly.

### 9. Dialog Actions

- Dialog forms should normally show only the primary action.
- Use the dialog's standard close affordance for cancellation instead of adding a redundant Cancel button.
- Add an explicit Cancel action only when closing the dialog is unavailable or cancellation has distinct product behavior.

## Terminology

Use these terms the same way in UI copy, docs, and translations.

- **Playthrough**: one run of the story, from starting a new game until the
  player starts another one. A save records a point in a playthrough, and
  loading it continues that playthrough from there. **Reset playthrough** in a
  section transition, such as Start Game on a title screen, begins a new
  playthrough. Project data and Route Engine store playthrough variables as
  `scope: "context"`; the UI always says Playthrough, never Context.

## Examples

### 1. No-Code Authoring

- RouteVN should not expose a scripting-language escape hatch for core visual novel functionality.
- Branching, variables, scene flow, actions, and presentation behavior should be expressed through structured product features, not custom user code.
- Code is not only harder to write. It is also harder to maintain and increases the surface area for breakage over time.

### 2. Consistency

- Resource pages should follow the same layout pattern.
- File explorer on the left.
- List in the middle.
- Detail panel on the right.
- Once a user learns one resource page, they should already understand the others.
- This also simplifies the codebase because common behavior and structure can be implemented once and reused.

## Pages Overview

### Projects

- Shows the user's projects.
- Users can create a project from here.

### Project Page

- Shows the basic information about the current project.

### Resource Pages

- These pages manage reusable project resources.
- There is one page for each resource type.

Assets:

- images
- spritesheets
- sounds
- videos
- characters
- character sprites
- transforms
- animations

UI:

- colors
- fonts
- text styles
- layouts
- layout editor: a full design tool for building UI layouts.

Systems:

- variables

#### Variable Scope

A variable's scope decides when its value starts over and whether saves change
it. In the variable dialog, the info icon next to the Scope label opens one hint
that explains all three scopes.

| Scope (stored as)       | Value                                                                                 | Loading a save          | Use for                                     |
| ----------------------- | ------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------- |
| Playthrough (`context`) | Starts at its default in each new playthrough and rewinds when the player rolls back. | Brings back saved value | Affection, choices made                     |
| Device (`device`)       | One value shared by every playthrough on this device.                                 | Doesn't change it       | Settings: text speed, volume                |
| Account (`account`)     | One value shared by every playthrough for this user.                                  | Doesn't change it       | Progress that carries over: endings reached |

Device and Account differ in purpose. The built-in player stores both on the
user's device; Account values follow a user to other devices only when the app
hosting the player provides account storage.

### Scene Map

- A visual place to organize and explore scenes.

### Scene Editor

- The main place to write visual novels.
- It combines text editing, sections, preview, and actions.

#### New Sections

With **Inherit state from selected line** set to **Inherit** (the default), a
new section's first line continues the ongoing scene of the selected line.
Anything that happens only on the selected line is left out, because copying
it would make it happen again or move the story away from the new section.

| Copied                                                       | Not copied                                                                                                                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background, characters, and visuals                          | Choice and input, which block advancing until they are answered                                                                                                            |
| Background music and sound effect channels set to persistent | Section transition, reset story at section, next line, conditional, random, and rollback, which move the story                                                             |
| Dialogue box and speaker settings, with the text cleared     | Voice, one-shot sound effect channels, one-time animations on the background, characters, and visuals, and the speaker portrait's animation, which play only on their line |
| Controls and screen effects                                  |                                                                                                                                                                            |

Other actions, such as save and load, skip and auto mode, variables, confirm
dialogs, and overlays, are not part of the scene and are never copied. With
**Don't Inherit**, the first line starts with the default dialogue box and
controls.

When the selected line has no Control, such as on a title screen, the new
section's first line gets the default one: the project's first Control that
goes to the next line, or else its first Control.

#### First Line

A section's first line usually holds the Control action that the lines after
it rely on. While it has one, the line can't be deleted: Delete in the line
menu and the delete-line shortcut show a warning instead. To delete the line,
remove its Control action first. A section's only line is never deleted.

The Control action stays on the first line when another line takes that place,
by adding a line before it or moving lines up or down. A line that already has
a Control action keeps its own.

Deleting text never removes the first line. Backspace at its start does
nothing, and Delete in a first line with no text brings the next line's text
into it.

#### Lines the Player Can't Get Past

Without a Control that goes to the next line, a click or tap does nothing and
the game stays at the line. The author is told in three places:

- **The scene editor** shows a notice under the section's name, with a button
  that adds the default Control to the first line. When a later line removed
  the Control, or set one that never goes to the next line, the button gives
  that line a Control that does. If the project has none, the notice says to
  create one.
- **The preview** says why nothing happens when the player clicks, taps, or
  presses Enter on such a line. It also does so after an Input is submitted on
  a section's last line.
- **The Input action** warns while its line is the section's last one and
  nothing on the line leads to another section.

There is no notice where the story moves on in another way, or where that
can't be told: lines with automatic advance, a choice, an Input, or a
transition; lines with manual advance turned off; dialogue boxes with a button
that goes on; Controls that start Auto or Skip mode when clicked or tapped;
title screens and other menus; and the lines after Auto mode, an overlay, a
condition that may change the Control or lead elsewhere, or a choice whose
options all do. A section's last line never gets one by itself, since a story
may end there.

Automatic advance, Auto mode, and overlays stay on from one section to the
next, also into another scene. While another section of the project may leave
one on, the scene editor shows no notice. It reads the other scenes for this
only when a section would get a notice, which then appears a moment after the
scene opens.

### Release Page

- Used to prepare project release output.

### Settings / About

- Used for settings, application information, and product information.
- Has a Blog page with posts from RouteVN. The blog never interrupts work in a
  project: a promoted post is a card on Projects, and only a big announcement
  opens as a dialog, once, on Projects. See [RouteVN Blog](news.md).
