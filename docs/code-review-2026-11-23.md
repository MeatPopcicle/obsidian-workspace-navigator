# Workspace Navigator: whole-codebase review, 2026-11-23

Read-only review of branch `style/switcher-plate` at `5c5af1a` (v2.27.1). No code was changed. This file is the only thing written.

## Status of the findings

Fixed on branch `fix/review-fixes` the same day (built and type-checked; the data logic exercised by a stub test outside Obsidian; **not seen running in Obsidian**): 2.1, 2.2, 2.3, 2.4, 2.5, 2.8, 2.9, 2.10, 3.1, 3.3, 3.18, the log-line stringify from section 5, and the unused imports. Stale palette commands are now removed with `removeCommand`. After an overwrite-import no workspace is active until one is chosen.

Everything else is open. In particular 2.6 and 2.7 wait on a decision, and nothing in sections 4 or 6 was touched. The line numbers below are those of `style/switcher-plate` at `5c5af1a`, before the fixes.

## How this was checked

- Every line of `src/` (9 files, about 8,250 lines), `styles.css` (1,757 lines) and `mcp/server.mjs` was read. The CDP scripts under `scripts/` and the docs were skimmed, not audited.
- `tsc -noEmit` passes. `tsc --noUnusedLocals --noUnusedParameters` reports 17 unused symbols (listed in section 5).
- A script compared every class in `styles.css` against `src/`, in both directions.
- The shape of the local `data.json` (the Vault-Test copy, 4 workspaces) was inspected to test three suspicions. No values were printed or copied.
- **Nothing was run in Obsidian.** Every finding is from reading code. Each carries one of two labels: **[READ]** means the code path is unambiguous and I am confident of the behaviour; **[LIVE?]** means it depends on Obsidian runtime behaviour I could not observe and needs one live check before acting on it.

## 1. Verdict

The plugin's core (save a layout, load a layout, group and style workspaces) is sound, and the recent work shows: the save queue, the group style-map table, the deletion paths and the frosted plate are all carefully done. The problems are concentrated in three places:

1. **The same tree is implemented twice.** The sidebar (1,497 lines) and the switcher (about 1,650 lines of `workspace-modal.ts` plus `group-header.ts`) each have their own render, rename, delete, duplicate, edit, drag-and-drop and collapse logic. Most bugs below are one surface having a fix the other lacks.
2. **There is no single "switch workspace" and no single "something changed, refresh everything".** Seven switch paths have five different save behaviours; each mutation hand-picks which of status bar, sidebar, switcher, commands and tab badges to refresh, and most miss at least one.
3. **Edits are made to the saved layout of the workspace that is currently on screen**, where the next auto-save overwrites them.

Counts: 10 bugs I would fix regardless of anything else (section 2), 18 lesser ones (section 3), 6 structural causes (section 4), and a cleanup list (section 5). The UI analysis is section 6.

## 2. Bugs worth fixing first

Ordered by how much they can cost.

**2.1 A failed load disables auto-save for the rest of the session. [READ]**
`main.ts:1109` sets `isLoadingWorkspace = true`, and only the `workspace-open` event clears it (`main.ts:1054`). `WorkspaceManager.loadWorkspace` returns quietly, without throwing and without firing the event, when the workspace does not exist (`workspace-manager.ts:1070-1076`). The flag then stays set and `handleAutoSaveOnLayoutChange` returns early forever (`main.ts:879`). The trigger is easy to hit: "Switch to workspace: X" palette commands are never removed, so after a rename or delete the old command still exists and points at a missing name (`main.ts:840-845`). The command also reports "Switched to workspace: X" as a success. From outside it looks like nothing happened; in fact layout auto-save is off until the next successful switch.
The comment at `main.ts:841` says Obsidian cannot remove commands. It can: `Plugin.removeCommand()` exists since 1.7.2 (`node_modules/obsidian/obsidian.d.ts:4364`) and `minAppVersion` is 1.8.0.

