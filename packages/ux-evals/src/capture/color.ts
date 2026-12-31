// Contrast maths (WCAG 2.2), alpha blending and the effective background. Pure functions: the
// page reports raw colours, and the ratios are computed here.

/** sRGB 0 to 255, alpha 0 to 1. */
export type Rgba = readonly [r: number, g: number, b: number, a: number];

/** What one element paints behind its content. */
export interface Layer {
	color: Rgba;
	/** True for a background image or gradient, or a picture behind the element. */
	image: boolean;
}

export type Background = { color: Rgba } | { unknown: string };

/** `top` painted over an opaque `bottom`. */
export function blend(top: Rgba, bottom: Rgba): Rgba {
	const mix = (i: 0 | 1 | 2) => Math.round(top[i] * top[3] + bottom[i] * (1 - top[3]));
	return [mix(0), mix(1), mix(2), 1];
}

/**
 * The colour behind an element. `layers` runs from the element itself outward to the root;
 * `canvas` is what the browser paints under the page. An image or gradient that no opaque
 * layer covers makes the answer unknown.
 */
export function effectiveBackground(layers: readonly Layer[], canvas: Rgba): Background {
	const painted: Rgba[] = [];
	for (const layer of layers) {
		if (layer.image) return { unknown: "over an image or gradient" };
		if (layer.color[3] === 0) continue;
		painted.push(layer.color);
		if (layer.color[3] === 1) break;
	}
	return { color: painted.reduceRight<Rgba>((below, color) => blend(color, below), canvas) };
}

export function luminance([r, g, b]: Rgba): number {
	const linear = (value: number) => {
		const c = value / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Between two opaque colours, 1 to 21, cut to two decimals so it never rounds up to a pass. */
export function contrast(a: Rgba, b: Rgba): number {
	const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return Math.floor(((high + 0.05) / (low + 0.05)) * 100) / 100;
}

/** 3 for large text (24 px, or 18.66 px bold), else 4.5. */
export function textThreshold(sizePx: number, weight: number): 3 | 4.5 {
	return sizePx >= 24 || (sizePx >= 18.66 && weight >= 700) ? 3 : 4.5;
}

/** A fill with a colour of its own, as against a grey or white surface. */
export function chromatic([r, g, b]: Rgba): boolean {
	const max = Math.max(r, g, b);
	return max > 0 && (max - Math.min(r, g, b)) / max > 0.2 && max - Math.min(r, g, b) > 30;
}

export const hex = ([r, g, b]: Rgba): string =>
	`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
