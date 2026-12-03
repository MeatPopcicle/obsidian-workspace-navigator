import { App, WorkspaceLeaf } from 'obsidian';
import { notify } from './notify';
import { FOUND_PREFIX, FoundGroup, isFoundKey } from './found-groups';

// ═══════════════════════════════════════════════════════════════════════════
// WORKSPACE MANAGER - Standalone Implementation
// ═══════════════════════════════════════════════════════════════════════════

// ───────────────────────────────────────────────────────────────────────────
// Development Logging
// ───────────────────────────────────────────────────────────────────────────

class WorkspaceLogger {
	private app: App;
	private logs: string[] = [];
	private sessionStart: string;
	private logFilePath: string;
	private debugEnabled: () => boolean;

	constructor(app: App, debugEnabled: () => boolean) {
		this.app = app;
		this.debugEnabled = debugEnabled;
		this.sessionStart = new Date().toISOString();

		// Create unique filename in plugin data directory (not vault root)
		const timestamp = this.sessionStart.replace(/[:.]/g, '-').slice(0, -5);
		const configDir = this.app.vault.configDir;
		this.logFilePath = `${configDir}/plugins/workspace-navigator/logs/dev-log-${timestamp}.md`;

		this.log('# Workspace Navigator Development Log');
		this.log(`**Session Started:** ${new Date().toLocaleString()}\n`);
	}

	log(message: string) {
		// Only log if debug mode is enabled
		if (!this.debugEnabled()) return;

		const timestamp = new Date().toISOString();
		const entry = `[${timestamp}] ${message}`;
		this.logs.push(entry);
		console.log(`[WorkspaceManager] ${message}`);
	}

	async save() {
		if (this.logs.length === 0) return;

		try {
			const content = this.logs.join('\n');
			const adapter = this.app.vault.adapter;

			// Ensure logs directory exists
			const logsDir = this.logFilePath.substring(0, this.logFilePath.lastIndexOf('/'));
			if (!(await adapter.exists(logsDir))) {
				await adapter.mkdir(logsDir);
			}

			// Write log file using adapter (for config directory access)
			await adapter.write(this.logFilePath, content);
		} catch (err) {
			console.error('[WorkspaceLogger] Failed to save log:', err);
		}
	}
}

let globalLogger: WorkspaceLogger | null = null;

/**
 * Path of the file a live leaf shows, or null. A background tab holds a
 * deferred placeholder view until it is first shown, and that view has no
 * `file`, so fall back to the leaf's saved view state.
 */
export function leafFilePath(leaf: WorkspaceLeaf): string | null {
	const viaView = (leaf.view as any)?.file?.path;
	if (typeof viaView === 'string') return viaView;
	const viaState = (leaf.getViewState()?.state as any)?.file;
	return typeof viaState === 'string' ? viaState : null;
}

/**
 * Interface for a saved workspace
 */
export interface WorkspaceData {
	/** The workspace layout (panes, tabs, etc.) */
	layout: any;
	/** Timestamp when workspace was last saved */
	lastSaved: number;
	/** Folder expansion state from file explorer */
	folderExpandState?: any;
	/** Optional metadata */
	metadata?: {
		group?: string;       // Group name for categorization
		foundGroup?: string;  // Folder path of the found group it was placed in by hand; '' is "No Group"
		icon?: string;        // Lucide icon name (e.g., 'folder', 'star')
		iconColor?: string;   // CSS color for the icon
		nameColor?: string;   // CSS color for the name
		nameBold?: boolean;   // Bold name
		nameItalic?: boolean; // Italic name
		lastUsedAt?: number;  // Epoch ms of the last load; drives MRU policies
	};
}

/**
 * Storage structure for all workspaces
 */
export interface WorkspacesStorage {
	/** Map of workspace name to workspace data */
	workspaces: Record<string, WorkspaceData>;
	/** Currently active workspace name */
	activeWorkspace: string | null;
	/** Plugin version for migration purposes */
	version: string;
	/** Group icons (group name -> Lucide icon name) */
	groupIcons?: Record<string, string>;
	/** Group icon colors (group name -> CSS color) */
	groupIconColors?: Record<string, string>;
	/** Group text colors (group name -> CSS color) */
	groupColors?: Record<string, string>;
	/** Group text bold (group name -> true if bold) */
	groupBold?: Record<string, boolean>;
	/** Group text italic (group name -> true if italic) */
	groupItalic?: Record<string, boolean>;
	/** Collapsed groups (group name -> true if collapsed) */
	collapsedGroups?: Record<string, boolean>;
	/** Manual workspace order per group (group name -> ordered workspace names) */
	workspaceOrder?: Record<string, string[]>;
	/** Manual group order (ordered group names) */
	groupOrder?: string[];
}

/**
 * Standalone workspace manager - no dependency on core Workspaces plugin
 */
export class WorkspaceManager {
	app: App;
	storage: WorkspacesStorage;
	logger: WorkspaceLogger;
	private debugEnabled: () => boolean;
	private sortedNamesCache: string[] | null = null;

	constructor(app: App, initialStorage?: WorkspacesStorage, debugEnabled?: () => boolean) {
		this.app = app;
		this.storage = initialStorage || {
			workspaces: {},
			activeWorkspace: null,
			version: '2.0.0'
		};

		// Default to false if no callback provided
		this.debugEnabled = debugEnabled || (() => false);

		// Initialize logger with debug callback
		if (!globalLogger) {
			globalLogger = new WorkspaceLogger(app, this.debugEnabled);
		}
		this.logger = globalLogger;

		this.logger.log(`WorkspaceManager initialized with ${Object.keys(this.storage.workspaces).length} workspaces`);
	}

	async saveLog() {
		await this.logger.save();
	}

	// ───────────────────────────────────────────────────────────────────
	// Workspace CRUD Operations
	// ───────────────────────────────────────────────────────────────────

	/**
	 * The workspaces of the current mode. While groups come from folders,
	 * that is only the workspaces made in that mode (they carry
	 * metadata.foundGroup); the hand-made ones are set aside whole, and come
	 * back when the switch goes off. The reverse holds with the switch off.
	 * (User ruling 2026-12-03: turning the switch on is a fresh start.)
	 */
	getWorkspaceNames(): string[] {
		const wantFound = this.found !== null;
		return this.getAllWorkspaceNames().filter(name =>
			(this.storage.workspaces[name]?.metadata?.foundGroup !== undefined) === wantFound);
	}

	/**
	 * Get list of all workspace names, both modes
	 */
	getAllWorkspaceNames(): string[] {
		// Memoize the natural sort: this is called many times per sidebar/modal
		// render (getGroups, getWorkspacesByGroup, the ordered getters), and the
		// localeCompare sort is the hot cost. Recompute when invalidated OR when
		// the key count drifts — the count check self-heals any add/remove that
		// didn't explicitly invalidate; only same-count renames rely on the
		// explicit invalidateNameCache() calls in the mutators.
		const keys = Object.keys(this.storage.workspaces);
		if (!this.sortedNamesCache || this.sortedNamesCache.length !== keys.length) {
			this.sortedNamesCache = keys.sort((a, b) =>
				a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
			);
		}
		// Return a copy so callers (some of which sort/splice the result) can't
		// corrupt the cached array.
		return [...this.sortedNamesCache];
	}

	/** Invalidate the memoized sorted-names cache (call on any name-set change). */
	private invalidateNameCache(): void {
		this.sortedNamesCache = null;
	}

	/**
	 * Check if a workspace exists
	 */
	hasWorkspace(name: string): boolean {
		return name in this.storage.workspaces;
	}

	/**
	 * Get workspace data
	 */
	getWorkspace(name: string): WorkspaceData | null {
		return this.storage.workspaces[name] || null;
	}

	/**
	 * Get workspace group
	 */
	getWorkspaceGroup(name: string): string | null {
		const workspace = this.getWorkspace(name);
		if (this.found) return this.resolveFoundGroup(workspace);
		return workspace?.metadata?.group || null;
	}

	/**
	 * Set workspace group
	 */
	setWorkspaceGroup(name: string, group: string | null): void {
		const workspace = this.getWorkspace(name);
		if (!workspace) return;

		if (!workspace.metadata) {
			workspace.metadata = {};
		}

		if (this.found) {
			// Found mode: the hand-made group stays exactly as it was.
			const target = group ? this.foundByKey.get(group) : undefined;
			if (group && !target) return;
			workspace.metadata.foundGroup = target ? target.path : '';
			return;
		}

		if (group) {
			workspace.metadata.group = group;
		} else {
			delete workspace.metadata.group;
		}
	}