**2.2 A pending auto-save can fire in the middle of a switch and write the wrong layout into the old workspace. [LIVE?]**
The 2-second debounce (`main.ts:895-916`) re-checks which workspace is active when it fires, but does not check `isLoadingWorkspace`, and a switch does not cancel it. `activeWorkspace` is only updated after `changeLayout` finishes (`workspace-manager.ts:1157`). If a tab change happened less than 2 seconds before a switch and `changeLayout` is still running when the timer fires, the timer saves `getLayout()` (a half-built or already-new layout) under the old workspace's name. Whether the window is wide enough to hit in practice depends on how long `changeLayout` takes on a large workspace over NFS. The fix is two lines either way (cancel the timer in `beforeWorkspaceLoad`, check the flag at fire time).

**2.3 Importing from the core plugin re-points "active" at the first imported workspace without loading it. [READ]**
`workspace-manager.ts:1786-1789`. This happens in the non-overwrite import too. The status bar then names a workspace that is not on screen, and the next auto-save writes the current screen into that workspace, destroying the layout that was just imported.

**2.4 Renaming a group from the switcher's pencil leaves a ghost of the old group. [READ]**
`onGroupEditClick` (`workspace-modal.ts:2012-2044`) migrates the group by hand, facet by facet, instead of calling `WorkspaceManager.renameGroup`. It never touches `groupOrder` or `workspaceOrder`. Result: the old name stays in `groupOrder`, so `getGroups()` keeps returning it as an empty group; the renamed group jumps to the end of the order; its manual workspace order is lost. The sidebar's edit path and both inline-rename paths use `renameGroup` and are fine. This is the same ghost-group class that `pruneOrphanedGroupData` was written to clean up, and it does not clean this one, because a name present in `groupOrder` counts as a legitimate empty group.

**2.5 Renaming a group to a name that already exists silently merges the two. [READ]**
`renameGroup` (`workspace-manager.ts:400-441`) has no collision check; it moves the workspaces across and overwrites the target group's icon, colours, bold, italic and collapsed state with the source's. The sidebar's inline rename checks first (`workspace-sidebar-view.ts:1156`). The sidebar's edit modal (`:1050`) and the switcher's inline rename (`workspace-modal.ts:1930`) do not. Naming "No Group" to an existing group name has the same effect.

**2.6 Changes made to the active workspace's saved layout are undone by the next save. [READ]**
The file tree edits `workspace.layout` in storage. For the workspace on screen, the live layout is the truth, and auto-save (or save-on-switch) replaces the stored one. The "Remove from this workspace" menu item was already fixed for this (`workspace-sidebar-view.ts:680-689` closes the live tab). Three sibling paths were not:
- Shift-drag a file out of the active workspace to another (`:1453`): removed from storage, tab stays open, comes back on the next save.
- Copy a file into the active workspace, by drag (`:1460`) or by "Copy to workspace" (`:743`, the target list includes the active workspace): added to storage, never opened, vanishes on the next save.
- Reorder files inside the active workspace by drag (`:662`): the order in storage changes, the tab strip does not, the next save restores the old order.

**2.7 "Save workspace" on a workspace that is not active overwrites it with the current screen and makes it active. [READ]**
The sidebar context menu offers "Save workspace" on every row (`workspace-sidebar-view.ts:840-852`). `saveWorkspace(name)` always captures the live layout and sets `activeWorkspace = name` (`workspace-manager.ts:1037-1045`). On a non-active row that replaces the target's layout with whatever is on screen, with no confirmation, and silently changes which workspace is active. If "save the current screen into that workspace" is intended, it needs a different label and a confirm; if not, the item should only appear on the active row.

**2.8 Background tabs are probably invisible to three features since deferred views. [LIVE?]**
Since Obsidian 1.7.2 a background tab holds a deferred placeholder view until first shown, and that view has no `file` property. Three places identify tabs by `leaf.view.file`:
- `revealNote` (`main.ts:1226-1234`): after a switch, a note that is open in a background tab is not found, so it is opened again in the active leaf, replacing whatever was there.
- `updateTabIndicators` (`main.ts:1357-1360`): no "also open in" badge on tabs that have not been visited since the workspace loaded.
- "Remove from this workspace" (`workspace-sidebar-view.ts:684-688`): a background tab is not closed, so the removal is undone by the next save.
The robust form is `leaf.getViewState().state?.file`. One live check settles it: load a workspace with several tabs and look for badges on the unvisited ones.

