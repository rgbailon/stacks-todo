/**
 * Protocol check for the OpenCode provider (src/lib/ai/providers.ts)
 * against a mock server that mirrors the v2 API from the opencode repo
 * (packages/protocol): {data} envelopes, Model.Ref {providerID, id},
 * 204 wait, Basic auth, assistant `content` parts.
 *
 * This is what proves the client side of "pick another model" is correct:
 * the chosen model must reach `POST /api/session` as {providerID, id}, and
 * multi tool_calls in the reply must survive parsing. Live-server behaviour
 * (auth, providers) stays covered by check:opencode.
 *
 * Run: npm run check:opencode-mock
 */
import { createServer } from "node:http";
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REPLY = JSON.stringify({
  reply: "Created it.",
  tool_calls: [
    { name: "create_project", input: { title: "Mock project" } },
    { name: "create_task", input: { projectId: "p_mock", title: "First step" } },
  ],
});

const MODEL_ROWS = [
  {
    providerID: "anthropic",
    modelID: "claude-sonnet-4-5",
    id: "claude-sonnet-4-5",
    name: "Claude Sonnet 4.5",
    enabled: true,
    status: "active",
  },
  {
    providerID: "github-copilot",
    modelID: "gpt-4o",
    id: "gpt-4o",
    name: "GPT-4o",
    enabled: false,
    status: "deprecated",
  },
];

