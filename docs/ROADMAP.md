# Workspace Navigator - Roadmap

**Current Version:** v2.26.0
**Last Updated:** 2026-11-19

---

## Primary Surfaces

The plugin is intentionally driven by **two** surfaces only:

1. **Sidebar view** — the tree of groups → workspaces → files (primary).
2. **Status-bar widget** — click to open the grouped switcher modal.

The separate "Manage Workspaces" editor modal is **slated for removal** (see Planned) — its functionality is covered by the sidebar.

---

## Implemented Features

### Core Functionality
- [x] Navigation layout memory per workspace (folder expansion states)
- [x] Alphabetical/numeric workspace sorting (memoized)
- [x] Manual sort order with drag-drop
- [x] Status bar indicator with workspace name
- [x] Fuzzy search switcher modal (opened from the status bar)
- [x] Workspace renaming (inline or hover button)
- [x] Workspace deletion (trash icon / context menu)
- [x] Workspace duplication
- [x] Create new workspace
- [x] Save shortcuts (Shift+Enter, Alt+Enter, Shift+Click)
- [x] Active workspace indicator
- [x] Auto-save on workspace switch
- [x] Auto-save on layout change
- [x] Import from core Workspaces plugin
- [x] Debug mode (gated logging + debug-only commands)

### Groups & Organization
- [x] Workspace groups (categorization)
- [x] Group drag-drop reordering
- [x] "No Group" section reorderable
- [x] Collapsible groups (incremental re-render on toggle)
- [x] Robust group lifecycle (rename/delete maintain order + styling; orphan pruning on load)

### Styling
- [x] Workspace icons (Lucide icon picker)
- [x] Workspace colors
- [x] Workspace text formatting (bold, italic)
- [x] Group icons and colors
- [x] Theme-proof layout (fixed px units)

### UI Options
- [x] Transparent modal option
- [x] Configurable keyboard shortcuts display
- [x] Configurable style controls visibility

---

## Planned

### Done this round (v2.17 work)
- [x] **Last-workspace toggle** — "Switch to last workspace" command that bounces between the two most-recently-active workspaces. (Bind a hotkey in Settings → Hotkeys.)
- [x] **Removed the "Manage Workspaces" editor modal** — consolidated to the sidebar + status-bar switcher; `workspace-editor.ts` and its CSS deleted.
- [x] **Updated shipped defaults** — auto-save on switch **on**, auto-save on layout change **on**, manual sort order **on**, transparent modal **on**, show keyboard shortcuts **off**.

### Deferred
- [ ] **Sidebar filter box** — type-to-filter the workspace tree. Deferred; not clearly useful yet.

### Future
- [ ] **Pinned sidebar views (a pane in every workspace)** (added 2026-11-19, user ruling relayed from the TMS session: "this feels like a feature for workspace navigator not for us. Here it becomes a one-off thing. There it can be used against multiple different things?"): a list of view types the user pins, each with a side (left or right); when a workspace loads without a pinned view, add it. First concrete need: the TMS pane (`tms-period-view`) in the right sidebar of all 17 main-vault workspaces, 16 of which lack it. Design notes at filing time:
  - Self-healing on load covers workspaces created later; a one-time pass over all workspaces (switch through each, or the HTTP API /switch loop) seeds the existing ones. Offline data.json editing rejected: active-workspace overwrite ~2s after start, whole-file clobber while running, navigationLayouts sidebar-state coupling.
  - Implementation hook is my own load path (after changeLayout, inside the isLoadingWorkspace window, so no event-timing dance is needed in-plugin), then let the normal auto-save persist it.
  - TMS facts to rely on: view type `tms-period-view`; a leaf with state `{kind:"daily", follow:true}` or no state opens on today and follows; plugin id `obsidian-tms-plugin`, deployed in main vault at their `11cc44e`. TMS offered a command/public leaf-creation method if wanted.
  - Open UX choices (user to rule): arrive as background tab with sidebar open/closed state untouched, or open the sidebar and foreground it (TMS recommended background); in the 7 workspaces whose right sidebar already has panes, add alongside (TMS recommendation) or leave alone. Also: pin list UI in settings (view-type string + side) vs starting hardcoded-simple.
  - Settings shape will be a new nested structure: deep-clone defaults first (standing settings-aliasing hazard).
  - STATUS 2026-11-19: IMPLEMENTED, uncommitted, build passing, not yet run in Obsidian. User ruled: background tab, add alongside existing panes, build now. Shape: `pinnedViews: {viewType, side}[]` setting (default empty, rows UI in Settings > Workspaces), ensure-on-load hook in afterWorkspaceLoad with explicit persist, startup ensure in onLayoutReady riding normal auto-save, and the "Add pinned views to every workspace" command (visits all workspaces with a settle delay, restores the original workspace, MRU timestamps and the last-workspace toggle). loadSettings now deep-clones DEFAULT_SETTINGS (the aliasing hazard fix). Not yet done: live verification, the user adding the tms-period-view pin, the seeding run, release/deploy.
