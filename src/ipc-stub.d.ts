/**
 * The web backend (scripts/ipc-stub.mjs) is plain JS shared with the check
 * scripts; this declares its surface for services.ts.
 */
declare module "*ipc-stub.mjs" {
  export function invoke<T>(
    cmd: string,
    args?: Record<string, unknown>,
  ): Promise<T>;
}
