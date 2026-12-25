import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PermissionRule } from "@/features/prognostic-agent/permission-policy"

/**
 * Motor OpenCode no host e MCP temporário (OPE-277): a sessão só recebe mensagem depois de o isolamento ser conferido, ferramenta
 * de fora encerra a análise e o segredo abre apenas a própria análise, enquanto ela roda.
 */

const RUN = "a".repeat(24)
const SERVER = `opex_prognostico_${RUN}`

const host = vi.hoisted(() => ({
    status: "connected",
    /** Troca o que o host devolve na releitura da sessão. */
    reread: null as null | ((created: { permissions: unknown[]; directory: string }) => { permissions: unknown[]; directory: string }),
    created: null as null | { permissions: unknown[]; location: { directory: string }; metadata: unknown },
    script: null as null | ((hooks: Record<string, (value: unknown) => unknown>) => Promise<void> | void),
    outcome: { outcome: "succeeded", text: "relatório", message: null as string | null } as Record<string, unknown>,
    calls: [] as string[],
    sessions: [] as { id: string; directory: string; metadata: unknown }[],
    /** O que acontece com a resposta da criação. */
    create: "ok" as "ok" | "lost" | "late",
    model: [] as string[],
    /** Processo do host. */
    pid: 100,
    added: [] as { server: string; config: { url: string; headers: Record<string, string>; codemode: boolean } }[],
    turns: [] as { text: string; signal: AbortSignal }[],
    replies: [] as unknown[],
    commands: [] as string[],
    failRemove: false,
    read: vi.fn(),
}))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: {} }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock("@/lib/db/models/Prognostic", async () => (await import("../../helpers/prognostic")).prognosticModels())
vi.mock("@/lib/db/models/Observability", async () => ({ ObservabilityGrant: (await import("../../helpers/memory-model")).memoryModel() }))
vi.mock("@/lib/db/models/DevTask", async () => ({ DevTask: (await import("../../helpers/memory-model")).memoryModel() }))
vi.mock("@/lib/db/models/Epic", async () => ({ TaskDelivery: (await import("../../helpers/memory-model")).memoryModel() }))
vi.mock("@/features/github/client", () => ({ githubGetWithPublicFallback: vi.fn() }))
vi.mock("@/features/observability/server/contract", () => ({ runObservabilityRead: host.read }))
vi.mock("@/features/ai/server/self-memory/mcp", () => ({ opexPublicBaseUrl: async () => "https://opex.example" }))
vi.mock("@/features/opencode-resources/server/host", () => ({
    openHost: async () => ({ home: "/home/dono/" }),
    runOrFail: async (_host: unknown, command: string) => void host.commands.push(command),
}))
vi.mock("@/lib/ai/opencode-run", () => ({
    runAgentTurn: async (_client: unknown, input: { text: string; signal: AbortSignal }, hooks: Record<string, (value: unknown) => unknown>) => {
        host.calls.push("turn")
        host.turns.push(input)
        await host.script?.(hooks)
        return input.signal.aborted ? { outcome: "interrupted", text: "", message: "interrompido" } : host.outcome
    },
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client", () => ({
    getOpencodeClient: async () => ({
        server: { info: async () => ({ pid: host.pid, hostname: "servidor" }) },
        mcp: {
            list: async () => ({ data: host.added.map(({ server }) => ({ name: server, status: { status: host.status } })) }),
            add: async (input: (typeof host.added)[number]) => {
                host.calls.push("mcp.add")
                host.added.push(input)
            },
            remove: async ({ server }: { server: string }) => {
                if (host.failRemove) throw new Error("host fora do ar")
                host.calls.push("mcp.remove")
                host.added = host.added.filter((item) => item.server !== server)
            },
        },
        session: {
            create: async (input: NonNullable<typeof host.created>) => {
                host.calls.push("session.create")
                host.created = input
                const session = { id: "ses_1", directory: input.location.directory, metadata: input.metadata }
                if (host.create !== "late") host.sessions.push(session)
                if (host.create !== "ok") throw new Error("tempo esgotado: marcador-secreto")
                return { id: session.id }
            },
            list: async ({ directory }: { directory: string }) => ({ data: host.sessions.filter((session) => session.directory === directory) }),
            get: async () => {
                const { permissions, location } = host.created!
                const seen = host.reread?.({ permissions, directory: location.directory }) ?? { permissions, directory: location.directory }
                return { permissions: seen.permissions, location: { directory: seen.directory } }
            },
            interrupt: async () => undefined,
            remove: async ({ sessionID }: { sessionID: string }) => {
                host.calls.push("session.remove")
                host.sessions = host.sessions.filter(({ id }) => id !== sessionID)
            },
            instructions: { entry: { put: async () => void host.calls.push("instructions") } },
        },
        permission: { reply: async (input: unknown) => void host.replies.push(input) },
    }),
}))

