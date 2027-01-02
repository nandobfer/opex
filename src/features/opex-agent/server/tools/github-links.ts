import { z } from "zod"
import { resolveCentralColumns } from "@/features/agentic/logic"
import { listCentrals } from "@/features/agentic/server/centrals"
import { getAgenticSettings } from "@/features/agentic/server/settings"
import { repoLinkInputSchema, type RepoLinkValues } from "@/features/github/schemas"
import { createLink, listLinks, updateLink } from "@/features/github/server/links"
import { listGithubRepos } from "@/features/github/server/lookups"
import type { GithubLinkDto } from "@/features/github/types"
import { getBoard } from "@/features/tasks/server/columns"
import { dbConnect } from "@/lib/db"
import { Epic } from "@/lib/db/models/Epic"
import { parseRepo } from "../repo-snapshot"
import { defineTool, OpexToolError } from "./define"

/**
 * Vínculo repositório ↔ Opex pelos agentes (OPE-2): os mesmos serviços da aba Vínculos da integração GitHub, com as
 * conferências que a tela faz pelos seletores. Desvincular fica só na tela.
 */

const repo = z.string().trim().min(3).max(200).describe("Repositório no formato dono/nome (de list_repositories)")
const columnKey = z.string().trim().min(1).max(80)

const slimLink = (link: GithubLinkDto) => ({
    projectId: link.id,
    repo: link.repo,
    url: link.repoUrl,
    name: link.name,
    sigla: link.sigla,
    entryColumn: { key: link.entryColumnKey, name: link.entryColumnName },
    closedColumn: link.closedColumnKey ? { key: link.closedColumnKey, name: link.closedColumnName } : null,
    syncEnabled: link.enabled,
    initialImportAt: link.initialImportAt,
    lastSync: link.lastSync,
    taskCount: link.taskCount,
})

/** Coluna da fila que vale para o projeto: a da central dele ou, sem central, a padrão que uma central nova herda. */
async function queueColumnOf(projectId: string | null): Promise<string | null> {
    const [{ settings }, centrals] = await Promise.all([getAgenticSettings(), projectId ? listCentrals() : []])
    const central = centrals.find((item) => item.projectId === projectId)
    return central ? resolveCentralColumns(settings.columns, central.config.columns).queue : settings.columns.queue
}

interface PlannedLink {
    values: RepoLinkValues
    entryName: string
    closedName: string | null
}

/** Confere as colunas e monta os valores. A entrada só é reavaliada quando muda: a antiga não trava as outras alterações. */
async function planLink(input: RepoLinkValues, { projectId, entryChanged }: { projectId: string | null; entryChanged: boolean }): Promise<PlannedLink> {
    const values = repoLinkInputSchema.parse(input)
    const names = new Map((await getBoard()).columns.map((column) => [column.key, column.name]))
    const nameOf = (key: string) => {
        const name = names.get(key)
        if (!name) throw new OpexToolError(`A coluna "${key}" não existe no quadro: use a chave de get_task_options.`)
        return name
    }
    const entryName = nameOf(values.entryColumnKey)
    const closedName = values.closedColumnKey ? nameOf(values.closedColumnKey) : null
    if (values.entryColumnKey === values.closedColumnKey) throw new OpexToolError("A entrada e a conclusão precisam ser colunas diferentes.")
    if (entryChanged) {
        if (values.entryColumnKey === (await queueColumnOf(projectId))) {
            throw new OpexToolError(`"${entryName}" é a coluna da fila das mesas: cada issue importada abriria uma mesa. Escolha outra coluna de entrada.`)
        }
        await dbConnect()
        if (await Epic.exists({ columnKey: values.entryColumnKey })) throw new OpexToolError(`A coluna "${entryName}" é de um épico. Escolha outra coluna de entrada.`)
    }
    return { values, entryName, closedName }
}

const describePlan = ({ entryName, closedName, values }: PlannedLink) =>
    `as issues abertas entram em "${entryName}"; ${closedName ? `concluir em "${closedName}"` : "sem coluna de conclusão"}; sincronização ${values.enabled ? "ligada" : "desligada"}`

const linkInput = z.object({
    repo,
    entryColumnKey: columnKey.describe("Chave da coluna onde entram as issues importadas (de get_task_options)"),
    closedColumnKey: columnKey.nullable().optional().describe("Chave da coluna de conclusão: mover a tarefa para ela fecha a issue. Omitida: nenhuma"),
    syncEnabled: z.boolean().optional().describe("Padrão true: importa as issues abertas e mantém os dois lados iguais"),
})

