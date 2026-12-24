import { checkObservabilityProjectSchema, createObservabilityProjectSchema, observabilitySourcesSchema, projectVersionSchema, updateObservabilityProjectSchema } from "@/features/observability/project-schemas"
import { observabilityProjectSchema, observabilityReadSchema } from "@/features/observability/schemas"
import type { ProjectActor } from "@/features/observability/server/registry-write"
import { READ_TOOL_DESCRIPTION, READ_TOOL_NAME } from "@/features/observability/tool"
import { z } from "zod"
import { defineTool, type OpexToolContext } from "./define"

/**
 * Observabilidade: leitura das medições (OPE-276) e cadastro dos projetos (OPE-283), pelas mesmas funções da tela. Confirmar ou
 * recusar um vínculo com tarefa continua sendo decisão do dono, só pela tela.
 */

const service = () => import("@/features/observability/server/registry-write")

function actorOf({ actorId, origin, routine, scope }: OpexToolContext): ProjectActor {
    if (origin) return { id: actorId, name: `Token ${origin.nome}`, via: "token" }
    return { id: actorId, name: routine ? "Agente rotineiro" : scope?.agent === "maddox" ? "Agente Maddox" : "Agente Opex", via: "agent" }
}

const projectField = z.strictObject({ project: observabilityProjectSchema.describe("Id do projeto (label project do Prometheus)") })
const versionedProject = projectField.extend({ version: projectVersionSchema })
const updateInput = updateObservabilityProjectSchema.extend(projectField.shape)

const MAPPING_NOTE = "vale desde o começo da hora em que for salvo; as horas anteriores ficam como estão"

const metricsOf = (groups: { total: { metric: string } }[]) => (groups.length > 0 ? groups.map(({ total }) => total.metric).join(", ") : "nenhuma")
const orNone = (value: string | null) => value ?? "nenhum"

function changesOf({ name, websiteId, environmentId, repository, groups, sdkNames }: z.output<typeof updateInput>): string {
    const changes = [
        name !== undefined && `nome "${name}"`,
        websiteId !== undefined && `site ${orNone(websiteId)}`,
        environmentId !== undefined && `ambiente ${orNone(environmentId)}`,
        repository !== undefined && `repositório ${orNone(repository)}`,
        groups !== undefined && `métricas: ${metricsOf(groups)} (mudança de mapeamento ${MAPPING_NOTE})`,
        sdkNames !== undefined && "nomes das operações do SDK",
    ].filter(Boolean)
    return changes.length > 0 ? changes.join("; ") : "nada"
}

export const observabilityTools = [
    defineTool({
        name: READ_TOOL_NAME,
        group: "observability",
        label: "Ler a observabilidade",
        risk: "read",
        description: READ_TOOL_DESCRIPTION,
        input: observabilityReadSchema,
        execute: async (input) => (await import("@/features/observability/server/contract")).runObservabilityRead(input, { kind: "agent" }),
    }),
    defineTool({
        name: "get_observability_project",
        group: "observability",
        label: "Ler o cadastro de um projeto",
        risk: "read",
        description: "Lê o cadastro de um projeto da observabilidade: site, ambiente, repositório, mapeamento das métricas, nomes exibidos e a version exigida para editar, arquivar ou restaurar.",
        input: projectField,
        execute: async ({ project }) => (await service()).getObservabilityProject(project),
    }),
    defineTool({
        name: "list_observability_sources",
        group: "observability",
        label: "Listar as fontes da observabilidade",
        risk: "read",
        description: "Lista o que dá para escolher no cadastro: alvos do Prometheus (com ou sem cadastro), sites do Umami, ambientes e repositórios. Com project, traz também as métricas que ele expõe, com rótulos e valores, e um mapeamento sugerido.",
        input: observabilitySourcesSchema,
        execute: async ({ project }) => {
            const { getProjectMetrics, listObservabilitySources } = await import("@/features/observability/server/metric-discovery")
            const [sources, metrics] = await Promise.all([listObservabilitySources(), project ? getProjectMetrics(project) : null])
            return metrics ? { ...sources, projectMetrics: metrics } : sources
        },
    }),
    defineTool({
        name: "check_observability_project",
        group: "observability",
        label: "Conferir um projeto",
        risk: "read",
        description: "Mostra o que cada fonte devolveria nas últimas 24 horas com estas escolhas, sem gravar nada. Use antes de create_observability_project ou update_observability_project.",
        input: checkObservabilityProjectSchema,
        execute: async (input) => (await import("@/features/observability/server/project-check")).checkObservabilityProject(input),
    }),
    defineTool({
        name: "create_observability_project",
        group: "observability",
        label: "Cadastrar um projeto na observabilidade",
        risk: "write",
        confirmByDefault: true,
        description: "Cadastra um projeto que o Prometheus já coleta. O id é a label project do alvo e não muda depois. Só nomes de métricas e rótulos são aceitos, nunca consultas. As operações do SDK são reconhecidas sozinhas e não entram em groups.",
        input: createObservabilityProjectSchema,
        summarize: ({ project, name, websiteId, environmentId, repository, groups }) => `Cadastrar ${name} (${project}) na observabilidade: site ${orNone(websiteId)}; ambiente ${orNone(environmentId)}; repositório ${orNone(repository)}; métricas: ${metricsOf(groups)}`,
        execute: async (input, context) => (await service()).createObservabilityProject(input, actorOf(context)),
    }),
    defineTool({
        name: "update_observability_project",
        group: "observability",
        label: "Editar um projeto da observabilidade",
        risk: "write",
        confirmByDefault: true,
        description: `Altera só os campos enviados. Exige a version lida em get_observability_project: se o projeto mudou depois, a gravação é recusada. groups substitui o mapeamento inteiro (mantenha o id dos grupos que ficam) e ${MAPPING_NOTE}. Corrigir um nome exibido vale para todo o histórico.`,
        input: updateInput,
        summarize: (input) => `Editar o projeto ${input.project} na observabilidade: ${changesOf(input)}`,
        execute: async ({ project, ...input }, context) => (await service()).updateObservabilityProject(project, input, actorOf(context)),
    }),
    defineTool({
        name: "archive_observability_project",
        group: "observability",
        label: "Arquivar um projeto da observabilidade",
        risk: "destructive",
        description: "Para a coleta de um projeto e mantém o histórico. O período arquivado fica como lacuna, mesmo depois de restaurar. Exige a version lida.",
        input: versionedProject,
        summarize: ({ project }) => `Arquivar o projeto ${project} na observabilidade: a coleta para e o período arquivado não é recuperado depois`,
        execute: async ({ project, version }, context) => (await service()).archiveObservabilityProject(project, version, actorOf(context)),
    }),
    defineTool({
        name: "restore_observability_project",
        group: "observability",
        label: "Restaurar um projeto da observabilidade",
        risk: "write",
        confirmByDefault: true,
        description: "Volta a coletar um projeto arquivado. O período em que ele esteve arquivado continua como lacuna. Exige a version lida.",
        input: versionedProject,
        summarize: ({ project }) => `Restaurar o projeto ${project} na observabilidade`,
        execute: async ({ project, version }, context) => (await service()).restoreObservabilityProject(project, version, actorOf(context)),
    }),
]
