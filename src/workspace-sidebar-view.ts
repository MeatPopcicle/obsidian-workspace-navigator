// ═══════════════════════════════════════════════════════════════════════════════
// WORKSPACE NAVIGATOR SIDEBAR VIEW
// Tree view in left sidebar showing all workspaces organized by groups
// ═══════════════════════════════════════════════════════════════════════════════

import { ItemView, WorkspaceLeaf, Menu, setIcon } from 'obsidian';
import { notify } from './notify';
import WorkspaceNavigator from './main';
import { WorkspaceStyleModal, WorkspaceStyleResult, GroupStylePickerModal } from './workspace-modal';
import { leafFilePath } from './workspace-manager';
import { openPluginSettings, GEAR_ICON } from './open-settings';
import { iconSpan } from './icon';
import { createConfirmationDialog } from './confirm-modal';

// ───────────────────────────────────────────────────────────────────────────────
// Constants
// ───────────────────────────────────────────────────────────────────────────────

export const VIEW_TYPE_WORKSPACE_NAVIGATOR = 'workspace-navigator-view';
const NO_GROUP_KEY = '\x00nogroup';

// ───────────────────────────────────────────────────────────────────────────────
// Sidebar View Class
// ───────────────────────────────────────────────────────────────────────────────

export class WorkspaceNavigatorView extends ItemView {
	plugin:              WorkspaceNavigator;
	containerEl:         HTMLElement;
	treeContainer:       HTMLElement;
	headerEl:            HTMLElement;
	collapsedGroups:     Set<string> = new Set();
	// Found groups whose not-created subgroups were asked for (folded into one line otherwise)
	shownEmptyGroups:    Set<string> = new Set();
	collapsedWorkspaces: Set<string> = new Set();

	// Drag state
	draggedItem:       string | null = null;
	draggedType:       'workspace' | 'group' | null = null;

