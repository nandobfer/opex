import { z } from "zod"
import { contextSessionId, defineTool } from "./define"
import {
    adoptInputSchema,
    CODE_DELIVERIES,
    ORIGIN_CLEANUPS,
    composeOverridesSchema,
    environmentsBuilderSchema,
    type BuilderAction,
    environmentInputSchema,
    environmentsSettingsSchema,
    envVarInputSchema,
    environmentLimitsSchema,
    MACHINE_LABELS,
    MACHINES,
    projectNameSchema,
    refSchema,
    relativeFileSchema,
    serviceSchema,
    slugSchema,
    type EnvironmentInput,
    type OriginCleanup,
} from "@/features/environments/schemas"
import { DomainError } from "@/lib/api/route"
import type { IEnvironment } from "@/features/environments/server/models"
import { environmentLimitsOf, environmentLimitsText } from "@/features/environments/resource-limits"
import { composeOverridesText } from "@/features/environments/service-overrides"
import { moveWarning, slugify } from "@/features/environments/view"
import { builderView, deployView, environmentDetailView, environmentsListView, mergeBuilderPatch, mergeEnvironmentPatch, mergeServerPatch, redactEnvValues, redactServerSecrets, restoreHiddenOverrides, SERVER_PATCH_SECRETS, serverView, stripAnsi, tailLines } from "@/features/environments/opex-format"
import { environmentServerInputSchema, SERVER_AUTH_KINDS, serverHostSchema, serverNameSchema, serverPortSchema, serverUserSchema } from "@/features/environments/server-schemas"
import { classifyPrivateKey } from "@/lib/ssh/private-key"
import { fingerprintOf } from "@/lib/ssh/fingerprint"

/**
 * Ferramentas do Agente Opex do dono para o módulo Ambientes (montadas no registro do agente). Chamam os mesmos
 * serviços das rotas de `/api/environments` — validação, auditoria `Ambiente`, Pusher e erros iguais
 * aos da tela. Os módulos do servidor entram sob demanda (o registro não carrega deploy, banco e shell).
 */

const service = () => import("@/features/environments/server/service")
const deploys = () => import("@/features/environments/server/deploy")
const settingsModule = () => import("@/features/environments/server/settings")
const serversModule = () => import("@/features/environments/server/servers")

const serverRef = z.string().trim().min(1).max(100).describe('Id do servidor (de get_environments_settings) ou "opex" para o Servidor do Opex')

const updateServerInput = z.object({
    server: serverRef.optional().describe('Servidor a alterar (padrão: "opex")'),
    name: serverNameSchema.optional(),
    host: serverHostSchema.optional(),
    port: serverPortSchema.optional(),
    username: serverUserSchema.optional(),
    ...environmentsSettingsSchema.partial().shape,
    authKind: z.enum(SERVER_AUTH_KINDS).optional().describe("key = chave privada; password = senha"),
    password: z.string().min(1).max(1000).optional().describe("Senha SSH (gravada cifrada)"),
    privateKey: z.string().min(1).max(32_000).optional().describe("Chave PRIVADA SSH inteira (gravada cifrada)"),
    passphrase: z.string().min(1).max(1000).optional().describe("Passphrase da chave privada (gravada cifrada)"),
})
type UpdateServerInput = z.infer<typeof updateServerInput>

async function resolveServer(ref: string) {
    const servers = await serversModule()
    const value = ref.trim()
    if (value.toLowerCase() === "opex") return servers.getServer(String((await servers.loadOpexServerDoc())._id))
    const list = await servers.listServers()
    const found = list.find((item) => item.id === value) ?? list.find((item) => item.name.toLowerCase() === value.toLowerCase())
    if (!found) throw new Error(`Servidor "${value}" não encontrado (use o id de get_environments_settings ou "opex")`)
    return found
}

/** Resumo da confirmação: os campos públicos com o valor e os segredos só como "nova" (a chave com o tipo e a impressão digital). */
function serverPatchSummary(input: UpdateServerInput): string {
    const parts: string[] = []
    for (const [key, value] of Object.entries(input)) {
        if (key === "server" || value === undefined || (SERVER_PATCH_SECRETS as readonly string[]).includes(key)) continue
        parts.push(`${key}: ${String(value)}`)
    }
    if (input.password) parts.push("senha nova")
    if (input.privateKey) {
        const check = classifyPrivateKey(input.privateKey)
        const print = check.ok && check.publicBlob ? ` ${fingerprintOf(check.publicBlob)}` : ""
        parts.push(check.ok ? `chave privada nova (${check.type ?? "chave"}${print})` : "chave privada nova")
    }
    if (input.passphrase) parts.push("passphrase nova")
    return `Salvar o servidor ${input.server && input.server !== "opex" ? input.server : "do Opex"} (${parts.join(", ") || "sem mudanças"})`
}
const builderModule = () => import("@/features/environments/server/builder")

/** Servidor do ambiente pelo id, nome ou "opex" (OPE-242): `null` = o Servidor do Opex; ausente = não muda. */
const serverOption = z.string().trim().min(1).max(100).describe('Servidor do ambiente: id, nome (get_environments_settings) ou "opex" (o Servidor do Opex). Num servidor remoto, o build e a execução ficam nele.')
async function serverIdOf(ref: string | undefined): Promise<string | null | undefined> {
    if (ref === undefined) return undefined
    const doc = await (await serversModule()).resolveServerRef(ref)
    return doc.kind === "opex" ? null : String(doc._id)
}
const codeDelivery = z.enum(CODE_DELIVERIES).describe("Só origem central num servidor remoto: transfer = o Opex envia o código da ref (padrão); clone = o servidor clona do GitHub com a credencial do Opex (precisa do token em Integrações › GitHub)")
const originCleanup = z
    .enum(ORIGIN_CLEANUPS)
    .describe("Só quando o ambiente troca de servidor: keep = os volumes e a pasta ficam no servidor de origem; delete = são apagados lá depois de o deploy no destino concluir. PERGUNTE AO DONO antes de escolher; não há padrão.")
