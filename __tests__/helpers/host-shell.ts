import { spawnSync } from 'node:child_process'
import type { HostShellClient } from '@/features/sentinel-agent/server/host-shell'

/** Cliente do shell do host que roda o comando DE VERDADE num diretório temporário (testes que dependem do git). */
export function localShellClient(): HostShellClient {
  const runs = new Map<string, { exit: number; output: string }>()
  return {
    shell: {
      create: async (input: { location: { directory: string }; command: string }) => {
        const id = `sh-${runs.size + 1}`
        const run = spawnSync('bash', ['-c', input.command], { cwd: input.location.directory, encoding: 'utf8' })
        runs.set(id, { exit: run.status ?? 1, output: `${run.stdout}${run.stderr}` })
        return { data: { id, status: 'exited', exit: run.status ?? 1 } }
      },
      get: async ({ id }: { id: string }) => ({ data: { id, status: 'exited', exit: runs.get(id)!.exit } }),
      output: async ({ id, cursor = 0, limit = 65_536 }: { id: string; cursor?: number; limit?: number }) => {
        const { output } = runs.get(id)!
        const slice = output.slice(cursor, cursor + limit)
        return { data: { output: slice, cursor: cursor + slice.length, size: output.length, truncated: false } }
      },
      remove: async () => ({ data: undefined }),
    },
  } as unknown as HostShellClient
}
