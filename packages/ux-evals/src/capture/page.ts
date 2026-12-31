// Code that runs inside the page. `installPageHelpers` is serialised by Playwright, so it must
// not reach anything outside its own body. It reports raw values; measure.ts judges them.

import type { Layer, Rgba } from "./color";

export interface RawText {
	locator: string;
	text: string;
	color: Rgba;
	layers: Layer[];
	canvas: Rgba;
	size: number;
	weight: number;
	/** Inside a button, badge, alert or selected item. */
	onControl: boolean;
	disabled: boolean;
}

export interface RawControl {
	locator: string;
	kind: "input" | "select" | "checkbox" | "radio" | "switch" | "button";
	/** Drawn by the browser, so its colours cannot be read. */
	native: boolean;
	disabled: boolean;
	borders: Rgba[];
	fill: Rgba;
	fillImage: boolean;
	/** Layers around the control, from its parent outward. */
	around: Layer[];
	canvas: Rgba;
}

export interface RawTarget {
	locator: string;
	width: number;
	height: number;
	exception: "inline" | "spacing" | "label" | null;
}

export interface RawOverflow {
	locator: string;
	kind: "past-viewport" | "clipped";
	by: number;
	inDialog: boolean;
}

export interface RawPage {
	lang: string;
	title: string;
	clientWidth: number;
	scrollWidth: number;
	headings: { level: number; text: string }[];
	landmarks: { role: string; name: string }[];
	imagesWithoutAlt: string[];
	unnamed: { locator: string; placeholderOnly: boolean; field: boolean }[];
	texts: RawText[];
	controls: RawControl[];
	targets: RawTarget[];
	overflow: RawOverflow[];
}

/** What lies over a focused element. */
export interface CoveredBy {
	locator: string;
	/** Its computed `position`, to tell a sticky header from a fixed banner. */
	position: string;
	role: string;
	label: string;
	/** It holds a button, so it can probably be closed. */
	dismissible: boolean;
}

/** Points of a focused element that were hit-tested. */
export interface RawCoverage {
	points: number;
	covered: number;
	centre: boolean;
	by: CoveredBy | null;
}

/** Pixels that changed on focus: how many went from `before` to `after`. */
export interface PixelChange {
	after: Rgba;
	before: Rgba;
	count: number;
}

export interface RawFocus {
	locator: string;
	inView: boolean;
	/** The element's box in the viewport. */
	box: { x: number; y: number; width: number; height: number };
	coverage: RawCoverage;
	/** Read from screenshots when the computed style cannot give the colours. */
	changes?: PixelChange[];
	/** `default` is the browser's own ring, whose colours cannot be read from its style. */
	indicator: "outline" | "default" | "shadow" | "border" | "fill" | "other" | "none";
	color: Rgba | null;
	/** For `border` and `fill`, the colour before focus. */
	was: Rgba | null;
	offset: number;
	fill: Rgba;
	around: Layer[];
	canvas: Rgba;
	field: boolean;
}

export interface RawAnimation {
	name: string;
	locator: string;
	durationMs: number;
	/** -1 for one that never ends. */
	iterations: number;
	properties: string[];
}

export interface PageHelpers {
	collect(): RawPage;
	/** Remembers how focusable elements look unfocused, and returns how many Tab should reach. */
	focusStart(): { expected: number };
	/** The focused element, or null when focus left the page or came round again. */
	focused(): RawFocus | null;
	blur(): void;
	/** Gives focus back to the element `blur` took it from. */
	refocus(): void;
	/** What differs between two PNGs of the same size, given as base64. */
	changes(before: string, after: string): Promise<PixelChange[]>;
	/** Finite animations still running. */
	running(): number;
	animations(): RawAnimation[];
}

declare global {
	interface Window {
		__uxe: PageHelpers;
	}
}