function startMockServer(state) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      const url = req.url ?? "";
      const json = (status, payload) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      const noContent = () => {
        res.writeHead(204);
        res.end();
      };

      state.auth = req.headers.authorization ?? null;

      if (req.method === "POST" && url === "/api/session") {
        state.sessionBody = body;
        return json(200, { data: { id: "ses_mock_1" } });
      }
      if (req.method === "POST" && /\/prompt$/.test(url)) {
        state.promptBody = body;
        const text = typeof body?.text === "string" ? body.text : "";
        state.failAuth = text.includes("__FAIL_AUTH__");
        state.failFree = text.includes("__FAIL_FREE__");
        return json(200, { data: { id: "msg_1" } });
      }
      if (req.method === "POST" && /\/wait$/.test(url)) return noContent();
      if (req.method === "GET" && /\/message$/.test(url)) {
        if (state.failAuth) {
          return json(200, {
            data: [{ type: "idle", outcome: "failed", error: { status: 401, message: "Unauthorized" } }],
          });
        }
        if (state.failFree) {
          return json(200, {
            data: [
              {
                type: "idle",
                outcome: "failed",
                error: {
                  type: "provider.free-limit",
                  status: 429,
                  retryAfterMs: 1297 * 60_000,
                  message: "Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.",
                },
              },
            ],
          });
        }
        return json(200, {
          data: [
            {
              type: "assistant",
              content: [{ type: "text", text: REPLY }],
            },
          ],
        });
      }
      if (req.method === "GET" && url.startsWith("/api/model")) {
        return json(200, { location: { directory: "/mock" }, data: MODEL_ROWS });
      }
      if (req.method === "DELETE" && /\/session\//.test(url)) {
        state.deleted = true;
        return noContent();
      }
      return json(404, { data: null });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function main() {
  const state = {};
  const server = await startMockServer(state);
  const port = server.address().port;
  const dir = await mkdtemp(join(tmpdir(), "stacks-oc-mock-"));
  try {
    const result = await build({
      entryPoints: [join(process.cwd(), "src/lib/ai/providers.ts")],
      bundle: true,
      format: "esm",
      write: false,
      logLevel: "silent",
      define: {
        "import.meta.env": JSON.stringify({
          OPENCODE_SERVER_URL: `http://127.0.0.1:${port}`,
          OPENCODE_PASSWORD: "s3cret",
          OPENCODE_MODEL: "anthropic/claude-sonnet-4-5",
        }),
      },
    });
    const bundlePath = join(dir, "providers.bundle.mjs");
    await writeFile(bundlePath, result.outputFiles[0].text);
    const { providersFromEnv } = await import(pathToFileURL(bundlePath).href);

    const providers = providersFromEnv();
    assert(providers.length === 1 && providers[0].id === "opencode", "opencode provider from env");
    const provider = providers[0];

    console.log("\nlistModels parses the v2 {location, data} envelope:");
    const models = await provider.listModels();
    assert(models.length === 2, `both rows parsed (got ${models.length})`);
    assert(models[0].id === "anthropic/claude-sonnet-4-5", "id composed as providerID/modelID");
    assert(models[0].enabled === true && models[1].enabled === false, "enabled flags preserved");
    assert(
      models.find((m) => m.id === "github-copilot/gpt-4o")?.modelID === "gpt-4o",
      "modelID kept separately for the session body",
    );

    console.log("\ncomplete() round-trip with an explicit model (the picker path):");
    const reply = await provider.complete({
      system: "You are Stacks.",
      turns: [{ role: "user", content: "Make a project" }],
      tools: [{ name: "create_project", description: "d", input_schema: { type: "object" } }],
      model: "github-copilot/gpt-4o",
    });
    assert(
      state.sessionBody?.model?.providerID === "github-copilot" &&
        state.sessionBody?.model?.id === "gpt-4o",
      `session body carries {providerID, id} (got ${JSON.stringify(state.sessionBody?.model)})`,
    );
    assert(
      JSON.stringify(state.sessionBody?.permissions) ===
        JSON.stringify([{ action: "*", resource: "*", effect: "deny" }]),
      "server-side tools denied via permissions ruleset",
    );
    assert(state.auth === `Basic ${Buffer.from("opencode:s3cret").toString("base64")}`, "Basic auth header sent");
    assert(
      typeof state.promptBody?.text === "string" &&
        state.promptBody.text.includes("You are Stacks.") &&
        state.promptBody.text.includes("create_project"),
      "prompt carries system prompt and tool specs",
    );
    assert(reply.content === "Created it.", "reply text parsed");
    assert(reply.toolCalls.length === 2, `both tool_calls parsed (got ${reply.toolCalls.length})`);
    assert(reply.toolCalls[0].name === "create_project" && reply.toolCalls[1].name === "create_task", "tool names in order");
    assert(
      reply.toolCalls[1].input.projectId === "p_mock" && reply.toolCalls[1].input.title === "First step",
      "tool inputs survive parsing",
    );

    console.log("\nNo request model falls back to OPENCODE_MODEL:");
    state.sessionBody = null;
    await provider.complete({
      system: "s",
      turns: [{ role: "user", content: "hi" }],
      tools: [],
    });
    assert(
      state.sessionBody?.model?.providerID === "anthropic" &&
        state.sessionBody?.model?.id === "claude-sonnet-4-5",
      "env OPENCODE_MODEL used when the request has none",
    );

    console.log("\nAuth failures carry an actionable hint:");
    try {
      await provider.complete({
        system: "s",
        turns: [{ role: "user", content: "__FAIL_AUTH__" }],
        tools: [],
      });
      assert(false, "auth failure should reject");
    } catch (e) {
      assert(/opencode auth login/.test(e.message), `hint tells the user to sign in (got: ${e.message})`);
      assert(/\(401\)/.test(e.message), "status preserved in the message");
    }

    console.log("\nFree-limit failures explain the quota and the options:");
    try {
      await provider.complete({
        system: "s",
        turns: [{ role: "user", content: "__FAIL_FREE__" }],
        tools: [],
      });
      assert(false, "free-limit failure should reject");
    } catch (e) {
      assert(/free quota is used up/.test(e.message), `quota explained (got: ${e.message})`);
      assert(/opencode auth login/.test(e.message), "offers connecting a provider");
      assert(/provider chip to Anthropic/.test(e.message), "offers the app's Anthropic provider");
      assert(/Retry in about 22 h/.test(e.message), "reset time humanized to hours");
      assert(!/OPENCODE_MODEL/.test(e.message), "no misleading model advice for a quota error");
    }

    await sleep(80); // DELETE is fire-and-forget cleanup
    assert(state.deleted === true, "session cleaned up after the turn");
  } finally {
    await rm(dir, { recursive: true, force: true });
    server.close();
  }

  if (failures.length) {
    console.log(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log("\nAll OpenCode mock protocol checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