import { ObservabilityGrant } from "@/lib/db/models/Observability"
import type { IPrognosticRun } from "@/lib/db/models/Prognostic"
import { isPublicPath, resolveAuthDecision } from "@/features/auth/paths"
import { isOwnTool, samePermissions, sessionPermissions } from "@/features/prognostic-agent/permission-policy"
import { openOpencodeEngine } from "@/features/prognostic-agent/server/engines/opencode"
import type { EngineInput, StopError } from "@/features/prognostic-agent/server/engines/types"
import { handlePrognosticMcpRequest } from "@/features/prognostic-agent/server/mcp"
import { releaseResources } from "@/features/prognostic-agent/server/resources"
import { saveResources, toolContextOf } from "@/features/prognostic-agent/server/store"
import { check, compareEnvelope, DAY, delivery, EPIC, objectId, prognosticDb, resetPrognostic, settings } from "../../helpers/prognostic"

const run = () => prognosticDb.runs.docs[0] as unknown as IPrognosticRun
const grants = (ObservabilityGrant as unknown as { docs: { revokedAt: Date | null; expiresAt: Date }[] }).docs

async function seedRun(change: Record<string, unknown> = {}) {
    const to = new Date()
    await prognosticDb.runs.create({
        _id: RUN,
        epicId: EPIC,
        activationId: "at1",
        status: "analyzing",
        stage: "analyzing",
        steps: [],
        reads: { read: 0, code: 0 },
        scope: { whole: true, deliveries: [delivery()], excluded: [] },
        window: { from: new Date(to.getTime() - 7 * DAY), to, previousFrom: new Date(to.getTime() - 14 * DAY) },
        checks: [check()],
        config: { source: "agent", engine: "opencode", provider: null, model: "anthropic/claude", variant: "high", settings: settings({ engine: "opencode" }) },
        resources: { grantId: null, mcpName: null, sessionId: null, sessionRequestedAt: null, directory: null },
        ...change,
    })
}

function engineInput(limits: Partial<ReturnType<typeof settings>["limits"]> = {}) {
    const controller = new AbortController()
    const spent = { steps: 0, tokens: 0 }
    const stop = vi.fn((reason: StopError) => controller.abort(reason))
    const base = run()
    const input: EngineInput = {
        runId: RUN,
        code: "OPE-9",
        config: { ...base.config, settings: { ...base.config.settings, limits: { ...base.config.settings.limits, ...limits } } } as EngineInput["config"],
        instructions: (name) => name("read_observability"),
        context: toolContextOf(base, controller.signal),
        spent,
        onUsage: async ({ totalTokens }) => {
            spent.steps++
            spent.tokens += totalTokens
        },
        beginCall: async () => void host.model.push("registro"),
        endCall: async () => void host.model.push("consumo"),
        saveResources: async (patch) => void (await saveResources(base, patch)),
        signal: controller.signal,
        stop,
    }
    return { input, stop, spent }
}

const usage = { costUsd: 0.01, tokens: { input: 100, output: 20, reasoning: 5, cacheRead: 10, cacheWrite: 0 } }
const tokenOf = () => host.added[0]!.config.headers.Authorization!

beforeEach(async () => {
    Object.assign(host, { status: "connected", reread: null, created: null, script: null, outcome: { outcome: "succeeded", text: "relatório", message: null }, calls: [], added: [], turns: [], replies: [], commands: [], failRemove: false, sessions: [], create: "ok", model: [], pid: 100 })
    host.read.mockReset().mockResolvedValue(compareEnvelope())
    grants.length = 0
    resetPrognostic()
    await seedRun()
})

