import { describe, expect, it } from "vitest";
import {
	blend,
	chromatic,
	contrast,
	effectiveBackground,
	hex,
	type Layer,
	type Rgba,
	textThreshold,
} from "./color";

const white: Rgba = [255, 255, 255, 1];
const black: Rgba = [0, 0, 0, 1];
const clear: Rgba = [0, 0, 0, 0];
const layer = (color: Rgba, image = false): Layer => ({ color, image });

describe("contrast", () => {
	it("gives the WCAG ratios", () => {
		expect(contrast(black, white)).toBe(21);
		expect(contrast(white, white)).toBe(1);
		expect(contrast([118, 118, 118, 1], white)).toBe(4.54);
		expect(contrast(white, [119, 119, 119, 1])).toBe(4.47);
	});

	it("knows large text", () => {
		expect(textThreshold(16, 400)).toBe(4.5);
		expect(textThreshold(24, 400)).toBe(3);
		expect(textThreshold(18.66, 700)).toBe(3);
		expect(textThreshold(18.66, 400)).toBe(4.5);
	});

	it("tells a coloured fill from a grey surface", () => {
		expect(chromatic([37, 99, 235, 1])).toBe(true);
		expect(chromatic([244, 244, 245, 1])).toBe(false);
		expect(chromatic(black)).toBe(false);
		expect(hex([37, 99, 235, 1])).toBe("#2563eb");
	});
});

describe("alpha blending and the effective background", () => {
	it("mixes by alpha", () => {
		expect(blend([0, 0, 0, 0.5], white)).toEqual([128, 128, 128, 1]);
		expect(blend([255, 0, 0, 0], white)).toEqual(white);
	});

	it("skips clear layers and stops at the first opaque one", () => {
		const layers = [layer(clear), layer([10, 20, 30, 1]), layer(white)];
		expect(effectiveBackground(layers, white)).toEqual({ color: [10, 20, 30, 1] });
	});

	it("blends translucent layers, outermost first, onto the canvas", () => {
		const layers = [layer([0, 0, 0, 0.5]), layer([255, 0, 0, 0.5])];
		expect(effectiveBackground(layers, white)).toEqual({ color: [128, 64, 64, 1] });
		expect(effectiveBackground([], black)).toEqual({ color: black });
	});

	it("is unknown over an image, unless an opaque layer covers it", () => {
		expect(effectiveBackground([layer(clear), layer(white, true)], white)).toHaveProperty(
			"unknown",
		);
		expect(effectiveBackground([layer(white), layer(clear, true)], white)).toEqual({
			color: white,
		});
	});
});
