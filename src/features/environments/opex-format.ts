import { BUILDER_STATUS_LABELS, builderNotices } from "./builder-view"
import { limitsPendingDeploy } from "./limits-form"
import { appliedLimitsText, environmentLimitsText, limitsText } from "./resource-limits"
import { formatUsageBytes } from "./resource-usage"
import { isScalar, visit } from "yaml"
import { parseOverrideYaml } from "./override-yaml"
import { MACHINE_LABELS, type ComposeOverrides, type EnvironmentInput, type EnvironmentsBuilder, type EnvironmentsSettings } from "./schemas"
import type { EnvironmentDeploySummaryDto, EnvironmentDto, EnvironmentListServerDto, EnvironmentsBuilderDto, EnvironmentServerDto, UnmanagedProjectDto } from "./types"
import type { EnvironmentServerInput, ServerAuthKind } from "./server-schemas"
import { composeNotDeployed } from "./managed-compose"
import { composeOverridesPendingDeploy, composeOverridesText } from "./service-overrides"
import { DEPLOY_KIND_LABELS, formatDuration, groupByMachine, groupByPlacement, healthOf, HEALTH_LABELS, placementLabel, versionLabel } from "./view"

/** Formatação das respostas das ferramentas do Agente Opex para os ambientes (módulo puro). */

export const HIDDEN_VALUE = "[valor oculto]"

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g

export function stripAnsi(text: string): string {
    return text.replace(ANSI, "").replace(/\r(?!\n)/g, "\n")
}

/** As últimas `lines` linhas (sem a quebra final vazia). */
export function tailLines(text: string, lines: number): { text: string; totalLines: number; truncated: boolean } {
    const all = text.replace(/\n+$/, "").split("\n")
    const total = text.trim() ? all.length : 0
    return { text: all.slice(-lines).join("\n"), totalLines: total, truncated: total > lines }
}

const STATUS_LABELS = { running: "Em andamento", success: "Sucesso", failed: "Falhou" } as const

export function deployView(deploy: EnvironmentDeploySummaryDto) {
    return {
        id: deploy.id,
        tipo: DEPLOY_KIND_LABELS[deploy.kind],
        resultado: STATUS_LABELS[deploy.status],
        status: deploy.status,
        refCommit: [deploy.ref, deploy.commit ? deploy.commit.slice(0, 12) : null].filter(Boolean).join(" @ ") || null,
        versao: deploy.version ? `v${deploy.version}` : null,
        ...(deploy.composeVersion ? { compose: `v${deploy.composeVersion}` } : {}),
        maquinas: placementLabel(deploy.buildOn, deploy.runOn),
        inicio: deploy.startedAt,
        fim: deploy.finishedAt,
        duracao: deploy.durationMs === null ? "em andamento" : formatDuration(deploy.durationMs),
        ...(deploy.skipBuild ? { buildReaproveitado: true } : {}),
        ...(deploy.resumed ? { recuperadoAposReinicio: true } : {}),
        ...(deploy.fromServerId ? { mudouDeServidor: true, dadosDaOrigem: deploy.originCleanup === "delete" ? "apagados" : "mantidos" } : {}),
        ...(deploy.error ? { erro: deploy.error.slice(0, 500) } : {}),
    }
}

function stateOf(env: EnvironmentDto): string {
    if (env.lastDeploy?.status === "running") return "Implantando"
    return HEALTH_LABELS[healthOf(env)]
}

/** "central (ref main)", "gerenciado (v3)" ou "adotado (PC)". */
export function sourceLabel(source: EnvironmentDto["source"]): string {
    if (source.kind === "central") return `central (ref ${source.ref})`
    if (source.kind === "managed") return `gerenciado (v${source.composeVersion})`
    return `adotado (${MACHINE_LABELS[source.machine]})`
}

