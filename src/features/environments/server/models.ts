import { Schema, model, models, type Model, type Types } from "mongoose"
import { dbConnect } from "@/lib/db"
import type { EncryptedSecret } from "@/lib/crypto/secretBox"
import { DEPLOY_TTL_SECONDS } from "../constants"
import type { CodeDelivery, ComposeOverrides, EnvironmentLimits, EnvironmentSource, EnvironmentsSettings, Machine, OriginCleanup } from "../schemas"
import type { ServerAuthKind, ServerKind } from "../server-schemas"
import type { DeployKind, DeployStatus } from "../types"

/** Coleções do módulo Ambientes (índices garantidos no primeiro uso). Ver `aicontext/modules/environments.md`. */

export interface IEnvironment {
    _id: Types.ObjectId
    name: string
    slug: string
    source: EnvironmentSource
    /** Repositório do Opex vinculado (OPE-264; só adotado e compose gerenciado; ausente/`null` = nenhum). */
    projectId?: string | null
    /** Variáveis extras com o valor cifrado (`secretBox`). */
    env: { key: string; value: EncryptedSecret }[]
    ports: number[]
    healthUrl: string | null
    buildOn: Machine
    runOn: Machine
    /** Limites de recursos (OPE-193; ausente/`null` = sem limite, `environmentLimitsOf`). */
    limits?: EnvironmentLimits | null
    /** Limites gravados no override do último deploy com sucesso (o selo "faça Deploy" compara com eles). */
    deployedLimits?: EnvironmentLimits | null
    /** Ajustes dos serviços do compose (OPE-211; ausente/`null` = nunca configurado). */
    composeOverrides?: ComposeOverrides | null
    /** Ajustes gravados no override do último deploy com sucesso. */
    deployedComposeOverrides?: ComposeOverrides | null
    /** Onde o ambiente está de fato (`serverId` ausente/`null` = Servidor do Opex; OPE-242). */
    deployedOn: { buildOn: Machine; runOn: Machine; serverId?: string | null } | null
    /**
     * Origem de um mover entre servidores que ainda não foi retirada (OPE-242): o destino subiu, mas o deploy falhou antes
     * de derrubar a origem. O próximo deploy a derruba (e pergunta o que fazer com os dados de lá); `null` = nenhuma.
     */
    pendingOrigin?: { serverId: string | null; runOn: Machine } | null
    /**
     * Volumes do ambiente registrados num servidor antes de derrubá-lo num mover (OPE-242, F10): `server` é a chave do
     * servidor (`opex` = o Servidor do Opex). O retorno reconhece esses volumes legados (sem o label do Opex).
     */
    ownedVolumes?: { server: string; name: string; createdAt: string }[]
    /** Revis00e3o de `ownedVolumes` (grava00e700e3o condicionada; ausente = nunca gravada). */
    ownedVolumesRev?: number | null
    deployedRef: string | null
    deployedCommit: string | null
    /** Versão do `package.json` do código do último deploy com sucesso. */
    deployedVersion?: string | null
    /** Compose gerenciado: revisão implantada no último deploy com sucesso. */
    deployedComposeVersion?: number | null
    lastDeployId: string | null
    /** Servidor do ambiente (OPE-242; ausente/`null` = o Servidor do Opex). */
    serverId?: string | null
    /** Central em servidor remoto (OPE-242): transferir o código pelo Opex (padrão) ou clonar no servidor. */
    codeDelivery?: CodeDelivery | null
    /** Reserva entre processos de uma ação no host ou do início de um deploy (OPE-265, `server/action-lock.ts`). */
    actionLock?: { owner: string; kind: "action" | "deploy"; until: Date; jobId?: string; serverId?: string | null; jobLocation?: string | null } | null
    createdAt: Date
    updatedAt: Date
}

/** Metadados públicos da chave privada (o texto da chave nunca sai cifrado do banco). */
export interface ServerKeyInfo {
    type: string | null
    fingerprint: string | null
    fileName: string | null
    encrypted: boolean
}

