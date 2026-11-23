// ═══════════════════════════════════════════════════════════════════════════════
// SETTINGS CONFIGURATION
// ═══════════════════════════════════════════════════════════════════════════════

import { App, PluginSettingTab, Setting } from 'obsidian';
import { notify } from './notify';
import WorkspaceNavigator from './main';
import { createConfirmationDialog, createTypedConfirmationDialog } from './confirm-modal';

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
// ───────────────────────────────────────────────────────────────────────────────

export class WorkspaceNavigatorSettingTab extends PluginSettingTab {
	plugin: WorkspaceNavigator;
	// Which sections the user has open, by title. display() rebuilds the whole
	// tab, and without this every rebuild snapped the sections back to their
	// defaults (rulebook section 4).
	private sectionOpen: Map<string, boolean> = new Map();

	constructor(app: App, plugin: WorkspaceNavigator) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass('wn-root');

		// A collapsible section (native <details>); returns the body element to
		// append Settings into. Top sections start open; advanced ones collapsed.
		const section = (title: string, collapsed = false): HTMLElement => {
			const details = containerEl.createEl('details', { cls: 'wn-settings-section' });
			if (this.sectionOpen.get(title) ?? !collapsed) details.setAttribute('open', '');
			details.addEventListener('toggle', () => this.sectionOpen.set(title, details.open));
			details.createEl('summary', { cls: 'wn-settings-summary', text: title });
			return details.createDiv('wn-settings-body');
		};
		// Mark a setting as an indented dependent (sub-option) and set its
		// initial visibility. Toggle .settingEl.style.display to show/hide later.
		const dependent = (setting: Setting, visible: boolean): Setting => {
			setting.settingEl.addClass('wn-setting-indent');
			setting.settingEl.style.display = visible ? '' : 'none';
			return setting;
		};

		// ── Saving & layout ──────────────────────────────────────────────
		const saving = section('Saving & layout');

		new Setting(saving)
			.setName('Remember navigation layout per workspace')
			.setDesc('Each workspace remembers its own navigation panel state (sidebar, active tab, folder expansion). When off, navigation state carries over from the previous workspace.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.rememberNavigationLayout)
				.onChange(async (value) => {
					this.plugin.settings.rememberNavigationLayout = value;
					await this.plugin.saveSettings();
					maintainSetting.settingEl.style.display = value ? '' : 'none';
				}));

		const maintainSetting = dependent(
			new Setting(saving)
				.setName('Maintain layout across workspaces')
				.setDesc('Keep the current navigation layout when switching, instead of loading each workspace\'s saved layout.')
				.addToggle(toggle => toggle
					.setValue(this.plugin.settings.maintainLayoutAcrossWorkspaces)
					.onChange(async (value) => {
						this.plugin.settings.maintainLayoutAcrossWorkspaces = value;
						await this.plugin.saveSettings();
					})),
			this.plugin.settings.rememberNavigationLayout
		);

		new Setting(saving)
			.setName('Auto-save on workspace switch')
			.setDesc('Automatically save the current workspace layout before switching to another.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.autoSaveOnSwitch)
				.onChange(async (value) => {
					this.plugin.settings.autoSaveOnSwitch = value;
					await this.plugin.saveSettings();
				}));

		new Setting(saving)
			.setName('Auto-save on layout change')
			.setDesc('Automatically save whenever the layout changes (panels, panes, folders). Can result in frequent saves.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.autoSaveOnLayoutChange)
				.onChange(async (value) => {
					this.plugin.settings.autoSaveOnLayoutChange = value;
					await this.plugin.saveSettings();
				}));

		// ── Workspaces ───────────────────────────────────────────────────
		const workspaces = section('Workspaces');

		const getSortDescription = (isManual: boolean) =>
			isManual
				? 'Currently: Manual order — drag workspaces to reorder within groups.'
				: 'Currently: Alphabetical order (A-Z, 0-9).';