describe("sessão isolada", () => {
    it("nega tudo e libera só as leituras da análise, em pasta própria e vazia, antes da primeira mensagem", async () => {
        const { input } = engineInput()
        const engine = await openOpencodeEngine(input)
        const directory = `/home/dono/opex-prognostico/${RUN}`
        expect(host.commands[0]).toContain(directory)
        expect(host.created).toMatchObject({ location: { directory }, metadata: { app: "opex", kind: "prognostic-agent", runId: RUN } })
        const server = host.added[0]!.server
        expect(host.created?.permissions).toEqual([
            { action: "*", resource: "*", effect: "deny" },
            { action: `${server}_read_observability`, resource: "*", effect: "allow" },
            { action: `${server}_read_delivery`, resource: "*", effect: "allow" },
        ])
        expect(host.added[0]).toMatchObject({ config: { url: `https://opex.example/api/prognostic-agent/mcp/${RUN}`, codemode: false } })
        expect(host.calls).not.toContain("turn")
        expect(await engine.ask("analise")).toBe("relatório")
        expect(host.turns[0]?.text).toBe("analise")
        // O segredo nunca fica na análise.
        expect(JSON.stringify(run())).not.toContain(tokenOf().slice(-20))
    })

    it.each([
        ["regra a mais", (seen: { permissions: unknown[]; directory: string }) => ({ ...seen, permissions: [...seen.permissions, { action: "bash", resource: "*", effect: "allow" }] })],
        ["regras ausentes", (seen: { permissions: unknown[]; directory: string }) => ({ ...seen, permissions: [] })],
        ["outra pasta", (seen: { permissions: unknown[]; directory: string }) => ({ ...seen, directory: "/home/dono/code/opex" })],
    ])("isolamento não confirmado (%s) bloqueia sem enviar mensagem", async (_name, reread) => {
        host.reread = reread
        await expect(openOpencodeEngine(engineInput().input)).rejects.toMatchObject({ kind: "isolation" })
        expect(host.calls).not.toContain("turn")
        expect(host.calls).not.toContain("instructions")
    })

    it("MCP que não conecta encerra antes de criar a sessão", async () => {
        host.status = "failed"
        await expect(openOpencodeEngine(engineInput().input)).rejects.toMatchObject({ kind: "engine" })
        expect(host.calls).toEqual(["mcp.add"])
    })

    it("teto em dólares não é aceito no host", async () => {
        await expect(openOpencodeEngine(engineInput({ maxCostUsd: 1 }).input)).rejects.toMatchObject({ kind: "limit" })
        expect(host.calls).toEqual([])
    })
})

describe("turno vigiado", () => {
    it("ferramenta de fora encerra a análise inteira; as da análise seguem", async () => {
        const { input, stop } = engineInput()
        const engine = await openOpencodeEngine(input)
        const server = host.added[0]!.server
        host.script = ({ publish }) => void publish!({ type: "tool", name: `${server}_read_observability` })
        await expect(engine.ask("a")).resolves.toBe("relatório")
        host.script = ({ publish }) => void publish!({ type: "tool", name: "bash" })
        await expect(engine.ask("b")).rejects.toMatchObject({ kind: "isolation" })
        expect(stop).toHaveBeenCalledWith(expect.objectContaining({ kind: "isolation" }))
    })

    it("pedido de permissão é sempre recusado", async () => {
        const engine = await openOpencodeEngine(engineInput().input)
        host.script = async ({ onPermission }) => void (await onPermission!({ id: "p1" }))
        await engine.ask("a")
        expect(host.replies).toEqual([expect.objectContaining({ sessionID: "ses_1", requestID: "p1", decision: "reject" })])
    })

    it("conta o cache e o raciocínio no consumo e para no limite", async () => {
        const { input, spent } = engineInput({ maxSteps: 2 })
        const engine = await openOpencodeEngine(input)
        host.script = async ({ onStep }) => {
            await onStep!(usage)
            await onStep!(usage)
        }
        await expect(engine.ask("a")).rejects.toMatchObject({ kind: "limit" })
        expect(spent).toEqual({ steps: 2, tokens: 270 })
        await expect(engine.ask("corrija")).rejects.toMatchObject({ kind: "limit" })
        expect(host.turns).toHaveLength(1)
    })
})

