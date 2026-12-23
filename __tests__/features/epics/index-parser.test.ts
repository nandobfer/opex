import { describe, expect, it } from "vitest"
import { declaresEpic, extractAliases, parseDependencies, parseDependsOn, parseIndexTables, refMatches } from "@/features/epics/index-parser"

const LINK = "https://opex.nandoburgos.dev/tarefas"
const REPO = "nandobfer/dndicas"

/** DND-123: sem sub-issues formais; filhas e dependências só existem nesta tabela. */
const DND_123 = `## Índice de entregas

| Etapa | Opex | Entrega no GitHub | Depende de |
|---|---|---|---|
| P01 | [DND-124](${LINK}/6b2a7fe643b450f2ab8be00c) | [Central de preparação](https://github.com/nandobfer/dndicas/issues/437) | VTT e diário |
| P02 | [DND-125](${LINK}/6b2a7fe843b450f2ab8be01e) | [Menções inteligentes](https://github.com/nandobfer/dndicas/issues/438) | P01 |
| P05 | [DND-128](${LINK}/6b2a801c43b450f2ab8be149) | [Estruturação automática](https://github.com/nandobfer/dndicas/issues/441) | P02, P03, P04 |
`

/** GRI-175: código e número da issue na mesma célula, intervalo na dependência. */
const GRI_175 = `| Etapa | Opex · GitHub | Prévia | Depende de |
|---|---|---|---|
| A01 | [GRI-176](${LINK}/6b26dc6bb1f6359aefe92964) · #396 | Controle do herói | — |
| A07 | [GRI-182](${LINK}/6b26dca4b1f6359aefe92b35) · #402 | Chefe da Dark Dungeon | A05 e A06 |
| A14 | [GRI-189](${LINK}/6b26dd14b1f6359aefe92ebe) · #409 | Dragon’s Lair | A08 a A13 |
`

const ROOT_123 = { taskId: "6b2a7fa543b450f2ab8bdf2f", code: "DND-123", issue: { repo: REPO, number: 436 } }

describe("tabela do índice", () => {
    it("lê apelido, tarefa, issue, título e dependências por apelido", () => {
        const entries = parseIndexTables(DND_123, REPO)
        expect(entries.map((entry) => entry.alias)).toEqual(["P01", "P02", "P05"])
        expect(entries[2]!.dependencies).toEqual({ refs: [], aliases: ["P02", "P03", "P04"], unresolved: [] })
        expect(entries[2]!.title).toBe("Estruturação automática")
        const target = { taskId: "6b2a801c43b450f2ab8be149", code: "DND-128", issue: { repo: REPO, number: 441 } }
        expect(entries[2]!.refs.every((ref) => refMatches(ref, target))).toBe(true)
        expect(entries[2]!.refs).toHaveLength(2)
    })

    it("o que não vira referência fica para ligação manual", () => {
        expect(parseIndexTables(DND_123, REPO)[0]!.dependencies).toEqual({ refs: [], aliases: [], unresolved: ["VTT e diário"] })
    })

    it("entende #número com o repositório padrão, intervalo e traço", () => {
        const entries = parseIndexTables(GRI_175, "nandobfer/grimfight")
        expect(entries[0]!.dependencies).toEqual({ refs: [], aliases: [], unresolved: [] })
        expect(entries[0]!.refs).toContainEqual({ code: null, taskId: null, issue: { repo: "nandobfer/grimfight", number: 396 } })
        expect(entries[1]!.dependencies.aliases).toEqual(["A05", "A06"])
        expect(entries[2]!.dependencies.aliases).toEqual(["A08", "A09", "A10", "A11", "A12", "A13"])
        expect(entries[0]!.title).toBe("Controle do herói")
    })

    it("ignora tabelas sem tarefa nem issue", () => {
        expect(parseIndexTables("| Nome | Valor |\n|---|---|\n| cor | roxo |\n", REPO)).toEqual([])
    })
})

describe("texto das filhas", () => {
    const CHILD = `**P05/24** · Épico e índice: [DND-123](${LINK}/6b2a7fa543b450f2ab8bdf2f) ([#436](https://github.com/nandobfer/dndicas/issues/436))

Depende de: [DND-125](${LINK}/6b2a7fe843b450f2ab8be01e) ([#438](https://github.com/nandobfer/dndicas/issues/438)). Desbloqueia P06 e P22.`

    it("declara o épico", () => {
        expect(declaresEpic(CHILD, REPO, ROOT_123)).toBe(true)
        expect(declaresEpic(CHILD, REPO, { ...ROOT_123, taskId: "0".repeat(24), code: "DND-83", issue: { repo: REPO, number: 353 } })).toBe(false)
        expect(declaresEpic("Relacionado a DND-123.", REPO, ROOT_123)).toBe(false)
    })

    it("lê as dependências até o fim da frase, sem as desbloqueadas", () => {
        const parsed = parseDependsOn(CHILD, REPO)!
        expect(parsed.aliases).toEqual([])
        expect(parsed.refs.map((ref) => ref.issue?.number ?? ref.code)).toEqual(["DND-125", 438])
    })

    it("distingue sem dependência de texto que não fala dela", () => {
        expect(parseDependsOn("Depende de: nada.", REPO)).toEqual({ refs: [], aliases: [], unresolved: [] })
        expect(parseDependsOn("Sem menção alguma", REPO)).toBeNull()
    })
})

describe("apelidos", () => {
    it("não confunde o código de uma tarefa com apelido", () => {
        expect(parseDependencies("DND-125 e P01", REPO)).toMatchObject({ aliases: ["P01"], refs: [{ code: "DND-125" }] })
        expect(extractAliases("P01 a P03").aliases).toEqual(["P01", "P02", "P03"])
    })
})
