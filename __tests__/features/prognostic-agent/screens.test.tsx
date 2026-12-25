/** @vitest-environment happy-dom */
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { EngineStatusDto, HealthDto, PreviewDto, RunDetailDto } from "@/features/prognostic-agent/types"

/** Telas do Agente Prognóstico (OPE-277): nova análise em etapas, análise ao vivo, achados e configuração. */

const mocks = vi.hoisted(() => ({
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    handlers: new Map<string, (event: unknown) => void>(),
}))

vi.mock("framer-motion", async () => (await import("../../helpers/framer-motion")).framerMotionMock())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }), usePathname: () => window.location.pathname }))
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: { get: mocks.get, post: mocks.post, put: mocks.put } }))
vi.mock("@/lib/pusher/client", () => ({
    isPusherClientAvailable: () => true,
    acquireChannel: () => ({ bind: (event: string, handler: (event: unknown) => void) => void mocks.handlers.set(event, handler), unbind: (event: string) => void mocks.handlers.delete(event) }),
    releaseChannel: () => undefined,
}))
vi.mock("@/components/list/VirtualStack", () => ({ VirtualStack: ({ count, renderItem }: { count: number; renderItem: (index: number) => React.ReactNode }) => <>{Array.from({ length: count }, (_, index) => <div key={index}>{renderItem(index)}</div>)}</> }))
vi.mock("@/features/epics/hooks/useEpicGraph", () => ({ useEpicGallery: () => ({ data: { items: [{ id: "a".repeat(23) + "9", code: "OPE-9", title: "Épico", color: "#fff" }] }, isLoading: false, isError: false }) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi", () => ({ useAiProviderStatuses: () => ({ providers: [] }) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard", () => ({ ProviderModelCard: ({ idPrefix }: { idPrefix: string }) => <div data-testid={idPrefix} /> }))

import { OBSERVABILITY_UPDATED_EVENT } from "@/features/observability/constants"
import { useDeliveryHealth, usePrognosticRealtime } from "@/features/prognostic-agent/hooks/usePrognostic"
import { PROGNOSTIC_RUN_EVENT, PROGNOSTIC_SETTINGS_EVENT } from "@/features/prognostic-agent/constants"
import { NewRunDialog } from "@/features/prognostic-agent/components/new-run/NewRunDialog"
import { RunPage } from "@/features/prognostic-agent/components/run/RunPage"
import { EpicSettingsForm } from "@/features/prognostic-agent/components/settings/EpicSettingsForm"
import { PrognosticAgentTab } from "@/features/prognostic-agent/components/settings/PrognosticAgentTab"
import { check, delivery, EPIC, fact, finding, link, report, settings, T1, T2 } from "../../helpers/prognostic"

const RUN = "b".repeat(24)
const epic = { id: EPIC, code: "OPE-9", title: "Épico", color: "#fff", icon: "layers", status: "active" } as unknown as PreviewDto["epic"]
const consumption = { origin: "Chave da API: Gemini", quota: { state: "unknown" as const, message: "Não há como medir a cota.", windows: [] }, pricing: { known: false, message: "Preço desconhecido" } }

const preview = (change: Partial<PreviewDto> = {}): PreviewDto => ({
    epic,
    window: { from: "2026-12-17T12:00:00.000Z", to: "2026-12-24T12:00:00.000Z", previousFrom: "2026-12-10T12:00:00.000Z" },
    deliveries: [delivery(), delivery({ taskId: T2, code: "OPE-2", title: "Filtros" }), delivery({ taskId: "c".repeat(24), code: "OPE-3", title: "Rascunho", selectable: false, publishedAt: null, reason: "Ainda não foi publicada." })],
    dependents: { [T1]: [T2] },
    links: [link({ state: "hypothesis" })],
    settings: { source: "agent", settings: settings() },
    activeRun: null,
    blocked: null,
    ...change,
})
const engine = (change: Partial<EngineStatusDto> = {}): EngineStatusDto => ({ ok: true, reason: null, providerLabel: "Gemini", modelLabel: "Gemini Pro", consumption, limits: settings().limits, ...change })

const run = (change: Partial<RunDetailDto> = {}): RunDetailDto => ({
    id: RUN,
    epic,
    status: "completed",
    stage: "validating",
    message: null,
    engine: "opex",
    model: "gemini-pro",
    window: { from: "2026-12-17T12:00:00.000Z", to: "2026-12-24T12:00:00.000Z" },
    previousFrom: "2026-12-10T12:00:00.000Z",
    deliveries: 1,
    findings: 1,
    proposals: 1,
    usage: { inputTokens: 100, outputTokens: 20, cachedTokens: 0, reasoningTokens: 0, totalTokens: 120, steps: 3 },
    cost: { tableUsd: null, effectiveUsd: null, estimatedUsd: null, note: "Sem preço conhecido." },
    author: "Dono",
    createdAt: "2026-12-24T12:00:00.000Z",
    startedAt: "2026-12-24T12:00:00.000Z",
    finishedAt: "2026-12-24T12:02:00.000Z",
    retryOf: null,
    trigger: "manual",
    comparisons: [],
    appVersion: "1.2.3 (abc)",
    scope: { whole: false, deliveries: [delivery()], excluded: [] },
    config: { source: "epic", settings: settings(), provider: "gemini", providerLabel: "Gemini", model: "gemini-pro", modelLabel: "Gemini Pro", variant: null },
    consumption,
    stages: (["collecting", "analyzing", "validating"] as const).map((id) => ({ id, startedAt: "2026-12-24T12:00:00.000Z", finishedAt: "2026-12-24T12:01:00.000Z", outcome: "ok" as const })),
    steps: [{ at: "2026-12-24T12:00:00.000Z", stage: "analyzing", kind: "model", label: "Passo 1 do agente" }],
    checks: [check()],
    report: report([finding({ hypotheses: ["Consulta lenta no banco."], counterEvidence: [{ text: "O uso não caiu.", facts: ["F1"] }] })]),
    facts: [fact()],
    proposalsList: [{ id: "p1", runId: RUN, epicId: EPIC, taskId: T1, code: "OPE-1", title: "Corrigir a falha", type: "fix", findings: ["A1"], impact: "Menos falhas", risk: "Baixo", effort: "small", expectedResult: "Sem falhas", reassessment: "Repetir em 7 dias", status: "open", createdAt: "2026-12-24T12:02:00.000Z", seenIn: [], brief: null, version: "v1", edited: null, decision: null, operationKey: null, task: null }],
    health: [{ taskId: T1, state: "problem", reason: "Erros ao abrir a lista" }],
    failedStage: null,
    retriedBy: null,
    canCancel: false,
    canRetry: false,
    expiredFacts: {},
    ...change,
})
const health: HealthDto = { taskId: T1, code: "OPE-1", title: "Lista de tarefas", state: "stable", reason: "Sem piora.", result: { state: "stable", reason: "Sem piora.", runId: RUN, at: "2026-12-20T12:00:00.000Z", windowTo: "2026-12-20T12:00:00.000Z", expired: false }, lastAttempt: { runId: "d".repeat(24), status: "failed", at: "2026-12-23T12:00:00.000Z" } }

const reply = (data: unknown) => ({ data: { success: true, data } })
const routes = { get: {} as Record<string, unknown>, post: {} as Record<string, unknown> }
const mount = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>)
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
const refused = (button: HTMLButtonElement) => button.disabled || button.getAttribute("aria-disabled") === "true"

beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    window.history.replaceState(null, "", "/agente-prognostico")
    routes.get = { [`/runs/${RUN}`]: run(), [`/epics/${EPIC}/health`]: [health] }
    routes.post = { "/preview": preview(), "/check": engine(), "/runs": { id: RUN } }
    const serve = (method: "get" | "post") => async (path: string) => {
        const data = routes[method][path.replace("/prognostic-agent", "")]
        if (data instanceof Error) throw data
        return reply(data)
    }
    mocks.get.mockImplementation(serve("get"))
    mocks.post.mockImplementation(serve("post"))
})
afterEach(cleanup)