	// ───────────────────────────────────────────────────────────────────
	// Groups found from folders (see found-groups.ts)
	// ───────────────────────────────────────────────────────────────────

	// null: groups are the hand-made ones. A list (even an empty one): groups
	// are the found ones, and the hand-made list is kept untouched but unused.
	private found: FoundGroup[] | null = null;
	private foundByKey = new Map<string, FoundGroup>();
	private foundByPath = new Map<string, FoundGroup>();

	setFoundGroups(found: FoundGroup[] | null): void {
		this.found = found;
		this.foundByKey = new Map((found ?? []).map(g => [g.key, g]));
		this.foundByPath = new Map((found ?? []).map(g => [g.path, g]));
	}

	isFoundMode(): boolean {
		return this.found !== null;
	}

	isFoundGroup(key: string | null): boolean {
		return !!key && this.foundByKey.has(key);
	}

	/** What a group is called on screen. Takes a hand-made name, a found key, or the "No Group" key. */
	getGroupLabel(key: string | null): string {
		if (!key || key === '\x00nogroup') return 'No Group';
		return this.foundByKey.get(key)?.label ?? key;
	}

	/** The label with its parent in front ("Personal / Journal"), for menus and notices where the nesting is not drawn. */
	getGroupFullLabel(key: string | null): string {
		const g = key ? this.foundByKey.get(key) : undefined;
		if (!g || !g.parent) return this.getGroupLabel(key);
		return `${this.getGroupLabel(g.parent)} / ${g.label}`;
	}

	/** The keys of a found group's subgroups, in folder order. */
	getSubgroups(key: string): string[] {
		return (this.found ?? []).filter(g => g.parent === key).map(g => g.key);
	}

	/** The parent group's key for a found subgroup, else null. */
	getGroupParent(key: string | null): string | null {
		return (key ? this.foundByKey.get(key)?.parent : null) ?? null;
	}

	/**
	 * Which found group a workspace sits in: the folder it was created for
	 * or moved to ('' is "No Group"). A workspace whose folder is gone or
	 * left out shows in "No Group" and keeps its saved path.
	 */
	private resolveFoundGroup(workspace: WorkspaceData | null): string | null {
		if (!workspace || !this.found) return null;
		const placed = workspace.metadata?.foundGroup;
		return placed ? this.foundByPath.get(placed)?.key ?? null : null;
	}

	/**
	 * A folder in the top two levels was renamed: carry everything saved
	 * against its path (placements, styles, collapsed state, manual order)
	 * over to the new path. Returns true if anything changed.
	 */
	renameFoundPath(oldPath: string, newPath: string): boolean {
		const swap = (p: string): string | null =>
			p === oldPath ? newPath : p.startsWith(oldPath + '/') ? newPath + p.slice(oldPath.length) : null;
		let changed = false;

		for (const workspace of Object.values(this.storage.workspaces)) {
			const placed = workspace.metadata?.foundGroup;
			const next = placed ? swap(placed) : null;
			if (next !== null && workspace.metadata) {
				workspace.metadata.foundGroup = next;
				changed = true;
			}
		}

		const maps: Array<Record<string, unknown> | undefined> = [
			...this.groupStyleMaps(), this.storage.collapsedGroups, this.storage.workspaceOrder,
		];
		for (const map of maps) {
			if (!map) continue;
			for (const key of Object.keys(map)) {
				if (!isFoundKey(key)) continue;
				const next = swap(key.slice(FOUND_PREFIX.length));
				if (next === null) continue;
				map[FOUND_PREFIX + next] = map[key];
				delete map[key];
				changed = true;
			}
		}
		return changed;
	}

	/**
	 * A new workspace with nothing open in it: the sidebars as they are now
	 * and one empty tab in the middle. Used when a found group that has no
	 * workspace yet is switched to.
	 */
	createEmptyWorkspace(name: string): boolean {
		if (!name.trim() || this.hasWorkspace(name)) return false;
		const layout: any = structuredClone(this.app.workspace.getLayout());
		const leafId = this.generateLeafId();
		layout.main = {
			id: this.generateLeafId(), type: 'split', direction: 'vertical',
			children: [{
				id: this.generateLeafId(), type: 'tabs',
				children: [{ id: leafId, type: 'leaf', state: { type: 'empty', state: {} } }],
			}],
		};
		layout.active = leafId;
		delete layout.lastOpenFiles;
		this.storage.workspaces[name] = { layout, lastSaved: Date.now(), metadata: { foundGroup: '' } };
		this.invalidateNameCache();
		this.logger.log(`Created empty workspace "${name}"`);
		return true;
	}

	/**
	 * The group names in use: the found ones while groups come from folders,
	 * else the hand-made ones.
	 */
	getGroups(): string[] {
		if (this.found) return this.found.map(g => g.key);
		return this.getHandMadeGroups();
	}

	/**
	 * Get all unique hand-made group names (alphabetically sorted)
	 * Includes groups from groupOrder that may be empty (no workspaces assigned)
	 */
	getHandMadeGroups(): string[] {
		const groups = new Set<string>();

		// Add groups that have workspaces assigned
		for (const name of this.getAllWorkspaceNames()) {
			const group = this.getWorkspace(name)?.metadata?.group || null;
			if (group) {
				groups.add(group);
			}
		}

		// Also add groups from groupOrder (these may be empty but explicitly created)
		if (this.storage.groupOrder) {
			for (const groupName of this.storage.groupOrder) {
				// Skip the special "No Group" pseudo-group
				if (groupName !== '\x00nogroup') {
					groups.add(groupName);
				}
			}
		}

		return Array.from(groups).sort((a, b) =>
			a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
		);
	}

	/**
	 * Get all unique group names with manual order applied
	 */
	getGroupsOrdered(useManualOrder: boolean): string[] {
		const groups = this.getGroups(); // Get alphabetically sorted groups
		if (this.found) return groups; // Found groups come in folder order

		if (!useManualOrder) {
			return groups;
		}

		const savedOrder = this.storage.groupOrder || [];
		if (savedOrder.length === 0) {
			return groups;
		}

		// Sort by saved order, putting unknown groups at the end
		const orderMap = new Map(savedOrder.map((name, idx) => [name, idx]));
		return groups.sort((a, b) => {
			const orderA = orderMap.has(a) ? orderMap.get(a)! : Infinity;
			const orderB = orderMap.has(b) ? orderMap.get(b)! : Infinity;
			if (orderA === orderB) {
				// Both unknown, sort alphabetically
				return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
			}
			return orderA - orderB;
		});
	}

	/**
	 * Get all groups including "No Group" pseudo-group, with manual order applied
	 * Returns '\x00nogroup' for ungrouped workspaces if any exist
	 */
	getAllGroupsOrdered(useManualOrder: boolean): string[] {
		const namedGroups = this.getGroupsOrdered(useManualOrder);
		const hasUngrouped = this.getWorkspacesByGroup(null).length > 0;

		if (!hasUngrouped) {
			return namedGroups;
		}

		// Include '\x00nogroup' in the ordering
		const allGroups = [...namedGroups];

		if (!useManualOrder || this.found) {
			// Default: "No Group" at the end
			allGroups.push('\x00nogroup');
			return allGroups;
		}

		const savedOrder = this.storage.groupOrder || [];
		const noGroupIndex = savedOrder.indexOf('\x00nogroup');

		if (noGroupIndex === -1) {
			// Not in saved order yet, put at end
			allGroups.push('\x00nogroup');
		} else {
			// Insert at saved position
			const orderMap = new Map(savedOrder.map((name, idx) => [name, idx]));

			// Find where to insert '\x00nogroup' based on its order position
			let insertIndex = allGroups.length;
			for (let i = 0; i < allGroups.length; i++) {
				const groupOrder = orderMap.get(allGroups[i]);
				if (groupOrder !== undefined && groupOrder > noGroupIndex) {
					insertIndex = i;
					break;
				}
			}
			allGroups.splice(insertIndex, 0, '\x00nogroup');
		}

		return allGroups;
	}

