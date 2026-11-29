/**
 * AiSettingsDialog — the in-app textboxes for provider credentials.
 * Saved values live in localStorage and override .env immediately (no
 * restart); "Reset to .env" drops every override.
 */
"use client";

import { Settings } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSyncExternalStore } from "react";
import { Button, Field, Input, Modal, Spinner } from "@/components/ui";
import { aiSettings, type AiSettings } from "@/lib/ai-settings";
import { readAiEnv } from "@/lib/ai/providers";
import { toast } from "@/lib/toast";

export function AiSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const saved = useSyncExternalStore(aiSettings.subscribe, aiSettings.getSnapshot, aiSettings.getSnapshot);
  const baked = useMemo(() => readAiEnv(), []);
  const [form, setForm] = useState<AiSettings>(saved);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setForm(aiSettings.getSnapshot());
  }, [open]);

  const set = (key: keyof AiSettings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      aiSettings.save(form);
      toast.success("AI settings saved — applied immediately.");
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    aiSettings.clear();
    setForm(aiSettings.getSnapshot());
    toast.info("Overrides cleared — using .env values.");
  };

  const overrides = aiSettings.overrideCount(saved);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="AI settings"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={reset} disabled={overrides === 0}>
            Reset to .env
          </Button>
          <Button variant="accent" onClick={() => void save()} disabled={saving}>
            {saving ? <Spinner /> : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-lg bg-card/70 px-3 py-2 text-xs leading-relaxed text-ink-soft">
          <Settings size={12} className="mr-1 inline align-[-2px]" />
          {overrides > 0 ? (
            <>
              <strong className="font-semibold text-ink">{overrides}</strong> saved override
              {overrides === 1 ? "" : "s"} active — these beat <code className="font-mono">.env</code> until reset.
            </>
          ) : (
            <>No overrides — using <code className="font-mono">.env</code> values (if set). Changes apply instantly, no restart.</>
          )}
        </p>

        <Field label="Anthropic API key">
          <Input
            type="password"
            value={form.anthropicApiKey}
            onChange={set("anthropicApiKey")}
            placeholder={baked.anthropicKey ? "Key from .env is active — type to override" : "sk-ant-…"}
            autoComplete="off"
          />
        </Field>
        <Field label="Anthropic model (optional)">
          <Input
            value={form.anthropicModel}
            onChange={set("anthropicModel")}
            placeholder={baked.anthropicModel || "claude-sonnet-4-5 (default)"}
          />
        </Field>

        <div className="border-t border-line pt-4">
          <Field label="OpenCode server URL">
            <Input
              value={form.opencodeServerUrl}
              onChange={set("opencodeServerUrl")}
              placeholder={baked.opencodeUrl || "http://127.0.0.1:4096"}
              autoComplete="off"
            />
          </Field>
          <div className="mt-3">
            <Field label="OpenCode password">
              <Input
                type="password"
                value={form.opencodePassword}
                onChange={set("opencodePassword")}
                placeholder={baked.opencodePassword ? "Password from .env is active — type to override" : "OPENCODE_SERVER_PASSWORD value"}
                autoComplete="new-password"
              />
            </Field>
          </div>
          <div className="mt-3">
            <Field label="OpenCode model (optional)">
              <Input
                value={form.opencodeModel}
                onChange={set("opencodeModel")}
                placeholder={baked.opencodeModel || "provider/model-id (default)"}
              />
            </Field>
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-ink-soft/80">
          Server password must match the one you started <code className="font-mono">opencode serve</code> with.
          Leave a field empty to fall back to <code className="font-mono">.env</code>.
        </p>
      </div>
    </Modal>
  );
}
