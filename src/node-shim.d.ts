declare module 'node:child_process' {
  export function spawn(
    command: string,
    args: readonly string[],
    options?: { env?: Record<string, string | undefined>; stdio?: ['ignore', 'pipe', 'pipe'] }
  ): {
    stdout: { on(event: 'data', listener: (chunk: { toString(): string }) => void): void } | null
    stderr: { on(event: 'data', listener: (chunk: { toString(): string }) => void): void } | null
    on(event: 'error', listener: (err: Error & { code?: string }) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
    kill(signal?: string): boolean
  }
}

declare const process: {
  env: Record<string, string | undefined>
}
