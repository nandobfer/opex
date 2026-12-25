/** @vitest-environment happy-dom */
import React from "react"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MonitorDto, NoticeDto } from "@/features/prognostic-agent/monitor/types"
import type { CycleDto, FindingComparisonDto, LevelDto } from "@/features/prognostic-agent/types"

/** Telas do acompanhamento (OPE-279): ativar com a cobrança autorizada, pausar, avisos, ciclos e encerramento do épico. */

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), remove: vi.fn(), push: vi.fn(), error: vi.fn(), warning: vi.fn(), handlers: new Map<string, (event: unknown) => unknown>() }))

vi.mock("framer-motion", async () => (await import("../../helpers/framer-motion")).framerMotionMock())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }), usePathname: () => "/agente-prognostico", useSearchParams: () => new URLSearchParams() }))
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.error, warning: mocks.warning, info: vi.fn() } }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: { get: mocks.get, post: mocks.post, put: mocks.put, delete: mocks.remove } }))
vi.mock("@/lib/pusher/client", () => ({
    isPusherClientAvailable: () => true,
    acquireChannel: () => ({ bind: (event: string, handler: (event: unknown) => unknown) => void mocks.handlers.set(event, handler), unbind: (event: string) => void mocks.handlers.delete(event) }),
    releaseChannel: () => undefined,
}))

import { CloseEpicDialog } from "@/features/epics/components/dialogs/CloseEpicDialog"
import type { EpicSummaryDto } from "@/features/epics/types"
import { CyclesCard } from "@/features/prognostic-agent/components/cycles/CyclesCard"
import { MonitorCard } from "@/features/prognostic-agent/components/monitor/MonitorCard"
import { usePrognosticToasts } from "@/features/prognostic-agent/hooks/usePrognosticToasts"
import { PROGNOSTIC_MONITOR_EVENT } from "@/features/prognostic-agent/monitor/constants"
import { DEFAULT_MONITOR_CONFIG } from "@/features/prognostic-agent/monitor/schemas"
import { check, EPIC, T1, T2 } from "../../helpers/prognostic"

const RUN = "b".repeat(24)
const FINGERPRINT = "f".repeat(64)
const billing: NonNullable<MonitorDto["billing"]> = { fingerprint: FINGERPRINT, engine: "opex", providerLabel: "Gemini", kind: "usage", accounts: [{ name: "Principal", plan: "Por uso" }], warning: null }
const monitor = (change: Partial<MonitorDto> = {}): MonitorDto => ({
    epicId: EPIC,
    state: "monitoring",
    config: { ...DEFAULT_MONITOR_CONFIG, monthlyTokens: 2_000_000, monthlyUsd: 10 },
    nextAt: "2026-12-30T12:00:00.000Z",
    publicationAt: null,
    wait: null,
    checkedAt: "2026-12-24T12:00:00.000Z",
    checks: [],
    lastRun: null,
    activeRunId: null,
    spend: { from: "2026-12-01T03:00:00.000Z", tokens: 1_000, usd: 0.5, runs: 1 },
    notices: [],
    engine: { ok: true, reason: null, engine: "opex", providerLabel: "Gemini", modelLabel: "Gemini Pro", maxTokens: 400_000, maxCostUsd: 2 } as unknown as MonitorDto["engine"],
    billing,
    authorized: true,
    retry: null,
    usdRequired: true,
    preview: false,
    ...change,
})
const level = (errors: number): LevelDto => ({ count: 1_000, attempts: 1_000, errors, averageMs: 100, p50Ms: null, p95Ms: null, sampling: 1, coverage: { state: "ok", ratio: 1 }, from: "2026-12-10T00:00:00.000Z", to: "2026-12-17T00:00:00.000Z", hours: 144 })
const comparison: FindingComparisonDto = {
    key: `${RUN}:A1`,
    runId: RUN,
    findingId: "A1",
    title: "Erros ao abrir a lista",
    taskId: T1,
    code: "OPE-1",
    severity: "high",
    corrections: [{ taskId: T2, code: "OPE-2", publishedAt: "2026-12-18T12:00:00.000Z" }],
    window: { from: "2026-12-18T12:00:00.000Z", to: "2026-12-24T12:00:00.000Z", hours: 144 },
    releases: ["1.0.1"],
    result: "regression",
    reason: "Piorou em relação ao nível do achado.",
    measures: [{ projectId: "opex", operation: "tasks.list.read", label: "Abrir a lista", metric: "error_rate", before: level(5), problem: level(80), after: level(200), result: "regression", reason: "Piorou." }],
} as unknown as FindingComparisonDto
const cycle = (change: Partial<CycleDto> = {}): CycleDto =>
    ({
        number: 1,
        runId: RUN,
        trigger: "schedule",
        window: { from: "2026-12-10T00:00:00.000Z", to: "2026-12-17T00:00:00.000Z" },
        findings: 1,
        tasks: [{ id: T2, code: "OPE-2", title: "Corrigir a lista", delivered: true, cancelled: false }],
        openProposals: 0,
        endedAt: "2026-12-24T12:00:00.000Z",
        comparisons: [comparison],
        durationMs: 60_000,
        cost: { tableUsd: 0.1, effectiveUsd: 0.1, estimatedUsd: null, note: null },
        createdAt: "2026-12-17T00:00:00.000Z",
        ...change,
    }) as unknown as CycleDto