export function installPageHelpers(): void {
	const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
	const cache = new Map<string, Rgba>();
	// Any CSS colour (oklch, color-mix results and so on) as sRGB, by painting one pixel.
	const rgba = (css: string): Rgba => {
		const known = cache.get(css);
		if (known) return known;
		if (!context) return [0, 0, 0, 0];
		context.clearRect(0, 0, 1, 1);
		context.fillStyle = "rgba(0, 0, 0, 0)";
		context.fillStyle = css;
		context.fillRect(0, 0, 1, 1);
		const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
		const color: Rgba = [r, g, b, Math.round((a / 255) * 1000) / 1000];
		cache.set(css, color);
		return color;
	};

	const parent = (el: Element): Element | null =>
		el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
	const ancestors = (el: Element): Element[] => {
		const found: Element[] = [];
		for (let at: Element | null = el; at; at = parent(at)) found.push(at);
		return found;
	};

	const locate = (el: Element): string => {
		const testId = el.getAttribute("data-testid");
		if (testId) return `[data-testid="${testId}"]`;
		if (el.id) return `#${el.id}`;
		const parts: string[] = [];
		for (let at: Element | null = el; at && parts.length < 4; at = at.parentElement) {
			const tag = at.tagName.toLowerCase();
			if (at.id) {
				parts.unshift(`#${at.id}`);
				break;
			}
			const same = at.parentElement
				? [...at.parentElement.children].filter((c) => c.tagName === at?.tagName)
				: [];
			parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(at) + 1})` : tag);
			if (tag === "body") break;
		}
		return parts.join(" > ");
	};

	const visible = (el: Element): boolean => {
		const box = el.getBoundingClientRect();
		if (box.width <= 1 || box.height <= 1) return false;
		if (box.right <= 0 || box.bottom + window.scrollY <= 0) return false;
		return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
	};

	const canvasColor = (): Rgba => {
		const scheme = getComputedStyle(document.documentElement).colorScheme;
		const dark = scheme.includes("dark") && matchMedia("(prefers-color-scheme: dark)").matches;
		return dark || scheme === "dark" || scheme === "only dark"
			? [18, 18, 18, 1]
			: [255, 255, 255, 1];
	};

	const layer = (el: Element): Layer => {
		const style = getComputedStyle(el);
		return { color: rgba(style.backgroundColor), image: style.backgroundImage !== "none" };
	};

	// The layers behind `el`. A picture that lies under it without being its ancestor counts
	// too, unless an opaque box sits between them.
	const layersFrom = (el: Element | null): Layer[] => {
		if (!el) return [];
		const chain = ancestors(el);
		const box = el.getBoundingClientRect();
		const x = box.left + box.width / 2;
		const y = box.top + box.height / 2;
		for (const picture of document.querySelectorAll("img, video, canvas, picture")) {
			if (el.contains(picture) || !visible(picture)) continue;
			const p = picture.getBoundingClientRect();
			if (x < p.left || x > p.right || y < p.top || y > p.bottom) continue;
			const below: Layer[] = [];
			for (const at of chain) {
				if (at.contains(picture)) return [...below, { color: [0, 0, 0, 0], image: true }];
				below.push(layer(at));
				if (below.at(-1)?.color[3] === 1) break;
			}
		}
		return chain.map(layer);
	};

	const opacity = (el: Element): number =>
		ancestors(el).reduce((product, at) => product * Number(getComputedStyle(at).opacity), 1);

	const isDisabled = (el: Element): boolean =>
		!!el.closest(':disabled, [aria-disabled="true"], fieldset[disabled]');

	const INTERACTIVE =
		'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"])';
	const FIELDS =
		'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]), select, textarea';

	const labelsOf = (el: Element): Element[] => [...((el as HTMLInputElement).labels ?? [])];

	const textOf = (ids: string) =>
		ids
			.split(/\s+/)
			.map((id) => document.getElementById(id)?.textContent ?? "")
			.join(" ")
			.trim();

	// Close to the accessible name computation, for the sources that matter here.
	const named = (el: Element): boolean => {
		if (textOf(el.getAttribute("aria-labelledby") ?? "")) return true;
		if (el.getAttribute("aria-label")?.trim() || el.getAttribute("title")?.trim()) return true;
		if (labelsOf(el).some((l) => l.textContent?.trim())) return true;
		if (el instanceof HTMLInputElement) {
			if (el.type === "submit" || el.type === "reset") return true;
			if (el.type === "button") return !!el.value.trim();
			if (el.type === "image") return !!el.alt.trim();
			return false;
		}
		if (el.matches("select, textarea")) return false;
		if (el.textContent?.trim()) return true;
		return !!el.querySelector('img[alt]:not([alt=""]), svg title, [aria-label]');
	};

	const texts = (): RawText[] => {
		const found: RawText[] = [];
		const canvas = canvasColor();
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		const range = document.createRange();
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const text = node.textContent?.replace(/\s+/g, " ").trim();
			const el = node.parentElement;
			if (!text || !el || el.closest("script, style, noscript, option, svg")) continue;
			range.selectNodeContents(node);
			const box = range.getBoundingClientRect();
			if (box.width <= 1 || box.height <= 1 || !visible(el)) continue;
			const style = getComputedStyle(el);
			const [r, g, b, a] = rgba(style.color);
			const alpha = a * opacity(el);
			if (alpha === 0) continue;
			found.push({
				locator: locate(el),
				text: text.slice(0, 60),
				color: [r, g, b, Math.round(alpha * 1000) / 1000],
				layers: layersFrom(el),
				canvas,
				size: Number.parseFloat(style.fontSize),
				weight: Number(style.fontWeight),
				onControl: !!el.closest(
					'button, [role="button"], [role="status"], [role="alert"], [aria-selected="true"], [aria-current]:not([aria-current="false"])',
				),
				disabled: isDisabled(el),
			});
		}
		return found;
	};

	// Colours of box shadows that draw a solid ring, widest first.
	const rings = (shadow: string): Rgba[] => {
		if (shadow === "none") return [];
		return shadow
			.split(/,(?![^(]*\))/)
			.map((part) => {
				const color = part.match(/[a-z-]+\([^)]*\)|#[0-9a-f]+/i)?.[0] ?? "";
				const lengths = part.replace(color, "").match(/-?[\d.]+px/g) ?? [];
				return { color: rgba(color), spread: Number.parseFloat(lengths[3] ?? "0") };
			})
			.filter((ring) => ring.spread > 0 && ring.color[3] > 0)
			.sort((a, b) => b.spread - a.spread)
			.map((ring) => ring.color);
	};

	const borders = (style: CSSStyleDeclaration): Rgba[] =>
		(["Top", "Right", "Bottom", "Left"] as const)
			.filter(
				(side) =>
					Number.parseFloat(style[`border${side}Width`]) > 0 &&
					style[`border${side}Style`] !== "none",
			)
			.map((side) => rgba(style[`border${side}Color`]))
			.filter((color) => color[3] > 0);

	const controls = (): RawControl[] => {
		const canvas = canvasColor();
		const found: RawControl[] = [];
		const all = document.querySelectorAll(
			`${FIELDS}, button, input[type="button"], input[type="submit"], input[type="reset"], [role="switch"], [role="checkbox"]`,
		);
		for (const el of all) {
			if (!visible(el)) continue;
			const type = el instanceof HTMLInputElement ? el.type : "";
			const role = el.getAttribute("role");
			if (type === "range" || type === "color" || type === "file" || type === "image") continue;
			const kind: RawControl["kind"] =
				role === "switch"
					? "switch"
					: type === "checkbox" || role === "checkbox"
						? "checkbox"
						: type === "radio"
							? "radio"
							: el.matches("select")
								? "select"
								: el.matches('button, [type="button"], [type="submit"], [type="reset"]')
									? "button"
									: "input";
			const style = getComputedStyle(el);
			const edges = [...borders(style), ...rings(style.boxShadow)];
			// A button without a border is a filled or a text button: its label is what shows it.
			if (kind === "button" && !edges.length) continue;
			found.push({
				locator: locate(el),
				kind,
				native: (kind === "checkbox" || kind === "radio") && style.appearance !== "none" && !role,
				disabled: isDisabled(el),
				borders: edges,
				fill: rgba(style.backgroundColor),
				fillImage: style.backgroundImage !== "none" && kind !== "select",
				around: layersFrom(parent(el)),
				canvas,
			});
		}
		return found;
	};

	const targets = (): RawTarget[] => {
		const all = [...document.querySelectorAll(INTERACTIVE)].filter(visible);
		const boxes = all.map((el) => el.getBoundingClientRect());
		const small = (box: DOMRect) => box.width < 24 || box.height < 24;
		const found: RawTarget[] = [];
		for (const [i, el] of all.entries()) {
			const box = boxes[i];
			if (!box || !small(box) || isDisabled(el)) continue;
			const x = box.left + box.width / 2;
			const y = box.top + box.height / 2;
			// WCAG 2.5.8 spacing: a 24 px circle on this target meets no other target, nor the
			// circle of another small one.
			const crowded = boxes.some((other, j) => {
				const near = all[j];
				if (i === j || !near || el.contains(near) || near.contains(el)) return false;
				if (small(other)) {
					const dx = other.left + other.width / 2 - x;
					const dy = other.top + other.height / 2 - y;
					if (Math.hypot(dx, dy) < 24) return true;
				}
				const dx = Math.max(other.left - x, 0, x - other.right);
				const dy = Math.max(other.top - y, 0, y - other.bottom);
				return Math.hypot(dx, dy) < 12;
			});
			const inline =
				getComputedStyle(el).display === "inline" &&
				[...(el.parentElement?.childNodes ?? [])].some(
					(n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
				);
			const label = labelsOf(el).some((l) => !small(l.getBoundingClientRect()));
			found.push({
				locator: locate(el),
				width: Math.round(box.width * 10) / 10,
				height: Math.round(box.height * 10) / 10,
				exception: inline ? "inline" : label ? "label" : crowded ? null : "spacing",
			});
		}
		return found;
	};

	const overflow = (): RawOverflow[] => {
		const found: RawOverflow[] = [];
		const width = document.documentElement.clientWidth;
		const reported: Element[] = [];
		for (const el of document.body.querySelectorAll("*")) {
			if (reported.some((r) => r.contains(el)) || !visible(el)) continue;
			// Content of a box that scrolls sideways on purpose can be reached.
			const scrolls = ancestors(el)
				.slice(1)
				.some((a) => {
					const x = getComputedStyle(a).overflowX;
					return (x === "auto" || x === "scroll") && a !== document.documentElement;
				});
			if (scrolls) continue;
			const box = el.getBoundingClientRect();
			const inDialog = !!el.closest('dialog, [role="dialog"], [role="menu"]');
			const past = Math.max(box.right - width, -box.left);
			if (past > 1) {
				reported.push(el);
				found.push({ locator: locate(el), kind: "past-viewport", by: Math.round(past), inDialog });
				continue;
			}
			const style = getComputedStyle(el);
			const cut = el.scrollWidth - el.clientWidth;
			if (
				cut > 1 &&
				(style.overflowX === "hidden" || style.overflowX === "clip") &&
				style.textOverflow !== "ellipsis" &&
				el.textContent?.trim()
			) {
				found.push({ locator: locate(el), kind: "clipped", by: cut, inDialog });
			}
		}
		return found;
	};

	const collect = (): RawPage => {
		window.scrollTo(0, 0);
		const landmark: Record<string, string> = {
			HEADER: "banner",
			NAV: "navigation",
			MAIN: "main",
			ASIDE: "complementary",
			FOOTER: "contentinfo",
		};
		return {
			lang: document.documentElement.lang,
			title: document.title,
			clientWidth: document.documentElement.clientWidth,
			scrollWidth: document.documentElement.scrollWidth,
			headings: [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')]
				.filter(visible)
				.map((h) => ({
					level: Number(h.getAttribute("aria-level") ?? h.tagName.slice(1)) || 2,
					text: (h.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80),
				})),
			landmarks: [
				...document.querySelectorAll(
					'header, nav, main, aside, footer, [role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="search"], [role="region"]',
				),
			].map((el) => ({
				role: el.getAttribute("role") ?? landmark[el.tagName] ?? "",
				name: el.getAttribute("aria-label") ?? textOf(el.getAttribute("aria-labelledby") ?? ""),
			})),
			imagesWithoutAlt: [
				...document.querySelectorAll(
					'img:not([alt]):not([role="presentation"]):not([role="none"]):not([aria-hidden="true"])',
				),
			]
				.filter(visible)
				.filter((el) => !el.getAttribute("aria-label"))
				.map(locate),
			unnamed: [...document.querySelectorAll(INTERACTIVE)]
				.filter(visible)
				.filter((el) => !named(el))
				.map((el) => ({
					locator: locate(el),
					placeholderOnly: !!el.getAttribute("placeholder")?.trim(),
					field: el.matches(FIELDS),
				})),
			texts: texts(),
			controls: controls(),
			targets: targets(),
			overflow: overflow(),
		};
	};

	const look = (el: Element) => {
		const s = getComputedStyle(el);
		return {
			outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
			shadow: s.boxShadow,
			border: rgba(s.borderTopColor),
			borderWidth: s.borderTopWidth,
			fill: rgba(s.backgroundColor),
			other: `${s.textDecorationLine} ${s.color} ${s.borderBottomWidth}`,
		};
	};
	let before = new Map<Element, ReturnType<typeof look>>();
	let visited = new Set<Element>();

	const focusStart = () => {
		(document.activeElement as HTMLElement | null)?.blur();
		window.scrollTo(0, 0);
		visited = new Set();
		const all = [...document.querySelectorAll(INTERACTIVE)].filter(
			(el) =>
				el.checkVisibility({ visibilityProperty: true }) &&
				!el.matches(':disabled, [tabindex="-1"]') &&
				!el.closest("[inert]") &&
				// Options, tabs and menu items are usually reached with arrow keys.
				!el.matches('[role="option"], [role="menuitem"], [role="tab"], [role="radio"]'),
		);
		before = new Map(all.map((el) => [el, look(el)]));
		// A radio group is one tab stop.
		const groups = new Set<string>();
		const expected = all.filter((el) => {
			if (!(el instanceof HTMLInputElement) || el.type !== "radio" || !el.name) return true;
			if (groups.has(el.name)) return false;
			groups.add(el.name);
			return true;
		});
		return { expected: expected.length };
	};

	const roles: Record<string, string> = {
		HEADER: "banner",
		NAV: "navigation",
		ASIDE: "complementary",
		FOOTER: "contentinfo",
		DIALOG: "dialog",
	};

	// The positioned box the hit element belongs to, short of one that also holds `el`.
	const coverer = (hit: Element, el: Element): CoveredBy => {
		const holds = ancestors(el);
		const chain = ancestors(hit).filter((at) => !holds.includes(at));
		const at = (kinds: string[]) => chain.find((c) => kinds.includes(getComputedStyle(c).position));
		const cover = at(["fixed", "sticky"]) ?? at(["absolute"]) ?? hit;
		const button = 'button, [role="button"], input[type="button"], input[type="submit"]';
		return {
			locator: locate(cover),
			position: getComputedStyle(cover).position,
			role: cover.getAttribute("role") ?? roles[cover.tagName] ?? "",
			label: (
				cover.getAttribute("aria-label") ?? textOf(cover.getAttribute("aria-labelledby") ?? "")
			).slice(0, 60),
			dismissible: cover.matches(button) || !!cover.querySelector(button),
		};
	};

	// Hit-tests the centre and points inset from the corners and edges. An element, its
	// descendants, its ancestors and its labels never cover it: a rounded corner or a gap
	// between lines lets the point through to the parent.
	const coverage = (el: Element): RawCoverage => {
		const box = el.getBoundingClientRect();
		const inset = (size: number) => [size / 2, Math.min(2, size / 2), size - Math.min(2, size / 2)];
		const own = [el, ...labelsOf(el)];
		const found: RawCoverage = { points: 0, covered: 0, centre: false, by: null };
		for (const [i, dx] of inset(box.width).entries()) {
			for (const [j, dy] of inset(box.height).entries()) {
				const hit = document.elementFromPoint(box.left + dx, box.top + dy);
				// Outside the viewport.
				if (!hit) continue;
				found.points++;
				const chain = ancestors(hit);
				if (own.some((o) => chain.includes(o) || ancestors(o).includes(hit))) continue;
				found.covered++;
				const centre = i === 0 && j === 0;
				found.centre ||= centre;
				if (centre || !found.by) found.by = coverer(hit, el);
			}
		}
		return found;
	};

	let blurred: HTMLElement | null = null;
	const blur = () => {
		let el = document.activeElement;
		while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
		blurred = el as HTMLElement | null;
		blurred?.blur();
	};
	const refocus = () => blurred?.focus({ preventScroll: true });

	// Decoded from a blob, which a page's content security policy does not block.
	const pixels = async (png: string): Promise<ImageData> => {
		const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
		const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const draw = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
		draw.drawImage(bitmap, 0, 0);
		return draw.getImageData(0, 0, bitmap.width, bitmap.height);
	};

	const changes = async (before: string, after: string): Promise<PixelChange[]> => {
		const [was, now] = [await pixels(before), await pixels(after)];
		const found = new Map<string, PixelChange>();
		const at = (image: ImageData, i: number): Rgba => [
			image.data[i] ?? 0,
			image.data[i + 1] ?? 0,
			image.data[i + 2] ?? 0,
			1,
		];
		for (let i = 0; i < now.data.length; i += 4) {
			const [a, b] = [at(now, i), at(was, i)];
			if (Math.max(...[0, 1, 2].map((c) => Math.abs((a[c] ?? 0) - (b[c] ?? 0)))) <= 8) continue;
			const key = `${a}|${b}`;
			const change = found.get(key) ?? { after: a, before: b, count: 0 };
			change.count++;
			found.set(key, change);
		}
		return [...found.values()];
	};

	const focused = (): RawFocus | null => {
		let el = document.activeElement;
		while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
		if (!el || el === document.body || el === document.documentElement) return null;
		if (visited.has(el)) return null;
		visited.add(el);
		const box = el.getBoundingClientRect();
		const inView =
			box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
		const style = getComputedStyle(el);
		const now = look(el);
		const was = before.get(el);
		let indicator: RawFocus["indicator"] = "none";
		let color: Rgba | null = null;
		let previous: Rgba | null = null;
		const outlined =
			style.outlineStyle !== "none" &&
			(style.outlineStyle === "auto" || Number.parseFloat(style.outlineWidth) > 0) &&
			rgba(style.outlineColor)[3] > 0 &&
			now.outline !== was?.outline;
		const ring = was?.shadow === now.shadow ? undefined : rings(now.shadow)[0];
		if (outlined && style.outlineStyle === "auto") indicator = "default";
		else if (outlined) [indicator, color] = ["outline", rgba(style.outlineColor)];
		else if (ring) [indicator, color] = ["shadow", ring];
		else if (was && String(was.border) !== String(now.border) && now.borderWidth !== "0px") {
			[indicator, color, previous] = ["border", now.border, was.border];
		} else if (was && String(was.fill) !== String(now.fill)) {
			[indicator, color, previous] = ["fill", now.fill, was.fill];
		} else if (!was || was.shadow !== now.shadow || was.other !== now.other) indicator = "other";
		return {
			locator: locate(el),
			inView,
			box: { x: box.left, y: box.top, width: box.width, height: box.height },
			coverage: coverage(el),
			indicator,
			color,
			was: previous,
			offset: Number.parseFloat(style.outlineOffset) || 0,
			fill: now.fill,
			around: layersFrom(parent(el)),
			canvas: canvasColor(),
			field: el.matches('input, select, textarea, button, [role="button"]'),
		};
	};

	const running = () =>
		document
			.getAnimations()
			.filter(
				(a) =>
					(a.playState === "running" || a.pending) &&
					Number.isFinite(a.effect?.getComputedTiming().endTime as number),
			).length;

	// Sampled every frame, so that a short animation that has ended is still on record.
	const seen = new Map<Animation, RawAnimation>();
	const sample = () => {
		for (const animation of document.getAnimations()) {
			if (seen.has(animation)) continue;
			const effect = animation.effect as KeyframeEffect | null;
			const timing = effect?.getComputedTiming();
			const named = animation as Animation & {
				animationName?: string;
				transitionProperty?: string;
			};
			const iterations = timing?.iterations ?? 1;
			seen.set(animation, {
				name: named.animationName ?? named.transitionProperty ?? (animation.id || "script"),
				locator: effect?.target ? locate(effect.target) : "",
				durationMs: Number(timing?.duration) || 0,
				iterations: Number.isFinite(iterations) ? iterations : -1,
				properties: [
					...new Set(
						(effect?.getKeyframes() ?? []).flatMap((frame) =>
							Object.keys(frame).filter(
								(k) => !["offset", "computedOffset", "easing", "composite"].includes(k),
							),
						),
					),
				],
			});
		}
		requestAnimationFrame(sample);
	};
	requestAnimationFrame(sample);

	window.__uxe = {
		collect,
		focusStart,
		focused,
		blur,
		refocus,
		changes,
		running,
		animations: () => [...seen.values()],
	};
}