**2.9 Sidebar panes count as "open files", and removing a file can delete the pane. [READ, confirmed in data]**
`getOpenFilesInLayout` walks `main`, `left` and `right` and accepts any node with `state.file` (`workspace-manager.ts:1332-1338`). Backlinks, outline and outgoing-links panes store the file they follow in exactly that field. One of the four workspaces in the local `data.json` has a right-sidebar `backlink` leaf that is being counted as an open file. Effects: file counts and file lists include a note that is not open as a tab, tab badges and "which workspaces have this file" are wrong in the same way, and `removeFileFromWorkspace` (`:1505-1507`, `:1554`) matches any leaf with that file in all three regions, so "Remove from this workspace" also strips the backlinks pane out of that workspace's sidebar. Restricting the walk to `main` (and floating windows, if wanted) fixes all of it.

**2.10 "Send to workspace" is offered on folders and writes a broken tab. [READ]**
The `file-menu` handler (`main.ts:738-780`) does not check that the target is a file. `sendFileToWorkspace` only checks that the path exists (`:1131`), which a folder passes, and `viewTypeForPath` falls back to `markdown`. The target workspace gains a markdown tab pointing at a folder path.

## 3. Lesser bugs and inconsistencies

| # | What | Where | Label |
| --- | --- | --- | --- |
| 3.1 | "Reset settings to defaults" uses a shallow `Object.assign`, so `settings.pinnedViews` becomes the same array as `DEFAULT_SETTINGS.pinnedViews`; the next "Add pinned view" mutates the defaults. This is the aliasing hazard `loadSettings` was fixed for (`main.ts:229-233`), reintroduced on the reset path. The reset also blanks `apiToken` and `apiEnabled` without stopping the server, which keeps listening and answers 401 to everything. | `settings.ts:554` | READ |
| 3.2 | "Auto-save on workspace switch" is ignored by the switcher. Plain Enter always calls `saveWorkspace` for the outgoing workspace; the setting only gates the redundant navigation-layout save. | `workspace-modal.ts:2341-2352` | READ |
| 3.3 | Settings sections snap shut. Any handler that calls `display()` rebuilds the tab with "Import & backup", "Local API" and "Maintenance" collapsed: enabling the API, regenerating the token, deleting all workspaces, resetting settings. Rulebook section 4 names this exact defect and its six-line fix. | `settings.ts:118-123`, `:465`, `:496`, `:558`, `:585` | READ |
| 3.4 | The edit modals close on validation failure and discard what was typed. `onSubmit` runs, reports "already exists" or "name is required", and the modal has already called `close()`. | `workspace-modal.ts:359-370`, `:553-570`, callers at `:1031`, `:1088`, `:1975`, `:2179` | READ |
| 3.5 | "Clear All" in the workspace editor also removes the workspace from its group (it submits `group: ''`). In the new-workspace flow it submits no name, so it reports "name is required" and closes. | `workspace-modal.ts:373-381` | READ |
| 3.6 | Renaming a workspace from the sidebar (inline or edit modal) does not move its `navigationLayouts` entry; the switcher's rename paths do. Moot if 4.5 is taken. `previousWorkspace` is not updated by any rename, so "Switch to last workspace" then says it no longer exists. | `workspace-sidebar-view.ts:1023`, `:1092` | READ |
| 3.7 | First run: with zero workspaces the switcher shows "No matching workspace found" and a "Create new workspace" button that reads the name from the search input. The search input is hidden (3.8), so the button can only produce "Please enter a workspace name". | `workspace-modal.ts:2219-2251` | READ |
| 3.8 | `showSearchBox` has no control in the settings tab. It defaults to off, so the search input, the placeholder text, fuzzy matching and the create-from-typed-name path are unreachable without editing `data.json`. | `settings.ts:39`, `:74`; `workspace-modal.ts:884` | READ |
| 3.9 | Escape during an inline rename in the switcher closes the whole switcher; there is no way to cancel just the rename. Whether the pending blur handler then commits the half-typed name depends on whether Chromium fires `blur` on removal. | `workspace-modal.ts:753`, `:1669-1676` | LIVE? |
| 3.10 | Mutations made in the switcher do not refresh the rest. Delete, duplicate and create-via-editor do not refresh the sidebar; delete of the active workspace leaves the status bar and the `data-workspace-name` body attribute showing the deleted name until the next layout change; none of them register or remove palette commands. | `workspace-modal.ts:1756-1769`, `:1807-1821`, `:1086-1122` | READ |
| 3.11 | The sidebar header is built once in `onOpen` and never rebuilt. Toggling "Show shortcut button in sidebar" has no effect until the view is reopened. The expand-all button is found by position (`:nth-child(3)`), and the expand-files button is not updated by single toggles. | `workspace-sidebar-view.ts:66`, `:781` | READ |
| 3.12 | Clicking a file under the active workspace opens it in the active leaf with `openLinkText`, replacing the current note, instead of focusing the tab that already shows it. Rulebook section 5 requires reuse of an existing tab. `revealNote` already has the right logic. | `workspace-sidebar-view.ts:604-611` | READ |
| 3.13 | Palette command ids collapse every non-`[a-z0-9]` character to `-`, so "Work 1", "Work-1" and "work_1" collide and only the first gets a command; a name in a non-Latin script becomes all dashes. | `main.ts:817` | READ |
| 3.14 | The "or new..." group field in the workspace editor only updates on non-empty input. Type "abc", then clear the field, and the group saved is "a". | `workspace-modal.ts:294-300` | READ |
| 3.15 | Naming "No Group" (either path) does not move the manual order stored under the `__ungrouped__` key or add the new group to `groupOrder`, so the manual order of those workspaces is lost. | `workspace-modal.ts:1877-1915`, `:1979-2011` | READ |
| 3.16 | The sidebar's "Edit ungrouped style" modal shows a Name field. In the switcher, typing a name there converts "No Group" into a named group; in the sidebar the name is ignored. | `workspace-sidebar-view.ts:1050` | READ |
| 3.17 | The switcher's hint bar says "shift (backspace glyph): delete"; the binding is Shift+Delete. Shift+Enter and Alt+Enter are two bindings for the same thing, and with auto-save on, plain Enter is a third. | `workspace-modal.ts:739`, `:796-803`, `:2308-2338` | READ |
| 3.18 | `deleteWorkspace` does not remove the name from `workspaceOrder`, and nothing prunes `workspaceOrder` keys for groups that no longer exist (`cleanupWorkspaceOrder` only runs on overwrite-import). The local `data.json` has one such orphan key. Harmless, but it grows. | `workspace-manager.ts:1178-1201`, `:846` | READ, confirmed in data |

