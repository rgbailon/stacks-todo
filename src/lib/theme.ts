/**
 * Theme — light / dark / system, persisted to localStorage.
 *
 * The <html class="dark"> class is the single switch: every token-based
 * color in globals.css redefines itself under `.dark`, so no component
 * needs to know which theme is active. An inline script in index.html
 * applies the saved mode before first paint; this store keeps it in sync
 * afterwards (including live updates when "system" follows the OS).
 */
export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "stacks.theme";

export interface ThemeState {
  mode: ThemeMode;
  resolved: ResolvedTheme;
}

function isMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}

function readStoredMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isMode(raw)) return raw;
  } catch {
    // private mode — default to system
  }
  return "system";
}

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export class ThemeStore {
  private mode: ThemeMode = readStoredMode();
  private resolved: ResolvedTheme = this.resolve(this.mode);
  // Cached snapshot: useSyncExternalStore compares with Object.is, so this
  // must keep the SAME reference between changes or React re-renders forever.
  private state: ThemeState = { mode: this.mode, resolved: this.resolved };
  private listeners = new Set<() => void>();

  constructor() {
    if (typeof document !== "undefined") this.apply();
    try {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (this.mode === "system") this.set("system");
      });
    } catch {
      // no matchMedia — "system" simply never changes live
    }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): ThemeState => this.state;

  /** Cycle: system → light → dark → system. */
  cycle = (): ThemeMode => {
    const next: ThemeMode = this.mode === "system" ? "light" : this.mode === "light" ? "dark" : "system";
    this.set(next);
    return next;
  };

  set(mode: ThemeMode): void {
    this.mode = mode;
    this.resolved = this.resolve(mode);
    this.state = { mode: this.mode, resolved: this.resolved };
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // private mode — the choice just won't persist
    }
    this.apply();
    this.listeners.forEach((fn) => fn());
  }

  private resolve(mode: ThemeMode): ResolvedTheme {
    if (mode === "system") return systemPrefersDark() ? "dark" : "light";
    return mode;
  }

  private apply(): void {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle("dark", this.resolved === "dark");
  }
}

/** The app-wide theme controller. */
export const theme = new ThemeStore();
