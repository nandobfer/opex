import { urlFilterCodecs, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import type { EnvironmentDto, PortalEnvironmentDto, UnmanagedProjectDto } from "./types"
import { healthOf, type EnvironmentHealth } from "./view"

/** Filtros da lista `/ambientes` (OPE-211, na URL). Módulo PURO, separado de qualquer schema da API. */

export const ENVIRONMENT_HEALTHS = ["running", "partial", "stopped", "never"] as const satisfies readonly EnvironmentHealth[]
export const ENVIRONMENT_ORIGINS = ["central", "managed", "adopted", "unmanaged"] as const
export type EnvironmentOrigin = (typeof ENVIRONMENT_ORIGINS)[number]

export const ORIGIN_LABELS: Record<EnvironmentOrigin, string> = { central: "Central", managed: "Gerenciado", adopted: "Adotado", unmanaged: "Não gerenciado" }

export interface EnvironmentFilters {
    q: string
    /**
     * "Máquina" (OPE-242): ids dos servidores e `pc`. O valor antigo `server` (links salvos) vale como o Servidor do Opex.
     */
    machines: string[]
    healths: EnvironmentHealth[]
    origins: EnvironmentOrigin[]
}

export const DEFAULT_ENVIRONMENT_FILTERS: EnvironmentFilters = { q: "", machines: [], healths: [], origins: [] }

export const ENVIRONMENT_FILTER_SCHEMA: UrlFilterSchema<EnvironmentFilters> = {
    q: urlFilterCodecs.string(),
    machines: urlFilterCodecs.strings(),
    healths: urlFilterCodecs.strings<EnvironmentHealth>(ENVIRONMENT_HEALTHS),
    origins: urlFilterCodecs.strings<EnvironmentOrigin>(ENVIRONMENT_ORIGINS),
}

/** Há algum filtro ativo (o vazio da lista diz "com estes filtros"). */
export const hasActiveEnvironmentFilters = (filters: EnvironmentFilters) => Boolean(filters.q.trim() || filters.machines.length || filters.healths.length || filters.origins.length)

const normalize = (value: string) =>
    value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()

/** Termo numérico ("3000", ":4100"): casa por igualdade com uma porta, nunca por pedaço (3000 ≠ 30001). */
const portTerm = (term: string): number | null => {
    const match = term.match(/^:?(\d{1,5})$/)
    return match ? Number(match[1]) : null
}

interface Searchable {
    texts: string[]
    ports: number[]
}

function envSearchable(env: EnvironmentDto): Searchable {
    const source = env.source
    const texts = [env.name, env.slug, source.projectName, ...env.services.map((item) => item.service), ...env.services.map((item) => item.container)]
    if (source.kind === "central") texts.push(source.ref, source.composeFile, ...source.services)
    if (source.kind === "adopted") texts.push(source.workingDir, ...source.configFiles)
    if (source.kind === "managed") texts.push(...source.services)
    const ports = [...env.ports, ...env.services.flatMap((item) => (item.listen ?? []).flatMap((port) => (port.published ? [port.container, port.published] : [port.container])))]
    return { texts, ports }
}

const unmanagedSearchable = (project: UnmanagedProjectDto): Searchable => ({ texts: [project.projectName, project.workingDir ?? "", ...project.configFiles, ...(project.services ?? [])], ports: project.ports ?? [] })

function matches(item: Searchable, rawTerm: string): boolean {
    const term = normalize(rawTerm.trim())
    if (!term) return true
    const port = portTerm(term)
    if (port !== null) return item.ports.includes(port)
    return item.texts.some((text) => normalize(text).includes(term))
}

const unmanagedHealth = (project: UnmanagedProjectDto): EnvironmentHealth => (!project.running ? "stopped" : project.running === project.containers ? "running" : "partial")

/**
 * Aplica a busca (nome, slug, projeto, serviços, containers, pasta, ref; termo numérico = porta exata), a
 * máquina, a situação e a origem: E entre os filtros, OU dentro de cada um. "Não gerenciado" vale para a
 * lista dos não gerenciados; as outras origens, para os ambientes.
 */
/** Os valores do filtro Máquina com o legado `server` trocado pelo id do Servidor do Opex (OPE-242). */
export function normalizeMachineFilter(values: readonly string[], opexId: string | null): string[] {
    return [...new Set(values.map((value) => (value === "server" ? (opexId ?? value) : value)))]
}

/** Onde o item roda, no vocabulário do filtro: `pc` ou o id do servidor (sem id = o Servidor do Opex). */
const placeOf = (runOn: string, serverId: string | null | undefined, opexId: string | null) => (runOn === "pc" ? "pc" : (serverId ?? opexId ?? "server"))

export function filterEnvironmentList(list: { items: readonly EnvironmentDto[]; unmanaged: readonly UnmanagedProjectDto[] }, filters: EnvironmentFilters, opexId: string | null = null): { items: EnvironmentDto[]; unmanaged: UnmanagedProjectDto[] } {
    const origins = new Set(filters.origins)
    const managedOrigins = filters.origins.filter((origin) => origin !== "unmanaged")
    const machines = normalizeMachineFilter(filters.machines, opexId)
    const items = list.items.filter((env) => {
        if (origins.size && !managedOrigins.includes(env.source.kind)) return false
        const located = env.deployedOn ? env.deployedOn.serverId : env.serverId
        if (machines.length && !machines.includes(placeOf(env.deployedOn?.runOn ?? env.runOn, located, opexId))) return false
        if (filters.healths.length && !filters.healths.includes(healthOf(env))) return false
        return matches(envSearchable(env), filters.q)
    })
    const unmanaged = list.unmanaged.filter((project) => {
        if (origins.size && !origins.has("unmanaged")) return false
        if (machines.length && !machines.includes(placeOf(project.machine, project.serverId, opexId))) return false
        if (filters.healths.length && !filters.healths.includes(unmanagedHealth(project))) return false
        return matches(unmanagedSearchable(project), filters.q)
    })
    return { items, unmanaged }
}

/**
 * Filtros da lista do portal do cliente (OPE-265, na URL): os quatro do dono sobre o que o DTO do portal leva. A busca
 * não alcança pasta, arquivo do compose, projeto nem portas liberadas (fora do portal); a Máquina usa o nome do servidor
 * (o id fica fora); a Origem não tem "Não gerenciado" (o portal não lista esses projetos).
 */
export const PORTAL_ORIGINS = ["central", "managed", "adopted"] as const satisfies readonly EnvironmentOrigin[]
export type PortalEnvironmentOrigin = (typeof PORTAL_ORIGINS)[number]

export interface PortalEnvironmentFilters {
    q: string
    /** `pc` ou `server:<nome do servidor>`. */
    machines: string[]
    healths: EnvironmentHealth[]
    origins: PortalEnvironmentOrigin[]
}

export const DEFAULT_PORTAL_ENVIRONMENT_FILTERS: PortalEnvironmentFilters = { q: "", machines: [], healths: [], origins: [] }

export const PORTAL_ENVIRONMENT_FILTER_SCHEMA: UrlFilterSchema<PortalEnvironmentFilters> = {
    q: urlFilterCodecs.string(),
    // O nome do servidor pode ter vírgula ("Produção, SP"): cada valor vai codificado na URL.
    machines: urlFilterCodecs.encodedStrings(),
    healths: urlFilterCodecs.strings<EnvironmentHealth>(ENVIRONMENT_HEALTHS),
    origins: urlFilterCodecs.strings<PortalEnvironmentOrigin>(PORTAL_ORIGINS),
}

export const hasActivePortalFilters = (filters: PortalEnvironmentFilters) => Boolean(filters.q.trim() || filters.machines.length || filters.healths.length || filters.origins.length)

type PortalFilterable = Pick<PortalEnvironmentDto, "name" | "slug" | "ref" | "origin" | "health" | "serverName" | "usageContext" | "services">

/** Onde o ambiente roda, no vocabulário do filtro do portal (o prefixo evita confundir um servidor chamado "pc" com o PC). */
export const portalMachineOf = (env: Pick<PortalFilterable, "serverName" | "usageContext">): string => (env.usageContext.machine === "pc" ? "pc" : `server:${env.serverName}`)

/** Opções de Máquina do portal: os servidores presentes na lista (pelo nome) e o PC no fim. */
export function portalMachineOptions(items: readonly Pick<PortalFilterable, "serverName" | "usageContext">[], pcLabel: string): { value: string; label: string }[] {
    const servers = [...new Set(items.filter((env) => env.usageContext.machine !== "pc").map((env) => env.serverName))].sort((a, b) => a.localeCompare(b, "pt-BR"))
    const options = servers.map((name) => ({ value: `server:${name}`, label: name }))
    return items.some((env) => env.usageContext.machine === "pc") ? [...options, { value: "pc", label: pcLabel }] : options
}

const portalSearchable = (env: PortalFilterable): Searchable => ({
    texts: [env.name, env.slug, env.ref ?? "", ...env.services.map((item) => item.service), ...env.services.map((item) => item.container)],
    ports: env.services.flatMap((item) => (item.listen ?? []).flatMap((port) => (port.published ? [port.container, port.published] : [port.container]))),
})

/** Busca, máquina, situação e origem na lista do portal: E entre os filtros, OU dentro de cada um. */
export function filterPortalEnvironments<T extends PortalFilterable>(items: readonly T[], filters: PortalEnvironmentFilters): T[] {
    return items.filter((env) => {
        if (filters.origins.length && !filters.origins.includes(env.origin)) return false
        if (filters.machines.length && !filters.machines.includes(portalMachineOf(env))) return false
        if (filters.healths.length && !filters.healths.includes(env.health)) return false
        return matches(portalSearchable(env), filters.q)
    })
}
