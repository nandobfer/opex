import type { HostRunner } from "@/features/local-docker/server/shell"
import { deleteTagCommand, ensureRegistryCommand, garbageCollectCommand, registryCatalogCommand, registryStatusCommand, registryTagsCommand } from "../commands"
import { OPEX_SERVER_NAME, REGISTRY_NAMESPACE } from "../constants"
import type { EnvironmentsSettings } from "../schemas"
import type { RegistryStatusDto } from "../types"
import { Environment, EnvironmentDeploy, EnvironmentServer, environmentsDb, type IEnvironment, type IEnvironmentDeploy, type IEnvironmentServer } from "./models"
import { envLog, loadEnvironmentsSettings, runEnvHost } from "./settings"
import { envServerAccessOf, envServerOfDoc, OPEX_KEY, toRunners, type ServerRunners } from "./access"

const parseJson = <T>(output: string): T | null => {
    const start = output.indexOf("{")
    if (start < 0) return null
    try {
        return JSON.parse(output.slice(start)) as T
    } catch {
        return null
    }
}

/** Tags a apagar: as que não estão entre as `keep` mais recentes dos deploys com sucesso (puro). */
export function tagsToDelete(tags: string[], recent: string[], keep: number, protectedTags: readonly string[] = []): string[] {
    // Sem deploy de sucesso conhecido (expirados pelo TTL), não há como saber o que está em uso: nada sai.
    if (!recent.length) return []
    const kept = new Set([...recent.slice(0, keep), ...protectedTags.filter(Boolean)])
    return tags.filter((tag) => !kept.has(tag))
}

/**
 * Ambiente dono do repositório `opex-env/<slug>-<serviço>` (puro). Vale primeiro o registro exato
 * dos deploys (`repositories` de cada ambiente). Sem registro (deploys antigos), o prefixo do slug —
 * mas slug e serviço aceitam hífen: com mais de um slug casando (ex.: `crm` e `crm-hml` para
 * `crm-hml-web`) o dono é ambíguo e o repositório fica de fora (nunca apaga tags de outro ambiente).
 */
export function repositoryOwner(repo: string, slugs: readonly string[], recorded: ReadonlyMap<string, string> = new Map()): string | null {
    const exact = recorded.get(repo)
    if (exact) return exact
    const owners = slugs.filter((slug) => repo.startsWith(`${REGISTRY_NAMESPACE}/${slug}-`))
    return owners.length === 1 ? owners[0]! : null
}

export async function getRegistryStatus(run: HostRunner = runEnvHost): Promise<RegistryStatusDto> {
    const settings = await loadEnvironmentsSettings()
    const output = (await run(registryStatusCommand(), 20_000)).output.trim()
    const running = output === "true"
    return { running, port: settings.registryPort, detail: running ? `No ar em 127.0.0.1:${settings.registryPort}` : output === "missing" ? "Ainda não criado (sobe no primeiro deploy entre máquinas)" : "Parado" }
}

export async function ensureRegistry(run: HostRunner = runEnvHost): Promise<RegistryStatusDto> {
    const settings = await loadEnvironmentsSettings()
    await run(ensureRegistryCommand(settings), 120_000)
    return getRegistryStatus(run)
}

/**
 * Rotina `environments-registry-cleanup` (diária, nasce desligada): em **cada servidor** (OPE-242), mantém as N últimas
 * tags de cada ambiente dele (pelos deploys com sucesso) e roda o `garbage-collect` do registry. Um servidor inalcançável
 * ou sem prontidão entra no resumo e não impede os outros; a rotina só falha quando todos falham.
 */
