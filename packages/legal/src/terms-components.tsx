import { Button } from "@kornorg/design-system";
import { type ElementType, type ReactNode, useCallback, useId, useState } from "react";
import { Modal } from "./modal";

export type TermsDialogText = {
	title: string;
	/** What the person reads before agreeing; the app's words. */
	body?: ReactNode;
	agree: string;
	/** Label while the answer is being saved. Defaults to `agree`. */
	busy?: string;
	/** Needed when the dialog can be cancelled. */
	cancel?: string;
};

export type TermsDialogProps = {
	open: boolean;
	text: TermsDialogText;
	/** The documents being agreed to. They open in a new tab, so the dialog stays. */
	documents: readonly { href: string; label: string }[];
	onAgree: () => void;
	/** Leave out when the dialog must be answered (the prompt after the terms change). */
	onCancel?: (() => void) | undefined;
	busy?: boolean;
	error?: ReactNode;
	/** For example a sign-out button, so a person who does not agree has a way out. */
	children?: ReactNode;
	linkComponent?: ElementType;
};

export function TermsDialog({
	open,
	text,
	documents,
	onAgree,
	onCancel,
	busy = false,
	error,
	children,
	linkComponent: Link = "a",
}: TermsDialogProps) {
	const id = useId();
	return (
		<Modal
			open={open}
			onCancel={onCancel}
			labelledBy={`${id}-title`}
			describedBy={text.body ? `${id}-body` : undefined}
		>
			<h2 id={`${id}-title`} className="legal-dialog-title">
				{text.title}
			</h2>
			{text.body ? (
				<div id={`${id}-body`} className="legal-muted">
					{text.body}
				</div>
			) : null}
			<ul className="legal-documents">
				{documents.map((document) => (
					<li key={document.href}>
						<Link href={document.href} target="_blank" rel="noopener">
							{document.label}
						</Link>
					</li>
				))}
			</ul>
			{error ? (
				<div role="alert" className="legal-error">
					{error}
				</div>
			) : null}
			{children}
			<div className="legal-actions legal-actions-end">
				{onCancel ? (
					<Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
						{text.cancel}
					</Button>
				) : null}
				<Button type="button" size="sm" onClick={onAgree} disabled={busy} data-legal-autofocus="">
					{busy ? (text.busy ?? text.agree) : text.agree}
				</Button>
			</div>
		</Modal>
	);
}

/**
 * Agreement before an account is created: `requireAgreement(proceed)` runs `proceed` at once
 * if the person already agreed on this page, and otherwise after they do. The server still
 * checks the version (`@kornorg/auth` refuses a sign-up without it).
 */
export function useTermsAgreement(
	props: Pick<TermsDialogProps, "text" | "documents" | "linkComponent">,
) {
	const [agreed, setAgreed] = useState(false);
	const [pending, setPending] = useState<(() => void) | null>(null);

	const requireAgreement = useCallback(
		(proceed: () => void) => {
			if (agreed) proceed();
			else setPending(() => proceed);
		},
		[agreed],
	);

	const dialog = (
		<TermsDialog
			{...props}
			open={pending !== null}
			onAgree={() => {
				setAgreed(true);
				setPending(null);
				pending?.();
			}}
			onCancel={() => setPending(null)}
		/>
	);

	return { agreed, requireAgreement, dialog };
}