	/**
	 * Get workspaces by group (null for ungrouped)
	 */
	getWorkspacesByGroup(group: string | null): string[] {
		return this.getWorkspaceNames().filter(name => {
			const workspaceGroup = this.getWorkspaceGroup(name);
			return group === null ? !workspaceGroup : workspaceGroup === group;
		});
	}

	/**
	 * Get group icon
	 */
	getGroupIcon(group: string): string | null {
		return this.storage.groupIcons?.[group] || null;
	}

	/**
	 * Set group icon
	 */
	setGroupIcon(group: string, icon: string | null): void {
		if (!this.storage.groupIcons) {
			this.storage.groupIcons = {};
		}

		if (icon) {
			this.storage.groupIcons[group] = icon;
		} else {
			delete this.storage.groupIcons[group];
		}
	}

	/**
	 * Get group icon color
	 */
	getGroupIconColor(group: string): string | null {
		return this.storage.groupIconColors?.[group] || null;
	}

	/**
	 * Set group icon color
	 */
	setGroupIconColor(group: string, color: string | null): void {
		if (!this.storage.groupIconColors) {
			this.storage.groupIconColors = {};
		}

		if (color) {
			this.storage.groupIconColors[group] = color;
		} else {
			delete this.storage.groupIconColors[group];
		}
	}

	// Single source of truth for the per-group style maps. Driving the bulk
	// rename/delete/prune operations off this table means a new style facet only
	// needs to be added in one place, and none can be forgotten (the historical
	// source of style/order drift bugs).
	private static readonly GROUP_STYLE_MAP_KEYS = [
		'groupIcons', 'groupIconColors', 'groupColors',
		'groupBold', 'groupItalic', 'collapsedGroups',
	] as const;

	/** The live per-group style map objects that currently exist on storage. */
	private groupStyleMaps(): Array<Record<string, unknown>> {
		const out: Array<Record<string, unknown>> = [];
		for (const key of WorkspaceManager.GROUP_STYLE_MAP_KEYS) {
			const map = this.storage[key] as Record<string, unknown> | undefined;
			if (map) out.push(map);
		}
		return out;
	}

	/**
	 * Rename a group (updates all workspaces and transfers style data)
	 */
	renameGroup(oldName: string, newName: string): boolean {
		if (!oldName || !newName || oldName === newName) return false;
		if (this.found) return false; // Found groups are named by their folders

		// Refuse to rename onto an existing group: the move below would merge
		// the two and overwrite the target's styling with no way back.
		if (this.getGroups().includes(newName)) {
			notify(`Group "${newName}" already exists`, 'warn');
			return false;
		}

		// Update all workspaces in this group
		for (const workspaceName of this.getWorkspacesByGroup(oldName)) {
			this.setWorkspaceGroup(workspaceName, newName);
		}

		// Update manual order: replace oldName with newName in place so the
		// group keeps its position (and no ghost of oldName lingers in the order).
		if (this.storage.groupOrder) {
			const idx = this.storage.groupOrder.indexOf(oldName);
			if (idx !== -1) {
				if (this.storage.groupOrder.includes(newName)) {
					// Target name already in the order — just drop the old entry
					this.storage.groupOrder.splice(idx, 1);
				} else {
					this.storage.groupOrder[idx] = newName;
				}
			}
		}

		// Migrate the manual workspace ordering, which is keyed by group name
		// (getOrderKey returns the group name for a named group). Without this,
		// the renamed group's manual workspace order is silently lost and the
		// old key lingers as an orphan.
		if (this.storage.workspaceOrder && this.storage.workspaceOrder[oldName] !== undefined) {
			this.storage.workspaceOrder[newName] = this.storage.workspaceOrder[oldName];
			delete this.storage.workspaceOrder[oldName];
		}

		// Transfer every style facet (icon, icon color, text color, bold, italic,
		// collapsed) to the new name. Driven by the style-map table so no facet
		// can be missed. Values are only present when "set" (setters delete on
		// null/false), so a plain move is equivalent to the old per-facet logic.
		for (const map of this.groupStyleMaps()) {
			if (map[oldName] !== undefined) {
				map[newName] = map[oldName];
				delete map[oldName];
			}
		}
		return true;
	}

	/**
	 * Delete a group entirely. Single source of truth for group deletion so
	 * every UI path (sidebar, switcher modal) behaves identically: ungroup the
	 * workspaces, remove the group from the manual order, and clear ALL of its
	 * styling. Previously each view did a partial subset of this, which left
	 * the group lingering in groupOrder (and thus reappearing) or leaked
	 * orphaned style data.
	 */
	deleteGroup(groupName: string): void {
		if (!groupName || groupName === '\x00nogroup' || this.found) return;

		// Move every workspace in this group back to ungrouped
		for (const workspaceName of this.getWorkspacesByGroup(groupName)) {
			this.setWorkspaceGroup(workspaceName, null);
		}

		// Remove from the manual order
		if (this.storage.groupOrder) {
			this.storage.groupOrder = this.storage.groupOrder.filter(g => g !== groupName);
		}

		// Drop the group's manual workspace ordering (its workspaces are now
		// ungrouped); otherwise the entry orphans and a future same-named group
		// would inherit a stale order.
		if (this.storage.workspaceOrder) {
			delete this.storage.workspaceOrder[groupName];
		}

		// Clear every style facet (table-driven)
		for (const map of this.groupStyleMaps()) {
			delete map[groupName];
		}
	}

	/**
	 * Remove leftover group styling/order data for groups that no longer exist
	 * (no workspaces assigned AND not in the manual order). This cleans up
	 * vaults corrupted by older delete/rename bugs that left ghosts behind.
	 * Note: legitimately-empty groups (present in groupOrder) are preserved —
	 * only truly dead residue is removed. Returns the count of entries removed.
	 */
	pruneOrphanedGroupData(): number {
		// Hand-made data only: what is saved against a found group's key
		// belongs to the other mode and must survive either way.
		const valid = new Set(this.getHandMadeGroups());
		let removed = 0;

		for (const map of this.groupStyleMaps()) {
			for (const key of Object.keys(map)) {
				if (key === '\x00nogroup' || isFoundKey(key)) continue;
				if (!valid.has(key)) {
					delete map[key];
					removed++;
				}
			}
		}

		// Dedupe the manual order (drop repeated entries); keep the '\x00nogroup'
		// positional marker and any valid group (including empty ones).
		if (this.storage.groupOrder) {
			const seen = new Set<string>();
			const cleaned = this.storage.groupOrder.filter(g => {
				if (seen.has(g)) return false;
				seen.add(g);
				return true;
			});
			removed += this.storage.groupOrder.length - cleaned.length;
			this.storage.groupOrder = cleaned;
		}

		// Drop manual workspace orders keyed by a group that no longer exists,
		// and names of deleted workspaces inside the surviving ones.
		if (this.storage.workspaceOrder) {
			for (const key of Object.keys(this.storage.workspaceOrder)) {
				if (key !== this.getOrderKey(null) && !isFoundKey(key) && !valid.has(key)) {
					delete this.storage.workspaceOrder[key];
					removed++;
				}
			}
			this.cleanupWorkspaceOrder();
		}

		return removed;
	}

	/**
	 * Get group color
	 */
	getGroupColor(group: string): string | null {
		return this.storage.groupColors?.[group] || null;
	}

	/**
	 * Set group color
	 */
	setGroupColor(group: string, color: string | null): void {
		if (!this.storage.groupColors) {
			this.storage.groupColors = {};
		}

		if (color) {
			this.storage.groupColors[group] = color;
		} else {
			delete this.storage.groupColors[group];
		}
	}

	/**
	 * Get group bold
	 */
	getGroupBold(group: string): boolean {
		return this.storage.groupBold?.[group] || false;
	}

	/**
	 * Set group bold
	 */
	setGroupBold(group: string, bold: boolean): void {
		if (!this.storage.groupBold) {
			this.storage.groupBold = {};
		}

		if (bold) {
			this.storage.groupBold[group] = true;
		} else {
			delete this.storage.groupBold[group];
		}
	}

	/**
	 * Get group italic
	 */
	getGroupItalic(group: string): boolean {
		return this.storage.groupItalic?.[group] || false;
	}

	/**
	 * Set group italic
	 */
	setGroupItalic(group: string, italic: boolean): void {
		if (!this.storage.groupItalic) {
			this.storage.groupItalic = {};
		}

		if (italic) {
			this.storage.groupItalic[group] = true;
		} else {
			delete this.storage.groupItalic[group];
		}
	}

