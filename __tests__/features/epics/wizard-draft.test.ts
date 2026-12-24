import { describe, expect, it } from "vitest"
import { EPIC_MAX_CHILDREN } from "@/features/epics/constants"
import { taskKey } from "@/features/epics/keys"
import type { ConversionCandidateDto, ConversionPreviewDto } from "@/features/epics/types"
import {
    addChildren,
    blockersOfChild,
    convertRequest,
    createRequest,
    dependencyProblems,
    draftFromPreview,
    draftPending,
    emptyDraft,
    epicDraftSchema,
    includeCandidates,
    issueChild,
    newChild,
    removeChild,
    setChildBlockers,
    toggleCandidate,
    transfersOf,
    type DraftChild,
    type EpicDraft,
} from "@/features/epics/wizard-draft"

const KEY = "11111111-1111-4111-8111-111111111111"
const id = (digit: string) => digit.repeat(24)
const none = () => undefined
const task = (digit: string, epicCode: string | null = null): DraftChild => ({ kind: "task", key: id(digit), taskId: id(digit), code: `OPE-${digit}`, title: `Tarefa ${digit}`, epicCode })

function filled(): EpicDraft {
    const draft = emptyDraft(KEY)
    return { ...draft, identity: { ...draft.identity, title: "Novo editor", projectId: id("a"), columnName: "Novo editor" } }
}

describe("sub-issues escolhidas na criação", () => {
    const preview = () => ({ candidates: [candidate("1", { githubParent: "o/app#40" }), candidate("2", { dependencies: [{ blocker: `item:${id("1")}`, label: "OPE-1", sources: ["github"] }] as ConversionCandidateDto["dependencies"] }), candidate("3", { conflict: "Arquivada" })] })

    it("inclui as pedidas com as dependências, sem repetir nem aceitar as que têm impedimento", () => {
        const draft = addChildren(filled(), [task("1")])
        const next = includeCandidates(draft, preview(), [id("1"), id("2"), id("3")])
        expect(next.children.map((child) => child.key)).toEqual([id("1"), id("2")])
        expect(includeCandidates(filled(), preview(), [id("1"), id("2")])).toMatchObject({ children: [{ githubParent: "o/app#40" }, {}], dependencies: [{ blocked: id("2"), blocker: `item:${id("1")}` }] })
    })

    it("para no limite de entregas do épico", () => {
        const many = Array.from({ length: EPIC_MAX_CHILDREN - 1 }, (_, index) => newChild(`nova-${index}`, `Entrega ${index}`))
        const next = includeCandidates(addChildren(filled(), many), preview(), [id("1"), id("2")])
        expect(next.children).toHaveLength(EPIC_MAX_CHILDREN)
        expect(next.children.at(-1)!.key).toBe(id("1"))
    })
})

const candidate = (digit: string, patch: Partial<ConversionCandidateDto> = {}): ConversionCandidateDto => ({
    key: id(digit),
    task: { id: id(digit), code: `OPE-${digit}`, title: `Tarefa ${digit}`, columnId: "todo", archived: false, isEpic: false },
    issue: null,
    title: `Tarefa ${digit}`,
    projectName: "Opex",
    columnName: "Opencode",
    concluded: false,
    alias: null,
    origins: ["index"],
    selected: true,
    currentEpic: null,
    conflict: null,
    dependencies: [],
    unresolved: [],
    ...patch,
})

const preview = (candidates: ConversionCandidateDto[]): ConversionPreviewDto => ({
    task: { id: id("f"), code: "OPE-271", title: "[Épico] Gestão de épicos", columnId: "todo", archived: false, isEpic: false },
    issue: null,
    projectId: id("a"),
    projectName: "Opex",
    suggestion: { color: "#8000ff", icon: "target", columnName: "Gestão de épicos", column: { mode: "new" }, concluded: false },
    columns: [],
    candidates,
    blockers: {},
    problems: [],
    warnings: [],
})