export function environmentRow(env: EnvironmentDto) {
    const running = env.services.filter((service) => service.state === "running").length
    const version = versionLabel(env)
    return {
        id: env.id,
        nome: env.name,
        slug: env.slug,
        estado: stateOf(env),
        portas: env.ports,
        servicosNoAr: `${running}/${env.services.length}`,
        versao: version ? `${version.text}${version.live ? "" : " (implantada)"}` : null,
        origem: sourceLabel(env.source),
        // Servidor do ambiente (OPE-242): o nome e o id (nunca host nem credenciais).
        servidor: { id: env.serverId, nome: env.serverName },
        ...(env.serverChangePending ? { trocaDeServidorPendente: true, servidorDeOrigem: env.originServerId ?? null } : {}),
        ...(env.source.kind === "central" ? { codigo: env.codeDelivery === "clone" ? "clonado" : "transferido" } : {}),
        ...(env.source.kind === "managed" && env.deployedOn ? { composeImplantado: env.deployedComposeVersion ? `v${env.deployedComposeVersion}` : null } : {}),
        ...(composeNotDeployed(env) ? { composeNaoImplantado: true } : {}),
        build: placementLabel(env.deployedOn?.buildOn ?? env.buildOn, env.deployedOn?.runOn ?? env.runOn, env.serverName),
        limites: appliedLimitsText(env.services),
        ...(composeOverridesText(env.deployedComposeOverrides) ? { ajustesImplantados: composeOverridesText(env.deployedComposeOverrides) } : {}),
        ...(composeOverridesPendingDeploy(env) ? { ajustesNaoImplantados: true } : {}),
        ultimoDeploy: env.lastDeploy ? deployView(env.lastDeploy) : null,
    }
}

/** Lista agrupada por onde o ambiente executa (Servidor e PC), como na tela. */
export function environmentsListView(list: { items: EnvironmentDto[]; unmanaged: UnmanagedProjectDto[]; pcAvailable: boolean; pcReason: string | null; checkedAt: string; servers?: EnvironmentListServerDto[] }) {
    const groups = groupByMachine(list.items)
    const servers = list.servers ?? []
    return {
        servidor: groups.server.map(environmentRow),
        pc: groups.pc.map(environmentRow),
        // OPE-242: um grupo por servidor (nome, prontidão e os ambientes dele).
        ...(servers.length > 1
            ? {
                  porServidor: groupByPlacement(list.items, servers)
                      .filter((group) => group.kind === "server")
                      .map((group) => {
                          const server = servers.find((item) => item.id === group.serverId)
                          return { servidor: group.name, id: group.serverId, padrao: group.isDefault, disponivel: server?.available ?? false, ...(server?.reason ? { motivo: server.reason } : {}), ambientes: group.items.map((env) => env.slug) }
                      }),
              }
            : {}),
        pcDisponivel: list.pcAvailable,
        ...(list.pcReason ? { motivoPcIndisponivel: list.pcReason } : {}),
        naoGerenciados: list.unmanaged.length,
        consultadoEm: list.checkedAt,
    }
}

/** Detalhe do ambiente: só os nomes das variáveis (os valores nunca saem do servidor). */
export function environmentDetailView(env: EnvironmentDto) {
    return {
        ...environmentRow(env),
        origem: env.source,
        buildEm: env.buildOn,
        executarEm: env.runOn,
        noArEm: env.deployedOn ? placementLabel(env.deployedOn.buildOn, env.deployedOn.runOn) : null,
        servidorImplantado: env.deployedOn ? (env.deployedOn.serverId ?? null) : null,
        variaveis: env.envKeys,
        urlSaude: env.healthUrl,
        limites: { salvos: environmentLimitsText(env.limits), configuracao: env.limits, aplicados: appliedLimitsText(env.services), diferem: limitsPendingDeploy(env) },
        // Ajustes dos serviços do compose (OPE-211): texto simples, por decisão do dono.
        // A configuração vai sem os valores do environment, dos labels e do YAML avançado (podem ser segredo).
        ajustesDosServicos: { salvos: composeOverridesText(env.composeOverrides) || "sem ajustes", configuracao: redactComposeOverrides(env.composeOverrides), implantados: composeOverridesText(env.deployedComposeOverrides) || "sem ajustes", diferem: composeOverridesPendingDeploy(env) },
        servicos: env.services.map((service) => ({
            servico: service.service,
            container: service.container,
            estado: service.state,
            status: service.status,
            portas: service.ports,
            cpu: service.cpu,
            memoria: service.memory,
            // Uso em números (OPE-211): swap do cgroup e o disco (camada + volumes) da leitura a cada 5 min.
            swap: service.usage?.swapBytes != null ? formatUsageBytes(service.usage.swapBytes) : null,
            disco: service.usage?.diskBytes != null ? formatUsageBytes(service.usage.diskBytes) : null,
            versao: service.version,
            limites: service.limits ? limitsText(service.limits) : null,
        })),
        criadoEm: env.createdAt,
        atualizadoEm: env.updatedAt,
    }
}

/**
 * YAML avançado com todo valor escalar (não as chaves nem as tags) trocado por `[valor oculto]` e sem os
 * comentários (uma linha comentada pode guardar um segredo, ex.: `# SENHA: abc`).
 */
