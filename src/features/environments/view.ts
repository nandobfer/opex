import type { OptionTabsOption } from "@/components/ui/option-tabs"
import { initialLimits, limitsPendingDeploy } from "./limits-form"
import { composeNotDeployed } from "./managed-compose"
import { environmentLimitsText } from "./resource-limits"
import { composeOverridesPendingDeploy, composeOverridesText } from "./service-overrides"
import { PC_REMOTE_REASON, PORTAL_SERVER_UNAVAILABLE } from "./constants"
import { DEFAULT_CODE_DELIVERY, EMPTY_COMPOSE_OVERRIDES, MACHINE_LABELS, MACHINES, type EnvironmentInput, type Machine, type OriginCleanup } from "./schemas"
import type { DeployKind, EnvironmentDto, EnvironmentEnvValuesDto, EnvironmentListServerDto, HostCapacityDto } from "./types"

/** Capacidade das máquinas ainda desconhecida (lista não carregada). */
export const NO_HOSTS: Record<Machine, HostCapacityDto | null> = { server: null, pc: null }
/** "o servidor" / "o PC" nas ajudas dos limites. */
export const MACHINE_SUBJECT: Record<Machine, string> = { server: "o servidor", pc: "o PC" }

/** Regras de tela (puras) do módulo Ambientes. */

/** Grupos da lista: onde o ambiente executa (ou vai executar). */
export function groupByMachine(items: EnvironmentDto[]): Record<Machine, EnvironmentDto[]> {
    const groups: Record<Machine, EnvironmentDto[]> = { server: [], pc: [] }
    for (const env of items) groups[env.deployedOn?.runOn ?? env.runOn].push(env)
    return groups
}

export type EnvironmentHealth = "running" | "partial" | "stopped" | "never"

export function healthOf(env: Pick<EnvironmentDto, "services" | "deployedOn">): EnvironmentHealth {
    if (!env.deployedOn && !env.services.length) return "never"
    const running = env.services.filter((service) => service.state === "running").length
    if (!running) return "stopped"
    return running === env.services.length ? "running" : "partial"
}

export const PC_UNAVAILABLE_REASON = "PC indisponível (túnel do Builder Machine fechado)"

/** Motivo de o ambiente não poder rodar comandos agora: o Servidor do Opex não está pronto ou o PC está fechado. */
export function environmentBlockedReason(env: Pick<EnvironmentDto, "deployedOn" | "runOn" | "buildOn">, pcAvailable: boolean, serverReason: string | null): string | null {
    const runOn = env.deployedOn?.runOn ?? env.runOn
    const onPc = runOn === "pc" || env.buildOn === "pc"
    return serverReason ?? (onPc && !pcAvailable ? PC_UNAVAILABLE_REASON : null)
}

/**
 * Motivo de a ação Logs estar indisponível (`null` = pode ler): a mesma regra do botão Logs do card, usada também pelo
 * atalho "Logs do ambiente" do modal do deploy (OPE-247). O servidor recusa os logs durante um deploy do ambiente.
 */
export function environmentLogsReason(env: Pick<EnvironmentDto, "deployedOn" | "runOn" | "buildOn" | "lastDeploy">, pcAvailable: boolean, serverReason: string | null): string | null {
    if (env.lastDeploy?.status === "running") return "Há um deploy em andamento"
    return environmentBlockedReason(env, pcAvailable, serverReason) ?? (!env.deployedOn ? "O ambiente ainda não foi implantado" : null)
}

/**
 * Motivo dos Logs indisponíveis no portal (OPE-265): a mesma regra do dono (`environmentLogsReason`), com o servidor ou o
 * PC fora do ar no texto neutro do portal (sem o motivo do dono, que cita o servidor e o túnel).
 */