const reply = (data: unknown) => ({ data: { success: true, data } })
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
const refused = (item: HTMLButtonElement) => item.disabled || item.getAttribute("aria-disabled") === "true"
let current: MonitorDto

beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    current = monitor()
    mocks.get.mockImplementation(async (path: string) => reply(path.endsWith("/cycles") ? [cycle(), cycle({ number: 2, runId: "c".repeat(24), endedAt: null, tasks: [], comparisons: [], openProposals: 2 })] : current))
    mocks.put.mockImplementation(async () => reply(monitor()))
    mocks.post.mockImplementation(async () => reply(current))
})
afterEach(cleanup)

describe("acompanhamento do épico", () => {
    it("desativado: só ativa com orçamento e cobrança autorizada, e envia a origem que o dono viu", async () => {
        current = monitor({ state: "disabled", config: null, authorized: false, nextAt: null })
        render(<MonitorCard epicId={EPIC} />, { wrapper })
        fireEvent.click(await screen.findByRole("button", { name: "Acompanhar" }))
        expect(refused(button("Ativar"))).toBe(true)
        fireEvent.click(screen.getByRole("checkbox", { name: /Autorizo análises automáticas/ }))
        fireEvent.click(button("Ativar"))
        expect(await screen.findByText("Informe o orçamento de tokens")).toBeTruthy()
        expect(mocks.put).not.toHaveBeenCalled()
        fireEvent.change(screen.getByLabelText("Orçamento mensal de tokens"), { target: { value: "2000000" } })
        fireEvent.change(screen.getByLabelText("Orçamento mensal em dólares"), { target: { value: "10" } })
        fireEvent.click(button("Ativar"))
        await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(`/prognostic-agent/epics/${EPIC}/monitor`, { billing: FINGERPRINT, config: expect.objectContaining({ environment: "production", frequencyDays: 7, afterPublication: true, monthlyTokens: 2_000_000, monthlyUsd: 10 }) }))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    })

    it("mostra por que a análise não rodou e o que falta em cada entrega", async () => {
        current = monitor({ state: "collecting", wait: { reason: "evidence", message: "Faltam medições em 1 entrega.", nextAt: "2026-12-24T18:00:00.000Z" }, checks: [check({ ready: false, count: 4, missing: [{ code: "sample", message: "4 de 30 medições." }] as never })] })
        render(<MonitorCard epicId={EPIC} />, { wrapper })
        expect((await screen.findByRole("status")).textContent).toContain("Faltam dados: Faltam medições em 1 entrega.")
        expect(screen.getByRole("list", { name: "O que falta em cada entrega" }).textContent).toContain("4 de 30 medições.")
        expect(screen.getByText("Coletando dados")).toBeTruthy()
    })

    it("cobrança que mudou só volta a valer depois da nova autorização", async () => {
        current = monitor({ authorized: false, nextAt: null, wait: { reason: "billing", message: "A chave mudou.", nextAt: null } })
        render(<MonitorCard epicId={EPIC} />, { wrapper })
        expect(refused(await screen.findByRole("button", { name: "Autorizar cobrança" }) as HTMLButtonElement)).toBe(true)
        fireEvent.click(screen.getByRole("checkbox", { name: /Autorizo/ }))
        fireEvent.click(button("Autorizar cobrança"))
        await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`/prognostic-agent/epics/${EPIC}/monitor/authorize`, { billing: FINGERPRINT }))
    })

    it.each([
        ["reautorizar", "Autorizar cobrança", {}],
        ["ativar", "Ativar", { state: "disabled" }],
    ] as const)("%s: a origem trocada com a caixa marcada pede novo aceite", async (_, action, change) => {
        current = monitor({ authorized: false, ...change })
        render(<MonitorCard epicId={EPIC} />, { wrapper })
        if (action === "Ativar") fireEvent.click(await screen.findByRole("button", { name: "Acompanhar" }))
        const box = () => screen.getByRole("checkbox", { name: /Autorizo/ }) as HTMLInputElement
        const checked = () => box().getAttribute("aria-checked") === "true" || box().checked
        await screen.findByRole("button", { name: action })
        fireEvent.click(box())
        expect(checked()).toBe(true)
        expect(refused(button(action))).toBe(false)
        const other = "e".repeat(64)
        current = monitor({ authorized: false, ...change, billing: { ...billing, fingerprint: other, accounts: [{ name: "Outra chave", plan: "Por uso" }] } })
        await act(async () => void (await mocks.handlers.get(PROGNOSTIC_MONITOR_EVENT)!({ epicId: EPIC })))
        expect((await screen.findAllByText(/Outra chave/)).length).toBeGreaterThan(0)
        expect(checked()).toBe(false)
        expect(refused(button(action))).toBe(true)
        fireEvent.click(button(action))
        expect(mocks.post).not.toHaveBeenCalled()
        expect(mocks.put).not.toHaveBeenCalled()
        fireEvent.click(box())
        expect(refused(button(action))).toBe(false)
        if (action === "Ativar") return
        fireEvent.click(button(action))
        await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`/prognostic-agent/epics/${EPIC}/monitor/authorize`, { billing: other }))
    })

    it("tentativa pendente com a configuração anterior aparece separada do próximo ciclo", async () => {
        current = monitor({ authorized: false, retry: { providerLabel: "Anthropic", modelLabel: "Claude" } })
        render(<MonitorCard epicId={EPIC} />, { wrapper })
        expect(await screen.findByText(/Anthropic · Claude/)).toBeTruthy()
        expect(screen.getByText("Nova tentativa pendente")).toBeTruthy()
        expect(screen.getByText("Próximo ciclo").parentElement!.textContent).toContain("Gemini · Gemini Pro")
        expect(screen.getByText(/cobrança do próximo ciclo mudou/)).toBeTruthy()
    })

    it("origem que não pôde ser lida não é mostrada como trocada", async () => {
        current = monitor({ authorized: false, billing: null })
        render(<MonitorCard epicId={EPIC} />, { wrapper })
        expect(await screen.findByText(/A sua autorização não mudou/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Autorizar cobrança" })).toBeNull()
    })

    it("pausar aparece na hora e volta atrás quando o servidor recusa", async () => {
        let refuse: (error: Error) => void = () => undefined
        mocks.post.mockImplementation(() => new Promise((_, reject) => (refuse = reject)))
        render(<MonitorCard epicId={EPIC} />, { wrapper })
        fireEvent.click(await screen.findByRole("button", { name: "Pausar" }))
        expect(await screen.findByRole("button", { name: "Retomar" })).toBeTruthy()
        await act(async () => refuse(new Error("recusado")))
        expect(await screen.findByRole("button", { name: "Pausar" })).toBeTruthy()
        expect(mocks.error).toHaveBeenCalled()
    })

    it("épico arquivado não oferece ativar", async () => {
        current = monitor({ state: "disabled" })
        render(<MonitorCard epicId={EPIC} archived />, { wrapper })
        expect(await screen.findByText(/épico arquivado não é acompanhado/i)).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Acompanhar" })).toBeNull()
    })
})

