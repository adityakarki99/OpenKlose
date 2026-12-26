---
name: Klose
description: A local design canvas where feedback opens beside the exact element it is about.
colors:
  brick-yellow: "#ffcd1f"
  brick-yellow-hover: "#ffdd66"
  brick-yellow-press: "#eab000"
  on-yellow: "#14202b"
  pointing-red: "#d6261c"
  built-green: "#157a3b"
  page-blue: "#cfe7f5"
  box-white: "#ffffff"
  wash: "#e8f3fa"
  ink: "#14202b"
  ink-soft: "#2f4353"
  ink-muted: "#465866"
  rule: "#c9d6df"
  frame-edge: "#5f7686"
  grid-dot: "#6fa9ca"
  dark-page: "#15191d"
  dark-surface: "#1e2429"
  dark-box: "#2b333b"
  dark-wash: "#363f48"
  dark-ink: "#f3f6f8"
  dark-ink-soft: "#c0cbd4"
  dark-ink-muted: "#b7c3cd"
  dark-rule: "#4e5c68"
  dark-edge: "#8c9aa6"
  dark-frame-edge: "#7c8b98"
  dark-grid-dot: "#46525d"
  dark-point-line: "#ff6a5e"
  dark-built-green: "#5fd38a"
typography:
  display:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.75rem, 6vw, 5.25rem)"
    fontWeight: 900
    lineHeight: 0.96
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 800
    lineHeight: 1.04
    letterSpacing: "-0.02em"
  page-title:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 800
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
  body:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
  body-compact:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.375
  label:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.2
  small:
    fontFamily: "Gabarito, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
  code:
    fontFamily: "Red Hat Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "13px"
    fontWeight: 400
rounded:
  tag: "4px"
  small-control: "6px"
  control: "8px"
  sketch: "10px"
  box: "12px"
components:
  button:
    backgroundColor: "{colors.box-white}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.wash}"
  button-primary:
    backgroundColor: "{colors.brick-yellow}"
    textColor: "{colors.on-yellow}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.brick-yellow-hover}"
  button-primary-active:
    backgroundColor: "{colors.brick-yellow-press}"
  button-quiet:
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "36px"
  button-quiet-pressed:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.box-white}"
  button-icon:
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.control}"
    size: "36px"
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.box-white}"
    rounded: "{rounded.control}"
  button-ink-hover:
    backgroundColor: "{colors.ink-soft}"
  button-large:
    padding: "0 18px"
    height: "44px"
  chip:
    backgroundColor: "{colors.box-white}"
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.control}"
    padding: "0 10px"
    height: "30px"
  chip-pressed:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.box-white}"
  field:
    backgroundColor: "{colors.box-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 11px"
  box:
    backgroundColor: "{colors.box-white}"
    rounded: "{rounded.box}"
  element-tag:
    backgroundColor: "{colors.pointing-red}"
    textColor: "{colors.box-white}"
    rounded: "{rounded.tag}"
    padding: "4px 7px"
  pin:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.box-white}"
    size: "26px"
  pin-active:
    backgroundColor: "{colors.pointing-red}"
    textColor: "{colors.box-white}"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.box-white}"
    typography: "{typography.body-compact}"
    rounded: "{rounded.box}"
---

# Design System: Klose

## Overview

**Creative North Star: "The Workbench Booklet"**

The person's sketches are the content. They lie on a flat pale page, and the app keeps to thin outlined boxes around them. When someone clicks the thing that is wrong, a box opens beside it and a red line joins the two. Everything else is quiet so that this one gesture is easy to see.

The app is the working sibling of the website at klosegrid.com. It shares the lettering, the mark, the ink, the yellow and the red. It has a paler page blue, smaller type and none of the site's brick drawings.

The dark theme is the same system on a near-black page. Yellow and its ink text do not change. Klose follows the computer's setting until the person picks a theme, and again once they choose "Match this computer" in Settings.

**Key Characteristics:**
- White boxes with 1.5px ink edges on a flat page.
- One lettering family, Gabarito, with mono kept for code.
- Red for the thing being pointed at, yellow for the next action, green for built.
- No shadows. Edges and solid fills separate things that overlap.
- Compact controls, 36px tall, with larger 44px ones for a page's main choice.

