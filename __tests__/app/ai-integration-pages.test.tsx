/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

const mocks = vi.hoisted(() => ({
    notFound: vi.fn(() => {
        throw new Error("NEXT_NOT_FOUND")
    }),
    redirect: vi.fn((to: string) => {
        throw new Error(`NEXT_REDIRECT ${to}`)
    }),
    getDefinition: vi.fn<(id: string) => Promise<{ id: string; path?: string } | undefined>>(async () => undefined),
}))

vi.mock("next/navigation", () => ({ notFound: mocks.notFound, redirect: mocks.redirect }))
vi.mock("@/lib/integrations/runtime", () => ({}))
vi.mock("@nandobfer/integracoes/server", () => ({ getDefinition: mocks.getDefinition }))
vi.mock("@/features/integrations/components/IntegrationsCentralPage", () => ({
    IntegrationsCentralPage: ({ slug }: { slug: string[] }) => <div data-testid="central">{slug.join("/") || "(lista)"}</div>,
}))

import IntegracoesPage from "@/app/(app)/integracoes/[[...slug]]/page"
import { hasCustomIntegrationPath, INTEGRATION_IDS, integrationPath, integrationsRegistry } from "@/features/integrations/registry/definitions"

const open = async (slug?: string[], query: Record<string, string> = {}) => render(await IntegracoesPage({ params: Promise.resolve(slug ? { slug } : {}), searchParams: Promise.resolve(query) }))

afterEach(() => {
    cleanup()
    vi.clearAllMocks()
})

/**
 * A página catch-all `/integracoes/[[...slug]]` atende a central inteira pelo registro do Opex:
 * lista, página de cada integração, provedores de IA (em `provedores-ia/<provedor>` desde a OPE-230), páginas
 * próprias (centrais, clientes) e os caminhos legados.
 */
describe("página catch-all das integrações", () => {
    it("toda integração com rota própria é atendida pelo registro (sem página estática)", () => {
        for (const id of INTEGRATION_IDS.filter(hasCustomIntegrationPath)) {
            const segments = integrationPath(id).split("/").filter(Boolean).slice(1)
            expect(integrationsRegistry.match(segments), `${id} → ${integrationPath(id)}`).toEqual({ kind: "integration", id, rest: [] })
        }
    })

    it("sem segmentos abre a lista", async () => {
        await open()
        expect(screen.getByTestId("central").textContent).toBe("(lista)")
    })

    it.each([
        ["opencode", "ai_opencode"],
        ["gemini", "ai_gemini"],
        ["anthropic", "ai_anthropic"],
        ["openai", "ai_openai"],
        ["deepseek", "ai_deepseek"],
        ["opencode-go", "ai_opencode_go"],
        ["command-code", "ai_command_code"],
        ["jev", "ai_jev"],
        ["vercel-gateway", "ai_vercel_gateway"],
    ])("/integracoes/provedores-ia/%s abre a integração %s; o caminho antigo /integracoes/ia/%s redireciona", async (provider, id) => {
        expect(integrationsRegistry.match(["provedores-ia", provider])).toEqual({ kind: "integration", id, rest: [] })
        await open(["provedores-ia", provider])
        expect(screen.getByTestId("central").textContent).toBe(`provedores-ia/${provider}`)
        await expect(open(["ia", provider])).rejects.toThrow(`NEXT_REDIRECT /integracoes/provedores-ia/${provider}`)
    })

    it("OPE-230 (D2): Agentes continua em /integracoes/ia e Provedores de IA abre em /integracoes/provedores-ia", async () => {
        expect(integrationsRegistry.match(["ia"])).toEqual({ kind: "integration", id: "ai", rest: [] })
        expect(integrationsRegistry.match(["provedores-ia"])).toEqual({ kind: "integration", id: "ai_providers", rest: [] })
        await open(["ia"], { aba: "agente-opex", secao: "mcps" })
        expect(screen.getByTestId("central").textContent).toBe("ia")
    })

    it("OPE-230 (D2): customizado e abas no caminho antigo redirecionam mantendo a query", async () => {
        await expect(open(["ia", "custom-groq"])).rejects.toThrow("NEXT_REDIRECT /integracoes/provedores-ia/custom-groq")
        await expect(open(["ia", "opencode"], { aba: "consumo" })).rejects.toThrow("NEXT_REDIRECT /integracoes/provedores-ia/opencode?aba=consumo")
    })

    it("páginas próprias abaixo de uma integração (centrais, clientes) seguem para a central", async () => {
        expect(integrationsRegistry.match(["ia", "centrais", "c1"])).toEqual({ kind: "integration", id: "ai", rest: ["centrais", "c1"] })
        expect(integrationsRegistry.match(["clientes", "x9"])).toEqual({ kind: "integration", id: "orcamentos", rest: ["x9"] })
        await open(["clientes", "x9"])
        expect(screen.getByTestId("central").textContent).toBe("clientes/x9")
    })

    it("caminho legado e id com caminho próprio redirecionam", async () => {
        await expect(open(["orcamentos"])).rejects.toThrow("NEXT_REDIRECT /integracoes/clientes")
        await expect(open(["orcamentos", "c1"])).rejects.toThrow("NEXT_REDIRECT /integracoes/clientes/c1")
        await expect(open(["ai_gemini"])).rejects.toThrow("NEXT_REDIRECT /integracoes/provedores-ia/gemini")
    })

    it("caminho desconhecido cai no 404", async () => {
        await expect(open(["nao-existe"])).rejects.toThrow("NEXT_NOT_FOUND")
    })
})

