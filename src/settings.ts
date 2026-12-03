// ═══════════════════════════════════════════════════════════════════════════════
// SETTINGS CONFIGURATION
// ═══════════════════════════════════════════════════════════════════════════════

import { App, PluginSettingTab } from 'obsidian';
import { notify } from './notify';
import WorkspaceNavigator from './main';
import { findGroups } from './found-groups';
import { createConfirmationDialog, createTypedConfirmationDialog } from './confirm-modal';
import { IconDef, drawIcon } from './icon';
import { StSection, stDanger, stDependents, stField, stGhost, stGrid, stIconButton, stLive, stSection, stSegmented, stSwitchLabeled, stText } from './settingsControls';

// ───────────────────────────────────────────────────────────────────────────────
// Settings Interface
// ───────────────────────────────────────────────────────────────────────────────

/** A view the user wants present in every workspace's sidebar. */
export interface PinnedView {
	viewType: string;
	side:     'left' | 'right';
}

export interface WorkspaceNavigatorSettings {
	// Navigation layout memory behavior
	rememberNavigationLayout:        boolean;
	maintainLayoutAcrossWorkspaces:  boolean;

	// Views added to any workspace that loads without them
	pinnedViews:                     PinnedView[];

	// UI preferences
	showStatusBar:                   boolean;
	nerdFontIcons:                   boolean;
	showGroupInStatusBar:            boolean;
	highlightActiveWorkspace:        boolean;
	showStyleSettingsInSidebar:      boolean;
	showStyleSettingsInModal:        boolean;
	showInstructions:                boolean;
	showSearchBox:                   boolean;
	transparentModal:                boolean;

	// Workspace management
	defaultGroup:                    string;
	// Groups found from the vault's numbered folders (see found-groups.ts)
	groupsFromFolders:               boolean;
	foldersLeftOut:                  string[];

	// Auto-save options
	autoSaveOnSwitch:                boolean;
	autoSaveOnLayoutChange:          boolean;

	// Sorting preferences
	manualSortOrder:                 boolean;

	// Backup settings
	autoBackupEnabled:               boolean;
	autoBackupPath:                  string;

	// Local HTTP API (desktop only; consumed by the bundled MCP server)
	apiEnabled:                      boolean;
	apiPort:                         number;
	apiToken:                        string;

	// Debug mode
	debugMode:                       boolean;
}

export const DEFAULT_SETTINGS: WorkspaceNavigatorSettings = {
	rememberNavigationLayout:        true,
	maintainLayoutAcrossWorkspaces:  false,
	pinnedViews:                     [],
	showStatusBar:                   true,
	nerdFontIcons:                   true,
	showGroupInStatusBar:            true,
	highlightActiveWorkspace:        true,
	showStyleSettingsInSidebar:      true,
	showStyleSettingsInModal:        true,
	showInstructions:                false,
	showSearchBox:                   false,
	transparentModal:                true,
	defaultGroup:                    '',
	groupsFromFolders:               false,
	foldersLeftOut:                  [],
	autoSaveOnSwitch:                true,
	autoSaveOnLayoutChange:          true,
	manualSortOrder:                 true,
	autoBackupEnabled:               false,
	autoBackupPath:                  '',
	apiEnabled:                      false,
	apiPort:                         27125,
	apiToken:                        '',
	debugMode:                       false,
};

// ───────────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────────