	/**
	 * Check if a group is collapsed
	 */
	isGroupCollapsed(group: string): boolean {
		return this.storage.collapsedGroups?.[group] || false;
	}

	/**
	 * Set group collapsed state
	 */
	setGroupCollapsed(group: string, collapsed: boolean): void {
		if (!this.storage.collapsedGroups) {
			this.storage.collapsedGroups = {};
		}

		if (collapsed) {
			this.storage.collapsedGroups[group] = true;
		} else {
			delete this.storage.collapsedGroups[group];
		}
	}

	/**
	 * Toggle group collapsed state
	 */
	toggleGroupCollapsed(group: string): boolean {
		const newState = !this.isGroupCollapsed(group);
		this.setGroupCollapsed(group, newState);
		return newState;
	}

	// ───────────────────────────────────────────────────────────────────
	// Group Order Management (for manual sorting)
	// ───────────────────────────────────────────────────────────────────

	/**
	 * Get saved group order
	 */
	getGroupOrder(): string[] {
		// Return a copy: callers (and reorder helpers) splice the result, and we
		// don't want them mutating persisted state through the getter.
		return [...(this.storage.groupOrder || [])];
	}

	/**
	 * Set group order
	 */
	setGroupOrder(order: string[]): void {
		this.storage.groupOrder = order;
	}

	/**
	 * Move group to a specific position relative to another group
	 */
	moveGroupRelativeTo(groupName: string, targetGroup: string, position: 'before' | 'after'): void {
		if (this.found) return; // Found groups are ordered by their folders
		// Get current order (or initialize from alphabetical)
		let order = this.getGroupOrder();
		if (order.length === 0) {
			order = [...this.getGroups()];
		}

		// Remove group from current position
		const currentIndex = order.indexOf(groupName);
		if (currentIndex !== -1) {
			order.splice(currentIndex, 1);
		}

		// Find target position
		let targetIndex = order.indexOf(targetGroup);
		if (targetIndex === -1) {
			targetIndex = order.length;
		} else if (position === 'after') {
			targetIndex++;
		}

		// Insert at new position
		order.splice(targetIndex, 0, groupName);
		this.setGroupOrder(order);

		this.logger.log(`Moved group "${groupName}" ${position} "${targetGroup}"`);
	}

	// Note: group-order cleanup is handled by pruneOrphanedGroupData(), which
	// correctly preserves the '\x00nogroup' sentinel position. (An older
	// cleanupGroupOrder() filtered against getGroups() — which excludes the
	// sentinel — and so silently discarded the No-Group's saved placement; it
	// was unused and has been removed.)

	// ───────────────────────────────────────────────────────────────────
	// Workspace Order Management (for manual sorting)
	// ───────────────────────────────────────────────────────────────────

	/**
	 * Get the order key for a group (use "__ungrouped__" for null group)
	 */
	private getOrderKey(group: string | null): string {
		return group || '__ungrouped__';
	}

	/**
	 * Get workspace order for a group
	 */
	getWorkspaceOrder(group: string | null): string[] {
		// Return a copy (see getGroupOrder) so callers can't splice persisted state.
		const key = this.getOrderKey(group);
		return [...(this.storage.workspaceOrder?.[key] || [])];
	}

	/**
	 * Set workspace order for a group
	 */
	setWorkspaceOrder(group: string | null, order: string[]): void {
		if (!this.storage.workspaceOrder) {
			this.storage.workspaceOrder = {};
		}
		const key = this.getOrderKey(group);
		this.storage.workspaceOrder[key] = order;
	}

	/**
	 * Get workspaces by group with manual order applied
	 * Falls back to alphabetical if no manual order is set
	 */
	getWorkspacesByGroupOrdered(group: string | null, useManualOrder: boolean): string[] {
		const workspaces = this.getWorkspacesByGroup(group);

		if (!useManualOrder) {
			return workspaces; // Already sorted alphabetically
		}

		const savedOrder = this.getWorkspaceOrder(group);
		if (savedOrder.length === 0) {
			return workspaces; // No saved order, use alphabetical
		}

		// Sort by saved order, putting unknown workspaces at the end
		const orderMap = new Map(savedOrder.map((name, idx) => [name, idx]));
		return workspaces.sort((a, b) => {
			const orderA = orderMap.has(a) ? orderMap.get(a)! : Infinity;
			const orderB = orderMap.has(b) ? orderMap.get(b)! : Infinity;
			if (orderA === orderB) {
				// Both unknown, sort alphabetically
				return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
			}
			return orderA - orderB;
		});
	}

	/**
	 * Reorder a workspace within its group
	 * @param workspaceName The workspace to move
	 * @param targetIndex The new index within the group
	 */
	reorderWorkspace(workspaceName: string, targetIndex: number): void {
		const group = this.getWorkspaceGroup(workspaceName);
		const workspaces = this.getWorkspacesByGroup(group);

		// Get current order (or initialize from alphabetical)
		let order = this.getWorkspaceOrder(group);
		if (order.length === 0) {
			order = [...workspaces];
		}

		// Remove workspace from current position
		const currentIndex = order.indexOf(workspaceName);
		if (currentIndex !== -1) {
			order.splice(currentIndex, 1);
		}

		// Insert at new position
		const clampedIndex = Math.max(0, Math.min(targetIndex, order.length));
		order.splice(clampedIndex, 0, workspaceName);

		// Save new order
		this.setWorkspaceOrder(group, order);
		this.logger.log(`Reordered "${workspaceName}" to index ${clampedIndex} in group "${group || '(ungrouped)'}"`);
	}

	/**
	 * Move workspace to a specific position relative to another workspace
	 * @param workspaceName The workspace to move
	 * @param targetWorkspace The workspace to position relative to
	 * @param position 'before' or 'after' the target
	 */
	moveWorkspaceRelativeTo(workspaceName: string, targetWorkspace: string, position: 'before' | 'after'): void {
		const targetGroup = this.getWorkspaceGroup(targetWorkspace);
		const sourceGroup = this.getWorkspaceGroup(workspaceName);

		// If moving between groups, update the group first
		if (sourceGroup !== targetGroup) {
			this.setWorkspaceGroup(workspaceName, targetGroup);
			// Remove from old group's order
			const oldOrder = this.getWorkspaceOrder(sourceGroup);
			const oldIndex = oldOrder.indexOf(workspaceName);
			if (oldIndex !== -1) {
				oldOrder.splice(oldIndex, 1);
				this.setWorkspaceOrder(sourceGroup, oldOrder);
			}
		}

		// Get target group's order
		let order = this.getWorkspaceOrder(targetGroup);
		if (order.length === 0) {
			order = [...this.getWorkspacesByGroup(targetGroup)];
		}

		// Remove workspace from current position in this group
		const currentIndex = order.indexOf(workspaceName);
		if (currentIndex !== -1) {
			order.splice(currentIndex, 1);
		}

		// Find target position
		let targetIndex = order.indexOf(targetWorkspace);
		if (targetIndex === -1) {
			targetIndex = order.length;
		} else if (position === 'after') {
			targetIndex++;
		}

		// Insert at new position
		order.splice(targetIndex, 0, workspaceName);
		this.setWorkspaceOrder(targetGroup, order);

		this.logger.log(`Moved "${workspaceName}" ${position} "${targetWorkspace}" in group "${targetGroup || '(ungrouped)'}"`);
	}

	/**
	 * Move a workspace into a group (appended at the end), maintaining the
	 * manual-order arrays of both the source and target groups. Use this
	 * instead of bare setWorkspaceGroup() for user-driven moves: a workspace
	 * absent from the target's saved order would otherwise sort to Infinity,
	 * landing at the bottom regardless of where it was dropped.
	 */
	moveWorkspaceToGroup(workspaceName: string, group: string | null): void {
		const sourceGroup = this.getWorkspaceGroup(workspaceName);
		if (sourceGroup === group) return;

		this.setWorkspaceGroup(workspaceName, group);

		// Remove from the source group's order
		const oldOrder = this.getWorkspaceOrder(sourceGroup);
		const oldIndex = oldOrder.indexOf(workspaceName);
		if (oldIndex !== -1) {
			oldOrder.splice(oldIndex, 1);
			this.setWorkspaceOrder(sourceGroup, oldOrder);
		}

		// Append to the target group's order (seed from current membership if
		// the group has no saved order yet — the workspace is already a member
		// at this point, so the seed includes it).
		let order = this.getWorkspaceOrder(group);
		if (order.length === 0) {
			order = [...this.getWorkspacesByGroup(group)];
		}
		if (!order.includes(workspaceName)) {
			order.push(workspaceName);
		}
		this.setWorkspaceOrder(group, order);

		this.logger.log(`Moved "${workspaceName}" into group "${group || '(ungrouped)'}"`);
	}