/** Servidor onde os ambientes rodam (OPE-241), acessado por SSH direto. Segredos cifrados com `secretBox`. */
export interface IEnvironmentServer {
    _id: Types.ObjectId
    /** `opex` = o Servidor do Opex (padrão, criado por migração, não removível). */
    kind: ServerKind
    name: string
    host: string | null
    port: number
    username: string | null
    authKind: ServerAuthKind
    password: EncryptedSecret | null
    privateKey: EncryptedSecret | null
    passphrase: EncryptedSecret | null
    keyInfo: ServerKeyInfo | null
    /** Impressão digital da chave do host confiada pelo dono (`SHA256:…`). */
    hostFingerprint: string | null
    /** Uma conexão encontrou outra impressão digital: as ações param até o dono confiar de novo. */
    hostKeyMismatch: { fingerprint: string; detectedAt: Date } | null
    /**
     * Revisão da identidade SSH: sobe a cada mudança de host, porta ou impressão confiada (nunca com nome ou pastas). Um
     * aviso de identidade mudada só vale para a revisão que o observou (ausente = 0, servidores antigos).
     */
    identityRevision?: number
    lastTest: { ok: boolean; at: Date; code: string | null; message: string; docker: string | null; compose: string | null } | null
    /** Pasta base, porta do registry, tags mantidas e endereço dos links (antes em Ambientes › Configurações). */
    settings: EnvironmentsSettings
    /** Builder do buildx deste servidor (`environmentsBuilderSchema`; OPE-242); `null` = não gerenciado. */
    builder?: Record<string, unknown> | null
    /** Recriação com `--keep-state` adiada até o build em andamento neste servidor terminar. */
    builderPending?: { requestedAt: Date; reason: string } | null
    /**
     * Tentativa que tomou a pendência (OPE-242, F15): só ela pode devolvê-la. Apagar o builder ou um pedido novo a invalida
     * (`null`), e a pendência cancelada não volta.
     */
    builderPendingClaim?: string | null
    /** Última ação no builder deste servidor. */
    builderLastAction?: { action: string; ok: boolean; message: string; at: Date } | null
    createdAt: Date
    updatedAt: Date
}

export interface IEnvironmentDeploy {
    _id: Types.ObjectId
    environmentId: string
    kind: DeployKind
    status: DeployStatus
    ref: string | null
    commit: string | null
    /** Tag das imagens no registry (build e execução em máquinas diferentes). */
    imageTag: string | null
    /** Repositórios do registry que o deploy publicou (`opex-env/<slug>-<serviço>`), para a limpeza. */
    repositories?: string[]
    buildOn: Machine
    runOn: Machine
    log: string
    error: string | null
    startedAt: Date
    finishedAt: Date | null
    /** Versão do `package.json` do código implantado. */
    version?: string | null
    /** Build pulado: as imagens do commit já existiam na máquina do build. */
    skipBuild?: boolean
    /** Retomado por outro processo depois de o app reiniciar no meio. */
    resumed?: boolean
    /** Sinal de vida do processo que conduz o deploy (vencido = processo morreu). */
    heartbeatAt?: Date | null
    runnerId?: string | null
    /** Ponto de retomada da fase de execução (`null` antes dela e depois do fim). */
    checkpoint?: DeployCheckpoint | null
    /** Sessão do Agente Opex que pediu o deploy: recebe um aviso quando ele termina. */
    notifyOpexSessionId?: string | null
    /**
     * Destino do Servidor do Opex em que o deploy começou (`usuário@host:porta`, OPE-241): o deploy inteiro roda nele e
     * só é retomado nele. `null`/ausente = deploy anterior ao SSH direto (ou com executor próprio).
     */
    serverDestination?: string | null
    /** Servidor de destino (OPE-242; `null`/ausente = Servidor do Opex). */
    serverId?: string | null
    /** Mover entre servidores: o servidor de origem, o destino SSH dele e a escolha sobre os volumes e a pasta lá. */
    fromServerId?: string | null
    fromServerDestination?: string | null
    originCleanup?: OriginCleanup | null
    /** Compose gerenciado: revisão gravada na pasta por este deploy. */
    composeVersion?: number | null
    /**
     * Deploy parado por volumes do projeto sem dono no destino (OPE-242, F10): o servidor e os volumes (nome e criação) que
     * o dono pode vincular ao ambiente ("Vincular volumes").
     */
    unclaimedVolumes?: { id?: string; serverId: string | null; server: string; serverName?: string; volumes: { name: string; createdAt: string }[] } | null
}

/** Revisão do compose gerenciado (OPE-191): nunca é sobrescrita; a vigente é a de maior `version`. */
export interface IEnvironmentComposeVersion {
    _id: Types.ObjectId
    environmentId: string
    version: number
    /** YAML completo (público ao dono; nunca vai para o log do deploy nem para a auditoria). */
    content: string
    authorId: string
    note: string | null
    createdAt: Date
    /** Último deploy com sucesso desta revisão. */
    deployedAt: Date | null
}