export function portalLogsReason(env: Pick<EnvironmentDto, "deployedOn" | "runOn" | "buildOn" | "lastDeploy">, state: { available: boolean; pcAvailable: boolean }): string | null {
    const reason = environmentLogsReason(env, state.pcAvailable, state.available ? null : PORTAL_SERVER_UNAVAILABLE)
    return reason === PC_UNAVAILABLE_REASON ? PORTAL_SERVER_UNAVAILABLE : reason
}

export const HEALTH_LABELS: Record<EnvironmentHealth, string> = { running: "No ar", partial: "Parcial", stopped: "Parado", never: "Nunca implantado" }

/** Um item salvo e ainda não implantado (faixa de aviso do card): o texto e o detalhe do que está salvo. */
export interface PendingDeployItem {
    key: "limits" | "overrides" | "compose" | "server"
    label: string
    detail: string
}

/** Mudanças salvas que só valem no próximo deploy (limites, ajustes dos serviços, compose gerenciado novo). */
export function pendingDeployItems(env: EnvironmentDto): PendingDeployItem[] {
    const items: PendingDeployItem[] = []
    if (env.serverChangePending) items.push({ key: "server", label: `servidor trocado para ${env.serverName}`, detail: `Servidor trocado para ${env.serverName}: o próximo deploy sobe lá e pergunta o que fazer com os volumes e a pasta na origem` })
    if (limitsPendingDeploy(env)) items.push({ key: "limits", label: "limites", detail: `Limites salvos: ${environmentLimitsText(env.limits)}` })
    if (composeOverridesPendingDeploy(env)) items.push({ key: "overrides", label: "ajustes dos serviços", detail: `Ajustes salvos: ${composeOverridesText(env.composeOverrides) || "sem ajustes"}` })
    if (composeNotDeployed(env) && env.source.kind === "managed") {
        const deployed = env.deployedComposeVersion ? `v${env.deployedComposeVersion}` : "nenhuma"
        items.push({ key: "compose", label: `compose v${env.source.composeVersion} (implantado: ${deployed})`, detail: `Compose salvo v${env.source.composeVersion}; implantado: ${deployed}` })
    }
    return items
}

/** "limites, ajustes dos serviços e compose v4" (lista em português). */
export function joinLabels(labels: readonly string[]): string {
    if (labels.length <= 1) return labels[0] ?? ""
    return `${labels.slice(0, -1).join(", ")} e ${labels.at(-1)}`
}

/** "2/3 no ar" (vazio sem containers). */
export function runningText(services: readonly { state: string }[]): string {
    if (!services.length) return ""
    return `${services.filter((service) => service.state === "running").length}/${services.length} no ar`
}

/**
 * Opções de máquina com o PC desabilitado (e o motivo) quando o túnel está fechado ou o servidor é outro (OPE-242: o PC
 * só vale com o Servidor do Opex por enquanto).
 */
export function machineOptions(pcAvailable: boolean, pcReason: string | null, options: { remote?: boolean } = {}): OptionTabsOption<Machine>[] {
    const pcOff = options.remote || !pcAvailable
    const reason = options.remote ? PC_REMOTE_REASON : (pcReason ?? "PC indisponível")
    return MACHINES.map((machine) => ({ value: machine, label: MACHINE_LABELS[machine], disabled: machine === "pc" && pcOff, title: machine === "pc" && pcOff ? reason : MACHINE_LABELS[machine] }))
}

/**
 * Valores do formulário a partir de um ambiente salvo, com os valores das variáveis lidos à parte
 * (`envValues`). Variável cujo valor não pôde ser lido vai com `keep` (mantém o salvo).
 */
/** Origens que o formulário Novo cria (o adotado vem de "Adotar"). */
export type CreatableSourceKind = "central" | "managed"

export const SOURCE_KIND_LABELS: Record<EnvironmentInput["source"]["kind"], string> = { central: "Central", managed: "Compose gerenciado", adopted: "Projeto adotado" }

