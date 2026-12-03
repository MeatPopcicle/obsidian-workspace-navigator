// ═══════════════════════════════════════════════════════════════════════════════
// WORKSPACE NAVIGATOR PLUGIN
// ═══════════════════════════════════════════════════════════════════════════════

import { Plugin, setIcon, TFile, TFolder, WorkspaceLeaf, Platform } from 'obsidian';
import { findGroups, TopFolder } from './found-groups';
import { notify, notifyProgress, setNoticeGlyphs } from './notify';
import { WorkspaceNavigatorSettings, DEFAULT_SETTINGS, WorkspaceNavigatorSettingTab } from './settings';
import { WorkspaceSwitcherModal, WorkspacePickerModal } from './workspace-modal';
import { WorkspaceManager, WorkspacesStorage, leafFilePath } from './workspace-manager';
import { createConfirmationDialog } from './confirm-modal';
import { WorkspaceNavigatorView, VIEW_TYPE_WORKSPACE_NAVIGATOR } from './workspace-sidebar-view';
import { WnApiServer } from './http-api';

// ───────────────────────────────────────────────────────────────────────────────
// Type Definitions
// ───────────────────────────────────────────────────────────────────────────────

interface NavigationLayoutState {
	leftSidebarOpen:    boolean;
	rightSidebarOpen:   boolean;
	leftSidebarTab:     string | null;
	rightSidebarTab:    string | null;
	leftSidebarWidth:   number | null;
	rightSidebarWidth:  number | null;
	// Note: folderExpandState is stored directly in workspace data, not here
}

// ───────────────────────────────────────────────────────────────────────────────
// Main Plugin Class
// ───────────────────────────────────────────────────────────────────────────────

export default class WorkspaceNavigator extends Plugin {
	settings:                    WorkspaceNavigatorSettings;
	workspaceManager:            WorkspaceManager;
	statusBarItem:               HTMLElement | null = null;
	apiServer:                   WnApiServer | null = null;
	navigationLayouts:           Map<string, NavigationLayoutState> = new Map();
	isLoadingWorkspace:          boolean = false;
	previousWorkspace:           string | null = null;  // for the "switch to last workspace" toggle
	autoSaveTimeout:             NodeJS.Timeout | null = null;
	private saveQueue:           Promise<void> = Promise.resolve();
	private workspaceCommands:   Map<string, string> = new Map();  // command id -> workspace name

	// ─────────────────────────────────────────────────────────────────
	// Debug Logging
	// ─────────────────────────────────────────────────────────────────

	debug(message: string, ...args: any[]) {
		if (this.settings.debugMode) {
			console.log(`[Workspace Navigator] ${message}`, ...args);
		}
	}

	// ─────────────────────────────────────────────────────────────────
	// Plugin Lifecycle
	// ─────────────────────────────────────────────────────────────────

	async onload() {
		// Load settings
		await this.loadSettings();
		setNoticeGlyphs(this.settings.nerdFontIcons);

		// Add settings tab
		this.addSettingTab(new WorkspaceNavigatorSettingTab(this.app, this));

		// Register the sidebar view
		this.registerView(
			VIEW_TYPE_WORKSPACE_NAVIGATOR,
			(leaf) => new WorkspaceNavigatorView(leaf, this)
		);

		// Register commands
		this.registerCommands();

		// Register file menu (right-click on tab) context menu
		this.registerFileMenu();

		// Add ribbon icon to open sidebar view
		this.addRibbonIcon('layout-template', 'Open workspace navigator', () => {
			this.activateSidebarView();
		});

		// Set up status bar and tab indicators
		this.app.workspace.onLayoutReady(() => {
			// The vault's folders are only all known now; before this the found
			// groups were worked out from whatever had loaded.
			this.refreshFoundGroups();
			this.registerFoundGroupEvents();
			this.refreshSidebarView();

			this.updateStatusBar();
			this.updateTabIndicators();
			this.registerWorkspaceEvents();

			// Set initial workspace data attribute if there's an active workspace
			const activeWorkspace = this.workspaceManager.getActiveWorkspace();
			if (activeWorkspace) {
				this.updateWorkspaceDataAttribute(activeWorkspace);
			}

			// Local HTTP API (desktop only, off by default; see settings)
			this.apiServer = new WnApiServer(this);
			this.apiServer.start();

			// Pinned sidebar views for the startup layout, which Obsidian's own
			// workspace.json restored (no workspace switch, so afterWorkspaceLoad
			// never ran). Persistence rides the normal layout-change auto-save:
			// the loading flag is not set here, so the add schedules it.
			this.ensurePinnedViews().catch((err) =>
				console.error('[Workspace Navigator] Failed to apply pinned views at startup:', err));
		});
	}

	async onunload() {
		// Stop the local API server (frees the port for reloads)
		this.apiServer?.stop();
		this.apiServer = null;

		// Save development log before unloading
		await this.workspaceManager.saveLog();

		// Clean up CSS data attribute
		this.updateWorkspaceDataAttribute(null);

		// Remove tab indicators we injected into other plugins' tab headers;
		// otherwise stale badges linger after the plugin is disabled/updated.
		document.querySelectorAll('.wn-tab-indicator').forEach(el => el.remove());

		// Clean up auto-save timeout
		if (this.autoSaveTimeout) {
			clearTimeout(this.autoSaveTimeout);
			this.autoSaveTimeout = null;
		}

		// Clean up status bar
		if (this.statusBarItem) {
			this.statusBarItem.remove();
		}

		// Clean up sidebar view
		this.app.workspace.detachLeavesOfType(VIEW_TYPE_WORKSPACE_NAVIGATOR);
	}

	// ─────────────────────────────────────────────────────────────────
	// Sidebar View Management
	// ─────────────────────────────────────────────────────────────────

	async activateSidebarView() {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_WORKSPACE_NAVIGATOR);

		if (leaves.length > 0) {
			// View already exists, reveal it
			leaf = leaves[0];
		} else {
			// Create new leaf in right sidebar
			leaf = workspace.getRightLeaf(false);
			if (leaf) {
				await leaf.setViewState({
					type:   VIEW_TYPE_WORKSPACE_NAVIGATOR,
					active: true,
				});
			}
		}