function redactOverrideYaml(yaml: string): string {
    if (!yaml.trim()) return yaml
    const doc = parseOverrideYaml(yaml)
    if (!doc || doc.errors.length) return HIDDEN_VALUE
    doc.commentBefore = null
    doc.comment = null
    visit(doc, (key, node) => {
        if (!node || typeof node !== "object") return
        const commented = node as { comment?: string | null; commentBefore?: string | null; spaceBefore?: boolean }
        if ("comment" in commented) commented.comment = null
        if ("commentBefore" in commented) commented.commentBefore = null
        if ("spaceBefore" in commented) commented.spaceBefore = false
        if (isScalar(node) && key !== "key" && node.value !== null) node.value = HIDDEN_VALUE
    })
    return doc.toString()
}

/**
 * Ajustes dos serviços sem os valores que podem ser segredo (OPE-211): os do `environment` e dos `labels`
 * (ficam as chaves) e os do YAML avançado (ficam as chaves e as tags). Para o modelo, o card e o histórico.
 */
export function redactComposeOverrides<T extends ComposeOverrides | null | undefined>(overrides: T): T {
    if (!overrides) return overrides
    const hide = (items: { key: string; value: string }[] | null) => (items ? items.map((item) => ({ key: item.key, value: HIDDEN_VALUE })) : items)
    return { ...overrides, services: overrides.services.map((item) => ({ ...item, environment: hide(item.environment), labels: hide(item.labels) })), yaml: redactOverrideYaml(overrides.yaml) }
}

/** Entrada sem os valores das variáveis nem os dos ajustes dos serviços (card e histórico do chat). */
export function redactEnvValues<T extends { env?: { key: string; value?: string }[]; composeOverrides?: ComposeOverrides | null }>(input: T): T {
    const result = { ...input }
    if (input.env) result.env = input.env.map((item) => ({ key: item.key, value: HIDDEN_VALUE }))
    if (input.composeOverrides) result.composeOverrides = redactComposeOverrides(input.composeOverrides)
    return result
}

export interface EnvironmentPatch {
    name?: string
    slug?: string
    source?: EnvironmentInput["source"]
    /** Lista completa das variáveis; valor vazio ou omitido mantém o salvo. */
    env?: { key: string; value?: string }[]
    ports?: number[]
    healthUrl?: string
    buildOn?: EnvironmentInput["buildOn"]
    runOn?: EnvironmentInput["runOn"]
    /** Substitui os limites salvos. */
    limits?: EnvironmentInput["limits"]
    /** Substitui os ajustes dos serviços salvos (OPE-211). */
    composeOverrides?: EnvironmentInput["composeOverrides"]
}

/** Valores do ambiente salvo com os campos enviados por cima (variáveis com valor vazio = mantém). */
export function mergeEnvironmentPatch(current: EnvironmentInput, patch: EnvironmentPatch): EnvironmentInput {
    return {
        name: patch.name ?? current.name,
        slug: patch.slug ?? current.slug,
        source: patch.source ?? current.source,
        env: patch.env ? patch.env.map((item) => ({ key: item.key, value: item.value ?? "" })) : current.env,
        ports: patch.ports ?? current.ports,
        healthUrl: patch.healthUrl ?? current.healthUrl,
        buildOn: patch.buildOn ?? current.buildOn,
        runOn: patch.runOn ?? current.runOn,
        limits: patch.limits ?? current.limits,
        composeOverrides: patch.composeOverrides === undefined ? current.composeOverrides : restoreHiddenOverrides(patch.composeOverrides, current.composeOverrides ?? null),
    }
}

/** Erro acionável de `[valor oculto]` sem valor salvo para manter (vai para o modelo). */
export class HiddenOverrideValueError extends Error {}

/**
 * Ajustes reenviados a partir do `get_environment` (OPE-211): o `[valor oculto]` mantém o valor salvo, nunca é
 * gravado. No `environment` e nos `labels`, vale o salvo da mesma chave no mesmo serviço; no YAML avançado, o
 * mascarado igual ao do salvo mantém o YAML salvo. Sem valor salvo para manter, recusa com o que fazer.
 */
