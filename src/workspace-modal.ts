// ═══════════════════════════════════════════════════════════════════════════════
// WORKSPACE SWITCHER MODAL
// ═══════════════════════════════════════════════════════════════════════════════

import { App, FuzzySuggestModal, FuzzyMatch, Scope, Modal, Setting, setIcon } from 'obsidian';
import { notify } from './notify';
import WorkspaceNavigator from './main';
import { createConfirmationDialog } from './confirm-modal';
import { createPopper, Instance as PopperInstance } from '@popperjs/core';
import { renderGroupHeader, setGroupDragging, GroupHeaderConfig } from './group-header';

// ───────────────────────────────────────────────────────────────────────────────
// Obsidian private FuzzySuggestModal internals
// ───────────────────────────────────────────────────────────────────────────────
// The switcher modal drives keyboard navigation / rename / delete through the
// undocumented `chooser` and `updateSuggestions()` internals of Obsidian's
// FuzzySuggestModal. Centralizing the access behind a minimal typed surface
// (instead of ~30 scattered `as any` casts) means member access is type-checked
// and any future Obsidian change surfaces in exactly one place.

interface ChooserInternals {
	selectedItem:    number;
	values:          FuzzyMatch<string>[] | null;
	suggestions:     HTMLElement[];
	setSelectedItem(index: number, evt?: Event | null): void;
	setSuggestions(suggestions: unknown[] | null): void;
	addMessage(message: string): void;
	containerEl:     HTMLElement;
}

function chooserOf(modal: unknown): ChooserInternals {
	return (modal as { chooser: ChooserInternals }).chooser;
}

function refreshSuggestions(modal: unknown): void {
	(modal as { updateSuggestions(): void }).updateSuggestions();
}

// ───────────────────────────────────────────────────────────────────────────────
// Lucide Icons (same icon set used by Obsidian)
// ───────────────────────────────────────────────────────────────────────────────

// Common Lucide icons - these are SVG-based and rendered via setIcon()
const LUCIDE_ICONS: string[] = [
	// Layouts & UI
	'layout-grid', 'layout-template', 'layout-dashboard', 'layout-list',
	'panels-top-left', 'panel-left', 'panel-right', 'columns-2',
	'grid', 'table', 'square', 'app-window',

	// Files & Folders
	'folder', 'folder-open', 'file', 'file-text',
	'files', 'folder-tree', 'archive', 'package',

	// Objects
	'home', 'building', 'building-2', 'briefcase',
	'book', 'book-open', 'bookmark', 'library',
	'notebook', 'clipboard', 'calendar', 'inbox',

	// Tools & Actions
	'settings', 'wrench', 'hammer', 'pencil',
	'brush', 'palette', 'scissors', 'eraser',
	'search', 'filter', 'sliders', 'toggles',

	// Development
	'code', 'code-2', 'terminal', 'terminal-square',
	'braces', 'brackets', 'git-branch', 'git-merge',
	'database', 'server', 'cpu', 'hard-drive',

	// Symbols
	'star', 'heart', 'flag', 'bookmark',
	'tag', 'hash', 'at-sign', 'circle',
	'triangle', 'hexagon', 'octagon', 'diamond',

	// Nature & Objects
	'sun', 'moon', 'cloud', 'zap',
	'flame', 'droplet', 'leaf', 'tree',
	'mountain', 'globe', 'compass', 'map',

	// Communication
	'mail', 'message-square', 'message-circle', 'phone',
	'send', 'share', 'link', 'paperclip',

	// Media
	'image', 'camera', 'video', 'music',
	'play', 'headphones', 'mic', 'radio',

	// People & Social
	'user', 'users', 'user-circle', 'contact',
	'smile', 'crown', 'award', 'trophy',

	// Misc
	'lightbulb', 'rocket', 'target', 'crosshair',
	'shield', 'lock', 'key', 'eye',
	'clock', 'timer', 'hourglass', 'activity',

	// Domains & Industries
	'banknote', 'wallet', 'credit-card', 'piggy-bank',      // Finance
	'heart-pulse', 'pill', 'stethoscope', 'thermometer',    // Health
	'scale', 'gavel', 'scroll', 'file-check',               // Legal
	'graduation-cap', 'school', 'apple', 'pencil-ruler',    // Education
	'shopping-cart', 'store', 'receipt', 'truck',           // Commerce
	'plane', 'car', 'bike', 'ship',                         // Travel
];

// ───────────────────────────────────────────────────────────────────────────────
// Preset Colors
// ───────────────────────────────────────────────────────────────────────────────

const PRESET_COLORS = [
	{ color: '#ef4444', name: 'red' },
	{ color: '#f97316', name: 'orange' },
	{ color: '#eab308', name: 'yellow' },
	{ color: '#22c55e', name: 'green' },
	{ color: '#14b8a6', name: 'teal' },
	{ color: '#3b82f6', name: 'blue' },
	{ color: '#8b5cf6', name: 'purple' },
	{ color: '#ec4899', name: 'pink' },
	{ color: '#6b7280', name: 'gray' },
	{ color: '#ffffff', name: 'white' },
];

// ───────────────────────────────────────────────────────────────────────────────
// Shared style-modal builders (used by both WorkspaceStyleModal and
// GroupStylePickerModal; previously duplicated near-verbatim in each)
// ───────────────────────────────────────────────────────────────────────────────

function renderIconGrid(card: HTMLElement, getSelected: () => string, onSelect: (icon: string) => void): void {
	const grid = card.createDiv('wn-icon-grid');

	// No icon button
	const noIconBtn = grid.createEl('button', { cls: 'wn-icon-btn-grid' });
	setIcon(noIconBtn, 'x');
	noIconBtn.setAttribute('aria-label', 'No icon');
	if (!getSelected()) noIconBtn.addClass('is-selected');
	noIconBtn.addEventListener('click', () => {
		grid.querySelectorAll('.is-selected').forEach(el => el.removeClass('is-selected'));
		noIconBtn.addClass('is-selected');
		onSelect('');
	});

	for (const iconName of LUCIDE_ICONS) {
		const btn = grid.createEl('button', { cls: 'wn-icon-btn-grid' });
		setIcon(btn, iconName);
		btn.setAttribute('aria-label', iconName);
		if (iconName === getSelected()) btn.addClass('is-selected');
		btn.addEventListener('click', () => {
			grid.querySelectorAll('.is-selected').forEach(el => el.removeClass('is-selected'));
			btn.addClass('is-selected');
			onSelect(iconName);
		});
	}
}

function renderSwatchRow(card: HTMLElement, label: string, getSelected: () => string, onSelect: (color: string) => void): void {
	new Setting(card)
		.setName(label)
		.then(setting => {
			const swatches = setting.controlEl.createDiv('wn-color-swatches');
			for (const { color, name } of PRESET_COLORS) {
				const swatch = swatches.createEl('button', { cls: 'wn-color-swatch' });
				swatch.style.backgroundColor = color;  // data-driven swatch: genuinely dynamic
				swatch.setAttribute('aria-label', name);
				if (color === getSelected()) swatch.addClass('is-selected');
				swatch.addEventListener('click', () => {
					swatches.querySelectorAll('.is-selected').forEach(el => el.removeClass('is-selected'));
					swatch.addClass('is-selected');
					onSelect(color);
				});
			}
			const noColor = swatches.createEl('button', { cls: 'wn-color-swatch wn-color-none' });
			setIcon(noColor, 'x');
			noColor.setAttribute('aria-label', 'No color');
			if (!getSelected()) noColor.addClass('is-selected');
			noColor.addEventListener('click', () => {
				swatches.querySelectorAll('.is-selected').forEach(el => el.removeClass('is-selected'));
				noColor.addClass('is-selected');
				onSelect('');
			});
		});
}

// ───────────────────────────────────────────────────────────────────────────────
// Style Result Interface
// ───────────────────────────────────────────────────────────────────────────────

export interface WorkspaceStyleResult {
	group:      string;  // Group name for categorization
	icon:       string;  // Lucide icon name (e.g., 'folder', 'star')
	iconColor:  string;
	nameColor:  string;
	nameBold:   boolean;
	nameItalic: boolean;
	newName?:   string;  // Optional: new name if workspace was renamed
}

// ───────────────────────────────────────────────────────────────────────────────
// Workspace Style Modal (single workspace editor)
// ───────────────────────────────────────────────────────────────────────────────

export class WorkspaceStyleModal extends Modal {
	plugin:        WorkspaceNavigator;
	workspaceName: string;
	currentStyle:  WorkspaceStyleResult;
	onSubmit:      (style: WorkspaceStyleResult) => void;