	// File drag state
	draggedFile:          string | null = null;
	draggedFileWorkspace: string | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: WorkspaceNavigator) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_WORKSPACE_NAVIGATOR;
	}

	getDisplayText(): string {
		return 'Workspaces';
	}

	getIcon(): string {
		return 'layout-template';
	}

	// ─────────────────────────────────────────────────────────────────
	// Lifecycle
	// ─────────────────────────────────────────────────────────────────

	async onOpen() {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass('wn-sidebar', 'wn-root');

		// Header with actions
		this.headerEl = container.createDiv('wn-sidebar-header');
		this.createHeaderActions(this.headerEl);

		// Tree container
		this.treeContainer = container.createDiv('wn-sidebar-tree');

		// Start with all workspaces collapsed
		const workspaces = this.plugin.getWorkspaceManager().getWorkspaceNames();
		for (const ws of workspaces) {
			this.collapsedWorkspaces.add(ws);
		}

		// Render initial tree
		this.renderTree();
	}

	async onClose() {
		// Cleanup
	}

	// ─────────────────────────────────────────────────────────────────
	// Header Actions
	// ─────────────────────────────────────────────────────────────────

	createHeaderActions(header: HTMLElement) {
		const actionsContainer = header.createDiv('wn-sidebar-actions');

		// Add group button
		const addGroupBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-action-btn' });
		setIcon(addGroupBtn, 'folder-plus');
		addGroupBtn.setAttribute('aria-label', 'Create new group');
		addGroupBtn.addEventListener('click', () => this.createNewGroup());

		// Add workspace button
		const addWorkspaceBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-action-btn' });
		setIcon(addWorkspaceBtn, 'plus');
		addWorkspaceBtn.setAttribute('aria-label', 'Create new workspace');
		addWorkspaceBtn.addEventListener('click', () => this.createNewWorkspace());

		// Expand/Collapse groups button
		const expandGroupsBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-action-btn' });
		this.updateExpandGroupsButton(expandGroupsBtn);
		expandGroupsBtn.addEventListener('click', () => {
			this.toggleAllGroups();
			this.updateExpandGroupsButton(expandGroupsBtn);
		});

		// Expand/Collapse workspaces (files) button
		const expandWorkspacesBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-action-btn' });
		this.updateExpandWorkspacesButton(expandWorkspacesBtn);
		expandWorkspacesBtn.addEventListener('click', () => {
			this.toggleAllWorkspaceFiles();
			this.updateExpandWorkspacesButton(expandWorkspacesBtn);
		});

		// Style Settings button (only when enabled in settings AND the plugin is installed)
		if (this.plugin.settings.showStyleSettingsInSidebar && this.plugin.isStyleSettingsEnabled()) {
			const styleBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-action-btn' });
			setIcon(styleBtn, 'palette');
			styleBtn.setAttribute('aria-label', 'Open Style Settings');
			styleBtn.addEventListener('click', () => this.plugin.openStyleSettings());
		}

		// Settings button
		// Settings gear: the last header action (rulebook section 5). Nerd Font
		// gear, or Obsidian's own icon when the "Nerd Font glyphs" setting is off.
		const settingsBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-action-btn wn-settings-gear' });
		iconSpan(settingsBtn, GEAR_ICON, this.plugin.settings.nerdFontIcons);
		settingsBtn.setAttribute('aria-label', 'Settings');
		settingsBtn.addEventListener('click', () => {
			if (!openPluginSettings(this.app, this.plugin.manifest.id)) {
				notify('Could not open settings from here. Open Settings, then Workspace Navigator under Community plugins.', 'error');
			}
		});
	}

	updateExpandGroupsButton(btn: HTMLElement) {
		const groups = this.plugin.getWorkspaceManager().getGroups();
		const anyCollapsed = groups.some(g => this.collapsedGroups.has(g)) ||
		                     this.collapsedGroups.has(NO_GROUP_KEY);

		btn.empty();
		if (anyCollapsed) {
			setIcon(btn, 'chevrons-down');
			btn.setAttribute('aria-label', 'Expand all groups');
		} else {
			setIcon(btn, 'chevrons-up');
			btn.setAttribute('aria-label', 'Collapse all groups');
		}
	}

	updateExpandWorkspacesButton(btn: HTMLElement) {
		const workspaces = this.plugin.getWorkspaceManager().getWorkspaceNames();
		const anyCollapsed = workspaces.some(ws => this.collapsedWorkspaces.has(ws));

		btn.empty();
		if (anyCollapsed) {
			setIcon(btn, 'unfold-vertical');
			btn.setAttribute('aria-label', 'Expand all workspace files');
		} else {
			setIcon(btn, 'fold-vertical');
			btn.setAttribute('aria-label', 'Collapse all workspace files');
		}
	}

	toggleAllGroups() {
		const groups      = this.plugin.getWorkspaceManager().getGroups();
		const anyCollapsed = groups.some(g => this.collapsedGroups.has(g)) ||
		                     this.collapsedGroups.has(NO_GROUP_KEY);

		if (anyCollapsed) {
			// Expand all
			this.collapsedGroups.clear();
		} else {
			// Collapse all
			for (const g of groups) {
				this.collapsedGroups.add(g);
			}
			this.collapsedGroups.add(NO_GROUP_KEY);
		}

		this.renderTree();
	}

	toggleAllWorkspaceFiles() {
		const workspaces = this.plugin.getWorkspaceManager().getWorkspaceNames();
		const anyCollapsed = workspaces.some(ws => this.collapsedWorkspaces.has(ws));

		if (anyCollapsed) {
			// Expand all
			this.collapsedWorkspaces.clear();
		} else {
			// Collapse all
			for (const ws of workspaces) {
				this.collapsedWorkspaces.add(ws);
			}
		}

		this.renderTree();
	}

	// ─────────────────────────────────────────────────────────────────
	// Tree Rendering
	// ─────────────────────────────────────────────────────────────────

	renderTree() {
		this.treeContainer.empty();

		const workspaceManager = this.plugin.getWorkspaceManager();
		const useManualOrder   = this.plugin.settings.manualSortOrder;
		const activeWorkspace  = workspaceManager.getActiveWorkspace();

		// Get all groups (including NO_GROUP_KEY if there are ungrouped workspaces)
		// This method handles both manual and alphabetical ordering
		const allGroups = workspaceManager.getAllGroupsOrdered(useManualOrder);

		// Render each group
		// Found groups come from folders, so there is no group to add by hand.
		const addGroupBtn = this.containerEl.querySelector('.wn-sidebar-action-btn[aria-label="Create new group"]') as HTMLElement | null;
		if (addGroupBtn) addGroupBtn.style.display = workspaceManager.isFoundMode() ? 'none' : '';

		for (const groupName of allGroups) {
			// Found subgroups are drawn under their parent, below.
			if (workspaceManager.getGroupParent(groupName)) continue;
			const el = this.renderGroup(groupName, activeWorkspace, useManualOrder);
			if (el) this.treeContainer.appendChild(el);
			if (!el || this.collapsedGroups.has(groupName)) continue;

			// Under a found group: its subgroups that have workspaces, then the
			// ones with none, folded into one line until asked for (the same
			// order and fold as the switcher).
			const empty: string[] = [];
			for (const sub of workspaceManager.getSubgroups(groupName)) {
				if (workspaceManager.getWorkspacesByGroup(sub).length === 0) {
					empty.push(sub);
					continue;
				}
				const subEl = this.renderGroup(sub, activeWorkspace, useManualOrder);
				if (subEl) this.treeContainer.appendChild(subEl);
			}
			if (empty.length > 1 && !this.shownEmptyGroups.has(groupName)) {
				const more = this.treeContainer.createDiv('wn-sidebar-group is-sub');
				const line = more.createDiv('wn-sidebar-group-header is-more');
				const icon = line.createSpan('wn-sidebar-group-icon is-default');
				setIcon(icon, 'plus');
				const names = empty.map(sub => workspaceManager.getGroupLabel(sub));
				line.createSpan({ cls: 'wn-sidebar-group-name', text: `${empty.length} more not created: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ', ...' : ''}` });
				line.setAttribute('aria-label', `Show the ${empty.length} subgroups of ${workspaceManager.getGroupLabel(groupName)} that have no workspace yet`);
				line.addEventListener('click', () => {
					this.shownEmptyGroups.add(groupName);
					this.renderTree();
				});
			} else {
				for (const sub of empty) {
					const subEl = this.renderGroup(sub, activeWorkspace, useManualOrder);
					if (subEl) this.treeContainer.appendChild(subEl);
				}
			}
		}

		// If no groups at all, still show ungrouped workspaces
		if (allGroups.length === 0) {
			const ungrouped = workspaceManager.getWorkspacesByGroup(null);
			if (ungrouped.length > 0) {
				const el = this.renderGroup(NO_GROUP_KEY, activeWorkspace, useManualOrder);
				if (el) this.treeContainer.appendChild(el);
			}
		}

		// First-run empty state: nothing exists yet, so give the user their
		// next action instead of a blank panel.
		if (workspaceManager.getWorkspaceNames().length === 0 && workspaceManager.getGroups().length === 0) {
			const empty = this.treeContainer.createDiv('wn-sidebar-empty');
			const iconEl = empty.createDiv('wn-sidebar-empty-icon');
			setIcon(iconEl, 'layout-template');
			empty.createDiv({ cls: 'wn-sidebar-empty-hint', text: 'No workspaces yet. Save your current layout to get started.' });
			const cta = empty.createEl('button', { cls: 'mod-cta', text: 'Create workspace' });
			cta.addEventListener('click', () => this.createNewWorkspace());
		}
	}

	/**
	 * Re-render a single group's subtree in place instead of rebuilding the
	 * whole tree. Used by collapse/expand toggles — the common, high-frequency
	 * interactions — so toggling one group no longer tears down and rebuilds
	 * every other group/workspace/file and its listeners. Produces the exact
	 * same DOM renderGroup() would, just scoped. Falls back to a full render if
	 * the group element isn't found (e.g. it just appeared/disappeared).
	 */
	rerenderGroup(groupName: string) {
		const existing = this.treeContainer.querySelector(
			`.wn-sidebar-group[data-group-name="${CSS.escape(groupName)}"]`
		) as HTMLElement | null;
		if (!existing) {
			this.renderTree();
			return;
		}
		const workspaceManager = this.plugin.getWorkspaceManager();
		const useManualOrder   = this.plugin.settings.manualSortOrder;
		const activeWorkspace  = workspaceManager.getActiveWorkspace();
		const fresh = this.renderGroup(groupName, activeWorkspace, useManualOrder);
		if (fresh) {
			existing.replaceWith(fresh);
		} else {
			existing.remove();  // group no longer renders (e.g. emptied "No Group")
		}
	}

	// Builds a group's subtree as a detached element and returns it (or null if
	// the group should not render). Detached so callers can either append it
	// (full render) or swap it in place (incremental re-render on toggle).
	renderGroup(groupName: string, activeWorkspace: string | null, useManualOrder: boolean): HTMLElement | null {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const isNoGroup        = groupName === NO_GROUP_KEY;
		const displayName      = workspaceManager.getGroupLabel(groupName);
		// Found groups (see found-groups.ts) are named and ordered by their
		// folders: no rename, no delete, no reordering.
		const isFound          = workspaceManager.isFoundGroup(groupName);
		// A found group with no workspace yet: its header says "not created"
		// and a click on it creates the workspace and switches to it.
		let isUncreated        = false;
		const isCollapsed      = this.collapsedGroups.has(groupName);

		// Get workspaces in this group
		const workspaces = isNoGroup
			? workspaceManager.getWorkspacesByGroup(null)
			: workspaceManager.getWorkspacesByGroup(groupName);

		// Show empty named groups (they're explicitly created by the user)
		// Only skip empty "No Group" if there are no ungrouped workspaces
		if (workspaces.length === 0 && isNoGroup) return null;
		isUncreated = isFound && workspaces.length === 0;

		// Group container (detached; caller inserts it)
		const groupContainer = createDiv('wn-sidebar-group');
		if (workspaceManager.getGroupParent(groupName)) groupContainer.addClass('is-sub');
		groupContainer.dataset.groupName = groupName;

		// Group header
		const groupHeader = groupContainer.createDiv('wn-sidebar-group-header');
		groupHeader.dataset.groupName = groupName;

		// Make draggable if manual order
		if (useManualOrder && !isNoGroup && !isFound) {
			groupHeader.draggable = true;
			groupHeader.addEventListener('dragstart', (evt) => this.onGroupDragStart(evt, groupName));
			groupHeader.addEventListener('dragend', () => this.onDragEnd());
		}

		// Drop target for groups
		groupHeader.addEventListener('dragover', (evt) => this.onGroupDragOver(evt, groupName));
		groupHeader.addEventListener('drop', (evt) => this.onGroupDrop(evt, groupName));
		groupHeader.addEventListener('dragleave', (evt) => this.onDragLeave(evt));

		// Chevron
		const chevron = groupHeader.createSpan('wn-sidebar-chevron');
		setIcon(chevron, isCollapsed ? 'chevron-right' : 'chevron-down');
		chevron.addEventListener('click', (evt) => {
			evt.stopPropagation();
			this.toggleGroup(groupName);
		});

		// Group icon
		const iconSpan = groupHeader.createSpan('wn-sidebar-group-icon');
		const groupIcon = workspaceManager.getGroupIcon(groupName);
		if (groupIcon) {
			setIcon(iconSpan, groupIcon);
			const iconColor = workspaceManager.getGroupIconColor(groupName);
			if (iconColor) iconSpan.style.color = iconColor;
		} else {
			setIcon(iconSpan, 'folder');
			iconSpan.addClass('is-default');
		}

		// Group name
		const nameSpan = groupHeader.createSpan('wn-sidebar-group-name');
		nameSpan.textContent = displayName;

		// Apply group text styling
		const groupColor  = workspaceManager.getGroupColor(groupName);
		const groupBold   = workspaceManager.getGroupBold(groupName);
		const groupItalic = workspaceManager.getGroupItalic(groupName);
		if (groupColor) nameSpan.style.color = groupColor;
		if (groupBold) nameSpan.style.fontWeight = 'bold';
		if (groupItalic) nameSpan.style.fontStyle = 'italic';

		// Count badge for collapsed groups
		if (isCollapsed) {
			const countBadge = groupHeader.createSpan('wn-sidebar-count');
			countBadge.textContent = `(${workspaces.length})`;
		}

		if (isUncreated) {
			groupHeader.addClass('is-uncreated');
			groupHeader.createSpan({ cls: 'wn-uncreated-tag', text: 'not created' });
			groupHeader.setAttribute('aria-label', `Create a workspace for ${workspaceManager.getGroupFullLabel(groupName)} and switch to it`);
		}

		// Action buttons container
		const actionsContainer = groupHeader.createDiv('wn-sidebar-group-actions');

		// Edit button (pencil)
		const editBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-item-btn' });
		setIcon(editBtn, 'pencil');
		editBtn.setAttribute('aria-label', isNoGroup ? 'Edit ungrouped style' : 'Edit group');
		editBtn.addEventListener('click', (evt) => {
			evt.stopPropagation();
			this.editGroup(groupName);
		});

		// Delete button (trash) - only for hand-made named groups
		if (!isNoGroup && !isFound) {
			const deleteBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-item-btn wn-sidebar-delete-btn' });
			setIcon(deleteBtn, 'trash-2');
			deleteBtn.setAttribute('aria-label', 'Delete group');
			deleteBtn.addEventListener('click', (evt) => {
				evt.stopPropagation();
				this.deleteGroup(groupName);
			});
		}

		// Context menu for group
		groupHeader.addEventListener('contextmenu', (evt) => {
			evt.preventDefault();
			this.showGroupContextMenu(evt, groupName);
		});

		// Click to toggle, or to create the workspace of a found group that has none
		groupHeader.addEventListener('click', () => {
			if (isUncreated) void this.plugin.createWorkspaceForGroup(groupName);
			else this.toggleGroup(groupName);
		});

		// Workspaces container (collapsible)
		if (!isCollapsed) {
			const workspacesContainer = groupContainer.createDiv('wn-sidebar-workspaces');

			// The body's indent padding isn't covered by any row, so without its
			// own dragover preventDefault a drop there is silently discarded by
			// the browser. Accept it as a drop into this group; drops on rows
			// are left to the row handlers.
			workspacesContainer.addEventListener('dragover', (evt) => {
				if ((evt.target as HTMLElement).closest('.wn-sidebar-item')) return;
				if (this.draggedType !== 'workspace') return;
				evt.preventDefault();
				evt.dataTransfer!.dropEffect = 'move';
			});
			workspacesContainer.addEventListener('drop', (evt) => {
				if ((evt.target as HTMLElement).closest('.wn-sidebar-item')) return;
				this.onGroupDrop(evt, groupName);
			});

			// Get workspaces with proper ordering (handles both manual and alphabetical)
			const realGroup = isNoGroup ? null : groupName;
			const sortedWorkspaces = workspaceManager.getWorkspacesByGroupOrdered(realGroup, useManualOrder);

			for (const wsName of sortedWorkspaces) {
				this.renderWorkspaceItem(workspacesContainer, wsName, activeWorkspace, useManualOrder, groupName);
			}
		}

		return groupContainer;
	}

	renderWorkspaceItem(
		container:       HTMLElement,
		workspaceName:   string,
		activeWorkspace: string | null,
		useManualOrder:  boolean,
		groupName:       string
	) {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const isActive         = workspaceName === activeWorkspace;

		// Workspace container (holds header + files)
		const wsContainer = container.createDiv('wn-sidebar-ws-container');
		wsContainer.dataset.workspaceName = workspaceName;

		// Workspace header row
		const item = wsContainer.createDiv('wn-sidebar-item');
		item.dataset.workspaceName = workspaceName;
		// Structural emphasis (bar + fill) only when the setting is on; the
		// checkmark below is added regardless so "active" is always identifiable.
		if (isActive && this.plugin.settings.highlightActiveWorkspace) item.addClass('is-active');

		// Make draggable if manual order
		if (useManualOrder) {
			item.draggable = true;
			item.addEventListener('dragstart', (evt) => this.onWorkspaceDragStart(evt, workspaceName));
			item.addEventListener('dragend', () => this.onDragEnd());
		}

		// Drop target
		item.addEventListener('dragover', (evt) => this.onWorkspaceDragOver(evt, workspaceName, groupName));
		item.addEventListener('drop', (evt) => this.onWorkspaceDrop(evt, workspaceName, groupName));
		item.addEventListener('dragleave', (evt) => this.onDragLeave(evt));

		// Get open files for this workspace
		const openFiles = workspaceManager.getOpenFilesInWorkspace(workspaceName);
		const isWsCollapsed = this.collapsedWorkspaces.has(workspaceName);

		// Chevron for expanding/collapsing files list (only if has files)
		if (openFiles.length > 0) {
			const chevron = item.createSpan('wn-sidebar-ws-chevron');
			setIcon(chevron, isWsCollapsed ? 'chevron-right' : 'chevron-down');
			chevron.addEventListener('click', (evt) => {
				evt.stopPropagation();
				this.toggleWorkspaceFiles(workspaceName);
			});
		} else {
			// Spacer for alignment when no files
			item.createSpan('wn-sidebar-ws-chevron-spacer');
		}

		// Icon (always show - default if not set)
		const iconSpan = item.createSpan('wn-sidebar-item-icon');
		const wsIcon   = workspaceManager.getWorkspaceIcon(workspaceName);
		if (wsIcon) {
			setIcon(iconSpan, wsIcon);
			const iconColor = workspaceManager.getWorkspaceIconColor(workspaceName);
			if (iconColor) iconSpan.style.color = iconColor;
		} else {
			// Default icon for workspaces without a custom icon
			setIcon(iconSpan, 'layout-dashboard');
			iconSpan.addClass('is-default');
		}

		// Name
		const nameSpan = item.createSpan('wn-sidebar-item-name');
		nameSpan.textContent = workspaceName;

		// Apply workspace text styling
		const wsStyle = workspaceManager.getWorkspaceNameStyle(workspaceName);
		if (wsStyle.color) nameSpan.style.color = wsStyle.color;
		if (wsStyle.bold) nameSpan.style.fontWeight = 'bold';
		if (wsStyle.italic) nameSpan.style.fontStyle = 'italic';

		// Active-workspace marker — an explicit checkmark for "you are here"
		if (isActive) {
			const activeCheck = item.createSpan('wn-sidebar-active-check');
			setIcon(activeCheck, 'check');
			activeCheck.setAttribute('aria-label', 'Current workspace');
		}

		// File count badge
		if (openFiles.length > 0) {
			const countBadge = item.createSpan('wn-sidebar-file-count');
			countBadge.textContent = `(${openFiles.length})`;
		}

		// Action buttons container
		const actionsContainer = item.createDiv('wn-sidebar-item-actions');

		// Edit button (pencil)
		const editBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-item-btn' });
		setIcon(editBtn, 'pencil');
		editBtn.setAttribute('aria-label', 'Edit workspace');
		editBtn.addEventListener('click', (evt) => {
			evt.stopPropagation();
			this.editWorkspace(workspaceName);
		});

		// Delete button (trash)
		const deleteBtn = actionsContainer.createEl('button', { cls: 'wn-sidebar-item-btn wn-sidebar-delete-btn' });
		setIcon(deleteBtn, 'trash-2');
		deleteBtn.setAttribute('aria-label', 'Delete workspace');
		deleteBtn.addEventListener('click', (evt) => {
			evt.stopPropagation();
			this.deleteWorkspace(workspaceName);
		});

		// Click to switch workspace
		item.addEventListener('click', async (evt) => {
			// Don't switch if clicking on action buttons or chevron
			if ((evt.target as HTMLElement).closest('.wn-sidebar-item-actions')) return;
			if ((evt.target as HTMLElement).closest('.wn-sidebar-ws-chevron')) return;

			// Save current workspace before switching if auto-save is enabled
			if (this.plugin.settings.autoSaveOnSwitch) {
				const current = workspaceManager.getActiveWorkspace();
				if (current) {
					await this.plugin.saveNavigationLayout(current);
					const saveFolderState = this.plugin.settings.rememberNavigationLayout;
					await workspaceManager.saveWorkspace(current, saveFolderState);
				}
			}

			await this.plugin.loadWorkspace(workspaceName);
			notify(`Switched to: ${workspaceName}`, 'success');
			this.renderTree();
		});

		// Context menu
		item.addEventListener('contextmenu', (evt) => {
			evt.preventDefault();
			this.showWorkspaceContextMenu(evt, workspaceName);
		});

		// Set up as drop target for files
		this.setupWorkspaceDropTarget(item, workspaceName);

		// Render open files list (if expanded and has files)
		if (openFiles.length > 0 && !isWsCollapsed) {
			const filesContainer = wsContainer.createDiv('wn-sidebar-files');

			for (let i = 0; i < openFiles.length; i++) {
				this.renderFileItem(filesContainer, openFiles[i], workspaceName, isActive, i);
			}
		}
	}

	renderFileItem(container: HTMLElement, filePath: string, workspaceName: string, isActiveWorkspace: boolean, fileIndex: number) {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const fileName = filePath.split('/').pop() || filePath;
		const baseName = fileName.replace(/\.md$/, '');

		const fileItem = container.createDiv('wn-sidebar-file-item');
		fileItem.dataset.filePath = filePath;
		fileItem.dataset.workspaceName = workspaceName;
		fileItem.dataset.fileIndex = String(fileIndex);

		// Make draggable
		fileItem.draggable = true;
		fileItem.addEventListener('dragstart', (evt) => this.onFileDragStart(evt, filePath, workspaceName));
		fileItem.addEventListener('dragend', () => this.onDragEnd());

		// Drop target for reordering within same workspace
		fileItem.addEventListener('dragover', (evt) => this.onFileDragOver(evt, filePath, workspaceName));
		fileItem.addEventListener('drop', (evt) => this.onFileDrop(evt, filePath, workspaceName));
		fileItem.addEventListener('dragleave', (evt) => {
			fileItem.removeClass('drop-above', 'drop-below');
		});

		// File icon
		const iconSpan = fileItem.createSpan('wn-sidebar-file-icon');
		setIcon(iconSpan, 'file-text');

		// File name
		const nameSpan = fileItem.createSpan('wn-sidebar-file-name');
		nameSpan.textContent = baseName;
		nameSpan.setAttribute('aria-label', filePath);

		// Check if file exists in other workspaces
		const otherWorkspaces = workspaceManager.getWorkspacesWithFile(filePath, workspaceName);
		if (otherWorkspaces.length > 0) {
			const dupIndicator = fileItem.createSpan('wn-sidebar-file-dup');
			if (otherWorkspaces.length === 1) {
				setIcon(dupIndicator, 'layers');
			} else {
				dupIndicator.textContent = `${otherWorkspaces.length + 1}`;
			}
			dupIndicator.setAttribute('aria-label', `Also in: ${otherWorkspaces.join(', ')}`);
		}

		// Click to open file (only in active workspace)
		if (isActiveWorkspace) {
			fileItem.addClass('is-clickable');
			fileItem.addEventListener('click', async (evt) => {
				// Don't open if dragging
				if (this.draggedFile) return;
				const file = this.app.vault.getAbstractFileByPath(filePath);
				if (file) {
					await this.app.workspace.openLinkText(filePath, '', false);
				}
			});
		}

		// Context menu for file
		fileItem.addEventListener('contextmenu', (evt) => {
			evt.preventDefault();
			this.showFileContextMenu(evt, filePath, workspaceName);
		});
	}

	onFileDragOver(evt: DragEvent, targetFilePath: string, targetWorkspace: string) {
		if (!this.draggedFile) return;

		// If same workspace, allow reordering
		if (this.draggedFileWorkspace === targetWorkspace && this.draggedFile !== targetFilePath) {
			evt.preventDefault();
			evt.dataTransfer!.dropEffect = 'move';

			const fileItem = (evt.target as HTMLElement).closest('.wn-sidebar-file-item') as HTMLElement;
			if (!fileItem) return;

			const rect   = fileItem.getBoundingClientRect();
			const middle = rect.top + rect.height / 2;

			fileItem.removeClass('drop-above', 'drop-below');
			if (evt.clientY < middle) {
				fileItem.addClass('drop-above');
			} else {
				fileItem.addClass('drop-below');
			}
		}
	}

	onFileDrop(evt: DragEvent, targetFilePath: string, targetWorkspace: string) {
		evt.preventDefault();

		if (!this.draggedFile || !this.draggedFileWorkspace) return;

		const fileItem = (evt.target as HTMLElement).closest('.wn-sidebar-file-item') as HTMLElement;
		if (fileItem) {
			fileItem.removeClass('drop-above', 'drop-below');
		}

		// Reordering within same workspace
		if (this.draggedFileWorkspace === targetWorkspace && this.draggedFile !== targetFilePath) {
			const workspaceManager = this.plugin.getWorkspaceManager();

			const rect   = fileItem?.getBoundingClientRect();
			const middle = rect ? rect.top + rect.height / 2 : 0;
			const insertBefore = evt.clientY < middle;

			workspaceManager.reorderFileInWorkspace(targetWorkspace, this.draggedFile, targetFilePath, insertBefore);
			this.plugin.saveSettings();
			this.renderTree();
		}
	}

	showFileContextMenu(evt: MouseEvent, filePath: string, workspaceName: string) {
		const menu = new Menu();
		const workspaceManager = this.plugin.getWorkspaceManager();
		const fileName = filePath.split('/').pop() || filePath;

		// Remove from this workspace
		menu.addItem((item) => {
			item.setTitle('Remove from this workspace')
				.setIcon('x')
				.onClick(async () => {
					workspaceManager.removeFileFromWorkspace(workspaceName, filePath);

					// Removing from the ACTIVE workspace must also close the live
					// tab, or the next auto-save re-captures the open file and
					// silently undoes the removal.
					if (workspaceName === workspaceManager.getActiveWorkspace()) {
						this.plugin.app.workspace.iterateAllLeaves((leaf) => {
							if (leafFilePath(leaf) === filePath) {
								leaf.detach();
							}
						});
					}

					await this.plugin.saveSettings();
					this.renderTree();
					this.plugin.updateTabIndicators();
					notify(`Removed "${fileName}" from ${workspaceName}`, 'success');
				});
		});

		// Informational submenu: which OTHER workspaces have this file open.
		// Clicking a workspace name switches to it.
		const otherWorkspaces = workspaceManager.getWorkspacesWithFile(filePath, workspaceName);
		if (otherWorkspaces.length > 0) {
			menu.addItem((item) => {
				item.setTitle(`Open in ${otherWorkspaces.length} other workspace${otherWorkspaces.length === 1 ? '' : 's'}`)
					.setIcon('layers');
			});
			const infoItem = (menu as any).items[(menu as any).items.length - 1];
			const infoSubmenu = (infoItem as any).setSubmenu();
			for (const ws of otherWorkspaces) {
				infoSubmenu.addItem((subItem: any) => {
					subItem.setTitle(ws)
						.onClick(async () => {
							await this.plugin.switchToWorkspace(ws);
							this.renderTree();
						});
				});
			}
		}

		// Copy to workspace submenu
		const allWorkspaces = workspaceManager.getWorkspaceNames().filter(ws => ws !== workspaceName);
		if (allWorkspaces.length > 0) {
			menu.addSeparator();
			menu.addItem((item) => {
				item.setTitle('Copy to workspace')
					.setIcon('copy');
			});
			const lastItem = (menu as any).items[(menu as any).items.length - 1];
			const submenu = (lastItem as any).setSubmenu();

			for (const ws of allWorkspaces) {
				const alreadyHas = workspaceManager.getOpenFilesInWorkspace(ws).includes(filePath);
				submenu.addItem((subItem: any) => {
					subItem.setTitle(ws)
						.setChecked(alreadyHas)
						.setDisabled(alreadyHas)
						.onClick(async () => {
							// Guard against copying a stale entry for a file that no
							// longer exists in the vault.
							if (!this.plugin.app.vault.getAbstractFileByPath(filePath)) {
								notify(`File not found: ${filePath}`, 'error');
								return;
							}
							workspaceManager.addFileToWorkspace(ws, filePath);
							await this.plugin.saveSettings();
							this.renderTree();
							this.plugin.updateTabIndicators();
							notify(`Copied "${fileName}" to ${ws}`, 'success');
						});
				});
			}
		}

		menu.showAtMouseEvent(evt);
	}

	toggleWorkspaceFiles(workspaceName: string) {
		if (this.collapsedWorkspaces.has(workspaceName)) {
			this.collapsedWorkspaces.delete(workspaceName);
		} else {
			this.collapsedWorkspaces.add(workspaceName);
		}
		// Incremental: re-render only the group containing this workspace.
		const group = this.plugin.getWorkspaceManager().getWorkspaceGroup(workspaceName);
		this.rerenderGroup(group || NO_GROUP_KEY);
	}

	// ─────────────────────────────────────────────────────────────────
	// Group Toggle
	// ─────────────────────────────────────────────────────────────────

	toggleGroup(groupName: string) {
		if (this.collapsedGroups.has(groupName)) {
			this.collapsedGroups.delete(groupName);
		} else {
			this.collapsedGroups.add(groupName);
		}
		// Incremental: re-render only this group's subtree, not the whole tree.
		// A found group's subgroups are separate elements, so there the tree is redrawn.
		if (this.plugin.getWorkspaceManager().isFoundMode()) this.renderTree();
		else this.rerenderGroup(groupName);

		// Update expand/collapse button in header
		const btn = this.containerEl.querySelector('.wn-sidebar-action-btn:nth-child(3)') as HTMLElement;
		if (btn) this.updateExpandGroupsButton(btn);
	}

	// ─────────────────────────────────────────────────────────────────
	// Context Menus
	// ─────────────────────────────────────────────────────────────────

	showGroupContextMenu(evt: MouseEvent, groupName: string) {
		const menu      = new Menu();
		const isNoGroup = groupName === NO_GROUP_KEY;

		// Edit group
		menu.addItem((item) => {
			item.setTitle(isNoGroup ? 'Edit ungrouped style' : 'Edit group')
				.setIcon('pencil')
				.onClick(() => this.editGroup(groupName));
		});

		if (!isNoGroup && !this.plugin.getWorkspaceManager().isFoundGroup(groupName)) {
			// Rename group (inline)
			menu.addItem((item) => {
				item.setTitle('Rename')
					.setIcon('text-cursor-input')
					.onClick(() => this.renameGroupInline(groupName));
			});

			menu.addSeparator();

			// Delete group
			menu.addItem((item) => {
				item.setTitle('Delete group')
					.setIcon('trash')
					.onClick(() => this.deleteGroup(groupName));
			});
		}

		menu.showAtMouseEvent(evt);
	}

	showWorkspaceContextMenu(evt: MouseEvent, workspaceName: string) {
		const menu             = new Menu();
		const workspaceManager = this.plugin.getWorkspaceManager();
		const isActive         = workspaceName === workspaceManager.getActiveWorkspace();

		// Switch to workspace
		if (!isActive) {
			menu.addItem((item) => {
				item.setTitle('Switch to workspace')
					.setIcon('arrow-right')
					.onClick(async () => {
						await this.plugin.loadWorkspace(workspaceName);
						notify(`Switched to: ${workspaceName}`, 'success');
						this.renderTree();
					});
			});
		}

		// Save workspace
		menu.addItem((item) => {
			item.setTitle('Save workspace')
				.setIcon('save')
				.onClick(async () => {
					if (isActive) {
						await this.plugin.saveNavigationLayout(workspaceName);
					}
					const saveFolderState = this.plugin.settings.rememberNavigationLayout;
					await workspaceManager.saveWorkspace(workspaceName, saveFolderState);
					await this.plugin.saveSettings();
					notify(`Saved: ${workspaceName}`, 'success');
				});
		});

		// Edit workspace
		menu.addItem((item) => {
			item.setTitle('Edit workspace')
				.setIcon('pencil')
				.onClick(() => this.editWorkspace(workspaceName));
		});

		// Rename workspace (inline)
		menu.addItem((item) => {
			item.setTitle('Rename')
				.setIcon('text-cursor-input')
				.onClick(() => this.renameWorkspaceInline(workspaceName));
		});

		menu.addSeparator();

		// Duplicate workspace
		menu.addItem((item) => {
			item.setTitle('Duplicate')
				.setIcon('copy')
				.onClick(() => this.duplicateWorkspace(workspaceName));
		});

		// Move to group submenu
		const groups = workspaceManager.getGroups();
		if (groups.length > 0) {
			menu.addItem((item) => {
				item.setTitle('Move to group')
					.setIcon('folder')
					.onClick(() => {}); // Submenu handled below
			});
			const lastItem = (menu as any).items[(menu as any).items.length - 1];
			const submenu  = (lastItem as any).setSubmenu();

			// No group option
			submenu.addItem((subItem: any) => {
				subItem.setTitle('(No group)')
					.onClick(async () => {
						workspaceManager.moveWorkspaceToGroup(workspaceName, null);
						await this.plugin.saveSettings();
						this.renderTree();
					});
			});

			for (const group of groups) {
				submenu.addItem((subItem: any) => {
					subItem.setTitle(workspaceManager.getGroupFullLabel(group))
						.onClick(async () => {
							workspaceManager.moveWorkspaceToGroup(workspaceName, group);
							await this.plugin.saveSettings();
							this.renderTree();
						});
				});
			}
		}

		menu.addSeparator();

		// Delete workspace
		menu.addItem((item) => {
			item.setTitle('Delete workspace')
				.setIcon('trash')
				.onClick(() => this.deleteWorkspace(workspaceName));
		});

		menu.showAtMouseEvent(evt);
	}

	// ─────────────────────────────────────────────────────────────────
	// Workspace Actions
	// ─────────────────────────────────────────────────────────────────

	async createNewWorkspace() {
		const workspaceManager = this.plugin.getWorkspaceManager();

		// Generate unique name
		let baseName = 'New Workspace';
		let name     = baseName;
		let counter  = 1;
		while (workspaceManager.hasWorkspace(name)) {
			counter++;
			name = `${baseName} ${counter}`;
		}

		// Save current layout as new workspace
		const saveFolderState = this.plugin.settings.rememberNavigationLayout;
		await workspaceManager.saveWorkspace(name, saveFolderState);

		// Apply default group if set
		if (this.plugin.settings.defaultGroup) {
			workspaceManager.moveWorkspaceToGroup(name, this.plugin.settings.defaultGroup);
		}

		await this.plugin.saveSettings();
		this.plugin.refreshWorkspaceCommands();
		this.renderTree();
		// saveWorkspace() made the new workspace active — keep the status bar in
		// sync (it otherwise updates only on layout-change / workspace load).
		this.plugin.updateStatusBar();

		notify(`Created workspace: ${name}`, 'success');

		// Start inline rename
		setTimeout(() => this.renameWorkspaceInline(name), 100);
	}

	async createNewGroup() {
		const workspaceManager = this.plugin.getWorkspaceManager();

		// Generate unique name
		let baseName = 'New Group';
		let name     = baseName;
		let counter  = 1;
		const groups = workspaceManager.getGroups();

		while (groups.includes(name)) {
			counter++;
			name = `${baseName} ${counter}`;
		}

		// Create the group by adding it to the order (groups are implicit,
		// but we add to order so it shows up even when empty)
		const order = workspaceManager.getGroupOrder();
		order.push(name);
		workspaceManager.setGroupOrder(order);

		// Set a default icon so the group is distinguishable
		workspaceManager.setGroupIcon(name, 'folder');

		await this.plugin.saveSettings();

		this.renderTree();

		notify(`Created group: ${name}`, 'success');

		// Start inline rename
		setTimeout(() => this.renameGroupInline(name), 100);
	}

	editWorkspace(workspaceName: string) {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const wsStyle = workspaceManager.getWorkspaceNameStyle(workspaceName);

		const currentStyle: WorkspaceStyleResult = {
			group:      workspaceManager.getWorkspaceGroup(workspaceName) || '',
			icon:       workspaceManager.getWorkspaceIcon(workspaceName) || '',
			iconColor:  workspaceManager.getWorkspaceIconColor(workspaceName) || '',
			nameColor:  wsStyle.color || '',
			nameBold:   wsStyle.bold || false,
			nameItalic: wsStyle.italic || false,
		};

		new WorkspaceStyleModal(
			this.app,
			this.plugin,
			workspaceName,
			currentStyle,
			async (style) => {
				// Apply style
				workspaceManager.moveWorkspaceToGroup(workspaceName, style.group || null);
				workspaceManager.setWorkspaceIcon(workspaceName, style.icon || null, style.iconColor || null);
				workspaceManager.setWorkspaceNameStyle(workspaceName, {
					color:  style.nameColor || null,
					bold:   style.nameBold,
					italic: style.nameItalic
				});

				// Handle rename
				if (style.newName && style.newName !== workspaceName) {
					workspaceManager.renameWorkspace(workspaceName, style.newName);
					this.plugin.refreshWorkspaceCommands();
				}

				await this.plugin.saveSettings();
				this.plugin.updateStatusBar();
				this.renderTree();
			}
		).open();
	}

	editGroup(groupName: string) {
		new GroupStylePickerModal(
			this.app,
			this.plugin,
			groupName,
			async (result) => {
				const workspaceManager = this.plugin.getWorkspaceManager();

				// Apply styles
				workspaceManager.setGroupIcon(groupName, result.icon);
				workspaceManager.setGroupIconColor(groupName, result.iconColor);
				workspaceManager.setGroupColor(groupName, result.textColor);
				workspaceManager.setGroupBold(groupName, result.textBold);
				workspaceManager.setGroupItalic(groupName, result.textItalic);

				// Handle rename
				if (result.newName && result.newName !== groupName && groupName !== NO_GROUP_KEY) {
					workspaceManager.renameGroup(groupName, result.newName);
				}

				await this.plugin.saveSettings();
				this.renderTree();
			}
		).open();
	}

	renameWorkspaceInline(workspaceName: string) {
		const item = this.treeContainer.querySelector(
			`.wn-sidebar-item[data-workspace-name="${CSS.escape(workspaceName)}"]`
		) as HTMLElement;
		if (!item) return;

		const nameSpan = item.querySelector('.wn-sidebar-item-name') as HTMLElement;
		if (!nameSpan) return;

		// Add renaming class to keep buttons visible
		item.addClass('is-renaming');

		// Create input
		const input     = document.createElement('input');
		input.type      = 'text';
		input.value     = workspaceName;
		input.className = 'wn-sidebar-rename-input';

		// Replace name span with input
		nameSpan.replaceWith(input);
		input.focus();
		input.select();

		let isFinishing = false;
		const finishRename = async () => {
			if (isFinishing) return;
			isFinishing = true;

			const newName = input.value.trim();
			if (newName && newName !== workspaceName) {
				const workspaceManager = this.plugin.getWorkspaceManager();
				if (!workspaceManager.hasWorkspace(newName)) {
					workspaceManager.renameWorkspace(workspaceName, newName);
					await this.plugin.saveSettings();
					this.plugin.refreshWorkspaceCommands();
					this.plugin.updateStatusBar();

					// Update collapsed state for the renamed workspace
					if (this.collapsedWorkspaces.has(workspaceName)) {
						this.collapsedWorkspaces.delete(workspaceName);
						this.collapsedWorkspaces.add(newName);
					}

					notify(`Renamed to: ${newName}`, 'success');
				} else {
					notify(`Workspace "${newName}" already exists`, 'warn');
				}
			}
			this.renderTree();
		};

		input.addEventListener('blur', finishRename);
		input.addEventListener('keydown', (evt) => {
			if (evt.key === 'Enter') {
				evt.preventDefault();
				input.blur();
			} else if (evt.key === 'Escape') {
				evt.preventDefault();
				isFinishing = true;
				this.renderTree();
			}
		}, true);
	}

	renameGroupInline(groupName: string) {
		// A found group is named by its folder.
		if (this.plugin.getWorkspaceManager().isFoundGroup(groupName)) return;
		const header = this.treeContainer.querySelector(
			`.wn-sidebar-group-header[data-group-name="${CSS.escape(groupName)}"]`
		) as HTMLElement;
		if (!header) return;

		const nameSpan = header.querySelector('.wn-sidebar-group-name') as HTMLElement;
		if (!nameSpan) return;

		// Add renaming class to keep buttons visible
		header.addClass('is-renaming');

		// Create input
		const input     = document.createElement('input');
		input.type      = 'text';
		input.value     = groupName;
		input.className = 'wn-sidebar-rename-input';

		// Replace name span with input
		nameSpan.replaceWith(input);
		input.focus();
		input.select();

		let isFinishing = false;
		const finishRename = async () => {
			if (isFinishing) return;
			isFinishing = true;

			const newName = input.value.trim();
			if (newName && newName !== groupName) {
				const workspaceManager = this.plugin.getWorkspaceManager();
				const groups           = workspaceManager.getGroups();
				if (!groups.includes(newName)) {
					workspaceManager.renameGroup(groupName, newName);
					await this.plugin.saveSettings();

					// Update collapsed state for the renamed group
					if (this.collapsedGroups.has(groupName)) {
						this.collapsedGroups.delete(groupName);
						this.collapsedGroups.add(newName);
					}

					notify(`Renamed group to: ${newName}`, 'success');
				} else {
					notify(`Group "${newName}" already exists`, 'warn');
				}
			}
			this.renderTree();
		};

		input.addEventListener('blur', finishRename);
		input.addEventListener('keydown', (evt) => {
			if (evt.key === 'Enter') {
				evt.preventDefault();
				input.blur();
			} else if (evt.key === 'Escape') {
				evt.preventDefault();
				isFinishing = true;
				this.renderTree();
			}
		}, true);
	}

	duplicateWorkspace(workspaceName: string) {
		const workspaceManager = this.plugin.getWorkspaceManager();

		// Generate unique name
		let newName = `${workspaceName} (copy)`;
		let counter = 2;
		while (workspaceManager.hasWorkspace(newName)) {
			newName = `${workspaceName} (copy ${counter})`;
			counter++;
		}

		workspaceManager.duplicateWorkspace(workspaceName, newName);

		// Duplicate navigation layout if exists
		const layout = this.plugin.navigationLayouts.get(workspaceName);
		if (layout) {
			this.plugin.navigationLayouts.set(newName, JSON.parse(JSON.stringify(layout)));
		}

		this.plugin.saveSettings();
		this.plugin.refreshWorkspaceCommands();
		this.renderTree();

		notify(`Duplicated to: ${newName}`, 'success');
	}

	deleteWorkspace(workspaceName: string) {
		const doDelete = async () => {
			const workspaceManager = this.plugin.getWorkspaceManager();
			workspaceManager.deleteWorkspace(workspaceName);
			this.plugin.navigationLayouts.delete(workspaceName);
			this.collapsedWorkspaces.delete(workspaceName);  // don't leak a stale collapse entry
			await this.plugin.saveSettings();
			this.plugin.updateStatusBar();
			this.renderTree();
			notify(`Deleted: ${workspaceName}`, 'success');
		};

		// Deletion always confirms; there is deliberately no toggle to skip it.
		createConfirmationDialog(this.app, {
			title:    'Delete Workspace?',
			text:     `Are you sure you want to delete "${workspaceName}"? This cannot be undone.`,
			cta:      'Delete',
			onAccept: doDelete
		});
	}

	deleteGroup(groupName: string) {
		createConfirmationDialog(this.app, {
			title:   'Delete Group?',
			text:    `Delete group "${groupName}"? Workspaces will be moved to "No Group".`,
			cta:     'Delete',
			onAccept: async () => {
				const workspaceManager = this.plugin.getWorkspaceManager();

				// Centralized deletion: ungroups workspaces, removes from order,
				// and clears all styling in one consistent operation.
				workspaceManager.deleteGroup(groupName);
				this.collapsedGroups.delete(groupName);  // don't leak a stale collapse entry

				await this.plugin.saveSettings();
				this.renderTree();
				notify(`Deleted group: ${groupName}`, 'success');
			}
		});
	}

	// ─────────────────────────────────────────────────────────────────
	// Drag & Drop - Workspaces
	// ─────────────────────────────────────────────────────────────────

	onWorkspaceDragStart(evt: DragEvent, workspaceName: string) {
		this.draggedItem = workspaceName;
		this.draggedType = 'workspace';
		evt.dataTransfer?.setData('text/plain', workspaceName);
		(evt.target as HTMLElement).addClass('is-dragging');
	}

	onWorkspaceDragOver(evt: DragEvent, targetWorkspace: string, targetGroup: string) {
		if (this.draggedType !== 'workspace' || this.draggedItem === targetWorkspace) return;

		evt.preventDefault();
		evt.dataTransfer!.dropEffect = 'move';

		// Show drop indicator
		const target = evt.target as HTMLElement;
		const item   = target.closest('.wn-sidebar-item') as HTMLElement;
		if (!item) return;

		const rect   = item.getBoundingClientRect();
		const middle = rect.top + rect.height / 2;

		item.removeClass('drop-above', 'drop-below');
		if (evt.clientY < middle) {
			item.addClass('drop-above');
		} else {
			item.addClass('drop-below');
		}
	}

	onWorkspaceDrop(evt: DragEvent, targetWorkspace: string, targetGroup: string) {
		evt.preventDefault();
		if (this.draggedType !== 'workspace' || !this.draggedItem || this.draggedItem === targetWorkspace) return;

		const workspaceManager = this.plugin.getWorkspaceManager();
		const target           = evt.target as HTMLElement;
		const item             = target.closest('.wn-sidebar-item') as HTMLElement;

		if (!item) return;

		const rect     = item.getBoundingClientRect();
		const middle   = rect.top + rect.height / 2;
		const insertBefore = evt.clientY < middle;

		// Move workspace relative to target
		const position = insertBefore ? 'before' : 'after';
		workspaceManager.moveWorkspaceRelativeTo(this.draggedItem, targetWorkspace, position);

		this.plugin.saveSettings();
		this.renderTree();
	}

	// ─────────────────────────────────────────────────────────────────
	// Drag & Drop - Groups
	// ─────────────────────────────────────────────────────────────────

	onGroupDragStart(evt: DragEvent, groupName: string) {
		this.draggedItem = groupName;
		this.draggedType = 'group';
		evt.dataTransfer?.setData('text/plain', groupName);
		(evt.target as HTMLElement).addClass('is-dragging');
	}

	onGroupDragOver(evt: DragEvent, targetGroup: string) {
		// Allow workspace drops onto groups
		if (this.draggedType === 'workspace') {
			evt.preventDefault();
			evt.dataTransfer!.dropEffect = 'move';

			const header = (evt.target as HTMLElement).closest('.wn-sidebar-group-header');
			if (header) {
				header.addClass('drop-target');
			}
			return;
		}

		// Group reordering
		if (this.draggedType !== 'group' || this.draggedItem === targetGroup) return;
		if (targetGroup === NO_GROUP_KEY) return; // Can't reorder with No Group

		evt.preventDefault();
		evt.dataTransfer!.dropEffect = 'move';

		const header = (evt.target as HTMLElement).closest('.wn-sidebar-group-header') as HTMLElement;
		if (!header) return;

		const rect   = header.getBoundingClientRect();
		const middle = rect.top + rect.height / 2;

		header.removeClass('drop-above', 'drop-below');
		if (evt.clientY < middle) {
			header.addClass('drop-above');
		} else {
			header.addClass('drop-below');
		}
	}

	onGroupDrop(evt: DragEvent, targetGroup: string) {
		evt.preventDefault();

		const workspaceManager = this.plugin.getWorkspaceManager();

		// Workspace dropped onto group — maintain the manual-order arrays too,
		// or the moved workspace sorts to Infinity (bottom of the group).
		if (this.draggedType === 'workspace' && this.draggedItem) {
			const realGroup = targetGroup === NO_GROUP_KEY ? null : targetGroup;
			workspaceManager.moveWorkspaceToGroup(this.draggedItem, realGroup);
			this.plugin.saveSettings();
			this.renderTree();
			return;
		}

		// Group reordering
		if (this.draggedType !== 'group' || !this.draggedItem || this.draggedItem === targetGroup) return;
		if (targetGroup === NO_GROUP_KEY) return;

		const header = (evt.target as HTMLElement).closest('.wn-sidebar-group-header') as HTMLElement;
		if (!header) return;

		const rect       = header.getBoundingClientRect();
		const middle     = rect.top + rect.height / 2;
		const insertBefore = evt.clientY < middle;

		const position = insertBefore ? 'before' : 'after';
		workspaceManager.moveGroupRelativeTo(this.draggedItem, targetGroup, position);
		this.plugin.saveSettings();
		this.renderTree();
	}

	onDragLeave(evt: DragEvent) {
		const target = evt.target as HTMLElement;
		target.removeClass('drop-above', 'drop-below', 'drop-target');

		const item = target.closest('.wn-sidebar-item, .wn-sidebar-group-header');
		if (item) {
			item.removeClass('drop-above', 'drop-below', 'drop-target');
		}
	}

	onDragEnd() {
		this.draggedItem = null;
		this.draggedType = null;
		this.draggedFile = null;
		this.draggedFileWorkspace = null;

		// Clean up all drag styling
		this.treeContainer.querySelectorAll('.is-dragging, .drop-above, .drop-below, .drop-target, .drop-file-target').forEach(el => {
			el.removeClass('is-dragging', 'drop-above', 'drop-below', 'drop-target', 'drop-file-target');
		});
	}

	// ─────────────────────────────────────────────────────────────────
	// Drag & Drop - Files
	// ─────────────────────────────────────────────────────────────────

	onFileDragStart(evt: DragEvent, filePath: string, workspaceName: string) {
		this.draggedFile = filePath;
		this.draggedFileWorkspace = workspaceName;
		evt.dataTransfer?.setData('text/plain', filePath);
		(evt.target as HTMLElement).addClass('is-dragging');
	}

	// Add drop handling to workspace items for file drops
	setupWorkspaceDropTarget(item: HTMLElement, workspaceName: string) {
		item.addEventListener('dragover', (evt) => {
			if (!this.draggedFile || this.draggedFileWorkspace === workspaceName) return;

			evt.preventDefault();
			evt.dataTransfer!.dropEffect = 'copy';
			item.addClass('drop-file-target');
		});

		item.addEventListener('dragleave', (evt) => {
			item.removeClass('drop-file-target');
		});

		item.addEventListener('drop', async (evt) => {
			evt.preventDefault();
			item.removeClass('drop-file-target');

			if (!this.draggedFile || this.draggedFileWorkspace === workspaceName) return;

			const workspaceManager = this.plugin.getWorkspaceManager();
			const filePath = this.draggedFile;
			const sourceWorkspace = this.draggedFileWorkspace;
			const fileName = filePath.split('/').pop() || filePath;

			// Check if already in target workspace
			if (workspaceManager.getOpenFilesInWorkspace(workspaceName).includes(filePath)) {
				notify(`"${fileName}" is already in ${workspaceName}`);
				return;
			}

			// Check if holding shift for move (otherwise copy)
			const isMove = evt.shiftKey;

			if (isMove && sourceWorkspace) {
				workspaceManager.removeFileFromWorkspace(sourceWorkspace, filePath);
				notify(`Moved "${fileName}" to ${workspaceName}`, 'success');
			} else {
				notify(`Copied "${fileName}" to ${workspaceName}`, 'success');
			}

			workspaceManager.addFileToWorkspace(workspaceName, filePath);
			await this.plugin.saveSettings();
			this.renderTree();
			// Keep live tab badges in sync with the layout change
			this.plugin.updateTabIndicators();
		});
	}

	// ─────────────────────────────────────────────────────────────────
	// Public Refresh Method
	// ─────────────────────────────────────────────────────────────────

	refresh() {
		// The header too: its buttons depend on settings (the Style Settings
		// shortcut, glyph or text gear) and it was only ever built on open.
		if (this.headerEl) {
			this.headerEl.empty();
			this.createHeaderActions(this.headerEl);
		}
		this.renderTree();
	}

	/**
	 * Update collapsed state when a workspace is renamed
	 */
	onWorkspaceRenamed(oldName: string, newName: string) {
		if (this.collapsedWorkspaces.has(oldName)) {
			this.collapsedWorkspaces.delete(oldName);
			this.collapsedWorkspaces.add(newName);
		}
		this.renderTree();
	}

	/**
	 * Update collapsed state when a group is renamed
	 */
	onGroupRenamed(oldName: string, newName: string) {
		if (this.collapsedGroups.has(oldName)) {
			this.collapsedGroups.delete(oldName);
			this.collapsedGroups.add(newName);
		}
		this.renderTree();
	}
}
