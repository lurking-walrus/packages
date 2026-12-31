// Version 1 is the default. Version 0 is kept under names ending in V0.

export {
	computeVerdict,
	type FoundProblem,
	MAX_FIX_ROUNDS,
	type ProblemCode,
	type ResultProblem,
	type Review,
	UNKNOWN_SHARE_LIMIT,
	validateResult,
} from "./check";
export {
	type EvidenceManifest,
	type ManifestReport,
	type MissingItem,
	manifestFiles,
	optionalStates,
	type Screen,
	type Shot,
	type State,
	themes,
	validateManifest,
	widths,
} from "./manifest";
export { type JudgePrompt, judgePrompt, type PromptInput } from "./prompt";
export {
	type Criterion,
	criterion,
	criterionIds,
	type EvidenceKey,
	renderRubric,
	renderRubricJson,
	rubric,
	rubricData,
	rubricVersion,
	type Severity,
	sections,
	severities,
	severityDefinitions,
} from "./rubric";
export {
	type Change,
	type CriterionResult,
	changes,
	type Evidence,
	type JudgeResult,
	type Problem,
	resultSchema,
	type UncoveredProblem,
	type Verdict,
	verdicts,
} from "./schema";
export {
	checkResult as checkResultV0,
	type Problem as ProblemV0,
	type ProblemCode as ProblemCodeV0,
} from "./v0/check";
export type { EvidenceBundle as EvidenceBundleV0, Theme, Viewport } from "./v0/evidence";
export {
	type JudgePrompt as JudgePromptV0,
	journeyPrompt as journeyPromptV0,
	judgePrompt as judgePromptV0,
	type PromptEvidence as PromptEvidenceV0,
	type PromptImage as PromptImageV0,
} from "./v0/prompt";
export {
	type Criterion as CriterionV0,
	type CriterionId as CriterionIdV0,
	criterion as criterionV0,
	type EvidenceKind as EvidenceKindV0,
	isBlocking as isBlockingV0,
	type JudgeCriterionId as JudgeCriterionIdV0,
	journeyCriteria as journeyCriteriaV0,
	judgeCriteria as judgeCriteriaV0,
	renderRubric as renderRubricV0,
	rubric as rubricV0,
	rubricVersion as rubricVersionV0,
	type Severity as SeverityV0,
	screenCriteria as screenCriteriaV0,
	sections as sectionsV0,
} from "./v0/rubric";
export {
	type CriterionResult as CriterionResultV0,
	type JudgeResult as JudgeResultV0,
	type Location as LocationV0,
	resultSchema as resultSchemaV0,
	type Verdict as VerdictV0,
	verdicts as verdictsV0,
} from "./v0/schema";
export {
	AGREEMENT as AGREEMENT_V0,
	type Summary as SummaryV0,
	summarize as summarizeV0,
	VOTES as VOTES_V0,
} from "./v0/summarize";