Smaller still: `onunload` detaches the sidebar leaf (`main.ts:134`), which Obsidian's plugin guidelines advise against because the pane loses its place on every plugin update or reload. `box-shadow` on the two rename inputs uses `var(--accent-hsl)` (`styles.css:730`, `:1417`), which I believe is not an Obsidian variable (the others in this sheet use `--interactive-accent-hsl`), so the glow never renders [LIVE?]. Workspace names are plain object keys checked with `in`, so "constructor" or "toString" count as existing workspaces (`workspace-manager.ts:184`). `saveQueue` swallows write errors (`main.ts:301`), so "Saved" notices appear after a failed write.

## 4. Structural causes

These are why the bugs above keep appearing. None needs doing for its own sake; each removes a class of defect.

**4.1 Two implementations of one tree.** Behaviour that currently differs between the sidebar and the switcher, all found by reading the two side by side:

| Behaviour | Sidebar | Switcher |
| --- | --- | --- |
| Group collapse state | In-memory `Set`, lost on restart | Persisted in `collapsedGroups` |
| Expand-all icon when something is collapsed | `chevrons-down` | `chevrons-up` |
| Click on an expanded group header | Collapses it | Nothing (only the chevron works); a collapsed header does expand on click |
| Right-click a row | Context menu | Inline rename |
| Row edit and delete buttons | Revealed on hover | Always visible |
| Drag and drop | HTML5 drag events | Hand-rolled mouse events with a ghost |
| Reorder "No Group" among groups | Refused | Allowed |
| Reorder workspaces when no named groups exist | Works | No drag at all (`workspace-modal.ts:1553`) |
| Rename moves `navigationLayouts` | No | Yes |
| Group rename checks for an existing name | Inline yes, modal no | Inline no, modal yes |
| Group rename via edit modal | Uses `renameGroup` | Hand-rolled, leaves a ghost (2.4) |
| Default workspace icon | `layout-dashboard` | `layout-grid` |
| "New workspace" icon | `plus` | `file-plus` |
| Delete confirm copy | "Delete Workspace?" with "This cannot be undone." | "Delete Workspace" without it |
| Switch notice | "Switched to: X" | "Switched to workspace: X" |

