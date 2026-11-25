// ═══════════════════════════════════════════════════════════════════════════════
// NOTICES
// Copied from obsidian-mealie-sync's src/plugin/notify.ts, the rulebook's
// reference for rule 6, with the class prefix renamed to wn-. Keep the
// structure in step with that file; the scheduled drift report compares copies.
// ═══════════════════════════════════════════════════════════════════════════════

import { Notice } from "obsidian";
import { IconDef, drawIcon } from "./icon";

/**
 * Every notice this plugin raises, dressed as part of the plugin.
 *
 * Obsidian builds a notice in a container at document level, outside anything
 * this plugin draws, so a rule written against `.wn-root` would never reach one
 * and every `--wn-*` token in it would resolve to nothing. The notice element
 * therefore declares the scope itself (`wn-root`) instead of inheriting it.
 */
/*
 * Four tones. The line between the two that are easy to confuse: `warn` is for
 * something the reader will have to act on, and `error` is for something that
 * FAILED. A button that declines to act, and says why, is a warning at most.
 * A benign state ("nothing to import", "already there") is `info`.
 */
/*
 * The one departure from the mealie copy, in the shape TMS set for every
 * plugin (its src/ui/notify.ts): each kind carries an IconDef, drawn by
 * drawIcon. A Nerd Font glyph when the "Nerd Font glyphs" setting is on
 * (rulebook rule 8; user ruling 2026-11-23), Obsidian's own icon through
 * setIcon when it is off (user ruling 2026-11-24), and a text marker only if
 * no Lucide name resolves. Glyphs are escapes, never raw private-use bytes.
 */
const icon = (glyph: string, lucide: string[], text: string): IconDef => ({ glyph, lucide, text });
// Lucide names newest first: several were renamed upstream, and which one
// Obsidian answers to depends on its bundled copy.
const KINDS = {
	success: { cls: "wn-notice-ok", icon: icon("\uf058", ["circle-check", "check-circle", "check"], "ok") },
	warn: { cls: "wn-notice-warn", icon: icon("\uf071", ["triangle-alert", "alert-triangle"], "!") },
	error: { cls: "wn-notice-bad", icon: icon("\uf057", ["circle-x", "x-circle"], "x") },
	info: { cls: "wn-notice-info", icon: icon("\uf05a", ["info"], "i") },
} as const;

/** Whether notices draw Nerd Font glyphs. Set by the plugin from its setting. */
let useGlyphs = true;
export function setNoticeGlyphs(on: boolean): void {
	useGlyphs = on;
}

export type NoticeKind = keyof typeof KINDS;

/**
 * Dress a notice and return the element its text goes in.
 *
 * The icon is a sibling of the text, never a prefix character. A character in
 * the message cannot be coloured apart from the words, wraps with them on a
 * narrow phone, and is copied when the text is.
 */
function dress(notice: Notice, kind: NoticeKind): HTMLElement {
	const message = notice.noticeEl;
	/*
	 * The chrome goes on the OUTER element, the content in the inner one.
	 * `noticeEl` is `.notice-message`, which sits inside `.notice`; dressing it
	 * alone draws a card inside Obsidian's own box (measured in mealie-sync,
	 * 2026-10-06). `closest` so a version that nests deeper still finds the
	 * box, with a fallback to the message element for one that nests none.
	 */
	const box = (message.closest(".notice") as HTMLElement | null) ?? message;
	box.addClass("wn-root", "wn-notice", KINDS[kind].cls);
	message.addClass("wn-notice-body");
	message.empty();
	drawIcon(message.createSpan({ cls: "wn-notice-icon", attr: { "aria-hidden": "true" } }), KINDS[kind].icon, useGlyphs);
	return message.createSpan({ cls: "wn-notice-text" });
}

/** The box a notice is seen as, for the classes and the progress variable. */
function boxOf(notice: Notice): HTMLElement {
	return (notice.noticeEl.closest(".notice") as HTMLElement | null) ?? notice.noticeEl;
}

export function notify(message: string, kind: NoticeKind = "info"): void {
	const notice = new Notice("", kind === "error" ? 8000 : kind === "warn" ? 6000 : 4000);
	dress(notice, kind).setText(message);
}

/**
 * A notice that stays until the reader dismisses it, with a headline and a
 * list under it. For outcomes a reader has to act on, where a timed notice is
 * a message you can miss by looking away. Pass every line; this caps what is
 * NAMED and says how many more there are. Nothing in this plugin calls it yet;
 * it is kept so the copy stays whole.
 */
export function notifyList(
	headline: string,
	lines: string[],
	tail: string | null,
	kind: NoticeKind = "error",
	cap = 5,
): void {
	const notice = new Notice("", 0);
	const text = dress(notice, kind);
	boxOf(notice).addClass("wn-notice-list");

	text.createDiv({ cls: "wn-notice-headline", text: headline });
	const shown = lines.slice(0, cap);
	if (shown.length > 0) {
		const ul = text.createEl("ul", { cls: "wn-notice-lines" });
		for (const line of shown) ul.createEl("li", { text: line });
	}
	const more = lines.length - shown.length;
	const closing = [
		more > 0 ? `and ${more} more` : null,
		tail,
	].filter((x): x is string => !!x).join(". ");
	if (closing) text.createDiv({ cls: "wn-notice-tail", text: `${closing}.` });
	text.createDiv({ cls: "wn-notice-dismiss", text: "Click this notice to dismiss it." });
}

export function notifyProgress(label: string) {
	let current = label;
	const notice = new Notice("", 0);
	// Starts as its own kind, so a long wait does not wear the colour of a
	// result it has not reached yet.
	let text = dress(notice, "info");
	text.setText(`${label}…`);
	boxOf(notice).addClass("wn-notice-busy");

	/** Re-dress on a verdict: the icon and the colour both change with it. */
	const verdict = (kind: NoticeKind, message: string, hideAfter: number): void => {
		boxOf(notice).removeClass("wn-notice-busy");
		boxOf(notice).removeClass(KINDS.info.cls);
		text = dress(notice, kind);
		text.setText(message);
		window.setTimeout(() => notice.hide(), hideAfter);
	};

	return {
		/** The phase alone, for a step with no denominator yet. */
		label(phase: string): void {
			current = phase;
			text.setText(`${phase}…`);
		},
		/** The phase with a count; also drives the bar along the bottom. */
		update(phase: string, done: number, total: number): void {
			current = phase;
			text.empty();
			text.createSpan({ cls: "wn-notice-phase", text: phase });
			text.createSpan({ cls: "wn-notice-count", text: `${done}/${total}` });
			/*
			 * The bar is drawn by the stylesheet from a custom property on the
			 * host, so it survives the text being rewritten on every tick. A
			 * fraction, not a percentage: the bar is inset from both ends and
			 * its width is a calc over that shorter span.
			 */
			const frac = total > 0 ? Math.round((done / total) * 1000) / 1000 : 0;
			boxOf(notice).style.setProperty("--wn-notice-progress-frac", String(frac));
		},
		/** Close without a verdict, for a phase that hands over to another. */
		done(): void {
			notice.hide();
		},
		/** What it is showing, for a caller that wants to say "still ${phase}". */
		phase(): string {
			return current;
		},
		finish(message: string): void {
			verdict("success", message, 2000);
		},
		fail(message: string): void {
			verdict("error", message, 8000);
		},
	};
}