/**
 * OPE-250: o provedor customizado (`ai_custom_<slug>`, filho dinâmico de `ai_providers`) fica em
 * `/integracoes/provedores-ia/custom-<slug>`. O endereço certo é atendido pelo hub sem consultar o banco; o id na raiz
 * (o link quebrado que a lista montava) redireciona quando o provedor existe e continua 404 quando não existe.
 */
describe("página catch-all: provedores de IA customizados (OPE-250)", () => {
    const groq = { id: "ai_custom_groq", path: "provedores-ia/custom-groq" }

    it.each([[["provedores-ia", "custom-groq"]], [["provedores-ia", "custom-groq", "modelos"]]])("%j é atendido pela central (hub ai_providers), sem consultar a central dinâmica", async (slug) => {
        expect(integrationsRegistry.match(slug)).toEqual({ kind: "integration", id: "ai_providers", rest: slug.slice(1) })
        await open(slug)
        expect(screen.getByTestId("central").textContent).toBe(slug.join("/"))
        expect(mocks.getDefinition).not.toHaveBeenCalled()
    })

    it("/integracoes/ai_custom_<slug> de um provedor existente redireciona para a página dele, com o resto do caminho e a query", async () => {
        mocks.getDefinition.mockResolvedValue(groq)
        await expect(open(["ai_custom_groq"])).rejects.toThrow("NEXT_REDIRECT /integracoes/provedores-ia/custom-groq")
        await expect(open(["ai_custom_groq"], { aba: "consumo" })).rejects.toThrow("NEXT_REDIRECT /integracoes/provedores-ia/custom-groq?aba=consumo")
        await expect(open(["ai_custom_groq", "modelos"])).rejects.toThrow("NEXT_REDIRECT /integracoes/provedores-ia/custom-groq/modelos")
        expect(mocks.getDefinition).toHaveBeenCalledWith("ai_custom_groq")
    })

    it("provedor customizado inexistente continua 404", async () => {
        mocks.getDefinition.mockResolvedValue(undefined)
        await expect(open(["ai_custom_inexistente"])).rejects.toThrow("NEXT_NOT_FOUND")
        expect(mocks.redirect).not.toHaveBeenCalled()
    })

    it("integração dinâmica sem caminho próprio não vira redirecionamento em laço", async () => {
        mocks.getDefinition.mockResolvedValue({ id: "ai_custom_x" })
        await expect(open(["ai_custom_x"])).rejects.toThrow("NEXT_NOT_FOUND")
    })
})