/** O suficiente para remontar os passos da fase de execução (`executionSteps`) e terminar o deploy. */
export interface DeployCheckpoint {
    /** Índice do passo em andamento. */
    step: number
    /** Mensagem da primeira falha (só os passos `always` continuam). */
    failure: string | null
    ref: string | null
    commit: string | null
    tag: string
    version: string | null
    buildServices: string[]
    skipBuild: boolean
    from: Machine | null
    /** Compose gerenciado: a revisão gravada na pasta (a retomada termina gravando a mesma). */
    composeVersion?: number | null
    /** Limites gravados no override deste deploy (ausente nos deploys anteriores à OPE-193). */
    limits?: EnvironmentLimits
    /** Ajustes dos serviços gravados no override deste deploy (OPE-211). */
    overrides?: ComposeOverrides | null
    /** Serviços com imagem própria buscados antes de subir (build e execução na mesma máquina). */
    pullServices?: string[]
    /** Mover entre servidores (OPE-242): servidor de origem (`null` = Servidor do Opex) e a escolha sobre os dados de lá. */
    fromServerId?: string | null
    fromServerChange?: boolean
    originCleanup?: OriginCleanup | null
}

export interface IEnvironmentsState {
    key: "default"
    settings: Record<string, unknown> | null
    /** Builder do buildx do servidor (`environmentsBuilderSchema`); `null` = não gerenciado. */
    builder?: Record<string, unknown> | null
    /** Recriação com `--keep-state` adiada até o build em andamento terminar. */
    builderPending?: { requestedAt: Date; reason: string } | null
    /** Última ação no builder (a falha aparece na linha). */
    builderLastAction?: { action: string; ok: boolean; message: string; at: Date } | null
    updatedAt: Date | null
}

const environmentSchema = new Schema<IEnvironment>(
    {
        name: { type: String, required: true },
        slug: { type: String, required: true, unique: true },
        source: { type: Schema.Types.Mixed, required: true },
        projectId: { type: String, default: null },
        env: { type: Schema.Types.Mixed, default: () => [] },
        ports: { type: [Number], default: [] },
        healthUrl: { type: String, default: null },
        buildOn: { type: String, required: true },
        runOn: { type: String, required: true },
        limits: { type: Schema.Types.Mixed, default: null },
        deployedLimits: { type: Schema.Types.Mixed, default: null },
        composeOverrides: { type: Schema.Types.Mixed, default: null },
        deployedComposeOverrides: { type: Schema.Types.Mixed, default: null },
        deployedOn: { type: Schema.Types.Mixed, default: null },
        pendingOrigin: { type: Schema.Types.Mixed, default: null },
        ownedVolumes: { type: Schema.Types.Mixed, default: [] },
        ownedVolumesRev: { type: Number },
        deployedRef: { type: String, default: null },
        deployedCommit: { type: String, default: null },
        deployedVersion: { type: String, default: null },
        deployedComposeVersion: { type: Number, default: null },
        lastDeployId: { type: String, default: null },
        serverId: { type: String, default: undefined },
        codeDelivery: { type: String, default: undefined },
        actionLock: { type: Schema.Types.Mixed, default: null },
        createdAt: { type: Date, default: () => new Date() },
        updatedAt: { type: Date, default: () => new Date() },
    },
    { collection: "environments", versionKey: false },
)

const serverSchema = new Schema<IEnvironmentServer>(
    {
        kind: { type: String, required: true },
        name: { type: String, required: true },
        host: { type: String, default: null },
        port: { type: Number, default: 22 },
        username: { type: String, default: null },
        authKind: { type: String, required: true, default: "key" },
        password: { type: Schema.Types.Mixed, default: null },
        privateKey: { type: Schema.Types.Mixed, default: null },
        passphrase: { type: Schema.Types.Mixed, default: null },
        keyInfo: { type: Schema.Types.Mixed, default: null },
        hostFingerprint: { type: String, default: null },
        hostKeyMismatch: { type: Schema.Types.Mixed, default: null },
        identityRevision: { type: Number, default: 0 },
        lastTest: { type: Schema.Types.Mixed, default: null },
        settings: { type: Schema.Types.Mixed, required: true },
        builder: { type: Schema.Types.Mixed, default: null },
        builderPending: { type: Schema.Types.Mixed, default: null },
        builderPendingClaim: { type: String, default: null },
        builderLastAction: { type: Schema.Types.Mixed, default: null },
        createdAt: { type: Date, default: () => new Date() },
        updatedAt: { type: Date, default: () => new Date() },
    },
    { collection: "environment_servers", versionKey: false },
)
// Um único Servidor do Opex.
serverSchema.index({ kind: 1 }, { unique: true, partialFilterExpression: { kind: "opex" } })

