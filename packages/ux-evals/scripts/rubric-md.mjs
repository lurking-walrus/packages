// Writes rubric.md from the rubric data. A test fails when the two differ.
import { writeFileSync } from "node:fs";
import { renderRubric } from "../src/rubric.ts";

writeFileSync(new URL("../rubric.md", import.meta.url), renderRubric());
