import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { toCssVariables } from "../src/css.ts";
import { tokens } from "../tokens.ts";

const target = fileURLToPath(new URL("../src/tokens.css", import.meta.url));
writeFileSync(target, toCssVariables(tokens));
console.log(`wrote ${target}`);
