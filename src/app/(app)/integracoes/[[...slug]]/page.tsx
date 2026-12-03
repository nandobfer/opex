import { notFound, redirect } from "next/navigation"
import { integrationsRegistry } from "@/features/integrations/registry/definitions"
import { IntegrationsCentralPage } from "@/features/integrations/components/IntegrationsCentralPage"

/**
 * Central de integrações inteira (`/integracoes`, `/integracoes/<id>`, `/integracoes/provedores-ia/<provedor>`,
 * `/integracoes/clientes/<cliente>`...): o registro resolve a página, os caminhos legados e os redirecionamentos. Os
 * caminhos antigos dos provedores de IA (`/integracoes/ia/<provedor>` e `ia/custom-<slug>`, antes da OPE-230) vão para
 * `provedores-ia/...` mantendo a query (ex.: `?aba=consumo`). Provedores customizados (`provedores-ia/custom-<slug>`)
 * são resolvidos no navegador; o id deles na raiz (`/integracoes/ai_custom_<slug>`, o link quebrado da OPE-250)
 * redireciona para a página do provedor quando ele existe e continua 404 quando não existe.
 */
export default async function IntegracoesPage({ params, searchParams }: { params: Promise<{ slug?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { slug = [] } = await params
    const match = integrationsRegistry.match(slug)
    if (match?.kind === "redirect") redirect(withQuery(match.to, await searchParams))
    if (!match) {
        const to = await dynamicIntegrationPath(slug)
        if (to) redirect(withQuery(to, await searchParams))
        notFound()
    }
    return <IntegrationsCentralPage slug={slug} />
}

/**
 * Caminho de uma integração criada em tempo de execução pelo id dela na raiz (`ai_custom_<slug>/modelos` →
 * `/integracoes/provedores-ia/custom-<slug>/modelos`). A central só consulta o banco para ids no padrão de algum
 * adaptador com filhos dinâmicos; os demais caminhos desconhecidos nem chegam lá.
 */
async function dynamicIntegrationPath(slug: string[]): Promise<string | null> {
    const [id, ...rest] = slug.filter(Boolean)
    if (!id) return null
    await import("@/lib/integrations/runtime")
    const { getDefinition } = await import("@nandobfer/integracoes/server")
    const def = await getDefinition(id)
    const path = def?.path?.replace(/^\/+|\/+$/g, "")
    if (!path || path === id) return null
    return [`${integrationsRegistry.basePath}/${path}`, ...rest].join("/")
}

function withQuery(path: string, query: Record<string, string | string[] | undefined>): string {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) search.append(key, item)
    const text = search.toString()
    return text ? `${path}?${text}` : path
}