**Where things live:** colour variables are in `index.html`, as RGB triplets. Fonts, the Tailwind names (`bg-app-surface-elevated`, `text-app-muted`) and the shared classes are in `app.css`. Shared React pieces are in `components/ui/`.

## Colors

One blue-black ink on pale blue and white, with three strong colours that each have a job.

The names in the frontmatter are for reading. In code, use the variable. It changes with the theme.

| Role | Variable | Light | Dark |
|---|---|---|---|
| Page | `--app-bg` | #cfe7f5 | #15191d |
| Surface: fields, preview background | `--app-surface` | #ffffff | #1e2429 |
| Box: bars, panels, buttons | `--app-surface-elevated` | #ffffff | #2b333b |
| Wash: hover, current row, code block | `--app-surface-soft` | #e8f3fa | #363f48 |
| Ink: text, focus, "on" state | `--app-text-primary` | #14202b | #f3f6f8 |
| Soft ink: secondary text | `--app-text-secondary` | #2f4353 | #c0cbd4 |
| Muted ink: hints, placeholders | `--app-text-muted` | #465866 | #b7c3cd |
| Strong edge: boxes, buttons, fields | `--app-border-strong` | #14202b | #8c9aa6 |
| Rule: lines inside a box | `--app-border` | #c9d6df | #4e5c68 |
| Frame edge: sketches, chips | `--app-frame` | #5f7686 | #7c8b98 |
| Canvas dots | `--app-grid-dot` | #6fa9ca | #46525d |
| Next action | `--app-action` | #ffcd1f | #ffcd1f |
| Text on yellow | `--app-on-action` | #14202b | #14202b |
| Pointed at: fill | `--app-point` | #d6261c | #d6261c |
| Pointed at: line and outline | `--app-point-line` | #d6261c | #ff6a5e |
| Built | `--app-built` | #157a3b | #5fd38a |

