import { parsePatch } from "diff"
import { DIFF_EXCLUDED_PATTERNS, DIFF_HUNKS_MAX, HUNK_TEXT_MAX } from "./constants"
import { firstMatchingGlob } from "./globs"
import { normalizeForHash, textHash } from "./text-hash"

/**
 * Trechos do diff que o Sentinela avalia (OPE-232). O hash ignora números de linha, espaços e linhas de
 * contexto: um desvio aprovado não volta a parar a mesa enquanto o trecho não mudar de verdade (D9/D10).
 * Módulo puro.
 */

export interface DiffHunk {
    file: string
    oldStart: number
    oldLines: number
    newStart: number
    newLines: number
    text: string
    hash: string
}

export interface ParsedDiff {
    hunks: DiffHunk[]
    /** Passou do teto: trechos agrupados por arquivo e/ou cortados. */
    truncated: boolean
    excludedFiles: string[]
    /**
     * Arquivos cuja seção do diff não pôde ser lida (ex.: a última, cortada no teto): ficam como "não avaliados" e
     * não derrubam as outras seções (revisão da prévia).
     */
    unreadableFiles: string[]
    /** Saída que não é um diff (erro do git ou formato inesperado): a conferência falha em vez de dar "sem desvios" (F3). */
    unreadable: boolean
}