describe("nova análise", () => {
    const open = async () => {
        mount(<NewRunDialog open epicId={EPIC} onClose={vi.fn()} />)
        await screen.findByRole("checkbox", { name: /OPE-1/ })
    }
    const next = (times = 1) => {
        for (let step = 0; step < times; step++) fireEvent.click(button("Continuar"))
    }
    const started = () => mocks.post.mock.calls.filter(([path]) => path === "/prognostic-agent/runs")

    it("marcar uma entrega traz as que dependem dela; a não publicada fica bloqueada com o motivo", async () => {
        await open()
        const box = (name: RegExp) => screen.getByRole("checkbox", { name })
        expect(box(/OPE-3/).hasAttribute("disabled")).toBe(true)
        expect(screen.getByText("Ainda não foi publicada.")).toBeTruthy()
        fireEvent.click(box(/Escolher todas/))
        expect(refused(button("Continuar"))).toBe(true)
        fireEvent.click(box(/OPE-1/))
        expect([/OPE-1/, /OPE-2/, /OPE-3/].map((name) => box(name).getAttribute("aria-checked"))).toEqual(["true", "true", "false"])
        fireEvent.click(box(/OPE-2/))
        expect(box(/OPE-1/).getAttribute("aria-checked")).toBe("true")
        expect(box(/OPE-2/).getAttribute("aria-checked")).toBe("false")
    })

    it("mostra motor, origem do consumo e limites antes de iniciar e abre a análise criada", async () => {
        await open()
        next()
        expect(screen.getByText("Comparado com")).toBeTruthy()
        next()
        expect(screen.getByText("Abrir a lista")).toBeTruthy()
        next()
        await screen.findByText("Chave da API: Gemini")
        for (const text of ["Gemini · Gemini Pro", "Não há como medir a cota.", "Preço desconhecido", "Sem teto em dólares"]) expect(screen.getByText(text)).toBeTruthy()
        expect(started()).toHaveLength(0)

        fireEvent.click(button(/Iniciar análise/))
        fireEvent.click(button(/Iniciar análise/))
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/agente-prognostico/analises/${RUN}`))
        expect(started()).toHaveLength(1)
        expect(started()[0]![1]).toEqual({ key: expect.any(String), epicId: EPIC, taskIds: [], period: expect.any(String) })
    })

    it("a escolha avulsa vai só nesta análise e a seguinte volta à configuração herdada", async () => {
        const onStarted = vi.fn()
        const start = async (custom: boolean) => {
            mount(<NewRunDialog open epicId={EPIC} taskIds={[T1]} onStarted={onStarted} onClose={vi.fn()} />)
            await screen.findByRole("checkbox", { name: /OPE-1/ })
            next(3)
            await screen.findByText("Chave da API: Gemini")
            const toggle = screen.getByRole("switch", { name: /Configurar só esta análise/ })
            expect(toggle.getAttribute("aria-checked")).toBe("false")
            if (custom) fireEvent.click(toggle)
            await waitFor(() => expect(refused(button(/Iniciar análise/))).toBe(false))
            fireEvent.click(button(/Iniciar análise/))
            await waitFor(() => expect(onStarted).toHaveBeenCalledWith(RUN))
            onStarted.mockClear()
            cleanup()
        }
        await start(true)
        await start(false)
        expect(started().map(([, body]) => (body as { settings?: unknown }).settings)).toEqual([expect.objectContaining({ engine: settings().engine }), undefined])
        expect(mocks.replace).not.toHaveBeenCalled()
    })

    it("motor bloqueado mostra o motivo e não inicia", async () => {
        routes.post["/check"] = engine({ ok: false, reason: 'A cota "5h" acabou.' })
        await open()
        next(3)
        expect((await screen.findByRole("alert")).textContent).toContain('A cota "5h" acabou.')
        expect(refused(button(/Iniciar análise/))).toBe(true)
        fireEvent.click(button(/Iniciar análise/))
        expect(started()).toHaveLength(0)
    })

    it("com análise em andamento no épico, leva até ela", async () => {
        routes.post["/preview"] = preview({ activeRun: { id: RUN, status: "analyzing" } })
        await open()
        expect(screen.getByRole("link", { name: "Acompanhar a análise" }).getAttribute("href")).toBe(`/agente-prognostico/analises/${RUN}`)
        next(3)
        await screen.findByText("Chave da API: Gemini")
        expect(refused(button(/Iniciar análise/))).toBe(true)
    })
})

describe("tempo real", () => {
    it("uma versão publicada relê a saúde aberta; as horas medidas não", async () => {
        const Probe = () => {
            usePrognosticRealtime()
            useDeliveryHealth(EPIC, T1)
            return null
        }
        const path = `/prognostic-agent/epics/${EPIC}/health/${T1}`
        const reads = () => mocks.get.mock.calls.filter(([url]) => url === path).length
        mount(<Probe />)
        await waitFor(() => expect(reads()).toBe(1))
        act(() => mocks.handlers.get(OBSERVABILITY_UPDATED_EVENT)?.({ project: "opex", part: "hours" }))
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
        expect(reads()).toBe(1)
        act(() => mocks.handlers.get(OBSERVABILITY_UPDATED_EVENT)?.({ project: "opex", part: "releases" }))
        await waitFor(() => expect(reads()).toBe(2))
    })
})

describe("página da análise", () => {
    const openTab = async (tab: string) => {
        window.history.replaceState(null, "", `/agente-prognostico/analises/${RUN}?aba=${tab}`)
        mount(<RunPage id={RUN} />)
        await screen.findByText("OPE-9 · Épico")
    }

    it("parou no meio da coleta: mostra a entrega conferida e diz qual ficou sem conferir", async () => {
        routes.get[`/runs/${RUN}`] = run({ status: "cancelled", stage: "collecting", report: null, health: [], scope: { whole: false, deliveries: [delivery(), delivery({ taskId: "2".repeat(24), code: "OPE-2", title: "Quadro" })], excluded: [] } })
        await openTab("visao-geral")
        expect(screen.getByText("Dados suficientes").closest("li")?.textContent).toContain("OPE-1")
        expect(screen.getByText("Não conferida").closest("li")?.textContent).toContain("OPE-2")
    })

    it("em andamento: etapa ao vivo, cancelamento confirmado e releitura pelo aviso do servidor", async () => {
        const active = run({ status: "analyzing", stage: "analyzing", report: null, canCancel: true, finishedAt: null, health: [], stages: [{ id: "collecting", startedAt: "2026-12-24T12:00:00.000Z", finishedAt: "2026-12-24T12:01:00.000Z", outcome: "ok" }, { id: "analyzing", startedAt: "2026-12-24T12:01:00.000Z", finishedAt: null, outcome: null }, { id: "validating", startedAt: null, finishedAt: null, outcome: null }] })
        routes.get[`/runs/${RUN}`] = active
        routes.post[`/runs/${RUN}/cancel`] = run({ status: "cancelled", report: null, canRetry: true })
        await openTab("visao-geral")
        const stages = screen.getByRole("list", { name: "Etapas da análise" })
        expect(within(stages).getByText(/Em andamento/)).toBeTruthy()

        const reads = mocks.get.mock.calls.length
        act(() => mocks.handlers.get(PROGNOSTIC_RUN_EVENT)?.({ id: RUN, epicId: EPIC, status: "analyzing", stage: "analyzing" }))
        await waitFor(() => expect(mocks.get.mock.calls.length).toBeGreaterThan(reads))

        fireEvent.click(button("Cancelar"))
        expect(mocks.post).not.toHaveBeenCalled()
        fireEvent.click(await screen.findByRole("button", { name: "Cancelar análise" }))
        await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`/prognostic-agent/runs/${RUN}/cancel`, {}))
        await screen.findByRole("button", { name: /Tentar de novo/ })
    })

    it("falha diz a etapa e o motivo, e a nova tentativa abre a análise nova", async () => {
        const next = "e".repeat(24)
        routes.get[`/runs/${RUN}`] = run({ status: "failed", report: null, message: "O provedor recusou o pedido.", failedStage: "analyzing", canRetry: true })
        routes.post[`/runs/${RUN}/retry`] = { id: next }
        await openTab("visao-geral")
        expect(screen.getByRole("status").textContent).toContain("O provedor recusou o pedido.")
        fireEvent.click(button(/Tentar de novo/))
        await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(`/agente-prognostico/analises/${next}`))
    })

    it("o último resultado válido continua visível, com o aviso da tentativa que falhou", async () => {
        await openTab("visao-geral")
        expect(await screen.findByText(/Último resultado em/)).toBeTruthy()
        expect(screen.getByText(/não trouxe resultado novo/)).toBeTruthy()
    })

    it("achado separa dados, hipóteses e evidência contrária, e a evidência leva ao mesmo recorte", async () => {
        await openTab("achados")
        for (const title of ["O que os dados mostram", "Hipóteses, ainda não comprovadas", "Evidência contrária", "Por que esta confiança"]) expect(screen.getByRole("heading", { name: title })).toBeTruthy()
        fireEvent.click(button(/Ver evidências/))
        const url = new URL(screen.getAllByRole("link", { name: "Taxa de erro: Abrir a lista" })[0]!.getAttribute("href")!, "https://opex.example")
        expect(url.pathname).toBe("/observabilidade/opex")
        expect(Object.fromEntries(url.searchParams)).toMatchObject({ ambiente: "production", tarefas: T1, operacoes: "tasks.list.read", camada: "action", de: "2026-12-17T00:00:00.000Z" })
        expect(document.body.textContent).toContain("1.000 medições")
    })

    it("evidência original expirada mostra a cópia guardada", async () => {
        routes.get[`/runs/${RUN}`] = run({ expiredFacts: { F1: "partial" } })
        await openTab("metricas")
        expect(document.body.textContent).toContain("original expirado em parte: cópia guardada na análise")
    })

    it("proposta antiga, sem o conteúdo da tarefa, pode ser editada e descartada, mas não aprovada", async () => {
        await openTab("propostas")
        expect(screen.getByText("Corrigir a falha")).toBeTruthy()
        expect(refused(button("Aprovar"))).toBe(true)
        expect(refused(button("Descartar"))).toBe(false)
        fireEvent.click(button("Editar"))
        expect(await screen.findByRole("dialog")).toBeTruthy()
    })

    it("proposta repetida mostra o achado e a meta desta análise e leva à primeira", async () => {
        const first = "d".repeat(24)
        const [proposal] = run().proposalsList
        routes.get[`/runs/${RUN}`] = run({ proposalsList: [{ ...proposal!, runId: first, seenIn: [RUN] }] })
        await openTab("propostas")
        expect(screen.getByText("Erros ao abrir a lista")).toBeTruthy()
        expect(screen.getByRole("link", { name: /Análise de/ }).getAttribute("href")).toContain(`/analises/${first}`)
    })

    it("execução mostra passos, configuração congelada e custo desconhecido, nunca zero", async () => {
        await openTab("execucao")
        for (const text of ["Passo 1 do agente", "1.2.3 (abc)", "Dono", "Sem preço conhecido."]) expect(screen.getByText(text)).toBeTruthy()
        expect(screen.getAllByText("Desconhecido")).toHaveLength(2)
    })

    it("análise inexistente e erro de leitura têm telas próprias", async () => {
        routes.get[`/runs/${RUN}`] = Object.assign(new Error("404"), { isAxiosError: true, response: { status: 404, data: { success: false, error: "Análise não encontrada", code: "RUN_NOT_FOUND" } } })
        mount(<RunPage id={RUN} />)
        expect(await screen.findByText("Análise não encontrada")).toBeTruthy()
        cleanup()
        routes.get[`/runs/${RUN}`] = new Error("500")
        mount(<RunPage id={RUN} />)
        expect(await screen.findByText("Não foi possível carregar a análise")).toBeTruthy()
    })
})

describe("configuração", () => {
    it("padrão do agente: valida os limites e salva o que foi editado", async () => {
        routes.get["/settings"] = { settings: settings(), isDefault: false, updatedAt: null, check: { ok: true, reason: null } }
        mocks.put.mockImplementation(async (_path: string, body: unknown) => reply({ settings: body, isDefault: false, updatedAt: null, check: { ok: true, reason: null } }))
        const onDirty = vi.fn()
        mount(<PrognosticAgentTab onDirtyChange={onDirty} />)
        const minutes = (await screen.findByLabelText("Duração máxima (minutos)")) as HTMLInputElement
        expect(button("Salvar").disabled).toBe(true)
        fireEvent.change(minutes, { target: { value: "0" } })
        await waitFor(() => expect(minutes.getAttribute("aria-invalid")).toBe("true"))
        fireEvent.click(button("Salvar"))
        expect(mocks.put).not.toHaveBeenCalled()
        fireEvent.change(minutes, { target: { value: "15" } })
        await waitFor(() => expect(minutes.getAttribute("aria-invalid")).toBe("false"))
        expect(onDirty).toHaveBeenLastCalledWith(true)
        fireEvent.click(button("Salvar"))
        await waitFor(() => expect(mocks.put).toHaveBeenCalledWith("/prognostic-agent/settings", expect.objectContaining({ limits: expect.objectContaining({ maxMinutes: 15 }) })))
    })

    it("mudança em outra tela relê a configuração sem perder o que está sendo digitado", async () => {
        const dto = (instructions: string, maxSteps: number) => ({ settings: settings({ instructions, limits: { ...settings().limits, maxSteps } }), isDefault: false, updatedAt: null, check: { ok: true, reason: null } })
        routes.get["/settings"] = dto("", 30)
        mount(<PrognosticAgentTab onDirtyChange={vi.fn()} />)
        const text = (await screen.findByLabelText("Instruções adicionais")) as HTMLTextAreaElement
        fireEvent.change(text, { target: { value: "Olhe a lista" } })
        routes.get["/settings"] = dto("Outra", 12)
        act(() => mocks.handlers.get(PROGNOSTIC_SETTINGS_EVENT)?.({ epicId: null }))
        await waitFor(() => expect((screen.getByLabelText("Passos do agente") as HTMLInputElement).value).toBe("12"))
        expect(text.value).toBe("Olhe a lista")
    })

    it("ajuste do épico: usar o padrão apaga o ajuste próprio", async () => {
        routes.get[`/epics/${EPIC}/settings`] = { epicId: EPIC, override: settings({ engine: "opencode" }), inherited: settings(), updatedAt: null }
        mocks.put.mockResolvedValue(reply({ epicId: EPIC, override: null, inherited: settings(), updatedAt: null }))
        mount(<EpicSettingsForm epicId={EPIC} />)
        expect(await screen.findByTestId("prognostic-epic-opencode")).toBeTruthy()
        fireEvent.click(screen.getByRole("switch", { name: /Usar o padrão do agente/ }))
        await waitFor(() => expect(screen.queryByTestId("prognostic-epic-opencode")).toBeNull())
        fireEvent.click(button("Salvar"))
        await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(`/prognostic-agent/epics/${EPIC}/settings`, { settings: null }))
    })
})