One renderer for group header and workspace row, with the mutations (rename, delete, duplicate, move, edit) living on the plugin or manager and both surfaces calling them, would remove this table.

**4.2 `FuzzySuggestModal` is being used as a list container with its search turned off.** Everything awkward in the switcher follows from that choice: fake items for collapsed and empty groups (`\x00collapsed:`, `\x00empty:`), group headers injected as siblings during `renderSuggestion` using a `lastRenderedGroup` cursor that must be reset by hand before every refresh (12 sites), the footer re-created after every refresh because `updateSuggestions` wipes it (16 calls to `createActionButtons`), a replaced `Scope` and a typed window onto the private `chooser`, capture-phase listeners to stop the base class reacting to right-clicks and to clicks during rename, and `selectSuggestion` overridden to stop headings closing the modal. With search hidden and no settings control to show it (3.8), the fuzzy part contributes nothing today. A plain `Modal` that renders groups and rows directly would delete most of that code and could share the renderer in 4.1. The rulebook lists the FuzzySuggestModal internals as a constraint it will not override (section 13); that protects the choice from the rulebook, it does not argue for it. This is the largest single simplification available and it is a decision for you, since it depends on whether you ever want type-to-filter back.

**4.3 Groups are identified by name across eight parallel structures.** Six style maps, `groupOrder`, `workspaceOrder`, plus each workspace's `metadata.group`. Every rename, delete and merge must touch all of them, and 2.4, 2.5, 3.15 and 3.18 are each one path missing one structure. `GROUP_STYLE_MAP_KEYS` was the right instinct. Going one step further (a single `groups: Record<name, { icon, iconColor, color, bold, italic, collapsed, order }>`) makes a rename one key move. The ungrouped pseudo-group also has two different sentinels, `'\x00nogroup'` for styles and group order (55 literal occurrences across 4 files, a named constant in only 2) and `'__ungrouped__'` for workspace order.

**4.4 No single switch path, no single refresh.**

| Entry point | Saves the outgoing workspace |
| --- | --- |
| `plugin.switchToWorkspace` (API, reveal, file menus) | If `autoSaveOnSwitch` |
| Sidebar row click | If `autoSaveOnSwitch` |
| Sidebar context menu "Switch to workspace" | Never |
| Switcher Enter | Always (3.2) |
| Switcher Shift+Enter, Alt+Enter | Always |
| Palette "Switch to workspace: X" | Never |
| Palette "Switch to last workspace" | Never |

The first row is the correct one and already exists as a function; the other six should call it. Likewise, one `afterMutation()` that updates status bar, body attribute, sidebar, any open switcher, palette commands and tab badges would close 3.10 and 3.11 and remove about forty hand-placed refresh calls.

**4.5 `navigationLayouts` duplicates what the layout already holds. [READ, confirmed in data; one live check advised]**
`getLayout()` returns `left` and `right` splits with their own `collapsed` and `width`, and `changeLayout` applies them. In the local `data.json` all four workspaces carry those keys and all four agree exactly with the open/closed flags in `navigationLayouts`. So the separate map, its capture (`main.ts:969-982`, which also records the active tab and widths that nothing ever reads back), its restore (`:1007-1037`), and its copy, move and delete handling in six places are redundant: `changeLayout` has already done the work by the time `restoreNavigationLayout` runs.
The same fact means two settings do less than they say. "Maintain layout across workspaces" and turning off "Remember navigation layout" both promise that sidebar state carries over from the previous workspace. It cannot: the saved layout's sidebars are applied regardless. What those settings really control is folder expansion in the file explorer. If carrying sidebars over is wanted, it has to be done by grafting the live `left`/`right` into the layout before `changeLayout`. Live check: turn "Maintain layout" on, collapse the left sidebar, switch to a workspace saved with it open, and see which wins.

**4.6 The plugin talks to itself through a workspace event.** `loadWorkspace` fires `workspace-open` and `afterWorkspaceLoad` runs from the listener, un-awaited. That is why the pinned-views sweep needs `setTimeout(250)` between switches (`main.ts:416`, `:423`) and why 2.1 exists. Calling `afterWorkspaceLoad` directly and awaiting it, and keeping the event only as a courtesy to other plugins, removes both. `workspace-delete` and `workspace-rename` are fired and nothing listens.

