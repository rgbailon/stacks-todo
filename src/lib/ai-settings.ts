/**
 * AI settings — an in-app form for the provider credentials, so keys and
 * server URLs can be entered without editing `.env` or restarting.
 *
 * Values live in localStorage and override the baked (import.meta.env)
 * values at runtime; an empty field means "fall back to .env". Same
 * subscribable-store pattern as PromptStore, with an injectable storage
 * seam for tests.
 */
import { readAiEnv, type AiEnv } from "@/lib/ai/providers";

export interface AiSettings {
  anthropicApiKey: string;
  anthropicModel: string;
  opencodeServerUrl: string;
  opencodePassword: string;
  opencodeModel: string;
}

export const EMPTY_AI_SETTINGS: AiSettings = {
  anthropicApiKey: "",
  anthropicModel: "",
  opencodeServerUrl: "",
  opencodePassword: "",
  opencodeModel: "",
};

const STORAGE_KEY = "stacks.ai.settings.v1";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalize(value: unknown): AiSettings {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<AiSettings>;
  return {
    anthropicApiKey: str(raw.anthropicApiKey),
    anthropicModel: str(raw.anthropicModel),
    opencodeServerUrl: str(raw.opencodeServerUrl),
    opencodePassword: str(raw.opencodePassword),
    opencodeModel: str(raw.opencodeModel),
  };
}

function hasOverrides(settings: AiSettings): boolean {
  return Object.values(settings).some((v) => v.length > 0);
}

export class AiSettingsStore {
  private settings: AiSettings = EMPTY_AI_SETTINGS;
  private listeners = new Set<() => void>();
  private loaded = false;

  constructor(private readonly storage: StorageLike | null = defaultStorage()) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  /** Stable reference between mutations — required by useSyncExternalStore. */
  getSnapshot = (): AiSettings => {
    this.ensureLoaded();
    return this.settings;
  };

  /** Number of fields currently overriding .env. */
  overrideCount(settings: AiSettings = this.getSnapshot()): number {
    return Object.values(settings).filter((v) => v.length > 0).length;
  }

  /** Persist a full form submission; empty strings clear an override. */
  save(next: Partial<AiSettings>): AiSettings {
    this.ensureLoaded();
    this.settings = normalize({ ...this.settings, ...next });
    this.persist();
    this.emit();
    return this.settings;
  }

  /** Drop every override and fall back to .env entirely. */
  clear(): void {
    this.ensureLoaded();
    if (!hasOverrides(this.settings)) return;
    this.settings = EMPTY_AI_SETTINGS;
    this.persist();
    this.emit();
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (raw) {
        this.settings = normalize(JSON.parse(raw));
        return;
      }
      // Adopt the Connection panel's legacy keys so existing setups survive.
      const legacyUrl = this.storage.getItem("stacks.opencode.url");
      const legacyPw = this.storage.getItem("stacks.opencode.password");
      if (legacyUrl || legacyPw) {
        this.settings = normalize({
          ...EMPTY_AI_SETTINGS,
          opencodeServerUrl: legacyUrl ?? "",
          opencodePassword: legacyPw ?? "",
        });
        this.persist();
      }
    } catch {
      this.settings = EMPTY_AI_SETTINGS;
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // private mode / quota — keep in memory
    }
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }
}

/** The app-wide settings. */
export const aiSettings = new AiSettingsStore();

/** Baked .env with saved overrides applied (non-empty override wins). */
export function resolveAiEnv(overrides: AiSettings = aiSettings.getSnapshot()): AiEnv {
  const baked = readAiEnv();
  const url = overrides.opencodeServerUrl || baked.opencodeUrl || "";
  return {
    anthropicKey: overrides.anthropicApiKey || baked.anthropicKey,
    anthropicModel: overrides.anthropicModel || baked.anthropicModel,
    opencodeUrl: url.replace(/\/+$/, "") || null,
    opencodePassword: overrides.opencodePassword || baked.opencodePassword,
    opencodeModel: overrides.opencodeModel || baked.opencodeModel,
  };
}
