/**
 * Static parts with no state, usable from server components. Pass the framework's link as
 * `linkComponent` (Next's `Link`) for client-side navigation.
 */
import type { ElementType, ReactNode } from "react";

/** The notice at the point of use, for example under AI output. The words are the app's. */
export function DisclosureNotice({
	children,
	link,
	className = "",
	linkComponent: Link = "a",
}: {
	children: ReactNode;
	link?: { href: string; label: string };
	className?: string;
	linkComponent?: ElementType;
}) {
	return (
		<p className={`legal-disclosure ${className}`}>
			{children}
			{link ? (
				<>
					{" "}
					<Link href={link.href}>{link.label}</Link>
				</>
			) : null}
		</p>
	);
}

export type LegalLink = {
	href: string;
	label: string;
	/** false leaves it out, for example the AI page while AI features are off. */
	when?: boolean;
};

export function LegalLinks({
	links,
	label,
	children,
	className = "",
	linkComponent: Link = "a",
}: {
	links: readonly LegalLink[];
	/** Accessible name of the navigation landmark. */
	label: string;
	/** Extra items, such as the company line or a cookie settings button. */
	children?: ReactNode;
	className?: string;
	linkComponent?: ElementType;
}) {
	return (
		<nav aria-label={label} className={`legal-links ${className}`}>
			{links
				.filter((link) => link.when !== false)
				.map((link) => (
					<Link key={link.href} href={link.href}>
						{link.label}
					</Link>
				))}
			{children}
		</nav>
	);
}

/** The frame around one legal page: a way back, and readable prose. */
export function LegalPage({
	children,
	back,
	className = "",
	linkComponent: Link = "a",
}: {
	children: ReactNode;
	back?: { href: string; label: string };
	className?: string;
	linkComponent?: ElementType;
}) {
	return (
		<div className={`legal-page ${className}`}>
			{back ? (
				<Link href={back.href} className="legal-back">
					{back.label}
				</Link>
			) : null}
			<article className="legal-prose">{children}</article>
		</div>
	);
}
