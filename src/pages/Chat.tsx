/**
 * Chat — the agentic sidekick. Pick a provider (Anthropic or a local
 * OpenCode server), ask for projects and tasks, watch the tool calls run.
 * Everything it creates lands in the same library the rest of the app reads.
 */
import { AlertCircle, Bookmark, Bot, RotateCcw, Send, Settings, Sparkles, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AiSettingsDialog } from "@/components/ai-settings";
import { PromptLibrary } from "@/components/prompt-library";
import { Button, Chip, EmptyState, Spinner, Textarea } from "@/components/ui";
import { runAgent, type AgentToolEvent } from "@/lib/ai/agent";
import { invoke } from "@tauri-apps/api/core";
import { providersFromEnv, type ChatProvider, type ChatTurn, type OpenCodeModel } from "@/lib/ai/providers";
import { aiSettings, resolveAiEnv } from "@/lib/ai-settings";
import { promptStore, SKILLS } from "@/lib/prompts";
import { cx } from "@/lib/utils";

type Entry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; name: string; ok: boolean; summary: string }
  | { kind: "error"; text: string };

const SUGGESTIONS = [
  "Plan a project: “Home lab refresh” with 5 tasks",
  "Create “Home lab refresh” with a parts checklist note",
  "What projects are on my shelf right now?",
  "Turn “learn watercolor” into a project with small steps",
];

const toolLabel = (name: string) => name.replace(/_/g, " ");

