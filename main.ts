// Emberdeep Maze — the hand-in program (Node 22, standard library only).
//
// The game itself is the game/ folder beside this file: plain static files
// a desktop browser loads offline (game/index.html plus its ES modules, no
// library, no network request). This program hands it in: it copies game/
// and screenshots/ to /output and writes /output/dossier.json, the summary
// the judge reads, using the vendored make.fun library.
//
// Play it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  console.log(
    `Emberdeep Maze: game/ and screenshots/ copied to ${out}, ` +
      `dossier.json written (${dossier.length} bytes)`,
  );
} catch (err) {
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}
