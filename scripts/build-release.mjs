/**
 * Builds the app for ichinichi.app into `dist`, from where the host serves it.
 *
 * The settings are fixed here because the host's own variables may still name the project of
 * the previous app, and they win over any `.env`. In that project the new app would lock
 * people out of their earlier notes. All values are public: every build contains them.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const settings = {
  VITE_SUPABASE_URL: "https://lntpbixzyppzouzoskdb.supabase.co",
  VITE_SUPABASE_PUB_KEY: "sb_publishable_LfdDhYSYuGM3E9gBbXpbjw_WwEIw3HN",
  // The project of the previous app, which is only read.
  VITE_OLD_SUPABASE_URL: "https://qwoliodtvhxxyrhqysnd.supabase.co",
  VITE_OLD_SUPABASE_PUB_KEY:
    "sb_publishable_mHSyGhmj9L1ONVNJ7-VvgA_xuwLms4w",
};

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
Object.assign(process.env, settings);
const web = join(root, "apps/web");
await build({
  root: web,
  configFile: join(web, "vite.config.ts"),
  build: { outDir: dist, emptyOutDir: true },
});

const scripts = readdirSync(join(dist, "assets"))
  .filter((name) => name.endsWith(".js"))
  .map((name) => readFileSync(join(dist, "assets", name), "utf8"));
for (const [name, value] of Object.entries(settings)) {
  if (!scripts.some((script) => script.includes(value))) {
    console.error(`The build does not contain ${name}.`);
    process.exit(1);
  }
}
