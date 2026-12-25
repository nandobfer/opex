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

interface RevisionOptions {
    /** Ignora a permissão de execução: a versão de um plugin guarda só caminho e conteúdo. */
    plainFiles?: boolean
    /** Caminho (já entre aspas para o shell) de um arquivo: só aceita a versão se nada no worktree mudou depois da data dele. */
    unchangedSince?: string
}

export const EMPTY_REVISION = "empty"
const MARK = "OPEX_GUIDE_REVISION"

/**
 * Congela o worktree numa árvore do git com um índice TEMPORÁRIO (não toca em arquivos, índice nem branch) e
 * calcula a impressão digital das mudanças contra a base. `patch-id --verbatim` ignora commits e números de linha,
 * mas conta espaços; a segunda parte cobre arquivo vazio e permissão, que o patch-id não vê.
 */
export function revisionCommand(worktree: string, baseRef: string, options: RevisionOptions = {}): string {
    return fingerprintCommand(worktree, [
        "index=$(git rev-parse --git-path index)",
        // `-p`: com a data original do índice, o git relê o arquivo de mesmo tamanho alterado no instante do último `git add`.
        'if [ -f "$index" ]; then cp -p "$index" "$tmp/index"; fi',
        'export GIT_INDEX_FILE="$tmp/index"',
        `git add -A -- . ${shellQuote(`:(exclude,glob)**/${PREVIEW_BACKUP_FILE}`)}`,
        ...(options.plainFiles ? ['git ls-files -s -z > "$tmp/entries"', 'sed -z "s/^100755 /100644 /" "$tmp/entries" | git update-index -z --index-info'] : []),
        "tree=$(git write-tree)",
        `base=$(git merge-base HEAD ${shellQuote(baseRef)})`,
        ...(options.unchangedSince ? unchangedSteps(options.unchangedSince) : []),
    ])
}

/**
 * Falha se algo no worktree mudou depois da data do arquivo `mark`. Rodado DEPOIS de congelar a árvore, prova que ela é o
 * código que estava ali desde então. Usa a data de mudança do inode (ctime), que nenhuma ferramenta comum volta atrás;
 * criar, renomear ou apagar muda a da pasta. O que o git ignora e os `.git` de repositórios aninhados também contam: o
 * Docker pode copiá-los para a imagem. O repositório da mesa fica fora do worktree (o `.git` da raiz é só um arquivo que
 * aponta para ele), então esta leitura não invalida a própria prova. Na dúvida (sem o arquivo, relógio ou `find` que não
 * servem), também falha.
 */
function unchangedSteps(mark: string): string[] {
    return [
        `[ -n "$(find "$tmp" -prune -cnewer ${mark})" ]`,
        // Em duas linhas: com o `set -e`, a atribuição falha junto com o `find` (pasta ilegível), em vez de passar por "nada mudou".
        `changed=$(find . -cnewer ${mark} -print -quit)`,
        '[ -z "$changed" ]',
    ]
}

/** A mesma versão, a partir de um commit do repositório (o que o GitHub Action construiu). */
export function commitRevisionCommand(directory: string, baseRef: string, sha: string): string {
    return fingerprintCommand(directory, [`tree=$(git rev-parse --verify ${shellQuote(`${sha}^{tree}`)})`, `base=$(git merge-base ${shellQuote(sha)} ${shellQuote(baseRef)})`])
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

export const readRevision = (client: HostShellClient, input: { directory: string; worktree: string; baseRef: string; plainFiles?: boolean }, signal?: AbortSignal): Promise<CodeRevision> =>
    runRevision(client, input.directory, revisionCommand(input.worktree, input.baseRef, { plainFiles: input.plainFiles }), signal)

export const readPublishedRevision = (client: HostShellClient, input: { directory: string; baseRef: string; pr: PublishedPr }, signal?: AbortSignal): Promise<CodeRevision> =>
    runRevision(client, input.directory, publishedRevisionCommand(input.directory, input.baseRef, input.pr), signal)

async function runRevision(client: HostShellClient, directory: string, command: string, signal?: AbortSignal): Promise<CodeRevision> {
    const result = await runHostCommandFull(client, directory, command, { maxBytes: 20_000, timeoutMs: DELIVERY_GUIDE_REVISION_TIMEOUT_MS, signal })
    const revision = result.exitCode === 0 ? parseRevision(result.output) : null
    if (!revision) throw new Error("Não foi possível identificar a versão do código da mesa")
    return revision
}