export default function ChatPage() {
  // Single source of runtime overrides: the Settings dialog and the
  // Connection panel both write the aiSettings store (which migrates the
  // legacy stacks.opencode.* keys on first load); resolveAiEnv layers the
  // overrides over the build-time .env — no restart needed.
  const savedSettings = useSyncExternalStore(aiSettings.subscribe, aiSettings.getSnapshot, aiSettings.getSnapshot);
  const env = useMemo(() => resolveAiEnv(savedSettings), [savedSettings]);
  const connUrl = savedSettings.opencodeServerUrl;
  const connPw = savedSettings.opencodePassword;
  const providers = useMemo(() => providersFromEnv(env), [env]);
  const [providerId, setProviderId] = useState(() => providers[0]?.id ?? "");
  const provider: ChatProvider | null = providers.find((p) => p.id === providerId) ?? providers[0] ?? null;

  const [models, setModels] = useState<OpenCodeModel[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try {
      return localStorage.getItem("stacks.chat.model") || "";
    } catch {
      return "";
    }
  });
  const [modelsLoading, setModelsLoading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(connUrl);
  const [draftPw, setDraftPw] = useState(connPw);
  const [serverRunning, setServerRunning] = useState(false);
  const [serverBusy, setServerBusy] = useState(false);
  const [autoStart, setAutoStart] = useState<boolean>(() => {
    try { return localStorage.getItem("stacks.opencode.autostart") === "1"; } catch { return false; }
  });

  const parsePort = (url: string): number => {
    try { const u = new URL(url); return Number(u.port) || 4096; } catch { return 4096; }
  };

  const refreshStatus = async () => {
    try {
      const running = await invoke<boolean>("opencode_server_status");
      setServerRunning(running);
    } catch { /* not in tauri */ }
  };

  const startServer = async (url: string, pw: string) => {
    setServerBusy(true);
    try {
      await invoke<string>("start_opencode_server", { port: parsePort(url), password: pw });
      setServerRunning(true);
    } catch (e) {
      console.error(e);
    } finally {
      setServerBusy(false);
    }
  };

  const stopServer = async () => {
    setServerBusy(true);
    try {
      await invoke("stop_opencode_server");
      setServerRunning(false);
    } catch (e) {
      console.error(e);
    } finally {
      setServerBusy(false);
    }
  };

  useEffect(() => { void refreshStatus(); }, []);

  useEffect(() => {
    if (autoStart && connPw && !serverRunning) {
      void startServer(connUrl, connPw);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const turnsRef = useRef<ChatTurn[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const savedPrompts = useSyncExternalStore(promptStore.subscribe, promptStore.getSnapshot, promptStore.getSnapshot);
  const recentPrompts = useMemo(
    () => [...savedPrompts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4),
    [savedPrompts],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, busy]);

  // Load the OpenCode server's model list when connected.
  useEffect(() => {
    if (!provider || provider.id !== "opencode" || !provider.listModels) {
      setModels([]);
      return;
    }
    let cancelled = false;
    setModelsLoading(true);
    provider
      .listModels()
      .then((list) => {
        if (cancelled) return;
        const enabled = list.filter((m) => m.enabled);
        setModels(enabled);
        // Default to the env model or the first ENABLED model — and never keep
        // a stale/disabled selection: the <select> only renders enabled models,
        // so a disabled id in state would display one model while sending
        // another (and the server may reject it).
        setSelectedModel((prev) => {
          if (prev && enabled.some((m) => m.id === prev)) return prev;
          if (env.opencodeModel && enabled.some((m) => m.id === env.opencodeModel)) {
            return env.opencodeModel;
          }
          return enabled[0]?.id ?? "";
        });
      })
      .catch(() => {
        if (!cancelled) setModels([]);
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [provider, env.opencodeModel]);

  // Persist the chosen model.
  useEffect(() => {
    try {
      if (selectedModel) localStorage.setItem("stacks.chat.model", selectedModel);
      else localStorage.removeItem("stacks.chat.model");
    } catch {
      /* ignore */
    }
  }, [selectedModel]);

  /** Drop a saved prompt into the composer (appending to anything already there). */
  const insertPrompt = (body: string) => {
    setInput((prev) => (prev ? `${prev}\n\n${body}` : body));
    setTimeout(() => composerRef.current?.focus(), 0);
  };

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy || !provider) return;
    setInput("");
    setEntries((prev) => [...prev, { kind: "user", text }]);
    setBusy(true);
    try {
      const result = await runAgent({
        provider,
        history: turnsRef.current,
        userText: text,
        model: provider.id === "opencode" ? selectedModel || null : null,
        onTool: (event: AgentToolEvent) =>
          setEntries((prev) => [...prev, { kind: "tool", name: event.name, ok: event.ok, summary: event.summary }]),
      });
      // Commit partial progress too, so a retry never re-runs finished tools.
      turnsRef.current = result.turns;
      if (result.error) {
        setEntries((prev) => [...prev, { kind: "error", text: result.error! }]);
      } else if (result.reply) {
        setEntries((prev) => [...prev, { kind: "assistant", text: result.reply }]);
      }
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    if (busy) return;
    turnsRef.current = [];
    setEntries([]);
  };

  // ---------------------------------------------------------------- no provider
  if (providers.length === 0 || !provider) {
    return (
      <div className="animate-fade-up">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-semibold text-ink sm:text-4xl">Chat</h1>
            <p className="mt-1.5 text-sm text-ink-soft">
              An AI that can build your library — projects, tasks, and thinking out loud.
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setAiSettingsOpen(true)}>
            <Settings size={13} /> Settings
          </Button>
        </header>
        <div className="mt-8 rounded-2xl border border-line bg-card p-4 sm:p-6">
          <EmptyState
            icon={Bot}
            title="Connect an AI to start chatting"
            body="Stacks talks to either Anthropic directly or your local OpenCode server. Add credentials in Settings (applies instantly) or in .env."
          >
            <div className="mt-4 grid w-full max-w-3xl gap-3 text-left sm:grid-cols-2">
              <SetupCard
                title="Anthropic"
                lines={["ANTHROPIC_API_KEY=sk-ant-…", "# optional: ANTHROPIC_MODEL=claude-sonnet-4-5"]}
                note="Create a key at console.anthropic.com, then paste it in Settings (or .env + restart)."
              />
              <SetupCard
                title="OpenCode (local)"
                lines={[
                  "# 1. start the server (same password both sides):",
                  "OPENCODE_PASSWORD=your-secret opencode serve --port 4096 --cors tauri://localhost --cors http://localhost:1420",
                  "# 2. point Stacks at it (.env) or use Settings:",
                  "OPENCODE_SERVER_URL=http://127.0.0.1:4096",
                  "OPENCODE_PASSWORD=your-secret",
                  "# optional model (provider/model):",
                  "OPENCODE_MODEL=provider/model",
                ]}
                note="The app sends OPENCODE_PASSWORD as HTTP Basic (user “opencode”). Put the URL + password in Settings (instant) or .env (restart); models come from whatever opencode has authenticated. Set OPENCODE_MODEL when the server default is not the one you want."
              />
            </div>
          </EmptyState>
        </div>
        <AiSettingsDialog open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
      </div>
    );
  }

  // ---------------------------------------------------------------- chat
  return (
    <div className="animate-fade-up">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink sm:text-4xl">Chat</h1>
          <p className="mt-1.5 text-sm text-ink-soft">
            Ask for projects, tasks, and notes — you&apos;ll see every tool call as it runs.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {providers.length > 1 &&
            providers.map((p) => (
              <Chip
                key={p.id}
                active={p.id === provider.id}
                title={`Uses ${p.hint}`}
                onClick={() => setProviderId(p.id)}
              >
                {p.label}
              </Chip>
            ))}
          {providers.length === 1 && (
            <span className="hidden text-[11px] text-ink-soft/70 sm:block" title={`Uses ${provider.hint}`}>
              via {provider.label}
            </span>
          )}
          {provider?.id === "opencode" && models.length > 0 && (
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              disabled={busy || modelsLoading}
              className="max-w-44 rounded-full border border-line bg-card px-3 py-1 text-[16px] leading-tight text-ink outline-none transition hover:border-ink/30 focus:border-ink/40 disabled:opacity-60 sm:text-xs"
              title="Model used for this chat"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.id})
                </option>
              ))}
            </select>
          )}
          {provider?.id === "opencode" && modelsLoading && (
            <span className="text-[11px] text-ink-soft/70">loading models…</span>
          )}
          <Button variant="ghost" size="sm" onClick={() => setSkillsOpen((v) => !v)}>
            <Sparkles size={13} /> Skills
          </Button>
          <Button variant="ghost" size="sm" onClick={() => { setDraftUrl(connUrl); setDraftPw(connPw); setSettingsOpen((v) => !v); }}>
            <Wrench size={13} /> Connection
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setAiSettingsOpen(true)}>
            <Settings size={13} /> Settings
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setLibraryOpen(true)}>
            <Bookmark size={13} /> Prompts
          </Button>
          <Button variant="ghost" size="sm" onClick={reset} disabled={busy || entries.length === 0}>
            <RotateCcw size={13} /> New chat
          </Button>
        </div>
      </header>

      {skillsOpen && (
        <div className="mt-4 rounded-2xl border border-line bg-card p-4">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-soft">Skills</p>
          <p className="mt-1 text-xs text-ink-soft">Pick a skill to drop its instructions into the composer.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {SKILLS.map((skill) => (
              <button
                key={skill.id}
                type="button"
                onClick={() => {
                  setInput((prev) => (prev ? `${prev}\n\n${skill.body}` : skill.body));
                  setSkillsOpen(false);
                  setTimeout(() => composerRef.current?.focus(), 0);
                }}
                className="rounded-xl border border-line bg-card/60 p-3 text-left transition hover:border-ink/30"
              >
                <span className="block text-sm font-semibold text-ink">{skill.name}</span>
                <span className="mt-0.5 block text-xs text-ink-soft">{skill.description}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {settingsOpen && (
        <div className="mt-4 rounded-2xl border border-line bg-card p-4">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-soft">OpenCode connection</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs text-ink-soft">
              Server URL
              <input
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder="http://127.0.0.1:4097"
                className="mt-1 w-full min-w-0 rounded-xl border border-line bg-card px-3 py-2 font-mono text-[16px] text-ink outline-none focus:border-ink/40 sm:text-xs"
              />
            </label>
            <label className="block text-xs text-ink-soft">
              Password
              <input
                type="password"
                value={draftPw}
                onChange={(e) => setDraftPw(e.target.value)}
                placeholder="password"
                className="mt-1 w-full min-w-0 rounded-xl border border-line bg-card px-3 py-2 font-mono text-[16px] text-ink outline-none focus:border-ink/40 sm:text-xs"
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={cx("text-[11px] font-semibold", serverRunning ? "text-moss" : "text-ink-soft/70")}>
              {serverRunning ? "● server running" : "○ server stopped"}
            </span>
            {serverRunning ? (
              <Button variant="ghost" size="sm" onClick={() => void stopServer()} disabled={serverBusy}>
                Stop server
              </Button>
            ) : (
              <Button variant="soft" size="sm" onClick={() => void startServer(draftUrl, draftPw)} disabled={serverBusy || !draftPw.trim()}>
                {serverBusy ? <Spinner /> : null} Start server
              </Button>
            )}
            <label className="ml-2 flex items-center gap-1.5 text-[11px] text-ink-soft">
              <input
                type="checkbox"
                checked={autoStart}
                onChange={(e) => {
                  const v = e.target.checked;
                  setAutoStart(v);
                  try { localStorage.setItem("stacks.opencode.autostart", v ? "1" : "0"); } catch { /* ignore */ }
                }}
              />
              Auto-start on launch
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="accent"
              size="sm"
              onClick={() => {
                // Same store the Settings dialog writes — one override source.
                aiSettings.save({
                  opencodeServerUrl: draftUrl.trim().replace(/\/+$/, ""),
                  opencodePassword: draftPw.trim(),
                });
                setSettingsOpen(false);
              }}
            >
              Save & connect
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(false)}>
              Cancel
            </Button>
            <span className="text-[11px] text-ink-soft/70">
              Stored in this browser only. Overrides the build-time .env.
            </span>
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        className="mt-6 flex h-[min(62vh,640px)] flex-col gap-3 overflow-y-auto rounded-2xl border border-line bg-paper2/40 p-4"
      >
        {entries.length === 0 ? (
          <div className="m-auto max-w-lg text-center">
            <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-card text-ink-soft ring-1 ring-line">
              <Sparkles size={20} />
            </div>
            <p className="mt-3 font-display text-base font-semibold leading-tight text-ink">What should we build?</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              I can draft a project, break it into small tasks, write a note, or answer what&apos;s already on your shelf.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="rounded-xl border border-line bg-card px-3.5 py-2.5 text-left text-sm text-ink-soft transition hover:border-ink/30 hover:text-ink"
                >
                  {s}
                </button>
              ))}
            </div>
            {recentPrompts.length > 0 && (
              <>
                <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-soft">
                  Your prompts
                </p>
                <div className="mt-2 flex flex-col gap-2">
                  {recentPrompts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => insertPrompt(p.body)}
                      className="rounded-xl border border-dashed border-line bg-card/60 px-3.5 py-2.5 text-left transition hover:border-ink/30"
                    >
                      <span className="block truncate text-sm font-medium text-ink">{p.title}</span>
                      <span className="mt-0.5 block truncate text-xs text-ink-soft">
                        {p.body.trim() || "Empty prompt"}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          entries.map((entry, i) => <ChatEntry key={i} entry={entry} />)
        )}
        {busy && (
          <div className="flex items-center gap-2 px-1 text-sm text-ink-soft">
            <Spinner className="size-4" />
            <span>{entries.some((e) => e.kind === "tool") ? "Working through it…" : "Thinking…"}</span>
          </div>
        )}
      </div>

      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <Textarea
          ref={composerRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
          rows={2}
          maxLength={20000}
          placeholder={`Ask ${provider.label} to create a project, add tasks, or just think…`}
          className="min-h-[56px] flex-1 resize-none"
        />
        <Button variant="accent" type="submit" disabled={busy || !input.trim()} className="mb-0.5 h-10">
          {busy ? <Spinner /> : <Send size={15} />} Send
        </Button>
      </form>
      <p className="mt-2 text-right text-[11px] text-ink-soft/70">Enter to send · Shift+Enter for a new line</p>

      <PromptLibrary open={libraryOpen} onClose={() => setLibraryOpen(false)} onUse={insertPrompt} />
      <AiSettingsDialog open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
    </div>
  );
}

function SetupCard({ title, lines, note }: { title: string; lines: string[]; note: string }) {
  return (
    <div className="rounded-xl border border-line bg-card/60 p-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-soft">{title}</p>
      <div className="mt-2 space-y-1">
        {lines.map((line) => (
          <code
            key={line}
            className={`block break-all rounded px-2 py-1 font-mono text-[11px] ${
              line.startsWith("#") ? "text-ink-soft/70" : "bg-paper2 text-ink"
            }`}
          >
            {line}
          </code>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-ink-soft">{note}</p>
    </div>
  );
}

function ChatEntry({ entry }: { entry: Entry }) {
  if (entry.kind === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-sm leading-relaxed text-paper">
          {entry.text}
        </div>
      </div>
    );
  }
  if (entry.kind === "assistant") {
    return (
      <div className="flex justify-start">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-bl-md border border-line bg-card px-4 py-2.5 text-sm leading-relaxed text-ink">
          {entry.text}
        </div>
      </div>
    );
  }
  if (entry.kind === "tool") {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-line bg-card/70 px-3 py-2 text-xs">
        <Wrench size={13} className={entry.ok ? "shrink-0 text-moss" : "shrink-0 text-danger-ink"} />
        <span className="shrink-0 font-semibold uppercase tracking-wide text-ink">{toolLabel(entry.name)}</span>
        <span className={`min-w-0 truncate ${entry.ok ? "text-ink-soft" : "text-danger-ink"}`}>{entry.summary}</span>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-danger-ink/30 bg-danger-ink/[0.07] px-3 py-2.5 text-xs text-danger-ink">
      <AlertCircle size={14} className="mt-0.5 shrink-0" />
      <span className="leading-relaxed">{entry.text}</span>
    </div>
  );
}