	/**
	 * Clean up workspace order data (remove deleted workspaces, add missing ones)
	 */
	cleanupWorkspaceOrder(): void {
		if (!this.storage.workspaceOrder) return;

		const allWorkspaces = new Set(Object.keys(this.storage.workspaces));

		for (const key of Object.keys(this.storage.workspaceOrder)) {
			const order = this.storage.workspaceOrder[key];
			// Remove workspaces that no longer exist
			this.storage.workspaceOrder[key] = order.filter(name => allWorkspaces.has(name));
		}
	}

	/**
	 * Get workspace icon
	 */
	getWorkspaceIcon(name: string): string | null {
		const workspace = this.getWorkspace(name);
		return workspace?.metadata?.icon || null;
	}

	/**
	 * Set workspace icon (Lucide icon name)
	 */
	setWorkspaceIcon(name: string, icon: string | null, color?: string | null): void {
		const workspace = this.getWorkspace(name);
		if (!workspace) return;

		if (!workspace.metadata) {
			workspace.metadata = {};
		}

		if (icon) {
			workspace.metadata.icon = icon;
		} else {
			delete workspace.metadata.icon;
		}

		if (color) {
			workspace.metadata.iconColor = color;
		} else {
			delete workspace.metadata.iconColor;
		}
	}

	/**
	 * Get workspace icon color
	 */
	getWorkspaceIconColor(name: string): string | null {
		const workspace = this.getWorkspace(name);
		return workspace?.metadata?.iconColor || null;
	}

	/**
	 * Get workspace name style
	 */
	getWorkspaceNameStyle(name: string): { color?: string; bold?: boolean; italic?: boolean } {
		const workspace = this.getWorkspace(name);
		return {
			color:  workspace?.metadata?.nameColor || undefined,
			bold:   workspace?.metadata?.nameBold || false,
			italic: workspace?.metadata?.nameItalic || false,
		};
	}

	/**
	 * Set workspace name style
	 */
	setWorkspaceNameStyle(name: string, style: { color?: string | null; bold?: boolean; italic?: boolean }): void {
		const workspace = this.getWorkspace(name);
		if (!workspace) return;

		if (!workspace.metadata) {
			workspace.metadata = {};
		}

		if (style.color) {
			workspace.metadata.nameColor = style.color;
		} else if (style.color === null) {
			delete workspace.metadata.nameColor;
		}

		workspace.metadata.nameBold = style.bold || false;
		workspace.metadata.nameItalic = style.italic || false;

		// Clean up if all false/undefined
		if (!workspace.metadata.nameBold) delete workspace.metadata.nameBold;
		if (!workspace.metadata.nameItalic) delete workspace.metadata.nameItalic;
	}

	/**
	 * Clear all style data (icon, colors, formatting) from all workspaces
	 */
	clearAllStyles(): void {
		for (const name of this.getWorkspaceNames()) {
			const workspace = this.getWorkspace(name);
			if (workspace?.metadata) {
				delete workspace.metadata.icon;
				delete workspace.metadata.iconColor;
				delete workspace.metadata.nameColor;
				delete workspace.metadata.nameBold;
				delete workspace.metadata.nameItalic;
			}
		}
		this.logger.log('Cleared all workspace styles');
	}

	/**
	 * Delete ALL workspace data: workspaces, groups, styles, and orders.
	 * Returns the plugin's stored state to a fresh install (settings are the
	 * caller's concern). Guarded by the typed-name confirmation in settings.
	 */
	resetAllWorkspaces(): void {
		this.storage.workspaces = {};
		this.storage.activeWorkspace = null;
		for (const key of WorkspaceManager.GROUP_STYLE_MAP_KEYS) {
			delete this.storage[key];
		}
		delete this.storage.groupOrder;
		delete this.storage.workspaceOrder;
		this.invalidateNameCache();
		this.logger.log('Deleted all workspaces and groups (full reset)');
	}

	/**
	 * Save current workspace layout
	 * @returns true if this was a new workspace, false if updating existing
	 */
	async saveWorkspace(name: string, saveFolderState: boolean = false): Promise<boolean> {
		this.logger.log(`\n### SAVE WORKSPACE: "${name}"`);
		this.logger.log(`- Save folder state: ${saveFolderState}`);

		if (!name || name.trim() === '') {
			this.logger.log('❌ ERROR: Workspace name cannot be empty');
			notify('Workspace name cannot be empty', 'warn');
			return false;
		}

		try {
			// Get current layout from Obsidian
			const layout = this.app.workspace.getLayout();
			if (this.debugEnabled()) {
				this.logger.log(`- Layout captured (${JSON.stringify(layout).length} bytes)`);
			}

			// Optionally get folder expansion state
			let folderExpandState = undefined;
			if (saveFolderState) {
				// Try to get folder state from localStorage
				folderExpandState = await this.app.loadLocalStorage('file-explorer-unfold');

				// If null, check if file explorer plugin is loaded
				if (folderExpandState === null) {
					const fileExplorer = (this.app as any).internalPlugins?.plugins?.['file-explorer'];
					this.logger.log(`⚠️ WARNING: Folder state is null from localStorage`);
					this.logger.log(`- File Explorer plugin enabled: ${!!fileExplorer}`);
					this.logger.log(`- File Explorer plugin loaded: ${fileExplorer?.enabled}`);

					// Try to get it directly from file explorer if available
					if (fileExplorer?.enabled) {
						const fileExplorerView = fileExplorer.instance;
						if (fileExplorerView?.tree) {
							// Get expanded folders from the tree
							const expanded: string[] = [];
							const checkNode = (node: any) => {
								if (node.collapsed === false && node.file?.path) {
									expanded.push(node.file.path);
								}
								if (node.children) {
									for (const child of node.children) {
										checkNode(child);
									}
								}
							};
							if (fileExplorerView.tree.root) {
								checkNode(fileExplorerView.tree.root);
							}
							if (expanded.length > 0) {
								folderExpandState = expanded;
								this.logger.log(`- Extracted folder state from file explorer tree: ${expanded.length} folders`);
							}
						}
					}
				}

				if (this.debugEnabled()) {
					this.logger.log(`- Folder state captured:`);
					this.logger.log(`\`\`\`json\n${JSON.stringify(folderExpandState, null, 2)}\n\`\`\``);
				}
			} else {
				this.logger.log(`- Folder state NOT saved (saveFolderState=false)`);
			}

			// Store workspace data (preserve existing metadata for existing workspaces)
			const isNewWorkspace = !this.storage.workspaces[name];
			const existingMetadata = this.storage.workspaces[name]?.metadata;
			this.storage.workspaces[name] = {
				layout: layout,
				lastSaved: Date.now(),
				folderExpandState: folderExpandState,
				// A workspace first saved while groups come from folders belongs to that mode.
				metadata: isNewWorkspace && this.found ? { foundGroup: '' } : existingMetadata
			};

			// Set as active workspace
			this.storage.activeWorkspace = name;

			this.logger.log(`✅ Successfully saved workspace "${name}"`);
			await this.logger.save();

			// Return whether this was a new workspace (for default group assignment)
			return isNewWorkspace;

		} catch (error) {
			this.logger.log(`❌ ERROR saving workspace: ${error.message}`);
			this.logger.log(`\`\`\`\n${error.stack}\n\`\`\``);
			await this.logger.save();
			console.error('Failed to save workspace:', error);
			notify(`Failed to save workspace: ${error.message}`, 'error');
			throw error;
		}
	}