describe("rascunho do assistente de épicos", () => {
    it("aponta o que falta na identificação e aceita o rascunho incompleto no navegador", () => {
        const draft = emptyDraft(KEY)
        expect(epicDraftSchema.safeParse(draft).success).toBe(true)
        expect(draftPending(draft, "create", [], 0)[0]).toEqual(expect.arrayContaining(["Título", "Repositório", "Nome da coluna"]))
        expect(draftPending(filled(), "create", [], 0)).toEqual([[], [], [], [], []])
    })

    it("monta o pedido na ordem da lista, com entrega nova, tarefa e issue", () => {
        let draft = addChildren(filled(), [newChild("nova-1", "Modelos"), task("b"), issueChild("issue-1", { repo: "nandobfer/opex", number: 533 })])
        draft = setChildBlockers(draft, id("b"), ["item:nova-1"])
        const request = createRequest(draft)
        expect(request.children.map((child) => child.kind)).toEqual(["new", "task", "issue"])
        expect(request.children[0]).not.toHaveProperty("projectId")
        expect(request.dependencies).toEqual([{ blocked: id("b"), blocker: "item:nova-1" }])
        expect(request.key).toBe(KEY)
    })

    it("não repete a mesma tarefa e troca a bloqueadora de fora pelo item quando ela entra na lista", () => {
        let draft = addChildren(filled(), [newChild("nova-1", "Tela")])
        draft = setChildBlockers(draft, "nova-1", [taskKey(id("b"))])
        draft = addChildren(draft, [task("b"), task("b")])
        expect(draft.children).toHaveLength(2)
        expect(blockersOfChild(draft, "nova-1")).toEqual([`item:${id("b")}`])
    })

    it("ao remover um item, a tarefa existente segue como bloqueadora externa e a entrega nova some", () => {
        let draft = addChildren(filled(), [newChild("nova-1", "Modelos"), task("b"), newChild("nova-2", "Tela")])
        draft = setChildBlockers(draft, "nova-2", ["item:nova-1", `item:${id("b")}`])
        draft = removeChild(removeChild(draft, "nova-1"), id("b"))
        expect(blockersOfChild(draft, "nova-2")).toEqual([taskKey(id("b"))])
        expect(createRequest(draft).children).toHaveLength(1)
    })

    it("acusa ciclo, inclusive entre entregas que ainda não existem, e a dependência da tarefa principal", () => {
        let draft = addChildren(filled(), [newChild("nova-1", "Modelos"), newChild("nova-2", "Tela")])
        draft = setChildBlockers(setChildBlockers(draft, "nova-1", ["item:nova-2"]), "nova-2", ["item:nova-1"])
        expect(dependencyProblems(draft, none)).toEqual([expect.stringContaining("ciclo")])
        const root = setChildBlockers(addChildren(filled(), [task("b")]), id("b"), [taskKey(id("f"))])
        expect(dependencyProblems(root, none, id("f"))).toEqual([expect.stringContaining("tarefa principal")])
    })

    it("exige confirmar a transferência, com o épico atual vindo da lista de tarefas", () => {
        const draft = addChildren(filled(), [task("b", "OPE-90"), task("c")])
        expect(transfersOf(draft, none)).toEqual([{ key: id("b"), label: "OPE-b", from: "OPE-90" }])
        expect(transfersOf(draft, () => null)).toEqual([])
        expect(draftPending(draft, "create", [], 1)[4]).toEqual(["Confirmação da transferência"])
        expect(draftPending({ ...draft, transfer: true }, "create", [], 1)[4]).toEqual([])
    })
})

describe("rascunho da conversão", () => {
    const data = preview([candidate("b"), candidate("c", { dependencies: [{ blocker: `item:${id("b")}`, label: "OPE-b", sources: ["index"] }] }), candidate("d", { selected: false, conflict: "Já é um épico" })])

    it("parte da sugestão e gera o pedido de conversão", () => {
        const draft = draftFromPreview(data, KEY)
        const request = convertRequest(draft, id("f"))
        expect(request).toMatchObject({ taskId: id("f"), column: { mode: "new" }, concluded: false, columnName: "Gestão de épicos" })
        expect(request.children.map((child) => child.key)).toEqual([id("b"), id("c")])
        expect(request.dependencies).toEqual([{ blocked: id("c"), blocker: `item:${id("b")}` }])
    })

    it("desmarcar mantém o bloqueio como externo; remarcar volta com as dependências", () => {
        const start = draftFromPreview(data, KEY)
        const without = toggleCandidate(start, data, id("b"))
        expect(without.dependencies).toEqual([{ blocked: id("c"), blocker: taskKey(id("b")) }])
        const dropped = toggleCandidate(start, data, id("c"))
        expect(dropped.dependencies).toEqual([])
        expect(toggleCandidate(dropped, data, id("c")).dependencies).toEqual(start.dependencies)
    })

    it("não aceita candidata com conflito nem épico ativo sem coluna", () => {
        const draft = draftFromPreview(data, KEY)
        expect(toggleCandidate(draft, data, id("d"))).toBe(draft)
        expect(draftPending({ ...draft, column: { mode: "none" } }, "convert", [], 0)[0]).toEqual(["Coluna do épico"])
        expect(draftPending({ ...draft, column: { mode: "none" }, concluded: true }, "convert", [], 0)[0]).toEqual([])
    })
})
