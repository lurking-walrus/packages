#!/usr/bin/env node
import { checkBoundaries } from "./lib/boundaries.mjs";

const problems = checkBoundaries(process.cwd());
for (const problem of problems) console.error(`::error::${problem}`);
console.log(problems.length ? `${problems.length} boundary problem(s).` : "Boundaries hold.");
process.exit(problems.length ? 1 : 0);
