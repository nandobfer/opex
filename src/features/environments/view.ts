import type { OptionTabsOption } from "@/components/ui/option-tabs"
import { initialLimits, limitsPendingDeploy } from "./limits-form"
import { composeNotDeployed } from "./managed-compose"
import { environmentLimitsText } from "./resource-limits"
import { composeOverridesPendingDeploy, composeOverridesText } from "./service-overrides"
import { EMPTY_COMPOSE_OVERRIDES, MACHINE_LABELS, MACHINES, type EnvironmentInput, type Machine } from "./schemas"
import type { DeployKind, EnvironmentDto, EnvironmentEnvValuesDto, HostCapacityDto } from "./types"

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

export const HEALTH_LABELS: Record<EnvironmentHealth, string> = { running: "No ar", partial: "Parcial", stopped: "Parado", never: "Nunca implantado" }

/** Um item salvo e ainda não implantado (faixa de aviso do card): o texto e o detalhe do que está salvo. */
export interface PendingDeployItem {
    key: "limits" | "overrides" | "compose"
    label: string
    detail: string
}

/** Mudanças salvas que só valem no próximo deploy (limites, ajustes dos serviços, compose gerenciado novo). */
export function pendingDeployItems(env: EnvironmentDto): PendingDeployItem[] {
    const items: PendingDeployItem[] = []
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

/** Opções de máquina com o PC desabilitado (e o motivo) quando o túnel está fechado. */
export function machineOptions(pcAvailable: boolean, pcReason: string | null): OptionTabsOption<Machine>[] {
    return MACHINES.map((machine) => ({ value: machine, label: MACHINE_LABELS[machine], disabled: machine === "pc" && !pcAvailable, title: machine === "pc" && !pcAvailable ? (pcReason ?? "PC indisponível") : MACHINE_LABELS[machine] }))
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

/** "Build no PC → execução no servidor". */
export function placementLabel(buildOn: Machine, runOn: Machine): string {
    return buildOn === runOn ? `Build e execução no ${MACHINE_LABELS[runOn].toLowerCase()}` : `Build no ${MACHINE_LABELS[buildOn].toLowerCase()} → execução no ${MACHINE_LABELS[runOn].toLowerCase()}`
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

/** Aviso do mover: volumes não migram; a mesma porta derruba antes (tempo fora do ar). */
export function moveWarning(env: Pick<EnvironmentDto, "deployedOn" | "ports">, runOn: Machine): string | null {
    if (!env.deployedOn || env.deployedOn.runOn === runOn) return null
    const volumes = "Os volumes não migram: os dados do destino começam vazios."
    return env.ports.length ? `Com as mesmas portas, o ambiente é derrubado na origem antes de subir no destino (fica fora do ar durante o deploy). ${volumes}` : `Sobe no destino, espera a saúde e só então derruba a origem. ${volumes}`
}