- [ ] **Create new workspaces empty** (added 2026-10-19): today a newly created workspace captures the currently open tabs as its layout, which is almost never what a "new" workspace means. Change: create with an empty layout (the single empty tab Obsidian shows in a fresh window; the tabs-creation-in-empty-layouts primitive from v2.22 already handles this shape). Possibly behind a setting ("New workspaces start empty", default on), though it may be right unconditionally. Companion optional piece: after creation, offer to switch to the new workspace, likely a small modal or prompt ("Switch to <name> now?") rather than switching silently, since auto-switch was explicitly rejected in the folder-context proposal below. Not started; roadmapped only, per the user 2026-10-19.
- [ ] **Nested groups** (added 2026-11-03, speculative; BUILT 2026-12-03 on branch `feat/found-groups` as groups found from folders, one sublevel, unmerged; see `docs/found-groups.md`. The user amended the "seeding source, not a live source" stance below for this: folders are the live source while the switch is on): the user's real sidebar already encodes a hierarchy in group names ("Personal", "Personal - Family", "Personal - Finances"): the prefix is a parent group that does not exist as an object. Idea: one level of real nesting (group > subgroup > workspace). Design questions sketched at filing time, not resolved:
  - *Depth*: cap at one sublevel. Arbitrary depth multiplies the cost in the switcher header cards, the drag-drop reparenting targets, and the manual-order arrays for little gain over what the screenshot shows.
  - *Data model*: everything group-related today is keyed by flat group NAME (groupIcons/Colors/Bold/Italic, collapsedGroups, groupOrder, workspace.group). Option (a) path-style names ("Personal/Finances"): near-zero migration, name-keyed maps keep working, rename must cascade to children. Option (b) first-class group records with parent ids: cleaner but migrates every name-keyed map; only worth it if groups grow more properties anyway.
  - *Cheapest possible version*: display-only nesting that recognizes the "Parent - Child" naming convention already in use and renders child groups indented under a synthesized parent header. No storage change at all, reversible, and it validates the UX before any migration. Strong candidate for step 1.
  - *Directory tie-in*: the user mostly aligns groups with directory structure. Keep the filesystem as a SEEDING source, not a live source of truth (same stance as create-from-folder below): e.g. create-group-from-folder could offer "with subgroups from subfolders", or a group could carry an optional linked-folder property that later features (file pinning, reveal) consult. Live mirroring of the directory tree is Scoped Spaces territory (see spaces-assessment) and should not be rebuilt here.
  - *Hazard*: any new nested structure in settings/storage hits the standing shallow-merge settings-aliasing hazard; deep-clone defaults first.