describe("falhas do host", () => {
    it("o texto do host e do provedor nunca vira mensagem da análise", async () => {
        host.create = "lost"
        const messages = [await openOpencodeEngine(engineInput().input).catch((error: Error) => error.message)]
        host.create = "ok"
        for (const change of [{ limited: true }, { failure: "model" }, { failure: null }]) {
            host.outcome = { outcome: "failed", text: "", message: "erro: marcador-secreto", ...change }
            const engine = await openOpencodeEngine(engineInput().input)
            messages.push(await engine.ask("a").catch((error: Error) => error.message))
        }
        expect(messages).toEqual([expect.stringContaining("OpenCode no host indisponível"), expect.stringContaining("limite de uso"), expect.stringContaining("O modelo encerrou"), expect.stringContaining("antes do fim")])
        expect(messages.join(" ")).not.toContain("marcador-secreto")
    })

    it("só o turno que terminou por conta própria confirma o consumo", async () => {
        const engine = await openOpencodeEngine(engineInput().input)
        await engine.ask("a")
        host.outcome = { outcome: "failed", text: "", message: "x" }
        await expect(engine.ask("b")).rejects.toMatchObject({ kind: "engine" })
        expect(host.model).toEqual(["registro", "consumo", "registro"])
    })
})

describe("limpeza", () => {
    it("revoga a concessão e remove sessão, MCP e pasta", async () => {
        await openOpencodeEngine(engineInput().input)
        expect(await releaseResources(RUN, run().resources)).toBe(true)
        expect(grants[0]?.revokedAt).toBeInstanceOf(Date)
        expect(host.calls.slice(-2)).toEqual(["session.remove", "mcp.remove"])
        expect(host.commands.at(-1)).toContain("rmdir")
        expect(run().resources).toEqual({ grantId: null, mcpName: null, sessionId: null, sessionRequestedAt: null, directory: null })
    })

    it("sessão criada cuja resposta se perdeu é achada pela identidade da análise e removida, sem tocar nas outras", async () => {
        host.create = "lost"
        await expect(openOpencodeEngine(engineInput().input)).rejects.toMatchObject({ kind: "engine" })
        expect(run().resources).toMatchObject({ sessionId: null, sessionRequestedAt: expect.any(String) })
        const { directory } = host.sessions[0]!
        const other = { id: "ses_2", directory, metadata: { app: "opex", kind: "prognostic-agent", runId: objectId(5) } }
        host.sessions.push(other)
        expect(await releaseResources(RUN, run().resources)).toBe(true)
        expect(host.sessions).toEqual([other])
        expect(run().resources).toMatchObject({ sessionRequestedAt: null, directory: null })
    })

    it("sessão que ainda não apareceu no host continua sendo procurada, por mais que demore", async () => {
        host.create = "late"
        await expect(openOpencodeEngine(engineInput().input)).rejects.toMatchObject({ kind: "engine" })
        expect(await releaseResources(RUN, run().resources)).toBe(false)
        expect(run().resources).toMatchObject({ sessionRequestedAt: expect.any(String), directory: expect.any(String) })
        // Dias depois, no mesmo processo, a lista vazia ainda não prova que a criação não vai terminar.
        run().resources.sessionRequestedAt = new Date(Date.now() - 3 * DAY).toISOString()
        expect(await releaseResources(RUN, run().resources)).toBe(false)
        expect(run().resources).toMatchObject({ sessionRequestedAt: expect.any(String), directory: expect.any(String) })
        host.sessions.push({ id: "ses_1", directory: run().resources.directory!, metadata: host.created!.metadata })
        expect(await releaseResources(RUN, run().resources)).toBe(true)
        expect(host.sessions).toEqual([])
        expect(run().resources).toMatchObject({ sessionRequestedAt: null, sessionServer: null, directory: null })
    })

    it("sessão nunca criada: a busca termina quando o processo do host que recebeu o pedido acaba", async () => {
        host.create = "late"
        await expect(openOpencodeEngine(engineInput().input)).rejects.toMatchObject({ kind: "engine" })
        expect(await releaseResources(RUN, run().resources)).toBe(false)
        host.pid = 200
        expect(await releaseResources(RUN, run().resources)).toBe(true)
        expect(run().resources).toMatchObject({ sessionRequestedAt: null, sessionServer: null, directory: null })
    })

    it("o que falhou continua registrado para a próxima limpeza", async () => {
        await openOpencodeEngine(engineInput().input)
        host.failRemove = true
        expect(await releaseResources(RUN, run().resources)).toBe(false)
        expect(run().resources).toMatchObject({ grantId: null, sessionId: null, mcpName: expect.any(String), directory: expect.any(String) })
        expect(grants[0]?.revokedAt).toBeInstanceOf(Date)
        host.failRemove = false
        expect(await releaseResources(RUN, run().resources)).toBe(true)
    })
})

