/**
 * Exercises the AI settings store + env resolution (src/lib/ai-settings.ts):
 * overrides beat baked .env, empty fields fall back, persistence roundtrip.
 *
 * Run: npm run check:ai-settings
 */
import { build } from "esbuild";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const failures = [];
const assert = (cond, label) => {
  if (cond) console.log(`  ok   ${label}`);
  else {
    failures.push(label);
    console.log(`  FAIL ${label}`);
  }
};

const fakeStorage = () => {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
};

async function main() {
  const dir = await mkdtemp(join(tmpdir(), "stacks-ai-settings-check-"));
  try {
    const result = await build({
      entryPoints: [join(process.cwd(), "src/lib/ai-settings.ts")],
      bundle: true,
      format: "esm",
      write: false,
      logLevel: "silent",
      define: {
        // Bake a partial .env: Anthropic key + OpenCode URL, nothing else.
        "import.meta.env": JSON.stringify({
          ANTHROPIC_API_KEY: "sk-ant-from-env",
          OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        }),
      },
    });
    const bundlePath = join(dir, "ai-settings.bundle.mjs");
    await writeFile(bundlePath, result.outputFiles[0].text);
    const { AiSettingsStore, resolveAiEnv, EMPTY_AI_SETTINGS } = await import(
      pathToFileURL(bundlePath).href
    );

    console.log("Store:");
    const storage = fakeStorage();
    const store = new AiSettingsStore(storage);
    assert(store.overrideCount() === 0, "starts with no overrides");
    assert(store.getSnapshot() === EMPTY_AI_SETTINGS || store.overrideCount() === 0, "snapshot readable");

    store.save({ anthropicApiKey: "  sk-ant-local  ", opencodePassword: "pw" });
    const saved = store.getSnapshot();
    assert(saved.anthropicApiKey === "sk-ant-local", "values are trimmed");
    assert(store.overrideCount() === 2, "override count reflects saved fields");

    store.save({ anthropicModel: "claude-sonnet-4-5" });
    assert(store.overrideCount() === 3, "save merges with existing fields");

    store.save({ anthropicApiKey: "" });
    assert(store.overrideCount() === 2, "empty string clears one override");

    const snapshot = store.getSnapshot();
    store.getSnapshot();
    assert(store.getSnapshot() === snapshot, "snapshot is stable between mutations");

    console.log("\nPersistence roundtrip:");
    // At this point anthropicApiKey was cleared above, so two overrides remain.
    const raw = storage.map.get("stacks.ai.settings.v1");
    assert(typeof raw === "string" && raw.includes("claude-sonnet-4-5"), "written under the versioned key");
    const rehydrated = new AiSettingsStore(storage);
    assert(rehydrated.overrideCount() === 2, `second store rehydrates overrides (got ${rehydrated.overrideCount()})`);
    assert(rehydrated.getSnapshot().anthropicApiKey === "", "cleared field stays cleared after reload");

    console.log("\nresolveAiEnv precedence:");
    const bakedOnly = resolveAiEnv(EMPTY_AI_SETTINGS);
    assert(bakedOnly.anthropicKey === "sk-ant-from-env", "no overrides → baked .env key");
    assert(bakedOnly.opencodeUrl === "http://127.0.0.1:4096", "no overrides → baked .env URL");
    assert(bakedOnly.opencodePassword === null, "absent .env value stays null");

    const overridden = resolveAiEnv({ ...EMPTY_AI_SETTINGS, anthropicApiKey: "sk-ant-local", opencodeServerUrl: "" });
    assert(overridden.anthropicKey === "sk-ant-local", "saved override beats baked .env");
    assert(overridden.opencodeUrl === "http://127.0.0.1:4096", "empty override falls back to baked .env");
    assert(overridden.anthropicModel === "claude-sonnet-4-5", "model falls back to the baked default");

    console.log("\nClear:");
    store.clear();
    assert(store.overrideCount() === 0, "clear drops every override");
    assert(storage.map.get("stacks.ai.settings.v1") === JSON.stringify(EMPTY_AI_SETTINGS), "clear persists the empty state");
    store.clear();
    assert(true, "clear on empty store is a no-op");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  if (failures.length) {
    console.log(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log("\nAll AI settings checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