## 5. Inefficiencies and dead weight

**Work done for nothing**

- **Layout stringified on every save for a log line that is usually discarded.** `this.logger.log(\`... ${JSON.stringify(layout).length} bytes\`)` builds its argument before `log()` checks debug mode (`workspace-manager.ts:986`; same pattern at `:1029`, `:1091`, and `main.ts:272-274`). With auto-save on, that is a full layout serialisation every couple of seconds of activity.
- **Quadratic file lookups on the hot path.** `updateTabIndicators` runs on every `layout-change` and, for each open tab, walks every saved layout of every workspace (`main.ts:1352-1401`). The sidebar does the same for every listed file on every render (`workspace-sidebar-view.ts:590`), and the picker for every row. A `Map<path, Set<workspace>>` built once and invalidated on save makes all three constant-time. At 4 workspaces this is invisible; at 30 workspaces with 15 tabs each it is thousands of tree walks per tab change.
- **Two or three writes of `data.json` per operation.** `saveNavigationLayout` calls `saveSettings`, and its callers then call `saveSettings` again (auto-save: 2 writes; a switch: 2 to 4). Each write is the whole file, plus the backup file when enabled. Your vaults are on NFS, so each is a network round trip. Taking 4.5 removes most of these; a short coalescing delay in `saveSettings` removes the rest.
- **Debug log grows without bound and is rewritten whole on every operation** when debug mode is on (`workspace-manager.ts:43-61`), one new file per session, never pruned.
- **Port field restarts the API server on every keystroke** that happens to form a valid port (`settings.ts:474-480`).
- **`@popperjs/core`** is the plugin's only runtime dependency and is used for one fixed placement above the status bar (`workspace-modal.ts:891`). A `getBoundingClientRect` and two style assignments would do the same.

**Probably dead at runtime [LIVE?]**

- The file-explorer tree walks in `saveWorkspace` and `loadWorkspace` (`workspace-manager.ts:1002-1025`, `:1117-1154`) read `internalPlugins.plugins['file-explorer'].instance.tree`. `instance` is the plugin object, not the view; the tree lives on the view. If so, both blocks never run and folder state works purely through the `file-explorer-unfold` localStorage key. Worth one `console.log` to confirm, then delete about 60 lines.
- `open()` pushes `this.scope` onto the keymap by hand (`workspace-modal.ts:838`); `Modal.open` already pushes the modal's scope. Likely pushed twice and popped twice.

**Dead code (confirmed)**

- Unused methods: `reorderWorkspace`, `setActiveWorkspace`, `loadStorage` (`workspace-manager.ts:733`, `:1310`, `:1663`); `setGroupDropTarget` (`group-header.ts:231`, imported and never called).
- The group drag handle is created in `group-header.ts:80-94` and hidden with `display: none !important` (`styles.css:587-590`).
- Unused imports and parameters from `tsc`: `Notice` in 5 files, `GroupStyleResult`, `source`, `name` in `beforeWorkspaceLoad`, `btn` in `toggleAllGroups`, `targetGroup` twice, `evt` five times.
- Drag state is kept on `(this as any)._dropTarget`, `_dragMouseMove`, `_dragMouseUp` instead of typed fields (`workspace-modal.ts:1159-1346`), which hides it from the type checker the file otherwise takes care to satisfy.
- Three stale keys ride along in `data.json` forever because `loadSettings` copies unknown keys and `saveSettings` spreads them back: `showStyleSettingsInModal`, `showDeleteConfirmation`, `sortWorkspacesAlphabetically`.

**Dead CSS (14 classes with no reference in `src/`)**