/** Origem confirmada pelo dono (OPE-242, F3): vai junto com `originCleanup`; o deploy só aceita se a origem ainda for ela. */
const originServer = z.string().trim().min(1).max(100).describe('Servidor de origem que o dono confirmou (id, nome ou "opex"; o `servidor` de get_environment antes da troca, ou o de onde está no ar). Obrigatório com originCleanup: se o ambiente mudar de lugar antes, a escolha é recusada e você pergunta de novo.')
const originText = (choice: string | undefined, from?: string) => (choice === "delete" ? ` e apagar os volumes e a pasta no servidor de origem${from ? ` (${from})` : ""}` : choice === "keep" ? ` (volumes e pasta mantidos na origem${from ? `, ${from}` : ""})` : "")

/** A confirmação da origem para a ação: a escolha com a origem e o destino que o dono viu (o servidor confere). */
async function originConfirmationOf(input: { originCleanup?: OriginCleanup; originServer?: string }, destServerId: string | null | undefined, envServerId: string | null): Promise<Record<string, unknown>> {
    if (!input.originCleanup) return {}
    if (!input.originServer) throw new DomainError(422, "Informe também originServer: o servidor de origem que o dono confirmou ao escolher o que fazer com os volumes e a pasta.", "ENVIRONMENT_ORIGIN_CHOICE_REQUIRED")
    return { originCleanup: input.originCleanup, expectedOriginServerId: (await serverIdOf(input.originServer)) ?? null, expectedServerId: destServerId === undefined ? envServerId : destServerId }
}

const BUILDER_TOOLS: Record<BuilderAction, { name: string; label: string; risk: "write" | "destructive"; description: string; summary: string }> = {
    create: { name: "create_environments_builder", label: "Criar builder", risk: "write", description: "Cria o builder do buildx do servidor com a configuração salva (quando já existe, só o levanta).", summary: "Criar o builder do servidor" },
    start: { name: "start_environments_builder", label: "Levantar builder", risk: "write", description: "Levanta o builder do buildx do servidor (o cache continua).", summary: "Levantar o builder do servidor" },
    stop: {
        name: "stop_environments_builder",
        label: "Derrubar builder",
        risk: "destructive",
        description: "Derruba o builder do buildx do servidor (o cache continua). Com um build em andamento, falha com BUILDER_BUILD_RUNNING: só envie force=true depois de avisar o dono de que o build em curso falha.",
        summary: "Derrubar o builder do servidor",
    },
    recreate: {
        name: "recreate_environments_builder",
        label: "Recriar builder",
        risk: "destructive",
        description: "Recria o builder do servidor com --keep-state (o cache é mantido) e os limites salvos. Com um build em andamento, a recriação fica pendente e roda quando ele terminar.",
        summary: "Recriar o builder do servidor (--keep-state)",
    },
    delete: {
        name: "delete_environments_builder",
        label: "Apagar builder",
        risk: "destructive",
        description: "Apaga o builder do servidor E TODO O CACHE de build. Com um build em andamento, exige force=true (o build em curso falha). A configuração continua salva (create_environments_builder cria de novo).",
        summary: "Apagar o builder do servidor e todo o cache",
    },
}

async function resolve(ref: string): Promise<IEnvironment> {
    return (await service()).resolveEnvironmentRef(ref)
}

const environment = z.string().trim().min(1).max(100).describe("Id ou slug do ambiente (de list_environments)")
const machine = z.enum(MACHINES).describe("server = Servidor; pc = PC (pelo Builder Machine)")
const envVars = z.array(envVarInputSchema).max(100).describe("Variáveis extras (gravadas cifradas; o valor nunca é lido de volta)")
const limits = environmentLimitsSchema.describe(
    'Limites de recursos (valem no próximo deploy): { mode: "shared", memoryGb, cpus, swapGb } = os mesmos para cada serviço, ou { mode: "service", services: [{ service, memoryGb, cpus, swapGb }] } = por serviço (serviço sem linha = sem limite). memoryGb em GiB (mín. 0,5), cpus com fração (mín. 0,1), swapGb = swap ALÉM da RAM (null = padrão do Docker, 0 = sem swap; exige memoryGb). null = sem limite. Substitui os limites salvos inteiros.',
)
const composeOverrides = composeOverridesSchema.describe(
    'Ajustes dos serviços do compose (valem no próximo deploy, pelo override): { services: [{ service, image, command, entrypoint, environment, labels, ports, volumes, restart, healthcheck, dependsOn }], yaml }. Em cada serviço, null num campo = o valor do compose; um valor substitui o do compose INTEIRO (listas e mapas). image (imagem pronta: o serviço deixa de buildar e de ir ao registry); command/entrypoint = lista de argumentos ([] = o padrão da imagem); environment/labels = [{ key, value }] (texto simples; labels com.docker.compose.* proibidos); ports = [{ target, published ("8080", "8000-8010" ou ""), protocol: tcp|udp, hostIp }]; volumes = [{ type: bind|volume|tmpfs, source, target, readOnly }]; restart = no|always|on-failure|unless-stopped; healthcheck = { mode: "disable" } ou { mode: "shell"|"exec", test: [...], interval, timeout, startPeriod, retries }; dependsOn = [{ service, condition: service_started|service_healthy|service_completed_successfully, restart }]. yaml = YAML avançado com o conteúdo do bloco services: (serviço: chaves; aceita !reset/!override; sem env_file, build, deploy, mem_limit, memswap_limit, cpus nem uma chave já ajustada no bloco guiado). Substitui os ajustes salvos inteiros.',
)
const LOG_LINES_DEFAULT = 200
const DEPLOY_LOG_LINES_DEFAULT = 80

