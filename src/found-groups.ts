/*
 * Groups found from the vault's folders (user request 2026-12-03, after the TMS plugin's found scopes).
 *
 * The rule reads two levels only. A folder at the top of the vault whose name starts with a number and a space ("100 Personal") is a group. A numbered folder directly inside one ("45 Journal") is a subgroup of it. Nothing deeper is found.
 *
 * The shown name is the folder's name without its number. Order is the folders' number order. Two siblings that would read the same without their numbers keep their full folder names.
 *
 * Nothing found is saved: this is a pure function, folders in, groups out. What the plugin saves is the switch, the folders left out, and what the user set by hand on top (which workspace sits in which folder's group, and a found group's icon and colors).
 *
 * No imports, so it can be tested without Obsidian.
 */

/** A found group's key in the group maps: this prefix plus the folder's path. A hand-made group is keyed by its bare name, so the two never collide. */
export const FOUND_PREFIX = 'folder:';

export interface FoundGroup {
	/** FOUND_PREFIX + path. What the rest of the plugin passes around as "the group name". */
	key:    string;
	/** The folder's vault path: "100 Personal" or "100 Personal/45 Journal". */
	path:   string;
	/** The shown name: "Personal", "Journal". */
	label:  string;
	/** The parent group's key for a subgroup, null at the top. */
	parent: string | null;
}

/** One top-level folder and the names of the folders directly inside it. */
export interface TopFolder {
	name:     string;
	children: readonly string[];
}

const NUMBERED = /^(\d+)\s+(\S.*)$/;

export function foundKey(path: string): string {
	return FOUND_PREFIX + path;
}

export function isFoundKey(key: string | null | undefined): boolean {
	return !!key && key.startsWith(FOUND_PREFIX);
}

interface Numbered {
	name:   string;
	number: number;
	bare:   string;
}

function numbered(names: readonly string[]): Numbered[] {
	const out: Numbered[] = [];
	for (const name of names) {
		const m = NUMBERED.exec(name);
		if (m) out.push({ name, number: parseInt(m[1], 10), bare: m[2].trim() });
	}
	out.sort((a, b) => a.number - b.number || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
	return out;
}

/** Siblings whose bare names collide keep their full folder names. */
function labels(siblings: Numbered[]): Map<string, string> {
	const seen = new Map<string, number>();
	for (const s of siblings) {
		const k = s.bare.toLowerCase();
		seen.set(k, (seen.get(k) ?? 0) + 1);
	}
	const out = new Map<string, string>();
	for (const s of siblings) out.set(s.name, (seen.get(s.bare.toLowerCase()) ?? 0) > 1 ? s.name : s.bare);
	return out;
}

/**
 * The found groups, in display order: each top-level group followed by its subgroups.
 * `leftOut` holds folder paths the user switched off; a left-out top folder takes its subfolders with it.
 */
export function findGroups(top: readonly TopFolder[], leftOut: readonly string[] = []): FoundGroup[] {
	const skip = new Set(leftOut);
	const byName = new Map(top.map((t) => [t.name, t]));
	const tops = numbered(top.map((t) => t.name));
	const topLabels = labels(tops);
	const out: FoundGroup[] = [];

	for (const t of tops) {
		if (skip.has(t.name)) continue;
		const key = foundKey(t.name);
		out.push({ key, path: t.name, label: topLabels.get(t.name) ?? t.bare, parent: null });

		const subs = numbered(byName.get(t.name)?.children ?? []);
		const subLabels = labels(subs);
		for (const s of subs) {
			const path = `${t.name}/${s.name}`;
			if (skip.has(path)) continue;
			out.push({ key: foundKey(path), path, label: subLabels.get(s.name) ?? s.bare, parent: key });
		}
	}
	return out;
}

/**
 * Where a hand-made group name lands among the found groups, so workspaces start out sorted when the switch first goes on.
 * "Personal" matches the top-level group shown as Personal; "Personal - Finances" matches its subgroup. Returns a key or null.
 */
export function matchHandMadeName(found: readonly FoundGroup[], name: string): string | null {
	const want = name.trim().toLowerCase();
	if (!want) return null;
	const byKey = new Map(found.map((g) => [g.key, g]));
	for (const g of found) {
		if (g.parent === null) {
			if (g.label.toLowerCase() === want) return g.key;
			continue;
		}
		const parent = byKey.get(g.parent);
		if (!parent) continue;
		const p = parent.label.toLowerCase();
		const c = g.label.toLowerCase();
		if (want === `${p} - ${c}` || want === `${p}/${c}` || want === `${p} / ${c}`) return g.key;
	}
	return null;
}
