import { PREVIEW_BACKUP_FILE, shellQuote } from "@/features/agentic/preview-backup"
import { runHostCommandFull, type HostShellClient } from "@/features/sentinel-agent/server/host-shell"
import { DELIVERY_GUIDE_REVISION_TIMEOUT_MS } from "../constants"

/** Versão do código da mesa (SOMENTE servidor). */
export interface CodeRevision {
    /** Impressão digital das mudanças, ou `empty` quando não há nenhuma. */
    fingerprint: string
    tree: string
    base: string
}

export const EMPTY_REVISION = "empty"
const MARK = "OPEX_GUIDE_REVISION"

/**
 * Congela o worktree numa árvore do git com um índice TEMPORÁRIO (não toca em arquivos, índice nem branch) e
 * calcula a impressão digital das mudanças contra a base. `patch-id --verbatim` ignora commits e números de linha,
 * mas conta espaços; a segunda parte cobre arquivo vazio e permissão, que o patch-id não vê.
 */
export function revisionCommand(worktree: string, baseRef: string): string {
    return fingerprintCommand(worktree, [
        "index=$(git rev-parse --git-path index)",
        'if [ -f "$index" ]; then cp "$index" "$tmp/index"; fi',
        'export GIT_INDEX_FILE="$tmp/index"',
        `git add -A -- . ${shellQuote(`:(exclude,glob)**/${PREVIEW_BACKUP_FILE}`)}`,
        "tree=$(git write-tree)",
        `base=$(git merge-base HEAD ${shellQuote(baseRef)})`,
    ])
}

export interface PublishedPr {
    number: number
    state: "open" | "closed" | "merged"
    mergeCommitSha: string | null
}

/** O PR basta para reencontrar a versão publicada? Mergeado sem o commit do merge não diz qual era a base. */
export const isRecoverablePr = (pr: PublishedPr | null | undefined): pr is PublishedPr => Boolean(pr && Number.isInteger(pr.number) && (pr.state !== "merged" || /^[0-9a-f]{40,64}$/.test(pr.mergeCommitSha ?? "")))

/**
 * A mesma versão, a partir do PR: o GitHub guarda `refs/pull/N/head` mesmo sem a branch e o worktree. Depois do
 * merge, a base é a da branch de destino ANTES dele (1º pai), senão não sobraria diferença. Só baixa objetos.
 */
export function publishedRevisionCommand(directory: string, baseRef: string, pr: PublishedPr): string {
    const ref = `refs/pull/${pr.number}/head`
    const merged = pr.state === "merged"
    return fingerprintCommand(directory, [
        "export GIT_TERMINAL_PROMPT=0",
        'fetch="git -c gc.auto=0 -c maintenance.auto=false fetch -q --no-tags --no-write-fetch-head origin"',
        `head=$(git ls-remote origin ${ref} | cut -f1)`,
        '[ -n "$head" ]',
        `$fetch ${ref}`,
        ...(merged ? [`$fetch ${pr.mergeCommitSha}`] : []),
        'tree=$(git rev-parse --verify "$head^{tree}")',
        `base=$(git merge-base "$head" ${shellQuote(merged ? `${pr.mergeCommitSha}^1` : baseRef)})`,
        // PR já contido na base: a diferença sairia vazia e pareceria "nenhuma mudança".
        '[ "$base" != "$head" ]',
    ])
}

/** Impressão digital de `$base` → `$tree`, definidos por `steps` na raiz do repositório de `directory`. */
function fingerprintCommand(directory: string, steps: string[]): string {
    const script = [
        "set -e",
        `cd ${shellQuote(directory)}`,
        'cd "$(git rev-parse --show-toplevel)"',
        "tmp=$(mktemp -d)",
        "trap 'rm -rf \"$tmp\"' EXIT",
        ...steps,
        'diff="git -c core.quotepath=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.algorithm=myers -c diff.context=3 diff --no-ext-diff --no-textconv --no-color --no-renames"',
        '$diff --binary --full-index "$base" "$tree" > "$tmp/patch"',
        '$diff --name-status "$base" "$tree" > "$tmp/shape"',
        `if [ ! -s "$tmp/shape" ]; then echo "${MARK} $base $tree ${EMPTY_REVISION}"; exit 0; fi`,
        '$diff --summary "$base" "$tree" >> "$tmp/shape"',
        'git patch-id --verbatim < "$tmp/patch" > "$tmp/id"',
        'read -r patch rest < "$tmp/id" || true',
        `echo "${MARK} $base $tree \${patch:-none}-$(git hash-object "$tmp/shape")"`,
    ].join("\n")
    return `sh -c ${shellQuote(script)}`
}

export function parseRevision(output: string): CodeRevision | null {
    const match = new RegExp(`^${MARK} ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) (\\S+)\\s*$`, "m").exec(output)
    return match ? { base: match[1]!, tree: match[2]!, fingerprint: match[3]! } : null
}

export const readRevision = (client: HostShellClient, input: { directory: string; worktree: string; baseRef: string }, signal?: AbortSignal): Promise<CodeRevision> =>
    runRevision(client, input.directory, revisionCommand(input.worktree, input.baseRef), signal)

export const readPublishedRevision = (client: HostShellClient, input: { directory: string; baseRef: string; pr: PublishedPr }, signal?: AbortSignal): Promise<CodeRevision> =>
    runRevision(client, input.directory, publishedRevisionCommand(input.directory, input.baseRef, input.pr), signal)

async function runRevision(client: HostShellClient, directory: string, command: string, signal?: AbortSignal): Promise<CodeRevision> {
    const result = await runHostCommandFull(client, directory, command, { maxBytes: 20_000, timeoutMs: DELIVERY_GUIDE_REVISION_TIMEOUT_MS, signal })
    const revision = result.exitCode === 0 ? parseRevision(result.output) : null
    if (!revision) throw new Error("Não foi possível identificar a versão do código da mesa")
    return revision
}