/** Valores do formulário a partir do ambiente salvo (variáveis com valor vazio = mantém o salvo). */
function inputOf(env: IEnvironment): EnvironmentInput {
    return {
        name: env.name,
        slug: env.slug,
        source: env.source,
        env: env.env.map((item) => ({ key: item.key, value: "" })),
        ports: env.ports,
        healthUrl: env.healthUrl ?? "",
        buildOn: env.buildOn,
        runOn: env.runOn,
        limits: env.limits ?? null,
        composeOverrides: env.composeOverrides ?? null,
        ...(env.codeDelivery ? { codeDelivery: env.codeDelivery } : {}),
    }
}

const tool = <I>(def: Omit<Parameters<typeof defineTool<I>>[0], "group">) => defineTool<I>({ ...def, group: "environments" })

const createInput = z.object({
    name: z.string().trim().min(2).max(80),
    slug: slugSchema.optional().describe("Omitido: sugerido pelo nome"),
    kind: z.enum(["central", "managed"]).optional().describe("Origem: central (padrão; código do repositório de uma central) ou managed (compose gerenciado: o docker-compose.yml é escrito e versionado no Opex; exige `compose`)"),
    centralId: z.string().trim().min(1).optional().describe("Origem central: id da central de desenvolvimento (list_centrals), obrigatório"),
    compose: z.string().max(400_000).optional().describe("Origem managed: YAML completo do docker-compose.yml (obrigatório; vira a revisão v1). Os serviços usam `image:` (sem `build`)."),
    ref: refSchema.optional().describe("Só origem central: branch, tag ou commit (padrão main)"),
    composeFile: relativeFileSchema.optional().describe("Só origem central: arquivo do compose relativo ao repositório (padrão docker-compose.yml)"),
    services: z.array(serviceSchema).max(30).optional().describe("Serviços a subir (vazio = todos)"),
    projectName: projectNameSchema.optional().describe("Nome do projeto do compose (padrão: o slug)"),
    env: envVars.optional(),
    ports: z.array(z.number().int().min(1024).max(65535)).max(20).optional(),
    healthUrl: z.string().trim().max(300).optional().describe("URL de saúde esperada no fim do deploy"),
    buildOn: machine.optional().describe("Onde fazer o build (padrão server)"),
    runOn: machine.optional().describe("Onde executar (padrão server)"),
    limits: limits.optional(),
    composeOverrides: composeOverrides.optional(),
    server: serverOption.optional().describe('Servidor do ambiente (padrão: "opex"). Num servidor remoto, build e execução ficam nele.'),
    codeDelivery: codeDelivery.optional(),
})

const updateInput = z.object({
    environment,
    name: z.string().trim().min(2).max(80).optional(),
    slug: slugSchema.optional(),
    centralId: z.string().trim().min(1).optional().describe("Só origem central"),
    ref: refSchema.optional().describe("Só origem central: ref salva (\"Última de <ref>\")"),
    composeFile: relativeFileSchema.optional().describe("Só origem central"),
    services: z.array(serviceSchema).max(30).optional().describe("Só origem central ou compose gerenciado"),
    projectName: projectNameSchema.optional(),
    pullOnRedeploy: z.boolean().optional().describe("Só adotado com git: git pull no redeploy"),
    env: z
        .array(z.object({ key: envVarInputSchema.shape.key, value: z.string().max(10_000).optional() }))
        .max(100)
        .optional()
        .describe("Lista COMPLETA das variáveis (as ausentes são removidas); valor vazio ou omitido mantém o salvo"),
    ports: z.array(z.number().int().min(1024).max(65535)).max(20).optional(),
    healthUrl: z.string().trim().max(300).optional().describe("Vazio remove"),
    buildOn: machine.optional(),
    runOn: machine.optional(),
    limits: limits.optional(),
    composeOverrides: composeOverrides.nullable().optional().describe("Ajustes dos serviços (substitui os salvos; null = sem ajustes)"),
    server: serverOption.optional().describe("Troca o servidor: o próximo deploy move o ambiente (e exige originCleanup, perguntado ao dono). Adotado não troca."),
    codeDelivery: codeDelivery.optional(),
})
type UpdateInput = z.infer<typeof updateInput>

function sourcePatch(current: EnvironmentInput["source"], input: UpdateInput): EnvironmentInput["source"] {
    if (current.kind === "central") {
        return { ...current, centralId: input.centralId ?? current.centralId, ref: input.ref ?? current.ref, composeFile: input.composeFile ?? current.composeFile, services: input.services ?? current.services, projectName: input.projectName ?? current.projectName }
    }
    if (current.kind === "managed") {
        if (input.centralId || input.ref || input.composeFile || input.pullOnRedeploy !== undefined) throw new Error("Compose gerenciado: central, ref, arquivo do compose e git pull não se aplicam (o compose se edita na tela, botão Compose)")
        return { ...current, services: input.services ?? current.services, projectName: input.projectName ?? current.projectName }
    }
    if (input.centralId || input.ref || input.composeFile || input.services) throw new Error("Ambiente adotado: central, ref, arquivo do compose e serviços não se aplicam (a pasta é a do projeto adotado)")
    return { ...current, projectName: input.projectName ?? current.projectName, pullOnRedeploy: input.pullOnRedeploy ?? current.pullOnRedeploy }
}