const deploySchema = new Schema<IEnvironmentDeploy>(
    {
        environmentId: { type: String, required: true, index: true },
        kind: { type: String, required: true },
        status: { type: String, required: true },
        ref: { type: String, default: null },
        commit: { type: String, default: null },
        imageTag: { type: String, default: null },
        repositories: { type: [String], default: undefined },
        buildOn: { type: String, required: true },
        runOn: { type: String, required: true },
        log: { type: String, default: "" },
        error: { type: String, default: null },
        startedAt: { type: Date, required: true, default: () => new Date() },
        finishedAt: { type: Date, default: null },
        version: { type: String, default: null },
        skipBuild: { type: Boolean, default: false },
        resumed: { type: Boolean, default: false },
        heartbeatAt: { type: Date, default: null },
        runnerId: { type: String, default: null },
        checkpoint: { type: Schema.Types.Mixed, default: null },
        notifyOpexSessionId: { type: String, default: null },
        serverDestination: { type: String, default: null },
        serverId: { type: String, default: null },
        fromServerId: { type: String, default: null },
        fromServerDestination: { type: String, default: null },
        originCleanup: { type: String, default: null },
        composeVersion: { type: Number, default: null },
        unclaimedVolumes: { type: Schema.Types.Mixed, default: null },
    },
    { collection: "environment_deploys", versionKey: false },
)
deploySchema.index({ startedAt: 1 }, { expireAfterSeconds: DEPLOY_TTL_SECONDS })
deploySchema.index({ status: 1, heartbeatAt: 1 })

const composeVersionSchema = new Schema<IEnvironmentComposeVersion>(
    {
        environmentId: { type: String, required: true },
        version: { type: Number, required: true },
        content: { type: String, required: true },
        authorId: { type: String, required: true },
        note: { type: String, default: null },
        createdAt: { type: Date, default: () => new Date() },
        deployedAt: { type: Date, default: null },
    },
    { collection: "environment_compose_versions", versionKey: false },
)
composeVersionSchema.index({ environmentId: 1, version: 1 }, { unique: true })

const stateSchema = new Schema<IEnvironmentsState>(
    {
        key: { type: String, required: true, unique: true, default: "default" },
        settings: { type: Schema.Types.Mixed, default: null },
        builder: { type: Schema.Types.Mixed, default: null },
        builderPending: { type: Schema.Types.Mixed, default: null },
        builderLastAction: { type: Schema.Types.Mixed, default: null },
        updatedAt: { type: Date, default: null },
    },
    { collection: "environments_state", versionKey: false },
)

export const Environment: Model<IEnvironment> = (models.Environment as Model<IEnvironment>) ?? model<IEnvironment>("Environment", environmentSchema)
export const EnvironmentDeploy: Model<IEnvironmentDeploy> = (models.EnvironmentDeploy as Model<IEnvironmentDeploy>) ?? model<IEnvironmentDeploy>("EnvironmentDeploy", deploySchema)
export const EnvironmentComposeVersion: Model<IEnvironmentComposeVersion> =
    (models.EnvironmentComposeVersion as Model<IEnvironmentComposeVersion>) ?? model<IEnvironmentComposeVersion>("EnvironmentComposeVersion", composeVersionSchema)
export const EnvironmentsState: Model<IEnvironmentsState> = (models.EnvironmentsState as Model<IEnvironmentsState>) ?? model<IEnvironmentsState>("EnvironmentsState", stateSchema)
export const EnvironmentServer: Model<IEnvironmentServer> = (models.EnvironmentServer as Model<IEnvironmentServer>) ?? model<IEnvironmentServer>("EnvironmentServer", serverSchema)

let indexesReady: Promise<void> | null = null

export async function environmentsDb(): Promise<void> {
    await dbConnect()
    indexesReady ??= Promise.all([Environment.createIndexes(), EnvironmentDeploy.createIndexes(), EnvironmentComposeVersion.createIndexes(), EnvironmentsState.createIndexes(), EnvironmentServer.createIndexes()])
        .then(() => undefined)
        .catch((error: unknown) => {
            indexesReady = null
            throw error
        })
    await indexesReady
}
