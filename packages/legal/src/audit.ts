/**
 * Which third-party services does the app use that its privacy page does not name? It reads
 * package.json dependencies, env var names in `.env.example` and script hosts in the source.
 * A name check only: it cannot judge whether what the page says about a service is right.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export type Service = {
	name: string;
	/** Any of these in the privacy page's text counts as naming it. */
	mentions: readonly string[];
	/** Dependency names; a trailing `*` matches a prefix. */
	packages?: readonly string[];
	env?: readonly string[];
	hosts?: readonly string[];
};

export const SERVICES: readonly Service[] = [
	{
		name: "Stripe",
		mentions: ["stripe"],
		packages: ["stripe", "@stripe/*"],
		env: ["STRIPE_"],
		hosts: ["js.stripe.com"],
	},
	{ name: "Sentry", mentions: ["sentry"], packages: ["@sentry/*"], env: ["SENTRY_DSN"] },
	{
		name: "PostHog",
		mentions: ["posthog"],
		packages: ["posthog-js", "posthog-node", "posthog-react-native"],
		env: ["POSTHOG", "NEXT_PUBLIC_POSTHOG", "ANALYTICS_POSTHOG"],
		hosts: ["i.posthog.com"],
	},
	{
		name: "Google Analytics",
		mentions: ["google analytics", "google tag manager"],
		packages: ["@next/third-parties", "react-ga4"],
		env: ["NEXT_PUBLIC_GA_", "NEXT_PUBLIC_GTM_"],
		hosts: ["googletagmanager.com", "google-analytics.com"],
	},
	{
		name: "Vercel Analytics",
		mentions: ["vercel"],
		packages: ["@vercel/analytics", "@vercel/speed-insights"],
	},
	{
		name: "Plausible",
		mentions: ["plausible"],
		packages: ["next-plausible"],
		hosts: ["plausible.io"],
	},
	{ name: "Microsoft Clarity", mentions: ["clarity"], hosts: ["clarity.ms"] },
	{ name: "Hotjar", mentions: ["hotjar"], hosts: ["static.hotjar.com"] },
	{
		name: "Meta Pixel",
		mentions: ["meta pixel", "meta platforms", "facebook"],
		hosts: ["connect.facebook.net"],
	},
	{ name: "Mixpanel", mentions: ["mixpanel"], packages: ["mixpanel", "mixpanel-browser"] },
	{ name: "Segment", mentions: ["segment.com", "twilio segment"], packages: ["@segment/*"] },
	{ name: "Datadog", mentions: ["datadog"], packages: ["dd-trace", "@datadog/*"] },
	{ name: "Intercom", mentions: ["intercom"], packages: ["@intercom/*"] },
	{
		name: "Anthropic",
		mentions: ["anthropic", "claude"],
		packages: ["@anthropic-ai/*", "@ai-sdk/anthropic"],
		env: ["ANTHROPIC_"],
	},
	{
		name: "OpenAI",
		mentions: ["openai"],
		packages: ["openai", "@ai-sdk/openai"],
		env: ["OPENAI_"],
	},
	{
		name: "Google AI",
		mentions: ["gemini", "google"],
		packages: ["@ai-sdk/google", "@google/genai", "@google/generative-ai"],
		env: ["GEMINI_", "GOOGLE_GENERATIVE_AI"],
	},
	{ name: "Amazon Web Services", mentions: ["amazon", "aws"], packages: ["@aws-sdk/*"] },
	{ name: "Neon", mentions: ["neon"], packages: ["@neondatabase/*"] },
	{ name: "Supabase", mentions: ["supabase"], packages: ["@supabase/*"] },
	{ name: "Firebase", mentions: ["firebase", "google"], packages: ["firebase", "firebase-admin"] },
	{ name: "Upstash", mentions: ["upstash"], packages: ["@upstash/*"] },
	{ name: "Cloudinary", mentions: ["cloudinary"], packages: ["cloudinary"] },
	{ name: "Resend", mentions: ["resend"], packages: ["resend"], env: ["RESEND_"] },
	{ name: "SendGrid", mentions: ["sendgrid"], packages: ["@sendgrid/*"], env: ["SENDGRID_"] },
	{ name: "Postmark", mentions: ["postmark"], packages: ["postmark"], env: ["POSTMARK_"] },
	{ name: "Twilio", mentions: ["twilio"], packages: ["twilio"], env: ["TWILIO_"] },
	{ name: "Google sign-in", mentions: ["google"], env: ["GOOGLE_CLIENT_ID"] },
	{ name: "Apple sign-in", mentions: ["apple"], env: ["APPLE_CLIENT_ID"] },
	{ name: "Microsoft sign-in", mentions: ["microsoft"], env: ["MICROSOFT_CLIENT_ID"] },
	{
		name: "Cloudflare Turnstile",
		mentions: ["cloudflare", "turnstile"],
		env: ["TURNSTILE_", "NEXT_PUBLIC_TURNSTILE_"],
	},
];