describe("avisos em qualquer tela", () => {
    const notice: NoticeDto = { key: `regression|${RUN}:A1|r2`, kind: "regression", title: "Regressão em OPE-1", message: "A taxa de erro subiu.", severity: "high", runId: RUN, findingId: "A1", at: "2026-12-24T12:00:00.000Z" }

    it("o mesmo aviso aparece uma vez e leva à comparação da correção", async () => {
        current = monitor({ notices: [notice] })
        renderHook(() => usePrognosticToasts(), { wrapper })
        const send = (event: unknown) => act(async () => void (await mocks.handlers.get(PROGNOSTIC_MONITOR_EVENT)!(event)))
        await send({ epicId: EPIC })
        expect(mocks.error).not.toHaveBeenCalled()
        await send({ epicId: EPIC, notice: notice.key })
        await send({ epicId: EPIC, notice: notice.key })
        expect(mocks.error).toHaveBeenCalledTimes(1)
        const [title, options] = mocks.error.mock.calls[0] as [string, { action: { onClick: () => void } }]
        expect(title).toBe("Regressão em OPE-1")
        options.action.onClick()
        expect(mocks.push).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`${RUN}.*correcoes#achado-${RUN}-A1$`)))
    })
})

describe("ciclos de evolução", () => {
    it("mostra os ciclos do mais novo para o mais antigo, com o resultado de cada correção", async () => {
        render(<CyclesCard epicId={EPIC} />, { wrapper })
        const links = await screen.findAllByRole("link", { name: /^Ciclo \d$/ })
        expect(links.map(({ textContent }) => textContent)).toEqual(["Ciclo 2", "Ciclo 1"])
        expect(screen.getByText("Aberto")).toBeTruthy()
        expect(screen.getByText(/2 propostas em aberto/)).toBeTruthy()
        fireEvent.click(button(/Ver o resultado das correções \(1\)/))
        expect(await screen.findByRole("heading", { name: "Erros ao abrir a lista" })).toBeTruthy()
        expect(screen.getAllByText("Regressão").length).toBeGreaterThan(0)
        expect(screen.getByText(/Outras mudanças delas também podem ter influenciado/)).toBeTruthy()
    })
})

