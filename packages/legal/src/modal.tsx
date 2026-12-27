import { type ReactNode, useEffect, useRef } from "react";

/**
 * The browser's own modal dialog: it traps focus, makes the page behind it inert and returns
 * focus when it closes. Without `onCancel` it can only be answered, not dismissed.
 */
export function Modal({
	open,
	onCancel,
	labelledBy,
	describedBy,
	children,
}: {
	open: boolean;
	onCancel?: (() => void) | undefined;
	labelledBy: string;
	describedBy?: string | undefined;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
			dialog.querySelector<HTMLElement>("[data-legal-autofocus]")?.focus();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}, [open]);

	return (
		<dialog
			ref={ref}
			className="legal-dialog"
			aria-labelledby={labelledBy}
			aria-describedby={describedBy}
			onCancel={(event) => {
				event.preventDefault();
				onCancel?.();
			}}
			// Browsers close a dialog on a second Escape whatever `cancel` does.
			onClose={() => {
				if (open && ref.current && !ref.current.open) {
					if (onCancel) onCancel();
					else ref.current.showModal();
				}
			}}
		>
			{open ? children : null}
		</dialog>
	);
}
