# Groups found from folders

Asked for by the user on 2026-12-03, after the TMS plugin started finding its scopes from the vault's folders. He was already making a group per scope by hand and encoding a second level in group names ("Personal - Finances"), so this replaces that hand work and is also the "Nested groups" item from [[ROADMAP]].

## What it does

One switch in settings, "Find groups from folders", off by default.

- A folder at the top of the vault whose name starts with a number and a space ("100 Personal") is a group. A numbered folder directly inside one ("45 Journal") is a subgroup. Nothing deeper is found.
- The shown name is the folder's name without its number. Order is the folders' number order. Two siblings that would read the same without their numbers keep their full folder names.
- A found group with no workspace yet is one muted line marked "not created", in both the switcher and the sidebar: its header is the whole row. Choosing it creates an empty workspace named for the folder, puts it in that group, and switches to it. This is the only way a workspace gets created by this feature, and it only happens on a click or a key press.
- There is no automatic switching and no automatic placement by the notes a workspace has open. The user ruled both out.
- Found groups cannot be renamed, deleted or reordered: their folders decide. Their icon and colors can still be edited.

## One or the other: a fresh start

Turning the switch on is a fresh start (user ruling 2026-12-03, after seeing the first build in Vault-Main, where a name match had sorted his old workspaces into the folder groups: "I kind of envisioned... it would archive or completely set aside the old workspaces. And I'd be starting from a fresh point where essentially no workspaces existed"). The hand-made workspaces and groups are set aside whole, kept exactly as they are, and come back when the switch goes off. The workspaces made in folder mode are set aside in turn. Nothing is migrated in either direction.

A workspace belongs to folder mode when it carries `metadata.foundGroup` (a folder path, or `''` for "No Group"); one created or first saved while the switch is on gets it. `WorkspaceManager.getWorkspaceNames` returns only the current mode's workspaces, and that one filter is what sets the others aside everywhere (switcher, sidebar, commands, navigation). `getAllWorkspaceNames` returns both, for the things that must not be fooled by the filter: name collisions, the delete-all and import counts, the pinned-view visit, and the hand-made group list.

Two consequences:

- Workspace names are still one shared list. If a set-aside workspace is already called "Finances", the one created for the Finances folder is named "Personal - Finances", then numbered.
- The workspace that is active when the switch is flipped stays open and keeps saving as before; it is just not in the list until the switch goes back.

The first build matched a hand-made group's name against the folder names ("Personal - Finances" into Personal / Finances). That match is removed.

## What is saved

- `groupsFromFolders` (the switch) and `foldersLeftOut` (folder paths switched off in settings; a left-out top folder takes its subfolders with it).
- `metadata.foundGroup` on every workspace made in folder mode.
- Icon, colors, collapsed state and manual workspace order for a found group, in the same maps the hand-made groups use.

The found list itself is never saved. `findGroups` in `src/found-groups.ts` is a pure function, folders in, groups out, and `main.ts` runs it at load, when the layout is ready, when a folder in the top two levels is created, deleted or renamed, and when the settings change.

## How it fits the existing code

Every group-related map in storage is keyed by group name. A found group's key is `folder:` plus its folder path (`folder:100 Personal/45 Journal`), so it lives in those same maps without colliding with a hand-made name, and the rest of the plugin passes the key around as "the group name" without knowing the difference. Three things follow:

- Anything that shows a group to the user must go through `getGroupLabel` (the short name) or `getGroupFullLabel` ("Personal / Journal", for menus and notices where nesting is not drawn). Printing the key shows `folder:...`.
- `pruneOrphanedGroupData` skips `folder:` keys and judges the rest against the hand-made groups only. Before this it would have deleted a found group's styling at every load while the switch was off, and the hand-made styling while it was on.
- The settings page's default-group guard reads the hand-made groups (`getHandMadeGroups`), not `getGroups`. Otherwise turning the switch on would have reset the saved default group to none.