	constructor(app: App, plugin: WorkspaceNavigator, workspaceName: string, currentStyle: WorkspaceStyleResult, onSubmit: (style: WorkspaceStyleResult) => void) {
		super(app);
		this.plugin        = plugin;
		this.workspaceName = workspaceName;
		this.currentStyle  = currentStyle;
		this.onSubmit      = onSubmit;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('wn-style-picker', 'wn-root');

		contentEl.createEl('h3', { text: 'Edit Workspace' });

		// State
		let renameValue     = this.workspaceName;
		let groupValue      = this.currentStyle.group;
		let iconValue       = this.currentStyle.icon;
		let iconColorValue  = this.currentStyle.iconColor;
		let nameColorValue  = this.currentStyle.nameColor;
		let nameBoldValue   = this.currentStyle.nameBold;
		let nameItalicValue = this.currentStyle.nameItalic;

		const workspaceManager = this.plugin.getWorkspaceManager();
		const existingGroups   = workspaceManager.getGroups();

		// Preview update function (defined early, elements created later)
		let iconPreview: HTMLElement;
		let namePreview: HTMLElement;
		const updatePreview = () => {
			if (!iconPreview || !namePreview) return;
			iconPreview.empty();
			if (iconValue) {
				setIcon(iconPreview, iconValue);
				iconPreview.style.color = iconColorValue || '';
			}
			namePreview.textContent = renameValue || this.workspaceName;
			namePreview.style.color      = nameColorValue || '';
			namePreview.style.fontWeight = nameBoldValue ? 'bold' : '';
			namePreview.style.fontStyle  = nameItalicValue ? 'italic' : '';
		};

		// ─────────────────────────────────────────────────────────────
		// Preview (at top)
		// ─────────────────────────────────────────────────────────────
		const previewContainer = contentEl.createDiv('wn-style-preview-container');
		iconPreview = previewContainer.createSpan('wn-style-preview-icon');
		namePreview = previewContainer.createSpan('wn-style-preview-name');

		// Initialize preview
		if (iconValue) {
			setIcon(iconPreview, iconValue);
			if (iconColorValue) iconPreview.style.color = iconColorValue;
		}
		namePreview.textContent = renameValue;
		if (nameColorValue) namePreview.style.color = nameColorValue;
		if (nameBoldValue) namePreview.style.fontWeight = 'bold';
		if (nameItalicValue) namePreview.style.fontStyle = 'italic';

		// ─────────────────────────────────────────────────────────────
		// General Card (Name & Group)
		// ─────────────────────────────────────────────────────────────
		const generalCard = contentEl.createDiv('wn-style-card');
		generalCard.createDiv({ cls: 'wn-style-card-label', text: 'General' });

		new Setting(generalCard)
			.setName('Name')
			.addText(text => {
				text.setValue(this.workspaceName);
				text.onChange(value => {
					renameValue = value.trim();
					updatePreview();
				});
			});

		new Setting(generalCard)
			.setName('Group')
			.addDropdown(dropdown => {
				dropdown.addOption('', '(None)');
				for (const group of existingGroups) {
					dropdown.addOption(group, workspaceManager.getGroupFullLabel(group));
				}
				dropdown.setValue(groupValue || '');
				dropdown.onChange(value => {
					groupValue = value;
				});
			})
			.addText(text => {
				text.setPlaceholder('or new...');
				// Found groups come from folders; none can be typed into being.
				if (workspaceManager.isFoundMode()) text.inputEl.hide();
				text.onChange(value => {
					if (value.trim()) {
						groupValue = value.trim();
					}
				});
			});

		// ─────────────────────────────────────────────────────────────
		// Icon Card
		// ─────────────────────────────────────────────────────────────
		const iconCard = contentEl.createDiv('wn-style-card');
		iconCard.createDiv({ cls: 'wn-style-card-label', text: 'Icon' });

		renderIconGrid(iconCard, () => iconValue, (v) => { iconValue = v; updatePreview(); });

		// Icon Color
		renderSwatchRow(iconCard, 'Color', () => iconColorValue, (v) => { iconColorValue = v; updatePreview(); });

		// ─────────────────────────────────────────────────────────────
		// Name Style Card
		// ─────────────────────────────────────────────────────────────
		const nameCard = contentEl.createDiv('wn-style-card');
		nameCard.createDiv({ cls: 'wn-style-card-label', text: 'Name Style' });

		renderSwatchRow(nameCard, 'Color', () => nameColorValue, (v) => { nameColorValue = v; updatePreview(); });

		new Setting(nameCard)
			.setName('Format')
			.addToggle(toggle => toggle
				.setValue(nameBoldValue)
				.setTooltip('Bold')
				.onChange(value => {
					nameBoldValue = value;
					updatePreview();
				}))
			.addToggle(toggle => toggle
				.setValue(nameItalicValue)
				.setTooltip('Italic')
				.onChange(value => {
					nameItalicValue = value;
					updatePreview();
				}))
			.then(setting => {
				// Add labels after toggles
				const controls = setting.controlEl;
				const toggles = controls.querySelectorAll('.checkbox-container');
				if (toggles[0]) {
					const label = document.createElement('span');
					label.textContent = 'B';
					label.addClass('wn-format-label-bold');
					toggles[0].after(label);
				}
				if (toggles[1]) {
					const label = document.createElement('span');
					label.textContent = 'I';
					label.addClass('wn-format-label-italic');
					toggles[1].after(label);
				}
			});

		// ─────────────────────────────────────────────────────────────
		// Action buttons
		// ─────────────────────────────────────────────────────────────
		const doSave = () => {
			this.onSubmit({
				group:      groupValue,
				icon:       iconValue,
				iconColor:  iconColorValue,
				nameColor:  nameColorValue,
				nameBold:   nameBoldValue,
				nameItalic: nameItalicValue,
				newName:    renameValue !== this.workspaceName ? renameValue : undefined
			});
			this.close();
		};

		new Setting(contentEl)
			.addButton(btn => btn
				.setButtonText('Clear All')
				.onClick(() => {
					this.onSubmit({
						group: '', icon: '', iconColor: '', nameColor: '',
						nameBold: false, nameItalic: false
					});
					this.close();
				}))
			.addButton(btn => btn
				.setButtonText('Cancel')
				.onClick(() => this.close()))
			.addButton(btn => btn
				.setButtonText('Save')
				.setCta()
				.onClick(doSave));

		// Handle Enter key to save
		this.scope.register([], 'Enter', (evt: KeyboardEvent) => {
			evt.preventDefault();
			doSave();
			return false;
		});
	}

	onClose() {
		this.contentEl.empty();
	}
}

// ───────────────────────────────────────────────────────────────────────────────
// Group Style Picker Modal (Option A layout - matches WorkspaceStyleModal)
// ───────────────────────────────────────────────────────────────────────────────

export interface GroupStyleResult {
	newName?:   string | null;
	icon:       string | null;
	iconColor:  string | null;
	textColor:  string | null;
	textBold:   boolean;
	textItalic: boolean;
}

export class GroupStylePickerModal extends Modal {
	plugin:    WorkspaceNavigator;
	groupName: string;
	onSubmit:  (result: GroupStyleResult) => void;

	constructor(app: App, plugin: WorkspaceNavigator, groupName: string, onSubmit: (result: GroupStyleResult) => void) {
		super(app);
		this.plugin    = plugin;
		this.groupName = groupName;
		this.onSubmit  = onSubmit;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('wn-style-picker', 'wn-root');

		const isNoGroup   = this.groupName === '\x00nogroup';
		const isFound     = this.plugin.getWorkspaceManager().isFoundGroup(this.groupName);
		const displayName = this.plugin.getWorkspaceManager().getGroupLabel(this.groupName);
		contentEl.createEl('h3', { text: isNoGroup ? 'Edit Ungrouped Style' : 'Edit Group' });

		const workspaceManager = this.plugin.getWorkspaceManager();

		// State
		let renameValue     = isNoGroup || isFound ? '' : this.groupName;
		let iconValue       = workspaceManager.getGroupIcon(this.groupName) || '';
		let iconColorValue  = workspaceManager.getGroupIconColor(this.groupName) || '';
		let textColorValue  = workspaceManager.getGroupColor(this.groupName) || '';
		let textBoldValue   = workspaceManager.getGroupBold(this.groupName) || false;
		let textItalicValue = workspaceManager.getGroupItalic(this.groupName) || false;

		// Preview update function (defined early, elements created later)
		let iconPreview: HTMLElement;
		let namePreview: HTMLElement;
		const updatePreview = () => {
			if (!iconPreview || !namePreview) return;
			iconPreview.empty();
			if (iconValue) {
				setIcon(iconPreview, iconValue);
				iconPreview.style.color = iconColorValue || '';
			}
			namePreview.textContent = renameValue || displayName;
			namePreview.style.color      = textColorValue || '';
			namePreview.style.fontWeight = textBoldValue ? 'bold' : '';
			namePreview.style.fontStyle  = textItalicValue ? 'italic' : '';
		};

		// ─────────────────────────────────────────────────────────────
		// Preview (at top)
		// ─────────────────────────────────────────────────────────────
		const previewContainer = contentEl.createDiv('wn-style-preview-container');
		iconPreview = previewContainer.createSpan('wn-style-preview-icon');
		namePreview = previewContainer.createSpan('wn-style-preview-name');

		// Initialize preview
		if (iconValue) {
			setIcon(iconPreview, iconValue);
			if (iconColorValue) iconPreview.style.color = iconColorValue;
		}
		namePreview.textContent = renameValue || displayName;
		if (textColorValue) namePreview.style.color = textColorValue;
		if (textBoldValue) namePreview.style.fontWeight = 'bold';
		if (textItalicValue) namePreview.style.fontStyle = 'italic';

		// ─────────────────────────────────────────────────────────────
		// General Card (Name)
		// ─────────────────────────────────────────────────────────────
		const generalCard = contentEl.createDiv('wn-style-card');
		generalCard.createDiv({ cls: 'wn-style-card-label', text: 'General' });

		new Setting(generalCard)
			.setName('Name')
			.addText(text => {
				text.setValue(isNoGroup ? '' : isFound ? displayName : this.groupName);
				// A found group is named by its folder.
				if (isFound) text.setDisabled(true);
				text.setPlaceholder(isNoGroup ? 'Enter group name...' : '');
				text.onChange(value => {
					renameValue = value.trim();
					updatePreview();
				});
			});

		// ─────────────────────────────────────────────────────────────
		// Icon Card
		// ─────────────────────────────────────────────────────────────
		const iconCard = contentEl.createDiv('wn-style-card');
		iconCard.createDiv({ cls: 'wn-style-card-label', text: 'Icon' });

		renderIconGrid(iconCard, () => iconValue, (v) => { iconValue = v; updatePreview(); });

		// Icon Color
		renderSwatchRow(iconCard, 'Color', () => iconColorValue, (v) => { iconColorValue = v; updatePreview(); });

		// ─────────────────────────────────────────────────────────────
		// Name Style Card
		// ─────────────────────────────────────────────────────────────
		const nameCard = contentEl.createDiv('wn-style-card');
		nameCard.createDiv({ cls: 'wn-style-card-label', text: 'Name Style' });

		renderSwatchRow(nameCard, 'Color', () => textColorValue, (v) => { textColorValue = v; updatePreview(); });

		new Setting(nameCard)
			.setName('Format')
			.addToggle(toggle => toggle
				.setValue(textBoldValue)
				.setTooltip('Bold')
				.onChange(value => {
					textBoldValue = value;
					updatePreview();
				}))
			.addToggle(toggle => toggle
				.setValue(textItalicValue)
				.setTooltip('Italic')
				.onChange(value => {
					textItalicValue = value;
					updatePreview();
				}))
			.then(setting => {
				// Add labels after toggles
				const controls = setting.controlEl;
				const toggles = controls.querySelectorAll('.checkbox-container');
				if (toggles[0]) {
					const label = document.createElement('span');
					label.textContent = 'B';
					label.addClass('wn-format-label-bold');
					toggles[0].after(label);
				}
				if (toggles[1]) {
					const label = document.createElement('span');
					label.textContent = 'I';
					label.addClass('wn-format-label-italic');
					toggles[1].after(label);
				}
			});

		// ─────────────────────────────────────────────────────────────
		// Action buttons
		// ─────────────────────────────────────────────────────────────
		const doSave = () => {
			const isNoGroup = this.groupName === '\x00nogroup';
			// For "No Group", if user enters a name, that becomes newName
			// For named groups, newName is set only if changed
			const hasNewName = isFound ? false : isNoGroup
				? (renameValue && renameValue.length > 0)
				: (renameValue !== this.groupName);

			this.onSubmit({
				newName:    hasNewName ? renameValue : null,
				icon:       iconValue || null,
				iconColor:  iconColorValue || null,
				textColor:  textColorValue || null,
				textBold:   textBoldValue,
				textItalic: textItalicValue,
			});
			this.close();
		};

		new Setting(contentEl)
			.addButton(btn => btn
				.setButtonText('Clear All')
				.onClick(() => {
					this.onSubmit({
						newName:    null,
						icon:       null,
						iconColor:  null,
						textColor:  null,
						textBold:   false,
						textItalic: false,
					});
					this.close();
				}))
			.addButton(btn => btn
				.setButtonText('Cancel')
				.onClick(() => this.close()))
			.addButton(btn => btn
				.setButtonText('Save')
				.setCta()
				.onClick(doSave));

		// Handle Enter key to save
		this.scope.register([], 'Enter', (evt: KeyboardEvent) => {
			evt.preventDefault();
			doSave();
			return false;
		});
	}

	onClose() {
		this.contentEl.empty();
	}
}

// ───────────────────────────────────────────────────────────────────────────────
// Workspace Picker Modal (for "Send note to workspace" feature)
// ───────────────────────────────────────────────────────────────────────────────

export class WorkspacePickerModal extends FuzzySuggestModal<string> {
	plugin:    WorkspaceNavigator;
	filePath:  string;
	follow:    boolean;
	onSelect:  (workspaceName: string) => void;