- [ ] **Create workspace/group from a folder** — right-click a directory in the file explorer and create a group, a workspace, or both, named for that folder. NOT a scope or lock (that's Scoped Spaces): the folder only seeds the name and optionally a first note; files are opened manually afterward. Feasibility study done 2026-08-18 (vault: `300 Technological/70 Projects/Workspace Navigator Folder Context Menu Feasibility.md`), verdict feasible S/M; the primitives it needs (`moveWorkspaceToGroup`, tabs-creation in empty layouts, the `file-menu` hook already firing for folders) all exist as of v2.22. Proposed UX: folder context submenu with create-workspace / create-group / create-both, no auto-switch. Remaining design bits: name-collision counter (reuse existing pattern), optional folder-note seeding.
- [ ] **Per-workspace theming hook** — set a `data-workspace-name` (and, later, `data-space`) attribute on `<body>` so the whole UI can be tinted per workspace/client via CSS. Parked for later, alongside Scoped Spaces.
- [ ] **File pinned to a workspace ("this file always opens in workspace XYZ")** — a per-file binding so opening a bound note switches to its designated workspace first. Added 2026-08-27; challenges foreseen and deliberately deferred until pickup, sketched here so the thinking isn't lost:
  - *Interception point*: Obsidian has no "before file open" hook; the realistic option is reacting on `file-open` (switch after the fact, then re-reveal the note in the target workspace), which must not loop: the reveal-triggered open of the same file has to be recognized and ignored.
  - *When it should NOT fire*: quick-peek flows (hover preview, search result glance, backlink click?) would make an always-switch aggressive. Likely needs a bypass (modifier-click or a per-binding "only via quick switcher / explorer" scope), or an opt-in prompt-once behavior.
  - *Binding storage and UX*: per-file map in plugin data (`path -> workspace`), set via file context menu ("Always open in workspace..."), cleared the same way; rename/move tracking via the vault rename event.
  - *Interaction with reveal_note / MRU*: a binding should outrank MRU in the reveal policy; the API response should say the binding decided.
  - *Relation to Scoped Spaces*: a binding is a per-file version of what Spaces does per-subtree; if Spaces lands, bindings may become derived defaults rather than a separate map.

---

## Parked / Future

- **Scoped Spaces** — the big evolution: multiple clients in a single vault, with the file explorer **and** the workspace list scoped to one client's subtree at a time (optionally with a per-space accent). Deep-dive assessment written 2026-08-28: see `docs/spaces-assessment.md` (inventory of the two branches — note the tip is `bugfix/space-improvements`, not the feature branch — the superset architecture, the do-not-fork recommendation with a `spacesEnabled` gate instead, the re-founding plan, and which roadmap items become Spaces-aware). Re-found cleanly on current `main`; the branches are reference only.

---

## Won't Do (decided against)

- **Centered switcher modal** — the last-workspace toggle covers the actual need; no separate centered command-palette switcher.
- **Ribbon icon (show/hide)** — not wanted.
- **Pinned / favorite workspaces** — redundant; quick workspace access is already the whole point of the plugin.
- **Workspace templates** — not wanted (was an AI suggestion).
- **Unsaved-layout indicator** — with auto-save-on-switch and auto-save-on-layout-change both on (now the defaults), a workspace is effectively always saved (only a ~2s debounce window), so the indicator would never meaningfully show. It would only matter under a manual-save workflow, which isn't the intended use.
- **Workspace descriptions, recent-list panel, hover preview, file overrides with template variables** — previously floated, not planned.

---

## Completed Phases

### Phase 1 - Core Features (v1.x)
Delete, create, save shortcuts, active indicator.

### Phase 2 - Enhanced UX (v2.0-2.5)
Duplication, auto-save on layout change, import/export.

### Phase 3 - Organization (v2.6-2.10)
Groups, group styling, workspace styling, drag-drop reordering.

### Phase 4 - Polish (v2.11-2.12)
Fixed px layout, transparent modal, search box removal.

### Phase 5 - Audit & Hardening (v2.13-2.16)
Full multi-pass code review and cleanup, landed in tiers:
- **Safety:** fixed a `saveNavigationLayout` data-loss race, a stuck `isLoadingWorkspace` flag, and unmigrated workspace order on group rename/delete.
- **Cruft:** removed leftover debug instrumentation, deleted dead code (incl. the unused `debug-logger.ts`), gated debug commands behind debug mode, guarded auto-backup for mobile, synced version files.
- **Leaks & correctness:** listener leaks (editor refresh, tab indicators), the `\x00nogroup` sentinel bug, stale collapse-state, confirm-modal hardening, `defaultGroup` validation.
- **Structure:** moved sources into `src/`, consolidated docs, expanded `.gitignore`; `STYLE_MAPS`-driven group styling, memoized name sort, incremental sidebar render, and a typed surface over Obsidian's private chooser internals.

### Phase 6 - Surfaces & active marker (v2.17-2.18)
- **v2.17:** removed the Manage Workspaces editor modal (sidebar + status-bar switcher only); added the "Switch to last workspace" toggle; new shipped defaults.
- **v2.18:** status bar can show the active workspace's group (configurable); explicit active-workspace checkmark in the sidebar and switcher; configurable active-row highlight (accent bar + tinted fill) that no longer overrides custom name colors.

### Phase 7 - Theming & settings (v2.19)
- **Style Settings integration:** plugin-specific `--wn-*` CSS variables exposed via a `/* @settings */` block — active-highlight colors, tree guide-line color/visibility, row hover, badge colors, and sizing (density, font scale, bar width, checkmark size, corner radius). Defaults inherit the theme.
- **Style Settings shortcut:** an "Open Style Settings" button in the settings tab, plus toggleable palette buttons in the sidebar header and switcher (gated on Style Settings being installed).
- **Settings panel redesign:** six purpose-based collapsible sections with indented, conditionally-shown dependent options.

### Phase 8 - Switcher fixes (v2.20)
- **Empty-group heading no longer switches:** clicking an empty group's heading in the switcher now toggles it open/closed instead of attempting to load a nonexistent workspace.
- **Empty-group corners fixed:** an empty group (no workspaces) renders as a full standalone card with rounded bottom corners, matching collapsed groups.
- **Status-bar icon:** the status-bar widget now shows the active workspace's icon (falling back to its group's icon, then the default), colored to match.

