import { randomBytes, randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { loadCentral, repoForProject } from "@/features/agentic/server/centrals"
import { lastLine, type HostRunner } from "@/features/local-docker/server/shell"
import {
    adoptedRevisionCommand,
    cancelPorts,
    composeCollisions,
    composeOwnersCommand,
    foreignComposeOwners,
    mountedVolumesCommand,
    parseMountedVolumes,
    type KnownVolume,
    centralCheckoutCommand,
    centralResolveCommand,
    GIT_TOKEN_ENV,
    originCleanupCommand,
    parseFullCommit,
    remoteCentralCloneCommand,
    removeRemoteCentralCommand,
    repoUrlProblem,
    transferApplyCommand,
    cleanTreeCommand,
    configCommand,
    downCommand,
    envDir,
    ensureEnvDirCommand,
    envFileContent,
    envFileFromProject,
    forwardPorts,
    imagesExistCommand,
    logsCommand,
    overrideCheckCommand,
    packageVersionCommand,
    parseCommit,
    parsePackageVersion,
    registryImage,
    registryRepository,
    removeEnvDirCommand,
    removeEnvFileCommand,
    removeGeneratedCommand,
    removeWorktreeCommand,
    restartCommand,
    bootstrapDeployedFilesCommand,
    dropDeployedFilesCommand,
    promoteDeployedFilesCommand,
    restoreDeployedFilesCommand,
    stageDeployedFilesCommand,
    startCommand,
    writeFileCommand,
    type ComposePlan,
} from "../commands"
import { composeVolumeDefinitions, overrideYaml, parseComposeConfig, runOnPcProblem, selectServices, withOverrideMounts, type ComposeService } from "../compose-config"
import { HIDDEN_VALUE } from "../opex-format"
import { overrideYamlKeys, overrideYamlServices } from "../override-yaml"
import { composeOverridesOf, customizedFields, overrideServiceNames, ownImageServices, serviceOverrideText } from "../service-overrides"
import { DEPLOY_HEARTBEAT_MS, DEPLOY_LOG_MAX, ENVIRONMENTS_AUDIT_ENTITY, ENV_FILE, MANAGED_COMPOSE_FILE, OVERRIDE_FILE } from "../constants"
import { executionSteps, type DeployStep } from "../pipeline"
import { environmentLimitsOf, limitsForService, limitsText, unknownLimitServices, type ResourceLimits } from "../resource-limits"
import { DEFAULT_CODE_DELIVERY, REMOTE_PLACEMENT_PROBLEM, type CodeDelivery, type ComposeOverrides, type EnvironmentActionInput, type EnvironmentLimits, type EnvironmentsSettings, type Machine, type OriginCleanup } from "../schemas"
import type { DeployKind } from "../types"
import { emitDeploy, openDeployChannel } from "./hub"
import { newJobId } from "@/features/local-docker/server/detached"
import { claimEnvironmentLock, hasRunningDeploy, hostJobProbe, recordLockJob, releaseEnvironmentLock } from "./action-lock"
import { Environment, EnvironmentDeploy, type DeployCheckpoint, type IEnvironment, type IEnvironmentDeploy } from "./models"
import { pendingIdOf } from "./unclaimed-volumes"
import { currentComposeRevision, deleteComposeRevisions, markComposeDeployed } from "./compose-revisions"
import { ensureComposeEnvFiles } from "./env-files"
import { composePlanOf, envVarsOf, loadEnvironment } from "./service"
import { envLog, publishEnvironment, runEnvHost, type MachineAccess } from "./settings"
import { assertEnvServerReady, envServerAccess, OPEX_KEY, pinServerRunner, readJobLocation, resolveEnvServer, runServerBuild, toRunners, type EnvServer, type EnvServerAccess, type ServerRunners } from "./access"
import type { OriginServerPlan } from "../pipeline"
import type { SshTarget } from "./ssh-runner"

/** Trava do build no PC (um por vez), por processo. */
const PC_LOCK_KEY = Symbol.for("opex.environments.pc-build")
const lockStore = globalThis as unknown as Record<symbol, Promise<void> | undefined>

async function withPcLock<T>(run: () => Promise<T>): Promise<T> {
    const previous = lockStore[PC_LOCK_KEY] ?? Promise.resolve()
    let release!: () => void
    lockStore[PC_LOCK_KEY] = new Promise<void>((resolve) => (release = resolve))
    try {
        await previous
        return await run()
    } finally {
        release()
    }
}

/** Ambientes com deploy em andamento neste processo (um por ambiente). */
const BUSY_KEY = Symbol.for("opex.environments.busy")
const busyStore = globalThis as unknown as Record<symbol, Set<string> | undefined>
const busy = () => (busyStore[BUSY_KEY] ??= new Set())

/** Id deste processo (dono dos deploys que ele conduz). */
const RUNNER_KEY = Symbol.for("opex.environments.runner-id")
const runnerStore = globalThis as unknown as Record<symbol, string | undefined>
export const runnerId = () => (runnerStore[RUNNER_KEY] ??= `${process.pid}-${randomBytes(4).toString("hex")}`)

class StepError extends Error {}

/** Compose gerenciado com `build`: não há código-fonte na pasta (fora do escopo da OPE-191). */
export const MANAGED_BUILD_UNSUPPORTED = "Compose gerenciado não tem código-fonte: use `image:` nos serviços ou a origem central"
export const MANAGED_COMPOSE_MISSING = "O ambiente não tem compose: escreva-o em Compose e implante de novo"

export const INTERRUPTED_BEFORE_EXECUTION = "O deploy foi interrompido antes de subir (o app reiniciou). Tente de novo."
/** Outra ação no host (ou o início de um deploy) segura a reserva do ambiente, em qualquer processo (OPE-265). */
export const ENVIRONMENT_ACTION_RUNNING = "Há uma ação deste ambiente em andamento. Tente de novo em instantes."

interface DeployContext {
    deployId: string
    /** Executor do servidor do ambiente (preso ao destino em que o deploy começou). */
    run: HostRunner
    write: (text: string) => void
    /** Servidor do ambiente (OPE-242): a fila do build e os textos do log. */
    server?: EnvServer
    /** Mover entre servidores: executor do servidor de origem (derrubar e limpar lá). */
    originRun?: HostRunner | null
    /** Executor do Servidor do Opex (resolver a ref da central no modo Transferir). */
    opexRun?: HostRunner
    /** Alvos SSH presos no início do deploy para a transferência do código (as mesmas pontas que resolvem e aplicam). */
    transfer?: { source: SshTarget | null; dest: SshTarget | null }
}

const OPEX_SERVER: EnvServer = { key: OPEX_KEY, id: null, remote: false, name: "Servidor do Opex" }

async function runStep(ctx: DeployContext, step: Pick<DeployStep, "label" | "command" | "timeoutMs" | "host">, options: { redactedAs?: string; jobId?: string; on?: HostRunner } = {}): Promise<string> {
    ctx.write(`\n\u001b[36m▸ ${step.label}\u001b[0m\n`)
    const run = options.on ?? (step.host === "origin" ? ctx.originRun : ctx.run)
    if (!run) throw new StepError(`${step.label}: sem acesso ao servidor de origem`)
    // Desacoplado do shell do OpenCode: o comando sobrevive ao OpenCode descartar o shell no meio.
    const result = await run(step.command, step.timeoutMs, { onOutput: ctx.write, redactedAs: options.redactedAs, detached: true, ...(options.jobId ? { jobId: options.jobId } : {}) })
    if (result.exitCode !== 0) throw new StepError(`${step.label} falhou (código ${result.exitCode ?? "?"})`)
    return result.output
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Job do passo `index` da fase de execução: fixo, para um processo novo reencontrar o comando no host. */
export const executionJobId = (deployId: string, index: number) => `envdeploy-${deployId}-${index}`

interface RunStepsOptions {
    /** Primeiro passo (retomada). */
    start?: number
    /** Falha anterior à retomada (só os `always` seguem). */
    failure?: string | null
    /** Antes de cada passo: grava o ponto de retomada. */
    onStep?: (index: number, failure: string | null) => Promise<void>
    /** Ids fixos dos jobs (fase de execução). */
    jobIds?: (index: number) => string
}

/** Roda os passos; os `always` rodam mesmo depois de uma falha. */
async function runSteps(ctx: DeployContext, steps: DeployStep[], options: RunStepsOptions = {}): Promise<void> {
    let failure: unknown = options.failure ? new StepError(options.failure) : null
    for (let index = options.start ?? 0; index < steps.length; index++) {
        const step = steps[index]!
        if (failure && !step.always) continue
        await options.onStep?.(index, failure ? messageOf(failure) : null)
        if (step.note) ctx.write(`\n${step.note}\n`)
        try {
            const jobId = options.jobIds?.(index)
            const exec = () => runStep(ctx, step, { jobId })
            // A reserva da fila do servidor leva o job deste passo (F8): só outro job a toma, e só com este terminado.
            if (step.lock === "server") await runServerBuild(ctx.server ?? OPEX_SERVER, exec, { jobId, host: ctx.run })
            else if (step.lock === "pc") await withPcLock(exec)
            else await exec()
        } catch (error) {
            // A limpeza da origem não derruba o deploy: o destino já está no ar.
            if (step.tolerant) ctx.write(`\n\u001b[33mNão foi possível concluir "${step.label}": ${messageOf(error)}. O deploy no destino está concluído; o que não foi apagado continua na origem (apague por lá ou com Mover de novo).\u001b[0m\n`)
            else if (!failure) failure = error
        }
    }
    if (failure) throw failure
}

/**
 * Log e sinal de vida do deploy: cada pedaço vai ao hub (ao vivo) e, a cada `DEPLOY_HEARTBEAT_MS`, o
 * log e o `heartbeatAt` vão ao banco — se o app reiniciar no meio, outro processo vê o sinal vencido,
 * retoma o deploy e continua o log de onde parou.
 */
function deployRecorder(deployId: string, initialLog = "") {
    let log = initialLog
    let dirty = false
    let saving: Promise<unknown> = Promise.resolve()
    const persist = () => {
        const set: Record<string, unknown> = { heartbeatAt: new Date(), runnerId: runnerId() }
        if (dirty) set.log = clipLog(log)
        dirty = false
        saving = saving.then(() => EnvironmentDeploy.updateOne({ _id: deployId, status: "running" }, { $set: set })).catch((error: unknown) => envLog.warn({ err: error, deployId }, "[environments] Falha ao gravar o andamento do deploy"))
    }
    const timer = setInterval(persist, DEPLOY_HEARTBEAT_MS)
    timer.unref?.()
    return {
        write: (text: string) => {
            log += text
            dirty = true
            emitDeploy(deployId, { type: "log", text })
        },
        log: () => log,
        /** Para o sinal de vida (depois do fim do deploy). */
        stop: async () => {
            clearInterval(timer)
            await saving
        },
    }
}

const clipLog = (log: string) => (log.length > DEPLOY_LOG_MAX ? log.slice(-DEPLOY_LOG_MAX) : log)

/** Versão do `package.json` da pasta do ambiente (falha só vira `null`). */
async function readVersion(ctx: DeployContext, plan: ComposePlan): Promise<string | null> {
    const result = await ctx.run(packageVersionCommand(plan), 30_000, { retryOnLost: true }).catch(() => null)
    const version = result?.exitCode === 0 ? parsePackageVersion(result.output) : null
    if (version) ctx.write(`\nVersão do app: v${version}\n`)
    return version
}

/** Sem token do GitHub no modo Clonar (OPE-242). */
export const GITHUB_TOKEN_MISSING = "Cadastre um token em Integrações › GitHub ou use Transferir o código pelo Opex"

/** "1,2 s", "14 s". */
const seconds = (ms: number) => `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`

/**
 * Central num servidor remoto (OPE-242): o código chega transferido pelo Opex (`git archive` no Servidor do Opex, `tar`
 * lá, com o manifesto) ou clonado no servidor (credencial do GitHub do Opex pela entrada padrão). Devolve o commit.
 */
async function prepareRemoteCentral(ctx: DeployContext, env: IEnvironment, settings: EnvironmentsSettings, centralId: string, ref: string): Promise<string | null> {
    const server = ctx.server!
    const { doc, config } = await loadCentral(centralId)
    const delivery: CodeDelivery = env.codeDelivery ?? DEFAULT_CODE_DELIVERY
    if (delivery === "clone") {
        ctx.write(`\nCódigo: clonado no servidor ${server.name} (credencial do GitHub do Opex, não gravada no servidor).\n`)
        const { getIntegrationConfig } = await import("@/lib/integrations/runtime")
        const token = (await getIntegrationConfig("github").catch(() => null))?.token
        if (!token) throw new StepError(GITHUB_TOKEN_MISSING)
        const repo = doc.projectId ? await repoForProject(doc.projectId) : null
        const url = repo?.repoUrl ? (repo.repoUrl.endsWith(".git") ? repo.repoUrl : `${repo.repoUrl}.git`) : ""
        const problem = repoUrlProblem(url)
        if (problem) throw new StepError(problem)
        const label = `Clonando a ref ${ref} no servidor`
        ctx.write(`\n\u001b[36m▸ ${label}\u001b[0m\n`)
        // Sem modo destacado: o job destacado gravaria o script (e o token) em disco.
        const result = await ctx.run(remoteCentralCloneCommand(settings, env.slug, url, ref, String(env._id)), 600_000, { onOutput: ctx.write, secretEnv: { [GIT_TOKEN_ENV]: String(token) }, redactedAs: `git fetch ${url} (${ref}; credencial pela entrada padrão)` })
        if (result.exitCode !== 0) throw new StepError(`${label} falhou (código ${result.exitCode ?? "?"})`)
        return parseCommit(result.output)
    }
    ctx.write(`\nCódigo: transferido pelo Opex para ${server.name} (git archive no Servidor do Opex, tar no servidor).\n`)
    const resolved = await runStep(ctx, { label: `Resolvendo a ref ${ref} no Opex`, command: centralResolveCommand(config.sessionDirectory, ref), timeoutMs: 300_000 }, { on: ctx.opexRun ?? runEnvHost })
    const sha = parseFullCommit(resolved)
    if (!sha) throw new StepError(`Não foi possível resolver a ref ${ref} no repositório da central`)
    ctx.write(`\n\u001b[36m▸ Transferindo o código pelo Opex (${ref} @ ${sha.slice(0, 12)})\u001b[0m\n`)
    const startedAt = Date.now()
    let lastReport = startedAt
    const { formatBytes, transferCentralCode } = await import("./code-transfer")
    try {
        const { bytes } = await transferCentralCode({
            repo: config.sessionDirectory,
            sha,
            environmentId: String(env._id),
            serverId: server.id!,
            serverName: server.name,
            source: ctx.transfer?.source ?? null,
            dest: ctx.transfer?.dest ?? null,
            onProgress: (count) => {
                if (Date.now() - lastReport < 2_000) return
                lastReport = Date.now()
                ctx.write(`Transferindo o código: ${formatBytes(count)}…\n`)
            },
        })
        ctx.write(`Código transferido: ${formatBytes(bytes)} em ${seconds(Date.now() - startedAt)}.\n`)
    } catch (error) {
        throw new StepError(`Transferindo o código falhou: ${messageOf(error)}`)
    }
    const output = await runStep(ctx, { label: "Aplicando o código", command: transferApplyCommand(settings, env.slug, String(env._id), sha), timeoutMs: 300_000 })
    return parseCommit(output)
}

/** Busca/atualiza o código e devolve o commit (`null` = pasta sem git). */
async function prepareSource(ctx: DeployContext, env: IEnvironment, settings: EnvironmentsSettings, plan: ComposePlan, ref: string | null, kind: DeployKind): Promise<string | null> {
    const source = env.source
    if (source.kind === "central" && ctx.server?.remote) return prepareRemoteCentral(ctx, env, settings, source.centralId, ref ?? source.ref)
    if (source.kind === "central") {
        const { config } = await loadCentral(source.centralId)
        const output = await runStep(ctx, { label: `Código da ref ${ref ?? source.ref}`, command: centralCheckoutCommand(settings, config.sessionDirectory, env.slug, ref ?? source.ref), timeoutMs: 300_000 })
        return parseCommit(output)
    }
    if (source.kind === "managed") {
        await runStep(ctx, { label: "Pasta do ambiente", command: ensureEnvDirCommand(settings, env.slug), timeoutMs: 30_000 })
        ctx.write("\nCompose gerenciado: sem código-fonte nem git.\n")
        return null
    }
    if (!source.git) {
        ctx.write("\nPasta sem git: o redeploy só refaz o build.\n")
        return null
    }
    const output = await runStep(ctx, { label: source.pullOnRedeploy && kind === "deploy" ? "git pull" : "Commit atual", command: adoptedRevisionCommand(plan, source.pullOnRedeploy && kind === "deploy"), timeoutMs: 300_000 })
    return parseCommit(output)
}

/**
 * `.env.opex`, arquivos de variáveis do compose, `config`, bloqueio de executar no PC e o override com
 * as imagens. Devolve os serviços e os arquivos de variáveis que o compose declara.
 */
async function prepareCompose(ctx: DeployContext, env: IEnvironment, settings: EnvironmentsSettings, plan: ComposePlan, access: MachineAccess, target: { buildOn: Machine; runOn: Machine }, tag: string): Promise<{ services: ComposeService[]; envFiles: string[]; composeVersion: number | null; ownImages: string[] }> {
    const overrides = composeOverridesOf(env.composeOverrides)
    // Ambiente implantado antes da cópia do último deploy existir: a cópia sai dos arquivos de agora, antes de
    // regravá-los (inclusive no mover: até o fim, o implantado continua sendo o da origem).
    if (env.deployedOn) {
        await runStep(ctx, { label: "Cópia do último deploy", command: bootstrapDeployedFilesCommand(plan, String(env._id), deployedExtras(env)), timeoutMs: 30_000 }, { redactedAs: `guardar ${OVERRIDE_FILE} e ${ENV_FILE} do último deploy (se ainda não guardados)` })
    }
    const ownImages = ownImageServices(overrides)
    const composeVersion = env.source.kind === "managed" ? await writeManagedCompose(ctx, env, plan) : null
    const vars = envVarsOf(env)
    if (vars.length) {
        await runStep(ctx, { label: "Variáveis extras", command: writeFileCommand(plan, ENV_FILE, envFileContent(vars)), timeoutMs: 30_000 }, { redactedAs: `gravar ${ENV_FILE} (${vars.length} variável(is), valores ocultos)` })
    } else {
        // O compose usa o `.env.opex` sempre que ele existe: o do deploy anterior não pode continuar valendo.
        await runStep(ctx, { label: "Sem variáveis extras", command: removeEnvFileCommand(plan), timeoutMs: 30_000 })
    }
    // O override entra em todo comando do compose: grava um vazio antes do `config`.
    await runStep(ctx, { label: "Override (inicial)", command: writeFileCommand(plan, OVERRIDE_FILE, overrideYaml({ services: [], images: {}, withEnvFile: false })), timeoutMs: 30_000 })
    // Arquivo de variáveis declarado pelo compose e ausente na pasta (ex.: o 1º deploy) é criado vazio.
    const envFiles = await ensureComposeEnvFiles(plan, access.targets.server, ctx.run, { write: ctx.write })
    // A saída do `config` traz as variáveis já resolvidas (segredos): nunca vai para o log.
    ctx.write(`\n\u001b[36m▸ Lendo o compose\u001b[0m\n`)
    const read = await ctx.run(configCommand(plan, access.targets.server), 60_000, { detached: true, redactedAs: "docker compose config (saída omitida: contém as variáveis)" })
    if (read.exitCode !== 0) throw new StepError(`Lendo o compose falhou (código ${read.exitCode ?? "?"})${configError(read.output)}`)
    const parsed = parseComposeConfig(read.output)
    if (!parsed) throw new StepError("Não foi possível ler o docker compose config")
    const services = selectServices(parsed, plan.services)
    if (!services.length) throw new StepError("Nenhum serviço do compose para implantar")
    const names = services.map((service) => service.name).join(", ")
    if (composeVersion !== null) {
        // Antes de qualquer build: o compose gerenciado não tem código-fonte na pasta.
        if (services.some((service) => service.hasBuild && !ownImages.includes(service.name))) throw new StepError(MANAGED_BUILD_UNSUPPORTED)
        ctx.write(`Compose gerenciado v${composeVersion} (${services.length} serviço(s)): ${names}\n`)
    } else ctx.write(`Compose lido: ${services.length} serviço(s): ${names}\n`)
    if (target.runOn === "pc" && plan.filesOn === "server") {
        const problem = runOnPcProblem(withOverrideMounts(services, overrides))
        if (problem) throw new StepError(problem)
    }
    const cross = target.buildOn !== target.runOn
    const images = cross ? Object.fromEntries(services.filter((service) => service.hasBuild && !ownImages.includes(service.name)).map((service) => [service.name, registryImage(settings, env.slug, service.name, tag)])) : {}
    const limits = deployLimits(ctx, environmentLimitsOf(env.limits), services)
    deployOverrides(ctx, overrides, services)
    const volumeOwner = env.source.kind === "adopted" ? undefined : { id: String(env._id), definitions: composeVolumeDefinitions(read.output) }
    const overrideInput = { services, images, withEnvFile: vars.length > 0, envFilePath: envFileFromProject(plan), limits, volumeOwner }
    await runStep(ctx, { label: "Override do opex", command: writeFileCommand(plan, OVERRIDE_FILE, overrideYaml({ ...overrideInput, overrides })), timeoutMs: 30_000 }, { redactedAs: `gravar ${OVERRIDE_FILE} (conteúdo omitido)` })
    // Antes de qualquer build: YAML avançado ruim ou um Compose sem `!reset`/`!override` (< 2.24.4) falham aqui.
    if (overrideServiceNames(overrides).length) await checkOverride(ctx, plan, access, overrides, overrideYaml({ ...overrideInput, overrides: null }))
    return { services, envFiles, composeVersion, ownImages }
}

/**
 * Progresso da execução: `upStarted` = o passo que sobe os containers começou; `upDone` = ele terminou sem erro (o
 * passo seguinte começou sem falha). Começado e não terminado = estado dos containers indeterminado.
 */
interface ExecutionProgress {
    upStarted: boolean
    upDone: boolean
    /** Mover entre servidores: o passo que derruba a origem terminou sem erro (OPE-242, F2). */
    originDown: boolean
}

const newProgress = (): ExecutionProgress => ({ upStarted: false, upDone: false, originDown: false })

/**
 * Depois de um mover entre servidores que falhou com o destino já no ar (OPE-242, F2): o destino passa a ser o implantado e,
 * se a origem não foi derrubada, ela fica pendente (o próximo deploy a retira). Origem derrubada = nada pendente.
 */
const pendingOriginAfterFailure = (origin: Pick<EnvServer, "id"> | null, from: Machine | null, progress: ExecutionProgress): PendingOrigin | null | undefined =>
    origin && from ? (progress.originDown ? null : { serverId: origin.id, runOn: from }) : undefined

type PendingOrigin = NonNullable<IEnvironment["pendingOrigin"]>

/** Volumes do ambiente registrados no servidor (`key` de `resolveEnvServer`). */
const knownVolumesOn = (env: Pick<IEnvironment, "ownedVolumes">, server: string): KnownVolume[] => (env.ownedVolumes ?? []).filter((volume) => volume.server === server).map(({ name, createdAt }) => ({ name, createdAt }))

/**
 * Mover entre servidores (OPE-242, F10): antes de mexer em qualquer servidor, registra os volumes que os containers do
 * ambiente montam na origem. Volumes de antes do label do Opex não têm como provar o dono; com "Manter", eles ficam lá e
 * o retorno os reconhece por este registro (mesmo nome e mesma criação). Nada montado (origem já derrubada) = mantém o
 * que já estava registrado.
 */
async function recordOriginVolumes(ctx: DeployContext, env: IEnvironment, origin: EnvServerAccess, from: Machine): Promise<void> {
    if (!ctx.originRun || env.source.kind === "adopted") return
    const recorded = await recordMountedVolumes(env, origin, from, ctx.originRun).catch((error: unknown) => {
        throw new StepError(`Não foi possível registrar os volumes do ambiente em ${origin.name} antes de mover: ${messageOf(error)}. Nada foi alterado.`)
    })
    if (recorded.length) ctx.write(`Volumes do ambiente em ${origin.name} registrados (${recorded.join(", ")}): voltar para lá os reconhece.\n`)
}

/**
 * Registra em `ownedVolumes` os volumes que os containers do ambiente montam agora no servidor (antes de um mover ou de
 * Derrubar, que remove os containers e mantém os volumes). Devolve os nomes registrados; falha do Docker = erro.
 */
async function recordMountedVolumes(env: IEnvironment, server: EnvServerAccess, on: Machine, run: HostRunner): Promise<string[]> {
    const plan = composePlanOf(env, server.settings)
    const result = await run(mountedVolumesCommand(plan, server.access.targets[on]), 60_000, { retryOnLost: true })
    if (result.exitCode !== 0) throw new Error(`código ${result.exitCode ?? "?"}: ${lastLine(result.output)}`)
    const mounted = parseMountedVolumes(result.output)
    if (!mounted.length) return []
    await mergeOwnedVolumes(env, server.key, mounted)
    return mounted.map((volume) => volume.name)
}

/**
 * Mescla em `ownedVolumes` os volumes de um servidor sem reescrever o array lido antes (OPE-242, F17): tira só as entradas
 * daquele servidor com os mesmos nomes e acrescenta as novas, no banco. Registros de outros servidores gravados no meio
 * (Derrubar, Vincular volumes em outra aba) ficam.
 */
async function mergeOwnedVolumes(env: IEnvironment, serverKey: string, volumes: readonly KnownVolume[]): Promise<void> {
    const names = new Set(volumes.map((volume) => volume.name))
    const entries = volumes.map((volume) => ({ server: serverKey, name: volume.name, createdAt: volume.createdAt }))
    // Uma gravação só (F18): a lista nova sai da atual no banco e vai inteira, condicionada à revisão lida; outra gravação
    // no meio muda a revisão e a mescla é refeita sobre a lista nova. Uma falha deixa a lista anterior intacta.
    for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt += 1) {
        const current = await Environment.findOne({ _id: env._id }).select({ ownedVolumes: 1, ownedVolumesRev: 1 }).lean<Pick<IEnvironment, "ownedVolumes" | "ownedVolumesRev">>()
        if (!current) throw new DomainError(404, "Ambiente não encontrado", "ENVIRONMENT_NOT_FOUND")
        const rev = current.ownedVolumesRev ?? null
        const next = [...(current.ownedVolumes ?? []).filter((volume) => volume.server !== serverKey || !names.has(volume.name)), ...entries]
        const result = await Environment.updateOne({ _id: env._id, ownedVolumesRev: rev }, { $set: { ownedVolumes: next, ownedVolumesRev: (rev ?? 0) + 1 } })
        if (result.matchedCount > 0) {
            env.ownedVolumes = next
            return
        }
    }
    throw new Error("os volumes do ambiente foram alterados ao mesmo tempo por outra ação; tente de novo")
}

const MERGE_ATTEMPTS = 5

/**
 * O projeto do Compose com o nome do ambiente no Docker do destino não pode ser de outra pasta (OPE-242, F4): o `up
 * --remove-orphans` derrubaria serviços dele ou reaproveitaria os volumes. Confere antes de mexer no destino (só num
 * servidor novo para o ambiente).
 */
async function assertComposeProjectFree(ctx: DeployContext, plan: ComposePlan, serverName: string, environmentId: string, known: readonly KnownVolume[] = []): Promise<void> {
    const result = await ctx.run(composeOwnersCommand(plan, environmentId), 30_000, { retryOnLost: true })
    if (result.exitCode !== 0) throw new StepError(`Não foi possível conferir os projetos do Compose em ${serverName} (código ${result.exitCode ?? "?"}): ${lastLine(result.output)}`)
    const collisions = composeCollisions(result.output, known)
    // Só volumes sem dono nem registro (ex.: legado de quando o ambiente rodava aqui, com o histórico já expirado): o dono
    // pode vinculá-los explicitamente no card do ambiente (OPE-242, F10). Containers de outra pasta ou volumes de outro
    // ambiente nunca são vinculáveis.
    if (!collisions.dirs.length && !collisions.labeled.length && collisions.unclaimed.length) {
        const names = collisions.unclaimed.map((volume) => volume.name).join(", ")
        await EnvironmentDeploy.updateOne({ _id: ctx.deployId }, { $set: { unclaimedVolumes: { id: randomUUID(), serverId: ctx.server?.id ?? null, server: ctx.server?.key ?? OPEX_KEY, serverName, volumes: collisions.unclaimed } } })
        throw new StepError(
            `Em ${serverName} há volume(s) do projeto ${plan.projectName} sem dono (${names}): o Opex não tem como provar que são deste ambiente. Se são dele (ex.: ficaram de quando ele rodava aqui), use "Vincular volumes" no card do ambiente e implante de novo; se não são, troque o nome do projeto ou remova-os. Nada foi alterado em ${serverName}.`,
        )
    }
    const foreign = foreignComposeOwners(result.output, known)
    if (foreign.length) {
        throw new StepError(
            `Já existe em ${serverName} outro projeto do Compose chamado ${plan.projectName} (${foreign.join(", ")}), fora deste ambiente: o deploy derrubaria serviços dele ou montaria os volumes dele (volumes sem container também contam: sobram de um down sem -v). Troque o nome do projeto do ambiente ou remova/adote o projeto de lá; nada foi alterado em ${serverName}.`,
        )
    }
}

/** Arquivos que o deploy regrava além do override e do `.env.opex`: o compose gerenciado (a revisão deste deploy). */
const deployedExtras = (env: Pick<IEnvironment, "source">): string[] => (env.source.kind === "managed" ? [MANAGED_COMPOSE_FILE] : [])

/**
 * A cópia `pending` (os arquivos deste deploy) vira a do último deploy. Nunca derruba o deploy: os containers já
 * estão com esta configuração. Se não der para guardar, as cópias saem (a próxima falha não volta arquivos de outro
 * deploy) e o log avisa a condição.
 */
async function promoteDeployedFiles(ctx: DeployContext, plan: ComposePlan, environmentId: string): Promise<void> {
    try {
        const result = await ctx.run(promoteDeployedFilesCommand(plan, environmentId), 30_000, { redactedAs: `guardar ${OVERRIDE_FILE} e ${ENV_FILE} deste deploy` })
        if (result.exitCode === 0) return
    } catch (error) {
        envLog.warn({ deployId: ctx.deployId, err: error instanceof Error ? error.message : String(error) }, "[environments] Não foi possível guardar a cópia dos arquivos do deploy")
    }
    await ctx.run(dropDeployedFilesCommand(plan, environmentId), 30_000).catch(() => undefined)
    ctx.write(`\n\u001b[33mNão foi possível guardar a cópia do override e das variáveis extras deste deploy: os containers e os arquivos da pasta seguem com esta configuração, mas uma falha no próximo deploy não vai voltar os arquivos.\u001b[0m\n`)
}

/**
 * Deploy que falhou antes de subir os containers: o override e o `.env.opex` voltam aos do último deploy
 * concluído, para Levantar, Reiniciar e Derrubar seguirem com a configuração implantada. Falhar aqui só avisa.
 */
async function restoreDeployedFiles(ctx: DeployContext, plan: ComposePlan, environmentId: string, extras: readonly string[]): Promise<void> {
    try {
        const result = await ctx.run(restoreDeployedFilesCommand(plan, environmentId, extras), 30_000, { redactedAs: `voltar ${OVERRIDE_FILE} e ${ENV_FILE} aos do último deploy` })
        if (result.exitCode === 0 && result.output.includes("restored")) ctx.write(`\nOverride${extras.length ? ", compose gerenciado" : ""} e variáveis extras voltaram aos do último deploy concluído.\n`)
    } catch (error) {
        envLog.warn({ deployId: ctx.deployId, err: error instanceof Error ? error.message : String(error) }, "[environments] Não foi possível voltar os arquivos do último deploy")
    }
}

/** Textos dos ajustes que podem ser segredo (valores do environment, dos labels e do YAML avançado). */
function overrideSecrets(overrides: ComposeOverrides): string[] {
    const values = overrides.services.flatMap((item) => [...(item.environment ?? []), ...(item.labels ?? [])].map((entry) => entry.value))
    const collect = (node: unknown): void => {
        if (typeof node === "string") values.push(node)
        else if (Array.isArray(node)) node.forEach(collect)
        else if (node && typeof node === "object") Object.values(node).forEach(collect)
    }
    for (const node of overrideYamlServices(overrides.yaml).values()) collect(node.toJSON())
    return [...new Set(values.map((value) => value.trim()).filter((value) => value.length >= 3))].sort((a, b) => b.length - a.length)
}

/**
 * Confere o override gravado (`config --quiet`). A saída nunca vai para o log (o erro do compose pode citar um
 * valor): só a última linha, com os valores dos ajustes ocultos. Na falha, o override volta a ser o sem ajustes
 * (válido): Reiniciar, Derrubar e Levantar não ficam presos a um override quebrado.
 */
async function checkOverride(ctx: DeployContext, plan: ComposePlan, access: MachineAccess, overrides: ComposeOverrides, safeOverride: string): Promise<void> {
    ctx.write(`\n\u001b[36m▸ Conferindo o override\u001b[0m\n`)
    const result = await ctx.run(overrideCheckCommand(plan, access.targets.server), 60_000, { detached: true, redactedAs: "docker compose config --quiet (conferir o override; saída omitida)" })
    if (result.exitCode === 0) return
    let detail = configError(result.output)
    for (const secret of overrideSecrets(overrides)) detail = detail.split(secret).join(HIDDEN_VALUE)
    await runStep(ctx, { label: "Override sem os ajustes (a conferência falhou)", command: writeFileCommand(plan, OVERRIDE_FILE, safeOverride), timeoutMs: 30_000 }, { redactedAs: `gravar ${OVERRIDE_FILE} (sem os ajustes dos serviços)` })
    throw new StepError(`Conferindo o override falhou (código ${result.exitCode ?? "?"})${detail}. Revise os ajustes dos serviços (ou o YAML avançado); o Docker Compose precisa ser 2.24.4 ou mais novo.`)
}

/**
 * Grava a revisão vigente do compose gerenciado na pasta do ambiente e a registra no deploy. O conteúdo
 * nunca vai para o log: o debug mostra só o nome e a versão.
 */
async function writeManagedCompose(ctx: DeployContext, env: IEnvironment, plan: ComposePlan): Promise<number> {
    const revision = await currentComposeRevision(String(env._id))
    if (!revision) throw new StepError(MANAGED_COMPOSE_MISSING)
    await runStep(ctx, { label: `Compose gerenciado v${revision.version}`, command: writeFileCommand(plan, MANAGED_COMPOSE_FILE, revision.content), timeoutMs: 30_000 }, { redactedAs: `gravar ${MANAGED_COMPOSE_FILE} (compose gerenciado v${revision.version}, conteúdo omitido)` })
    await EnvironmentDeploy.updateOne({ _id: ctx.deployId }, { $set: { composeVersion: revision.version } })
    return revision.version
}

/**
 * Limites de cada serviço para o override e as linhas do log: os limites (ou "sem limite") e as linhas do
 * modo por serviço que não existem no compose (ignoradas, sem bloquear o deploy).
 */
export function deployLimits(ctx: Pick<DeployContext, "write">, limits: EnvironmentLimits, services: ComposeService[]): Record<string, ResourceLimits | null> {
    const byService = Object.fromEntries(services.map((service) => [service.name, limitsForService(limits, service.name)]))
    const configured = Object.values(byService).some(Boolean)
    for (const service of unknownLimitServices(limits, services.map((item) => item.name))) ctx.write(`\u001b[33mLimite do serviço ${service} ignorado: o serviço não está no compose.\u001b[0m\n`)
    if (configured) ctx.write(`Limites: ${services.map((service) => `${service.name} ${byService[service.name] ? limitsText(byService[service.name]!) : "sem limite"}`).join("; ")}\n`)
    return byService
}

/**
 * Log dos ajustes dos serviços (OPE-211): por serviço (do `environment`, só as chaves), os serviços do YAML
 * avançado e os que não estão no compose (ignorados, sem bloquear o deploy).
 */
export function deployOverrides(ctx: Pick<DeployContext, "write">, overrides: ComposeOverrides, services: ComposeService[]): void {
    const names = services.map((service) => service.name)
    for (const service of overrideServiceNames(overrides).filter((name) => !names.includes(name))) ctx.write(`\u001b[33mAjustes do serviço ${service} ignorados: o serviço não está no compose.\u001b[0m\n`)
    const guided = overrides.services.filter((item) => names.includes(item.service) && customizedFields(item).length).map((item) => `${item.service} ${serviceOverrideText(item)}`)
    if (guided.length) ctx.write(`Serviços: ${guided.join("; ")}\n`)
    const yaml = Object.keys(overrideYamlKeys(overrides.yaml)).filter((name) => names.includes(name))
    if (yaml.length) ctx.write(`YAML avançado: serviços ${yaml.join(", ")}\n`)
}

/** Fim da saída de erro do `config` (sem JSON: nunca as variáveis resolvidas). */
export function configError(output: string): string {
    if (output.trimStart().startsWith("{")) return ""
    const line = lastLine(output)
    const missing = /required variable ([A-Za-z_][A-Za-z0-9_]*) is missing a value/.exec(output)?.[1]
    const hint = missing ? `. A variável ${missing} não veio das Variáveis extras nem do arquivo de variáveis: cadastre-a em Variáveis extras.` : ""
    return line ? `: ${line.slice(0, 300)}${hint}` : hint
}

/**
 * Build e execução em máquinas diferentes com tag de commit: se todas as imagens do commit já existem
 * na máquina do build (deploy anterior falhou depois do build), o build é reaproveitado.
 */
async function canReuseBuild(ctx: DeployContext, env: IEnvironment, settings: EnvironmentsSettings, plan: ComposePlan, access: MachineAccess, target: { buildOn: Machine; runOn: Machine }, commit: string | null, buildServices: string[], envFiles: string[]): Promise<boolean> {
    if (!commit || target.buildOn === target.runOn || !buildServices.length) return false
    // Projeto adotado é a árvore de trabalho do usuário: com alterações não commitadas o HEAD não
    // descreve o código, então o build é refeito (a central usa um worktree limpo na ref).
    if (env.source.kind === "adopted") {
        const tree = await ctx.run(cleanTreeCommand(plan, envFiles), 60_000, { retryOnLost: true }).catch(() => null)
        if (tree?.exitCode !== 0 || tree.output.trim() !== "clean") {
            ctx.write("\nHá alterações não commitadas na pasta: o build é refeito.\n")
            return false
        }
    }
    const images = buildServices.map((service) => registryImage(settings, env.slug, service, commit))
    const result = await ctx.run(imagesExistCommand(plan, access.targets[target.buildOn], images), 60_000, { retryOnLost: true }).catch(() => null)
    return result?.exitCode === 0 && result.output.includes("present")
}

interface StartDeployInput {
    kind: DeployKind
    ref?: string | null
    /**
     * Mover: novas máquinas (e, OPE-242, o servidor: `null` = o Servidor do Opex), gravadas só depois de o deploy ser
     * aceito (ambiente livre e servidores e PC alcançáveis).
     */
    placement?: { buildOn: Machine; runOn: Machine; serverId?: string | null }
    /** Mover para uma Central remota: como o código chega lá. */
    codeDelivery?: CodeDelivery
    /** Mover entre servidores: os volumes e a pasta na origem ficam ou são apagados (obrigatório; OPE-242, D5). */
    originCleanup?: OriginCleanup
    /** A origem e o destino que a pessoa viu ao escolher (`null` = Servidor do Opex); conferidos ao aceitar (F3). */
    expectedOriginServerId?: string | null
    expectedServerId?: string | null
    run?: HostRunner | ServerRunners
    /** Espera o fim (testes); padrão: roda em segundo plano. */
    wait?: boolean
    /** Sessão do Agente Opex avisada quando o deploy terminar. */
    notifyOpexSessionId?: string | null
}

/** Mover entre servidores sem a escolha sobre os volumes e a pasta da origem (OPE-242, D5). */
export const ORIGIN_CHOICE_REQUIRED = "O ambiente vai trocar de servidor: escolha se os volumes e a pasta ficam no servidor de origem ou são apagados lá depois do deploy"

/** A escolha sobre a origem foi feita vendo outra origem ou outro destino (OPE-242, F3). */
export const ORIGIN_CHOICE_STALE = "O ambiente mudou de servidor desde a sua confirmação: confira a origem e o destino e escolha de novo o que fazer com os volumes e a pasta"

/** O que este deploy retira (OPE-242): a origem pendente de um mover que falhou ou onde está implantado, se não for o destino. */
async function originToRetire(env: Pick<IEnvironment, "deployedOn" | "pendingOrigin">, destKey: string): Promise<{ serverId: string | null; runOn: Machine } | null> {
    const pending = env.pendingOrigin ?? null
    if (pending) {
        const [pendingServer, deployedServer] = await Promise.all([resolveEnvServer(pending.serverId), resolveEnvServer(env.deployedOn?.serverId ?? null)])
        // Com uma origem pendente, o ambiente roda em dois servidores: um terceiro deixaria um deles sem registro (F2).
        if (env.deployedOn && pendingServer.key !== destKey && deployedServer.key !== destKey) {
            throw new DomainError(
                409,
                `O ambiente ainda roda em ${pendingServer.name} (um mover anterior não o derrubou lá) e em ${deployedServer.name}. Antes de ir para outro servidor, implante em ${deployedServer.name} (derruba em ${pendingServer.name}) ou volte para ${pendingServer.name}.`,
                "ENVIRONMENT_PENDING_ORIGIN",
                { pendingOriginServerId: pending.serverId, deployedServerId: env.deployedOn.serverId ?? null },
            )
        }
        if (pendingServer.key !== destKey) return pending
    }
    if (env.deployedOn && (await resolveEnvServer(env.deployedOn.serverId ?? null)).key !== destKey) return { serverId: env.deployedOn.serverId ?? null, runOn: env.deployedOn.runOn }
    return null
}

/** Onde o ambiente está implantado: o servidor (`null` = Servidor do Opex) ou, nunca implantado, o salvo. */
export const locatedServerId = (env: Pick<IEnvironment, "deployedOn" | "serverId">): string | null => (env.deployedOn ? (env.deployedOn.serverId ?? null) : (env.serverId ?? null))

/** O que um deploy sabe dos servidores: o do ambiente e, mudando de servidor, o de origem e a escolha sobre ele. */
interface DeployServers {
    dest: EnvServerAccess
    origin: EnvServerAccess | null
    originCleanup: OriginCleanup | null
    /** Máquina onde a origem roda (no servidor de origem). */
    originFrom: Machine | null
    runners: ServerRunners
    /** Servidor do Opex preso (resolver a ref e gerar o código no modo Transferir) e os alvos das duas pontas. */
    opexRun?: HostRunner
    transfer?: { source: SshTarget | null; dest: SshTarget | null }
}

/** Começa um deploy (ou mover) em segundo plano e devolve o id do registro (log ao vivo nas events). */
export async function startDeploy(id: string, actorId: string, input: StartDeployInput): Promise<string> {
    const saved = await loadEnvironment(id)
    if (busy().has(id)) throw new DomainError(409, "Já há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
    const placement = input.placement
    const env: IEnvironment = {
        ...saved,
        ...(placement ? { buildOn: placement.buildOn, runOn: placement.runOn } : {}),
        ...(placement && placement.serverId !== undefined ? { serverId: placement.serverId } : {}),
        ...(input.codeDelivery ? { codeDelivery: input.codeDelivery } : {}),
    }
    const runners = toRunners(input.run)
    const dest = await envServerAccess(env.serverId, runners)
    assertEnvServerReady(dest)
    if (dest.remote && (env.buildOn !== "server" || env.runOn !== "server")) throw new DomainError(422, REMOTE_PLACEMENT_PROBLEM, "ENVIRONMENT_INVALID_PLACEMENT")
    if ((env.buildOn === "pc" || env.runOn === "pc") && !dest.access.pcAvailable) throw new DomainError(409, dest.access.pcReason ?? "O PC não está disponível", "ENVIRONMENT_PC_UNAVAILABLE")
    // Mover entre servidores (OPE-242): a origem precisa estar pronta (derrubar lá) e a escolha sobre os dados de lá é
    // obrigatória, feita vendo esta origem e este destino. A origem pode ser a de um mover anterior que não a derrubou.
    const retire = await originToRetire(env, dest.key)
    const serverChange = Boolean(retire)
    let origin: EnvServerAccess | null = null
    if (retire) {
        if (env.source.kind === "adopted") throw new DomainError(422, "Projeto adotado: os arquivos estão no servidor onde ele foi adotado, então ele não troca de servidor.", "ENVIRONMENT_ADOPTED_SERVER_LOCKED")
        if (!input.originCleanup || input.expectedOriginServerId === undefined || input.expectedServerId === undefined) throw new DomainError(422, ORIGIN_CHOICE_REQUIRED, "ENVIRONMENT_ORIGIN_CHOICE_REQUIRED")
        origin = await envServerAccess(retire.serverId, runners)
        const [seenOrigin, seenDest] = await Promise.all([resolveEnvServer(input.expectedOriginServerId), resolveEnvServer(input.expectedServerId)])
        if (seenOrigin.key !== origin.key || seenDest.key !== dest.key) throw new DomainError(409, ORIGIN_CHOICE_STALE, "ENVIRONMENT_ORIGIN_CHANGED", { originServerId: origin.id, serverId: dest.id })
        assertEnvServerReady(origin)
        if (retire.runOn === "pc" && !origin.access.pcAvailable) throw new DomainError(409, `${origin.access.pcReason ?? "O PC não está disponível"} (o ambiente está no PC)`, "ENVIRONMENT_PC_UNAVAILABLE")
    }
    const originCleanup = serverChange ? (input.originCleanup ?? null) : null
    // O deploy inteiro (e a retomada) fica no destino em que começou (OPE-241), e a origem também (OPE-242).
    const pinned = await pinServerRunner(dest)
    const originPinned = origin ? await pinServerRunner(origin) : null
    // Transferir (OPE-242): o Servidor do Opex também fica preso, e a transferência usa os mesmos alvos das duas pontas.
    const transfers = dest.remote && env.source.kind === "central" && (env.codeDelivery ?? DEFAULT_CODE_DELIVERY) === "transfer"
    const opexPinned = transfers ? await pinServerRunner({ remote: false, id: null, run: runners.forServer(null) }) : null
    if (busy().has(id)) throw new DomainError(409, "Já há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
    // Reserva entre processos (OPE-265) enquanto o registro `running` nasce: uma ação no host em outro processo (Derrubar
    // no meio) recusa este deploy; depois, o próprio registro bloqueia as ações.
    const lock = await claimEnvironmentLock(id, "deploy", { isJobAlive: hostJobProbe((serverId) => runners.forServer(serverId)) })
    if (!lock) throw new DomainError(409, ENVIRONMENT_ACTION_RUNNING, "ENVIRONMENT_BUSY")
    busy().add(id)
    // Só a central implanta outra ref (adotado refaz o build da pasta; gerenciado grava a revisão vigente).
    const ref = env.source.kind === "central" ? input.ref || null : null
    let deployId: string
    try {
        if (placement || input.codeDelivery || serverChange) {
            const set: Record<string, unknown> = { updatedAt: new Date() }
            if (placement) Object.assign(set, { buildOn: placement.buildOn, runOn: placement.runOn })
            if (placement && placement.serverId !== undefined) set.serverId = placement.serverId
            if (input.codeDelivery) set.codeDelivery = input.codeDelivery
            // Mudando de servidor, a escolha só vale sobre o ambiente que foi lido: outra gravação no meio = confirmar de novo.
            const filter = serverChange ? { _id: id, updatedAt: saved.updatedAt } : { _id: id }
            const claimed = await Environment.updateOne(filter, { $set: set })
            if (serverChange && claimed.matchedCount === 0) throw new DomainError(409, ORIGIN_CHOICE_STALE, "ENVIRONMENT_ORIGIN_CHANGED")
        }
        const deploy = await EnvironmentDeploy.create({
            environmentId: id,
            kind: input.kind,
            status: "running",
            ref: ref ?? (env.source.kind === "central" ? env.source.ref : null),
            buildOn: env.buildOn,
            runOn: env.runOn,
            startedAt: new Date(),
            heartbeatAt: new Date(),
            runnerId: runnerId(),
            notifyOpexSessionId: input.notifyOpexSessionId ?? null,
            serverDestination: pinned.destination,
            serverId: dest.id,
            fromServerId: origin ? origin.id : null,
            fromServerDestination: originPinned?.destination ?? null,
            originCleanup,
        })
        deployId = String(deploy._id)
        await Environment.updateOne({ _id: id }, { $set: { lastDeployId: deployId } })
        const servers = { ...(dest.remote || origin ? { servidor: dest.name } : {}), ...(origin ? { servidorDeOrigem: origin.name, dadosDaOrigem: originCleanup === "delete" ? "apagar" : "manter" } : {}) }
        await recordAudit({ userId: actorId, entidade: ENVIRONMENTS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, depois: { acao: input.kind, ref: deploy.ref, buildEm: env.buildOn, executarEm: env.runOn, ...servers } })
        openDeployChannel(deployId)
        await publishEnvironment(id, "deploy")
    } catch (error) {
        busy().delete(id)
        throw error
    } finally {
        await releaseEnvironmentLock(id, lock)
    }
    const servers: DeployServers = { dest: { ...dest, run: pinned.run }, origin: origin && originPinned ? { ...origin, run: originPinned.run } : null, originCleanup, originFrom: retire?.runOn ?? null, runners, ...(opexPinned ? { opexRun: opexPinned.run, transfer: { source: opexPinned.target ?? null, dest: pinned.target ?? null } } : {}) }
    const job = executeDeploy(env, deployId, ref, input.kind, servers).finally(() => busy().delete(id))
    if (input.wait) await job
    else void job
    return deployId
}

/** "PC", "servidor" (Servidor do Opex) ou o nome do servidor remoto. */
const machineName = (machine: Machine, server?: EnvServer) => (machine === "pc" ? "PC" : server?.remote ? `servidor ${server.name}` : "servidor")

/** Contexto de um deploy com os executores de cada servidor. */
function deployContext(deployId: string, write: (text: string) => void, servers: DeployServers): DeployContext {
    return { deployId, run: servers.dest.run, write, server: servers.dest, originRun: servers.origin?.run ?? null, opexRun: servers.opexRun ?? servers.runners.forServer(null), transfer: servers.transfer }
}

/**
 * Origem de um mover entre servidores (OPE-242): o plano, o Docker e, com "Apagar na origem", o comando que apaga os
 * volumes e a pasta lá (rodado só depois de o deploy no destino concluir).
 */
async function originPlanOf(env: IEnvironment, origin: EnvServerAccess, from: Machine, cleanup: OriginCleanup | null): Promise<OriginServerPlan> {
    const plan = composePlanOf(env, origin.settings)
    const target = origin.access.targets[from]
    if (cleanup !== "delete") return { name: origin.name, plan, target, cleanup: null }
    let removeFiles: string
    let dir: string | undefined = envDir(origin.settings, env.slug)
    if (env.source.kind === "central") {
        // Só a pasta: o manifesto do código sai depois, e só se a pasta saiu (para repetir uma limpeza incompleta).
        if (origin.remote) removeFiles = removeEnvDirCommand(origin.settings, env.slug)
        else {
            const { config } = await loadCentral(env.source.centralId).catch(() => ({ config: null }))
            removeFiles = config ? removeWorktreeCommand(origin.settings, config.sessionDirectory, env.slug) : removeEnvDirCommand(origin.settings, env.slug)
        }
    } else if (env.source.kind === "managed") removeFiles = removeEnvDirCommand(origin.settings, env.slug)
    else {
        removeFiles = removeGeneratedCommand(plan)
        dir = undefined
    }
    return { name: origin.name, plan, target, cleanup: originCleanupCommand({ down: downCommand(plan, target, true), removeFiles, environmentId: String(env._id), dir }) }
}

async function executeDeploy(env: IEnvironment, deployId: string, ref: string | null, kind: DeployKind, servers: DeployServers): Promise<void> {
    const recorder = deployRecorder(deployId)
    const ctx = deployContext(deployId, recorder.write, servers)
    const { dest, origin, originCleanup } = servers
    const access = dest.access
    const target = { buildOn: env.buildOn, runOn: env.runOn }
    let commit: string | null = null
    let tag: string | null = null
    let plan: ComposePlan | null = null
    const progress = newProgress()
    let checkpoint: DeployCheckpoint | null = null
    try {
        const settings = dest.settings
        plan = composePlanOf(env, settings)
        ctx.write(`Deploy de ${env.name}: build no ${machineName(target.buildOn, dest)}, execução no ${machineName(target.runOn, dest)}.\n`)
        if (origin) ctx.write(`Mudança de servidor: de ${origin.name} para ${dest.name}. Volumes e pasta em ${origin.name}: ${originCleanup === "delete" ? "apagados depois de o deploy no destino concluir" : "mantidos (nada é apagado lá)"}.\n`)
        // Servidor novo para o ambiente (mover entre servidores ou primeiro deploy num remoto): o nome do projeto do Compose
        // precisa estar livre lá.
        if (origin && servers.originFrom) await recordOriginVolumes(ctx, env, origin, servers.originFrom)
        if ((origin || (dest.remote && !env.deployedOn)) && env.source.kind !== "adopted" && target.runOn === "server") await assertComposeProjectFree(ctx, plan, dest.name, String(env._id), knownVolumesOn(env, dest.key))
        commit = await prepareSource(ctx, env, settings, plan, ref, kind)
        tag = commit ?? `t${Date.now()}`
        const version = await readVersion(ctx, plan)
        const { services, envFiles, composeVersion, ownImages } = await prepareCompose(ctx, env, settings, plan, access, target, tag)
        // Antes de subir: a cópia destes arquivos fica pronta e só vira a do último deploy no fim.
        await runStep(ctx, { label: "Cópia dos arquivos deste deploy", command: stageDeployedFilesCommand(plan, String(env._id), deployedExtras(env)), timeoutMs: 30_000 }, { redactedAs: `copiar ${OVERRIDE_FILE} e ${ENV_FILE} deste deploy` })
        const buildServices = services.filter((service) => service.hasBuild && !ownImages.includes(service.name)).map((service) => service.name)
        const pullServices = target.buildOn === target.runOn ? services.filter((service) => ownImages.includes(service.name)).map((service) => service.name) : []
        if (target.buildOn !== target.runOn && buildServices.length) {
            await EnvironmentDeploy.updateOne({ _id: deployId }, { $set: { repositories: buildServices.map((service) => registryRepository(env.slug, service)) } })
        }
        const skipBuild = await canReuseBuild(ctx, env, settings, plan, access, target, commit, buildServices, envFiles)
        if (skipBuild) ctx.write(`\nBuild reaproveitado: as imagens do commit ${commit} já existem no ${machineName(target.buildOn, dest)}.\n`)
        // Daqui em diante o deploy pode ser retomado por outro processo (ex.: o redeploy do próprio app).
        checkpoint = {
            step: 0,
            failure: null,
            ref,
            commit,
            tag,
            version,
            buildServices,
            skipBuild,
            from: origin ? servers.originFrom : (env.deployedOn?.runOn ?? null),
            limits: environmentLimitsOf(env.limits),
            composeVersion,
            overrides: env.composeOverrides ?? null,
            pullServices,
            ...(origin ? { fromServerId: origin.id, fromServerChange: true, originCleanup } : {}),
        }
        await EnvironmentDeploy.updateOne({ _id: deployId }, { $set: { checkpoint, version, skipBuild } })
        const originPlan = origin && servers.originFrom ? await originPlanOf(env, origin, servers.originFrom, originCleanup) : null
        await runExecution(ctx, env, settings, plan, access, checkpoint, progress, originPlan)
        if (originPlan && originCleanup !== "delete") ctx.write(`\nVolumes e pasta mantidos em ${originPlan.name}.\n`)
        await promoteDeployedFiles(ctx, plan, String(env._id))
        await completeDeploy(env, deployId, recorder, checkpoint, dest)
    } catch (error) {
        if (plan) await settleFailedFiles(ctx, plan, String(env._id), { extras: deployedExtras(env), progress })
        const pending = pendingOriginAfterFailure(origin, servers.originFrom, progress)
        if (progress.upDone && checkpoint) await recordApplied(env, checkpoint, dest, pending)
        if (origin && originCleanup === "delete") ctx.write(`\nO deploy não concluiu: nada foi apagado em ${origin.name}.\n`)
        if (progress.upDone && pending) ctx.write(`\n\u001b[33m${dest.name} já está com o ambiente no ar, mas ele continua rodando em ${origin!.name}: o próximo deploy derruba lá (e pergunta de novo o que fazer com os volumes e a pasta).\u001b[0m\n`)
        await failDeploy(String(env._id), deployId, recorder, error, commit, tag)
    } finally {
        await recorder.stop()
        await publishEnvironment(String(env._id), "deploy")
    }
}

/** Aviso de que os containers podem divergir do que consta como implantado (o passo que sobe falhou no meio). */
export const DEPLOY_DRIFT_WARNING =
    "O passo que sobe os containers falhou: alguns podem ter ficado com a configuração deste deploy. O que consta como implantado continua o do último deploy concluído; faça um novo deploy para os containers voltarem a bater com ele."

/**
 * Arquivos depois de um deploy que falhou:
 * - antes de subir os containers: voltam aos do último deploy concluído;
 * - o passo que sobe terminou e um passo seguinte falhou: os containers estão com a configuração deste deploy, então
 *   os arquivos ficam os dele e viram a cópia (e quem chama grava o estado aplicado);
 * - o próprio passo que sobe falhou (estado indeterminado): os arquivos voltam aos do último deploy concluído, que
 *   continua sendo o estado gravado, e o log registra a deriva possível dos containers.
 */
async function settleFailedFiles(ctx: DeployContext, plan: ComposePlan, environmentId: string, state: { extras: readonly string[]; progress: ExecutionProgress }): Promise<void> {
    if (state.progress.upDone) {
        ctx.write(`\n\u001b[33mOs containers subiram com a configuração deste deploy e um passo seguinte falhou: o override, as variáveis extras e o que consta como implantado passam a ser os deste deploy.\u001b[0m\n`)
        await promoteDeployedFiles(ctx, plan, environmentId)
        return
    }
    // Sem cópia (nunca implantado), nada volta. No mover, também volta: o implantado segue sendo o da origem.
    await restoreDeployedFiles(ctx, plan, environmentId, state.extras)
    if (state.progress.upStarted) ctx.write(`\n\u001b[33m${DEPLOY_DRIFT_WARNING}\u001b[0m\n`)
}

/** Fase de execução (`executionSteps`) a partir do passo do ponto de retomada, que avança a cada passo. */
async function runExecution(ctx: DeployContext, env: IEnvironment, settings: EnvironmentsSettings, plan: ComposePlan, access: MachineAccess, checkpoint: DeployCheckpoint, progress: ExecutionProgress = newProgress(), origin: OriginServerPlan | null = null): Promise<void> {
    const steps = executionSteps({ settings, plan, buildOn: env.buildOn, runOn: env.runOn, targets: access.targets, buildServices: checkpoint.buildServices, ports: env.ports, healthUrl: env.healthUrl, skipBuild: checkpoint.skipBuild, pullServices: checkpoint.pullServices ?? [], from: checkpoint.from, down: downCommand, origin })
    const upIndex = steps.findIndex((step) => step.label.startsWith("Sobe no "))
    // Retomada: no passo que sobe, o estado é indeterminado; depois dele (sem falha gravada), os containers já subiram.
    if (checkpoint.step > 0 && upIndex >= 0 && checkpoint.step >= upIndex) progress.upStarted = true
    if (checkpoint.step > 0 && upIndex >= 0 && checkpoint.step > upIndex && !checkpoint.failure) progress.upDone = true
    // Mover entre servidores (F2): o passo que derruba a origem (no executor dela, sem ser a limpeza tolerante).
    const originDownIndex = steps.findIndex((step) => step.host === "origin" && !step.tolerant)
    if (originDownIndex >= 0 && checkpoint.step > originDownIndex && !checkpoint.failure) progress.originDown = true
    await runSteps(ctx, steps, {
        start: checkpoint.step,
        failure: checkpoint.failure,
        jobIds: (index) => executionJobId(ctx.deployId, index),
        onStep: async (index, failure) => {
            if (index === upIndex && !failure) progress.upStarted = true
            if (index > upIndex && progress.upStarted && !failure) progress.upDone = true
            if (originDownIndex >= 0 && index > originDownIndex && !failure) progress.originDown = true
            await EnvironmentDeploy.updateOne({ _id: ctx.deployId }, { $set: { "checkpoint.step": index, "checkpoint.failure": failure } })
        },
    })
    if (originDownIndex >= 0) progress.originDown = true
}

type Recorder = ReturnType<typeof deployRecorder>

/**
 * Grava o que está aplicado nos containers (máquinas, ref, commit, versão, limites, ajustes e revisão do compose):
 * no sucesso e quando o passo que sobe terminou mas um passo seguinte falhou.
 */
async function recordApplied(env: IEnvironment, checkpoint: DeployCheckpoint, server: Pick<EnvServer, "id"> | null = null, pendingOrigin?: PendingOrigin | null): Promise<void> {
    const target = { buildOn: env.buildOn, runOn: env.runOn, serverId: server?.id ?? null }
    await Environment.updateOne({ _id: env._id }, { $set: { deployedOn: target, ...(pendingOrigin !== undefined ? { pendingOrigin } : {}), deployedRef: checkpoint.ref ?? (env.source.kind === "central" ? env.source.ref : null), deployedCommit: checkpoint.commit, deployedVersion: checkpoint.version, deployedLimits: checkpoint.limits ?? environmentLimitsOf(env.limits), deployedComposeOverrides: checkpoint.overrides !== undefined ? checkpoint.overrides : (env.composeOverrides ?? null), ...(typeof checkpoint.composeVersion === "number" ? { deployedComposeVersion: checkpoint.composeVersion } : {}), updatedAt: new Date() } })
    if (typeof checkpoint.composeVersion === "number") await markComposeDeployed(String(env._id), checkpoint.composeVersion)
}

async function completeDeploy(env: IEnvironment, deployId: string, recorder: Recorder, checkpoint: DeployCheckpoint, server: Pick<EnvServer, "id"> | null = null): Promise<void> {
    const target = { buildOn: env.buildOn, runOn: env.runOn }
    // Concluído: a origem (inclusive a pendente de um mover anterior) foi derrubada ou é o próprio destino.
    await recordApplied(env, checkpoint, server, null)
    await finishDeploy(deployId, "success", null, recorder.log(), checkpoint.commit, checkpoint.tag)
    envLog.info({ id: String(env._id), deployId, ...target }, "[environments] Deploy concluído")
}

async function failDeploy(envId: string, deployId: string, recorder: Recorder, error: unknown, commit: string | null, tag: string | null): Promise<void> {
    const message = messageOf(error)
    recorder.write(`\n\u001b[31m✖ ${message}\u001b[0m\n`)
    await finishDeploy(deployId, "failed", message, recorder.log(), commit, tag)
    envLog.warn({ err: error, id: envId, deployId }, "[environments] Deploy falhou")
}

async function finishDeploy(deployId: string, status: "success" | "failed", error: string | null, log: string, commit: string | null, tag: string | null): Promise<void> {
    await EnvironmentDeploy.updateOne({ _id: deployId }, { $set: { status, error, log: clipLog(log), commit, imageTag: tag, finishedAt: new Date(), checkpoint: null } })
    await recordDeployWatchFact(deployId, status, error)
    emitDeploy(deployId, { type: "status", status, error })
    await notifyOpexIfAsked(deployId)
}

/**
 * Observações do Agente Opex (OPE-194) no ambiente do deploy: o fato fica gravado logo depois do fim do
 * deploy (só com observação no ambiente); o disparo segue em segundo plano. Nunca segura o deploy.
 */
async function recordDeployWatchFact(deployId: string, status: "success" | "failed", error: string | null): Promise<void> {
    try {
        const deploy = await EnvironmentDeploy.findById(deployId).select({ environmentId: 1 }).lean<Pick<IEnvironmentDeploy, "environmentId">>()
        if (!deploy?.environmentId) return
        const { watchDeployFinished } = await import("@/features/opex-agent/server/watch-events")
        await watchDeployFinished(String(deploy.environmentId), { status, error })
    } catch (err) {
        envLog.warn({ err: err instanceof Error ? err.message : err, deployId }, "[environments] Falha ao avisar as observações do Agente Opex")
    }
}

/** Deploy pedido pelo Agente Opex: o resultado entra sozinho na sessão (falha só vai para o log). */
async function notifyOpexIfAsked(deployId: string): Promise<void> {
    try {
        const deploy = await EnvironmentDeploy.findById(deployId).select({ log: 0 }).lean<IEnvironmentDeploy>()
        if (!deploy?.notifyOpexSessionId) return
        const { notifyOpexDeployFinished } = await import("./opex-notice")
        await notifyOpexDeployFinished(deploy)
    } catch (error) {
        envLog.warn({ err: error instanceof Error ? error.message : error, deployId }, "[environments] Falha ao avisar o Agente Opex do fim do deploy")
    }
}

/**
 * Retoma um deploy cujo processo morreu (sinal de vida vencido), já reivindicado por este processo:
 * com o ponto de retomada, reencontra o job do passo em andamento no host (id fixo) e segue até o fim;
 * sem ele (o app reiniciou antes da fase de execução), encerra como falha. Nunca fica em andamento.
 */
export async function resumeDeploy(deploy: IEnvironmentDeploy, run: HostRunner | ServerRunners = runEnvHost): Promise<void> {
    const deployId = String(deploy._id)
    const envId = deploy.environmentId
    openDeployChannel(deployId, deploy.log ?? "")
    const recorder = deployRecorder(deployId, deploy.log ?? "")
    const runners = toRunners(run)
    const ctx: DeployContext = { deployId, run: runners.forServer(deploy.serverId ?? null), write: recorder.write, opexRun: runners.forServer(null) }
    const checkpoint = deploy.checkpoint ?? null
    let plan: ComposePlan | null = null
    let extras: string[] = []
    const progress = newProgress()
    let resumedEnv: IEnvironment | null = null
    let destServer: EnvServer | null = null
    busy().add(envId)
    try {
        if (!checkpoint) throw new StepError(INTERRUPTED_BEFORE_EXECUTION)
        const saved = await loadEnvironment(envId)
        const env: IEnvironment = { ...saved, buildOn: deploy.buildOn, runOn: deploy.runOn, serverId: deploy.serverId ?? saved.serverId ?? null }
        resumedEnv = env
        const dest = await envServerAccess(deploy.serverId ?? null, runners)
        destServer = dest
        ctx.server = dest
        const cannot = "Não foi possível retomar o deploy depois de o app reiniciar"
        if (!dest.access.serverAvailable) throw new StepError(`${cannot}: ${dest.access.serverReason ?? `o ${dest.name} não está pronto`}`)
        // Só retoma no destino em que o deploy começou: outro destino rodaria o passo de novo longe do processo original.
        const pinned = await pinServerRunner(dest)
        if (deploy.serverDestination && pinned.destination && pinned.destination !== deploy.serverDestination) {
            throw new StepError(`${cannot}: ele começou em ${deploy.serverDestination} e o ${dest.name} agora aponta para ${pinned.destination}. O passo em andamento pode continuar rodando em ${deploy.serverDestination}: confira lá e faça um novo deploy.`)
        }
        ctx.run = pinned.run
        if ((env.buildOn === "pc" || env.runOn === "pc") && !dest.access.pcAvailable) throw new StepError(`${cannot}: ${dest.access.pcReason ?? "o PC não está disponível"}`)
        // Mover entre servidores (OPE-242): a origem também só é retomada no destino em que o deploy começou.
        let originPlan: OriginServerPlan | null = null
        if (checkpoint.fromServerChange && checkpoint.from) {
            const origin = await envServerAccess(checkpoint.fromServerId ?? null, runners)
            if (!origin.access.serverAvailable) throw new StepError(`${cannot}: ${origin.name}: ${origin.access.serverReason ?? "o servidor de origem não está pronto"}`)
            const originPinned = await pinServerRunner(origin)
            if (deploy.fromServerDestination && originPinned.destination && originPinned.destination !== deploy.fromServerDestination) {
                throw new StepError(`${cannot}: a origem estava em ${deploy.fromServerDestination} e o ${origin.name} agora aponta para ${originPinned.destination}. Confira lá e faça um novo deploy.`)
            }
            ctx.originRun = originPinned.run
            originPlan = await originPlanOf(env, { ...origin, run: originPinned.run }, checkpoint.from, checkpoint.originCleanup ?? null)
        }
        const settings = dest.settings
        ctx.write(`\n\u001b[33m↻ O app reiniciou durante o deploy: retomando no passo ${checkpoint.step + 1}.\u001b[0m\n`)
        envLog.info({ id: envId, deployId, step: checkpoint.step }, "[environments] Retomando deploy interrompido")
        plan = composePlanOf(env, settings)
        extras = deployedExtras(env)
        await runExecution(ctx, env, settings, plan, dest.access, checkpoint, progress, originPlan)
        await promoteDeployedFiles(ctx, plan, envId)
        await completeDeploy(env, deployId, recorder, checkpoint, dest)
    } catch (error) {
        if (plan) await settleFailedFiles(ctx, plan, envId, { extras, progress })
        const pending = checkpoint?.fromServerChange ? pendingOriginAfterFailure({ id: checkpoint.fromServerId ?? null }, checkpoint.from ?? null, progress) : undefined
        if (progress.upDone && checkpoint && resumedEnv) await recordApplied(resumedEnv, checkpoint, destServer, pending)
        await failDeploy(envId, deployId, recorder, error, checkpoint?.commit ?? deploy.commit, checkpoint?.tag ?? deploy.imageTag)
    } finally {
        busy().delete(envId)
        await recorder.stop()
        await publishEnvironment(envId, "deploy")
    }
}

/**
 * Ações de efeito imediato (levantar/derrubar/reiniciar/logs) e o mover. Nos logs, `exitCode` é o código do comando (o dono
 * vê a saída mesmo com falha; o portal do cliente recusa com texto neutro, OPE-265).
 */
export async function runEnvironmentAction(id: string, input: EnvironmentActionInput, actorId: string, run: HostRunner | ServerRunners = runEnvHost, options: { notifyOpexSessionId?: string | null; readOnlyLogs?: boolean } = {}): Promise<{ deployId: string | null; output: string | null; exitCode?: number | null }> {
    const notifyOpexSessionId = options.notifyOpexSessionId ?? null
    const confirmation = { originCleanup: input.action === "deploy" || input.action === "move" ? input.originCleanup : undefined, expectedOriginServerId: "expectedOriginServerId" in input ? input.expectedOriginServerId : undefined, expectedServerId: "expectedServerId" in input ? input.expectedServerId : undefined }
    if (input.action === "deploy") return { deployId: await startDeploy(id, actorId, { kind: "deploy", ref: input.ref ?? null, run, notifyOpexSessionId, ...confirmation }), output: null }
    if (input.action === "move") {
        const env = await loadEnvironment(id)
        if (env.source.kind === "adopted" && env.source.machine === "pc" && (input.buildOn !== "pc" || input.runOn !== "pc")) throw new DomainError(422, "Projeto adotado do PC: os arquivos estão no PC, então o build e a execução ficam no PC.", "ENVIRONMENT_INVALID_PLACEMENT")
        if (env.source.kind === "adopted" && input.serverId !== undefined && (await resolveEnvServer(input.serverId)).key !== (await resolveEnvServer(locatedServerId(env))).key) {
            throw new DomainError(422, "Projeto adotado: os arquivos estão no servidor onde ele foi adotado, então ele não troca de servidor.", "ENVIRONMENT_ADOPTED_SERVER_LOCKED")
        }
        const placement = { buildOn: input.buildOn, runOn: input.runOn, ...(input.serverId !== undefined ? { serverId: input.serverId } : {}) }
        return { deployId: await startDeploy(id, actorId, { kind: "move", placement, codeDelivery: input.codeDelivery, ...confirmation, run, notifyOpexSessionId }), output: null }
    }
    const env = await loadEnvironment(id)
    if (busy().has(id)) throw new DomainError(409, "Há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
    // Levantar/Derrubar/Reiniciar (OPE-265): a reserva entre processos e, com ela, o deploy em andamento relido do banco (de
    // qualquer processo ou à espera de retomada). Os logs só leem e não reservam.
    if (input.action === "logs") return hostAction(env, id, input, actorId, run, options)
    // A reserva nasce só de preparação (vence sozinha se o processo cair antes do disparo); o job é preso a ela logo antes
    // do disparo. Com o resultado desconhecido, ela só sai depois de o host dizer que o job acabou.
    const runners = toRunners(run)
    const job = { jobId: newJobId("envaction"), serverId: locatedServerId(env) ?? null }
    const lock = await claimEnvironmentLock(id, "action", { isJobAlive: hostJobProbe((serverId) => runners.forServer(serverId)) })
    if (!lock) throw new DomainError(409, ENVIRONMENT_ACTION_RUNNING, "ENVIRONMENT_BUSY")
    const state: HostActionState = { jobId: job.jobId, serverId: job.serverId, owner: lock, dispatched: false, settled: false }
    try {
        if (await hasRunningDeploy(id)) throw new DomainError(409, "Há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
        return await hostAction(env, id, input, actorId, run, options, state)
    } finally {
        if (state.dispatched && !state.settled) {
            // O comando foi disparado e a resposta não veio (ex.: a conexão caiu ao confirmar o início): o job pode seguir
            // no host. A reserva fica até vencer e o host confirmar que ele acabou.
            envLog.warn({ id, action: input.action, jobId: job.jobId }, "[environments] Resultado da ação desconhecido: a reserva do ambiente continua até o job terminar")
        } else {
            await releaseEnvironmentLock(id, lock)
        }
    }
}

/** Acompanhamento do comando de uma ação com reserva: disparado e com o resultado conhecido. */
interface HostActionState {
    jobId: string
    serverId: string | null
    /** Dono da reserva (para prender nela o job e a identidade do destino antes do disparo). */
    owner: string
    dispatched: boolean
    settled: boolean
}

/** O comando de uma ação no host (levantar/derrubar/reiniciar/logs), já com a reserva quando ela vale. */
async function hostAction(env: IEnvironment, id: string, input: Exclude<EnvironmentActionInput, { action: "deploy" | "move" }>, actorId: string, run: HostRunner | ServerRunners, options: { readOnlyLogs?: boolean }, state?: HostActionState): Promise<{ deployId: string | null; output: string | null; exitCode?: number | null }> {
    const on = env.deployedOn?.runOn ?? env.runOn
    // No servidor onde o ambiente está implantado (OPE-242).
    const server = await envServerAccess(locatedServerId(env), toRunners(run))
    assertEnvServerReady(server)
    const access = server.access
    if (on === "pc" && !access.pcAvailable) throw new DomainError(409, access.pcReason ?? "O PC não está disponível", "ENVIRONMENT_PC_UNAVAILABLE")
    const plan = composePlanOf(env, server.settings)
    const target = access.targets[on]
    // Logs também rodam o compose: sem o arquivo de variáveis declarado, ele falharia. A leitura do portal (OPE-265,
    // `readOnlyLogs`) não grava nada no host: sem o arquivo, o compose falha e o portal responde o 502 neutro.
    if (!(input.action === "logs" && options.readOnlyLogs)) await ensureComposeEnvFiles(plan, target, server.run)
    // Derrubar remove os containers e mantém os volumes (OPE-242, F10): antes, registra os que eles montam, para um mover
    // de volta reconhecer os volumes legados (sem o label do Opex) deste ambiente.
    if (input.action === "down" && env.source.kind !== "adopted") {
        await recordMountedVolumes(env, server, on, server.run).catch((error: unknown) => {
            throw new DomainError(502, `Não foi possível registrar os volumes do ambiente antes de derrubar (${messageOf(error)}): nada foi derrubado.`, "ENVIRONMENT_ACTION_FAILED")
        })
    }
    const commands: Record<Exclude<EnvironmentActionInput["action"], "deploy" | "move">, string> = {
        up: on === "pc" && env.ports.length ? `${startCommand(plan, target)} && ${forwardPorts(env.ports)}` : startCommand(plan, target),
        // Os repasses do PC só saem com o down concluído: um down que falhou mantém o código de saída (erro) e os repasses.
        down: on === "pc" && env.ports.length ? `${downCommand(plan, target)} && { ${cancelPorts(env.ports)}; }` : downCommand(plan, target),
        restart: restartCommand(plan, target),
        logs: logsCommand(plan, target),
    }
    // Com reserva, o destino é fixado antes de ler a identidade, e o mesmo executor fixado dispara o job: um cadastro
    // salvo com outra conta no meio não separa a identidade gravada do lugar onde o job roda.
    let exec = server.run
    if (state) {
        exec = (await pinServerRunner(server)).run
        // Id do job, servidor e identidade do destino (máquina, conta e `$HOME`) vão juntos para a reserva, logo antes do
        // disparo: só o mesmo destino pode dizer depois que o job acabou. Sem a identidade, nada é disparado.
        const location = await readJobLocation(exec)
        if (!location) throw new DomainError(502, `Não foi possível identificar o destino ${server.remote ? `do ${server.name}` : "do servidor"} antes de executar: nada foi feito.`, "ENVIRONMENT_ACTION_FAILED")
        // A reserva de preparação venceu (outro processo pode estar tomando-a): nada é disparado.
        if (!(await recordLockJob(id, state.owner, { jobId: state.jobId, serverId: state.serverId, jobLocation: location }))) throw new DomainError(409, ENVIRONMENT_ACTION_RUNNING, "ENVIRONMENT_BUSY")
        state.dispatched = true
    }
    const result = await exec(commands[input.action], 300_000, input.action === "logs" ? { retryOnLost: true } : { detached: true, ...(state ? { jobId: state.jobId } : {}) })
    // O fim do job precisa ser conhecido para soltar a reserva (OPE-265): início sem confirmação, prazo vencido ou pasta sumida não contam.
    if (state && !result.outcomeUnknown) state.settled = true
    if (input.action !== "logs") {
        if (result.exitCode !== 0) throw new DomainError(502, `Não foi possível ${input.action === "up" ? "levantar" : input.action === "down" ? "derrubar" : "reiniciar"} o ambiente: ${result.output.split("\n").pop() ?? ""}`, "ENVIRONMENT_ACTION_FAILED")
        await recordAudit({ userId: actorId, entidade: ENVIRONMENTS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, depois: { acao: input.action, maquina: on, ...(server.remote ? { servidor: server.name } : {}) } })
        await publishEnvironment(id, "status")
    }
    return input.action === "logs" ? { deployId: null, output: result.output, exitCode: result.exitCode } : { deployId: null, output: null }
}

/**
 * "Vincular volumes" (OPE-242, F10): o dono confirma que os volumes sem dono que pararam um deploy são deste ambiente (ex.:
 * legado de quando ele rodava no servidor, sem registro nem histórico). Confere de novo no servidor que cada volume é o
 * mesmo (nome e criação), continua sem dono e que não há containers de outra pasta nem volumes de outro ambiente; só
 * então grava o vínculo em `ownedVolumes` (por servidor, fora do histórico dos deploys). O próximo deploy segue.
 */
export async function linkEnvironmentVolumes(id: string, deployId: string, actorId: string, run: HostRunner | ServerRunners = runEnvHost, expected?: { serverId: string | null; pendingId: string }): Promise<{ volumes: string[] }> {
    const env = await loadEnvironment(id)
    if (busy().has(id)) throw new DomainError(409, "Há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
    const deploy = await EnvironmentDeploy.findOne({ _id: deployId, environmentId: id }).lean<IEnvironmentDeploy>()
    const pending = deploy?.status === "failed" ? deploy.unclaimedVolumes : null
    if (!pending?.volumes.length) throw new DomainError(409, "Este deploy não parou por volumes sem dono: não há o que vincular", "ENVIRONMENT_NO_UNCLAIMED_VOLUMES")
    // A confirmação vale só para a pendência que o dono viu (OPE-242, F16): o último deploy do ambiente, no mesmo servidor
    // e com o mesmo conjunto de volumes (o id da pendência representa o conjunto inteiro, de qualquer tamanho; F19).
    const stale =
        String(env.lastDeployId ?? "") !== String(deployId) ||
        !expected ||
        expected.pendingId !== pendingIdOf(String(deployId), pending) ||
        (expected.serverId ?? null) !== (pending.serverId ?? null)
    if (stale) throw new DomainError(409, "A pendência de volumes mudou desde que você abriu a confirmação (outro deploy, servidor ou volumes): confira de novo no card.", "ENVIRONMENT_VOLUMES_CHANGED")
    const server = await envServerAccess(pending.serverId, toRunners(run))
    assertEnvServerReady(server)
    const plan = composePlanOf(env, server.settings)
    const result = await server.run(composeOwnersCommand(plan, id), 30_000, { retryOnLost: true })
    if (result.exitCode !== 0) throw new DomainError(502, `Não foi possível conferir os volumes em ${server.name}: ${lastLine(result.output)}`, "ENVIRONMENT_ACTION_FAILED")
    const now = composeCollisions(result.output, knownVolumesOn(env, server.key))
    if (now.dirs.length || now.labeled.length) {
        throw new DomainError(409, `Agora há em ${server.name} containers ou volumes de outro projeto chamado ${plan.projectName}: os volumes não podem ser vinculados a este ambiente.`, "ENVIRONMENT_VOLUMES_CHANGED")
    }
    const same = (volume: KnownVolume) => now.unclaimed.some((item) => item.name === volume.name && item.createdAt === volume.createdAt)
    if (!pending.volumes.every(same)) {
        throw new DomainError(409, `Os volumes em ${server.name} mudaram desde o deploy (removidos ou recriados): implante de novo para conferir quais são.`, "ENVIRONMENT_VOLUMES_CHANGED")
    }
    const names = new Set(pending.volumes.map((volume) => volume.name))
    await mergeOwnedVolumes(env, server.key, pending.volumes)
    await EnvironmentDeploy.updateOne({ _id: deployId }, { $set: { unclaimedVolumes: null } })
    await recordAudit({ userId: actorId, entidade: ENVIRONMENTS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, depois: { acao: "vincular volumes", servidor: server.name, volumes: [...names] } })
    envLog.info({ id, server: server.key, volumes: [...names] }, "[environments] Volumes vinculados ao ambiente pelo dono")
    await publishEnvironment(id, "updated")
    return { volumes: [...names] }
}

/** Apaga: derruba onde estiver (volumes opcionais), limpa a pasta gerada e o registro. */
export async function deleteEnvironment(id: string, options: { volumes: boolean }, actorId: string, run: HostRunner | ServerRunners = runEnvHost): Promise<void> {
    const env = await loadEnvironment(id)
    if (busy().has(id)) throw new DomainError(409, "Há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
    // No servidor onde o ambiente está (OPE-242).
    const server = await envServerAccess(locatedServerId(env), toRunners(run))
    assertEnvServerReady(server)
    const settings = server.settings
    const plan = composePlanOf(env, settings)
    const access = server.access
    const exec = server.run
    if (env.deployedOn) {
        const on = env.deployedOn.runOn
        if (on === "pc" && !access.pcAvailable) throw new DomainError(409, `${access.pcReason ?? "O PC não está disponível"} (o ambiente está no PC)`, "ENVIRONMENT_PC_UNAVAILABLE")
        await ensureComposeEnvFiles(plan, access.targets[on], exec)
        const down = await exec(`${downCommand(plan, access.targets[on], options.volumes)}${on === "pc" && env.ports.length ? `; ${cancelPorts(env.ports)}` : ""}`, 300_000, { detached: true })
        if (down.exitCode !== 0) throw new DomainError(502, `Não foi possível derrubar o ambiente: ${down.output.split("\n").pop() ?? ""}`, "ENVIRONMENT_ACTION_FAILED")
    }
    if (env.source.kind === "central" && server.remote) {
        // Central num servidor remoto: a pasta (clonada ou transferida) e o manifesto do código.
        await exec(removeRemoteCentralCommand(settings, env.slug, id), 120_000)
    } else if (env.source.kind === "central") {
        const { config } = await loadCentral(env.source.centralId).catch(() => ({ config: null }))
        if (config) await exec(removeWorktreeCommand(settings, config.sessionDirectory, env.slug), 120_000)
    } else if (env.source.kind === "managed") {
        await exec(removeEnvDirCommand(settings, env.slug), 120_000)
        await deleteComposeRevisions(id)
    } else {
        await exec(removeGeneratedCommand(plan), 30_000)
    }
    // As cópias dos arquivos dos deploys ficam numa pasta só do Opex (nunca a do projeto).
    await exec(dropDeployedFilesCommand(plan, id), 30_000).catch(() => undefined)
    await Environment.deleteOne({ _id: id })
    await EnvironmentDeploy.deleteMany({ environmentId: id })
    await recordAudit({ userId: actorId, entidade: ENVIRONMENTS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.EXCLUIR, antes: { nome: env.name, slug: env.slug, projeto: env.source.projectName, ...(server.remote ? { servidor: server.name } : {}) }, depois: { volumesApagados: options.volumes } })
    envLog.info({ id, slug: env.slug }, "[environments] Ambiente apagado")
    await publishEnvironment(id, "deleted", { centralId: env.source.kind === "central" ? env.source.centralId : null, projectIds: env.source.kind === "central" ? [] : [env.projectId ?? null] })
}
