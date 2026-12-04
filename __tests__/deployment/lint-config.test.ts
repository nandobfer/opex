import { readFileSync } from 'node:fs'
import { parse } from 'jsonc-parser'
import { describe, expect, it } from 'vitest'

// OPE-258: TypeScript 7 (nativo) e oxlint no lugar do ESLint + typescript-eslint (que prendia o TS 5).
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string> }
const oxlintrc = parse(read('.oxlintrc.json')) as { plugins: string[]; ignorePatterns: string[]; rules: Record<string, unknown> }
const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }

const RADIX_MESSAGE = 'Importe do pacote `radix-ui`, o mesmo da lib de integrações: duas cópias do Radix quebram diálogos e painéis.'

const severity = (rule: string) => {
  const value = oxlintrc.rules[rule]
  return Array.isArray(value) ? value[0] : value
}

describe('lint e TypeScript (OPE-258)', () => {
  it('o lint é o oxlint e não sobra ESLint nem typescript-eslint nas dependências', () => {
    expect(pkg.scripts.lint).toBe('oxlint')
    expect(allDeps.oxlint).toBeDefined()
    const leftovers = Object.keys(allDeps).filter((name) => name === 'eslint' || name.startsWith('eslint-') || name.startsWith('@typescript-eslint/') || name === 'typescript-eslint')
    expect(leftovers).toEqual([])
  })

  it('o TypeScript é o 7 (nem 5 nem 6)', () => {
    const major = Number(/(\d+)/.exec(pkg.devDependencies.typescript)?.[1])
    expect(major).toBeGreaterThanOrEqual(7)
  })

  it('o lockfile não traz ESLint, typescript-eslint nem TypeScript 5/6', () => {
    const lock = read('pnpm-lock.yaml')
    expect(lock).not.toMatch(/^ {2}eslint@/m)
    expect(lock).not.toMatch(/^ {2}'@typescript-eslint\//m)
    expect(lock).not.toMatch(/^ {2}typescript@[56]\./m)
  })

  it('barra @radix-ui/* com a mensagem da OPE-233', () => {
    const [level, options] = oxlintrc.rules['no-restricted-imports'] as [string, { patterns: { group: string[]; message: string }[] }]
    expect(level).toBe('error')
    expect(options.patterns).toContainEqual({ group: ['@radix-ui/*'], message: RADIX_MESSAGE })
  })

  it('ignora as mesmas pastas do ESLint e os worktrees', () => {
    for (const pattern of ['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'coverage/**', 'dist/**', 'docs/**', 'plugin-sdk/**', 'worktree*/**', 'worktrees/**']) {
      expect(oxlintrc.ignorePatterns).toContain(pattern)
    }
  })

  it('mantém como erro as regras de que as regras do projeto dependem', () => {
    expect(oxlintrc.plugins).toEqual(expect.arrayContaining(['typescript', 'react', 'nextjs', 'import', 'jsx-a11y']))
    for (const rule of ['react/set-state-in-effect', 'react/rules-of-hooks', 'nextjs/no-assign-module-variable', 'typescript/no-explicit-any']) {
      expect(severity(rule), rule).toBe('error')
    }
    expect(severity('react/exhaustive-deps')).toBe('warn')
    expect(severity('react/incompatible-library')).toBe('warn')
  })

  it('alt-text mantém as opções do eslint-config-next (img e o componente Image, não area/object)', () => {
    expect(oxlintrc.rules['jsx-a11y/alt-text']).toEqual(['warn', { elements: ['img'], img: ['Image'] }])
  })

  it('prefer-spread vem com o prefixo eslint/ (sem ele o oxlint usa a regra do unicorn, que é outra)', () => {
    expect(oxlintrc.rules['prefer-spread']).toBeUndefined()
    expect(severity('eslint/prefer-spread')).toBe('error')
  })
})