const SKIP = new Set(["node_modules", "dist", "build", "out", "coverage", "e2e", "__tests__"]);

function walk(dir: string, depth = 0): string[] {
	if (depth > 8 || !existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name.startsWith(".") && entry.name !== ".env.example") return [];
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : walk(path, depth + 1);
		return entry.isFile() ? [path] : [];
	});
}

/** Comments and import lines must not count as the page naming a service. */
export function visibleText(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, " ")
		.replace(/(^|\s)\/\/.*$/gm, "$1")
		.replace(/^\s*import\s[^;]*;/gm, " ")
		.toLowerCase();
}

const PRIVACY_DEFAULTS = [
	"src/app/(legal)/privacy/page.tsx",
	"src/app/privacy/page.tsx",
	"app/(legal)/privacy/page.tsx",
	"app/privacy/page.tsx",
	"apps/web/app/privacy/page.tsx",
	"src/content/legal/privacy.tsx",
	"src/content/legal/processors.ts",
	"src/content/legal/subprocessors.ts",
];

function privacyFiles(root: string): string[] {
	const files = PRIVACY_DEFAULTS.filter((file) => existsSync(join(root, file)));
	// A page that prints `legalConfig.aiSubprocessors` names what the config lists.
	const usesConfig = files.some((file) =>
		readFileSync(join(root, file), "utf8").includes("aiSubprocessors"),
	);
	const config = "src/content/legal/config.ts";
	if (usesConfig && existsSync(join(root, config))) files.push(config);
	return files;
}

export type AuditOptions = {
	root?: string;
	/** Files that make up the privacy page. Defaults to the usual locations. */
	privacy?: readonly string[];
	/** Service names to leave out, for a dependency that sends nothing. */
	ignore?: readonly string[];
	services?: readonly Service[];
};

export type Finding = { service: string; evidence: string[]; mentioned: boolean };

export function auditThirdParties(options: AuditOptions = {}): {
	privacy: string[];
	findings: Finding[];
	missing: Finding[];
} {
	const root = options.root ?? process.cwd();
	const privacy = options.privacy?.length ? [...options.privacy] : privacyFiles(root);
	if (!privacy.length) {
		throw new Error("No privacy page found. Name its files with --privacy.");
	}
	const text = privacy
		.map((file) => visibleText(readFileSync(join(root, file), "utf8")))
		.join("\n");
	const services = options.services ?? SERVICES;
	const evidence = new Map<string, Set<string>>();
	const add = (service: Service, what: string) => {
		const set = evidence.get(service.name) ?? new Set<string>();
		evidence.set(service.name, set.add(what));
	};

	for (const path of walk(root)) {
		const file = relative(root, path);
		const name = file.split("/").pop() ?? "";
		if (name === "package.json") {
			const manifest = JSON.parse(readFileSync(path, "utf8")) as Record<string, object>;
			const names = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies });
			for (const service of services) {
				for (const pattern of service.packages ?? []) {
					const hit = names.find((dependency) =>
						pattern.endsWith("*")
							? dependency.startsWith(pattern.slice(0, -1))
							: dependency === pattern,
					);
					if (hit) add(service, `${file}: ${hit}`);
				}
			}
		} else if (name === ".env.example") {
			for (const line of readFileSync(path, "utf8").split("\n")) {
				const key = /^\s*([A-Z0-9_]+)=/.exec(line)?.[1];
				if (!key) continue;
				for (const service of services) {
					if (service.env?.some((prefix) => key.startsWith(prefix)))
						add(service, `${file}: ${key}`);
				}
			}
		} else if (
			/\.(ts|tsx|js|jsx|html)$/.test(name) &&
			!/\.(test|spec)\./.test(name) &&
			!privacy.includes(file) &&
			statSync(path).size < 500_000
		) {
			const source = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
			for (const service of services) {
				const host = service.hosts?.find((candidate) => source.includes(candidate));
				if (host) add(service, `${file}: ${host}`);
			}
		}
	}

	const ignore = new Set(options.ignore ?? []);
	const findings = services
		.filter((service) => evidence.has(service.name) && !ignore.has(service.name))
		.map((service) => ({
			service: service.name,
			evidence: [...(evidence.get(service.name) ?? [])].slice(0, 5),
			mentioned: service.mentions.some((word) =>
				new RegExp(`(^|[^a-z])${word.replaceAll(".", "\\.")}($|[^a-z])`).test(text),
			),
		}));
	return { privacy, findings, missing: findings.filter((finding) => !finding.mentioned) };
}
