import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { sharedWidgetStyles } from "../../scripts/chatgpt-map/shared-styles.mjs";

let pending: Promise<string> | undefined;
export function nightArchitectWidget(): Promise<string> {
  if (!pending) pending = loadWidget().catch((error) => { pending = undefined; throw error; });
  return pending;
}
async function loadWidget() {
  const [template, light, dark, materials] = await Promise.all([
    readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "scripts/chatgpt-map/widget.html"), "utf8"),
    readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "app/globals.css"), "utf8"),
    readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "app/theme.css"), "utf8"),
    readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "app/materials.css"), "utf8"),
  ]);
  return template.replace("/* PUBMAXX_SHARED_STYLES */", sharedWidgetStyles(light, dark, materials));
}