	/**
	 * Load a workspace layout
	 */
	async loadWorkspace(name: string, restoreFolderState: boolean = false): Promise<void> {
		this.logger.log(`\n### LOAD WORKSPACE: "${name}"`);
		this.logger.log(`- Restore folder state: ${restoreFolderState}`);

		const workspace = this.getWorkspace(name);
		if (!workspace) {
			this.logger.log(`❌ ERROR: Workspace "${name}" not found`);
			await this.logger.save();
			notify(`Workspace "${name}" not found`, 'error');
			return;
		}

		// Stamp MRU before loading; drives "most-recently-used wins" policies
		if (!workspace.metadata) workspace.metadata = {};
		workspace.metadata.lastUsedAt = Date.now();

		try {
			this.logger.log(`- Workspace last saved: ${new Date(workspace.lastSaved).toLocaleString()}`);
			this.logger.log(`- Has folder state: ${!!workspace.folderExpandState}`);

			// Restore folder expansion state BEFORE changing layout
			// (changeLayout will rebuild file explorer and read from localStorage)
			if (restoreFolderState) {
				if (workspace.folderExpandState) {
					if (this.debugEnabled()) {
						this.logger.log(`- Restoring folder state to localStorage:`);
						this.logger.log(`\`\`\`json\n${JSON.stringify(workspace.folderExpandState, null, 2)}\n\`\`\``);
					}
					await this.app.saveLocalStorage('file-explorer-unfold', workspace.folderExpandState);
				} else {
					// Clear folder state if workspace has none saved
					this.logger.log(`- Clearing folder state (workspace has no saved state)`);
					await this.app.saveLocalStorage('file-explorer-unfold', null);
				}
			} else {
				this.logger.log(`- Folder state NOT restored (restoreFolderState=false)`);
			}

			// Apply the layout to Obsidian
			this.logger.log(`- Applying layout to Obsidian...`);

			// Wrap changeLayout in try-catch to handle plugin errors gracefully
			try {
				await this.app.workspace.changeLayout(workspace.layout);
			} catch (layoutError) {
				// Log the error but don't fail the whole operation
				// Some plugins (like Templater) may throw errors during layout change
				this.logger.log(`⚠️ WARNING: Error during layout change (continuing anyway):`);
				this.logger.log(`\`\`\`\n${layoutError.message}\n${layoutError.stack}\n\`\`\``);
				console.warn('[WorkspaceManager] Error during layout change:', layoutError);
			}

			// After layout change, force file explorer to refresh from localStorage
			const fileExplorer = (this.app as any).internalPlugins?.plugins?.['file-explorer'];
			if (fileExplorer?.enabled && restoreFolderState) {
				this.logger.log(`- Forcing file explorer refresh...`);
				const fileExplorerView = fileExplorer.instance;
				if (fileExplorerView?.tree) {
					// Collapse all folders first
					const collapseAll = (node: any) => {
						if (node.file?.path && node.setCollapsed) {
							node.setCollapsed(true);
						}
						if (node.children) {
							for (const child of node.children) {
								collapseAll(child);
							}
						}
					};

					// Then expand only the saved ones
					const expandSaved = (node: any) => {
						if (node.file?.path && workspace.folderExpandState?.includes(node.file.path)) {
							node.setCollapsed(false);
							this.logger.log(`  - Expanded: ${node.file.path}`);
						}
						if (node.children) {
							for (const child of node.children) {
								expandSaved(child);
							}
						}
					};

					if (fileExplorerView.tree.root) {
						collapseAll(fileExplorerView.tree.root);
						if (workspace.folderExpandState) {
							expandSaved(fileExplorerView.tree.root);
						}
					}
				}
			}

			// Set as active workspace
			this.storage.activeWorkspace = name;

			// Trigger workspace change event
			this.app.workspace.trigger('workspace-open', name);

			this.logger.log(`✅ Successfully loaded workspace "${name}"`);
			await this.logger.save();

		} catch (error) {
			this.logger.log(`❌ ERROR loading workspace: ${error.message}`);
			this.logger.log(`\`\`\`\n${error.stack}\n\`\`\``);
			await this.logger.save();
			console.error('Failed to load workspace:', error);
			notify(`Failed to load workspace: ${error.message}`, 'error');
			throw error;
		}
	}

	/**
	 * Delete a workspace
	 */
	deleteWorkspace(name: string): void {
		this.logger.log(`\n### DELETE WORKSPACE: "${name}"`);

		if (!this.hasWorkspace(name)) {
			this.logger.log(`❌ ERROR: Workspace "${name}" not found`);
			notify(`Workspace "${name}" not found`, 'error');
			return;
		}

		delete this.storage.workspaces[name];
		this.invalidateNameCache();

		// Drop the name from every manual order so no stale entry lingers
		if (this.storage.workspaceOrder) {
			for (const key of Object.keys(this.storage.workspaceOrder)) {
				this.storage.workspaceOrder[key] = this.storage.workspaceOrder[key].filter(n => n !== name);
			}
		}

		// If this was the active workspace, clear it
		if (this.storage.activeWorkspace === name) {
			this.storage.activeWorkspace = null;
			this.logger.log(`- Cleared active workspace`);
		}

		// Trigger workspace delete event
		this.app.workspace.trigger('workspace-delete', name);

		this.logger.log(`✅ Successfully deleted workspace "${name}"`);
		this.logger.save();
	}

	/**
	 * Rename a workspace
	 */
	renameWorkspace(oldName: string, newName: string): void {
		this.logger.log(`\n### RENAME WORKSPACE: "${oldName}" → "${newName}"`);

		if (!this.hasWorkspace(oldName)) {
			this.logger.log(`❌ ERROR: Workspace "${oldName}" not found`);
			notify(`Workspace "${oldName}" not found`, 'error');
			return;
		}

		if (this.hasWorkspace(newName)) {
			this.logger.log(`❌ ERROR: Workspace "${newName}" already exists`);
			notify(`Workspace "${newName}" already exists`, 'warn');
			return;
		}

		if (!newName || newName.trim() === '') {
			this.logger.log(`❌ ERROR: New workspace name cannot be empty`);
			notify('Workspace name cannot be empty', 'warn');
			return;
		}

		// Copy workspace data to new name
		this.storage.workspaces[newName] = this.storage.workspaces[oldName];
		delete this.storage.workspaces[oldName];
		this.invalidateNameCache();  // same key count — the count self-heal can't catch a rename

		// Update active workspace if it was renamed
		if (this.storage.activeWorkspace === oldName) {
			this.storage.activeWorkspace = newName;
			this.logger.log(`- Updated active workspace to "${newName}"`);
		}

		// Update workspace order to preserve position (for manual sort order)
		if (this.storage.workspaceOrder) {
			for (const key of Object.keys(this.storage.workspaceOrder)) {
				const order: string[] = this.storage.workspaceOrder[key];
				const index = order.indexOf(oldName);
				if (index !== -1) {
					order[index] = newName;
					this.logger.log(`- Updated workspace order in group "${key}"`);
				}
			}
		}

		// Trigger workspace rename event
		this.app.workspace.trigger('workspace-rename', newName, oldName);

		this.logger.log(`✅ Successfully renamed workspace`);
		this.logger.save();
	}

	/**
	 * Duplicate a workspace
	 */
	duplicateWorkspace(sourceName: string, newName: string): void {
		this.logger.log(`\n### DUPLICATE WORKSPACE: "${sourceName}" → "${newName}"`);

		if (!this.hasWorkspace(sourceName)) {
			this.logger.log(`❌ ERROR: Source workspace "${sourceName}" not found`);
			notify(`Workspace "${sourceName}" not found`, 'error');
			return;
		}

		if (this.hasWorkspace(newName)) {
			this.logger.log(`❌ ERROR: Workspace "${newName}" already exists`);
			notify(`Workspace "${newName}" already exists`, 'warn');
			return;
		}

		if (!newName || newName.trim() === '') {
			this.logger.log(`❌ ERROR: New workspace name cannot be empty`);
			notify('Workspace name cannot be empty', 'warn');
			return;
		}

		// Deep copy the source workspace data
		const sourceWorkspace = this.storage.workspaces[sourceName];
		this.storage.workspaces[newName] = {
			layout: JSON.parse(JSON.stringify(sourceWorkspace.layout)),
			lastSaved: Date.now(),
			folderExpandState: sourceWorkspace.folderExpandState ?
				JSON.parse(JSON.stringify(sourceWorkspace.folderExpandState)) : undefined,
			metadata: sourceWorkspace.metadata ?
				JSON.parse(JSON.stringify(sourceWorkspace.metadata)) : undefined
		};

		this.logger.log(`✅ Successfully duplicated workspace to "${newName}"`);
		this.logger.save();
	}

	// ───────────────────────────────────────────────────────────────────
	// Active Workspace Management
	// ───────────────────────────────────────────────────────────────────