const envKeys = (input: { env?: { key: string }[] }) => (input.env?.length ? ` (variáveis: ${input.env.map((item) => item.key).join(", ")})` : "")

export const environmentTools = [
    tool({
        name: "list_environments",
        label: "Listar ambientes",
        risk: "read",
        description:
            "Ambientes Docker Compose (página /ambientes) agrupados em Servidor e PC: estado (No ar, Parcial, Parado, Nunca implantado, Implantando), portas, serviços no ar, versão, onde foi o build e o último deploy (resultado, ref @ commit). Informa também se o PC está alcançável e quantos projetos não gerenciados existem. Consulta os dois Dockers: chame uma vez e reaproveite.",
        input: z.object({}),
        execute: async () => {
            return environmentsListView(await (await service()).listEnvironments())
        },
    }),
    tool({
        name: "get_environment",
        label: "Ver ambiente",
        risk: "read",
        description: "Detalhe de um ambiente: origem (central/ref/compose/serviços ou pasta adotada), máquinas de build e execução, onde está no ar, nomes das variáveis (nunca os valores), URL de saúde, limites de RAM/CPU/swap (salvos, aplicados no host e se diferem: os salvos valem no próximo deploy), ajustes dos serviços do compose (salvos, implantados e se diferem), serviços com CPU/RAM/versão/limites e o último deploy.",
        input: z.object({ environment }),
        execute: async (input) => {
            const env = await resolve(input.environment)
            return environmentDetailView(await (await service()).getEnvironment(String(env._id)))
        },
    }),
    tool({
        name: "create_environment",
        label: "Criar ambiente",
        risk: "write",
        description:
            "Cria um ambiente com origem numa central de desenvolvimento (`kind: central`, padrão) ou com o compose gerenciado (`kind: managed`: o YAML em `compose` vira a revisão v1; para serviços de terceiros sem repositório, com `image:`). Para projetos já em execução use adopt_project. Não implanta: depois use deploy_environment. Build e execução em máquinas diferentes usam o registry local.",
        input: createInput,
        summarize: (input) => `Criar o ambiente ${input.name}${input.kind === "managed" ? " (compose gerenciado v1)" : ""}${envKeys(input)}`,
        redact: (input) => redactEnvValues(input),
        execute: async (input, context) => {
            const slug = input.slug ?? slugify(input.name)
            const managed = input.kind === "managed"
            if (managed && (input.centralId || input.ref || input.composeFile)) throw new Error("Compose gerenciado: central, ref e arquivo do compose não se aplicam")
            if (managed && !input.compose?.trim()) throw new Error("Compose gerenciado exige o `compose` (YAML do docker-compose.yml)")
            if (!managed && !input.centralId) throw new Error("Origem central exige o `centralId` (list_centrals)")
            if (!managed && input.compose) throw new Error("`compose` só vale para `kind: managed`")
            const parsed = environmentInputSchema.parse({
                name: input.name,
                slug,
                source: managed
                    ? { kind: "managed", projectName: input.projectName ?? slug, services: input.services ?? [], composeVersion: 1 }
                    : { kind: "central", centralId: input.centralId, ref: input.ref ?? "main", composeFile: input.composeFile ?? "docker-compose.yml", services: input.services ?? [], projectName: input.projectName ?? slug },
                ...(managed ? { compose: input.compose } : {}),
                env: input.env ?? [],
                ports: input.ports ?? [],
                healthUrl: input.healthUrl ?? "",
                buildOn: input.buildOn ?? "server",
                runOn: input.runOn ?? "server",
                limits: input.limits ?? null,
                // Sem ambiente salvo, `[valor oculto]` não tem o que manter: recusa com o que fazer (OPE-211).
                composeOverrides: restoreHiddenOverrides(input.composeOverrides ?? null, null),
                serverId: (await serverIdOf(input.server)) ?? null,
                ...(input.codeDelivery ? { codeDelivery: input.codeDelivery } : {}),
            })
            const env = await (await service()).createEnvironment(parsed, context.actorId)
            return { id: String(env._id), slug: env.slug, nome: env.name, criado: true, ...(managed ? { compose: "v1" } : {}), proximoPasso: "Implante com deploy_environment quando o usuário pedir." }
        },
    }),
    tool({
        name: "update_environment",
        label: "Editar ambiente",
        risk: "write",
        confirmByDefault: true,
        description:
            "Edita um ambiente: só os campos enviados mudam. `env` é a lista completa das variáveis (as ausentes saem; valor vazio mantém o salvo). `limits` substitui os limites de RAM/CPU/swap. `composeOverrides` substitui os ajustes dos serviços do compose (imagem, command, environment, portas, volumes...); reenviando a `configuracao` do get_environment, `[valor oculto]` mantém o valor salvo (no YAML avançado, só se ele vier sem mudança). Trocar slug ou projeto exige o ambiente derrubado. A nova configuração vale no próximo deploy (Reiniciar não aplica limites).",
        input: updateInput,
        summarize: (input) => {
            const fields = Object.keys(input).filter((key) => key !== "environment" && key !== "env")
            return `Editar o ambiente ${input.environment}${fields.length ? ` (${fields.join(", ")})` : ""}${envKeys(input)}`
        },
        redact: (input) => redactEnvValues(input),
        execute: async (input, context) => {
            const saved = await resolve(input.environment)
            const current = inputOf(saved)
            const serverId = await serverIdOf(input.server)
            const next = environmentInputSchema.parse({
                ...mergeEnvironmentPatch(current, { name: input.name, slug: input.slug, source: sourcePatch(current.source, input), env: input.env, ports: input.ports, healthUrl: input.healthUrl, buildOn: input.buildOn, runOn: input.runOn, limits: input.limits, composeOverrides: input.composeOverrides }),
                ...(serverId !== undefined ? { serverId } : {}),
                ...(input.codeDelivery ? { codeDelivery: input.codeDelivery } : {}),
            })
            const env = await (await service()).updateEnvironment(String(saved._id), next, context.actorId)
            return { id: String(env._id), slug: env.slug, atualizado: true, variaveis: env.env.map((item) => item.key), limites: environmentLimitsText(environmentLimitsOf(env.limits)), ajustesDosServicos: composeOverridesText(env.composeOverrides) || "sem ajustes" }
        },
    }),
    tool({
        name: "delete_environment",
        label: "Apagar ambiente",
        risk: "destructive",
        description: "Apaga o ambiente: derruba onde estiver (com `removeVolumes`, apaga também os volumes e os dados), remove a pasta gerada e o histórico de deploys.",
        input: z.object({ environment, removeVolumes: z.boolean().optional().describe("Apagar também os volumes (padrão false)") }),
        summarize: (input) => `Apagar o ambiente ${input.environment}${input.removeVolumes ? " e os volumes (dados)" : " (mantendo os volumes)"}`,
        execute: async (input, context) => {
            const env = await resolve(input.environment)
            await (await deploys()).deleteEnvironment(String(env._id), { volumes: Boolean(input.removeVolumes) }, context.actorId)
            return { apagado: true, slug: env.slug, volumesApagados: Boolean(input.removeVolumes) }
        },
    }),
    tool({
        name: "deploy_environment",
        label: "Deploy/Redeploy",
        risk: "destructive",
        description:
            "Implanta (ou reimplanta) o ambiente em segundo plano. Sem `ref`, usa a ref salva da central (\"Última de <ref>\"); com `ref`, outra branch, tag ou commit (só origem central; adotado refaz o build da pasta; compose gerenciado implanta a revisão vigente do compose). Com o servidor trocado (trocaDeServidorPendente em get_environment), o deploy move o ambiente e exige `originCleanup`: pergunte ao dono se os volumes e a pasta ficam no servidor de origem ou são apagados lá. Volta na hora com o deployId: o resultado chega sozinho nesta conversa quando terminar — não fique consultando; use get_environment_deploy só se o usuário pedir o andamento.",
        input: z.object({ environment, ref: refSchema.optional().describe("Outra ref (omitido = a ref salva)"), originCleanup: originCleanup.optional(), originServer: originServer.optional(), server: serverOption.optional().describe("Com originCleanup: o servidor de destino que o dono confirmou (o salvo no ambiente)") }),
        summarize: (input) => `${input.ref ? `Implantar ${input.ref} no` : "Redeploy do"} ambiente ${input.environment}${input.server ? ` em ${input.server}` : ""}${originText(input.originCleanup, input.originServer)}`,
        execute: async (input, context) => {
            const env = await resolve(input.environment)
            if (input.ref && env.source.kind !== "central") throw new Error("Só a origem central aceita outra ref: o adotado refaz o build da pasta do projeto (com git pull, se ligado) e o compose gerenciado implanta a revisão vigente. Chame sem `ref`.")
            const { runEnvironmentAction } = await deploys()
            const { runEnvHost } = await settingsModule()
            const confirmation = await originConfirmationOf(input, await serverIdOf(input.server), env.serverId ?? null)
            const result = await runEnvironmentAction(String(env._id), { action: "deploy", ref: input.ref ?? "", ...confirmation }, context.actorId, runEnvHost, { notifyOpexSessionId: contextSessionId(context) })
            const ref = input.ref ?? (env.source.kind === "central" ? env.source.ref : null)
            return { deployId: result.deployId, status: "running", ref, nota: "Deploy em andamento: o resultado chega automaticamente nesta conversa quando terminar." }
        },
    }),
    tool({
        name: "move_environment",
        label: "Mover ambiente",
        risk: "destructive",
        description:
            "Troca as máquinas de build e execução e/ou o servidor (`server`) e reimplanta no destino (segundo plano; o resultado chega sozinho nesta conversa). ANTES de chamar, avise o usuário: os volumes não migram (os dados do destino começam vazios) e, com portas, o ambiente fica fora do ar durante o deploy. Trocando de servidor, PERGUNTE ao dono se os volumes e a pasta ficam no servidor de origem (originCleanup: keep) ou são apagados lá depois do deploy (delete): é obrigatório. Num servidor remoto, build e execução ficam no servidor. Adotado do PC fica no PC; adotado não troca de servidor.",
        input: z.object({ environment, buildOn: machine, runOn: machine, server: serverOption.optional().describe("Servidor de destino (omitido = o mesmo)"), codeDelivery: codeDelivery.optional(), originCleanup: originCleanup.optional(), originServer: originServer.optional() }),
        summarize: (input) => `Mover o ambiente ${input.environment}${input.server ? ` para o servidor ${input.server}` : ""}: build no ${MACHINE_LABELS[input.buildOn].toLowerCase()}, execução no ${MACHINE_LABELS[input.runOn].toLowerCase()}${originText(input.originCleanup, input.originServer)}`,
        execute: async (input, context) => {
            const env = await resolve(input.environment)
            const { runEnvironmentAction } = await deploys()
            const { runEnvHost } = await settingsModule()
            const serverId = await serverIdOf(input.server)
            const action = { action: "move" as const, buildOn: input.buildOn, runOn: input.runOn, ...(serverId !== undefined ? { serverId } : {}), ...(input.codeDelivery ? { codeDelivery: input.codeDelivery } : {}), ...(await originConfirmationOf(input, serverId, env.serverId ?? null)) }
            const result = await runEnvironmentAction(String(env._id), action, context.actorId, runEnvHost, { notifyOpexSessionId: contextSessionId(context) })
            const change = serverId !== undefined && (serverId ?? null) !== (env.deployedOn ? (env.deployedOn.serverId ?? null) : (env.serverId ?? null))
            return { deployId: result.deployId, status: "running", aviso: moveWarning(env, input.runOn, { change }), ...(change ? { dadosDaOrigem: input.originCleanup === "delete" ? "apagados depois do deploy" : "mantidos" } : {}), nota: "Mudança em andamento: o resultado chega automaticamente nesta conversa quando terminar." }
        },
    }),
    ...(["up", "down", "restart"] as const).map((action) => {
        const meta = {
            up: { name: "start_environment", label: "Levantar", verb: "Levantar", risk: "write" as const, confirm: false, description: "Levanta (docker compose up -d) o ambiente onde ele está implantado, sem build." },
            down: { name: "stop_environment", label: "Derrubar", verb: "Derrubar", risk: "destructive" as const, confirm: false, description: "Derruba (docker compose down) o ambiente, mantendo os volumes. Ele fica fora do ar até levantar ou implantar de novo." },
            restart: { name: "restart_environment", label: "Reiniciar", verb: "Reiniciar", risk: "write" as const, confirm: true, description: "Reinicia os containers do ambiente (fica fora do ar alguns segundos)." },
        }[action]
        return tool({
            name: meta.name,
            label: meta.label,
            risk: meta.risk,
            ...(meta.confirm ? { confirmByDefault: true } : {}),
            description: meta.description,
            input: z.object({ environment }),
            summarize: (input) => `${meta.verb} o ambiente ${input.environment}`,
            execute: async (input, context) => {
                const env = await resolve(input.environment)
                await (await deploys()).runEnvironmentAction(String(env._id), { action }, context.actorId)
                return { ok: true, acao: meta.label, slug: env.slug }
            },
        })
    }),
    tool({
        name: "get_environment_logs",
        label: "Logs do ambiente",
        risk: "read",
        description: `Últimas linhas dos logs dos containers do ambiente (como o botão Logs da tela; até ${LOG_LINES_DEFAULT}).`,
        input: z.object({ environment, lines: z.number().int().min(1).max(LOG_LINES_DEFAULT).optional().describe(`Quantas linhas do fim (padrão ${LOG_LINES_DEFAULT})`) }),
        execute: async (input, context) => {
            const env = await resolve(input.environment)
            const result = await (await deploys()).runEnvironmentAction(String(env._id), { action: "logs" }, context.actorId)
            const tail = tailLines(stripAnsi(result.output ?? ""), input.lines ?? LOG_LINES_DEFAULT)
            return { slug: env.slug, linhas: tail.text || "(sem saída)", ...(tail.truncated ? { nota: `Mostrando as últimas ${input.lines ?? LOG_LINES_DEFAULT} linhas.` } : {}) }
        },
    }),
    tool({
        name: "list_environment_deploys",
        label: "Histórico de deploys",
        risk: "read",
        description: "Os 30 últimos deploys do ambiente: tipo (Deploy/Mover), resultado, duração, build → execução, ref @ commit, versão, build reaproveitado, recuperado após reinício e o erro resumido.",
        input: z.object({ environment }),
        execute: async (input) => {
            const env = await resolve(input.environment)
            return { slug: env.slug, deploys: (await (await service()).listDeploys(String(env._id))).map(deployView) }
        },
    }),
    tool({
        name: "get_environment_deploy",
        label: "Log do deploy",
        risk: "read",
        description: "Resumo e o fim do log de um deploy (pelo deployId de deploy_environment, move_environment ou list_environment_deploys), inclusive em andamento.",
        input: z.object({ deployId: z.string().trim().min(1).max(40), tailLines: z.number().int().min(1).max(400).optional().describe(`Linhas do fim do log (padrão ${DEPLOY_LOG_LINES_DEFAULT})`) }),
        execute: async (input) => {
            const deploy = await (await service()).getDeploy(input.deployId)
            const lines = input.tailLines ?? DEPLOY_LOG_LINES_DEFAULT
            const tail = tailLines(stripAnsi(deploy.log), lines)
            return { ...deployView(deploy), ambienteId: deploy.environmentId, log: tail.text || "(sem log)", ...(tail.truncated ? { nota: `Mostrando as últimas ${lines} de ${tail.totalLines} linhas.` } : {}) }
        },
    }),
    tool({
        name: "list_unmanaged_projects",
        label: "Não gerenciados",
        risk: "read",
        description: "Projetos do Docker Compose em execução no Servidor e no PC que ainda não são ambientes (descobertos pelos labels do compose), com pasta, arquivos, se há git e containers no ar. Adote com adopt_project.",
        input: z.object({}),
        execute: async () => {
            const list = await (await service()).listEnvironments()
            return { projetos: list.unmanaged, pcDisponivel: list.pcAvailable, ...(list.pcReason ? { motivoPcIndisponivel: list.pcReason } : {}) }
        },
    }),
    tool({
        name: "adopt_project",
        label: "Adotar projeto",
        risk: "write",
        confirmByDefault: true,
        description: "Passa a gerenciar um projeto do compose já em execução (de list_unmanaged_projects) como ambiente. Sem git, o redeploy só refaz o build; adotado do PC fica no PC.",
        input: z.object({ machine, projectName: projectNameSchema, name: z.string().trim().min(2).max(80), slug: slugSchema.optional().describe("Omitido: sugerido pelo nome"), server: serverOption.optional().describe('Servidor onde o projeto roda (serverId de list_unmanaged_projects; padrão "opex")') }),
        summarize: (input) => `Adotar o projeto ${input.projectName} (${MACHINE_LABELS[input.machine]}${input.server ? `, servidor ${input.server}` : ""}) como o ambiente ${input.name}`,
        execute: async (input, context) => {
            const { server, ...rest } = input
            const parsed = adoptInputSchema.parse({ ...rest, slug: input.slug ?? slugify(input.name), serverId: (await serverIdOf(server)) ?? null })
            const env = await (await service()).adoptProject(parsed, context.actorId)
            return { id: String(env._id), slug: env.slug, nome: env.name, adotado: true }
        },
    }),
    tool({
        name: "get_environments_settings",
        label: "Servidores dos ambientes",
        risk: "read",
        description:
            "Servidores dos ambientes (OPE-241): nome, host, porta, usuário, tipo de credencial (sem segredos: só se há senha/passphrase e a impressão digital da chave), identidade confiada, prontidão e o motivo, último teste de conexão, configurações (pasta base, porta do registry, tags mantidas, endereço dos links) e os ambientes de cada um. Com `server`, só aquele servidor e o estado do registry. Segredos nunca são revelados por aqui (só pela tela).",
        input: z.object({ server: serverRef.optional() }),
        execute: async (input) => {
            const servers = await serversModule()
            if (!input.server) return { servidores: (await servers.listServers()).map(serverView) }
            const server = await resolveServer(input.server)
            const registry = server.isDefault
                ? await (await import("@/features/environments/server/registry")).getRegistryStatus().catch((error: unknown) => ({ erro: error instanceof Error ? error.message : String(error) }))
                : null
            return { servidor: serverView(server), ...(registry ? { registry } : {}) }
        },
    }),
    tool({
        name: "update_environments_settings",
        label: "Salvar servidor",
        risk: "destructive",
        description:
            'Altera um servidor dos ambientes (padrão: o Servidor do Opex, server="opex"): só os campos enviados mudam. Dados: name, host, port, username e as configurações (baseDir relativa ao $HOME, registryPort, keepTags, portLinkHost). Credenciais (gravadas cifradas; ausente = mantém a salva): authKind (key|password; trocar exige a credencial nova e apaga a anterior), privateKey (a chave PRIVADA inteira, OpenSSH ou PEM; nunca a .pub), passphrase (só de chave protegida por senha) e password. Mudar host ou porta limpa a identidade confiada: o dono confia de novo em Ambientes › Servidores › Testar conexão.',
        input: updateServerInput,
        summarize: (input) => serverPatchSummary(input),
        redact: (input) => redactServerSecrets(input),
        execute: async (input, context) => {
            const servers = await serversModule()
            const { server: ref, ...patch } = input
            const current = await resolveServer(ref ?? "opex")
            // A gravação vale só sobre a versão lida aqui (outra gravação no meio dá 409, sem gravar).
            const next = environmentServerInputSchema.parse({ ...mergeServerPatch(current, patch), expectedUpdatedAt: current.updatedAt })
            const saved = await servers.updateServer(current.id, next, context.actorId)
            const identityCleared = Boolean(current.hostFingerprint && !saved.hostFingerprint)
            return { servidor: serverView(saved), ...(identityCleared ? { nota: "O host ou a porta mudou e a identidade confiada foi limpa: peça ao dono para confiar de novo em Ambientes › Servidores › Testar conexão." } : {}) }
        },
    }),
    tool({
        name: "clean_environments_registry",
        label: "Limpar registry",
        risk: "write",
        confirmByDefault: true,
        description: "Limpa o registry local: mantém as N últimas tags de cada ambiente (configuração) e roda o garbage-collect. Roda em segundo plano; o resultado chega sozinho nesta conversa.",
        input: z.object({}),
        summarize: () => "Limpar o registry dos ambientes (tags antigas + garbage-collect)",
        execute: async (_input, context) => {
            const [{ runRegistryCleanup }, { notifyOpexRegistryCleanup }, { envLog }] = await Promise.all([import("@/features/environments/server/registry"), import("@/features/environments/server/opex-notice"), settingsModule()])
            const sessionId = contextSessionId(context)
            void runRegistryCleanup()
                .then((message) => (sessionId ? notifyOpexRegistryCleanup(sessionId, { ok: true, message }) : undefined))
                .catch((error: unknown) => (sessionId ? notifyOpexRegistryCleanup(sessionId, { ok: false, error: error instanceof Error ? error.message : String(error) }) : undefined))
                .catch((error: unknown) => envLog.warn({ err: error instanceof Error ? error.message : error }, "[environments] Falha ao avisar o Agente Opex da limpeza do registry"))
            return { status: "running", nota: sessionId ? "Limpeza em andamento: o resultado chega automaticamente nesta conversa." : "Limpeza em andamento em segundo plano." }
        },
    }),
    tool({
        name: "get_environments_builder",
        label: "Builder do servidor",
        risk: "read",
        description:
            "Builder do buildx do servidor (linha Builder do servidor em /ambientes): estado (No ar, Parado, Não existe), se é o builder padrão do host, limites aplicados e salvos (RAM, swap além da RAM, CPUs), uso de CPU/RAM, build em andamento, recriação pendente e avisos. Sem configuração, mostra o builder atual do host e a sugestão para gerenciá-lo.",
        input: z.object({ server: serverOption.optional().describe('Servidor do builder (padrão: "opex"; cada servidor tem o seu)') }),
        execute: async (input) => {
            const { runEnvHost } = await settingsModule()
            return builderView(await (await builderModule()).getBuilderStatus(runEnvHost, (await serverIdOf(input.server)) ?? null))
        },
    }),
    tool({
        name: "configure_environments_builder",
        label: "Configurar builder",
        risk: "write",
        confirmByDefault: true,
        description:
            "Salva a configuração do builder do servidor (só os campos enviados mudam; sem configuração, parte do builder atual do host). Limite null = sem limite; swapGb é o swap além da RAM (null = padrão do Docker, 0 = sem swap). Limites diferentes recriam o builder com --keep-state (cache mantido); com um build em andamento, entram na hora por docker update e a recriação espera o build.",
        input: z.object({
            name: environmentsBuilderSchema.shape.name.optional(),
            memoryGb: environmentsBuilderSchema.shape.memoryGb.optional().describe("RAM máxima em GiB (null = sem limite)"),
            cpus: environmentsBuilderSchema.shape.cpus.optional().describe("CPUs (fração permitida; null = sem limite)"),
            swapGb: environmentsBuilderSchema.shape.swapGb.optional().describe("Swap além da RAM em GiB (null = padrão do Docker; 0 = sem swap)"),
            useAsDefault: z.boolean().optional().describe("Builder atual do host (--use): as prévias das mesas também o usam"),
            allowNetworkHost: z.boolean().optional().describe("--allow-insecure-entitlement=network.host no BuildKit"),
            server: serverOption.optional().describe('Servidor do builder (padrão: "opex")'),
        }),
        summarize: (input) => `Configurar o builder do servidor${input.server ? ` ${input.server}` : ""} (${Object.entries(input).filter(([key]) => key !== "server").map(([key, value]) => `${key}: ${String(value)}`).join(", ") || "sem mudanças"})`,
        execute: async (input, context) => {
            const { getBuilderStatus, saveBuilderConfig } = await builderModule()
            const { runEnvHost } = await settingsModule()
            const { server, ...patch } = input
            const serverId = (await serverIdOf(server)) ?? null
            const current = await getBuilderStatus(runEnvHost, serverId)
            const result = await saveBuilderConfig(environmentsBuilderSchema.parse(mergeBuilderPatch(current.config ?? current.suggested, patch)), context.actorId, runEnvHost, serverId)
            return { mensagem: result.message, builder: builderView(result.builder) }
        },
    }),
    ...(Object.keys(BUILDER_TOOLS) as BuilderAction[]).map((action) => {
        const meta = BUILDER_TOOLS[action]
        const forceable = action === "stop" || action === "delete"
        return tool({
            name: meta.name,
            label: meta.label,
            risk: meta.risk,
            description: meta.description,
            input: forceable
                ? z.object({ force: z.boolean().optional().describe("Confirmar mesmo com um build em andamento (ele falha)"), server: serverOption.optional().describe('Servidor do builder (padrão: "opex")') })
                : z.object({ server: serverOption.optional().describe('Servidor do builder (padrão: "opex")') }),
            summarize: (input: { force?: boolean; server?: string }) => `${meta.summary}${input.server ? ` (${input.server})` : ""}${input.force ? " (com um build em andamento, que falha)" : ""}`,
            execute: async (input: { force?: boolean; server?: string }, context) => {
                const { runEnvHost } = await settingsModule()
                const result = await (await builderModule()).runBuilderAction({ action, confirm: action === "delete", force: input.force ?? false }, context.actorId, runEnvHost, (await serverIdOf(input.server)) ?? null)
                return { mensagem: result.message, builder: builderView(result.builder) }
            },
        })
    }),
    tool({
        name: "run_server_command",
        label: "Comando no servidor",
        risk: "destructive",
        confirmByDefault: true,
        description:
            'Roda um comando de shell (bash) num servidor dos ambientes pelo executor SSH do Opex (OPE-242): o agente nunca recebe a senha nem a chave. Use para operar num servidor remoto (ex.: conferir o Docker, um backup, a versão do banco). `server` = id, nome ou "opex". A saída vem sem cores, cortada no fim e com a senha e a passphrase do servidor ocultas. Prefira as ferramentas de ambientes quando elas resolvem; comandos destrutivos só com o pedido do dono.',
        input: z.object({
            server: serverOption,
            command: z.string().trim().min(1).max(20_000).describe("Comando bash (roda no $HOME do usuário SSH do servidor)"),
            timeoutSeconds: z.number().int().min(1).max(600).optional().describe("Prazo em segundos (padrão 120, máx. 600)"),
        }),
        summarize: (input) => `Rodar no servidor ${input.server}: ${input.command.length > 200 ? `${input.command.slice(0, 200)}…` : input.command}`,
        execute: async (input, context) => (await serversModule()).runServerCommand(input.server, input.command, input.timeoutSeconds ?? 120, context.actorId),
    }),
]