	constructor(
		app: App,
		plugin: WorkspaceNavigator,
		filePath: string,
		follow: boolean,
		onSelect: (workspaceName: string) => void
	) {
		super(app);
		this.plugin   = plugin;
		this.filePath = filePath;
		this.follow   = follow;
		this.onSelect = onSelect;

		const fileName = filePath.split('/').pop() || 'file';
		const action = follow ? 'Send & switch' : 'Send';
		this.setPlaceholder(`${action}: "${fileName}" to workspace...`);
	}

	getItems(): string[] {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const activeWorkspace = workspaceManager.getActiveWorkspace();

		// Return all workspaces except the current one
		return workspaceManager.getWorkspaceNames().filter(name => name !== activeWorkspace);
	}

	getItemText(workspace: string): string {
		return workspace;
	}

	renderSuggestion(item: FuzzyMatch<string>, el: HTMLElement): void {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const workspaceName = item.item;

		el.addClass('wn-picker-item');

		// Check if this workspace already has the file open
		const openFiles = workspaceManager.getOpenFilesInWorkspace(workspaceName);
		const alreadyHasFile = openFiles.includes(this.filePath);

		if (alreadyHasFile) {
			el.addClass('wn-picker-disabled');
		}

		// Add icon if workspace has custom icon
		const icon = workspaceManager.getWorkspaceIcon(workspaceName);
		if (icon) {
			const iconSpan = el.createSpan('wn-picker-icon');
			setIcon(iconSpan, icon);
			const iconColor = workspaceManager.getWorkspaceIconColor(workspaceName);
			if (iconColor) iconSpan.style.color = iconColor;
		}

		// Workspace name
		const nameSpan = el.createSpan('wn-picker-name');
		nameSpan.textContent = workspaceName;

		// Apply name styling
		const nameStyle = workspaceManager.getWorkspaceNameStyle(workspaceName);
		if (nameStyle.color) nameSpan.style.color = nameStyle.color;
		if (nameStyle.bold) nameSpan.style.fontWeight = 'bold';
		if (nameStyle.italic) nameSpan.style.fontStyle = 'italic';

		// Show indicator if file is already in this workspace (use layers icon like tab indicators)
		if (alreadyHasFile) {
			const indicator = el.createSpan('wn-picker-has-file');
			setIcon(indicator, 'layers');
			indicator.setAttribute('aria-label', 'File already open in this workspace');
		}

		// Show group if applicable
		const group = workspaceManager.getWorkspaceGroup(workspaceName);
		if (group) {
			const groupSpan = el.createSpan('wn-picker-group');
			groupSpan.textContent = workspaceManager.getGroupFullLabel(group);
		}
	}

	onChooseItem(workspace: string, evt: MouseEvent | KeyboardEvent): void {
		// Check if file is already open in this workspace
		const workspaceManager = this.plugin.getWorkspaceManager();
		const openFiles = workspaceManager.getOpenFilesInWorkspace(workspace);
		if (openFiles.includes(this.filePath)) {
			notify(`File is already open in "${workspace}"`);
			return;
		}

		this.onSelect(workspace);
	}
}

// ───────────────────────────────────────────────────────────────────────────────
// Workspace Modal Class
// ───────────────────────────────────────────────────────────────────────────────

export class WorkspaceSwitcherModal extends FuzzySuggestModal<string> {
	plugin:             WorkspaceNavigator;
	workspaces:         string[];
	popper:             PopperInstance | null = null;
	private lastRenderedGroup: string | null | undefined = undefined;
	// Folder mode (see getFoundItems): the last item of each card, the first
	// item of each card that has more under it, and the groups whose
	// not-created subgroups were asked for.
	private cardLast    = new Set<string>();
	private cardHasBody = new Set<string>();
	private shownEmpty  = new Set<string>();
	private draggedWorkspace: string | null = null;
	private draggedGroup:     string | null = null;
	private draggedElement:   HTMLElement | null = null;
	private dragGhost:        HTMLElement | null = null;

	constructor(app: App, plugin: WorkspaceNavigator) {
		super(app);
		this.plugin = plugin;

		// Add class for transparent modal if enabled in settings
		this.modalEl.addClass('wn-switcher-modal', 'wn-root');
		if (plugin.settings.transparentModal) {
			this.modalEl.addClass('wn-switcher-modal-transparent');
		}

		this.setPlaceholder('Type workspace name...');

		// Add instructions if enabled
		if (plugin.settings.showInstructions) {
			this.setInstructions([
				{ command: '↵', purpose: 'switch' },
				{ command: 'shift ↵', purpose: 'save & switch' },
				{ command: 'alt ↵', purpose: 'save & switch' },
				{ command: 'ctrl ↵', purpose: 'rename' },
				{ command: 'ctrl d', purpose: 'duplicate' },
				{ command: 'shift ⌫', purpose: 'delete' },
				{ command: 'esc', purpose: 'cancel' }
			]);
		}

		// ═══════════════════════════════════════════════════════════════
		// Replace scope with custom one - just like original plugin
		// ═══════════════════════════════════════════════════════════════
		this.scope = new Scope();
		this.setupScope();
	}

	setupScope(): void {
		// Escape to close modal
		this.scope.register([], 'Escape', (evt: KeyboardEvent) => {
			this.close();
			return false;
		});

		// Arrow keys for navigation
		this.scope.register([], 'ArrowDown', (evt: KeyboardEvent) => {
			chooserOf(this).setSelectedItem(chooserOf(this).selectedItem + 1, evt);
			return false;
		});

		this.scope.register([], 'ArrowUp', (evt: KeyboardEvent) => {
			chooserOf(this).setSelectedItem(chooserOf(this).selectedItem - 1, evt);
			return false;
		});

		// Register Enter to handle both rename and workspace switching
		this.scope.register([], 'Enter', (evt: KeyboardEvent) => {
			return this.useSelectedItem(evt);
		});

		// Ctrl+Enter for rename
		this.scope.register(['Ctrl'], 'Enter', (evt: KeyboardEvent) => {
			evt.preventDefault();
			this.onRenameClick(evt);
			return false;
		});

		// Ctrl+D for duplicate
		this.scope.register(['Ctrl'], 'd', (evt: KeyboardEvent) => {
			evt.preventDefault();
			this.duplicateWorkspace();
			return false;
		});

		// Shift+Delete for delete
		this.scope.register(['Shift'], 'Delete', (evt: KeyboardEvent) => {
			evt.preventDefault();
			this.deleteWorkspace();
			return false;
		});

		// Shift+Enter for save & switch
		this.scope.register(['Shift'], 'Enter', (evt: KeyboardEvent) => {
			return this.useSelectedItem(evt);
		});

		// Alt+Enter for save & switch
		this.scope.register(['Alt'], 'Enter', (evt: KeyboardEvent) => {
			return this.useSelectedItem(evt);
		});
	}

	useSelectedItem(evt: KeyboardEvent): boolean {
		const targetEl = (evt as any).composedPath ? (evt as any).composedPath()[0] as HTMLElement : evt.target as HTMLElement;

		// If we're editing a contentEditable element, handle rename
		if (targetEl && targetEl.contentEditable === 'true') {
			// Check if this is a group header rename (just blur to trigger save)
			if (targetEl.closest('.wn-group-header')) {
				evt.preventDefault();
				targetEl.blur();
				return false;
			}
			// Otherwise it's a workspace rename
			this.handleRename(targetEl);
			return false;
		}

		// Otherwise, proceed with normal item selection
		const selectedItem = chooserOf(this).selectedItem;
		const values = chooserOf(this).values;
		// (typed accessor now flags that the chooser's values can be null)

		if (values && selectedItem >= 0 && selectedItem < values.length) {
			const item = values[selectedItem];
			this.selectSuggestion(item, evt);
			return false;
		}

		return false;
	}

	open(): void {
		// Push custom scope - just like original plugin
		(this.app as any).keymap.pushScope(this.scope);
		super.open();
	}

	// Override selectSuggestion to prevent selection during rename mode or right-click
	selectSuggestion(value: FuzzyMatch<string>, evt: MouseEvent | KeyboardEvent): void {
		// Check if this is a right-click - never select on right-click
		if (evt instanceof MouseEvent && evt.button === 2) {
			return;
		}

		// Check if any item is in rename mode
		const renamingItem = this.modalEl.querySelector('.wn-suggestion-item.is-renaming');
		if (renamingItem) {
			// Don't select - we're in rename mode
			return;
		}

		// Check if a group header is in rename mode
		const renamingGroup = this.modalEl.querySelector('.wn-group-header.is-renaming');
		if (renamingGroup) {
			return;
		}

		// Group-heading placeholders toggle IN PLACE: the base implementation
		// closes the modal before onChooseItem runs, so routing heading clicks
		// (or Enter on a heading) through normal selection collapsed the group
		// and then closed the switcher. Found live by the CDP suite.
		const item = value?.item ?? '';
		// The folded not-created line opens in place too.
		const more = this.isMorePlaceholder(item);
		if (more) {
			this.shownEmpty.add(more);
			this.lastRenderedGroup = undefined;
			refreshSuggestions(this);
			this.createActionButtons();
			return;
		}
		const group = this.isCollapsedGroupPlaceholder(item) ?? this.isEmptyGroupPlaceholder(item);
		if (group) {
			void this.onGroupToggleCollapse(group);
			return;
		}

		// Proceed with normal selection
		super.selectSuggestion(value, evt);
	}

	onOpen(): void {
		super.onOpen();

		// Reset group tracking for headers
		this.lastRenderedGroup = undefined;

		// Hide search box if disabled in settings
		if (!this.plugin.settings.showSearchBox) {
			this.modalEl.addClass('wn-switcher-no-search');
		}

		// Position modal above status bar using Popper
		const statusBar = document.body.querySelector('.wn-status');
		if (statusBar) {
			this.popper = createPopper(statusBar as HTMLElement, this.modalEl, {
				placement: 'top-start',
				modifiers: [{ name: 'offset', options: { offset: [0, 10] } }]
			});
		}

		// Add action buttons footer
		this.createActionButtons();

		// Set up global mouse handlers for drag-and-drop
		this.setupDragHandlers();
	}

	// ─────────────────────────────────────────────────────────────────
	// Action buttons (top-right and bottom-right)
	// ─────────────────────────────────────────────────────────────────

	private topActionsEl: HTMLElement | null = null;
	private bottomActionsEl: HTMLElement | null = null;

	private createActionButtons(): void {
		// Remove existing if present
		if (this.topActionsEl) this.topActionsEl.remove();
		if (this.bottomActionsEl) this.bottomActionsEl.remove();

		// Get the suggestion container to position relative to it
		const resultsContainer = this.modalEl.querySelector('.prompt-results');
		if (!resultsContainer) return;

		// ─────────────────────────────────────────────────────────────
		// Top-right: Expand/Collapse All
		// ─────────────────────────────────────────────────────────────
		const topActions = document.createElement('div');
		topActions.className = 'wn-actions-top';

		const expandCollapseBtn = document.createElement('button');
		expandCollapseBtn.className = 'wn-action-btn btn-expand-collapse';
		this.updateExpandCollapseButton(expandCollapseBtn);
		expandCollapseBtn.addEventListener('click', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			this.toggleAllGroups(expandCollapseBtn);
		});
		topActions.appendChild(expandCollapseBtn);

		resultsContainer.insertBefore(topActions, resultsContainer.firstChild);
		this.topActionsEl = topActions;

		// ─────────────────────────────────────────────────────────────
		// Bottom-right: + Group, + Workspace, Sidebar, Settings
		// ─────────────────────────────────────────────────────────────
		const bottomActions = document.createElement('div');
		bottomActions.className = 'wn-actions-bottom';