export function restoreHiddenOverrides(next: ComposeOverrides | null, saved: ComposeOverrides | null): ComposeOverrides | null {
    if (!next) return next
    const services = next.services.map((item) => {
        const before = saved?.services.find((service) => service.service === item.service)
        const restore = (field: "environment" | "labels", label: string) => {
            const entries = item[field]
            if (!entries) return entries
            return entries.map((entry) => {
                if (entry.value !== HIDDEN_VALUE) return entry
                const kept = before?.[field]?.find((old) => old.key === entry.key)
                if (!kept) throw new HiddenOverrideValueError(`${label} ${entry.key} do serviço ${item.service} veio como ${HIDDEN_VALUE} e não há valor salvo para manter: envie o valor real ou tire a chave.`)
                return { key: entry.key, value: kept.value }
            })
        }
        return { ...item, environment: restore("environment", "A variável"), labels: restore("labels", "O label") }
    })
    let yaml = next.yaml
    if (yaml.includes(HIDDEN_VALUE)) {
        if (saved && saved.yaml.trim() && yaml.trim() === redactOverrideYaml(saved.yaml).trim()) yaml = saved.yaml
        else throw new HiddenOverrideValueError(`O YAML avançado veio com ${HIDDEN_VALUE}: reenvie o YAML como o get_environment devolveu (sem mudar nada) para manter o salvo, ou envie o YAML completo com os valores reais.`)
    }
    return { ...next, services, yaml }
}

export function mergeSettingsPatch(current: EnvironmentsSettings, patch: Partial<EnvironmentsSettings>): EnvironmentsSettings {
    return { baseDir: patch.baseDir ?? current.baseDir, registryPort: patch.registryPort ?? current.registryPort, keepTags: patch.keepTags ?? current.keepTags, portLinkHost: patch.portLinkHost ?? current.portLinkHost }
}

/** Patch de um servidor pelas ferramentas (OPE-241): só os campos enviados mudam; segredo ausente mantém o salvo. */
export interface ServerPatch extends Partial<EnvironmentsSettings> {
    name?: string
    host?: string
    port?: number
    username?: string
    authKind?: ServerAuthKind
    password?: string
    privateKey?: string
    passphrase?: string
}

export function mergeServerPatch(current: EnvironmentServerDto, patch: ServerPatch): EnvironmentServerInput {
    return {
        name: patch.name ?? current.name,
        host: patch.host ?? current.host ?? "",
        port: patch.port ?? current.port,
        username: patch.username ?? current.username ?? "",
        authKind: patch.authKind ?? current.authKind,
        password: patch.password || undefined,
        privateKey: patch.privateKey || undefined,
        privateKeyFileName: null,
        passphrase: patch.passphrase || undefined,
        // A ferramenta não confia em identidade: mudar host ou porta limpa a confiada (o dono confia pela tela).
        hostFingerprint: current.hostFingerprint,
        settings: mergeSettingsPatch(current.settings, patch),
    }
}

export const SERVER_PATCH_SECRETS = ["password", "privateKey", "passphrase"] as const

/** Entrada da ferramenta sem os segredos (card, histórico e confirmação). */
export function redactServerSecrets<T extends Partial<Record<(typeof SERVER_PATCH_SECRETS)[number], string | undefined>>>(input: T): T {
    const copy: Record<string, unknown> = { ...input }
    for (const key of SERVER_PATCH_SECRETS) if (typeof copy[key] === "string" && copy[key]) copy[key] = HIDDEN_VALUE
    return copy as T
}

/** Servidor para as ferramentas: sem segredos, só se há senha/passphrase e a impressão digital da chave. */
export function serverView(server: EnvironmentServerDto) {
    return {
        id: server.id,
        nome: server.name,
        padrao: server.isDefault,
        host: server.host,
        porta: server.port,
        usuario: server.username,
        credencial: { tipo: server.authKind === "key" ? "chave" : "senha", chave: server.keyInfo?.fingerprint ? `${server.keyInfo.type ?? "chave"} ${server.keyInfo.fingerprint}` : null, chaveDefinida: server.hasPrivateKey, senhaDefinida: server.hasPassword, passphraseDefinida: server.hasPassphrase },
        identidade: server.hostFingerprint,
        identidadeMudou: server.hostKeyMismatch?.fingerprint ?? null,
        prontidao: server.readiness,
        motivo: server.reason,
        ultimoTeste: server.lastTest ? { ok: server.lastTest.ok, em: server.lastTest.at, mensagem: server.lastTest.message, docker: server.lastTest.docker, compose: server.lastTest.compose } : null,
        configuracoes: server.settings,
        ambientes: server.environments.map((env) => env.name),
    }
}