export async function runRegistryCleanup(run: HostRunner | ServerRunners = runEnvHost): Promise<string> {
    const runners = toRunners(run)
    await environmentsDb()
    const [opexDoc, remoteDocs, allEnvs] = await Promise.all([
        EnvironmentServer.findOne({ kind: "opex" }).lean<IEnvironmentServer>(),
        EnvironmentServer.find({ kind: { $ne: "opex" } }).lean<IEnvironmentServer[]>(),
        Environment.find().select({ slug: 1, deployedCommit: 1, lastDeployId: 1, serverId: 1, deployedOn: 1 }).lean<IEnvironment[]>(),
    ])
    const opexId = opexDoc ? String(opexDoc._id) : null
    const keyOf = (env: IEnvironment) => {
        const id = env.deployedOn ? (env.deployedOn.serverId ?? null) : (env.serverId ?? null)
        return !id || id === opexId ? OPEX_KEY : id
    }
    const servers = [opexDoc ? envServerOfDoc(opexDoc) : { key: OPEX_KEY, id: null, remote: false, name: OPEX_SERVER_NAME, doc: null }, ...(remoteDocs ?? []).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map(envServerOfDoc)]
    const results: { name: string; ok: boolean; text: string }[] = []
    for (const server of servers) {
        try {
            const access = await envServerAccessOf(server, runners)
            if (!access.access.serverAvailable) throw new Error(access.access.serverReason ?? "o servidor não está pronto")
            const text = await cleanupServer(access.run, access.settings, allEnvs.filter((env) => keyOf(env) === server.key))
            results.push({ name: server.name, ok: true, text })
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error)
            envLog.warn({ server: server.name, err: reason }, "[environments] Limpeza do registry falhou num servidor")
            results.push({ name: server.name, ok: false, text: `falhou (${reason})` })
        }
    }
    const summary = results.map((item) => `${item.name}: ${item.text}`).join("; ")
    if (results.length && results.every((item) => !item.ok)) throw new Error(summary)
    return summary
}

/** Limpeza do registry de um servidor (os ambientes que estão nele). */
async function cleanupServer(run: HostRunner, settings: EnvironmentsSettings, envs: IEnvironment[]): Promise<string> {
    if ((await run(registryStatusCommand(), 20_000)).output.trim() !== "true") return "registry não está no ar: nada a limpar"
    const catalog = parseJson<{ repositories?: string[] }>((await run(registryCatalogCommand(settings), 30_000)).output)
    const repositories = (catalog?.repositories ?? []).filter((repo) => repo.startsWith(`${REGISTRY_NAMESPACE}/`))
    const slugs = envs.map((env) => env.slug)
    const slugOf = new Map(envs.map((env) => [String(env._id), env.slug]))
    const recorded = new Map<string, string>()
    const withRepos = await EnvironmentDeploy.find({ repositories: { $exists: true, $ne: [] } }).select({ environmentId: 1, repositories: 1 }).lean<IEnvironmentDeploy[]>()
    for (const deploy of withRepos) {
        const slug = slugOf.get(deploy.environmentId)
        if (slug) for (const repo of deploy.repositories ?? []) recorded.set(repo, slug)
    }
    let removed = 0
    for (const env of envs) {
        const deploys = await EnvironmentDeploy.find({ environmentId: String(env._id), status: "success", imageTag: { $ne: null } }).sort({ startedAt: -1 }).select({ imageTag: 1 }).lean<IEnvironmentDeploy[]>()
        const recent = [...new Set(deploys.map((item) => item.imageTag!).filter(Boolean))]
        // Sempre protegidas: a imagem implantada (tag = commit do deploy) e as dos deploys em andamento.
        const running = await EnvironmentDeploy.find({ environmentId: String(env._id), status: "running", imageTag: { $ne: null } }).select({ imageTag: 1 }).lean<IEnvironmentDeploy[]>()
        const last = env.lastDeployId ? await EnvironmentDeploy.findById(env.lastDeployId).select({ imageTag: 1 }).lean<IEnvironmentDeploy>() : null
        const protectedTags = [env.deployedCommit, last?.imageTag, ...running.map((item) => item.imageTag)].filter((tag): tag is string => Boolean(tag))
        for (const repo of repositories.filter((name) => repositoryOwner(name, slugs, recorded) === env.slug)) {
            const tags = parseJson<{ tags?: string[] | null }>((await run(registryTagsCommand(settings, repo), 30_000)).output)?.tags ?? []
            for (const tag of tagsToDelete(tags, recent, settings.keepTags, protectedTags)) {
                if ((await run(deleteTagCommand(settings, repo, tag), 30_000)).exitCode === 0) removed += 1
            }
        }
    }
    const gc = await run(garbageCollectCommand(), 600_000, { detached: true })
    if (gc.exitCode !== 0) throw new Error(`garbage-collect falhou: ${gc.output.slice(-300)}`)
    envLog.info({ removed }, "[environments] Limpeza do registry concluída")
    return `${removed} tag(s) apagada(s); garbage-collect concluído`
}