describe("encerrar o épico", () => {
    const epic = (monitoring: EpicSummaryDto["monitoring"]) => ({ code: "OPE-9", columnKey: null, monitoring }) as unknown as EpicSummaryDto
    const open = (mode: "conclude" | "archive", monitoring: EpicSummaryDto["monitoring"]) => {
        const onConfirm = vi.fn()
        render(<CloseEpicDialog epic={epic(monitoring)} mode={mode} columns={[]} remaining={0} pending={false} onConfirm={onConfirm} onClose={vi.fn()} />, { wrapper })
        return onConfirm
    }

    it("ao concluir, o dono escolhe manter ou não o acompanhamento", () => {
        const onConfirm = open("conclude", "monitoring")
        fireEvent.click(screen.getByRole("checkbox", { name: "Manter o acompanhamento" }))
        fireEvent.click(button("Concluir épico"))
        expect(onConfirm).toHaveBeenCalledWith("conclude", { removeColumn: false, moveRemainingTo: null, keepMonitoring: false })
    })

    it("arquivar avisa que o acompanhamento é desativado; sem acompanhamento, nada disso aparece", () => {
        open("archive", "paused")
        expect(screen.getByText(/O acompanhamento é desativado/)).toBeTruthy()
        cleanup()
        const onConfirm = open("conclude", "disabled")
        expect(screen.queryByRole("checkbox", { name: "Manter o acompanhamento" })).toBeNull()
        fireEvent.click(button("Concluir épico"))
        expect(onConfirm).toHaveBeenCalledWith("conclude", { removeColumn: false, moveRemainingTo: null })
    })
})