A folder rename in the top two levels carries the saved paths over (`renameFoundPath`, and the left-out list), whether or not the switch is on.

The default group for new workspaces is not used while the switch is on; the manager ignores a move into a group that is not a found one.

## Decisions

- **One line per empty group.** The first cut drew a header and, under it, a "not created" row with the same name. Seen live with 29 found groups it doubled the list, so the header became the row. In the sidebar a click on such a header creates the workspace where it would otherwise fold the group; the chevron still folds.
- **Subgroups live inside their group** (user ruling 2026-12-03; the first build drew each subgroup as its own card after the parent, which read as a row of separate groups). In the switcher a top-level folder is one card: its own workspaces, then each subgroup that has workspaces as a heading with its rows, with no gaps. The sidebar uses the same order under the parent. A collapsed group hides its subgroups. Mock: https://claude.ai/artifact/EdGuC8LhqvF3L9ojAwqFHm
- **Not-created subgroups are folded** into one line, "N more not created: A, B, C, ...", when a group has two or more (user ruling 2026-12-03). A click opens them for as long as the switcher or sidebar stays open; it is not saved. Typing in the switcher's search shows them individually so they can still be found.
- **The local API reports labels**, not keys: `group` and `groups` in `GET /workspaces` are the full labels.
- **This makes folders a live source for groups.** The roadmap had said folders should only seed groups, to stay clear of Scoped Spaces. The user amended that on 2026-12-03: Scoped Spaces has no near plans and can be adjusted when its time comes.
- **Integration with TMS is out of scope.** TMS places a note by its path on its own; the two plugins do not talk to each other.

## Known limits

- The manual order of ungrouped workspaces is shared between the two modes, so reordering "No Group" with the switch on also changes it for the hand-made mode.
- A found group's row in the switcher appears without its parent's header when a search filters the parent's rows out.
- The TMS rule has one named exception (the folder holding its period notes counts as a scope without a number). Nothing like it exists here.
- The rule was written from the TMS session's description of its rule, not from its code. If the two should match exactly, compare against `src/core/foundScopes.ts` in the TMS repo.

## Verification

- `findGroups` was run against a small folder set in node on 2026-12-03 (order, labels, colliding names, left-out folders).
- The plugin builds and type-checks.
- Checked live in Vault-Test over the debug port on 2026-12-03 (dark theme, 29 found groups): with the switch on, the switcher and the sidebar list every found group in folder order with subgroups one step in, empty ones muted and marked "not created", no "add group" button, no horizontal overflow. Choosing the Journal line in the switcher created an empty workspace "Journal" in Personal / Journal, switched to it, showed the notice, and the status bar read "Personal / Journal › Journal". The test workspace was then deleted and the switch put back off.
- Not seen running: the settings tile and its folder switches, a folder rename carrying saved data over, moving a workspace between found groups by drag or menu, the light theme, and the keyboard path in the switcher. The user has not yet looked at it.
- One thing to know: in Vault-Test the TMS plugin fills an empty tab with its period view, so a new workspace's one empty tab did not stay empty there on the first run.

- Second build, checked live in Vault-Test on 2026-12-03 with the port held exclusively: with the switch on the four hand-made workspaces left the list and stayed in storage; the switcher drew one card per top-level folder with the folded line inside it and no horizontal overflow; opening a folded line listed its subgroups in place with the switcher still open; typing "clie" found the folded-away Clients; choosing Journal created "Journal" with `foundGroup` set and it was the only workspace listed; the sidebar matched. Afterwards the test workspace was deleted, the switch put back off, and all four hand-made workspaces and both groups were back as before.
- Still not seen running in the second build: turning the switch on from the settings page itself (the check set it in memory), and a name collision with a set-aside workspace.

## Provenance

Project `obsidian-workspace-navigator`, branch `feat/found-groups`, session of 2026-12-03 (the same session that built the settings page; see [[settings-page]]).