		const sortSetting = new Setting(workspaces)
			.setName('Manual sort order')
			.setDesc(getSortDescription(this.plugin.settings.manualSortOrder))
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.manualSortOrder)
				.onChange(async (value) => {
					this.plugin.settings.manualSortOrder = value;
					await this.plugin.saveSettings();
					sortSetting.setDesc(getSortDescription(value));
				}));

		new Setting(workspaces)
			.setName('Default group for new workspaces')
			.setDesc('Automatically assign new workspaces to this group.')
			.addDropdown(dropdown => {
				const groups = this.plugin.getWorkspaceManager().getGroups();
				dropdown.addOption('', '(None)');
				for (const group of groups) {
					dropdown.addOption(group, group);
				}
				// If the saved default points at a group that no longer exists,
				// reset to (None) instead of silently assigning to a ghost group.
				if (this.plugin.settings.defaultGroup && !groups.includes(this.plugin.settings.defaultGroup)) {
					this.plugin.settings.defaultGroup = '';
					this.plugin.saveSettings();
				}
				dropdown.setValue(this.plugin.settings.defaultGroup);
				dropdown.onChange(async (value) => {
					this.plugin.settings.defaultGroup = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(workspaces)
			.setName('Pinned sidebar views')
			.setDesc('Views added to any workspace that loads without them, as a background tab. Existing workspaces pick a pin up when next visited, or all at once via the "Add pinned views to every workspace" command.')
			.addButton(button => button
				.setButtonText('Add pinned view')
				.onClick(async () => {
					this.plugin.settings.pinnedViews.push({ viewType: '', side: 'right' });
					await this.plugin.saveSettings();
					this.display();
				}));

		// Pinnable view types: everything registered right now, minus the
		// file-content viewers (anything a file extension maps to is a tab
		// for opening files, not a sidebar pane) and Obsidian's own
		// release-notes view. A saved pin whose plugin is currently
		// disabled stays listed so it is not silently lost.
		const fileViewTypes = new Set<string>(
			Object.values((this.app as any).viewRegistry?.typeByExtension ?? {}) as string[]);
		fileViewTypes.add('release-notes');
		const pinnableTypes = Object.keys((this.app as any).viewRegistry?.viewByType ?? {})
			.filter(t => !fileViewTypes.has(t))
			.sort();

		this.plugin.settings.pinnedViews.forEach((pin, index) => {
			const row = new Setting(workspaces)
				.addDropdown(dropdown => {
					dropdown.addOption('', '(choose a view)');
					for (const t of pinnableTypes) {
						dropdown.addOption(t, t);
					}
					if (pin.viewType && !pinnableTypes.includes(pin.viewType)) {
						dropdown.addOption(pin.viewType, `${pin.viewType} (not loaded)`);
					}
					dropdown.setValue(pin.viewType);
					dropdown.onChange(async (value) => {
						pin.viewType = value;
						await this.plugin.saveSettings();
					});
				})
				.addDropdown(dropdown => dropdown
					.addOption('right', 'Right sidebar')
					.addOption('left', 'Left sidebar')
					.setValue(pin.side)
					.onChange(async (value) => {
						pin.side = value as PinnedView['side'];
						await this.plugin.saveSettings();
					}))
				.addExtraButton(button => button
					.setIcon('trash-2')
					.setTooltip('Remove this pinned view')
					.onClick(async () => {
						this.plugin.settings.pinnedViews.splice(index, 1);
						await this.plugin.saveSettings();
						this.display();
					}));
			row.settingEl.addClass('wn-pinned-view-row');
		});

		// ── Appearance ───────────────────────────────────────────────────
		const appearance = section('Appearance');

		new Setting(appearance)
			.setName('Highlight active workspace')
			.setDesc('Emphasize the current workspace in the sidebar and switcher with an accent bar and tinted background. Leaves your custom name colors untouched; the checkmark shows regardless.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.highlightActiveWorkspace)
				.onChange(async (value) => {
					this.plugin.settings.highlightActiveWorkspace = value;
					await this.plugin.saveSettings();
					this.plugin.refreshSidebarView();
				}));

		new Setting(appearance)
			.setName('Transparent switcher modal')
			.setDesc('Make the switcher modal transparent and borderless, showing workspace cards floating over the editor.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.transparentModal)
				.onChange(async (value) => {
					this.plugin.settings.transparentModal = value;
					await this.plugin.saveSettings();
				}));

		new Setting(appearance)
			.setName('Keyboard-shortcut hints in switcher')
			.setDesc('Display keyboard shortcut hints at the bottom of the switcher modal.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.showInstructions)
				.onChange(async (value) => {
					this.plugin.settings.showInstructions = value;
					await this.plugin.saveSettings();
				}));

		new Setting(appearance)
			.setName('Nerd Font glyphs')
			.setDesc('Draw the notice icons and the sidebar\'s settings gear as Nerd Font glyphs. Turn off to show short text markers instead (i, ok, !, x, cfg) if no Nerd Font is installed. Other icons are not affected.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.nerdFontIcons)
				.onChange(async (value) => {
					this.plugin.settings.nerdFontIcons = value;
					await this.plugin.saveSettings();
					this.plugin.applyGlyphSetting();
				}));

		new Setting(appearance)
			.setName('Show status-bar indicator')
			.setDesc('Display the current workspace name in the status bar.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.showStatusBar)
				.onChange(async (value) => {
					this.plugin.settings.showStatusBar = value;
					await this.plugin.saveSettings();
					this.plugin.updateStatusBar();
					statusGroupSetting.settingEl.style.display = value ? '' : 'none';
				}));

		const statusGroupSetting = dependent(
			new Setting(appearance)
				.setName('Show group in status bar')
				.setDesc('Also show the active workspace\'s group (e.g. "Group › Workspace").')
				.addToggle(toggle => toggle
					.setValue(this.plugin.settings.showGroupInStatusBar)
					.onChange(async (value) => {
						this.plugin.settings.showGroupInStatusBar = value;
						await this.plugin.saveSettings();
						this.plugin.updateStatusBar();
					})),
			this.plugin.settings.showStatusBar
		);

		// ── Theming (Style Settings) ─────────────────────────────────────
		const theming = section('Theming (Style Settings)');
		const ssRow = new Setting(theming).setName('Style Settings');
		if (this.plugin.isStyleSettingsEnabled()) {
			ssRow
				.setDesc('Theme the active highlight, guide lines, density, and sizing.')
				.addButton(button => button
					.setButtonText('Open Style Settings')
					.setCta()
					.onClick(() => this.plugin.openStyleSettings()));

			dependent(
				new Setting(theming)
					.setName('Show shortcut button in sidebar')
					.setDesc('Add a button to the sidebar header that opens Style Settings.')
					.addToggle(toggle => toggle
						.setValue(this.plugin.settings.showStyleSettingsInSidebar)
						.onChange(async (value) => {
							this.plugin.settings.showStyleSettingsInSidebar = value;
							await this.plugin.saveSettings();
							this.plugin.refreshSidebarView();
						})),
				true
			);

			dependent(
				new Setting(theming)
					.setName('Show shortcut button in switcher')
					.setDesc('Add a button to the switcher modal that opens Style Settings.')
					.addToggle(toggle => toggle
						.setValue(this.plugin.settings.showStyleSettingsInModal)
						.onChange(async (value) => {
							this.plugin.settings.showStyleSettingsInModal = value;
							await this.plugin.saveSettings();
						})),
				true
			);
		} else {
			ssRow.setDesc('Install the community plugin "Style Settings" to theme Workspace Navigator (active highlight, guide lines, density, sizing).');
		}

		// ── Import & backup (advanced, collapsed) ────────────────────────
		const importBackup = section('Import & backup', true);

		new Setting(importBackup)
			.setName('Import from Obsidian core Workspaces plugin')
			.setDesc('Import all workspaces from the built-in Workspaces plugin (.obsidian/workspaces.json). Existing workspaces with the same name are skipped.')
			.addButton(button => button
				.setButtonText('Import')
				.onClick(async () => {
					const result = await this.plugin.getWorkspaceManager().importFromCorePlugin(false);
					await this.plugin.saveSettings();

					if (result.imported.length > 0) {
						notify(`Imported ${result.imported.length} workspace(s): ${result.imported.join(', ')}`, 'success');
					}
					if (result.skipped.length > 0) {
						notify(`Skipped ${result.skipped.length} existing workspace(s)`);
					}
					if (result.imported.length === 0 && result.skipped.length === 0) {
						notify('No workspaces to import');
					}
				}));

		new Setting(importBackup)
			.setName('Import and overwrite')
			.setDesc('Import all workspaces from the core plugin. WARNING: deletes all existing workspaces first.')
			.addButton(button => button
				.setButtonText('Import (Overwrite)')
				.setWarning()
				.onClick(async () => {
					const existingCount = this.plugin.getWorkspaceManager().getWorkspaceNames().length;

					createConfirmationDialog(this.app, {
						title:   'Overwrite All Workspaces?',
						text:    `This will DELETE all ${existingCount} existing workspace(s) and replace them with workspaces from the core plugin. This cannot be undone.`,
						cta:     'Delete & Import',
						onAccept: async () => {
							const result = await this.plugin.getWorkspaceManager().importFromCorePlugin(true);
							await this.plugin.saveSettings();

							if (result.imported.length > 0) {
								notify(`Imported ${result.imported.length} workspace(s): ${result.imported.join(', ')}`, 'success');
							}
							if (result.imported.length === 0) {
								notify('No workspaces to import');
							}
						}
					});
				}));

		new Setting(importBackup)
			.setName('Auto-backup on save')
			.setDesc('Automatically write a backup of all settings and workspaces whenever configuration changes. (Desktop only.)')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.autoBackupEnabled)
				.onChange(async (value) => {
					this.plugin.settings.autoBackupEnabled = value;
					await this.plugin.saveSettings();
					backupPathSetting.settingEl.style.display = value ? '' : 'none';
					if (value && !this.plugin.settings.autoBackupPath) {
						notify('Set a backup folder below to enable auto-backup.');
					}
				}));

		const backupPathSetting = dependent(
			new Setting(importBackup)
				.setName('Backup folder')
				.setDesc('Absolute path where the backup file is saved (e.g. /home/user/backups or C:\\backups). Leave empty to use the vault root.')
				.addText(text => text
					.setPlaceholder('Enter absolute path...')
					.setValue(this.plugin.settings.autoBackupPath)
					.onChange(async (value) => {
						this.plugin.settings.autoBackupPath = value.trim();
						await this.plugin.saveSettings();
					})),
			this.plugin.settings.autoBackupEnabled
		);

		// ── Local API (advanced, collapsed) ──────────────────────────────
		const api = section('Local API (automation)', true);

		const apiDependentRefs: Setting[] = [];

		new Setting(api)
			.setName('Enable local HTTP API')
			.setDesc('Loopback-only, token-authed API so external tooling (the bundled MCP server, Claude sessions, scripts) can list, switch, and reveal workspaces. Desktop only.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.apiEnabled)
				.onChange(async (value) => {
					this.plugin.settings.apiEnabled = value;
					if (value && !this.plugin.settings.apiToken) {
						this.plugin.settings.apiToken = generateToken();
					}
					await this.plugin.saveSettings();
					this.plugin.apiServer?.restart();
					for (const s of apiDependentRefs) s.settingEl.style.display = value ? '' : 'none';
					this.display();  // token row needs the fresh value
				}));

		apiDependentRefs.push(dependent(
			new Setting(api)
				.setName('Port')
				.setDesc('Loopback port for this vault\'s API. Each vault instance needs its own port.')
				.addText(text => text
					.setValue(String(this.plugin.settings.apiPort))
					.onChange(async (value) => {
						const port = parseInt(value, 10);
						if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
						this.plugin.settings.apiPort = port;
						await this.plugin.saveSettings();
						this.plugin.apiServer?.restart();
					})),
			this.plugin.settings.apiEnabled
		));

		apiDependentRefs.push(dependent(
			new Setting(api)
				.setName('Token')
				.setDesc(this.plugin.settings.apiToken
					? `Bearer token for API calls: ${this.plugin.settings.apiToken}`
					: 'Generated when the API is first enabled.')
				.addButton(button => button
					.setButtonText('Regenerate')
					.onClick(async () => {
						this.plugin.settings.apiToken = generateToken();
						await this.plugin.saveSettings();
						this.plugin.apiServer?.restart();
						this.display();
						notify('API token regenerated; update any configured clients', 'warn');
					})),
			this.plugin.settings.apiEnabled
		));

		// ── Maintenance (advanced, collapsed) ────────────────────────────
		const maintenance = section('Maintenance', true);

		new Setting(maintenance)
			.setName('Debug mode')
			.setDesc('Log detailed information about folder expansion state and workspace operations to the console (open Developer Tools to view).')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.debugMode)
				.onChange(async (value) => {
					this.plugin.settings.debugMode = value;
					await this.plugin.saveSettings();
					if (value) {
						notify('Debug mode enabled. Open Developer Tools (Ctrl+Shift+I) to view logs.');
					}
				}));

		// ── Danger zone (destructive actions, bordered, always last) ─────
		const danger = maintenance.createDiv('wn-danger-zone');
		danger.createEl('div', { cls: 'wn-danger-zone-heading', text: 'Danger zone' });

		new Setting(danger)
			.setName('Reset all workspace styles')
			.setDesc('Clear all icons, colors, and formatting from all workspaces.')
			.addButton(button => button
				.setButtonText('Reset Styles')
				.setWarning()
				.onClick(async () => {
					createConfirmationDialog(this.app, {
						title:   'Reset All Styles?',
						text:    'This will remove all icons, colors, and formatting from all workspaces. This cannot be undone.',
						cta:     'Reset All',
						onAccept: async () => {
							this.plugin.getWorkspaceManager().clearAllStyles();
							this.plugin.updateStatusBar();
							await this.plugin.saveSettings();
							notify('All workspace styles have been reset', 'success');
						}
					});
				}));

		new Setting(danger)
			.setName('Reset settings to defaults')
			.setDesc('Restore every plugin setting to its shipped default. Workspaces, groups, and styles are not touched.')
			.addButton(button => button
				.setButtonText('Reset Settings')
				.setWarning()
				.onClick(async () => {
					createConfirmationDialog(this.app, {
						title:   'Reset Settings?',
						text:    'This will restore all plugin settings to their defaults. Your workspaces, groups, and styles are kept. This cannot be undone.',
						cta:     'Reset',
						onAccept: async () => {
							// Deep-clone: a shallow assign would alias pinnedViews into
							// DEFAULT_SETTINGS, and later edits would corrupt the defaults.
							Object.assign(this.plugin.settings, structuredClone(DEFAULT_SETTINGS));
							await this.plugin.saveSettings();
							// apiEnabled and the token just changed; stop the server
							this.plugin.apiServer?.restart();
							this.plugin.updateStatusBar();
							this.plugin.applyGlyphSetting();
							this.display();  // re-render the tab with default values
							notify('Settings reset to defaults', 'success');
						}
					});
				}));

		new Setting(danger)
			.setName('Delete all workspaces')
			.setDesc('Remove every workspace and group. The plugin returns to a fresh, empty state. Settings are kept.')
			.addButton(button => button
				.setButtonText('Delete All')
				.setWarning()
				.onClick(async () => {
					createTypedConfirmationDialog(this.app, {
						title:        'Delete All Workspaces?',
						text:         'This permanently removes every workspace, group, and style. This cannot be undone.',
						requiredText: 'DELETE',
						cta:          'Delete All',
						onAccept: async () => {
							this.plugin.getWorkspaceManager().resetAllWorkspaces();
							this.plugin.navigationLayouts.clear();
							// The default group no longer exists; mirror the ghost-group guard above.
							this.plugin.settings.defaultGroup = '';
							await this.plugin.saveSettings();
							this.plugin.refreshWorkspaceCommands();
							this.plugin.updateStatusBar();
							this.plugin.refreshSidebarView();
							this.display();
							notify('All workspaces deleted', 'success');
						}
					});
				}));
	}
}
