// ═══════════════════════════════════════════════════════════════════════════════
// THE WAY TO THE PLUGIN'S SETTINGS
// Copied from obsidian-tms-plugin's src/ui/openSettings.ts, the rulebook's
// reference for the settings gear (section 5). Free of plugin imports.
//
// The API used (app.setting.open / openTabById) is undocumented, so every step
// is guarded: if a future Obsidian removes it, nothing throws and the function
// reports false. The id comes from the manifest, never a literal.
// ═══════════════════════════════════════════════════════════════════════════════

import { App } from 'obsidian';

interface SettingHost {
	setting?: { open?: () => void; openTabById?: (id: string) => void };
}

export function openPluginSettings(app: App, pluginId: string): boolean {
	try {
		const setting = (app as unknown as SettingHost).setting;
		if (typeof setting?.open !== 'function' || typeof setting?.openTabById !== 'function') return false;
		setting.open();
		setting.openTabById(pluginId);
		return true;
	} catch (err) {
		console.debug('openPluginSettings: the settings API did not respond as expected', err);
		return false;
	}
}

/** The gear: Nerd Font glyph, Obsidian's own icon when the glyph switch is off, then text. Structurally an IconDef (./icon). */
export const GEAR_ICON = { glyph: '\uf013', lucide: ['settings'], text: 'cfg' } as const;