### Primary
- **Brick Yellow** (#ffcd1f): the button for the next step, such as New file, Add comment or Copy for agent. Hover is #ffdd66 and press is #eab000. It also marks the open tab with a 3px underline, colours selected text, and fills the closing section of the home page.

### Secondary
- **Pointing Red** (#d6261c): the outline of the picked element, the line to its box, its name tag, and the pin being read or hovered. White text sits on the fill. In dark, lines and outlines use #ff6a5e because the fill red is too dim there.

### Tertiary
- **Built Green** (#157a3b, dark #5fd38a): a built sketch and its file path, an approved frame, what was done about a resolved comment, and a check that passed.

### Neutral
- **Ink** (#14202b, dark #f3f6f8): text, focus rings, a tool that is on, errors, toasts and the delete button. "Ink" means this role in both themes, so in dark an ink button is near-white with dark text.
- **Page Blue** (#cfe7f5, dark #15191d): the page behind everything.
- **Box White** (#ffffff, dark #2b333b): everything that lies on the page.
- **Wash** (#e8f3fa, dark #363f48): hover, the current row, and code blocks inside a box.

### Named Rules
**The Pointing Red Rule.** In the app, red marks the thing being pointed at, what its comment names, and what joins them. Errors and deletes are ink with an icon.

**The Ink on Yellow Rule.** Text on yellow uses `--app-on-action` in both themes. On a yellow section, focus rings use it too.

**The Built Green Rule.** Green means built, approved or correct. It never means online or active. A working agent is a pulsing ink dot, an idle one is grey, and no agent is a hollow ring.

## Typography

**Display and Body Font:** Gabarito (with ui-sans-serif, system-ui, sans-serif)
**Label/Mono Font:** Gabarito for labels, Red Hat Mono (with ui-monospace, SFMono-Regular, Menlo, monospace) for code

**Character:** Gabarito is rounded and friendly. It is heavy and tight in headings and plain at reading sizes. Both fonts are self-hosted from `assets/fonts/`.

### Hierarchy
- **Display** (900, clamp(2.75rem, 6vw, 5.25rem), 0.96, -0.035em): the home page's headline only.
- **Headline** (800, 48px, 36px below 768px, 1.04, -0.02em): home page sections.
- **Page title** (800, 30px, -0.025em): the one heading at the top of a screen.
- **Title** (700, 20px): settings sections and dialog titles. An empty state uses 24px; a side panel uses 18px.
- **Body** (400, 16px): the line under a page title, longer text and empty states. Keep it under about 60 to 75 characters a line.
- **Compact body** (400, 15px, 1.375): comments, menu items, notes, toasts and tabs.
- **Label** (600, 14px, 1.2): buttons. The yellow button is 700; quiet buttons and chips are 500. Table headings are 14px at 600 in muted ink.
- **Small** (400 to 600, 12px to 13px): times, states and hints.
- **Code** (400 to 600, 12px to 15px): sized to sit with the text around it.

Numbers that line up or change use tabular figures.

### Named Rules
**The Machine Text Rule.** Mono is only for what a person would copy, type or find in a file: code, classes, paths, commands and tokens. Labels, counts and headings are Gabarito. An element that is pointed at gets a plain name in Gabarito, such as Button “Save” (`lib/elementWords.js`), with its tag in the tooltip; the names typed into a comment, such as `@h1`, are for the agent and stay mono.

**The Sentence Case Rule.** Labels are written as normal words in normal case. No uppercase tracked labels, and no small label above a heading.

## Layout

Every working screen has a 52px bar at the top (`FILE_BAR_HEIGHT`). It is a box colour with a 1.5px strong edge below. The mark is at the left, pages or file tabs follow, and settings or actions are at the right.

**A page** scrolls below the bar. Its column is centred, 1024px wide for lists (Files, Components, repos) and 672px for forms and settings. Side padding is 16px, 32px from 640px up. The top padding is 32px, 40px from 768px up. Start with the page title, then one line of body text, with the main button at the right of the same row. Content goes in one box, with rows split by 1.5px rules, not in a grid of cards. The home page is 1152px wide.

**The canvas** fills the window below its bar. A file opens with its sketches in the middle of the free part, and there is room to scroll and drag past the canvas's top and left. A new sketch takes the nearest free place, never on top of another, and is brought close enough to write in. Going to a sketch from a list does the same when the canvas is below 50%. The dots sit on a 20px grid that scales with the zoom, and are hidden below 40%. The action bar is centred at the bottom, 16px from the edge, and zoom is at the bottom left. The comment list is a 360px panel at the right, closed until asked for, and full width below 640px. Boxes, pins and toolbars keep one screen size at every zoom.

**Narrow windows.** Pages use 640px, 768px and 1024px. The bottom row of the canvas folds by the room it has, not by the window: words give way to icons at 1090px, zoom moves above the bar at 860px, the bar tightens again at 520px, and at 460px the copy button keeps its icon and what is new. An icon left alone keeps its name for screen readers.

### Named Rules
**The Beside Rule.** A comment or style box opens next to its element, never in a side panel. `lib/slip.js` tries the right of the sketch, then the left, then either side of the element, then below, above and last over it. It keeps a 24px gap and stays clear of the bar and the open list.

**The One Thing Rule.** While something is pointed at, its box replaces the sketch's own toolbar, size panel and resize handles. The canvas bar, zoom and pins stay; the minimap steps back.

## Elevation & Depth

There are no shadows. A box above the page is a solid fill with an edge, and that is enough to separate it. No blur, gradient or glow stands in for height. The canvas dots are drawn with a CSS gradient, as a pattern and not as shading. Behind a dialog, the page colour covers the screen at 85%.

### Named Rules
**The Flat Box Rule.** If two things overlap, give the upper one a solid fill and a 1.5px strong edge. Do not add a shadow.

## Shapes

Corners grow with the thing: 4px for an element tag, 6px for small controls inside a box, 8px for buttons and fields, 10px for a sketch and 12px for a box. Only dots, colour swatches, slider handles and the switch are fully round.

Edges and rules are 1.5px. The short dividers in small toolbars and the choices in the style box are 1px. A selected sketch has a 3px ink outline. The red outline and line are 2.5px, and the line turns only at right angles. A sketch's outline lies outside its frame and keeps its width at every zoom, so the preview gets the whole frame.

A pin is a 26px circle with one 3px corner at the bottom left, which points at its element.

Icons are Lucide outlines, 13px to 18px, in the text's colour. The mark is four corner brackets around a square point.

## Components

### Buttons
Flat tiles. Colour changes on hover and press, over 150ms; the button does not move.
- **Shape:** 8px corners, 1.5px edge, 36px tall, 12px side padding, 14px label. Add `.btn-lg` for 44px tall, 18px padding and a 16px label.
- **`.btn`:** a box with a strong edge. The normal choice.
- **`.btn-primary`:** yellow with ink text. Use it for the next step, once per page or box. On the canvas the open comment box has its own beside the bar's. Copy for agent is yellow only while the agent hasn't been given everything.
- **`.btn-quiet`, `.btn-icon`:** no fill or edge, for bars and panels. With `aria-pressed="true"` they fill with ink.
- **`.btn.btn-ink`:** a step that can't be taken back, such as Delete file.
- **Disabled:** no fill, muted text at 62%. `.btn` and `.btn-primary` keep a light edge.
- **Feedback:** a copy button turns into a tick and "Copied" for a moment, and a copy for the agent also says to paste it into the chat with them. A slow one shows a spinner in place of its icon.

### Focus
Every control gets a 3px ink ring, 2px away. Fields have it 1px away. Rows, tabs and menu items draw it inside their edge so it is not cut off. Do not remove it without drawing it somewhere else.

### Chips
`.chip` is one of several filters: 30px tall, frame edge, 14px text. The one that is on has `aria-pressed="true"` and fills with ink.

### Boxes
`.box` is the only container: box fill, 1.5px strong edge, 12px corners. It holds lists, menus, dialogs, bars and comments. Menus and bars use 6px padding, comments 12px, dialogs 20px. Split its content with rules (`border-app-border`). A code block inside it is a wash with 8px corners and no edge. Do not put a box in a box.

### Fields
`.field` has the surface fill, a strong edge, 8px corners and 8px by 11px padding. Placeholders are muted ink. Give every field a label, visible or for screen readers.

### Shared pieces
- **`Dialog`:** a question that must be answered first. A box up to 440px wide, buttons at the bottom right, the harmless one first. Pass `alert` when something could be lost.
- **`Menu`, `MenuItem`:** a 256px box under its button, with 36px rows, an icon and an optional hint.
- **`Note`:** something went wrong. A box edge, a warning triangle and ink text.
- **`Switch`:** a setting with its hint. The whole row is the control; on is filled with ink.
- **`Toast`:** one ink bar above the action bar, with an optional underlined action. It leaves after 6 seconds; an error stays until dismissed.

### Navigation
Tabs are 15px, soft ink, and ink at 700 with a 3px yellow underline when open. The Settings button uses the wash when it is the current page.

### Sketch
A frame with a 40px header and the preview below. The header holds the name, small details, and "Built" with a tick and the file path in green. Zoomed out, it grows over the top of the preview so the name stays 13px on screen, down to about 25%. A double-click on it zooms to the sketch. The size panel shows from 50% up, or when the sketch is as tall as the panel. The edge is 1.5px in the frame colour, ink on hover, and 3px ink when selected.

The preview belongs to the person's project. It runs in its own frame with that project's tokens. Klose sets only the background colour behind it and, while a tool is on, a red outline and name on the element under the pointer. App fonts, classes and colours stay outside.

### Versions
A row of tabs between a sketch's header and its preview: the letter in bold, then the name, with the same 3px yellow underline as the page tabs. The note about the open version stands below in soft ink. At the right is one plain button, "Keep this one", or "Build this one" on what is already in the repo. It is not yellow: flipping is the point here. A chosen version has a tick. The strip is sized with the screen, not the canvas, so it can be read at any zoom.

### Flows
Arrows between cards are ink, 2px on screen at any zoom, with an open head. The words on one say what was pressed. A dashed arrow leads into the selected page, a solid one out of it. Between recorded screens all arrows show; between pages of the app only the selected one's do, or the board would be a net. While a flow is recorded, the bar at the bottom becomes its own: what is happening, the flow's name, a yellow "Save flow" and a quiet "Discard". Tabs, pins and handles go until it is saved.

### Comment Slip
The signature component (`components/Canvas/Slip.tsx`). A box 288px wide, 320px for Style, joined to its element by the red line. From the top: the element's plain name on red, a close button, the comment field and the line under it, then a yellow "Add comment" and a plain "Style". For a comment on a whole sketch, the sketch's name takes the tag's place. Escape first stops pointing, then lets go of the element, then closes the box.

One line under the field is about one thing at a time: the path of the name the caret is on, else the path of the comment's own element, or what to click while pointing. A path is outermost first; hovering or focusing a step outlines that element on the canvas before it is chosen. The "@" at the end of the line starts pointing, as typing one does.

Solid red belongs to the element the comment is about: its tag, its outline and the line. What the comment names has a dashed red outline, on the canvas (2px, with its name), in the field and in the text (1px). In the list names are bold mono only. A name in an open comment moves the canvas to its element. The box keeps clear of named elements where it can.

### Style box
For people who don't read class names. From the top: the element in plain words on red, its path in the same words, the controls, then "Put it back" and "Ask the agent".
- **One step each.** Every control is in view and changes the element directly. Nothing has to be opened to see what is possible.
- **Shown before chosen.** Pointing at a colour or a button, or dragging a slider, shows it on the element. The code changes on the click or when the handle is let go.
- **Colours** are 28px dots, six at most, with "All" for the rest by name. The current one has an ink ring. Its name stands at the right.
- **Sizes** are sliders from less to more with the size in px, or the token's name when it has one of its own. A small dot under the line marks where it was.
- **Plain words.** "Space inside", not padding. "Under the pointer", not hover. The class is in the tooltip.
- **Less first.** What people change on that kind of element, and what it already has, comes first. The rest is under "More options".

### Pins
Numbers match the comment list and the text copied for the agent.
- **New:** filled with ink.
- **Sent to the agent:** box fill with an ink edge and number.
- **The agent's, waiting for the user:** yellow with ink. It is their turn.
- **Being read, or hovered:** red with white.

A pin sits at the top right of its element. A comment with no element to sit on hangs its pin on the sketch's right edge. `lib/pinLayout.js` moves pins apart so each can be clicked.

### Motion
- Boxes, menus, dialogs and toasts fade in over 180ms (cubic-bezier(0.16, 1, 0.3, 1)).
- The home page's red line is drawn once, over 600ms after a 350ms wait.
- A working agent's dot pulses, and loading rows pulse.

With reduced motion, all of these stop, and the canvas jumps instead of gliding. Spinners keep turning because they say something is happening. Colour changes on hover and the switch's sliding knob also stay. A new animation class must be added to the reduced-motion rule in `index.html`.

## Do's and Don'ts

### Do:
- **Do** build a new screen from the 52px bar, a page title, and one `.box` with rows.
- **Do** use the theme variables or their Tailwind names, and check the screen in both themes.
- **Do** spell the Tailwind name exactly, as in `bg-app-surface-elevated`. A misspelt one gives no colour and no error.
- **Do** keep yellow for the step the person most likely takes next.
- **Do** say an error in words, in ink, with an icon.
- **Do** use `.btn.btn-ink` in a `Dialog` for a delete that can't be undone.
- **Do** give every icon-only button an `aria-label`.
- **Do** keep text at WCAG AA contrast in both themes.

### Don't:
- **Don't** use red for errors, deletes, warnings, counts or decoration.
- **Don't** use green for an agent that is running or connected.
- **Don't** add box-shadow, blur, gradients or glows.
- **Don't** put light text on yellow, in either theme.
- **Don't** set labels, counts or headings in mono, or in uppercase with wide spacing.
- **Don't** let the app's fonts, classes or colours into a preview.
- **Don't** open a side panel for something that is about one element.
