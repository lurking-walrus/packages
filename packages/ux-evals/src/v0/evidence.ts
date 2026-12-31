import type { JudgeCriterionId } from "./rubric";

export type Viewport = "phone" | "desktop" | (string & {});
export type Theme = "light" | "dark" | (string & {});

/** What `checkResult` needs to know about the evidence the judge was given. */
export interface EvidenceBundle {
	/** The route under review. The answer must name the same one. */
	route?: string;
	/** The criteria the judge was asked about. Defaults to `screenCriteria`. */
	criteria?: readonly JudgeCriterionId[];
	/** Criteria the evidence cannot show, such as C3 with no error state. A pass is rejected. */
	notCaptured?: readonly JudgeCriterionId[];
	/** The pictures shown. A location must point at one of them. */
	images?: readonly { number: number; state: string; viewport: Viewport; theme: Theme }[];
	/** The accessibility tree. Text quoted by a failure must be in it. */
	tree?: string;
}
