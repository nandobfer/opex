import { Schema, model, models, type Model } from "mongoose"

/**
 * Integração GitHub (Integrações › GitHub):
 * - `github_mappings`: regras Issue Type/label → tipo e label → prioridade (documento `default`);
 * - `github_issue_links`: issue ↔ tarefa dO Opex (criada pela sincronização ou detectada pela
 *   menção), para o botão "Abrir issue" e para não duplicar tarefas.
 *
 * O repositório vinculado é um Projeto (`lib/db/models/Project.ts`).
 */

export interface IGithubTypeRule {
    kind: "type" | "label"
    value: string
    taskType: string
}

export interface IGithubPriorityRule {
    label: string
    priority: string
}

export interface IGithubMapping {
    key: string
    typeRules: IGithubTypeRule[]
    priorityRules: IGithubPriorityRule[]
    updatedAt: Date
}

const GithubMappingSchema = new Schema<IGithubMapping>(
    {
        key: { type: String, required: true, unique: true },
        typeRules: { type: Schema.Types.Mixed, default: [] },
        priorityRules: { type: Schema.Types.Mixed, default: [] },
        updatedAt: { type: Date, default: () => new Date() },
    },
    { collection: "github_mappings", versionKey: false },
)

export interface IGithubIssueLink {
    repo: string
    number: number
    url: string
    taskId: string
    taskCode: string | null
    issueState: "open" | "closed"
    issueStateReason: string | null
    /** Aviso exibido no card (ex.: "Issue fechada"). */
    notice: string | null
    /** Último `updated_at` da issue que já conhecemos (marca d'água do last-write-wins). */
    issueUpdatedAt: Date | null
    /** Importação em andamento: a issue já tem dono, mas a tarefa `taskId` ainda não foi gravada. `null` = vínculo pronto. */
    reservedAt?: Date | null
    /** Quem está com a importação agora (muda a cada retomada): só ele conclui ou desfaz a reserva. */
    reservedBy?: string | null
    /** Mais de um importador já esteve com a reserva: um deles ainda pode voltar, então o id da tarefa não muda mais. */
    contested?: boolean
    /** De onde veio a última alteração sincronizada. */
    lastOrigin: "opex" | "github" | null
    createdAt: Date
    updatedAt: Date
}

const GithubIssueLinkSchema = new Schema<IGithubIssueLink>(
    {
        repo: { type: String, required: true },
        number: { type: Number, required: true },
        url: { type: String, required: true },
        taskId: { type: String, required: true, index: true },
        taskCode: { type: String, default: null },
        issueState: { type: String, default: "open" },
        issueStateReason: { type: String, default: null },
        notice: { type: String, default: null },
        issueUpdatedAt: { type: Date, default: null },
        reservedAt: { type: Date, default: null },
        reservedBy: { type: String, default: null },
        contested: { type: Boolean, default: false },
        lastOrigin: { type: String, default: null },
    },
    { collection: "github_issue_links", versionKey: false, timestamps: true },
)
GithubIssueLinkSchema.index({ repo: 1, number: 1 }, { unique: true })

if (process.env.NODE_ENV === "development") {
    delete models.GithubMapping
    delete models.GithubIssueLink
}

export const GithubMapping: Model<IGithubMapping> =
    (models.GithubMapping as Model<IGithubMapping>) || model<IGithubMapping>("GithubMapping", GithubMappingSchema)
export const GithubIssueLink: Model<IGithubIssueLink> =
    (models.GithubIssueLink as Model<IGithubIssueLink>) || model<IGithubIssueLink>("GithubIssueLink", GithubIssueLinkSchema)