const fileOf = (name: string | undefined) => (name && name !== "/dev/null" ? name.replace(/^[ab]\//, "") : null)

/** Hash do trecho: arquivo + linhas alteradas (sem contexto, sem números de linha, sem espaços). */
export function hunkHash(file: string, lines: readonly string[]): string {
    const changed = lines.filter((line) => line.startsWith("+") || line.startsWith("-")).join("\n")
    return textHash(`${file}\n${normalizeForHash(changed)}`)
}

const clip = (text: string) => (text.length > HUNK_TEXT_MAX ? `${text.slice(0, HUNK_TEXT_MAX)}\n… (trecho cortado)` : text)

/** Agrupa os trechos de cada arquivo num só (diff grande demais). */
function groupByFile(hunks: DiffHunk[]): DiffHunk[] {
    const byFile = new Map<string, DiffHunk[]>()
    for (const hunk of hunks) byFile.set(hunk.file, [...(byFile.get(hunk.file) ?? []), hunk])
    return [...byFile.entries()].map(([file, group]) => {
        if (group.length === 1) return group[0]!
        const first = group[0]!
        const last = group.at(-1)!
        const text = group.map((hunk) => hunk.text).join("\n⋯\n")
        return {
            file,
            oldStart: first.oldStart,
            oldLines: last.oldStart + last.oldLines - first.oldStart,
            newStart: first.newStart,
            newLines: last.newStart + last.newLines - first.newStart,
            text: clip(text),
            hash: textHash(group.map((hunk) => hunk.hash).join(":")),
        }
    })
}

/** Separa a saída nas seções `diff --git` (cada arquivo). Sem esse cabeçalho, a saída inteira é uma seção só. */
function diffSections(raw: string): string[] {
    const starts = [...raw.matchAll(/^diff --git /gm)].map((match) => match.index ?? 0)
    if (!starts.length) return raw.trim() ? [raw] : []
    return starts.map((start, index) => raw.slice(start, starts[index + 1] ?? raw.length))
}

/** Arquivo citado no cabeçalho `diff --git a/x b/x` (para contar a seção ilegível). */
function sectionFile(section: string): string {
    const header = /^diff --git (?:"?a\/)?(\S+)(?:"?) (?:"?b\/)?(\S+?)"?$/m.exec(section)
    return header?.[2] ?? header?.[1] ?? "(arquivo desconhecido)"
}

/**
 * Diff unificado (um ou mais `git diff` concatenados) → trechos avaliáveis, sem os arquivos excluídos. Cada arquivo
 * é lido à parte: uma seção que não pode ser lida entra em `unreadableFiles` e as outras seguem (revisão da prévia).
 */
export function parseUnifiedDiff(raw: string, options: { maxHunks?: number; exclude?: readonly string[] } = {}): ParsedDiff {
    const max = options.maxHunks ?? DIFF_HUNKS_MAX
    const exclude = options.exclude ?? DIFF_EXCLUDED_PATTERNS
    const excluded = new Set<string>()
    const unreadableFiles: string[] = []
    const hunks: DiffHunk[] = []
    const seen = new Set<string>()
    const patches: ReturnType<typeof parsePatch> = []
    const sections = diffSections(raw)
    let read = 0
    for (const section of sections) {
        try {
            const parsed = parsePatch(section)
            if (!/^diff --git /m.test(section) && !parsed.some((patch) => fileOf(patch.newFileName) ?? fileOf(patch.oldFileName))) throw new Error("sem arquivo")
            patches.push(...parsed)
            read += 1
        } catch {
            unreadableFiles.push(sectionFile(section))
        }
    }
    // Saída não vazia sem NENHUMA seção lida não é "sem mudanças": é um diff que não pôde ser lido (F3).
    // (Diff só de binários tem o cabeçalho `diff --git` sem trechos: é lido, só não tem o que avaliar.)
    const unreadable = sections.length > 0 && read === 0
    for (const patch of patches) {
        const file = fileOf(patch.newFileName) ?? fileOf(patch.oldFileName)
        if (!file) continue
        if (firstMatchingGlob(file, exclude)) {
            excluded.add(file)
            continue
        }
        for (const hunk of patch.hunks) {
            if (!hunk.lines.some((line) => line.startsWith("+") || line.startsWith("-"))) continue
            const hash = hunkHash(file, hunk.lines)
            // O mesmo trecho pode vir no diff dos commits e no do que não foi commitado.
            const key = `${hash}:${hunk.newStart}`
            if (seen.has(key)) continue
            seen.add(key)
            hunks.push({ file, oldStart: hunk.oldStart, oldLines: hunk.oldLines, newStart: hunk.newStart, newLines: hunk.newLines, text: clip(hunk.lines.join("\n")), hash })
        }
    }
    const unread = unreadable ? [] : unreadableFiles
    if (hunks.length <= max) return { hunks, truncated: false, excludedFiles: [...excluded], unreadableFiles: unread, unreadable }
    const grouped = groupByFile(hunks)
    return { hunks: grouped.slice(0, max), truncated: true, excludedFiles: [...excluded], unreadableFiles: unread, unreadable }
}

/** Linhas do trecho no arquivo novo, para a Revisão humana ("L10–24"). */
export function hunkLines(hunk: Pick<DiffHunk, "newStart" | "newLines" | "oldStart">): string {
    if (hunk.newLines <= 0) return `L${hunk.oldStart} (removido)`
    const end = hunk.newStart + hunk.newLines - 1
    return end > hunk.newStart ? `L${hunk.newStart}–${end}` : `L${hunk.newStart}`
}

/**
 * Comando (no worktree, pelo shell do OpenCode) que imprime o diff a avaliar: `full` = commits desde a base +
 * o que não foi commitado + arquivos novos; `fix` = só o que mudou depois do head já avaliado.
 */
export function diffCommand(input: { worktree: string; baseRef: string; sinceSha: string | null }): string {
    const q = (value: string) => `'${value.replace(/'/g, "'\\''")}'`
    const range = input.sinceSha ? `${input.sinceSha}..HEAD` : `${input.baseRef}...HEAD`
    const flags = "--no-color --no-ext-diff -U3"
    return [
        `cd ${q(input.worktree)}`,
        // Erro do git (ref inválida, objeto ausente) sai com código ≠ 0 e vira falha da conferência (F3); só o
        // `--no-index` dos arquivos novos sai com 1 quando há diferença, por isso ele é o único tolerado.
        `git diff ${flags} ${q(range)} && git diff ${flags} HEAD && { git ls-files --others --exclude-standard -z | xargs -0 -r -I{} git diff ${flags} --no-index -- /dev/null {}; true; }`,
    ].join(" && ")
}