/** Random bearer token for the local API (crypto-strength, URL-safe). */
function generateToken(): string {
	const bytes = new Uint8Array(24);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ───────────────────────────────────────────────────────────────────────────────
// Settings Tab
//
// The tile grammar (UI rulebook rule 4, "The settings look"). The controls are
// the kit seed in ./settingsControls and ./icon, copied with only the prefix
// changed; what this plugin adds on top (a styled dropdown, the pinned-view
// rows, plain buttons) is in this file and in the "settings extras" block of
// styles.css.
//
// Every control updates in place. display() runs again only after an action
// that replaces the settings wholesale (Reset to defaults, Delete all).
//
// Obsidian 1.15.1 reads a member named `icon` on a settings tab at
// registration and silently drops the tab, so this class must never have one.
// ───────────────────────────────────────────────────────────────────────────────

/** Icons this page draws: glyph, Obsidian's own icon when the switch is off, then text. */
const SET_ICONS = {
	chevron: { glyph: '\uf054', lucide: ['chevron-right'], text: '\u203a' },
	add:     { glyph: '\uf067', lucide: ['plus'], text: '+' },
	remove:  { glyph: '\uf00d', lucide: ['x'], text: '\u00d7' },
} as const satisfies Record<string, IconDef>;

/** Where the open and folded sections are remembered, per vault and device. */
const FOLD_KEY = 'workspace-navigator-settings-folds';

const PORT_MIN = 1024;
const PORT_MAX = 65535;

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A styled native dropdown, for a choice whose list is open-ended. */
function stSelect(options: Array<[string, string]>, value: string, label: string, onChange: (v: string) => void): HTMLSelectElement {
	const sel = createEl('select', { cls: 'dropdown wn-set-select', attr: { 'aria-label': label } });
	for (const [v, text] of options) sel.createEl('option', { text, attr: { value: v } });
	sel.value = value;
	sel.addEventListener('change', () => onChange(sel.value));
	return sel;
}

export class WorkspaceNavigatorSettingTab extends PluginSettingTab {
	plugin: WorkspaceNavigator;
	/** Open or folded, by section key. Absent means the section's default. */
	private folds: Record<string, boolean> = {};

	constructor(app: App, plugin: WorkspaceNavigator) {
		super(app, plugin);
		this.plugin = plugin;
		const saved = this.app.loadLocalStorage(FOLD_KEY);
		if (saved && typeof saved === 'object') this.folds = saved as Record<string, boolean>;
	}

	display(): void {
		const { containerEl } = this;
		const plugin = this.plugin;
		const s = plugin.settings;
		const manager = plugin.getWorkspaceManager();

		containerEl.empty();
		containerEl.removeClass('wn-root');
		containerEl.addClass('wn-set');

		// Icons are redrawn in place when the Nerd Font switch changes.
		const redraws: Array<() => void> = [];
		const draw = (def: IconDef) => (el: HTMLElement): void => {
			const once = () => { if (el.isConnected) drawIcon(el, def, plugin.settings.nerdFontIcons); };
			redraws.push(once);
			drawIcon(el, def, plugin.settings.nerdFontIcons);
		};

		const sections: StSection[] = [];
		/** Persist, then recompute every folded header's summary from the settings. */
		const save = async (): Promise<void> => {
			await plugin.saveSettings();
			for (const sec of sections) sec.refresh();
		};
		const section = (key: string, title: string, openByDefault: boolean, summary: () => string): HTMLElement => {
			const sec = stSection(containerEl, title, {
				open:    this.folds[key] ?? openByDefault,
				summary,
				chevron: draw(SET_ICONS.chevron),
				onToggle: (open) => {
					this.folds[key] = open;
					this.app.saveLocalStorage(FOLD_KEY, this.folds);
				},
			});
			sections.push(sec);
			return sec.body;
		};
		const onOff = (v: boolean): string => (v ? 'on' : 'off');

		// ── Saving and layout ────────────────────────────────────────────
		const saving = stGrid(section('saving', 'Saving and layout', true, () => {
			const layout = s.rememberNavigationLayout ? 'layout per workspace' : 'layout carries over';
			const auto = s.autoSaveOnSwitch && s.autoSaveOnLayoutChange ? 'on'
				: s.autoSaveOnSwitch ? 'on switch'
				: s.autoSaveOnLayoutChange ? 'on layout change'
				: 'off';
			return `${layout}, auto-save ${auto}`;
		}));

		const maintain = stSwitchLabeled('Maintain layout across workspaces', s.maintainLayoutAcrossWorkspaces, async (v) => {
			s.maintainLayoutAcrossWorkspaces = v;
			await save();
		}, 'Keep the current navigation layout when switching, instead of loading each workspace\'s saved layout.');
		const remember = stSwitchLabeled('Remember navigation layout per workspace', s.rememberNavigationLayout, async (v) => {
			s.rememberNavigationLayout = v;
			stDependents([maintain], v);
			await save();
		}, 'Each workspace remembers its own navigation panel state (sidebar, active tab, folder expansion). When off, navigation state carries over from the previous workspace.');
		stDependents([maintain], s.rememberNavigationLayout);
		stField(saving, 'Navigation layout', [remember, maintain]);

		stField(saving, 'Auto-save', [
			stSwitchLabeled('Auto-save on workspace switch', s.autoSaveOnSwitch, async (v) => {
				s.autoSaveOnSwitch = v;
				await save();
			}, 'Automatically save the current workspace layout before switching to another.'),
			stSwitchLabeled('Auto-save on layout change', s.autoSaveOnLayoutChange, async (v) => {
				s.autoSaveOnLayoutChange = v;
				await save();
			}, 'Automatically save when the layout changes (panels, panes, folders). Can result in frequent saves.'),
		]);

		// ── Workspaces ───────────────────────────────────────────────────
		const workspaces = stGrid(section('workspaces', 'Workspaces', true, () =>
			(s.groupsFromFolders ? 'groups from folders, ' : '') + `${s.manualSortOrder ? 'manual' : 'alphabetical'} order` + (!s.groupsFromFolders && s.defaultGroup ? `, new ones go to ${s.defaultGroup}` : '')));

		stField(workspaces, 'Sort order',
			stSegmented<'manual' | 'alpha'>([['manual', 'Manual'], ['alpha', 'Alphabetical']], s.manualSortOrder ? 'manual' : 'alpha', async (v) => {
				s.manualSortOrder = v === 'manual';
				await save();
			}),
			{ desc: 'Manual: drag workspaces to reorder within groups. Alphabetical: A-Z, 0-9.' });

		// Hand-made groups only: the default group is not used while groups come from folders.
		const groups = manager.getHandMadeGroups();
		// If the saved default points at a group that no longer exists, reset
		// to (None) instead of silently assigning to a ghost group.
		if (s.defaultGroup && !groups.includes(s.defaultGroup)) {
			s.defaultGroup = '';
			void plugin.saveSettings();
		}
		const defaultGroupTile = stField(workspaces, 'Default group for new workspaces',
			stSelect([['', '(None)'], ...groups.map((g): [string, string] => [g, g])], s.defaultGroup, 'Default group for new workspaces', async (v) => {
				s.defaultGroup = v;
				await save();
			}),
			{ desc: 'Automatically assign new workspaces to this group. Not used while groups come from folders.' });

		// Groups found from folders: one switch, and under it the folders
		// found, each with its own "use this" switch. Nothing found is saved;
		// only the switch and the folders left out are.
		const applyFound = (): void => {
			plugin.refreshFoundGroups();
			plugin.refreshWorkspaceCommands();
			plugin.updateStatusBar();
			plugin.refreshSidebarView();
		};
		const folderList = createDiv({ cls: 'wn-set-item wn-set-folders' });
		const renderFolders = (): void => {
			folderList.empty();
			const all = findGroups(plugin.topFolders(), []);
			const out = new Set(s.foldersLeftOut);
			if (all.length === 0) {
				folderList.createEl('p', { cls: 'wn-set-desc', text: 'No numbered folders at the top of this vault.' });
				return;
			}
			folderList.createEl('p', { cls: 'wn-set-desc', text: 'Folders to use. A folder switched off, and everything in it, is left out of the list.' });
			// Drawn as it will read in the switcher and the sidebar: one card per
			// group, its subgroups inside it (user request 2026-12-03; the first
			// cut was one flat list of "Parent / Child" switches).
			const toggle = (g: { path: string; label: string }): HTMLElement => stSwitchLabeled(g.label, !out.has(g.path), async (v) => {
				s.foldersLeftOut = v ? s.foldersLeftOut.filter((p) => p !== g.path) : [...s.foldersLeftOut.filter((p) => p !== g.path), g.path];
				applyFound();
				await save();
				renderFolders();
			});
			const cards = folderList.createDiv({ cls: 'wn-set-fgroups' });
			for (const g of all) {
				if (g.parent) continue;
				const card = cards.createDiv({ cls: 'wn-set-fgroup' });
				const head = card.createDiv({ cls: 'wn-set-fgroup-head' });
				head.appendChild(toggle(g));
				const subs = all.filter((sub) => sub.parent === g.key);
				if (subs.length === 0) continue;
				const body = card.createDiv({ cls: 'wn-set-fgroup-subs' });
				for (const sub of subs) body.appendChild(toggle(sub));
				// A group switched off takes its subgroups with it: shown, dimmed, not usable.
				stDependents([body], !out.has(g.path));
			}
		};
		renderFolders();
		const fromFolders = stSwitchLabeled('Find groups from folders', s.groupsFromFolders, async (v) => {
			s.groupsFromFolders = v;
			stDependents([folderList], v);
			stDependents([defaultGroupTile], !v);
			applyFound();
			await save();
		}, 'A numbered folder at the top of the vault ("100 Personal") becomes a group, and a numbered folder directly inside it becomes a subgroup. This is a fresh start: your existing workspaces and groups are set aside, kept exactly as they are, and come back when this is off. A group with no workspace yet shows as not created, and one is made the first time you switch to it.');
		stDependents([folderList], s.groupsFromFolders);
		stDependents([defaultGroupTile], !s.groupsFromFolders);
		stField(workspaces, 'Groups', [fromFolders, folderList], { full: true });

		// ── Pinned sidebar views ─────────────────────────────────────────
		const pinsBody = section('pins', 'Pinned sidebar views', true, () =>
			s.pinnedViews.length === 0 ? 'none pinned' : `${s.pinnedViews.length} pinned`);

		// Pinnable view types: everything registered right now, minus the
		// file-content viewers (anything a file extension maps to is a tab for
		// opening files, not a sidebar pane) and Obsidian's own release-notes
		// view. A saved pin whose plugin is currently disabled stays listed so
		// it is not silently lost.
		const fileViewTypes = new Set<string>(
			Object.values((this.app as any).viewRegistry?.typeByExtension ?? {}) as string[]);
		fileViewTypes.add('release-notes');
		const pinnableTypes = Object.keys((this.app as any).viewRegistry?.viewByType ?? {})
			.filter(t => !fileViewTypes.has(t))
			.sort();

		// One card for the whole list: a pin has two fields and no name.
		const pinCard = pinsBody.createDiv({ cls: 'wn-set-card' });
		pinCard.createEl('p', {
			cls:  'wn-set-desc',
			text: 'Views added to any workspace that loads without them, as a background tab. Existing workspaces pick a pin up when next visited, or all at once via the "Add pinned views to every workspace" command.',
		});
		const pinRows = pinCard.createDiv({ cls: 'wn-set-rows wn-set-pins' });

		/** Redraw the rows. `focus` says which row's view picker takes focus afterwards (-1: the add row). */
		const renderPins = (focus?: number): void => {
			pinRows.empty();
			s.pinnedViews.forEach((pin, index) => {
				const row = pinRows.createDiv({ cls: 'wn-set-pin' });
				const state = stLive('');
				const say = (): void => {
					const missing = pin.viewType !== '' && !pinnableTypes.includes(pin.viewType);
					state.set(pin.viewType === '' ? 'not set' : missing ? 'not loaded' : '', missing ? 'warn' : false);
				};
				const options: Array<[string, string]> = [['', '(choose a view)'], ...pinnableTypes.map((t): [string, string] => [t, t])];
				if (pin.viewType && !pinnableTypes.includes(pin.viewType)) options.push([pin.viewType, pin.viewType]);
				const view = stSelect(options, pin.viewType, 'View', async (v) => {
					pin.viewType = v;
					say();
					await save();
				});
				view.addClass('is-mono');
				row.appendChild(view);
				row.appendChild(state.el);
				say();
				const side = stSegmented<PinnedView['side']>([['left', 'Left'], ['right', 'Right']], pin.side, async (v) => {
					pin.side = v;
					await save();
				});
				side.setAttribute('aria-label', 'Sidebar');
				row.appendChild(side);
				stIconButton(row, 'Remove this pinned view', async () => {
					s.pinnedViews.splice(index, 1);
					await save();
					renderPins(Math.min(index, s.pinnedViews.length - 1));
				}, draw(SET_ICONS.remove));
				if (focus === index) view.focus();
			});
			if (focus === -1) addPin.focus();
		};
		const addPin = stGhost(pinCard, 'add a pinned view', async () => {
			s.pinnedViews.push({ viewType: '', side: 'right' });
			await save();
			renderPins(s.pinnedViews.length - 1);
		}, { icon: draw(SET_ICONS.add) });
		renderPins();

		// ── Appearance ───────────────────────────────────────────────────
		const appearance = stGrid(section('appearance', 'Appearance', true, () =>
			`status bar ${onOff(s.showStatusBar)}, Nerd Font ${onOff(s.nerdFontIcons)}`));

		stField(appearance, 'Switcher and sidebar', [
			stSwitchLabeled('Highlight active workspace', s.highlightActiveWorkspace, async (v) => {
				s.highlightActiveWorkspace = v;
				await save();
				plugin.refreshSidebarView();
			}, 'Emphasize the current workspace in the sidebar and switcher with an accent bar and tinted background. Leaves your custom name colors untouched; the checkmark shows regardless.'),
			stSwitchLabeled('Transparent switcher modal', s.transparentModal, async (v) => {
				s.transparentModal = v;
				await save();
			}, 'Make the switcher modal transparent and borderless, showing workspace cards floating over the editor.'),
			stSwitchLabeled('Keyboard-shortcut hints in switcher', s.showInstructions, async (v) => {
				s.showInstructions = v;
				await save();
			}, 'Display keyboard shortcut hints at the bottom of the switcher modal.'),
			stSwitchLabeled('Show search box in switcher', s.showSearchBox, async (v) => {
				s.showSearchBox = v;
				await save();
			}, 'Show the search box at the top of the switcher.'),
		]);

		const statusGroup = stSwitchLabeled('Show group in status bar', s.showGroupInStatusBar, async (v) => {
			s.showGroupInStatusBar = v;
			await save();
			plugin.updateStatusBar();
		}, 'Also show the active workspace\'s group (e.g. "Group \u203a Workspace").');
		stDependents([statusGroup], s.showStatusBar);
		stField(appearance, 'Status bar', [
			stSwitchLabeled('Show status-bar indicator', s.showStatusBar, async (v) => {
				s.showStatusBar = v;
				stDependents([statusGroup], v);
				await save();
				plugin.updateStatusBar();
			}, 'Display the current workspace name in the status bar.'),
			statusGroup,
		]);

		stField(appearance, 'Icons',
			stSwitchLabeled('Nerd Font glyphs', s.nerdFontIcons, async (v) => {
				s.nerdFontIcons = v;
				await save();
				plugin.applyGlyphSetting();
				for (const redraw of redraws) redraw();
			}, 'Draw this plugin\'s notice icons, the sidebar\'s settings gear and the icons on this page as Nerd Font glyphs. Turn off to use Obsidian\'s built-in icons instead, if no Nerd Font is installed. Other icons are not affected.'));

		// Style Settings: one full-width tile that closes the section.
		const hasStyleSettings = plugin.isStyleSettingsEnabled();
		const styleRow = createDiv({ cls: 'wn-set-btnrow' });
		const styleBtn = styleRow.createEl('button', { cls: 'mod-cta', text: 'Open Style Settings', attr: { type: 'button' } });
		styleBtn.addEventListener('click', () => plugin.openStyleSettings());
		styleRow.createEl('p', {
			cls:  'wn-set-desc',
			text: hasStyleSettings
				? 'Theme the active highlight, guide lines, density, and sizing.'
				: 'Install the community plugin "Style Settings" to theme Workspace Navigator (active highlight, guide lines, density, sizing).',
		});
		const styleShortcut = stSwitchLabeled('Show shortcut button in sidebar', s.showStyleSettingsInSidebar, async (v) => {
			s.showStyleSettingsInSidebar = v;
			await save();
			plugin.refreshSidebarView();
		}, 'Add a button to the sidebar header that opens Style Settings.');
		const styleShortcutModal = stSwitchLabeled('Show shortcut button in switcher', s.showStyleSettingsInModal, async (v) => {
			s.showStyleSettingsInModal = v;
			await save();
		}, 'Add a button to the switcher modal that opens Style Settings.');
		stField(appearance, 'Style Settings', [styleRow, styleShortcut, styleShortcutModal], { full: true });
		if (!hasStyleSettings) {
			styleBtn.disabled = true;
			stDependents([styleShortcut, styleShortcutModal], false);
		}

		// ── Import and backup (starts folded) ────────────────────────────
		const importBackup = stGrid(section('import', 'Import and backup', false, () =>
			`import, backup ${onOff(s.autoBackupEnabled)}`));

		const reportImport = (result: { imported: string[]; skipped: string[] }): void => {
			if (result.imported.length > 0) {
				notify(`Imported ${plural(result.imported.length, 'workspace')}: ${result.imported.join(', ')}`, 'success');
			}
			if (result.skipped.length > 0) {
				notify(`Skipped ${plural(result.skipped.length, 'existing workspace')}`);
			}
			if (result.imported.length === 0 && result.skipped.length === 0) {
				notify('No workspaces to import');
			}
		};
		const importRow = createDiv({ cls: 'wn-set-btnrow' });
		importRow.createEl('button', { text: 'Import', attr: { type: 'button' } }).addEventListener('click', async () => {
			const result = await manager.importFromCorePlugin(false);
			await save();
			reportImport(result);
		});
		// The destructive variant stays beside the ordinary action, outlined in red.
		importRow.createEl('button', { cls: 'wn-set-btn-warn', text: 'Import and overwrite', attr: { type: 'button' } }).addEventListener('click', () => {
			const count = manager.getAllWorkspaceNames().length;
			createConfirmationDialog(this.app, {
				title: 'Overwrite all workspaces?',
				text:  `Delete all ${plural(count, 'existing workspace')} and replace them with the ones from the core plugin? This cannot be undone.`,
				cta:   'Delete and import',
				onAccept: async () => {
					const result = await manager.importFromCorePlugin(true);
					await save();
					reportImport({ imported: result.imported, skipped: [] });
				},
			});
		});
		stField(importBackup, 'Obsidian core Workspaces plugin', importRow, {
			desc: 'Import all workspaces from the built-in Workspaces plugin (.obsidian/workspaces.json). Import skips existing workspaces with the same name. Import and overwrite deletes all existing workspaces first.',
		});

		const backupPath = createDiv({ cls: 'wn-set-item' });
		const backupInput = stText(s.autoBackupPath, 'Enter absolute path...', async (v) => {
			s.autoBackupPath = v;
			await save();
		}, { mono: true });
		backupInput.setAttribute('aria-label', 'Backup folder');
		backupPath.appendChild(backupInput);
		backupPath.createEl('p', {
			cls:  'wn-set-desc',
			text: 'Backup folder. Absolute path where the backup file is saved (e.g. /home/user/backups or C:\\backups). Leave empty to use the vault root.',
		});
		stDependents([backupPath], s.autoBackupEnabled);
		stField(importBackup, 'Backup', [
			stSwitchLabeled('Auto-backup on save', s.autoBackupEnabled, async (v) => {
				s.autoBackupEnabled = v;
				stDependents([backupPath], v);
				await save();
			}, 'Automatically write a backup of all settings and workspaces when configuration changes. Desktop only.'),
			backupPath,
		]);

		// ── Local API (starts folded) ────────────────────────────────────
		const api = stGrid(section('api', 'Local API (automation)', false, () =>
			s.apiEnabled ? `on, port ${s.apiPort}` : 'off'));

		const tokenCode = createEl('code', { cls: 'wn-set-token' });
		const showToken = (): void => tokenCode.setText(s.apiToken || 'Generated when the API is first enabled.');
		showToken();

		// A port the API cannot use is the one real fault on this page: the
		// field turns red and says which port is still in use.
		const portLive = stLive('');
		const checkPort = (raw: string): number | null => {
			const text = raw.trim();
			const port = Number(text);
			const ok = /^\d+$/.test(text) && port >= PORT_MIN && port <= PORT_MAX;
			portInput.toggleClass('is-fault', !ok);
			portLive.set(ok ? 'valid port' : `must be ${PORT_MIN} to ${PORT_MAX}; still using ${s.apiPort}`, !ok);
			return ok ? port : null;
		};
		const portInput: HTMLInputElement = stText(String(s.apiPort), String(DEFAULT_SETTINGS.apiPort), async (v) => {
			const port = checkPort(v);
			if (port === null || port === s.apiPort) return;
			s.apiPort = port;
			await save();
			plugin.apiServer?.restart();
		}, { mono: true, onInput: (v) => { checkPort(v); } });
		portInput.setAttribute('inputmode', 'numeric');
		checkPort(portInput.value);

		const tokenRow = createDiv({ cls: 'wn-set-btnrow' });
		tokenRow.appendChild(tokenCode);
		tokenRow.createEl('button', { text: 'Regenerate', attr: { type: 'button' } }).addEventListener('click', async () => {
			s.apiToken = generateToken();
			await save();
			plugin.apiServer?.restart();
			showToken();
			notify('API token regenerated; update any configured clients', 'warn');
		});

		stField(api, 'HTTP API',
			stSwitchLabeled('Enable local HTTP API', s.apiEnabled, async (v) => {
				s.apiEnabled = v;
				if (v && !s.apiToken) s.apiToken = generateToken();
				stDependents([portTile, tokenTile], v);
				showToken();
				await save();
				plugin.apiServer?.restart();
			}, 'Loopback-only, token-authed API so external tooling (the bundled MCP server, scripts) can list, switch, and reveal workspaces. Desktop only.'));
		const portTile = stField(api, 'Port', [portInput, portLive.el], {
			desc: 'Loopback port for this vault\'s API. Each vault instance needs its own port.',
		});
		const tokenTile = stField(api, 'Token', tokenRow, {
			full: true,
			desc: 'Bearer token for API calls. After regenerating, update any configured clients.',
		});
		stDependents([portTile, tokenTile], s.apiEnabled);

		// ── Danger (always last, never folds) ────────────────────────────
		// The two data actions are their own red-edged rows directly above the
		// strip that debug logging and Reset to defaults share.
		const danger = stSection(containerEl, 'Danger').body;
		danger.addClass('wn-set-dangers');

		/** A danger row with a title in front of its description. */
		const dangerRow = (title: string, text: string, action: string, onClick: () => void): void => {
			const btn = stDanger(danger, text, action, onClick);
			const desc = btn.parentElement?.querySelector('p');
			if (desc) {
				desc.empty();
				desc.createEl('strong', { text: title });
				desc.createSpan({ text: ` ${text}` });
			}
		};

		dangerRow('Reset all workspace styles.', 'Clear all icons, colors, and formatting from all workspaces.', 'Reset styles', () => {
			const count = manager.getAllWorkspaceNames().length;
			createConfirmationDialog(this.app, {
				title: 'Reset all styles?',
				text:  `Remove the icons, colors and formatting from all ${plural(count, 'workspace')}? This cannot be undone.`,
				cta:   'Reset all',
				onAccept: async () => {
					manager.clearAllStyles();
					plugin.updateStatusBar();
					await save();
					notify('All workspace styles have been reset', 'success');
				},
			});
		});

		dangerRow('Delete all workspaces.', 'Remove every workspace and group. The plugin returns to a fresh, empty state. Settings are kept.', 'Delete all', () => {
			const count = manager.getAllWorkspaceNames().length;
			const groupCount = manager.getHandMadeGroups().length;
			createTypedConfirmationDialog(this.app, {
				title:        'Delete all workspaces?',
				text:         `Delete all ${plural(count, 'workspace')} and ${plural(groupCount, 'group')}, with their styles? This cannot be undone.`,
				requiredText: 'DELETE',
				cta:          'Delete all',
				onAccept: async () => {
					manager.resetAllWorkspaces();
					plugin.navigationLayouts.clear();
					// The default group no longer exists; mirror the ghost-group guard above.
					s.defaultGroup = '';
					await plugin.saveSettings();
					plugin.refreshWorkspaceCommands();
					plugin.updateStatusBar();
					plugin.refreshSidebarView();
					this.display();
					notify('All workspaces deleted', 'success');
				},
			});
		});

		// Debug logging and Reset share the slim strip at the very bottom.
		const strip = danger.createDiv({ cls: 'wn-set-danger' });
		strip.appendChild(stSwitchLabeled('Debug logging', s.debugMode, async (v) => {
			s.debugMode = v;
			await save();
			if (v) notify('Debug logging enabled. Open Developer Tools (Ctrl+Shift+I) to view logs.');
		}, 'Log folder expansion state and workspace operations to the console (open Developer Tools to view).'));
		strip.createEl('button', { cls: 'wn-set-btn-warn', text: 'Reset to defaults', attr: { type: 'button' } }).addEventListener('click', () => {
			const total = Object.keys(DEFAULT_SETTINGS).length;
			const named: string[] = [];
			if (s.pinnedViews.length > 0) named.push(`your ${plural(s.pinnedViews.length, 'pinned view')}`);
			if (s.apiToken) named.push('the API token');
			const including = named.length > 0 ? `, including ${named.join(' and ')}` : '';
			const clients = s.apiToken ? ' Clients that use the token will need the new one.' : '';
			createConfirmationDialog(this.app, {
				title: 'Reset settings?',
				text:  `Reset all ${plural(total, 'setting')}${including}?${clients} Workspaces, groups and styles are kept.`,
				cta:   'Reset',
				onAccept: async () => {
					// Deep-clone: a shallow assign would alias pinnedViews into
					// DEFAULT_SETTINGS, and later edits would corrupt the defaults.
					Object.assign(plugin.settings, structuredClone(DEFAULT_SETTINGS));
					await plugin.saveSettings();
					// apiEnabled and the token just changed; stop the server
					plugin.apiServer?.restart();
					plugin.updateStatusBar();
					plugin.applyGlyphSetting();
					this.display();  // every control is rebuilt from the defaults
					notify('Settings reset to defaults', 'success');
				},
			});
		});
	}
}