	/**
	 * Get the currently active workspace name
	 */
	getActiveWorkspace(): string | null {
		return this.storage.activeWorkspace;
	}

	/**
	 * Set the active workspace (without loading it)
	 */
	setActiveWorkspace(name: string): void {
		if (this.hasWorkspace(name)) {
			this.storage.activeWorkspace = name;
		}
	}

	// ───────────────────────────────────────────────────────────────────
	// Cross-Workspace Note Search
	// ───────────────────────────────────────────────────────────────────

	/**
	 * Extract all open file paths from a workspace layout
	 * Recursively traverses the layout structure to find all leaves with file state
	 */
	getOpenFilesInLayout(layout: any): string[] {
		const files: string[] = [];

		const traverse = (node: any) => {
			if (!node) return;

			// Check various places where file path might be stored
			// Obsidian stores it as state.state.file for markdown views
			if (node.state?.state?.file) {
				files.push(node.state.state.file);
			}
			// Also check direct state.file (older format or other view types)
			if (node.state?.file) {
				files.push(node.state.file);
			}

			// Traverse children array (for splits/tabs)
			if (node.children && Array.isArray(node.children)) {
				for (const child of node.children) {
					traverse(child);
				}
			}

		};

		// Only the main area and popout windows hold open files. The sidebars
		// are deliberately skipped: backlinks, outline and outgoing-links panes
		// store the note they follow in the same `file` field, and counting
		// them listed notes that are not open as tabs (and let "remove file"
		// strip the pane itself out of a saved sidebar).
		if (layout && (layout.main || layout.floating)) {
			traverse(layout.main);
			traverse(layout.floating);
		} else {
			traverse(layout);
		}
		return files;
	}

	/**
	 * Get all open files in a specific workspace
	 */
	getOpenFilesInWorkspace(workspaceName: string): string[] {
		const workspace = this.getWorkspace(workspaceName);
		if (!workspace?.layout) return [];
		return this.getOpenFilesInLayout(workspace.layout);
	}

	/**
	 * Find all workspaces that have a specific file open
	 * @param filePath The file path to search for
	 * @param excludeWorkspace Optional workspace to exclude (e.g., current workspace)
	 * @returns Array of workspace names that have the file open
	 */
	getWorkspacesWithFile(filePath: string, excludeWorkspace?: string): string[] {
		const workspaces: string[] = [];

		for (const name of this.getWorkspaceNames()) {
			if (excludeWorkspace && name === excludeWorkspace) continue;

			const openFiles = this.getOpenFilesInWorkspace(name);
			if (openFiles.includes(filePath)) {
				workspaces.push(name);
			}
		}

		return workspaces;
	}

	/**
	 * Order workspace names most-recently-used first (never-used ones last,
	 * keeping their given order). Used by the reveal policy: when a note lives
	 * in several workspaces, MRU wins and the alternatives are reported.
	 */
	sortByMostRecentlyUsed(names: string[]): string[] {
		return [...names].sort((a, b) =>
			(this.getWorkspace(b)?.metadata?.lastUsedAt ?? 0) - (this.getWorkspace(a)?.metadata?.lastUsedAt ?? 0));
	}

	/**
	 * Add a file to a workspace's layout (in the main editor area)
	 * This modifies the stored layout so the file will be open when the workspace is loaded
	 */
	addFileToWorkspace(workspaceName: string, filePath: string, viewType?: string): boolean {
		const workspace = this.getWorkspace(workspaceName);
		if (!workspace?.layout) return false;

		const resolvedType = viewType || WorkspaceManager.viewTypeForPath(filePath);
		const newLeaf = {
			id: this.generateLeafId(),
			type: 'leaf',
			state: {
				type: resolvedType,
				state: resolvedType === 'markdown'
					? { file: filePath, mode: 'source', source: false }
					: { file: filePath }
			}
		};

		// Find the main editor area and add the new leaf to the first tabs container
		const addToMain = (node: any): boolean => {
			if (!node) return false;

			// If this is a tabs container in the main area, add the file as a new tab
			if (node.type === 'tabs' && node.children && Array.isArray(node.children)) {
				node.children.push(newLeaf);
				// Set as active tab
				node.currentTab = node.children.length - 1;
				return true;
			}

			// Traverse children
			if (node.children && Array.isArray(node.children)) {
				for (const child of node.children) {
					if (addToMain(child)) return true;
				}
			}

			return false;
		};

		// Try to add to main area first
		if (workspace.layout.main && addToMain(workspace.layout.main)) {
			this.logger.log(`Added file "${filePath}" to workspace "${workspaceName}"`);
			return true;
		}

		// No tabs container anywhere under main (empty or unusual layout) —
		// create one instead of failing the send with no recourse.
		const tabs: any = { id: this.generateLeafId(), type: 'tabs', children: [newLeaf], currentTab: 0 };
		const main = workspace.layout.main;
		if (!main) {
			workspace.layout.main = { id: this.generateLeafId(), type: 'split', direction: 'vertical', children: [tabs] };
		} else if (main.children && Array.isArray(main.children)) {
			main.children.push(tabs);
		} else {
			// Root is a bare leaf: fold it into the new tabs group alongside the file
			tabs.children.unshift(main);
			tabs.currentTab = tabs.children.length - 1;
			workspace.layout.main = { id: this.generateLeafId(), type: 'split', direction: 'vertical', children: [tabs] };
		}

		this.logger.log(`Added file "${filePath}" to workspace "${workspaceName}" (created tabs container)`);
		return true;
	}

	/**
	 * Infer the Obsidian view type for a file path from its extension.
	 * Used when no live leaf is available to ask (the send/copy paths write
	 * saved-layout leaves directly). Falls back to 'markdown'.
	 */
	static viewTypeForPath(filePath: string): string {
		const ext = (filePath.split('.').pop() || '').toLowerCase();
		switch (ext) {
			case 'canvas': return 'canvas';
			case 'pdf': return 'pdf';
			case 'png': case 'jpg': case 'jpeg': case 'gif': case 'webp': case 'svg': case 'avif': case 'bmp': return 'image';
			case 'mp3': case 'wav': case 'ogg': case 'm4a': case 'flac': case '3gp': return 'audio';
			case 'mp4': case 'webm': case 'mov': case 'mkv': case 'ogv': return 'video';
			default: return 'markdown';
		}
	}

	/**
	 * Generate a unique leaf ID (similar to Obsidian's format)
	 */
	private generateLeafId(): string {
		return Math.random().toString(36).substring(2, 15);
	}

	/**
	 * Remove a file from a workspace's layout
	 * This modifies the stored layout so the file will no longer be open when the workspace is loaded
	 */
	removeFileFromWorkspace(workspaceName: string, filePath: string): boolean {
		const workspace = this.getWorkspace(workspaceName);
		if (!workspace?.layout) return false;

		let removed = false;

		// Match both persisted leaf shapes — getOpenFilesInLayout accepts
		// state.state.file AND state.file, so removal must too, or a workspace
		// can be listed as containing the file yet "removed from 0".
		const leafMatches = (node: any): boolean =>
			node?.type === 'leaf' &&
			(node.state?.state?.file === filePath || node.state?.file === filePath);

		const removeFromNode = (node: any): boolean => {
			if (!node) return false;

			// If this is a leaf with the target file, mark for removal
			if (leafMatches(node)) {
				return true; // Signal to parent to remove this child
			}

			// If this is a tabs/split container, process children
			if (node.children && Array.isArray(node.children)) {
				for (let i = node.children.length - 1; i >= 0; i--) {
					if (removeFromNode(node.children[i])) {
						node.children.splice(i, 1);
						removed = true;

						// Adjust currentTab if needed
						if (node.currentTab !== undefined) {
							if (node.currentTab >= node.children.length) {
								node.currentTab = Math.max(0, node.children.length - 1);
							}
						}
					}
				}
			}

			return false;
		};

		// Prune containers left childless by the removal — an empty tabs/split
		// otherwise restores as a blank pane on the next workspace load. The
		// root of each region is kept even when emptied.
		const pruneEmpty = (node: any): void => {
			if (!node?.children || !Array.isArray(node.children)) return;
			for (let i = node.children.length - 1; i >= 0; i--) {
				const child = node.children[i];
				pruneEmpty(child);
				if (child?.children && Array.isArray(child.children) && child.children.length === 0) {
					node.children.splice(i, 1);
					if (node.currentTab !== undefined && node.currentTab >= node.children.length) {
						node.currentTab = Math.max(0, node.children.length - 1);
					}
				}
			}
		};

		// Main area and popout windows only; sidebar panes are never "open
		// files" (see getOpenFilesInLayout).
		for (const region of ['main', 'floating'] as const) {
			const root = workspace.layout[region];
			if (!root) continue;

			// A root-level leaf match has no parent to splice it out; replace
			// it with an empty tabs container instead of silently failing.
			if (leafMatches(root)) {
				workspace.layout[region] = { id: this.generateLeafId(), type: 'tabs', children: [], currentTab: 0 };
				removed = true;
				continue;
			}

			removeFromNode(root);
			pruneEmpty(root);
		}

		if (removed) {
			this.logger.log(`Removed file "${filePath}" from workspace "${workspaceName}"`);
		}

		return removed;
	}