`wn-color-input`, `wn-color-row`, `wn-drag-ghost-handle`, `wn-drag-handle` (5 rules), `wn-editor-group-header` (5 selectors), `wn-icon-input`, `wn-icon-label`, `wn-icon-note`, `wn-icon-picker`, `wn-icon-preview`, `wn-icon-preview-container` (under a "Legacy - keep for compatibility" comment; nothing is left to be compatible with), `wn-rename-input`, `wn-style-section`. Roughly 150 lines. Two empty rule bodies (`.wn-style-preview-name`, `.wn-style-picker`). `border-radius: 0 0 6px 6px` at `styles.css:597` should be `--wn-radius-card`. Row buttons carry two parallel class families for identical geometry (`wn-row-action-btn`/`wn-row-edit`/`wn-row-delete` on rows, `wn-group-edit-btn`/`wn-group-rename-btn`/`wn-group-delete-btn` on headers), and in both the class called "rename" is the edit button.

**Housekeeping**

- About 29 log and console lines contain emoji, and about 29 comment lines contain em dashes, both against your standing rules. They are in code that predates the rules.
- `.gitignore` says `main.js` is committed for BRAT; BRAT was retired 2026-08-18. `notify.ts` says the shared kit will land in `obsidian-core-utilities`, which is deprecated.
- `docs/FEATURES.md:30` still lists "Optional confirmation dialog before deletion".
- `package.json` carries the ESLint TypeScript plugins with no ESLint config and no lint script. `tsconfig.json` has `strictNullChecks` and `noImplicitAny` but not `strict`, and the two unused-symbol flags above are off.
- There are no unit tests. `WorkspaceManager`'s layout surgery and group bookkeeping are pure data manipulation and are where most of section 2 lives; they would be cheap to test without Obsidian. The CDP suites cannot run until the test vault is recloned.

## 6. UI analysis

From reading the DOM construction and the stylesheet, not from looking at the screen. Items marked **(rulebook)** are checked against `ui-docs/ui-rulebook.md`.

### Switcher

- **The footer is inside the scrolling list.** `createActionButtons` appends the footer to `.prompt-results` (`workspace-modal.ts:917`, `:983`), which is the scroll container, and nothing makes it sticky. When the list is taller than the modal, New Group, New Workspace, the gear and expand-all scroll off the bottom and are only reachable by scrolling to the end. Appending it to the modal element after the list would pin it and also end the need to re-create it after every refresh. With the short lists you may have today this would not show.
- **A click starts a drag.** `mousedown` on a row calls `startWorkspaceDrag` immediately (`:1553-1563`), with no movement threshold, so every ordinary click creates and removes a ghost and toggles a body class before the click lands. [LIVE?] for whether the ghost is visible for a frame.
- **Expanded group headers are not clickable; collapsed ones are.** See 4.1. Arrow keys also stop on collapsed and empty headers (they are list items) and skip expanded ones (they are injected siblings).
- **Every row and every header shows pencil and trash permanently.** With N workspaces and G groups that is 2N + 2G always-visible icons in a surface whose job is "pick one and go". The sidebar reveals the same buttons on hover and focus. The always-visible form does satisfy rulebook rule 5 (nothing moves under the pointer), so this is a density opinion, not a violation.
- **Footer hover colours carry no meaning.** New Group turns green, New Workspace purple, expand-all accent, settings plain (`styles.css:992-1009`). Nothing else in the plugin uses green or purple, and the two "create" actions do not share a colour.
- **The gear is not where the rulebook puts it (rulebook, section 5, added 2026-11-23).** The rule says the settings gear is the last header action; the switcher's is second from the left in a footer. It is also a Lucide icon where the rule calls for the Nerd Font gear, and both gear handlers use the literal id `'workspace-navigator'` unguarded (`workspace-modal.ts:952-953`, `workspace-sidebar-view.ts:133-134`) where the rule asks for `manifest.id` and a guarded call. The footer layout was your decision today, so this is a conflict to rule on, not a defect: either the rule gains "or the footer, for a modal with no header", or the gear moves.
- **Row action buttons are `div`s and `span`s.** The switcher's pencil, trash and chevrons have `:focus-visible` rules (`styles.css:1726-1745`) but no `tabindex`, so the rules can never apply and the buttons are unreachable by keyboard except through the dedicated shortcuts. Rulebook rule 8 asks for real `<button>` elements for bare-icon row actions. The same is true of the status bar item.
- **Bare backing with no named groups** leaves rows with no card at all (the card classes are only added when a named group exists), so on Bare they are plain text over the editor.

### Sidebar