/** Origem inicial de cada tipo no formulário Novo (o número da revisão é do servidor). */
export function sourceDefaults(kind: CreatableSourceKind, defaults: { centralId: string; projectName: string }): EnvironmentInput["source"] {
    if (kind === "managed") return { kind: "managed", projectName: defaults.projectName, services: [], composeVersion: 1 }
    return { kind: "central", centralId: defaults.centralId, ref: "main", composeFile: "docker-compose.yml", services: [], projectName: defaults.projectName }
}

export function formValuesOf(env: EnvironmentDto | null, defaults: { centralId: string; projectName: string }, envValues?: EnvironmentEnvValuesDto): EnvironmentInput {
    if (!env)
        return {
            name: "",
            slug: "",
            source: sourceDefaults("central", defaults),
            env: [],
            ports: [],
            healthUrl: "",
            buildOn: "server",
            runOn: "server",
            limits: initialLimits(null),
            composeOverrides: EMPTY_COMPOSE_OVERRIDES,
            serverId: null,
            codeDelivery: DEFAULT_CODE_DELIVERY,
            projectId: null,
        }
    return {
        name: env.name,
        slug: env.slug,
        source: env.source,
        env: envValues ? envValues.items.map((item) => (item.value === null ? { key: item.key, value: "", keep: true } : { key: item.key, value: item.value })) : env.envKeys.map((key) => ({ key, value: "" })),
        ports: env.ports,
        healthUrl: env.healthUrl ?? "",
        buildOn: env.buildOn,
        runOn: env.runOn,
        limits: initialLimits(env),
        composeOverrides: env.composeOverrides ?? EMPTY_COMPOSE_OVERRIDES,
        serverId: env.serverId ?? null,
        codeDelivery: env.codeDelivery ?? DEFAULT_CODE_DELIVERY,
        projectId: env.projectId ?? null,
    }
}

/** Slug sugerido a partir do nome. */
export function slugify(name: string): string {
    return name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
}

/** "Build no PC → execução no servidor"; com o nome do servidor (OPE-242), "Build e execução em Produção". */
export function placementLabel(buildOn: Machine, runOn: Machine, serverName?: string | null): string {
    const where = (machine: Machine) => (machine === "server" && serverName ? `em ${serverName}` : `no ${MACHINE_LABELS[machine].toLowerCase()}`)
    return buildOn === runOn ? `Build e execução ${where(runOn)}` : `Build ${where(buildOn)} → execução ${where(runOn)}`
}

/** "45 s", "3 min 12 s", "1 h 05 min". */
export function formatDuration(ms: number): string {
    const seconds = Math.max(0, Math.round(ms / 1000))
    if (seconds < 60) return `${seconds} s`
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, "0")} s`
    return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`
}

/**
 * Versão do app no ambiente: a dos containers no ar (lida do `package.json` de cada um; por serviço
 * quando diferem) ou, sem ela, a do código do último deploy (`live: false`).
 */
/** Versão em execução (uma ou por serviço) ou a implantada; serve à lista do dono e ao portal. */
export function versionLabel(env: { services: readonly { service: string; state: string; version: string | null }[]; deployedVersion: string | null }): { text: string; live: boolean } | null {
    const running = env.services.filter((service) => service.state === "running" && service.version)
    const versions = [...new Set(running.map((service) => service.version!))]
    if (versions.length === 1) return { text: `v${versions[0]}`, live: true }
    if (versions.length > 1) return { text: running.map((service) => `${service.service} v${service.version}`).join(" · "), live: true }
    return env.deployedVersion ? { text: `v${env.deployedVersion}`, live: false } : null
}

export const DEPLOY_KIND_LABELS: Record<DeployKind, string> = { deploy: "Deploy", move: "Mover", delete: "Apagar" }

/**
 * Aviso do mover: volumes não migram; a mesma porta derruba antes (tempo fora do ar). Entre servidores (OPE-242), cita a
 * origem e o destino pelos nomes.
 */
