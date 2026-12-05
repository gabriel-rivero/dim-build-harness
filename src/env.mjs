// Minimal .env loader, so BUNGIE_* and OPENROUTER_API_KEY survive a new shell.
// Exports: loadEnv.

import { existsSync, readFileSync } from "node:fs";

/** Copy KEY=value lines from `file` into process.env without overriding real env vars. */
export function loadEnv(file = ".env") {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const value = match[2].trim().replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}
