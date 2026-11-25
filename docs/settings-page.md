# Settings page

The settings tab is drawn in the tile grammar of the UI rulebook ([[ui-rulebook]], rule 4, "The settings look"). It was rebuilt on 2026-11-25 from a mock the user answered question by question on 2026-11-23 and 2026-11-24.

## Where the code is

- `src/settingsControls.ts` and `src/icon.ts` are the kit seed from `obsidian-ui-kit-demo` (commit `10672f3`, cut from TMS `3988ff5`), copied with the `ukd-` prefix changed to `wn-` and nothing else. Do not edit them here; a fix belongs in the seed and is copied back.
- The seed's styles are the block at the end of `styles.css` that starts "Settings seed". The block after it, "Settings extras", holds what this plugin adds: the styled dropdown, the pinned-view rows, button rows, the API token, the red edge on a faulty field, and the stacking of the danger rows.
- `src/settings.ts` holds the page itself, plus `stSelect` (a styled native dropdown, which the seed lacks).

## Decisions, all the user's

- Six folding sections: Saving and layout, Workspaces, Pinned sidebar views, Appearance, Import and backup, Local API. The last two start folded. The old Maintenance section is gone; its contents moved to the Danger rows at the bottom, which never fold.
- A folded header shows a summary computed from the settings, re-run after every change. Fold state is kept in local storage under `workspace-navigator-settings-folds`, so it is per vault and per device and is not synced.
- A setting that depends on a switch sits in the same tile, flush under it, and dims in place when the switch is off. No bar and no indent: the user rejected both on 2026-11-24. It never hides, so the page keeps its shape.
- Pinned views are rows inside one card (view, side, remove), with the add row inside the card. A pin has two fields and no name, so it does not get a card of its own.
- Default group and a pin's view are native dropdowns because their lists are open-ended. Sort order, a pin's side and the switcher backing are segmented pickers.
- Style Settings is one full-width tile that closes Appearance. The Icons tile, a single switch, sits just before it.
- The extra destructive actions (Reset all workspace styles, Delete all workspaces) are their own red-edged rows directly above the strip that debug logging and Reset to defaults share. Import and overwrite stays beside Import, outlined in red.
- Each confirm names what is lost with counts read when the dialog opens. Delete all workspaces keeps its typed confirm.
- The API port is the one field that can turn red: a value outside 1024 to 65535 used to be ignored silently, and now the field says so and names the port still in use. An empty backup folder and a pin with no view are allowed states and stay muted.
- The search box setting (`showSearchBox`) existed with no control; it now has a switch.
- With "Nerd Font glyphs" off, the notice icons, the sidebar gear and the icons on this page are drawn with Obsidian's own icons through `setIcon`, and with a text marker only if no icon name resolves (user ruling 2026-11-24). Before this they fell back to text.

## Things that will bite

- The settings tab class must not have a member named `icon`. Obsidian 1.15.1 reads it at registration and silently drops the tab.
- The page container carries `wn-set`, not `wn-root`. The seed defines its own `--wn-space-*` and `--wn-font-*` tokens on `.wn-set` with values that differ from the ones on `.wn-root`; putting both classes on one element would mix the two sets.
- `main` and `style/switcher-plate` have different settings. `main` has `transparentModal` and `showStyleSettingsInModal`; the switcher branch replaced them with `switcherBacking`. The page on each branch has to carry a control for exactly the settings that branch has. The first cut of this page, written against the switcher branch, dropped both `main`-only switches without any error; it was caught by listing the settings interface against the controls.
- Controls update in place. `display()` runs again only after Reset to defaults and Delete all workspaces.

## Verification

Type check and production build pass. Every key of the settings interface was checked to have a control, on both branches. No raw private-use glyph bytes in the sources or the bundle, and the CRLF files kept their line endings.

Not verified by the author: the page has not been seen running. This project may not launch Obsidian, and its own debug profile was removed on 2026-11-17, so the live check in Vault-Test is the user's.

Built in the session of 2026-11-23 to 2026-11-25 on branch `feat/settings-tiles`.