export function moveWarning(env: Pick<EnvironmentDto, "deployedOn" | "ports">, runOn: Machine, servers: { change?: boolean; from?: string; to?: string; omitVolumes?: boolean } = {}): string | null {
    if (!env.deployedOn) return null
    if (env.deployedOn.runOn === runOn && !servers.change) return null
    const volumes = servers.omitVolumes ? "" : servers.change && servers.from && servers.to ? ` Os volumes não migram: os dados em ${servers.from} não vão para ${servers.to}, que começa vazio.` : " Os volumes não migram: os dados do destino começam vazios."
    return env.ports.length ? `Com as mesmas portas, o ambiente é derrubado na origem antes de subir no destino (fica fora do ar durante o deploy).${volumes}` : `Sobe no destino, espera a saúde e só então derruba a origem.${volumes}`
}

/** O que acontece na origem de um mover entre servidores, pela escolha (OPE-242, D5). */
export function originCleanupText(choice: OriginCleanup, serverName: string): string {
    return choice === "delete" ? `Os volumes do projeto e a pasta do ambiente em ${serverName} são apagados depois de o deploy no destino concluir.` : `Os volumes e a pasta do ambiente continuam em ${serverName}: nada é apagado lá.`
}

/** Um servidor como a lista o conhece (o bastante para agrupar e rotular). */
export type PlacementServer = Pick<EnvironmentListServerDto, "id" | "name" | "isDefault">

/** Um grupo da lista (OPE-242): um por servidor (o do Opex primeiro, os outros por nome) e o PC no fim. */
export interface PlacementGroup {
    key: string
    kind: Machine
    serverId: string | null
    name: string
    isDefault: boolean
    items: EnvironmentDto[]
}

/** Servidor onde o ambiente está (implantado) ou vai estar (nunca implantado). */
export const locatedServerIdOf = (env: Pick<EnvironmentDto, "deployedOn" | "serverId">): string | null => (env.deployedOn ? (env.deployedOn.serverId ?? null) : env.serverId)

/**
 * Grupos por onde o ambiente executa: um por servidor (nome e itens) e o PC. Servidor desconhecido (removido) vira um
 * grupo próprio. Só grupos com itens.
 */
export function groupByPlacement(items: EnvironmentDto[], servers: readonly PlacementServer[]): PlacementGroup[] {
    const defaultServer = servers.find((server) => server.isDefault) ?? null
    const groups = new Map<string, PlacementGroup>()
    for (const server of servers) groups.set(`server:${server.id}`, { key: `server:${server.id}`, kind: "server", serverId: server.id, name: server.name, isDefault: server.isDefault, items: [] })
    const pc: PlacementGroup = { key: "pc", kind: "pc", serverId: null, name: MACHINE_LABELS.pc, isDefault: false, items: [] }
    for (const env of items) {
        if ((env.deployedOn?.runOn ?? env.runOn) === "pc") {
            pc.items.push(env)
            continue
        }
        const id = locatedServerIdOf(env) ?? defaultServer?.id ?? null
        const key = `server:${id ?? "opex"}`
        if (!groups.has(key)) groups.set(key, { key, kind: "server", serverId: id, name: id ? "Servidor removido" : (defaultServer?.name ?? MACHINE_LABELS.server), isDefault: !id, items: [] })
        groups.get(key)!.items.push(env)
    }
    return [...groups.values(), pc].filter((group) => group.items.length)
}

/** Nome do servidor pelo id (`null` = o padrão). */
export function serverNameOf(servers: readonly PlacementServer[], id: string | null | undefined): string {
    const found = id ? servers.find((server) => server.id === id) : servers.find((server) => server.isDefault)
    return found?.name ?? (id ? "Servidor removido" : "Servidor do Opex")
}

/** O servidor é outro que não o do Opex (`null` = o do Opex). */
export function isRemoteServer(servers: readonly PlacementServer[], id: string | null | undefined): boolean {
    if (!id) return false
    const found = servers.find((server) => server.id === id)
    return found ? !found.isDefault : true
}
