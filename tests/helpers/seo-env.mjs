// À importer EN PREMIER par tests/seo.test.mjs : fixe DATA_DIR avant que lib/config.mjs ne soit chargé (sinon la base de test irait dans data/ du projet).
import { mkdtempSync, mkdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
export const BASE = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-seo-")));
mkdirSync(join(BASE, "data"), { recursive: true });
process.env.DATA_DIR = join(BASE, "data");