- **Collapse state resets on every restart**, and the default is inverted for workspaces: everything known at open time is added to a "collapsed" set, so workspaces created later start expanded. An "expanded" set would be consistent.
- **The file list of the active workspace is stale.** It is read from the last saved layout and the sidebar is not re-rendered when auto-save runs, so tabs opened or closed since the last switch do not show.
- **Hidden action buttons still take up room (rulebook, section 5).** `.wn-sidebar-item-actions` is `opacity: 0` in flow (`styles.css:1425-1432`), so two buttons' width is reserved on every row and names truncate earlier than they need to. The rule asks for revealed actions that neither reserve width at rest nor enter flow on reveal (the TMS overlay arrangement).
- All files get the `file-text` icon regardless of type; only `.md` is stripped from names.

### Edit modals

- Enter saves from anywhere in the modal, including when focus is on Cancel or Clear All (`workspace-modal.ts:391`).
- The Bold and Italic toggles are identified by a "B" and an "I" placed after each toggle. Two labelled rows, or two real toggle buttons, would read more plainly.
- The icon grid is a fixed list of about 140 names with no search. `bookmark` appears twice (`:56`, `:70`). A few names may not exist in the Lucide set Obsidian ships and would render as blank cells: `tree`, `toggles`, `grid`, `home` are the ones to look at. [LIVE?]
- Group is two controls, a dropdown and an "or new..." text field, with the text field silently winning (3.14).

### Settings tab

- Sections snap shut on rebuild (3.3). **(rulebook, section 4)**
- **Standard block placement (rulebook, section 4).** The rule puts the debug toggle and reset-to-defaults at the top of the tab; here they are in "Maintenance", the last section, collapsed.
- The API token is shown inside the description sentence with no copy button.
- Pinned-view rows list raw view-type ids (`workspace-navigator-view`, `backlink`), sorted alphabetically.
- The two layout-memory descriptions promise more than the code delivers (4.5).

### Confirmations, notices, hints

- The confirm modal puts focus on the red button (`confirm-modal.ts:70`), so Enter immediately after opening it deletes. Focus on Cancel is the usual convention for destructive dialogs.
- Every switch raises a success notice; Shift+Enter raises two ("Saved", then "Switched").
- **Notices (rulebook, section 6):** the glyph-prefix `notify.ts` is the form the rulebook now calls non-compliant, to migrate when next touched. **Hints (rulebook, section 6):** all hover hints are `aria-label`s, which Obsidian renders as its default tooltip; the kit's styled hint box is not adopted. **Icons (rulebook, section 8):** in-surface icons are all Lucide; the standard is Nerd Font glyphs with text fallbacks. None of these three is new, and the section 12 ledger entry saying "nothing from the ledger remains open" predates the rule changes that created them.

## 7. Suggested order, if you act on this

1. **Small, self-contained fixes** (each a few lines, no design decision): 2.1, 2.2, 2.3, 2.4, 2.5, 2.9, 2.10, 3.1, 3.3. These remove every path I found that can lose or corrupt a saved layout or leave ghost data.
2. **Decisions only you can make:** whether `navigationLayouts` goes (4.5); what "Save workspace" on a non-active row should mean (2.7); whether file-tree edits to the active workspace should act on the live layout or be disabled (2.6); whether search comes back or is deleted (3.8); where the gear goes (section 6).
3. **One switch function and one refresh function** (4.4, 4.6). Mechanical, and it closes 3.2, 3.10, 3.11 and the notice inconsistencies.
4. **Cleanup pass** (section 5): dead code, dead CSS, log-line stringify, the file index.
5. **The larger restructure** (4.1, 4.2, 4.3), only if the earlier steps leave you wanting it. It is the difference between about 3,300 lines of view code and perhaps half that, and it is the only step with real regression risk.

## 8. What this review did not cover

- Nothing was seen running. Every [LIVE?] item needs a check in Obsidian, and the test vault for the CDP suite has to be recloned first.
- `scripts/` (the CDP verification suites) and `docs/` were not audited beyond one stale line.
- Mobile was not considered beyond noting that `isDesktopOnly` is `false` while the switcher's drag-and-drop is mouse-only.
- The compiled `main.js` was not compared against the source.

## Provenance

Written in the session named `obsidian-workspace-navigator-review` on 2026-11-23, against branch `style/switcher-plate` at `5c5af1a`. The working notes behind each finding exist only in that session's transcript.