		// Reveal the leaf
		if (leaf) {
			workspace.revealLeaf(leaf);
		}
	}

	/**
	 * Refresh the sidebar view if it's open
	 */
	refreshSidebarView() {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_WORKSPACE_NAVIGATOR);
		for (const leaf of leaves) {
			const view = leaf.view as WorkspaceNavigatorView;
			if (view && typeof view.refresh === 'function') {
				view.refresh();
			}
		}
	}

	// ─────────────────────────────────────────────────────────────────
	// Style Settings integration
	// ─────────────────────────────────────────────────────────────────

	/** Whether the community Style Settings plugin is installed and enabled. */
	isStyleSettingsEnabled(): boolean {
		return !!(this.app as any).plugins?.enabledPlugins?.has('obsidian-style-settings');
	}

	/** Open Obsidian Settings on the Style Settings tab (our theming knobs live there). */
	openStyleSettings(): void {
		const setting = (this.app as any).setting;
		if (!setting) return;
		setting.open();
		setting.openTabById('obsidian-style-settings');
	}

	/**
	 * Apply the "Nerd Font glyphs" setting: notices switch between glyph and
	 * text marker, and the sidebar header is rebuilt for its gear.
	 */
	applyGlyphSetting(): void {
		setNoticeGlyphs(this.settings.nerdFontIcons);
		this.refreshSidebarView();
	}

	/**
	 * Notify sidebar that a workspace was renamed (preserves collapsed state)
	 */
	notifySidebarWorkspaceRenamed(oldName: string, newName: string) {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_WORKSPACE_NAVIGATOR);
		for (const leaf of leaves) {
			const view = leaf.view as WorkspaceNavigatorView;
			if (view && typeof view.onWorkspaceRenamed === 'function') {
				view.onWorkspaceRenamed(oldName, newName);
			}
		}
	}

	/**
	 * Notify sidebar that a group was renamed (preserves collapsed state)
	 */
	notifySidebarGroupRenamed(oldName: string, newName: string) {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_WORKSPACE_NAVIGATOR);
		for (const leaf of leaves) {
			const view = leaf.view as WorkspaceNavigatorView;
			if (view && typeof view.onGroupRenamed === 'function') {
				view.onGroupRenamed(oldName, newName);
			}
		}
	}

	// ─────────────────────────────────────────────────────────────────
	// Settings Management
	// ─────────────────────────────────────────────────────────────────

	async loadSettings() {
		const data = await this.loadData();
		// Deep-clone the defaults: pinnedViews is a nested structure, and a
		// shallow merge would alias it into DEFAULT_SETTINGS, so mutations
		// (settings-tab add/remove) would corrupt the defaults for the rest
		// of the session.
		this.settings = Object.assign({}, structuredClone(DEFAULT_SETTINGS), data);
		if (!Array.isArray(this.settings.pinnedViews)) {
			this.settings.pinnedViews = [];
		}
		if (!Array.isArray(this.settings.foldersLeftOut)) {
			this.settings.foldersLeftOut = [];
		}

		// Initialize workspace manager with saved storage and debug callback
		const workspaceStorage: WorkspacesStorage = data?.workspaceStorage || {
			workspaces: {},
			activeWorkspace: null,
			version: '2.0.0'
		};

		this.workspaceManager = new WorkspaceManager(
			this.app,
			workspaceStorage,
			() => this.settings.debugMode
		);

		// One-time cleanup of orphaned group data left by older delete/rename
		// bugs (ghost groups, dead style entries). Safe: preserves empty groups.
		const pruned = this.workspaceManager.pruneOrphanedGroupData();
		if (pruned > 0) {
			this.workspaceManager.logger.log(`[loadSettings] Pruned ${pruned} orphaned group data entr(ies)`);
		}

		this.refreshFoundGroups();

		// Log what we loaded to file
		if (this.settings.debugMode) {
		this.workspaceManager.logger.log(`[loadSettings] data?.workspaceStorage exists: ${!!data?.workspaceStorage}`);
		this.workspaceManager.logger.log(`[loadSettings] data?.workspaceStorage?.groupOrder: ${JSON.stringify(data?.workspaceStorage?.groupOrder)}`);
		this.workspaceManager.logger.log(`[loadSettings] workspaceStorage.groupOrder: ${JSON.stringify(workspaceStorage.groupOrder)}`);
		this.workspaceManager.logger.log(`[loadSettings] workspaceStorage.groupIcons: ${JSON.stringify(workspaceStorage.groupIcons)}`);
		}
		await this.workspaceManager.saveLog();

		// Restore navigation layouts from saved data
		if (data?.navigationLayouts) {
			this.navigationLayouts = new Map(Object.entries(data.navigationLayouts));
		}
	}

	async saveSettings() {
		// Serialize saves to prevent race conditions
		this.saveQueue = this.saveQueue.then(async () => {
			// Include workspace manager storage in saved data
			const storage = this.workspaceManager.getStorage();

			const dataToSave = {
				...this.settings,
				workspaceStorage: storage,
				navigationLayouts: Object.fromEntries(this.navigationLayouts)
			};

			await this.saveData(dataToSave);

			// Auto-backup if enabled
			if (this.settings.autoBackupEnabled) {
				await this.writeBackup(dataToSave);
			}
		}).catch(err => {
			console.error('[Workspace Navigator] Failed to save settings:', err);
		});
		return this.saveQueue;
	}

	/**
	 * Write backup file to specified path
	 */
	private async writeBackup(data: any): Promise<void> {
		// Backup uses Node's fs + an absolute filesystem path, which only exist on
		// desktop. On mobile require('fs') / adapter.basePath would throw, so no-op.
		if (!Platform.isDesktopApp) {
			return;
		}
		try {
			const backupPath = this.settings.autoBackupPath || (this.app.vault.adapter as any).basePath;
			const vaultName  = this.app.vault.getName();
			const safeVaultName = vaultName.replace(/[^a-zA-Z0-9_-]/g, '_');
			const fileName   = `workspace-navigator-backup-${safeVaultName}.json`;
			const fullPath   = `${backupPath}/${fileName}`;

			// Use Node.js fs for absolute paths outside vault
			const fs = require('fs').promises;
			await fs.writeFile(fullPath, JSON.stringify(data, null, 2), 'utf8');

			this.debug(`Backup written to: ${fullPath}`);
		} catch (err) {
			console.error('[Workspace Navigator] Failed to write backup:', err);
		}
	}

	// ─────────────────────────────────────────────────────────────────
	// Workspace Manager Access (Standalone Implementation)
	// ─────────────────────────────────────────────────────────────────

	getWorkspaceManager(): WorkspaceManager {
		return this.workspaceManager;
	}

	// ─────────────────────────────────────────────────────────────────
	// Command Registration
	// ─────────────────────────────────────────────────────────────────

	registerCommands() {
		// Open workspace switcher
		this.addCommand({
			id: 'open-workspace-switcher',
			name: 'Open workspace switcher',
			callback: () => {
				new WorkspaceSwitcherModal(this.app, this).open();
			}
		});

		// Open sidebar navigator
		this.addCommand({
			id: 'open-sidebar-navigator',
			name: 'Open sidebar navigator',
			callback: () => {
				this.activateSidebarView();
			}
		});

		// Toggle between the two most-recently-active workspaces (Alt-Tab style)
		this.addCommand({
			id: 'switch-to-last-workspace',
			name: 'Switch to last workspace',
			callback: async () => {
				const prev = this.previousWorkspace;
				if (!prev) {
					notify('No previous workspace yet');
					return;
				}
				if (!this.workspaceManager.hasWorkspace(prev)) {
					notify(`Previous workspace "${prev}" no longer exists`);
					this.previousWorkspace = null;
					return;
				}
				await this.loadWorkspace(prev);
				notify(`Switched to: ${prev}`, 'success');
			}
		});

		// One-pass seeding: visit every workspace so the pinned-view hook in
		// afterWorkspaceLoad adds and saves the missing leaves, then restore
		// where the user was. MRU timestamps and the last-workspace toggle
		// are snapshotted and put back, so the sweep does not scramble them.
		this.addCommand({
			id: 'apply-pinned-views-everywhere',
			name: 'Add pinned views to every workspace',
			callback: async () => {
				const pins = this.settings.pinnedViews.filter(p => p.viewType);
				if (pins.length === 0) {
					notify('No pinned views configured (Settings → Workspaces)', 'warn');
					return;
				}
				const manager = this.workspaceManager;
				// Both modes: a pinned view belongs in every workspace, set aside or not.
				const names = manager.getAllWorkspaceNames();
				if (names.length === 0) {
					notify('No workspaces to visit');
					return;
				}
				const originalWorkspace = manager.getActiveWorkspace();
				const originalPrevious  = this.previousWorkspace;
				const mruSnapshot = new Map<string, number | undefined>(
					names.map(n => [n, manager.getWorkspace(n)?.metadata?.lastUsedAt]));

				const progress = notifyProgress('Adding pinned views');
				let visited = 0;
				try {
					for (const name of names) {
						await this.loadWorkspace(name);
						// afterWorkspaceLoad (ensure + save) runs off the
						// workspace-open event; give its chain time to settle
						// before the next switch replaces the layout.
						await new Promise(resolve => setTimeout(resolve, 250));
						visited++;
						progress.update('Adding pinned views', visited, names.length);
					}
				} finally {
					if (originalWorkspace && manager.hasWorkspace(originalWorkspace)) {
						await this.loadWorkspace(originalWorkspace);
						await new Promise(resolve => setTimeout(resolve, 250));
					}
					for (const [name, lastUsedAt] of mruSnapshot) {
						const ws = manager.getWorkspace(name);
						if (!ws || name === originalWorkspace) continue;
						if (!ws.metadata) ws.metadata = {};
						ws.metadata.lastUsedAt = lastUsedAt;
					}
					this.previousWorkspace = originalPrevious;
					await this.saveSettings();
				}
				progress.finish(`Pinned views checked in ${visited} workspace${visited === 1 ? '' : 's'}`);
			}
		});

		// Jump to the workspace the current note belongs to (MRU wins when it
		// belongs to several). Also the Tier 0 automation hook: external
		// tooling can open a note and invoke this command by id.
		this.addCommand({
			id: 'switch-to-note-workspace',
			name: 'Switch to workspace containing current note',
			callback: async () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					notify('No active file', 'warn');
					return;
				}
				const result = await this.revealNote(activeFile.path);
				if (result.error) {
					notify(result.error, 'warn');
				} else if (result.inNoWorkspace) {
					notify('This note is not part of any workspace');
				} else if (result.switched) {
					notify(`Switched to: ${result.workspace}`, 'success');
				} else {
					notify(`Already in "${result.workspace}", which contains this note`);
				}
			}
		});

		// Save current workspace
		this.addCommand({
			id: 'save-current-workspace',
			name: 'Save current workspace',
			callback: async () => {
				const workspaceName = this.workspaceManager.getActiveWorkspace();
				if (!workspaceName) {
					notify('No active workspace', 'warn');
					return;
				}

				await this.saveNavigationLayout(workspaceName);
				const saveFolderState = this.settings.rememberNavigationLayout;
				await this.workspaceManager.saveWorkspace(workspaceName, saveFolderState);
				notify(`Saved workspace: ${workspaceName}`, 'success');
			}
		});

		// Duplicate current workspace
		this.addCommand({
			id: 'duplicate-current-workspace',
			name: 'Duplicate current workspace',
			callback: () => {
				const workspaceName = this.workspaceManager.getActiveWorkspace();
				if (!workspaceName) {
					notify('No active workspace', 'warn');
					return;
				}

				// Generate a unique name for the duplicate
				let newName = `${workspaceName} (copy)`;
				let counter = 2;
				while (this.workspaceManager.hasWorkspace(newName)) {
					newName = `${workspaceName} (copy ${counter})`;
					counter++;
				}

				// Duplicate the workspace
				this.workspaceManager.duplicateWorkspace(workspaceName, newName);

				// Also duplicate navigation layout data if it exists
				const layout = this.navigationLayouts.get(workspaceName);
				if (layout) {
					this.navigationLayouts.set(newName, JSON.parse(JSON.stringify(layout)));
				}

				this.saveSettings();

				notify(`Duplicated workspace to: ${newName}`, 'success');
			}
		});

		// Import from Obsidian Core Workspaces plugin
		this.addCommand({
			id: 'import-from-core-workspaces',
			name: 'Import workspaces from Obsidian core plugin',
			callback: async () => {
				const result = await this.workspaceManager.importFromCorePlugin(false);
				await this.saveSettings();

				// Register commands for imported workspaces
				if (result.imported.length > 0) {
					this.refreshWorkspaceCommands();
					notify(`Imported ${result.imported.length} workspace(s): ${result.imported.join(', ')}`, 'success');
				}
				if (result.skipped.length > 0) {
					notify(`Skipped ${result.skipped.length} existing workspace(s)`);
				}
				if (result.imported.length === 0 && result.skipped.length === 0) {
					notify('No workspaces to import');
				}
			}
		});

		// Import from Obsidian Core Workspaces plugin (with overwrite)
		this.addCommand({
			id: 'import-from-core-workspaces-overwrite',
			name: 'Import workspaces from Obsidian core plugin (overwrite existing)',
			callback: () => {
				const existingCount = this.workspaceManager.getWorkspaceNames().length;

				createConfirmationDialog(this.app, {
					title:   'Overwrite All Workspaces?',
					text:    `This will DELETE all ${existingCount} existing workspace(s) and replace them with workspaces from the core plugin. This cannot be undone.`,
					cta:     'Delete & Import',
					onAccept: async () => {
						const result = await this.workspaceManager.importFromCorePlugin(true);
						await this.saveSettings();

						// Register commands for imported workspaces
						if (result.imported.length > 0) {
							this.refreshWorkspaceCommands();
							notify(`Imported ${result.imported.length} workspace(s): ${result.imported.join(', ')}`, 'success');
						}
						if (result.imported.length === 0) {
							notify('No workspaces to import');
						}
					}
				});
			}
		});

		// Debug-only commands — registered only when debug mode is enabled so they
		// don't clutter every user's command palette.
		if (this.settings.debugMode) {
		// Debug: Dump workspace data
		this.addCommand({
			id: 'debug-dump-workspace-data',
			name: 'Debug: Dump current workspace data',
			callback: async () => {
				const name = this.workspaceManager.getActiveWorkspace();
				if (!name) {
					notify('No active workspace', 'warn');
					return;
				}

				const workspace = this.workspaceManager.getWorkspace(name);
				const folderState = await this.app.loadLocalStorage('file-explorer-unfold');

				console.log('═══════════════════════════════════════════');
				console.log('🔍 WORKSPACE DEBUG DUMP');
				console.log('═══════════════════════════════════════════');
				console.log(`Workspace Name: "${name}"`);
				console.log(`\nSettings:`);
				console.log(`  - Remember layout: ${this.settings.rememberNavigationLayout}`);
				console.log(`  - Maintain across workspaces: ${this.settings.maintainLayoutAcrossWorkspaces}`);
				console.log(`\nCurrent folder state (localStorage):`, folderState);
				console.log(`\nStored workspace data:`, workspace);
				console.log(`\nAll workspaces:`, this.workspaceManager.getWorkspaceNames());
				console.log('═══════════════════════════════════════════');

				notify(`Workspace data dumped to console (Ctrl+Shift+I)`);
			}
		});

		// Debug: Export diagnostics to file
		this.addCommand({
			id: 'debug-export-diagnostics',
			name: 'Debug: Export diagnostics to file',
			callback: async () => {
				const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
				const fileName = `workspace-navigator-debug-${timestamp}.md`;

				// Gather all diagnostic info
				const currentWorkspace = this.workspaceManager.getActiveWorkspace() || 'None';
				const folderState = await this.app.loadLocalStorage('file-explorer-unfold');
				const allWorkspaces = this.workspaceManager.getWorkspaceNames();

				// Build diagnostic report
				let report = `# Workspace Navigator Debug Report\n\n`;
				report += `**Generated:** ${new Date().toLocaleString()}\n\n`;
				report += `---\n\n`;

				// Settings
				report += `## Settings\n\n`;
				report += `- **Remember navigation layout:** ${this.settings.rememberNavigationLayout}\n`;
				report += `- **Maintain layout across workspaces:** ${this.settings.maintainLayoutAcrossWorkspaces}\n`;
				report += `- **Auto-save on switch:** ${this.settings.autoSaveOnSwitch}\n`;
				report += `- **Manual sort order:** ${this.settings.manualSortOrder}\n`;
				report += `- **Debug mode:** ${this.settings.debugMode}\n\n`;

				// Current state
				report += `## Current State\n\n`;
				report += `- **Active workspace:** ${currentWorkspace}\n`;
				report += `- **Current folder state (localStorage):**\n\`\`\`json\n${JSON.stringify(folderState, null, 2)}\n\`\`\`\n\n`;

				// All workspaces
				report += `## All Workspaces\n\n`;
				report += `Total: ${allWorkspaces.length}\n\n`;

				for (const wsName of allWorkspaces) {
					const ws = this.workspaceManager.getWorkspace(wsName);

					report += `### ${wsName}\n\n`;

					if (ws?.folderExpandState) {
						report += `**Stored folder state:**\n\`\`\`json\n${JSON.stringify(ws.folderExpandState, null, 2)}\n\`\`\`\n\n`;
					} else {
						report += `**Stored folder state:** None\n\n`;
					}

					report += `**Full workspace data:**\n\`\`\`json\n${JSON.stringify(ws, null, 2)}\n\`\`\`\n\n`;
					report += `---\n\n`;
				}

				// Navigation layouts
				report += `## Navigation Layouts (Sidebar State)\n\n`;
				if (this.navigationLayouts.size > 0) {
					for (const [wsName, layout] of this.navigationLayouts.entries()) {
						report += `### ${wsName}\n\`\`\`json\n${JSON.stringify(layout, null, 2)}\n\`\`\`\n\n`;
					}
				} else {
					report += `No navigation layouts stored.\n\n`;
				}

				// Save to plugin data directory (not vault root)
				const configDir = this.app.vault.configDir;
				const logsDir = `${configDir}/plugins/workspace-navigator/logs`;
				const filePath = `${logsDir}/${fileName}`;
				const adapter = this.app.vault.adapter;

				// Ensure logs directory exists
				if (!(await adapter.exists(logsDir))) {
					await adapter.mkdir(logsDir);
				}

				await adapter.write(filePath, report);
				notify(`Debug report saved to plugin logs folder`, 'success');

				// Also copy to clipboard
				await navigator.clipboard.writeText(report);
				notify('Also copied to clipboard!', 'success');
			}
		});
		// Debug: one notice of each tone and a progress run, for checking the
		// notice styling without changing any data
		this.addCommand({
			id: 'debug-show-sample-notices',
			name: 'Debug: Show sample notices',
			callback: () => { void this.showSampleNotices(); }
		});
		} // end debug-only commands

		// Send note to another workspace (without switching)
		this.addCommand({
			id: 'send-note-to-workspace',
			name: 'Send current note to another workspace',
			callback: () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					notify('No active file', 'warn');
					return;
				}

				new WorkspacePickerModal(
					this.app,
					this,
					activeFile.path,
					false,  // don't follow
					async (targetWorkspace) => {
						// Palette variant deliberately keeps the note open here (copy semantics)
						await this.sendFileToWorkspace(targetWorkspace, activeFile.path, null, false);
					}
				).open();
			}
		});

		// Send note to another workspace and switch to it
		this.addCommand({
			id: 'send-note-to-workspace-and-switch',
			name: 'Send current note to another workspace and switch',
			callback: () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					notify('No active file', 'warn');
					return;
				}

				new WorkspacePickerModal(
					this.app,
					this,
					activeFile.path,
					true,  // follow
					async (targetWorkspace) => {
						// Palette variant deliberately keeps the note open here (copy semantics)
						await this.sendFileToWorkspace(targetWorkspace, activeFile.path, null, true);
					}
				).open();
			}
		});

		// Register workspace-specific switch commands
		this.registerWorkspaceCommands();
	}

	// ─────────────────────────────────────────────────────────────────
	// File Context Menu (Right-click on tab)
	// ─────────────────────────────────────────────────────────────────

	// ─────────────────────────────────────────────────────────────────
	// Groups found from folders (see found-groups.ts)
	// ─────────────────────────────────────────────────────────────────

	/** The vault's top-level folders, each with the names of the folders directly inside it. */
	topFolders(): TopFolder[] {
		const out: TopFolder[] = [];
		for (const child of this.app.vault.getRoot().children) {
			if (!(child instanceof TFolder)) continue;
			out.push({ name: child.name, children: child.children.filter((c) => c instanceof TFolder).map((c) => c.name) });
		}
		return out;
	}

	/** Work the found groups out again from the folders, or hand the groups back to the hand-made list when the switch is off. */
	refreshFoundGroups(): void {
		this.workspaceManager.setFoundGroups(
			this.settings.groupsFromFolders ? findGroups(this.topFolders(), this.settings.foldersLeftOut) : null);
	}

	registerFoundGroupEvents() {
		// Only the top two folder levels can change what is found.
		const near = (path: string): boolean => path.split('/').length <= 2;
		const again = (): void => {
			if (!this.settings.groupsFromFolders) return;
			this.refreshFoundGroups();
			this.updateStatusBar();
			this.refreshSidebarView();
		};
		this.registerEvent(this.app.vault.on('create', (file) => {
			if (file instanceof TFolder && near(file.path)) again();
		}));
		this.registerEvent(this.app.vault.on('delete', (file) => {
			if (file instanceof TFolder && near(file.path)) again();
		}));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			if (!(file instanceof TFolder) || !(near(file.path) || near(oldPath))) return;
			// Carried over even while the switch is off, so what was saved
			// against the folder is still right when it goes back on.
			const swap = (p: string): string =>
				p === oldPath ? file.path : p.startsWith(oldPath + '/') ? file.path + p.slice(oldPath.length) : p;
			let changed = this.workspaceManager.renameFoundPath(oldPath, file.path);
			const leftOut = this.settings.foldersLeftOut.map(swap);
			if (leftOut.join('\n') !== this.settings.foldersLeftOut.join('\n')) {
				this.settings.foldersLeftOut = leftOut;
				changed = true;
			}
			if (changed) void this.saveSettings();
			again();
		}));
	}

	/**
	 * A found group with no workspace yet was switched to: make an empty
	 * workspace named for its folder, put it in that group, and switch to it.
	 * Only ever runs from a click or a key press on that group's row.
	 */
	async createWorkspaceForGroup(key: string): Promise<void> {
		const manager = this.workspaceManager;
		if (!manager.isFoundGroup(key)) return;

		const label  = manager.getGroupLabel(key);
		const parent = manager.getGroupParent(key);
		let name = label;
		if (manager.hasWorkspace(name) && parent) name = `${manager.getGroupLabel(parent)} - ${label}`;
		const base = name;
		for (let n = 2; manager.hasWorkspace(name); n++) name = `${base} ${n}`;

		// Save the outgoing workspace exactly as an ordinary switch does.
		const current = manager.getActiveWorkspace();
		if (current && this.settings.autoSaveOnSwitch) {
			await this.saveNavigationLayout(current);
			await manager.saveWorkspace(current, this.settings.rememberNavigationLayout);
		}

		if (!manager.createEmptyWorkspace(name)) {
			notify(`Could not create a workspace for ${manager.getGroupFullLabel(key)}`, 'error');
			return;
		}
		manager.moveWorkspaceToGroup(name, key);
		await this.saveSettings();
		this.refreshWorkspaceCommands();

		await this.loadWorkspace(name);
		this.refreshSidebarView();
		notify(`Created workspace: ${name}`, 'success');
	}

	registerFileMenu() {
		// Add "Send to workspace" submenu to file tab context menu
		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file, _source, leaf) => {
				// Files only: the menu also fires for folders, and a folder
				// sent to a workspace became a broken markdown tab.
				if (!(file instanceof TFile)) return;

				// Only show if we have other workspaces to send to
				const activeWorkspace = this.workspaceManager.getActiveWorkspace();
				const otherWorkspaces = this.workspaceManager.getWorkspaceNames()
					.filter(name => name !== activeWorkspace);

				if (otherWorkspaces.length === 0) return;

				menu.addSeparator();

				// "Send to workspace" (moves when invoked from a tab, copies from the file explorer)
				menu.addItem((item) => {
					item.setTitle('Send to workspace')
						.setIcon('send')
						.onClick(() => {
							new WorkspacePickerModal(
								this.app,
								this,
								file.path,
								false,
								async (targetWorkspace) => {
									await this.sendFileToWorkspace(targetWorkspace, file.path, leaf ?? null, false);
								}
							).open();
						});
				});

				// "Send to workspace and switch"
				menu.addItem((item) => {
					item.setTitle('Send to workspace and switch')
						.setIcon('arrow-right-to-line')
						.onClick(() => {
							new WorkspacePickerModal(
								this.app,
								this,
								file.path,
								true,
								async (targetWorkspace) => {
									await this.sendFileToWorkspace(targetWorkspace, file.path, leaf ?? null, true);
								}
							).open();
						});
				});

				// Informational submenu: which OTHER workspaces have this file open
				// (saved layouts). Clicking a workspace name switches to it.
				const otherWorkspacesWithFile = this.workspaceManager.getWorkspacesWithFile(file.path, activeWorkspace ?? undefined);

				if (otherWorkspacesWithFile.length > 0) {
					menu.addItem((item) => {
						item.setTitle(`Open in ${otherWorkspacesWithFile.length} other workspace${otherWorkspacesWithFile.length === 1 ? '' : 's'}`)
							.setIcon('layers');
						const submenu = (item as any).setSubmenu();
						for (const ws of otherWorkspacesWithFile) {
							submenu.addItem((subItem: any) => {
								subItem.setTitle(ws)
									.onClick(async () => {
										await this.switchToWorkspace(ws);
									});
							});
						}
					});
				}
			})
		);
	}

	/**
	 * Raise one notice of each tone, then a progress notice that counts up and
	 * finishes. Touches no data. Reached from the debug command, or directly as
	 * a method when checking the notice styling in a running app.
	 */
	async showSampleNotices(steps = 5, stepMs = 400): Promise<void> {
		notify('Sample information notice');
		notify('Sample success notice', 'success');
		notify('Sample warning notice', 'warn');
		notify('Sample error notice', 'error');
		const progress = notifyProgress('Sample progress');
		for (let i = 1; i <= steps; i++) {
			await new Promise(resolve => setTimeout(resolve, stepMs));
			progress.update('Sample progress', i, steps);
		}
		await new Promise(resolve => setTimeout(resolve, stepMs));
		progress.finish('Sample progress finished');
	}

	// ─────────────────────────────────────────────────────────────────
	// Workspace-Specific Commands
	// ─────────────────────────────────────────────────────────────────

	/**
	 * Register commands to switch to specific workspaces
	 * These are updated whenever workspaces change
	 */
	registerWorkspaceCommands() {
		const workspaces = this.workspaceManager.getWorkspaceNames();

		for (const name of workspaces) {
			const commandId = `switch-to-workspace-${name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;

			// Skip if already registered
			if (this.workspaceCommands.has(commandId)) {
				continue;
			}

			this.addCommand({
				id:   commandId,
				name: `Switch to workspace: ${name}`,
				callback: async () => {
					if (await this.loadWorkspace(name)) {
						notify(`Switched to workspace: ${name}`, 'success');
					}
				}
			});

			this.workspaceCommands.set(commandId, name);
		}
	}

	/**
	 * Refresh workspace commands (call when workspaces are added/renamed/deleted)
	 */
	refreshWorkspaceCommands() {
		// Remove the commands of workspaces that no longer exist (deleted or
		// renamed away), then add any that are missing. A hotkey the user
		// bound to a command is stored by id and survives the removal.
		for (const [commandId, name] of this.workspaceCommands) {
			if (!this.workspaceManager.hasWorkspace(name)) {
				this.removeCommand(commandId);
				this.workspaceCommands.delete(commandId);
			}
		}
		this.registerWorkspaceCommands();
	}

	// ─────────────────────────────────────────────────────────────────
	// Workspace Event Handling
	// ─────────────────────────────────────────────────────────────────

	registerWorkspaceEvents() {
		// Listen for workspace changes
		this.registerEvent(
			this.app.workspace.on('layout-change', () => {
				this.updateStatusBar();
				this.updateTabIndicators();

				// Auto-save on layout change if enabled
				if (this.settings.autoSaveOnLayoutChange) {
					this.handleAutoSaveOnLayoutChange();
				}
			})
		);

		// Listen for workspace open event to restore navigation layout
		this.registerEvent(
			(this.app.workspace as any).on('workspace-open', async (workspaceName: string) => {
				this.debug(`🟢 Workspace opened: ${workspaceName}`);
				await this.afterWorkspaceLoad(workspaceName);
			})
		);
	}

	/**
	 * Handle auto-save on layout change with debouncing
	 */
	handleAutoSaveOnLayoutChange(): void {
		// Don't save during workspace loading
		if (this.isLoadingWorkspace) {
			return;
		}

		// Get active workspace
		const workspaceName = this.workspaceManager.getActiveWorkspace();
		if (!workspaceName) {
			return;
		}

		// Debounce: Clear any pending save
		if (this.autoSaveTimeout) {
			clearTimeout(this.autoSaveTimeout);
		}

		// Schedule save after 2 seconds of no layout changes
		this.autoSaveTimeout = setTimeout(async () => {
			// Re-resolve at fire time: the name captured at schedule time may
			// have been deleted or switched away from during the debounce
			// window, and saveWorkspace would silently re-create the deleted
			// workspace (and, via its set-active side effect, steal activation).
			// Found live by the CDP suite: teardown-deleted verification
			// workspaces kept resurrecting ~2s after the run.
			this.autoSaveTimeout = null;
			// A switch is in flight: the layout on screen is half-built and
			// the active name still points at the workspace being left, so a
			// save now would write the wrong layout under it.
			if (this.isLoadingWorkspace) {
				return;
			}
			const current = this.workspaceManager.getActiveWorkspace();
			if (!current || !this.workspaceManager.hasWorkspace(current)) {
				return;
			}
			this.debug(`💾 Auto-saving workspace "${current}" after layout change`);

			try {
				await this.saveNavigationLayout(current);
				const saveFolderState = this.settings.rememberNavigationLayout;
				await this.workspaceManager.saveWorkspace(current, saveFolderState);
				await this.saveSettings();
			} catch (error) {
				console.error('[Workspace Navigator] Auto-save failed:', error);
			}
		}, 2000);
	}

	// ─────────────────────────────────────────────────────────────────
	// Pinned Sidebar Views
	// ─────────────────────────────────────────────────────────────────

	/**
	 * Add every configured pinned view the current layout lacks, as a
	 * background sidebar tab: no sidebar expand, no focus steal, existing
	 * tabs untouched. Returns how many leaves were added. A pin whose view
	 * type has no registered view (its plugin is missing or disabled) is
	 * skipped — otherwise every workspace would collect a permanent
	 * "plugin no longer active" placeholder.
	 */
	async ensurePinnedViews(): Promise<number> {
		const pins = this.settings.pinnedViews;
		if (!pins || pins.length === 0) {
			return 0;
		}
		let added = 0;
		for (const pin of pins) {
			if (!pin?.viewType) {
				continue;
			}
			const registered = (this.app as any).viewRegistry?.viewByType?.[pin.viewType];
			if (!registered) {
				this.debug(`Pinned view "${pin.viewType}" has no registered view; skipping`);
				continue;
			}
			if (this.app.workspace.getLeavesOfType(pin.viewType).length > 0) {
				continue;
			}
			const leaf = pin.side === 'left'
				? this.app.workspace.getLeftLeaf(false)
				: this.app.workspace.getRightLeaf(false);
			if (!leaf) {
				continue;
			}
			await leaf.setViewState({ type: pin.viewType, active: false });
			added++;
		}
		return added;
	}

	// ─────────────────────────────────────────────────────────────────
	// Navigation Layout Memory System
	// ─────────────────────────────────────────────────────────────────

	/**
	 * Capture current navigation layout state (sidebar state only)
	 * Note: Folder expansion state is handled via workspace data injection
	 */
	async getCurrentNavigationLayout(): Promise<NavigationLayoutState> {
		const workspace = this.app.workspace;
		const leftSplit  = workspace.leftSplit;
		const rightSplit = workspace.rightSplit;

		return {
			leftSidebarOpen:   leftSplit && leftSplit.collapsed === false,
			rightSidebarOpen:  rightSplit && rightSplit.collapsed === false,
			leftSidebarTab:    (leftSplit as any)?.getActiveLeaf?.()?.getViewState?.()?.type || null,
			rightSidebarTab:   (rightSplit as any)?.getActiveLeaf?.()?.getViewState?.()?.type || null,
			leftSidebarWidth:  leftSplit ? (leftSplit as any).containerEl?.offsetWidth : null,
			rightSidebarWidth: rightSplit ? (rightSplit as any).containerEl?.offsetWidth : null,
		};
	}

	/**
	 * Save navigation layout for a workspace
	 */
	async saveNavigationLayout(workspaceName: string) {
		if (!this.settings.rememberNavigationLayout) {
			return;
		}

		const layout = await this.getCurrentNavigationLayout();
		this.navigationLayouts.set(workspaceName, layout);

		// Persist through saveSettings(), which serializes on saveQueue AND
		// includes workspaceStorage. Writing a partial { settings, navigationLayouts }
		// payload directly via saveData() here previously raced the queue and could
		// land last, persisting a data.json with NO workspaceStorage — losing every
		// saved workspace on next load.
		await this.saveSettings();
	}

	/**
	 * Restore navigation layout for a workspace (sidebar state only)
	 * Note: Folder expansion state is handled via workspace data injection
	 */
	async restoreNavigationLayout(workspaceName: string) {
		if (!this.settings.rememberNavigationLayout || this.settings.maintainLayoutAcrossWorkspaces) {
			return;
		}

		const layout = this.navigationLayouts.get(workspaceName);
		if (!layout) {
			return;
		}

		const workspace = this.app.workspace;
		const leftSplit  = workspace.leftSplit;
		const rightSplit = workspace.rightSplit;

		// Restore sidebar states
		if (leftSplit && typeof leftSplit.collapsed !== 'undefined') {
			if (layout.leftSidebarOpen && leftSplit.collapsed) {
				workspace.leftSplit.expand();
			} else if (!layout.leftSidebarOpen && !leftSplit.collapsed) {
				workspace.leftSplit.collapse();
			}
		}

		if (rightSplit && typeof rightSplit.collapsed !== 'undefined') {
			if (layout.rightSidebarOpen && rightSplit.collapsed) {
				workspace.rightSplit.expand();
			} else if (!layout.rightSidebarOpen && !rightSplit.collapsed) {
				workspace.rightSplit.collapse();
			}
		}
	}

	// ─────────────────────────────────────────────────────────────────
	// Workspace Loading Hooks
	// ─────────────────────────────────────────────────────────────────

	beforeWorkspaceLoad() {
		this.isLoadingWorkspace = true;
		// Drop any pending layout-change save: it was scheduled for the
		// workspace being left and must not fire against the incoming layout.
		if (this.autoSaveTimeout) {
			clearTimeout(this.autoSaveTimeout);
			this.autoSaveTimeout = null;
		}
	}

	async afterWorkspaceLoad(name: string) {
		// Restore sidebar states (folder state is handled via workspace data injection).
		// finally{} guarantees the loading flag is cleared even if restore throws —
		// otherwise a stuck flag permanently disables layout-change auto-save.
		try {
			await this.restoreNavigationLayout(name);
		} finally {
			this.isLoadingWorkspace = false;
			this.updateStatusBar();
			this.updateWorkspaceDataAttribute(name);
			// Re-render the sidebar so its active marker (highlight + checkmark)
			// follows switches made from anywhere — the switcher modal, the
			// last-workspace toggle, commands — not just sidebar clicks.
			this.refreshSidebarView();
		}

		// Pinned sidebar views: runs after the sidebar-state restore (so a
		// restored collapse cannot hide the add) and after the loading flag
		// clears. The explicit save below is the persistence guarantee: the
		// leaf-add's own layout-change may fire inside the suppressed window.
		try {
			const added = await this.ensurePinnedViews();
			if (added > 0) {
				await this.saveNavigationLayout(name);
				await this.workspaceManager.saveWorkspace(name, this.settings.rememberNavigationLayout);
				await this.saveSettings();
				this.debug(`Pinned views: added ${added} to "${name}" and saved`);
			}
		} catch (err) {
			console.error('[Workspace Navigator] Failed to apply pinned views:', err);
		}
	}

	/**
	 * Update body data-workspace-name attribute for CSS theming
	 */
	updateWorkspaceDataAttribute(workspaceName: string | null) {
		const body = document.body;

		if (workspaceName) {
			body.setAttribute('data-workspace-name', workspaceName);
			this.debug(`Set data-workspace-name="${workspaceName}"`);
		} else {
			body.removeAttribute('data-workspace-name');
			this.debug('Removed data-workspace-name attribute');
		}
	}

	/**
	 * Public method to load a workspace with navigation handling
	 */
	async loadWorkspace(name: string): Promise<boolean> {
		// Refuse a missing workspace up front. The manager returns quietly for
		// one without firing workspace-open, which is the only thing that
		// clears the loading flag, so auto-save stayed off for the session.
		if (!this.workspaceManager.hasWorkspace(name)) {
			notify(`Workspace "${name}" not found`, 'error');
			return false;
		}

		const restoreFolderState = this.settings.rememberNavigationLayout &&
		                           !this.settings.maintainLayoutAcrossWorkspaces;

		// Remember the workspace we're leaving so "switch to last workspace" can
		// bounce back to it (and repeated toggles ping-pong between the two).
		const outgoing = this.workspaceManager.getActiveWorkspace();
		if (outgoing && outgoing !== name) {
			this.previousWorkspace = outgoing;
		}

		this.beforeWorkspaceLoad();
		try {
			await this.workspaceManager.loadWorkspace(name, restoreFolderState);
		} catch (err) {
			// Don't leave the loading flag stuck on if the load throws —
			// that would permanently suppress layout-change auto-save.
			this.isLoadingWorkspace = false;
			throw err;
		}
		await this.saveSettings(); // Save after loading
		return true;
	}

	/**
	 * Shared send-a-file-to-another-workspace implementation for the command
	 * palette and file-menu paths. Verifies the file still exists, writes the
	 * correct view type for non-markdown files, persists the removal from the
	 * current workspace's saved layout when a live tab is closed (otherwise
	 * the "moved" file resurrects on the next switch-back with auto-save off),
	 * and reports honestly: "Moved" only when a tab was closed here, "Sent"
	 * when nothing was.
	 */
	async sendFileToWorkspace(targetWorkspace: string, filePath: string, leaf: WorkspaceLeaf | null, andSwitch: boolean): Promise<void> {
		if (!(this.app.vault.getAbstractFileByPath(filePath) instanceof TFile)) {
			notify(`File not found: ${filePath}`, 'error');
			return;
		}
		const displayName = filePath.split('/').pop() || filePath;

		const viewType = (leaf?.view as any)?.getViewType?.() || WorkspaceManager.viewTypeForPath(filePath);
		const success = this.workspaceManager.addFileToWorkspace(targetWorkspace, filePath, viewType);
		if (!success) {
			notify(`Failed to add file to workspace "${targetWorkspace}"`, 'error');
			return;
		}

		if (leaf) {
			// Closing the tab here makes this a move; persist it in the current
			// workspace's saved layout too.
			leaf.detach();
			const current = this.workspaceManager.getActiveWorkspace();
			if (current) {
				this.workspaceManager.removeFileFromWorkspace(current, filePath);
			}
		}

		await this.saveSettings();
		this.updateTabIndicators();
		this.refreshSidebarView();
		notify(`${leaf ? 'Moved' : 'Sent'} "${displayName}" to workspace "${targetWorkspace}"`, 'success');

		if (andSwitch) {
			await this.loadWorkspace(targetWorkspace);
			notify(`Switched to workspace: ${targetWorkspace}`, 'success');
		}
	}

	/**
	 * Reveal a note in the workspace it belongs to: look up which workspaces
	 * contain it, switch to the winner, and focus the note.
	 *
	 * Policy (decided 2026-08-26): most-recently-used candidate wins, with the
	 * alternatives reported; if the CURRENT workspace already contains the
	 * note, no switch happens; if NO workspace contains it, the note opens in
	 * the current workspace and the result says so. Used by the "Switch to
	 * workspace containing current note" command and the local HTTP API.
	 */
	/**
	 * Resolve a caller-supplied path to a real file, forgivingly: exact
	 * vault-root-relative path first, then Obsidian's wikilink resolver, which
	 * handles sub-vault-relative paths and bare note names ("Ryan Heath").
	 * Field-reported 2026-08-26: callers working inside a sub-vault naturally
	 * omit the sub-vault prefix, and a hard miss there is just unfriendly.
	 */
	resolveNotePath(filePath: string): { file: any; resolvedPath: string } | null {
		const exact = this.app.vault.getAbstractFileByPath(filePath);
		if (exact && 'extension' in exact) return { file: exact, resolvedPath: filePath };
		const linkpath = filePath.replace(/\.md$/i, '');
		const viaLink = this.app.metadataCache.getFirstLinkpathDest(linkpath, '');
		if (viaLink) return { file: viaLink, resolvedPath: viaLink.path };
		return null;
	}

	async revealNote(filePath: string): Promise<{
		error?: string;
		path: string;
		resolvedPath?: string;
		workspace: string | null;
		switched: boolean;
		inNoWorkspace: boolean;
		alternatives: string[];
	}> {
		const resolved = this.resolveNotePath(filePath);
		if (!resolved) {
			return { error: `no file matches ${JSON.stringify(filePath)} (paths are vault-root-relative; partial paths and note names are resolved when unambiguous)`, path: filePath, workspace: null, switched: false, inNoWorkspace: false, alternatives: [] };
		}
		const file = resolved.file;
		filePath = resolved.resolvedPath;

		const mgr = this.workspaceManager;
		const current = mgr.getActiveWorkspace();
		const candidates = mgr.sortByMostRecentlyUsed(mgr.getWorkspacesWithFile(filePath));

		let target: string | null = null;
		let switched = false;
		if (candidates.length === 0) {
			target = current;  // open here, report inNoWorkspace
		} else if (current && candidates.includes(current)) {
			target = current;  // already home; no switch
		} else {
			target = candidates[0];  // MRU wins
			await this.switchToWorkspace(target);
			switched = true;
		}

		// Focus an existing tab for the note if the (possibly just-loaded)
		// layout has one; otherwise open it in the active leaf.
		let leaf: WorkspaceLeaf | null = null;
		this.app.workspace.iterateAllLeaves((l) => {
			if (!leaf && leafFilePath(l) === filePath) leaf = l;
		});
		if (leaf) {
			this.app.workspace.revealLeaf(leaf);
			this.app.workspace.setActiveLeaf(leaf, { focus: true });
		} else {
			await this.app.workspace.getLeaf(false).openFile(file as any);
		}

		return {
			path: filePath,
			resolvedPath: filePath,
			workspace: target,
			switched,
			inNoWorkspace: candidates.length === 0,
			alternatives: candidates.filter((c) => c !== target),
		};
	}

	/**
	 * User-facing switch: saves the outgoing workspace first (when auto-save
	 * on switch is enabled), then loads the target and announces it. Matches
	 * the sidebar's click-to-switch semantics.
	 */
	async switchToWorkspace(name: string) {
		if (this.settings.autoSaveOnSwitch) {
			const current = this.workspaceManager.getActiveWorkspace();
			if (current && current !== name) {
				await this.saveNavigationLayout(current);
				const saveFolderState = this.settings.rememberNavigationLayout;
				await this.workspaceManager.saveWorkspace(current, saveFolderState);
			}
		}

		await this.loadWorkspace(name);
		notify(`Switched to: ${name}`, 'success');
	}

	// ─────────────────────────────────────────────────────────────────
	// Status Bar UI
	// ─────────────────────────────────────────────────────────────────

	updateStatusBar() {
		if (!this.settings.showStatusBar) {
			if (this.statusBarItem) {
				this.statusBarItem.remove();
				this.statusBarItem = null;
			}
			return;
		}

		if (!this.statusBarItem) {
			this.statusBarItem = this.addStatusBarItem();
			this.statusBarItem.addClass('wn-status');

			// Add icon
			const icon = this.statusBarItem.createSpan('wn-status-icon');
			setIcon(icon, 'layout-template');

			// Add text element
			this.statusBarItem.createSpan('wn-status-text');

			// Add click handler
			this.statusBarItem.addEventListener('click', async (evt: MouseEvent) => {
				// Shift+Click to save current workspace
				if (evt.shiftKey) {
					const workspaceName = this.workspaceManager.getActiveWorkspace();
					if (workspaceName) {
						await this.saveNavigationLayout(workspaceName);
						const saveFolderState = this.settings.rememberNavigationLayout;
						await this.workspaceManager.saveWorkspace(workspaceName, saveFolderState);
						await this.saveSettings();
						notify(`Saved workspace: ${workspaceName}`, 'success');
					}
					return;
				}

				// Regular click opens modal
				new WorkspaceSwitcherModal(this.app, this).open();
			});
		}

		const workspaceName = this.workspaceManager.getActiveWorkspace();
		const group = workspaceName ? this.workspaceManager.getWorkspaceGroup(workspaceName) : null;

		// Update icon: prefer the active workspace's own icon, then its group's.
		// With neither, hide the icon entirely — the fallback glyph just reads
		// as an empty square at text size. Colors follow the same precedence.
		const iconEl = this.statusBarItem.querySelector('.wn-status-icon') as HTMLElement;
		if (iconEl) {
			const workspaceIcon = workspaceName ? this.workspaceManager.getWorkspaceIcon(workspaceName) : null;
			const groupIcon = group ? this.workspaceManager.getGroupIcon(group) : null;
			const resolvedIcon = workspaceIcon || groupIcon;

			if (resolvedIcon) {
				iconEl.style.display = '';
				setIcon(iconEl, resolvedIcon);

				const workspaceColor = workspaceName ? this.workspaceManager.getWorkspaceIconColor(workspaceName) : null;
				const groupColor = group ? this.workspaceManager.getGroupIconColor(group) : null;
				// Only inherit a color from whichever source supplied the icon.
				const resolvedColor = workspaceIcon ? workspaceColor : groupColor;
				iconEl.style.color = resolvedColor || '';
			} else {
				iconEl.style.display = 'none';
			}
		}

		// Update text
		const textEl = this.statusBarItem.querySelector('.wn-status-text') as HTMLElement;
		if (textEl) {
			if (!workspaceName) {
				textEl.setText('No workspace');
			} else if (this.settings.showGroupInStatusBar) {
				textEl.setText(group ? `${this.workspaceManager.getGroupFullLabel(group)} › ${workspaceName}` : workspaceName);
			} else {
				textEl.setText(workspaceName);
			}
		}
	}

	// ─────────────────────────────────────────────────────────────────
	// Tab Indicators (show when file is open in other workspaces)
	// ─────────────────────────────────────────────────────────────────

	updateTabIndicators() {
		const activeWorkspace = this.workspaceManager.getActiveWorkspace();
		if (!activeWorkspace) return;

		// Iterate through all leaves
		this.app.workspace.iterateAllLeaves((leaf: any) => {
			// Only process leaves showing a file (background tabs included)
			const path = leafFilePath(leaf);
			if (!path) return;

			const tabHeader = leaf.tabHeaderEl;
			if (!tabHeader) return;

			// Check if this file is open in other workspaces
			const otherWorkspaces = this.workspaceManager.getWorkspacesWithFile(
				path,
				activeWorkspace
			);

			// Remove existing indicator
			const existingIndicator = tabHeader.querySelector('.wn-tab-indicator');
			if (existingIndicator) {
				existingIndicator.remove();
			}

			// Add indicator if file is in other workspaces
			if (otherWorkspaces.length > 0) {
				const indicator = document.createElement('div');
				indicator.addClass('wn-tab-indicator');

				// Show count if more than one
				if (otherWorkspaces.length > 1) {
					indicator.textContent = otherWorkspaces.length.toString();
				} else {
					setIcon(indicator, 'layers');
				}

				// Set tooltip (aria-label only, remove any title from setIcon)
				indicator.removeAttribute('title');
				indicator.setAttribute('aria-label', `Also open in: ${otherWorkspaces.join(', ')}`);

				// Insert after the icon, before the title
				const tabHeaderInner = tabHeader.querySelector('.workspace-tab-header-inner');
				if (tabHeaderInner) {
					tabHeaderInner.insertBefore(indicator, tabHeaderInner.firstChild);
				} else {
					tabHeader.appendChild(indicator);
				}
			}
		});
	}
}
