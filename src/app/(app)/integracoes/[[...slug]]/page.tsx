import { notFound, redirect } from "next/navigation"
import { AI_CUSTOM_PROVIDER_KIND } from "@nandobfer/integracoes/modules/integrations/ia/custom/pure"
import { AI_CUSTOM_PROVIDER_TAB_IDS, INTEGRATION_TAB_PARAM } from "@/features/ai/constants"
import { integrationsRegistry } from "@/features/integrations/registry/definitions"
import { IntegrationsCentralPage } from "@/features/integrations/components/IntegrationsCentralPage"

/**
 * Central de integrações inteira (`/integracoes`, `/integracoes/<id>`, `/integracoes/provedores-ia/<provedor>`,
 * `/integracoes/clientes/<cliente>`...): o registro resolve a página, os caminhos legados e os redirecionamentos. Os
 * caminhos antigos dos provedores de IA (`/integracoes/ia/<provedor>` e `ia/custom-<slug>`, antes da OPE-230) vão para
 * `provedores-ia/...` mantendo a query (ex.: `?aba=consumo`). Provedores customizados (`provedores-ia/custom-<slug>`)
 * são resolvidos no navegador; o id deles na raiz (`/integracoes/ai_custom_<slug>`, o link quebrado da OPE-250)
 * redireciona para a página do provedor quando ele existe (a aba no caminho vira `?aba=`, como a central do Opex lê) e
 * continua 404 quando não existe.
 */
export default async function IntegracoesPage({ params, searchParams }: { params: Promise<{ slug?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { slug = [] } = await params
    const match = integrationsRegistry.match(slug)
    if (match?.kind === "redirect") redirect(withQuery(match.to, await searchParams))
    if (!match) {
        const to = await dynamicIntegrationUrl(slug, await searchParams)
        if (to) redirect(to)
        notFound()
    }
    return <IntegrationsCentralPage slug={slug} />
}

/**
 * Endereço de uma integração criada em tempo de execução pelo id dela na raiz: `ai_custom_<slug>` →
 * `/integracoes/provedores-ia/custom-<slug>` e `ai_custom_<slug>/modelos` → `…/custom-<slug>?aba=modelos`. O Opex não
 * passa o roteador de abas à central, então a aba vai na query (no caminho, a central não acharia a integração); aba
 * desconhecida ou subcaminho mais longo dá 404. A central só consulta o banco para ids no padrão de algum adaptador
 * com filhos dinâmicos; os demais caminhos desconhecidos nem chegam lá.
 */
async function dynamicIntegrationUrl(slug: string[], query: Record<string, string | string[] | undefined>): Promise<string | null> {
    const [id, ...rest] = slug.filter(Boolean)
    if (!id || rest.length > 1) return null
    await import("@/lib/integrations/runtime")
    const { getDefinition } = await import("@nandobfer/integracoes/server")
    const def = await getDefinition(id)
    const path = def?.path?.replace(/^\/+|\/+$/g, "")
    if (!def || !path || path === id) return null
    const base = `${integrationsRegistry.basePath}/${path}`
    const [tab] = rest
    if (tab === undefined) return withQuery(base, query)
    const tabs: readonly string[] = def.kind === AI_CUSTOM_PROVIDER_KIND ? AI_CUSTOM_PROVIDER_TAB_IDS : []
    if (!tabs.includes(tab)) return null
    const others = { ...query }
    delete others[INTEGRATION_TAB_PARAM]
    return withQuery(base, tab === tabs[0] ? others : { [INTEGRATION_TAB_PARAM]: tab, ...others })
}

/**
 * Destino com a query recebida. O destino pode já trazer a própria query (ex.: a aba de uma integração hospedada,
 * `provedores-ia?aba=cotacao-dolar`, OPE-263): as duas são mescladas e as chaves do destino valem.
 */
function withQuery(target: string, query: Record<string, string | string[] | undefined>): string {
    const [path = "", own = ""] = target.split("?", 2)
    const fixed = new URLSearchParams(own)
    const search = new URLSearchParams(fixed)
    for (const [key, value] of Object.entries(query)) {
        if (fixed.has(key)) continue
        for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) search.append(key, item)
    }
    const text = search.toString()
    return text ? `${path}?${text}` : path
}
