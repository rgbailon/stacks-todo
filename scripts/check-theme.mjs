/**
 * Regression check for the theme store (src/lib/theme.ts).
 *
 * The crash that blanked the app: getSnapshot() returned a fresh object
 * every call, so useSyncExternalStore saw a "change" on every comparison
 * and React re-rendered until it died. Snapshots must be reference-stable.
 *
 * Run: npm run check:theme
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

async function main() {
  const dir = await mkdtemp(join(tmpdir(), "stacks-theme-check-"));
  try {
    const result = await build({
      entryPoints: [join(process.cwd(), "src/lib/theme.ts")],
      bundle: true,
      format: "esm",
      write: false,
      logLevel: "silent",
    });
    const bundlePath = join(dir, "theme.bundle.mjs");
    await writeFile(bundlePath, result.outputFiles[0].text);
    const { ThemeStore } = await import(pathToFileURL(bundlePath).href);

    console.log("Snapshot stability (the blank-screen regression):");
    const store = new ThemeStore();
    const first = store.getSnapshot();
    const second = store.getSnapshot();
    assert(first === second, "consecutive getSnapshot() calls return the SAME reference");
    assert(first.mode === "system" || first.mode === "light" || first.mode === "dark", "snapshot has a valid mode");

    let notified = 0;
    const off = store.subscribe(() => {
      notified += 1;
    });
    store.set("dark");
    const afterSet = store.getSnapshot();
    assert(afterSet !== first, "set() produces a NEW snapshot reference");
    assert(afterSet.resolved === "dark", "set('dark') resolves to dark");
    assert(store.getSnapshot() === afterSet, "snapshot stable after the change");
    assert(notified === 1, "subscriber notified once per set()");

    store.cycle();
    assert(store.getSnapshot().mode === "system", "cycle() moves dark → system (system→light→dark→system)");
    assert(store.getSnapshot() !== afterSet, "cycle() produces a new snapshot");

    store.set("system");
    assert(store.getSnapshot().mode === "system", "set('system') accepted");
    // Three mutations so far: set('dark'), cycle(), set('system').
    assert(notified === 3, `subscriber saw all three changes (got ${notified})`);
    off();
    store.set("light");
    assert(notified === 3, "unsubscribed listener no longer fires");

    const stable = store.getSnapshot();
    store.getSnapshot();
    store.getSnapshot();
    assert(store.getSnapshot() === stable, "repeated reads keep one reference (loop-safe)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  if (failures.length) {
    console.log(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log("\nAll theme checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
