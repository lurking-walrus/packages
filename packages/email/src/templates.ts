/**
 * One base layout with the app's name, colours and footer passed in. A message is a list of
 * blocks; the HTML and the plain text are both built from them, so they can't drift apart.
 * Every string in a block is escaped, so text a person typed can't become markup.
 */
import { EmailInputError } from "./errors";

export type Brand = {
	/** The app's name, shown at the top of each message. */
	name: string;
	/** Link and button colour, as `#rrggbb`. */
	color?: string;
	/** Text colour on a button. */
	buttonTextColor?: string;
	/** Lines under every message: who sent it and, for marketing mail, a postal address. */
	footer?: string | string[];
};

export type EmailBlock =
	| { type: "heading"; text: string }
	| { type: "paragraph"; text: string }
	| { type: "button"; label: string; url: string }
	/** Text somebody else wrote, such as a support message. */
	| { type: "quote"; text: string };

export function escapeHtml(value: string): string {
	return value.replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
	);
}

function assertUrl(value: string): string {
	let protocol = "";
	try {
		protocol = new URL(value).protocol;
	} catch {
		// handled below
	}
	if (!["https:", "http:", "mailto:"].includes(protocol)) {
		throw new EmailInputError("A link must be an absolute http, https or mailto URL.");
	}
	return value;
}

function color(value: string | undefined, fallback: string): string {
	if (value === undefined) return fallback;
	if (!/^#(?:[0-9a-fA-F]{3}){1,2}$/.test(value)) {
		throw new EmailInputError("A brand colour must be written as #rgb or #rrggbb.");
	}
	return value;
}

/** Escapes text, keeps its line breaks and turns bare http(s) URLs into links. */
function textToHtml(text: string, linkColor: string): string {
	return text
		.split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g)
		.map((part, i) =>
			i % 2
				? `<a href="${escapeHtml(part)}" style="color:${linkColor}">${escapeHtml(part)}</a>`
				: escapeHtml(part).replace(/\r?\n/g, "<br>"),
		)
		.join("");
}

export function renderEmail(input: { brand: Brand; blocks: EmailBlock[] }): {
	html: string;
	text: string;
} {
	const { brand, blocks } = input;
	const accent = color(brand.color, "#18181b");
	const onAccent = color(brand.buttonTextColor, "#ffffff");
	const footer = brand.footer === undefined ? [] : [brand.footer].flat();

	const html: string[] = [];
	const text: string[] = [];
	for (const block of blocks) {
		switch (block.type) {
			case "heading":
				html.push(`<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(block.text)}</h1>`);
				text.push(block.text);
				break;
			case "paragraph":
				html.push(`<p style="margin:0 0 16px">${textToHtml(block.text, accent)}</p>`);
				text.push(block.text);
				break;
			case "button": {
				const url = assertUrl(block.url);
				html.push(
					`<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:${accent};color:${onAccent};padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">${escapeHtml(block.label)}</a></p>`,
				);
				text.push(`${block.label}: ${url}`);
				break;
			}
			case "quote":
				html.push(
					`<blockquote style="margin:0 0 16px;padding-left:12px;border-left:3px solid #d4d4d8;white-space:pre-wrap">${escapeHtml(block.text)}</blockquote>`,
				);
				text.push(block.text.replace(/^/gm, "> "));
				break;
		}
	}
	const footerHtml = footer.length
		? `<p style="margin:32px 0 0;font-size:12px;color:#71717a">${footer.map(escapeHtml).join("<br>")}</p>`
		: "";
	return {
		html: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#18181b;background:#ffffff"><div style="max-width:560px;margin:0 auto;padding:24px"><p style="margin:0 0 24px;font-weight:600;color:${accent}">${escapeHtml(brand.name)}</p>${html.join("")}${footerHtml}</div></body></html>`,
		text: [...text, ...(footer.length ? ["—", footer.join("\n")] : [])].join("\n\n"),
	};
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

const NOT_TEXT = new Set(["head", "style", "script"]);
const ENDS_A_LINE = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "ul", "ol"]);

/**
 * The text between the tags, read in one pass so that removing one piece of markup can never
 * assemble another. The result is plain text, not safe HTML.
 */
function stripTags(html: string): string {
	let out = "";
	let skipping: string | undefined;
	let link: { href: string; start: number } | undefined;
	let at = 0;
	while (at < html.length) {
		const open = html.indexOf("<", at);
		if (!skipping) out += html.slice(at, open === -1 ? html.length : open);
		if (open === -1) break;
		if (html.startsWith("<!--", open)) {
			const end = html.indexOf("-->", open + 4);
			at = end === -1 ? html.length : end + 3;
			continue;
		}
		const close = html.indexOf(">", open + 1);
		if (close === -1 || !/[a-z/!?]/i.test(html.charAt(open + 1))) {
			// Kept only where it cannot begin a tag, as in "a < b" or "<3".
			if (!skipping && /^[\s\d=]?$/.test(html.charAt(open + 1))) out += "<";
			at = open + 1;
			continue;
		}
		at = close + 1;
		const tag = html.slice(open + 1, close);
		const name = /^\/?([a-z][a-z0-9]*)/i.exec(tag)?.[1]?.toLowerCase() ?? "";
		const closing = tag.startsWith("/");
		if (skipping) {
			if (closing && name === skipping) skipping = undefined;
		} else if (!closing && NOT_TEXT.has(name)) {
			skipping = name;
		} else if (name === "a" && !closing) {
			const href = /\bhref\s*=\s*(["'])(.*?)\1/i.exec(tag)?.[2];
			link = href === undefined ? undefined : { href, start: out.length };
		} else if (name === "a" && link) {
			const label = out.slice(link.start).trim();
			const shown = label && label !== link.href ? `${label} (${link.href})` : link.href;
			out = out.slice(0, link.start) + shown;
			link = undefined;
		} else if (name === "li" && !closing) {
			out += "\n- ";
		} else if (name === "br" || (closing && (ENDS_A_LINE.has(name) || name === "blockquote"))) {
			out += "\n";
		}
	}
	return out;
}

/** A readable plain-text part for HTML an app built itself. */
export function htmlToText(html: string): string {
	return stripTags(html)
		.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (entity, name: string) => {
			if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? entity;
			const code =
				name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
			return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
		})
		.replace(/[ \t]+/g, " ")
		.replace(/ ?\n ?/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
