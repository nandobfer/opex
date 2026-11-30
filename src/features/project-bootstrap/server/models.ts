import { Schema, model, models, type Model, type Types } from "mongoose"

/**
 * Bootstrap de projeto (OPE-215):
 * - `project_bootstraps`: um por repositório provisionado (etapa, estado, sessão do OpenCode, pedidos
 *   pendentes, resumo do agente e o que já foi criado). A saída do agente vai para `agentic_events`,
 *   chaveada pelo id do bootstrap, como no refinamento;
 * - `project_bootstrap_tech_groups` e `project_bootstrap_technologies`: o catálogo de tecnologias.
 */

export interface IProjectBootstrap {
    _id: Types.ObjectId
    repo: string
    owner: string
    name: string
    visibility: "private" | "public"
    mode: "new" | "existing"
    branch: string
    directory: string
    context: string
    technologies: { name: string; group: string }[]
    entryColumnKey: string
    closedColumnKey: string | null
    step: string
    status: string
    phase: string | null
    attempt: number
    error: string | null
    missing: string[]
    notice: string | null
    sessionId: string | null
    activeSkills: { sessionId: string; ids: string[] } | null
    pendingForms: unknown[]
    pendingPermissions: unknown[]
    /** Instante em que o turno atual começou (delimita o attach da reconexão). */
    turnStartedAt: Date | null
    reconnect: { outcome: string; message: string | null; at: Date } | null
    /** Ativação dona do trabalho em andamento: as gravações dela filtram por este id. */
    activationId: string | null
    heartbeatAt: Date | null
    /** Início do estado atual (o batimento conta a partir do mais recente dos dois). */
    stateAt: Date | null
    result: { port?: number | null; healthPath?: string | null; hasServer: boolean; usesMongo: boolean; branch: string } | null
    /** Cria ambiente e container Docker (etapa 4). Registros antigos, sem o campo, valem como `true`. */
    withEnvironment?: boolean
    created: { repoUrl: string | null; projectId: string | null; centralId: string | null; environmentId: string | null; deployId: string | null; port: number | null }
    /** A configuração do bootstrap (branch, backup, saúde) já foi aplicada na central. */
    centralConfiguredAt: Date | null
    /** Trava do repositório enquanto o bootstrap está aberto (índice único parcial); `null` ao concluir ou cancelar. */
    activeRepo: string | null
    deploys: { deployId: string; attempt: number; status: string; error: string | null; at: Date }[]
    /** Arquivos de referência enviados na etapa 1 (OPE-231; registros antigos sem o campo = nenhum). */
    files?: ProjectBootstrapFileRef[]
    usage: { costUsd: number; inputTokens: number; outputTokens: number }
    startedAt: Date
    finishedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

/** Referência de um arquivo de referência gravada no bootstrap (lista exibida e entregue ao agente). */
export interface ProjectBootstrapFileRef {
    id: string
    name: string
    mediaType: string
    size: number
}

const EMPTY_CREATED = () => ({ repoUrl: null, projectId: null, centralId: null, environmentId: null, deployId: null, port: null })

const ProjectBootstrapSchema = new Schema<IProjectBootstrap>(
    {
        repo: { type: String, required: true, index: true },
        owner: { type: String, required: true },
        name: { type: String, required: true },
        visibility: { type: String, required: true },
        mode: { type: String, required: true },
        branch: { type: String, required: true },
        directory: { type: String, required: true },
        context: { type: String, default: "" },
        technologies: { type: [new Schema({ name: { type: String, required: true }, group: { type: String, required: true } }, { _id: false })], default: [] },
        entryColumnKey: { type: String, required: true },
        closedColumnKey: { type: String, default: null },
        withEnvironment: { type: Boolean, default: true },
        step: { type: String, required: true, default: "provision" },
        status: { type: String, required: true, default: "running", index: true },
        phase: { type: String, default: null },
        attempt: { type: Number, default: 1 },
        error: { type: String, default: null },
        missing: { type: [String], default: [] },
        notice: { type: String, default: null },
        sessionId: { type: String, default: null },
        activeSkills: { type: Schema.Types.Mixed, default: null },
        pendingForms: { type: [Schema.Types.Mixed], default: [] },
        pendingPermissions: { type: [Schema.Types.Mixed], default: [] },
        turnStartedAt: { type: Date, default: null },
        reconnect: { type: Schema.Types.Mixed, default: null },
        activationId: { type: String, default: null },
        heartbeatAt: { type: Date, default: null },
        stateAt: { type: Date, default: null },
        result: { type: Schema.Types.Mixed, default: null },
        created: { type: Schema.Types.Mixed, default: EMPTY_CREATED },
        centralConfiguredAt: { type: Date, default: null },
        activeRepo: { type: String, default: null },
        deploys: {
            type: [new Schema({ deployId: { type: String, required: true }, attempt: { type: Number, required: true }, status: { type: String, required: true }, error: { type: String, default: null }, at: { type: Date, required: true } }, { _id: false })],
            default: [],
        },
        files: {
            type: [new Schema({ id: { type: String, required: true }, name: { type: String, required: true }, mediaType: { type: String, required: true }, size: { type: Number, required: true } }, { _id: false })],
            default: [],
        },
        usage: { type: Schema.Types.Mixed, default: () => ({ costUsd: 0, inputTokens: 0, outputTokens: 0 }) },
        startedAt: { type: Date, default: () => new Date() },
        finishedAt: { type: Date, default: null },
    },
    { collection: "project_bootstraps", versionKey: false, timestamps: true, minimize: false },
)

// Um bootstrap aberto por repositório, atômico: dois envios ao mesmo tempo não passam os dois (OPE-215).
ProjectBootstrapSchema.index({ activeRepo: 1 }, { unique: true, partialFilterExpression: { activeRepo: { $type: "string" } }, name: "active_repo_unique" })

export interface IProjectBootstrapTechGroup {
    _id: Types.ObjectId
    name: string
    color: string
    order: number
    createdAt: Date
    updatedAt: Date
}

const TechGroupSchema = new Schema<IProjectBootstrapTechGroup>(
    {
        name: { type: String, required: true, unique: true },
        color: { type: String, required: true },
        order: { type: Number, default: 0 },
    },
    { collection: "project_bootstrap_tech_groups", versionKey: false, timestamps: true },
)

export interface IProjectBootstrapTechnology {
    _id: Types.ObjectId
    name: string
    aliases: string[]
    groupId: string
    createdAt: Date
    updatedAt: Date
}

const TechnologySchema = new Schema<IProjectBootstrapTechnology>(
    {
        name: { type: String, required: true, unique: true },
        aliases: { type: [String], default: [] },
        groupId: { type: String, required: true, index: true },
    },
    { collection: "project_bootstrap_technologies", versionKey: false, timestamps: true },
)

/**
 * Arquivo de referência do bootstrap (OPE-231): só metadados; o binário fica no Storage S3. Nasce sem dono
 * (`bootstrapId: null`) e é vinculado no envio da etapa 1; sem dono há mais de 24 h, é removido.
 */
export interface IProjectBootstrapFile {
    _id: Types.ObjectId
    bootstrapId: string | null
    claimedAt: Date | null
    name: string
    mediaType: string
    size: number
    /** Chave definitiva no storage. */
    key: string
    /** Chave temporária do PUT (`null` depois da confirmação). */
    uploadKey: string | null
    ready: boolean
    deleting?: boolean
    /** Vínculo confirmado depois de o bootstrap existir: a reconciliação nunca o desfaz. */
    committed?: boolean
    createdAt: Date
    updatedAt: Date
}

const ProjectBootstrapFileSchema = new Schema<IProjectBootstrapFile>(
    {
        bootstrapId: { type: String, default: null },
        claimedAt: { type: Date, default: null },
        name: { type: String, required: true },
        mediaType: { type: String, required: true },
        size: { type: Number, required: true },
        key: { type: String, required: true },
        uploadKey: { type: String, default: null },
        ready: { type: Boolean, default: false },
        deleting: { type: Boolean, default: false },
        committed: { type: Boolean, default: false },
    },
    { collection: "project_bootstrap_files", versionKey: false, timestamps: true },
)
ProjectBootstrapFileSchema.index({ bootstrapId: 1, createdAt: 1 })

if (process.env.NODE_ENV === "development") {
    delete models.ProjectBootstrap
    delete models.ProjectBootstrapFile
    delete models.ProjectBootstrapTechGroup
    delete models.ProjectBootstrapTechnology
}

export const ProjectBootstrap: Model<IProjectBootstrap> = (models.ProjectBootstrap as Model<IProjectBootstrap>) || model<IProjectBootstrap>("ProjectBootstrap", ProjectBootstrapSchema)
export const ProjectBootstrapFile: Model<IProjectBootstrapFile> = (models.ProjectBootstrapFile as Model<IProjectBootstrapFile>) || model<IProjectBootstrapFile>("ProjectBootstrapFile", ProjectBootstrapFileSchema)
export const ProjectBootstrapTechGroup: Model<IProjectBootstrapTechGroup> =
    (models.ProjectBootstrapTechGroup as Model<IProjectBootstrapTechGroup>) || model<IProjectBootstrapTechGroup>("ProjectBootstrapTechGroup", TechGroupSchema)
export const ProjectBootstrapTechnology: Model<IProjectBootstrapTechnology> =
    (models.ProjectBootstrapTechnology as Model<IProjectBootstrapTechnology>) || model<IProjectBootstrapTechnology>("ProjectBootstrapTechnology", TechnologySchema)