describe("MCP temporário", () => {
    const call = (authorization: string | null, body: unknown, runId = RUN) => handlePrognosticMcpRequest(new Request("https://opex.example/mcp", { method: "POST", headers: authorization ? { authorization } : {}, body: JSON.stringify(body) }), runId)
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" }
    const read = (args: Record<string, unknown>) => ({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read_observability", arguments: args } })
    const open = async () => {
        await openOpencodeEngine(engineInput().input)
        return tokenOf()
    }

    it("oferece só leituras, no escopo da análise", async () => {
        const token = await open()
        const { result } = (await (await call(token, list)).json()) as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } }
        expect(result.tools.map(({ name }) => name)).toEqual(["read_observability", "read_delivery"])
        expect(result.tools.every(({ annotations }) => annotations.readOnlyHint)).toBe(true)
        const answer = JSON.stringify(await (await call(token, read({ query: "compare", project: "opex", environment: "production", period: "7d" }))).json())
        expect(answer).toContain("F1")
        expect(host.read.mock.calls[0]?.[1]).toMatchObject({ kind: "grant", projects: ["opex"], environments: ["production"] })
    })

    it("recusa filtro de tarefa ou épico fora da análise, sem ler nada", async () => {
        const token = await open()
        for (const filter of [{ tasks: [objectId(77)] }, { epics: [objectId(78)] }]) {
            const answer = JSON.stringify(await (await call(token, read({ query: "compare", project: "opex", environment: "production", period: "7d", ...filter }))).json())
            expect(answer).toContain("OUT_OF_SCOPE")
        }
        expect(host.read).not.toHaveBeenCalled()
    })

    it("sem segredo, com outro segredo, vencido, revogado, de outra análise ou depois do fim: 401", async () => {
        const token = await open()
        const denied = async (authorization: string | null, runId = RUN) => expect((await call(authorization, list, runId)).status).toBe(401)
        expect((await call(token, list)).status).toBe(200)
        await denied(null)
        await denied(`${token.slice(0, -4)}xxxx`)
        await denied(token, objectId(3))
        await denied(token, "../outra")

        const grant = grants[0]!
        const { expiresAt } = grant
        grant.expiresAt = new Date(Date.now() - 1)
        await denied(token)
        Object.assign(grant, { expiresAt, revokedAt: new Date() })
        await denied(token)
        grant.revokedAt = null
        run().status = "cancelled"
        await denied(token)
    })

    it("só o caminho do MCP abre sem sessão; o resto do agente é do dono", () => {
        expect(isPublicPath(`/api/prognostic-agent/mcp/${RUN}`)).toBe(true)
        const client = { kind: "client" } as Parameters<typeof resolveAuthDecision>[1]
        for (const path of ["/api/prognostic-agent/runs", `/api/prognostic-agent/runs/${RUN}`, "/api/prognostic-agent/settings", "/api/prognostic-agent/mcpx"]) {
            expect(resolveAuthDecision(path, null).action, path).toBe("unauthorized")
            expect(resolveAuthDecision(path, client).action, path).toBe("unauthorized")
        }
        expect(resolveAuthDecision("/agente-prognostico", client)).toEqual({ action: "redirect", redirectTo: "/cliente" })
    })
})

describe("política", () => {
    it("a comparação exige as mesmas regras na mesma ordem", () => {
        const rules = sessionPermissions(SERVER, ["read_delivery"])
        expect(samePermissions(rules, structuredClone(rules))).toBe(true)
        expect(samePermissions(rules, [...rules].reverse())).toBe(false)
        expect(samePermissions(rules, null)).toBe(false)
        expect(samePermissions(rules, rules.map((rule): PermissionRule => ({ ...rule, effect: "allow" })))).toBe(false)
        expect(isOwnTool(`${SERVER}_read_delivery`, SERVER, ["read_delivery"])).toBe(true)
        expect(isOwnTool("outro_read_delivery", SERVER, ["read_delivery"])).toBe(false)
    })
})
