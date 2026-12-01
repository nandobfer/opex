import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * OPE-233: o Opex usa só o pacote `radix-ui`, o mesmo da lib de integrações. Duas cópias do Radix não se enxergam
 * (o diálogo modal de uma bloqueia clique e foco dos painéis da outra), então nenhum `@radix-ui/*` pode voltar.
 */

const ROOT = process.cwd()

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(tsx?|mjs|js)$/.test(name) ? [path] : []
  })
}

describe('uma cópia só do Radix', () => {
  it('o package.json não declara nenhum @radix-ui/* e mantém o radix-ui', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
    const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(declared.filter((name) => name.startsWith('@radix-ui/'))).toEqual([])
    expect(declared).toContain('radix-ui')
  })

  it('nenhum arquivo de src importa @radix-ui/*', () => {
    const offenders = sourceFiles(join(ROOT, 'src')).filter((file) => /from\s+["']@radix-ui\//.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})