	/**
	 * Reorder a file within a workspace's layout (move relative to another file)
	 * @param workspaceName The workspace to modify
	 * @param filePath The file to move
	 * @param targetFilePath The file to position relative to
	 * @param insertBefore If true, insert before target; otherwise insert after
	 */
	reorderFileInWorkspace(workspaceName: string, filePath: string, targetFilePath: string, insertBefore: boolean): boolean {
		const workspace = this.getWorkspace(workspaceName);
		if (!workspace?.layout) return false;

		// Find the tabs container that has both files and reorder within it
		const reorderInNode = (node: any): boolean => {
			if (!node) return false;

			// If this is a tabs container, check if it has both files
			if (node.type === 'tabs' && node.children && Array.isArray(node.children)) {
				let sourceIndex = -1;
				let targetIndex = -1;

				for (let i = 0; i < node.children.length; i++) {
					const child = node.children[i];
					const childFile = child.state?.state?.file || child.state?.file;
					if (childFile === filePath) sourceIndex = i;
					if (childFile === targetFilePath) targetIndex = i;
				}

				if (sourceIndex !== -1 && targetIndex !== -1 && sourceIndex !== targetIndex) {
					// Remove from current position
					const [movedChild] = node.children.splice(sourceIndex, 1);

					// Adjust target index if source was before target
					if (sourceIndex < targetIndex) {
						targetIndex--;
					}

					// Insert at new position
					const insertIndex = insertBefore ? targetIndex : targetIndex + 1;
					node.children.splice(insertIndex, 0, movedChild);

					// Update currentTab if needed
					if (node.currentTab !== undefined) {
						node.currentTab = insertIndex;
					}

					return true;
				}
			}

			// Traverse children
			if (node.children && Array.isArray(node.children)) {
				for (const child of node.children) {
					if (reorderInNode(child)) return true;
				}
			}

			return false;
		};

		// Try main area first
		if (workspace.layout.main && reorderInNode(workspace.layout.main)) {
			this.logger.log(`Reordered file "${filePath}" ${insertBefore ? 'before' : 'after'} "${targetFilePath}" in workspace "${workspaceName}"`);
			return true;
		}

		// Popout windows
		if (workspace.layout.floating && reorderInNode(workspace.layout.floating)) return true;

		return false;
	}

	// ───────────────────────────────────────────────────────────────────
	// Storage Management
	// ───────────────────────────────────────────────────────────────────

	/**
	 * Get the entire storage object for serialization
	 */
	getStorage(): WorkspacesStorage {
		return this.storage;
	}

	/**
	 * Load storage from saved data
	 */
	loadStorage(storage: WorkspacesStorage): void {
		this.storage = storage;
	}

	// ───────────────────────────────────────────────────────────────────
	// Import from Obsidian Core Workspaces Plugin
	// ───────────────────────────────────────────────────────────────────

	/**
	 * Import workspaces from Obsidian's core Workspaces plugin
	 * Reads from .obsidian/workspaces.json in the vault
	 * @param overwrite If true, clears ALL existing workspaces first, then imports
	 * @returns Object with counts of imported, skipped, and failed workspaces
	 */
	async importFromCorePlugin(overwrite: boolean = false): Promise<{
		imported: string[];
		skipped:  string[];
		failed:   string[];
	}> {
		this.logger.log(`\n### IMPORT FROM CORE WORKSPACES PLUGIN`);
		this.logger.log(`- Overwrite existing: ${overwrite}`);

		const result = {
			imported: [] as string[],
			skipped:  [] as string[],
			failed:   [] as string[]
		};

		try {
			// Read the core workspaces.json file
			// Note: .obsidian files are not in the vault tree, must use adapter
			const configDir  = this.app.vault.configDir;
			const configPath = `${configDir}/workspaces.json`;

			this.logger.log(`- Looking for: ${configPath}`);

			// Check if file exists using adapter (not vault API)
			const exists = await this.app.vault.adapter.exists(configPath);
			if (!exists) {
				this.logger.log(`❌ ERROR: workspaces.json not found`);
				notify('No core workspaces.json found. Is the Workspaces plugin enabled?', 'warn');
				return result;
			}

			// Read the file content using adapter
			const content = await this.app.vault.adapter.read(configPath);
			const coreData = JSON.parse(content);

			this.logger.log(`- Found core workspaces data`);
			this.logger.log(`\`\`\`json\n${JSON.stringify(Object.keys(coreData.workspaces || {}), null, 2)}\n\`\`\``);

			// Check if there are workspaces to import
			if (!coreData.workspaces || Object.keys(coreData.workspaces).length === 0) {
				this.logger.log(`⚠️ No workspaces found in core plugin`);
				notify('No workspaces found in core Workspaces plugin');
				return result;
			}

			// If overwrite mode, clear ALL existing workspaces first
			if (overwrite) {
				const existingNames = Object.keys(this.storage.workspaces);
				this.logger.log(`- Overwrite mode: clearing ${existingNames.length} existing workspaces`);
				this.storage.workspaces = {};
				this.invalidateNameCache();
				// Nothing on screen corresponds to a stored workspace any more.
				// Leaving a name active would let the next auto-save write the
				// current screen over a just-imported layout of the same name.
				this.storage.activeWorkspace = null;

				// Clearing workspaces orphans their group/order/style data; prune it
				// so the imported set starts from a clean slate.
				this.pruneOrphanedGroupData();
				this.cleanupWorkspaceOrder();
			}

			// Import each workspace
			for (const [name, layout] of Object.entries(coreData.workspaces)) {
				try {
					// Validate workspace name
					if (!name || typeof name !== 'string' || name.trim() === '') {
						this.logger.log(`❌ Skipping invalid workspace name: "${name}"`);
						result.failed.push(name || '(empty)');
						continue;
					}

					// Validate layout structure (must be an object with main property)
					if (!layout || typeof layout !== 'object') {
						this.logger.log(`❌ Invalid layout for "${name}": not an object`);
						result.failed.push(name);
						continue;
					}

					const layoutObj = layout as Record<string, any>;
					if (!layoutObj.main) {
						this.logger.log(`❌ Invalid layout for "${name}": missing 'main' property`);
						result.failed.push(name);
						continue;
					}

					// Check if workspace already exists (only relevant in non-overwrite mode)
					if (this.hasWorkspace(name)) {
						this.logger.log(`- Skipping existing workspace: "${name}"`);
						result.skipped.push(name);
						continue;
					}

					// Create workspace data structure
					this.storage.workspaces[name] = {
						layout:     layout,
						lastSaved:  Date.now()
					};

					result.imported.push(name);
					this.logger.log(`✅ Imported workspace: "${name}"`);

				} catch (err) {
					this.logger.log(`❌ Failed to import workspace "${name}": ${err}`);
					result.failed.push(name);
				}
			}

			this.logger.log(`\n### IMPORT COMPLETE`);
			this.logger.log(`- Imported: ${result.imported.length}`);
			this.logger.log(`- Skipped:  ${result.skipped.length}`);
			this.logger.log(`- Failed:   ${result.failed.length}`);

			// The active workspace is deliberately left alone: an imported
			// layout has not been loaded, so marking it active would make the
			// next auto-save overwrite it with whatever is on screen.
			this.invalidateNameCache();

			await this.logger.save();

		} catch (err) {
			this.logger.log(`❌ ERROR reading workspaces.json: ${err}`);
			notify(`Failed to read core workspaces: ${err}`, 'error');
		}

		return result;
	}
}