		// + Group button
		const addGroupBtn = document.createElement('button');
		addGroupBtn.className = 'wn-action-btn btn-add-group';
		const groupIcon = document.createElement('span');
		setIcon(groupIcon, 'folder-plus');
		addGroupBtn.appendChild(groupIcon);
		addGroupBtn.appendChild(document.createTextNode('Group'));
		addGroupBtn.setAttribute('aria-label', 'Create a new group');
		addGroupBtn.addEventListener('click', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			this.openNewGroupModal();
		});
		// Found groups come from folders, so there is no group to add by hand.
		if (!this.plugin.getWorkspaceManager().isFoundMode()) bottomActions.appendChild(addGroupBtn);

		// + Workspace button
		const addWorkspaceBtn = document.createElement('button');
		addWorkspaceBtn.className = 'wn-action-btn btn-add-workspace';
		const workspaceIcon = document.createElement('span');
		setIcon(workspaceIcon, 'file-plus');
		addWorkspaceBtn.appendChild(workspaceIcon);
		addWorkspaceBtn.appendChild(document.createTextNode('Workspace'));
		addWorkspaceBtn.setAttribute('aria-label', 'Save current layout as new workspace');
		addWorkspaceBtn.addEventListener('click', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			this.openNewWorkspaceModal();
		});
		bottomActions.appendChild(addWorkspaceBtn);

		// Sidebar button (panel-left icon)
		const sidebarBtn = document.createElement('button');
		sidebarBtn.className = 'wn-action-btn btn-sidebar';
		setIcon(sidebarBtn, 'panel-left');
		sidebarBtn.setAttribute('aria-label', 'Open sidebar navigator');
		sidebarBtn.addEventListener('click', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			this.close();
			this.plugin.activateSidebarView();
		});
		bottomActions.appendChild(sidebarBtn);

		// Style Settings button (palette icon) — only when enabled in settings AND installed
		if (this.plugin.settings.showStyleSettingsInModal && this.plugin.isStyleSettingsEnabled()) {
			const styleBtn = document.createElement('button');
			styleBtn.className = 'wn-action-btn btn-style-settings';
			setIcon(styleBtn, 'palette');
			styleBtn.setAttribute('aria-label', 'Open Style Settings');
			styleBtn.addEventListener('click', (evt) => {
				evt.preventDefault();
				evt.stopPropagation();
				this.close();
				this.plugin.openStyleSettings();
			});
			bottomActions.appendChild(styleBtn);
		}

		// Settings button (gear icon)
		const settingsBtn = document.createElement('button');
		settingsBtn.className = 'wn-action-btn btn-settings';
		setIcon(settingsBtn, 'settings');
		settingsBtn.setAttribute('aria-label', 'Open plugin settings');
		settingsBtn.addEventListener('click', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			this.close();
			// Open Obsidian settings and navigate to this plugin's tab
			(this.app as any).setting.open();
			(this.app as any).setting.openTabById('workspace-navigator');
		});
		bottomActions.appendChild(settingsBtn);

		resultsContainer.appendChild(bottomActions);
		this.bottomActionsEl = bottomActions;
	}

	private updateExpandCollapseButton(btn: HTMLElement): void {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const allGroups = workspaceManager.getAllGroupsOrdered(this.plugin.settings.manualSortOrder);

		// Check if any group is collapsed
		const anyCollapsed = allGroups.some(g => workspaceManager.isGroupCollapsed(g));

		// Clear and rebuild button content (icon only)
		btn.empty();

		if (anyCollapsed) {
			setIcon(btn, 'chevrons-up');
			btn.setAttribute('aria-label', 'Expand all groups');
		} else {
			setIcon(btn, 'chevrons-down');
			btn.setAttribute('aria-label', 'Collapse all groups');
		}
	}

	private toggleAllGroups(btn: HTMLElement): void {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const allGroups = workspaceManager.getAllGroupsOrdered(this.plugin.settings.manualSortOrder);

		// Check if any group is collapsed
		const anyCollapsed = allGroups.some(g => workspaceManager.isGroupCollapsed(g));

		// If any collapsed, expand all; otherwise collapse all
		const newState = !anyCollapsed;
		for (const group of allGroups) {
			workspaceManager.setGroupCollapsed(group, newState);
		}

		// Save and refresh
		this.plugin.saveSettings();
		this.lastRenderedGroup = undefined;
		refreshSuggestions(this);

		// Re-add action buttons (updateSuggestions clears the container)
		this.createActionButtons();
	}

	private openNewGroupModal(): void {
		// Use GroupStylePickerModal with empty name - user fills it in
		const modal = new GroupStylePickerModal(this.app, this.plugin, '', async (result) => {
			if (!result.newName || !result.newName.trim()) {
				notify('Group name is required', 'warn');
				return;
			}

			const trimmedName = result.newName.trim();
			const workspaceManager = this.plugin.getWorkspaceManager();

			// Check if group already exists
			if (workspaceManager.getGroups().includes(trimmedName)) {
				notify(`Group "${trimmedName}" already exists`, 'warn');
				return;
			}

			// Add group to groupOrder so it appears even when empty
			const order = workspaceManager.getGroupOrder();
			order.push(trimmedName);
			workspaceManager.setGroupOrder(order);

			// Create group with styling
			workspaceManager.setGroupIcon(trimmedName, result.icon || 'folder');
			if (result.iconColor) workspaceManager.setGroupIconColor(trimmedName, result.iconColor);
			if (result.textColor) workspaceManager.setGroupColor(trimmedName, result.textColor);
			if (result.textBold) workspaceManager.setGroupBold(trimmedName, true);
			if (result.textItalic) workspaceManager.setGroupItalic(trimmedName, true);

			await this.plugin.saveSettings();
			await workspaceManager.saveLog();
			notify(`Created group "${trimmedName}"`, 'success');

			// Refresh modal
			this.lastRenderedGroup = undefined;
			refreshSuggestions(this);
			this.createActionButtons();

			// Also refresh sidebar if open
			this.plugin.refreshSidebarView();
		});
		modal.open();
	}

	private openNewWorkspaceModal(): void {
		// Use WorkspaceStyleModal with empty name - user fills it in
		const modal = new WorkspaceStyleModal(
			this.app,
			this.plugin,
			'',  // Empty name for new workspace
			{
				group: this.plugin.settings.defaultGroup || '',
				icon: '',
				iconColor: '',
				nameColor: '',
				nameBold: false,
				nameItalic: false,
			},
			async (result) => {
				const newName = result.newName?.trim();
				if (!newName) {
					notify('Workspace name is required', 'warn');
					return;
				}

				const workspaceManager = this.plugin.getWorkspaceManager();

				// Check if workspace already exists
				if (workspaceManager.hasWorkspace(newName)) {
					notify(`Workspace "${newName}" already exists`, 'warn');
					return;
				}

				// Save current layout as new workspace
				await workspaceManager.saveWorkspace(newName, this.plugin.settings.rememberNavigationLayout);

				// Apply styling
				if (result.group) workspaceManager.moveWorkspaceToGroup(newName, result.group);
				if (result.icon) workspaceManager.setWorkspaceIcon(newName, result.icon, result.iconColor);
				if (result.nameColor || result.nameBold || result.nameItalic) {
					workspaceManager.setWorkspaceNameStyle(newName, {
						color: result.nameColor || undefined,
						bold: result.nameBold,
						italic: result.nameItalic,
					});
				}

				await this.plugin.saveSettings();
				notify(`Created workspace "${newName}"`, 'success');

				// Refresh
				this.lastRenderedGroup = undefined;
				refreshSuggestions(this);
				this.createActionButtons();
			}
		);
		modal.open();
	}

	// ─────────────────────────────────────────────────────────────────
	// Drag-and-drop handlers
	// ─────────────────────────────────────────────────────────────────

	private setupDragHandlers(): void {
		const onMouseMove = (evt: MouseEvent) => {
			if (!this.dragGhost) return;
			if (!this.draggedWorkspace && !this.draggedGroup) return;

			// Move ghost to follow cursor
			this.dragGhost.style.left = `${evt.clientX + 10}px`;
			this.dragGhost.style.top = `${evt.clientY - 10}px`;

			// Find element underneath (ghost already has pointerEvents: 'none')
			const target = document.elementFromPoint(evt.clientX, evt.clientY) as HTMLElement;

			// Remove previous drop-target styling
			this.modalEl.querySelectorAll('.drop-target-above, .drop-target-below, .drag-over').forEach(e => {
				e.removeClass('drop-target-above', 'drop-target-below', 'drag-over');
			});

			// If dragging a group, only show indicators on other group headers
			if (this.draggedGroup) {
				const groupHeader = target?.closest('.wn-group-header') as HTMLElement;
				if (groupHeader && groupHeader !== this.draggedElement) {
					const rect = groupHeader.getBoundingClientRect();
					const midY = rect.top + rect.height / 2;
					const insertBefore = evt.clientY < midY;

					// Drop indicator via the .drop-target-* classes (styles.css)
					groupHeader.addClass(insertBefore ? 'drop-target-above' : 'drop-target-below');

					(this as any)._dropTarget = {
						group: groupHeader.dataset.groupName,
						insertBefore: insertBefore
					};
				} else {
					(this as any)._dropTarget = null;
				}
				return;
			}

			// Dragging a workspace
			const workspaceItem = target?.closest('.wn-suggestion-item') as HTMLElement;
			const groupHeader = target?.closest('.wn-group-header') as HTMLElement;

			if (workspaceItem && workspaceItem !== this.draggedElement) {
				const rect = workspaceItem.getBoundingClientRect();
				const midY = rect.top + rect.height / 2;
				const insertBefore = evt.clientY < midY;

				// Drop indicator via the .drop-target-* classes (styles.css)
				workspaceItem.addClass(insertBefore ? 'drop-target-above' : 'drop-target-below');

				// Store drop target info
				(this as any)._dropTarget = {
					workspace: workspaceItem.dataset.workspaceName,
					insertBefore: insertBefore
				};
			} else if (groupHeader) {
				// Highlight group header
				groupHeader.addClass('drag-over');
				(this as any)._dropTarget = null;
			} else {
				(this as any)._dropTarget = null;
			}
		};

		const onMouseUp = async (evt: MouseEvent) => {
			const workspaceManager = this.plugin.getWorkspaceManager();
			const useManualOrder = this.plugin.settings.manualSortOrder;
			let moved = false;

			// Handle group dragging
			if (this.draggedGroup) {
				const dropTarget = (this as any)._dropTarget;
				if (dropTarget?.group && useManualOrder && dropTarget.group !== this.draggedGroup) {
					const position = dropTarget.insertBefore ? 'before' : 'after';
					workspaceManager.moveGroupRelativeTo(this.draggedGroup, dropTarget.group, position);
					await this.plugin.saveSettings();
					moved = true;
				}

				if (moved) {
					this.lastRenderedGroup = undefined;
					refreshSuggestions(this);
					this.createActionButtons();
				}

				this.cleanupDrag();
				return;
			}

			// Handle workspace dragging
			if (!this.draggedWorkspace) {
				this.cleanupDrag();
				return;
			}

			// Check if we have a drop target (dropping near a workspace)
			const dropTarget = (this as any)._dropTarget;
			if (dropTarget?.workspace) {
				// Get the group of the target workspace
				const targetGroup = workspaceManager.getWorkspaceGroup(dropTarget.workspace);
				const currentGroup = workspaceManager.getWorkspaceGroup(this.draggedWorkspace);

				if (currentGroup !== targetGroup) {
					// Moving between groups
					const position = dropTarget.insertBefore ? 'before' : 'after';
					if (useManualOrder) {
						workspaceManager.moveWorkspaceRelativeTo(this.draggedWorkspace, dropTarget.workspace, position);
					} else {
						workspaceManager.moveWorkspaceToGroup(this.draggedWorkspace, targetGroup);
					}
					await this.plugin.saveSettings();

					const groupDisplay = workspaceManager.getGroupFullLabel(targetGroup);
					notify(`Moved "${this.draggedWorkspace}" to ${groupDisplay}`, 'success');
					moved = true;
				} else if (useManualOrder && this.draggedWorkspace !== dropTarget.workspace) {
					// Reordering within the same group
					const position = dropTarget.insertBefore ? 'before' : 'after';
					workspaceManager.moveWorkspaceRelativeTo(this.draggedWorkspace, dropTarget.workspace, position);
					await this.plugin.saveSettings();
					moved = true;
				}
			} else {
				// Check if dropped on a group header (.wn-drag-ghost always has
				// pointer-events: none, so elementFromPoint sees through it)
				const target = document.elementFromPoint(evt.clientX, evt.clientY) as HTMLElement;

				const groupHeader = target?.closest('.wn-group-header') as HTMLElement;
				if (groupHeader && groupHeader.dataset.groupName) {
					const groupName = groupHeader.dataset.groupName;
					const isNoGroup = groupName === '\x00nogroup';
					const targetGroup = isNoGroup ? null : groupName;
					const currentGroup = workspaceManager.getWorkspaceGroup(this.draggedWorkspace);

					if (currentGroup !== targetGroup) {
						workspaceManager.moveWorkspaceToGroup(this.draggedWorkspace, targetGroup);
						await this.plugin.saveSettings();

						const groupDisplay = workspaceManager.getGroupFullLabel(targetGroup);
						notify(`Moved "${this.draggedWorkspace}" to ${groupDisplay}`, 'success');
						moved = true;
					}
				}
			}

			// Refresh if moved
			if (moved) {
				this.lastRenderedGroup = undefined;
				refreshSuggestions(this);
				this.createActionButtons();
			}

			// Clean up drag state
			this.cleanupDrag();
		};

		// Store handlers for cleanup
		(this as any)._dragMouseMove = onMouseMove;
		(this as any)._dragMouseUp = onMouseUp;

		document.addEventListener('mousemove', onMouseMove);
		document.addEventListener('mouseup', onMouseUp);
	}

	private createDragGhost(workspaceName: string): void {
		this.dragGhost = document.createElement('div');
		// All ghost styling lives in the .wn-drag-ghost CSS class (styles.css);
		// this previously re-declared those 13 properties inline, an exact duplicate.
		this.dragGhost.addClass('wn-drag-ghost');

		// Add workspace name only (no handle needed in the switcher modal)
		const nameSpan = document.createElement('span');
		nameSpan.textContent = workspaceName;
		this.dragGhost.appendChild(nameSpan);

		document.body.appendChild(this.dragGhost);
	}

	private cleanupDrag(): void {
		if (this.draggedElement) {
			this.draggedElement.removeClass('is-dragging');
		}
		if (this.dragGhost) {
			this.dragGhost.remove();
			this.dragGhost = null;
		}
		this.draggedWorkspace = null;
		this.draggedGroup = null;
		this.draggedElement = null;
		(this as any)._dropTarget = null;
		document.body.removeClass('wn-dragging');
		this.modalEl.querySelectorAll('.drop-target-above, .drop-target-below, .drag-over').forEach(e => {
			e.removeClass('drop-target-above', 'drop-target-below', 'drag-over');
		});
	}

	private startWorkspaceDrag(evt: MouseEvent, workspaceName: string, el: HTMLElement): void {
		this.draggedWorkspace = workspaceName;
		this.draggedElement   = el;
		el.addClass('is-dragging');
		document.body.addClass('wn-dragging');
		this.createDragGhost(workspaceName);
		this.dragGhost!.style.left = `${evt.clientX + 10}px`;
		this.dragGhost!.style.top  = `${evt.clientY - 10}px`;
	}

	onClose(): void {
		// Pop custom scope
		(this.app as any).keymap.popScope(this.scope);

		// Cleanup drag handlers
		if ((this as any)._dragMouseMove) {
			document.removeEventListener('mousemove', (this as any)._dragMouseMove);
		}
		if ((this as any)._dragMouseUp) {
			document.removeEventListener('mouseup', (this as any)._dragMouseUp);
		}
		this.cleanupDrag();

		// Cleanup popper instance
		if (this.popper) {
			this.popper.destroy();
			this.popper = null;
		}
		super.onClose();
	}

	// ─────────────────────────────────────────────────────────────────
	// Get list of workspaces (sorted by group, then alphabetically)
	// ─────────────────────────────────────────────────────────────────

	getItems(): string[] {
		const workspaceManager = this.plugin.getWorkspaceManager();
		if (workspaceManager.isFoundMode()) return this.getFoundItems();
		const useManualOrder   = this.plugin.settings.manualSortOrder;
		const allGroups        = workspaceManager.getAllGroupsOrdered(useManualOrder);
		const hasNamedGroups   = workspaceManager.getGroups().length > 0;
		const result: string[] = [];

		// Add workspaces by group (including '\x00nogroup' for ungrouped)
		for (const group of allGroups) {
			const isNoGroup = group === '\x00nogroup';

			// Only show "No Group" header if there are named groups
			if (isNoGroup && !hasNamedGroups) {
				// No named groups, just add ungrouped workspaces without header
				const workspaces = workspaceManager.getWorkspacesByGroupOrdered(null, useManualOrder);
				result.push(...workspaces);
				continue;
			}

			if (workspaceManager.isGroupCollapsed(group)) {
				// Add a placeholder for collapsed group (will render header only)
				result.push(`\x00collapsed:${group}`);
			} else {
				// For '\x00nogroup', get ungrouped workspaces (null group)
				const actualGroup = isNoGroup ? null : group;
				const workspaces = workspaceManager.getWorkspacesByGroupOrdered(actualGroup, useManualOrder);

				if (workspaces.length === 0 && !isNoGroup) {
					// Empty named group - add placeholder so header is shown
					result.push(`\x00empty:${group}`);
				} else {
					result.push(...workspaces);
				}
			}
		}

		return result;
	}

	/**
	 * The list while groups come from folders: one card per top-level group.
	 * Inside it come the group's own workspaces, then each subgroup that has
	 * workspaces, then the subgroups with none, folded into one line until
	 * asked for or until something is typed in the search box. (User rulings
	 * 2026-12-03: subgroups live inside their group, not beside it; fold the
	 * not-created ones.)
	 */
	private getFoundItems(): string[] {
		const manager   = this.plugin.getWorkspaceManager();
		const manual    = this.plugin.settings.manualSortOrder;
		const searching = (this.inputEl?.value ?? '').trim().length > 0;
		const result: string[] = [];
		this.cardLast.clear();
		this.cardHasBody.clear();

		for (const group of manager.getAllGroupsOrdered(manual)) {
			if (manager.getGroupParent(group)) continue;  // drawn inside the parent's card
			const start = result.length;

			if (group === '\x00nogroup') {
				result.push(...manager.getWorkspacesByGroupOrdered(null, manual));
			} else if (manager.isGroupCollapsed(group)) {
				result.push(`\x00collapsed:${group}`);
			} else {
				const own = manager.getWorkspacesByGroupOrdered(group, manual);
				if (own.length === 0) result.push(`\x00create:${group}`);
				else result.push(...own);

				const empty: string[] = [];
				for (const sub of manager.getSubgroups(group)) {
					const workspaces = manager.getWorkspacesByGroupOrdered(sub, manual);
					if (workspaces.length === 0) empty.push(sub);
					else if (manager.isGroupCollapsed(sub)) result.push(`\x00collapsed:${sub}`);
					else result.push(...workspaces);
				}
				if (empty.length > 1 && !searching && !this.shownEmpty.has(group)) {
					result.push(`\x00more:${group}`);
				} else {
					for (const sub of empty) result.push(`\x00create:${sub}`);
				}
			}

			if (result.length > start) {
				this.cardLast.add(result[result.length - 1]);
				if (result.length - start > 1) this.cardHasBody.add(result[start]);
			}
		}
		return result;
	}

	/**
	 * Check if an item is the one line that stands for a group's subgroups with no workspace yet
	 */
	private isMorePlaceholder(item: string): string | null {
		if (item.startsWith('\x00more:')) {
			return item.substring('\x00more:'.length);
		}
		return null;
	}

	/**
	 * Check if an item is a collapsed group placeholder
	 */
	private isCollapsedGroupPlaceholder(item: string): string | null {
		if (item.startsWith('\x00collapsed:')) {
			return item.substring('\x00collapsed:'.length);
		}
		return null;
	}

	/**
	 * Check if an item is an empty group placeholder
	 */
	private isEmptyGroupPlaceholder(item: string): string | null {
		if (item.startsWith('\x00empty:')) {
			return item.substring('\x00empty:'.length);
		}
		return null;
	}

	/**
	 * Check if an item stands for a found group's workspace that has not been created yet
	 */
	private isCreatePlaceholder(item: string): string | null {
		if (item.startsWith('\x00create:')) {
			return item.substring('\x00create:'.length);
		}
		return null;
	}

	// ─────────────────────────────────────────────────────────────────
	// Get display text for workspace
	// ─────────────────────────────────────────────────────────────────

	getItemText(workspace: string): string {
		// For collapsed group placeholders, return the group name for search
		const collapsedGroup = this.isCollapsedGroupPlaceholder(workspace);
		if (collapsedGroup) {
			return this.plugin.getWorkspaceManager().getGroupLabel(collapsedGroup);
		}
		// For empty group placeholders, return the group name for search
		const emptyGroup = this.isEmptyGroupPlaceholder(workspace);
		if (emptyGroup) {
			return emptyGroup;
		}
		const createGroup = this.isCreatePlaceholder(workspace);
		if (createGroup) {
			return this.plugin.getWorkspaceManager().getGroupLabel(createGroup);
		}
		if (this.isMorePlaceholder(workspace)) {
			return 'not created';
		}
		return workspace;
	}

	// ─────────────────────────────────────────────────────────────────
	// Render suggestion with rename button
	// ─────────────────────────────────────────────────────────────────

	renderSuggestion(item: FuzzyMatch<string>, el: HTMLElement): void {
		const workspaceManager = this.plugin.getWorkspaceManager();

		// Check if this is a collapsed group placeholder
		const collapsedGroup = this.isCollapsedGroupPlaceholder(item.item);
		if (collapsedGroup) {
			// Render collapsed group header only (no workspace item)
			this.lastRenderedGroup = collapsedGroup === '\x00nogroup' ? null : collapsedGroup;
			el.empty();
			el.addClass('wn-group-header', 'is-collapsed');
			this.renderGroupHeaderElement(el, collapsedGroup, true);
			if (workspaceManager.getGroupParent(collapsedGroup) && this.cardLast.has(item.item)) el.addClass('in-group-last');
			return;
		}

		// Check if this is an empty group placeholder
		const emptyGroup = this.isEmptyGroupPlaceholder(item.item);
		if (emptyGroup) {
			// Render empty group header with "(empty)" indicator
			this.lastRenderedGroup = emptyGroup;
			el.empty();
			el.addClass('wn-group-header', 'is-empty');
			this.renderGroupHeaderElement(el, emptyGroup, false, true);

			// Add "(empty)" text
			const emptyIndicator = el.createSpan('wn-group-empty-indicator');
			emptyIndicator.textContent = '(empty)';
			return;
		}

		// The folded line for a group's subgroups with no workspace yet.
		const moreGroup = this.isMorePlaceholder(item.item);
		if (moreGroup) {
			const empty = workspaceManager.getSubgroups(moreGroup)
				.filter(sub => workspaceManager.getWorkspacesByGroup(sub).length === 0)
				.map(sub => workspaceManager.getGroupLabel(sub));
			el.empty();
			el.addClass('wn-suggestion-item', 'in-group', 'is-sub', 'is-more');
			if (this.cardLast.has(item.item)) el.addClass('in-group-last');
			const iconSpan = el.createSpan('wn-icon-column is-default');
			setIcon(iconSpan, 'plus');
			el.createSpan({ cls: 'wn-name-text', text: `${empty.length} more not created: ${empty.slice(0, 3).join(', ')}${empty.length > 3 ? ', ...' : ''}` });
			el.setAttribute('aria-label', `Show the ${empty.length} subgroups of ${workspaceManager.getGroupLabel(moreGroup)} that have no workspace yet`);
			return;
		}

		// A found group with no workspace yet: its header is the whole row
		// and says "not created". Choosing it creates the workspace and
		// switches to it. One line per group: a header plus a row of the same
		// name doubled the list (seen live 2026-12-03).
		const createGroup = this.isCreatePlaceholder(item.item);
		if (createGroup) {
			this.lastRenderedGroup = createGroup;
			el.empty();
			el.addClass('wn-group-header', 'is-uncreated');
			this.renderGroupHeaderElement(el, createGroup, false, true);
			el.createSpan({ cls: 'wn-uncreated-tag', text: 'not created' });
			if (this.cardHasBody.has(item.item)) el.addClass('has-body');
			if (workspaceManager.getGroupParent(createGroup) && this.cardLast.has(item.item)) el.addClass('in-group-last');
			el.setAttribute('aria-label', `Create a workspace for ${workspaceManager.getGroupFullLabel(createGroup)} and switch to it`);
			return;
		}

		// Normal workspace item
		super.renderSuggestion(item, el);

		const workspaceName = item.item;

		// Check if we need to add a group header
		const currentGroup = workspaceManager.getWorkspaceGroup(workspaceName);
		const hasNamedGroups = workspaceManager.getGroups().length > 0;

		if (currentGroup !== this.lastRenderedGroup) {
			this.lastRenderedGroup = currentGroup;

			// Only show "No Group" header if there are named groups
			const shouldShowHeader = currentGroup !== null || hasNamedGroups;

			if (shouldShowHeader) {
				const header = document.createElement('div');
				header.addClass('wn-group-header');

				// Use '\x00nogroup' as internal key for "No Group"
				const groupKey = currentGroup || '\x00nogroup';
				this.renderGroupHeaderElement(header, groupKey, false);

				el.parentElement?.insertBefore(header, el);
			}
		}

		// Add data attribute for rename functionality
		el.dataset.workspaceName = workspaceName;
		el.addClass('wn-suggestion-item');
		if (workspaceManager.getGroupParent(currentGroup)) el.addClass('is-sub');

		// Right-click triggers quick inline rename
		// Intercept mousedown for right-click to prevent FuzzySuggestModal from handling it
		el.addEventListener('mousedown', (evt) => {
			if (evt.button === 2) {  // Right-click
				evt.preventDefault();
				evt.stopPropagation();
				evt.stopImmediatePropagation();
			}
		}, true);  // Capture phase

		el.addEventListener('contextmenu', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			evt.stopImmediatePropagation();
			this.onRenameClick(evt, el);
		}, true);  // Capture phase

		// Prevent selection when in rename mode (all mouse events)
		const preventSelectionInRenameMode = (evt: MouseEvent) => {
			if (el.hasClass('is-renaming')) {
				evt.preventDefault();
				evt.stopPropagation();
				evt.stopImmediatePropagation();
			}
		};
		el.addEventListener('mousedown', preventSelectionInRenameMode, true);
		el.addEventListener('mouseup', preventSelectionInRenameMode, true);
		el.addEventListener('click', preventSelectionInRenameMode, true);

		// Structural styles live in styles.css (.wn-switcher-modal .wn-suggestion-item
		// and the in-group / in-group-last card classes)

		// Apply card styling to all workspaces when groups exist (including "No Group")
		if (hasNamedGroups) {
			el.addClass('in-group');

			// Check if this is the last workspace in the group (for card bottom styling)
			const useManualOrder  = this.plugin.settings.manualSortOrder;
			const groupWorkspaces = workspaceManager.getWorkspacesByGroupOrdered(currentGroup, useManualOrder);
			// In folder mode a card holds a group and its subgroups, so the card's last item closes it.
			const isLastInGroup   = workspaceManager.isFoundMode()
				? this.cardLast.has(workspaceName)
				: groupWorkspaces[groupWorkspaces.length - 1] === workspaceName;
			if (isLastInGroup) {
				el.addClass('in-group-last');
			}
		}

		// Wrap the text content in a span for rename functionality
		const textContent = el.textContent || '';
		el.empty();

		// Allow dragging from the entire row to move a workspace between groups
		if (hasNamedGroups) {
			el.addEventListener('mousedown', (evt) => {
				// Only start drag on left click, not on buttons
				if (evt.button !== 0) return;
				const target = evt.target as HTMLElement;
				if (target.closest('button') || target.closest('.wn-action-btn')) return;

				evt.preventDefault();
				this.startWorkspaceDrag(evt, workspaceName, el);
			});
		}

		// Add workspace icon column (with custom icon or default)
		const icon      = workspaceManager.getWorkspaceIcon(workspaceName);
		const iconColor = workspaceManager.getWorkspaceIconColor(workspaceName);

		const iconSpan = el.createSpan('wn-icon-column');

		if (icon) {
			setIcon(iconSpan, icon);
			if (iconColor) {
				iconSpan.style.color = iconColor;  // user-chosen color: genuinely dynamic
			}
		} else {
			// Default icon for workspaces without a custom icon
			setIcon(iconSpan, 'layout-grid');
			iconSpan.addClass('is-default');
		}

		const textSpan = el.createSpan('wn-name-text');
		textSpan.textContent = textContent;

		// Apply name styling
		const nameStyle = workspaceManager.getWorkspaceNameStyle(workspaceName);
		if (nameStyle.color) textSpan.style.color = nameStyle.color;
		if (nameStyle.bold) textSpan.style.fontWeight = 'bold';
		if (nameStyle.italic) textSpan.style.fontStyle = 'italic';

		// Add active workspace indicator (left border accent via CSS class) plus an
		// explicit "you are here" checkmark, positioned just left of the row buttons.
		const activeWorkspace = workspaceManager.getActiveWorkspace();
		if (activeWorkspace && workspaceName === activeWorkspace) {
			// Structural emphasis (bar + fill) only when the setting is on; the
			// checkmark is added regardless.
			if (this.plugin.settings.highlightActiveWorkspace) {
				// Opaque base + accent gradient and the bar come from the
				// .is-active CSS rule (styles.css)
				el.addClass('is-active');
			}

			const activeCheck = el.createSpan('wn-active-check');
			setIcon(activeCheck, 'check');
			activeCheck.setAttribute('aria-label', 'Current workspace');
		}

		// Create delete button (styling in styles.css: .wn-row-action-btn)
		const deleteBtn = el.createDiv('wn-delete-btn wn-row-action-btn wn-row-delete');
		deleteBtn.setAttribute('aria-label', 'Delete workspace');
		setIcon(deleteBtn, 'trash-2');
		deleteBtn.addEventListener('click', (evt) => {
			evt.stopPropagation();
			this.deleteWorkspace(workspaceName);
		});

		// Create edit button (pencil - opens editor modal)
		const editBtn = el.createDiv('wn-rename-btn wn-row-action-btn wn-row-edit');
		editBtn.setAttribute('aria-label', 'Edit workspace');
		setIcon(editBtn, 'pencil');
		editBtn.addEventListener('click', (evt) => {
			evt.stopPropagation();
			this.onIconClick(workspaceName);
		});
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle rename click
	// ─────────────────────────────────────────────────────────────────

	onRenameClick(evt: MouseEvent | KeyboardEvent, el?: HTMLElement): void {
		if (!el) {
			const selectedItem = chooserOf(this).selectedItem;
			const suggestions = chooserOf(this).suggestions;
			if (selectedItem >= 0 && selectedItem < suggestions.length) {
				el = suggestions[selectedItem];
			}
		}

		if (!el) return;
		evt.stopPropagation();
		// A not-yet-created row has no workspace to rename.
		if (el.hasClass('is-uncreated')) return;

		const textSpan = el.querySelector('.wn-name-text') as HTMLElement;
		if (!textSpan) return;

		// If already in rename mode, save the rename (don't cancel)
		if (textSpan.contentEditable === 'true') {
			// Save rename and exit rename mode
			this.handleRename(textSpan);
			return;
		}

		// Enter rename mode
		el.addClass('is-renaming');
		textSpan.contentEditable = 'true';

		// Select all text
		const selection = window.getSelection();
		const range = document.createRange();
		if (selection) {
			selection.removeAllRanges();
			range.selectNodeContents(textSpan);
			range.collapse(false);
			selection.addRange(range);
		}
		textSpan.focus();

		// Handle blur - save rename (not cancel)
		textSpan.onblur = () => {
			// Small delay to allow click events to process first
			setTimeout(() => {
				if (textSpan.contentEditable === 'true') {
					this.handleRename(textSpan);
				}
			}, 50);
		};
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle workspace rename (called from onChooseItem when Enter is pressed)
	// ─────────────────────────────────────────────────────────────────

	async handleRename(textSpan: HTMLElement): Promise<void> {
		const el = textSpan.closest('.wn-suggestion-item') as HTMLElement;
		if (!el) return;

		const oldName = el.dataset.workspaceName;
		const newName = textSpan.textContent?.trim();

		if (!oldName || !newName || oldName === newName) {
			textSpan.textContent = oldName || '';
			textSpan.contentEditable = 'false';
			el.removeClass('is-renaming');
			return;
		}

		const workspaceManager = this.plugin.getWorkspaceManager();

		// Check if new name already exists
		if (workspaceManager.hasWorkspace(newName)) {
			notify(`Workspace "${newName}" already exists`, 'warn');
			textSpan.textContent = oldName;
			textSpan.focus();
			return;
		}

		// Perform the rename
		workspaceManager.renameWorkspace(oldName, newName);

		// Rename navigation layout data
		const layout = this.plugin.navigationLayouts.get(oldName);
		if (layout) {
			this.plugin.navigationLayouts.delete(oldName);
			this.plugin.navigationLayouts.set(newName, layout);
		}

		// Save changes
		await this.plugin.saveSettings();

		// Exit edit mode
		textSpan.contentEditable = 'false';
		el.removeClass('is-renaming');
		el.dataset.workspaceName = newName;

		// Update suggestions to show new name
		refreshSuggestions(this);

		// Re-add action buttons (updateSuggestions clears them)
		this.createActionButtons();

		// Refresh sidebar view (preserving collapsed state)
		this.plugin.notifySidebarWorkspaceRenamed(oldName, newName);

		notify(`Renamed workspace to "${newName}"`, 'success');
	}


	// ─────────────────────────────────────────────────────────────────
	// Handle workspace deletion
	// ─────────────────────────────────────────────────────────────────

	deleteWorkspace(workspaceName?: string): void {
		const workspaceManager = this.plugin.getWorkspaceManager();

		// If no workspace name provided, use the currently selected one
		if (!workspaceName) {
			const selectedItem = chooserOf(this).selectedItem;
			const suggestions = chooserOf(this).values;
			if (suggestions && selectedItem >= 0 && selectedItem < suggestions.length) {
				workspaceName = suggestions[selectedItem].item;
			}
		}

		// Placeholder rows (group headings, not-yet-created workspaces) are not workspaces.
		if (!workspaceName || workspaceName.startsWith('\x00')) return;

		const doDelete = () => {
			// Delete the workspace
			workspaceManager.deleteWorkspace(workspaceName);

			// Delete navigation layout data
			this.plugin.navigationLayouts.delete(workspaceName);
			this.plugin.saveSettings();

			// Update the suggestions list
			refreshSuggestions(this);
			this.createActionButtons();

			notify(`Deleted workspace: ${workspaceName}`, 'success');
		};

		// Deletion always confirms; there is deliberately no toggle to skip it.
		createConfirmationDialog(this.app, {
			title:    'Delete Workspace',
			text:     `Are you sure you want to delete the workspace "${workspaceName}"?`,
			cta:      'Delete',
			onAccept: doDelete
		});
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle workspace duplication
	// ─────────────────────────────────────────────────────────────────

	duplicateWorkspace(workspaceName?: string): void {
		const workspaceManager = this.plugin.getWorkspaceManager();

		// If no workspace name provided, use the currently selected one
		if (!workspaceName) {
			const selectedItem = chooserOf(this).selectedItem;
			const suggestions = chooserOf(this).values;
			if (suggestions && selectedItem >= 0 && selectedItem < suggestions.length) {
				workspaceName = suggestions[selectedItem].item;
			}
		}

		// Placeholder rows (group headings, not-yet-created workspaces) are not workspaces.
		if (!workspaceName || workspaceName.startsWith('\x00')) return;

		// Generate a unique name for the duplicate
		let newName = `${workspaceName} (copy)`;
		let counter = 2;
		while (workspaceManager.hasWorkspace(newName)) {
			newName = `${workspaceName} (copy ${counter})`;
			counter++;
		}

		// Duplicate the workspace
		workspaceManager.duplicateWorkspace(workspaceName, newName);

		// Also duplicate navigation layout data if it exists
		const layout = this.plugin.navigationLayouts.get(workspaceName);
		if (layout) {
			this.plugin.navigationLayouts.set(newName, JSON.parse(JSON.stringify(layout)));
		}

		this.plugin.saveSettings();

		// Update the suggestions list
		refreshSuggestions(this);
		this.createActionButtons();

		notify(`Duplicated workspace to: ${newName}`, 'success');
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle group rename click (inline editing)
	// ─────────────────────────────────────────────────────────────────

	onGroupRenameClick(header: HTMLElement, textSpan: HTMLElement, groupName: string): void {
		const isNoGroup = groupName === '\x00nogroup';
		// A found group is named by its folder.
		if (this.plugin.getWorkspaceManager().isFoundGroup(groupName)) return;
		const displayName = isNoGroup ? 'No Group' : groupName;

		// Already editing? Cancel it
		if (textSpan.contentEditable === 'true') {
			textSpan.textContent = displayName;
			textSpan.contentEditable = 'false';
			header.removeClass('is-renaming');
			return;
		}

		// Enter edit mode
		header.addClass('is-renaming');
		textSpan.contentEditable = 'true';

		// For "No Group", clear the text so user can type fresh
		if (isNoGroup) {
			textSpan.textContent = '';
		}

		// Place cursor at end (matching workspace rename behavior)
		const selection = window.getSelection();
		const range = document.createRange();
		if (selection) {
			selection.removeAllRanges();
			range.selectNodeContents(textSpan);
			range.collapse(false);
			selection.addRange(range);
		}
		textSpan.focus();

		// Handle blur - save the rename
		const handleBlur = async () => {
			textSpan.removeEventListener('blur', handleBlur);
			textSpan.removeEventListener('keydown', handleKeydown);

			const newName = textSpan.textContent?.trim();
			textSpan.contentEditable = 'false';
			header.removeClass('is-renaming');

			// Cancel if empty or same name
			if (!newName || (isNoGroup && newName === 'No Group') || (!isNoGroup && newName === groupName)) {
				textSpan.textContent = displayName;
				return;
			}

			const workspaceManager = this.plugin.getWorkspaceManager();

			// Refuse an existing name: either path below would merge the two
			// groups and overwrite the target's styling.
			if (workspaceManager.getGroups().includes(newName)) {
				notify(`Group "${newName}" already exists`, 'warn');
				textSpan.textContent = displayName;
				return;
			}

			if (isNoGroup) {
				// Naming "No Group" - assign all ungrouped workspaces to new group
				const ungrouped = workspaceManager.getWorkspacesByGroup(null);
				for (const workspace of ungrouped) {
					workspaceManager.setWorkspaceGroup(workspace, newName);
				}

				// Transfer any styling from '\x00nogroup' to the new group name
				const icon = workspaceManager.getGroupIcon('\x00nogroup');
				if (icon) {
					workspaceManager.setGroupIcon(newName, icon);
					workspaceManager.setGroupIcon('\x00nogroup', null);
				}
				const iconColor = workspaceManager.getGroupIconColor('\x00nogroup');
				if (iconColor) {
					workspaceManager.setGroupIconColor(newName, iconColor);
					workspaceManager.setGroupIconColor('\x00nogroup', null);
				}
				const textColor = workspaceManager.getGroupColor('\x00nogroup');
				if (textColor) {
					workspaceManager.setGroupColor(newName, textColor);
					workspaceManager.setGroupColor('\x00nogroup', null);
				}
				// Transfer bold/italic too — this inline path previously dropped them
				// while the edit-modal path kept them, so renaming "No Group" lost
				// its bold/italic depending on which entry point was used.
				if (workspaceManager.getGroupBold('\x00nogroup')) {
					workspaceManager.setGroupBold(newName, true);
					workspaceManager.setGroupBold('\x00nogroup', false);
				}
				if (workspaceManager.getGroupItalic('\x00nogroup')) {
					workspaceManager.setGroupItalic(newName, true);
					workspaceManager.setGroupItalic('\x00nogroup', false);
				}
				// Transfer collapsed state
				if (workspaceManager.isGroupCollapsed('\x00nogroup')) {
					workspaceManager.setGroupCollapsed(newName, true);
					workspaceManager.setGroupCollapsed('\x00nogroup', false);
				}

				notify(`Created group "${newName}" with ${ungrouped.length} workspace(s)`, 'success');

				await this.plugin.saveSettings();

				// Refresh
				this.lastRenderedGroup = undefined;
				refreshSuggestions(this);
				this.createActionButtons();

				// For "No Group" -> new group, transfer collapsed state in sidebar
				this.plugin.notifySidebarGroupRenamed('\x00nogroup', newName);
			} else {
				// Normal rename
				workspaceManager.renameGroup(groupName, newName);
				notify(`Renamed group to "${newName}"`, 'success');

				await this.plugin.saveSettings();

				// Refresh
				this.lastRenderedGroup = undefined;
				refreshSuggestions(this);
				this.createActionButtons();

				// Refresh sidebar view (preserving collapsed state)
				this.plugin.notifySidebarGroupRenamed(groupName, newName);
			}
		};

		// Handle keydown - Enter to save, Escape to cancel
		const handleKeydown = (evt: KeyboardEvent) => {
			if (evt.key === 'Enter') {
				evt.preventDefault();
				textSpan.blur();
			} else if (evt.key === 'Escape') {
				evt.preventDefault();
				textSpan.textContent = displayName;
				textSpan.blur();
			}
		};

		textSpan.addEventListener('blur', handleBlur);
		textSpan.addEventListener('keydown', handleKeydown);
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle group edit click (opens full editor modal)
	// ─────────────────────────────────────────────────────────────────

	onGroupEditClick(groupName: string): void {
		const modal = new GroupStylePickerModal(this.app, this.plugin, groupName, async (result) => {
			const workspaceManager = this.plugin.getWorkspaceManager();
			const isNoGroup = groupName === '\x00nogroup';
			let finalGroupName = groupName;

			// Handle rename / naming "No Group"
			if (result.newName) {
				// Refuse an existing name in both cases: naming "No Group" onto
				// an existing group would merge into it and overwrite its styling.
				if (result.newName !== groupName && workspaceManager.getGroups().includes(result.newName)) {
					notify(`Group "${result.newName}" already exists`, 'warn');
					return;
				}

				if (isNoGroup) {
					// Naming "No Group" - assign all ungrouped workspaces to new group
					const ungrouped = workspaceManager.getWorkspacesByGroup(null);
					for (const workspace of ungrouped) {
						workspaceManager.setWorkspaceGroup(workspace, result.newName);
					}

					// Transfer any styling from '\x00nogroup' to the new group name
					const icon      = workspaceManager.getGroupIcon('\x00nogroup');
					const iconColor = workspaceManager.getGroupIconColor('\x00nogroup');
					const color     = workspaceManager.getGroupColor('\x00nogroup');
					const bold      = workspaceManager.getGroupBold('\x00nogroup');
					const italic    = workspaceManager.getGroupItalic('\x00nogroup');
					const collapsed = workspaceManager.isGroupCollapsed('\x00nogroup');

					// Clear old styling
					workspaceManager.setGroupIcon('\x00nogroup', null);
					workspaceManager.setGroupIconColor('\x00nogroup', null);
					workspaceManager.setGroupColor('\x00nogroup', null);
					workspaceManager.setGroupBold('\x00nogroup', false);
					workspaceManager.setGroupItalic('\x00nogroup', false);
					workspaceManager.setGroupCollapsed('\x00nogroup', false);

					// Apply to new name (will be overwritten by result values below)
					if (icon) workspaceManager.setGroupIcon(result.newName, icon);
					if (iconColor) workspaceManager.setGroupIconColor(result.newName, iconColor);
					if (color) workspaceManager.setGroupColor(result.newName, color);
					if (bold) workspaceManager.setGroupBold(result.newName, true);
					if (italic) workspaceManager.setGroupItalic(result.newName, true);
					if (collapsed) workspaceManager.setGroupCollapsed(result.newName, true);

					finalGroupName = result.newName;
					notify(`Created group "${result.newName}" with ${ungrouped.length} workspace(s)`, 'success');
				} else if (result.newName !== groupName) {
					// Normal rename, through the manager so the manual group
					// order and the group's workspace order move with it. The
					// hand-rolled copy that used to live here left the old name
					// behind in groupOrder as an empty ghost group.
					if (!workspaceManager.renameGroup(groupName, result.newName)) return;
					finalGroupName = result.newName;
				}
			}

			// Apply style updates
			workspaceManager.setGroupIcon(finalGroupName, result.icon);
			workspaceManager.setGroupIconColor(finalGroupName, result.iconColor);
			workspaceManager.setGroupColor(finalGroupName, result.textColor);
			workspaceManager.setGroupBold(finalGroupName, result.textBold);
			workspaceManager.setGroupItalic(finalGroupName, result.textItalic);
			await this.plugin.saveSettings();

			// Refresh the suggestions to show updated style
			this.lastRenderedGroup = undefined;
			refreshSuggestions(this);
			this.createActionButtons();

			// Refresh sidebar view (preserving collapsed state if renamed)
			if (result.newName && result.newName !== groupName) {
				this.plugin.notifySidebarGroupRenamed(groupName, result.newName);
			} else {
				this.plugin.refreshSidebarView();
			}

			if (!isNoGroup || !result.newName) {
				notify(`Updated "${this.plugin.getWorkspaceManager().getGroupFullLabel(finalGroupName)}"`);
			}
		});
		modal.open();
	}

	// ─────────────────────────────────────────────────────────────────
	// Render group header (shared between normal and collapsed groups)
	// ─────────────────────────────────────────────────────────────────

	renderGroupHeaderElement(container: HTMLElement, groupName: string, isCollapsed: boolean, isEmpty = false): void {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const isNoGroup    = groupName === '\x00nogroup';
		const displayName  = workspaceManager.getGroupLabel(groupName);

		const config: GroupHeaderConfig = {
			groupName,
			isCollapsed,
			isEmpty,
			useManualOrder:   this.plugin.settings.manualSortOrder,
			workspaceManager,
			onToggleCollapse: (gn) => this.onGroupToggleCollapse(gn),
			onEditClick:      (gn) => this.onGroupEditClick(gn),
			onRenameClick:    (c, t, gn) => this.onGroupRenameClick(c, t, gn),
			onDeleteClick:    (gn) => this.onGroupDelete(gn),
			onDragStart:      (evt, gn, c) => {
				this.draggedGroup   = gn;
				this.draggedElement = c;
				setGroupDragging(c, true);
				document.body.addClass('wn-dragging');
				this.createDragGhost(displayName);
				this.dragGhost!.style.left = `${evt.clientX + 10}px`;
				this.dragGhost!.style.top  = `${evt.clientY - 10}px`;
			},
		};

		renderGroupHeader(container, config);
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle group collapse toggle
	// ─────────────────────────────────────────────────────────────────

	async onGroupToggleCollapse(groupName: string): Promise<void> {
		const workspaceManager = this.plugin.getWorkspaceManager();
		workspaceManager.toggleGroupCollapsed(groupName);
		await this.plugin.saveSettings();

		// Refresh the suggestions
		this.lastRenderedGroup = undefined;
		refreshSuggestions(this);
		this.createActionButtons();
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle group delete (ungroup all workspaces in the group)
	// ─────────────────────────────────────────────────────────────────

	async onGroupDelete(groupName: string): Promise<void> {
		// Always confirm, matching the sidebar's group delete. This path
		// previously deleted immediately with no prompt.
		createConfirmationDialog(this.app, {
			title:   'Delete Group?',
			text:    `Delete group "${groupName}"? Workspaces will be moved to "No Group".`,
			cta:     'Delete',
			onAccept: async () => {
				const workspaceManager = this.plugin.getWorkspaceManager();
				const workspacesInGroup = workspaceManager.getWorkspacesByGroup(groupName);

				// Centralized deletion: ungroups workspaces, removes the group from the
				// manual order (previously missing here — the group reappeared), and
				// clears all styling consistently.
				workspaceManager.deleteGroup(groupName);

				await this.plugin.saveSettings();

				notify(`Deleted group "${groupName}" (${workspacesInGroup.length} workspace(s) ungrouped)`, 'success');

				// Refresh the suggestions
				this.lastRenderedGroup = undefined;
				refreshSuggestions(this);
				this.createActionButtons();
			}
		});
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle icon click
	// ─────────────────────────────────────────────────────────────────

	onIconClick(workspaceName: string): void {
		const workspaceManager = this.plugin.getWorkspaceManager();
		const currentGroup = workspaceManager.getWorkspaceGroup(workspaceName) || '';
		const currentIcon  = workspaceManager.getWorkspaceIcon(workspaceName) || '';
		const currentColor = workspaceManager.getWorkspaceIconColor(workspaceName) || '';
		const nameStyle    = workspaceManager.getWorkspaceNameStyle(workspaceName);

		const currentStyle: WorkspaceStyleResult = {
			group:      currentGroup,
			icon:       currentIcon,
			iconColor:  currentColor,
			nameColor:  nameStyle.color || '',
			nameBold:   nameStyle.bold || false,
			nameItalic: nameStyle.italic || false,
		};

		const modal = new WorkspaceStyleModal(this.app, this.plugin, workspaceName, currentStyle, async (newStyle) => {
			let finalName = workspaceName;

			// Handle rename if name changed
			if (newStyle.newName && newStyle.newName !== workspaceName) {
				if (workspaceManager.hasWorkspace(newStyle.newName)) {
					notify(`Workspace "${newStyle.newName}" already exists`, 'warn');
					return;
				}
				workspaceManager.renameWorkspace(workspaceName, newStyle.newName);

				// Migrate navigation layout data
				const layout = this.plugin.navigationLayouts.get(workspaceName);
				if (layout) {
					this.plugin.navigationLayouts.delete(workspaceName);
					this.plugin.navigationLayouts.set(newStyle.newName, layout);
				}
				finalName = newStyle.newName;
			}

			// Apply styles to finalName
			workspaceManager.moveWorkspaceToGroup(finalName, newStyle.group || null);
			workspaceManager.setWorkspaceIcon(finalName, newStyle.icon || null, newStyle.iconColor || null);
			workspaceManager.setWorkspaceNameStyle(finalName, {
				color:  newStyle.nameColor || null,
				bold:   newStyle.nameBold,
				italic: newStyle.nameItalic,
			});
			await this.plugin.saveSettings();

			// Update the suggestions list and status bar
			this.lastRenderedGroup = undefined;
			refreshSuggestions(this);
			this.createActionButtons();
			this.plugin.updateStatusBar();

			notify(`Updated "${finalName}"`);
		});
		modal.open();
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle empty state (no matches found)
	// ─────────────────────────────────────────────────────────────────

	onNoSuggestion(): void {
		// Clear suggestions
		chooserOf(this).setSuggestions(null);
		chooserOf(this).addMessage('No matching workspace found.');

		// Add "Create new workspace" button
		const el = chooserOf(this).containerEl.querySelector('.suggestion-empty');
		if (el) {
			el.createEl('button', {
				text: 'Create new workspace',
				cls:  'mod-cta'
			}).addEventListener('click', () => {
				this.createNewWorkspace();
			});
		}
	}

	// ─────────────────────────────────────────────────────────────────
	// Create new workspace
	// ─────────────────────────────────────────────────────────────────

	async createNewWorkspace(): Promise<void> {
		const workspaceManager = this.plugin.getWorkspaceManager();

		// Get workspace name from input
		const inputEl = this.inputEl as HTMLInputElement;
		const workspaceName = inputEl?.value?.trim();

		if (!workspaceName) {
			notify('Please enter a workspace name', 'warn');
			return;
		}

		// Check if workspace already exists
		if (workspaceManager.hasWorkspace(workspaceName)) {
			notify(`Workspace "${workspaceName}" already exists`, 'warn');
			return;
		}

		// Create the new workspace from current layout
		const saveFolderState = this.plugin.settings.rememberNavigationLayout;
		const isNew = await workspaceManager.saveWorkspace(workspaceName, saveFolderState);

		// Apply default group if configured and this is a new workspace
		if (isNew && this.plugin.settings.defaultGroup) {
			workspaceManager.moveWorkspaceToGroup(workspaceName, this.plugin.settings.defaultGroup);
		}

		await this.plugin.saveSettings();
		// saveWorkspace() made the new workspace active — keep the status bar
		// and sidebar in sync.
		this.plugin.updateStatusBar();
		this.plugin.refreshSidebarView();

		notify(`Created workspace: ${workspaceName}`, 'success');

		// Close the modal
		this.close();
	}

	// ─────────────────────────────────────────────────────────────────
	// Handle workspace selection
	// ─────────────────────────────────────────────────────────────────

	async onChooseItem(workspace: string, evt: MouseEvent | KeyboardEvent): Promise<void> {
		// Check if this is a collapsed group placeholder - expand it instead
		// (also intercepted earlier in selectSuggestion; kept as belt-and-braces
		// for any path that reaches onChooseItem directly)
		const collapsedGroup = this.isCollapsedGroupPlaceholder(workspace);
		if (collapsedGroup) {
			await this.onGroupToggleCollapse(collapsedGroup);
			return;
		}

		// Empty group placeholder - it's a heading, not a workspace. Toggle it
		// open/closed rather than falling through to a bogus workspace switch.
		const emptyGroup = this.isEmptyGroupPlaceholder(workspace);
		if (emptyGroup) {
			await this.onGroupToggleCollapse(emptyGroup);
			return;
		}

		// A found group's not-yet-created workspace: make it and switch.
		const createGroup = this.isCreatePlaceholder(workspace);
		if (createGroup) {
			await this.plugin.createWorkspaceForGroup(createGroup);
			return;
		}

		const workspaceManager = this.plugin.getWorkspaceManager();

		// Check for modifier keys
		const shiftKey = evt.shiftKey && !evt.altKey;
		const altKey = evt.altKey && !evt.shiftKey;

		// Handle Shift+Enter: Save current, switch to selected, and close
		if (shiftKey) {
			const currentWorkspace = workspaceManager.getActiveWorkspace();
			if (currentWorkspace) {
				await this.plugin.saveNavigationLayout(currentWorkspace);
				const saveFolderState = this.plugin.settings.rememberNavigationLayout;
				await workspaceManager.saveWorkspace(currentWorkspace, saveFolderState);
				notify(`Saved workspace: ${currentWorkspace}`, 'success');
			}

			// Switch to selected workspace
			await this.plugin.loadWorkspace(workspace);
			notify(`Switched to workspace: ${workspace}`, 'success');
			this.close();
			return;
		}

		// Handle Alt+Enter: Save current AND switch
		if (altKey) {
			const currentWorkspace = workspaceManager.getActiveWorkspace();
			if (currentWorkspace) {
				await this.plugin.saveNavigationLayout(currentWorkspace);
				const saveFolderState = this.plugin.settings.rememberNavigationLayout;
				await workspaceManager.saveWorkspace(currentWorkspace, saveFolderState);
				notify(`Saved workspace: ${currentWorkspace}`, 'success');
			}

			// Switch to selected workspace
			await this.plugin.loadWorkspace(workspace);
			notify(`Switched to workspace: ${workspace}`, 'success');
			return;
		}

		// Handle regular Enter: Save current workspace first, then switch
		const currentWorkspace = workspaceManager.getActiveWorkspace();
		if (currentWorkspace) {
			// Always save folder state when switching (even if autoSaveOnSwitch is false)
			// Only save layout if autoSaveOnSwitch is enabled
			if (this.plugin.settings.autoSaveOnSwitch) {
				await this.plugin.saveNavigationLayout(currentWorkspace);
			}

			// Always save folder state to preserve folder expansion
			const saveFolderState = this.plugin.settings.rememberNavigationLayout;
			await workspaceManager.saveWorkspace(currentWorkspace, saveFolderState);
		}

		// Load the selected workspace
		await this.plugin.loadWorkspace(workspace);
		notify(`Switched to workspace: ${workspace}`, 'success');
	}
}