/** Patch do builder: só os campos enviados mudam; `null` em um limite tira o limite. */
export function mergeBuilderPatch(current: EnvironmentsBuilder, patch: Partial<EnvironmentsBuilder>): EnvironmentsBuilder {
    const pick = <K extends keyof EnvironmentsBuilder>(key: K): EnvironmentsBuilder[K] => (patch[key] === undefined ? current[key] : (patch[key] as EnvironmentsBuilder[K]))
    return { name: pick("name"), memoryGb: pick("memoryGb"), cpus: pick("cpus"), swapGb: pick("swapGb"), useAsDefault: pick("useAsDefault"), allowNetworkHost: pick("allowNetworkHost") }
}

/** Builder do servidor para as ferramentas: estado, limites (salvos e aplicados), uso e avisos. */
export function builderView(builder: EnvironmentsBuilderDto) {
    return {
        nome: builder.name,
        gerenciado: builder.managed,
        estado: BUILDER_STATUS_LABELS[builder.status],
        driver: builder.driver,
        container: builder.container,
        padraoDoHost: builder.isHostDefault,
        limitesAplicados: builder.applied ? limitsText(builder.applied) : null,
        configuracao: builder.config ? { ...builder.config, limites: limitsText(builder.config) } : null,
        uso: builder.usage ? { cpu: `${builder.usage.cpuPercent.toFixed(1)}%`, ram: `${builder.usage.memoryUsage} (${builder.usage.memoryPercent.toFixed(1)}%)` } : null,
        servidor: builder.host,
        buildEmAndamento: builder.buildRunning,
        recriacaoPendente: Boolean(builder.pending),
        avisos: builderNotices(builder).map((notice) => notice.text),
        ...(builder.managed ? {} : { sugestaoParaGerenciar: builder.suggested }),
    }
}

interface FinishedDeploy {
    _id: unknown
    kind: EnvironmentDeploySummaryDto["kind"]
    status: EnvironmentDeploySummaryDto["status"]
    ref: string | null
    commit: string | null
    buildOn: EnvironmentDeploySummaryDto["buildOn"]
    runOn: EnvironmentDeploySummaryDto["runOn"]
    error: string | null
    startedAt: Date | string
    finishedAt: Date | string | null
    version?: string | null
    composeVersion?: number | null
}

/** Aviso do fim do deploy para a sessão do agente (texto ao modelo + selo no chat). */
export function deployNoticeText(deploy: FinishedDeploy, env: { name: string; slug: string } | null): { text: string; display: string } {
    const name = env ? `${env.name} (${env.slug})` : "do ambiente"
    const kind = DEPLOY_KIND_LABELS[deploy.kind]
    const ok = deploy.status === "success"
    const duration = deploy.finishedAt ? formatDuration(new Date(deploy.finishedAt).getTime() - new Date(deploy.startedAt).getTime()) : null
    const ref = [deploy.ref, deploy.commit ? deploy.commit.slice(0, 12) : null].filter(Boolean).join(" @ ")
    const details = [
        `resultado: ${ok ? "sucesso" : "falhou"}`,
        duration ? `duração: ${duration}` : null,
        ref ? `ref: ${ref}` : null,
        deploy.version ? `versão: v${deploy.version}` : null,
        deploy.composeVersion ? `compose: v${deploy.composeVersion}` : null,
        placementLabel(deploy.buildOn, deploy.runOn).toLowerCase(),
        !ok && deploy.error ? `erro: ${deploy.error.slice(0, 500)}` : null,
    ].filter(Boolean)
    return {
        text: `[Aviso automático] O ${kind.toLowerCase()} ${env ? `do ambiente ${name}` : name} (deployId ${String(deploy._id)}) terminou — ${details.join("; ")}. Informe o usuário em poucas palavras${ok ? "" : " e, se ajudar, leia o fim do log com get_environment_deploy"}.`,
        display: `${kind} de ${env?.slug ?? "ambiente"} ${ok ? "concluído" : "falhou"}${duration ? ` (${duration})` : ""}`,
    }
}

export function registryCleanupNoticeText(result: { ok: true; message: string } | { ok: false; error: string }): { text: string; display: string } {
    return result.ok
        ? { text: `[Aviso automático] A limpeza do registry dos ambientes terminou: ${result.message}. Informe o usuário em poucas palavras.`, display: "Limpeza do registry concluída" }
        : { text: `[Aviso automático] A limpeza do registry dos ambientes falhou: ${result.error.slice(0, 500)}. Informe o usuário.`, display: "Limpeza do registry falhou" }
}