### Phase 9 - File-op simplification & drag fixes (v2.21)
- **Context-menu simplification:** removed "Close in other workspaces" / "Close in all workspaces" (tab menu) and "Remove from other workspaces" (sidebar); removed the orphaned `removeFileFromAllWorkspaces`.
- **"Open in N other workspaces" submenu:** both context menus now list which other workspaces have the file open; clicking a name switches to it (new `switchToWorkspace()` honors auto-save-on-switch).
- **Drag-into-group fix:** new `moveWorkspaceToGroup()` maintains both groups' manual-order arrays, so a dropped workspace lands where expected instead of sorting to the bottom; all user-driven group moves converted. The expanded group body's indent padding now accepts drops.
- **Status-bar sync on create:** creating a workspace (sidebar or modal) updates the status bar immediately; the modal path also refreshes the sidebar.
- **Small fixes:** awaited `saveSettings()` in file drag-drop; sidebar file ops now refresh live tab badges.

### Phase 10 - Reliability & UI rulebook compliance (v2.22-2.24)
- **v2.22:** modal group-delete confirmation; file-op flaw fixes (dual leaf-shape matching, container pruning, root-leaf removal, tabs-creation for empty layouts, correct view types, honest Moved/Sent notices, persisted moves, active-workspace removal closes the live tab, vanished-file guards, one shared `sendFileToWorkspace()`).
- **v2.23:** unconditional delete confirmation (toggle removed); red danger CTA on the confirm modal; `notify()` wrapper for all notices (check/cross prefixes, errors linger 8s).
- **v2.24:** full rulebook migration (see `docs/rulebook-migration.md`): `wn-` class prefix (393 renames), `setIcon()` everywhere (no hand-rolled SVGs), hardcoded colors removed, `:focus-visible` on every interactive element + keyboard reveal of hover-only buttons, kit token scale on `.wn-root`, settings danger zone + reset-to-defaults, sidebar first-run empty state, deduped style-modal builders, legacy icon class removed, group-header styling moved from inline JS to CSS. The Style Settings block stays as a documented exception.
- **v2.25:** "Delete all workspaces" in the settings danger zone, guarded by the new typed-name confirmation modal (type DELETE; rulebook tier-2). Also ships the `.Workspace Navigator` display-name grouping prefix.
- **v2.25.1:** two bugs found by the CDP verification suite's first live runs: the auto-save debounce resurrecting deleted workspaces (name now re-resolved at fire time), and switcher heading clicks closing the modal (selection intercepted, toggles in place).

### Phase 11 - Automation surface (v2.26)
- **Local HTTP API:** loopback-only, token-authed, desktop-only, off by default (Settings > Local API, default port 27125): status, workspace listing with MRU order, workspace-for-note lookup, switch, and reveal.
- **Reveal-note policy:** MRU wins among multiple owning workspaces (alternatives reported); no switch when the current workspace contains the note; a workspace-less note opens in place and is reported.
- **MCP server:** `mcp/server.mjs`, zero-dependency stdio bridge exposing list_workspaces / current_workspace / workspace_for_note / switch_workspace / reveal_note.
- **Command:** "Switch to workspace containing current note" (palette + invokable by id for tooling).
- **MRU tracking:** workspaces stamp `lastUsedAt` on load.
- Verified end-to-end by the new `scripts/verify-api.mjs` (auth, endpoints, all three reveal policies, MCP stdio round-trips).

---

## Notes

- The two primary surfaces are the **sidebar** and the **status-bar switcher**; the standalone editor modal is on its way out (see Planned).
- The switcher's search box remains disabled by default (code retained behind the `showSearchBox` setting).
- Scoped Spaces work is parked on `feature/scoped-spaces-v2` (reference only — predates the restructure).
