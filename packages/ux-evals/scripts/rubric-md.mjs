// Writes rubric.md, rubric.json and rubric-v0.md from the rubric data. Tests fail when they
// differ.
import { writeFileSync } from "node:fs";
import { renderRubric, renderRubricJson } from "../src/rubric.ts";
import { renderRubric as renderRubricV0 } from "../src/v0/rubric.ts";

const write = (name, content) => writeFileSync(new URL(`../${name}`, import.meta.url), content);
write("rubric.md", renderRubric());
write("rubric.json", renderRubricJson());
write("rubric-v0.md", renderRubricV0());