async function planNewLink(input: z.output<typeof linkInput>): Promise<PlannedLink> {
    const name = parseRepo(input.repo)
    if ((await listLinks()).some((link) => link.repo === name)) throw new OpexToolError(`O repositório ${name} já está vinculado: use update_repository_link para alterar.`)
    const visible = async (refresh?: boolean) => (await listGithubRepos(refresh)).some((item) => item.fullName === name)
    // A lista fica 5 min em cache: um repositório recém-criado só aparece na releitura.
    if (!(await visible()) && !(await visible(true))) throw new OpexToolError(`${name} não aparece entre os repositórios que o token da integração GitHub acessa.`)
    return planLink({ repo: name, entryColumnKey: input.entryColumnKey, closedColumnKey: input.closedColumnKey ?? null, enabled: input.syncEnabled ?? true }, { projectId: null, entryChanged: true })
}

const updateInput = z.object({
    repo,
    entryColumnKey: columnKey.optional().describe("Nova coluna de entrada (chave de get_task_options)"),
    closedColumnKey: columnKey.nullable().optional().describe("Nova coluna de conclusão; null remove"),
    syncEnabled: z.boolean().optional().describe("Liga ou pausa a sincronização das issues"),
})

async function planLinkUpdate(input: z.output<typeof updateInput>): Promise<PlannedLink & { id: string }> {
    const name = parseRepo(input.repo)
    if (input.entryColumnKey === undefined && input.closedColumnKey === undefined && input.syncEnabled === undefined) throw new OpexToolError("Informe ao menos um campo para alterar.")
    const current = (await listLinks()).find((link) => link.repo === name)
    if (!current) throw new OpexToolError(`O repositório ${name} não está vinculado: use link_repository.`)
    const planned = await planLink(
        {
            repo: name,
            entryColumnKey: input.entryColumnKey ?? current.entryColumnKey,
            closedColumnKey: input.closedColumnKey === undefined ? current.closedColumnKey : input.closedColumnKey,
            enabled: input.syncEnabled ?? current.enabled,
        },
        { projectId: current.id, entryChanged: input.entryColumnKey !== undefined && input.entryColumnKey !== current.entryColumnKey },
    )
    return { ...planned, id: current.id }
}

export const githubLinkTools = [
    defineTool({
        name: "list_repository_links",
        group: "github",
        label: "Listar vínculos",
        risk: "read",
        description: "Repositórios do GitHub vinculados ao Opex (cada vínculo é um projeto): id do projeto, sigla, colunas de entrada e de conclusão, sincronização das issues e total de tarefas.",
        input: z.object({}),
        execute: async () => (await listLinks()).map(slimLink),
    }),
    defineTool({
        name: "link_repository",
        group: "github",
        label: "Vincular repositório",
        risk: "write",
        confirmByDefault: true,
        description:
            "Vincula um repositório do GitHub ao Opex e cria o projeto dele (o projectId devolvido serve para create_central, create_task e create_epic). Com a sincronização ligada, as issues abertas viram tarefas na coluna de entrada. Recusa repositório que o token não acessa ou já vinculado, e coluna de entrada que seja a fila das mesas ou de um épico.",
        input: linkInput,
        describeConfirmation: async (input) => {
            const planned = await planNewLink(input)
            return `Vincular ${planned.values.repo}: ${describePlan(planned)}`
        },
        execute: async (input, context) => slimLink(await createLink((await planNewLink(input)).values, context.actorId)),
    }),
    defineTool({
        name: "update_repository_link",
        group: "github",
        label: "Alterar vínculo",
        risk: "write",
        confirmByDefault: true,
        description: "Altera as colunas ou a sincronização de um repositório já vinculado. Envie só o que muda. Não troca o repositório nem desvincula (isso é feito em Integrações › GitHub › Vínculos).",
        input: updateInput,
        describeConfirmation: async (input) => {
            const planned = await planLinkUpdate(input)
            return `Alterar o vínculo de ${planned.values.repo}: ${describePlan(planned)}`
        },
        execute: async (input, context) => {
            const { id, values } = await planLinkUpdate(input)
            return slimLink(await updateLink(id, values, context.actorId))
        },
    }),
]
