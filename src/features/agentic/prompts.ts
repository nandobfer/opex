import type { CiFailure } from "./ci"
import { PLUGIN_BASE_BRANCH } from "./plugin-flow"
import type { AgentRole } from "./constants"
import { backupExistsCommand, shellQuote } from "./preview-backup"
import { extractModelJson } from "@/lib/ai/model-json"
import { previewMarkerEnv } from "@/lib/preview-marker"
import type { CentralConfig } from "./schemas"

/**
 * Mensagens enviadas à sessão do OpenCode em cada etapa da mesa (módulo puro). Cada turno traz só o
 * que mudou; os dados da mesa (tarefa, plano vigente, versões, forks e anexos) NÃO dependem do histórico
 * da sessão: o turno leva o cabeçalho "Mesa do Opex" e o agente consulta o MCP `opex_mesa` (OPE-178,
 * `workbench-context.ts`) — ou recebe o pacote completo no prompt quando o MCP não está disponível.
 */

export interface WorkbenchContext {
    code: string
    title: string
    projectName: string
    repo: string | null
    sessionDirectory: string
    worktreePath: string
    branch: string
    composeProject: string
}

/** Caminhos do backup do MongoDB da prévia usados nos prompts (OPE-54). */
export interface PreviewBackupPaths {
    dir: string
    path: string
}

/** Texto sem acento, minúsculo, só `[a-z0-9-]`. */
export function slugify(value: string, max = 40): string {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, max)
        .replace(/-+$/g, "")
}

/** `{code}`, `{title}` e `{slug}` do padrão → valores da tarefa. */
export function renderPattern(pattern: string, task: { code: string; title: string }): string {
    return pattern.replaceAll("{code}", task.code).replaceAll("{title}", task.title).replaceAll("{slug}", slugify(task.title))
}

export function branchNameFor(config: CentralConfig, task: { code: string; title: string }): string {
    const raw = renderPattern(config.git.branchPattern, { code: task.code.toLowerCase(), title: task.title })
    return raw.replace(/[^A-Za-z0-9._/-]+/g, "-").replace(/-{2,}/g, "-").replace(/[-/.]+$/g, "")
}

export function worktreePathFor(config: CentralConfig, code: string): string {
    const root = config.worktreeRoot || `${config.sessionDirectory}/worktrees`
    return `${root}/${code.toLowerCase()}`
}

export function composeProjectFor(projectName: string, code: string): string {
    return slugify(`${projectName}-${code}`, 60) || slugify(code)
}

function extra(config: CentralConfig, role: AgentRole): string {
    const text = config.instructions[role].trim()
    return text ? `\n\n## Instruções adicionais da central\n${text}` : ""
}

/** Base das revisões do plano (OPE-178): a versão vigente vem da mesa, não do histórico da conversa. */
export const PLAN_BASE_RULE = "Parta da versão do plano indicada no cabeçalho \"Mesa do Opex\"; se ela não estiver no histórico desta conversa, leia-a com `opex_mesa_get_plan` (ou na seção \"Plano da mesa\" deste turno)."

const JSON_RULE = "Termine a resposta com um bloco ```json``` contendo SOMENTE o objeto pedido (sem comentários)."

export function planPrompt(config: CentralConfig, ctx: WorkbenchContext, taskMarkdown: string, additionalInfo: string | null = null): string {
    const info = (additionalInfo ?? "").trim()
    const parts = [
        `Você é o agente de PLANEJAMENTO de uma mesa de trabalho dO Opex para a tarefa ${ctx.code} do projeto ${ctx.projectName}.`,
        `O repositório está no diretório atual (${ctx.sessionDirectory}). Leia o código e as instruções do projeto (AGENTS.md, README, docs) antes de planejar.`,
        "NÃO altere arquivos, NÃO crie branches e NÃO execute comandos que modifiquem o repositório nesta etapa.",
        "Produza um plano de implementação em Markdown, em português do Brasil, com: entendimento da tarefa, abordagem, arquivos a criar/alterar, passos numerados, testes, riscos e dúvidas em aberto.",
        "Se algo essencial estiver ambíguo, pergunte (ferramenta de perguntas) antes de fechar o plano.",
        "Responda apenas com o plano (ele será exibido ao usuário e usado na implementação).",
        "",
        "---",
        taskMarkdown,
    ]
    if (info) parts.push("", "## Informações adicionais", info)
    return parts.join("\n") + extra(config, "planning")
}

export function revisePlanPrompt(config: CentralConfig, feedback: string): string {
    return [
        "O usuário pediu correções no plano. Revise o plano considerando o pedido abaixo e responda com o plano COMPLETO atualizado (não só as diferenças).",
        PLAN_BASE_RULE,
        "Continue sem alterar arquivos.",
        "",
        "## Pedido do usuário",
        feedback,
    ].join("\n") + extra(config, "planning")
}

export function previewCorrectionPrompt(config: CentralConfig, feedback: string): string {
    return [
        "O usuário testou a prévia da implementação e pediu correções. Volte ao PLANEJAMENTO: analise o pedido, o código atual do worktree e responda com o plano COMPLETO atualizado para corrigir.",
        PLAN_BASE_RULE,
        "Não altere arquivos nesta etapa — a implementação virá depois da aprovação do plano.",
        "",
        "## O que está errado / precisa mudar",
        feedback,
    ].join("\n") + extra(config, "planning")
}

export function prChangesPrompt(config: CentralConfig, prUrl: string, feedback: string): string {
    return [
        `Um comentário ou revisão do Pull Request (${prUrl}) pediu mudanças. Volte ao PLANEJAMENTO: analise os comentários abaixo e responda com o plano COMPLETO atualizado para atendê-los.`,
        PLAN_BASE_RULE,
        "Não altere arquivos nesta etapa.",
        "",
        "## Comentários do PR",
        feedback,
    ].join("\n") + extra(config, "planning")
}

export function reopenPrompt(config: CentralConfig, ctx: WorkbenchContext, feedback: string, lastPlan: string | null = null): string {
    const plan = (lastPlan ?? "").trim()
    return [
        `A mesa da tarefa ${ctx.code} (${ctx.title}) foi concluída (PR mergeado) e foi REABERTA pelo usuário. Volte ao PLANEJAMENTO no repositório principal (${ctx.sessionDirectory}).`,
        "Esta é uma sessão NOVA do OpenCode: o histórico da conversa anterior não está mais disponível. Use o plano anterior (quando houver, abaixo) e o trabalho já presente na branch de destino como contexto.",
        "Considere que o trabalho anterior já está na branch de destino. Responda com um plano COMPLETO para o que foi pedido abaixo, sem alterar arquivos.",
        "",
        "## Pedido do usuário",
        feedback,
        plan ? `\n## Plano anterior (última versão)\n${plan}` : "",
    ]
        .filter(Boolean)
        .join("\n") + extra(config, "planning")
}

/** Alvo de uma mesa Plugin no prompt (OPE-172). */
export interface PluginPromptTarget {
    pluginId: string | null
    scope: "owner" | "client"
    clientName?: string | null
    workDir: string
    /** Fontes da versão base exportadas para a pasta (resumo para o planejador). */
    baseFiles?: string[]
}

const PLUGIN_GUIDE = ".opex-sdk/GUIA.md"

/** Bloco do planejamento de uma tarefa Plugin: o que muda no fluxo e o contrato do SDK. */
export function pluginPlanningNotes(target: Omit<PluginPromptTarget, "workDir">): string {
    const scope = target.scope === "client" ? `plugin de CLIENTE (${target.clientName ?? "cliente da tarefa"}): SÓ interface no portal, sem código de servidor (rotas, crons, ferramentas e serviços são recusados); dados apenas pelas APIs do portal que o cliente já acessa` : "plugin do DONO: pode ter código de servidor (kernel Cordis: rotas em /api/p/{id}, crons, ferramentas do Agente Opex/MCP, eventos, chave-valor) e interface (slots dashboard.widgets, task.panel, menu e páginas /x/{id})"
    return [
        "",
        "## Tarefa do tipo Plugin (OPE-172)",
        `- É um ${scope}.`,
        target.pluginId ? `- Plugin existente a alterar: \`${target.pluginId}\`${target.baseFiles?.length ? ` (arquivos da versão estável: ${target.baseFiles.join(", ")})` : ""}.` : "- Plugin NOVO: o id é gerado a partir do título da tarefa.",
        "- NÃO há worktree do repositório, PR, build de imagem nem deploy: a implementação acontece numa pasta própria com o SDK do Opex, o Opex compila com Rolldown, publica a versão `preview` ao vivo, roda os testes do plugin (Vitest) e consolida como `stable`.",
        `- O contrato (manifesto plugin.json, slots, serviços, testes) está no guia ${PLUGIN_GUIDE}, exportado para a pasta na implementação. Planeje arquivos do plugin (plugin.json, client/, server/, testes *.test.ts(x)), nunca arquivos do repositório do app.`,
    ].join("\n")
}

/** Implementação de uma tarefa Plugin: pasta de trabalho exportada pelo Opex, sem worktree nem PR. */
export function pluginImplementPrompt(config: CentralConfig, ctx: WorkbenchContext, planVersion: number, target: PluginPromptTarget & { pluginId: string }, additionalInfo: string | null = null): string {
    const info = (additionalInfo ?? "").trim()
    const base = [
        `Você agora é o agente de IMPLEMENTAÇÃO de um PLUGIN do Opex. Implemente o plano aprovado (versão ${planVersion}). Leia o texto dessa versão pelas ferramentas da mesa (\`opex_mesa_get_plan\`) ou na seção "Plano da mesa" deste turno antes de editar qualquer arquivo; não dependa do histórico da conversa.`,
        "",
        "## 1. Pasta de trabalho (obrigatório antes de editar)",
        `- O Opex já exportou as fontes do plugin \`${target.pluginId}\` (${target.scope === "client" ? "escopo cliente: só interface" : "escopo dono"}) e o SDK para ${target.workDir} (repositório git local; o commit base é \`origin/${PLUGIN_BASE_BRANCH}\`).`,
        `- MOVA ESTA SESSÃO para ${target.workDir} com a ferramenta de mover sessão do OpenCode (session_move) e confirme o diretório atual.`,
        `- Leia ${PLUGIN_GUIDE} (contrato do SDK, manifesto, slots, serviços e testes) antes de escrever código.`,
        "- Rode `pnpm install` (ou `npm install`) na pasta para ter o Vitest e os tipos.",
        "",
        "## 2. Implementação",
        "- Edite SÓ os arquivos do plugin nesta pasta (plugin.json, client/, server/ e os testes). Não altere o repositório do app nem a pasta .opex-sdk/.",
        `- O id em plugin.json precisa ser \`${target.pluginId}\` e o escopo \`${target.scope}\`.`,
        "- Escreva testes Vitest do plugin (*.test.ts/*.test.tsx) e rode `npx tsc --noEmit` e `npx vitest run` na pasta até passarem.",
        "- Pode fazer commits locais na pasta. NÃO faça push e NÃO abra Pull Request: o Opex lê as fontes daqui, compila e publica a prévia sozinho.",
        "- Ao terminar, responda com um resumo do que foi feito, arquivos alterados e resultado dos testes.",
        PLUGIN_CHANGE_SUMMARY_REQUEST,
    ].join("\n")
    const withInfo = info ? `${base}\n\n## Informações adicionais\n${info}` : base
    void ctx
    return withInfo + extra(config, "implementation")
}


/** Pedido do descritivo da mudança (OPE-172): gravado na versão e mostrado em Versões. */
export const PLUGIN_CHANGE_SUMMARY_REQUEST = [
    "- Termine a resposta com um bloco ```json``` assim: `{\"changeSummary\": \"…\"}` — o que mudou no plugin em relação à versão anterior, para quem usa o plugin:",
    "  em português do Brasil, linguagem natural, de 1 a 4 frases, sem código, sem nomes de arquivos ou funções.",
].join("\n")

/** Descritivo da mudança do bloco final do agente (`{ changeSummary }`), ou `null`. */
export function pluginChangeSummaryFrom(text: string): string | null {
    const block = extractJsonBlock(text)
    if (!block || typeof block !== "object") return null
    const value = (block as { changeSummary?: unknown }).changeSummary
    return typeof value === "string" && value.trim() ? value.trim().slice(0, 2000) : null
}

/** Correção depois de uma falha de manifesto ou de compilação (Rolldown) da versão. */
export function pluginCompileFixPrompt(issues: readonly string[], workDir: string): string {
    return [
        "O Opex não conseguiu gerar a versão do plugin a partir da pasta de trabalho. Corrija os problemas abaixo e responda com um resumo:",
        ...issues.map((issue) => `- ${issue}`),
        "",
        `- Trabalhe em ${workDir}; rode \`npx tsc --noEmit\` e \`npx vitest run\` de novo. Sem push nem PR.`,
        PLUGIN_CHANGE_SUMMARY_REQUEST,
    ].join("\n")
}

/** Correção depois de falha nos testes do plugin (etapa "Testes do plugin"). */
export function pluginTestsFixPrompt(output: string, workDir: string): string {
    return [
        "Os testes do plugin (Vitest, rodados pelo Opex na pasta de trabalho) falharam antes da consolidação. Corrija o plugin (ou o teste, se ele estiver errado; sem testes, escreva-os) e responda com um resumo.",
        `- Pasta: ${workDir}. Rode \`npx vitest run\` até passar. Sem push nem PR.`,
        PLUGIN_CHANGE_SUMMARY_REQUEST,
        "",
        "## Saída dos testes (fim)",
        "```",
        output.slice(-6000),
        "```",
    ].join("\n")
}

export function implementPrompt(config: CentralConfig, ctx: WorkbenchContext, planVersion: number, additionalInfo: string | null = null): string {
    const setup = config.git.setupCommands.trim()
    const info = (additionalInfo ?? "").trim()
    const base =
        [
            `Você agora é o agente de IMPLEMENTAÇÃO. Implemente o plano aprovado (versão ${planVersion}). Leia o texto dessa versão pelas ferramentas da mesa (\`opex_mesa_get_plan\`) ou na seção "Plano da mesa" deste turno antes de editar qualquer arquivo; não dependa do histórico da conversa.`,
            "",
            "## 1. Worktree (obrigatório antes de editar qualquer arquivo)",
            `- Se o diretório ${ctx.worktreePath} já for um worktree deste repositório, reutilize-o (é uma nova rodada sobre o mesmo trabalho).`,
            `- Senão, a partir de ${ctx.sessionDirectory}: \`git fetch origin\` e \`git worktree add -b ${ctx.branch} ${ctx.worktreePath} origin/${config.git.baseBranch}\` (se a branch já existir, use \`git worktree add ${ctx.worktreePath} ${ctx.branch}\`).`,
            `- MOVA ESTA SESSÃO para ${ctx.worktreePath} com a ferramenta de mover sessão do OpenCode (session_move) e confirme o diretório atual antes de continuar.`,
            setup ? `- No worktree, rode os comandos de preparo:\n\`\`\`sh\n${setup}\n\`\`\`` : "",
            "",
            "## 2. Implementação",
            "- Siga o plano aprovado e as instruções do projeto (AGENTS.md etc.). Escreva/atualize os testes previstos e rode-os.",
            "- Pode fazer commits locais; NÃO faça push e NÃO abra Pull Request nesta etapa.",
            "- Ao terminar, responda com um resumo do que foi feito, arquivos alterados e resultado dos testes.",
        ]
            .filter(Boolean)
            .join("\n")
    const withInfo = info ? `${base}\n\n## Informações adicionais\n${info}` : base
    return withInfo + extra(config, "implementation")
}

/** Docker de outra máquina (Builder Machine): prefixo de todo comando docker e os arquivos do compose do build. */
export interface PreviewDocker {
    prefix: string
    files?: string[]
}

export interface PreviewBuildCommands {
    /** Comando de build exibido no log da aba Build. */
    command: string
    /** O que o app executa no host: entra no worktree e força a saída do BuildKit linha a linha. */
    run: string
    /** Logs dos containers da prévia (para o agente investigar uma falha). */
    logs: string
}

export { previewMarkerEnv } from "@/lib/preview-marker"

/**
 * Comandos do build da prévia Local. `docker.prefix` (Builder Machine) manda todo comando docker para
 * outra máquina (`DOCKER_CONTEXT=… BUILDX_BUILDER=…`) no lugar do builder da central; `docker.files`
 * são os arquivos do compose do build (o último é o override com as CAs do PC). `environment.composeServices`
 * limita o `up` aos serviços listados (e às dependências deles); vazio sobe o compose inteiro.
 */
export function previewBuildCommands(config: CentralConfig, ctx: WorkbenchContext, port: number, docker?: PreviewDocker): PreviewBuildCommands {
    const env = config.environment
    const composeFile = env.composeFile.trim()
    const files = docker?.files?.length ? docker.files : null
    const file = files ? files.map((item) => ` -f ${item}`).join("") : composeFile ? ` -f ${composeFile}` : ""
    const builder = docker ? "" : env.dockerBuilder.trim()
    const prefix = docker ? `${docker.prefix} ` : builder ? `BUILDX_BUILDER=${builder} ` : ""
    const services = env.composeServices.map((service) => ` ${service}`).join("")
    const command = `${prefix}${env.portEnvVar}=${port} docker compose -p ${ctx.composeProject}${file} up -d --build${services}`
    return {
        command,
        run: `cd ${shellQuote(ctx.worktreePath)} && BUILDKIT_PROGRESS=plain ${previewMarkerEnv(env.previewHost, port)} ${command}`,
        logs: `${docker ? `${docker.prefix} ` : ""}docker compose -p ${ctx.composeProject}${files ? file : ""} logs --tail 100`,
    }
}

/** Comando da prévia no GitHub Action rodado pelo app (o script publica a branch, espera o workflow e publica a imagem). */
export function remotePreviewCommands(ctx: WorkbenchContext, remote: { attempt: string; statePath: string }): Pick<PreviewBuildCommands, "command" | "run"> {
    const command = `npx tsx scripts/preview-github.ts ${shellQuote(remote.statePath)} ${shellQuote(remote.attempt)}`
    return { command, run: `cd ${shellQuote(ctx.worktreePath)} && ${command}` }
}

/** Passos do dump do MongoDB do projeto (o agente identifica o banco; o servidor confere o arquivo depois). */
function backupSteps(backup: PreviewBackupPaths): string[] {
    return [
        "## Backup do MongoDB",
        "- Faça um dump do banco MongoDB que o projeto usa, indicado pela configuração do repositório (compose/.env). NUNCA imprima nem registre a URI ou credenciais.",
        "- Se esse banco for o mesmo do Opex (por exemplo, quando o projeto é o próprio Opex), faça o dump dele normalmente: é o banco que a prévia usa. Não peça confirmação por isso.",
        `- Se o arquivo ${shellQuote(backup.path)} já existir e não estiver vazio, REUTILIZE-O — é o backup da primeira publicação desta mesa; NÃO sobrescreva.`,
        `- Senão, crie a pasta e gere o dump SÓ desse banco, como arquivo único:
\`\`\`sh
mkdir -p ${shellQuote(backup.dir)} && mongodump --uri="<URI do banco do projeto>" --archive=${shellQuote(backup.path)} --gzip
\`\`\`
  (se o \`mongodump\` só existir num container, rode-o no container com acesso ao MongoDB).`,
        `- Confirme que o arquivo existe e não está vazio: \`${backupExistsCommand(backup.path)}\`.`,
        "- Se não conseguir identificar o banco ou o dump falhar, responda com o bloco JSON de falha abaixo.",
    ]
}

/**
 * Turno de preparo da prévia, antes de o app rodar o comando do build. Local: só o dump do MongoDB
 * (com o backup ligado na central). GitHub Action: o commit de tudo (o script publica a branch) e o
 * dump, se exigido. O agente NÃO sobe a prévia: quem roda o build é o app (saída na aba Build).
 */
export function previewPreparePrompt(config: CentralConfig, ctx: WorkbenchContext, input: { method: "local" | "github"; backup: PreviewBackupPaths | null; port: number }): string {
    const remote = input.method === "github"
    const host = config.environment.previewHost.trim()
    const address = host ? ` e o endereço da prévia é http://${host}:${input.port}` : ""
    return [
        `Você agora é o agente de BUILD. Antes de o Opex subir a prévia${remote ? " pelo GitHub Action" : ""}, prepare o worktree.`,
        `- Diretório: ${ctx.worktreePath} (confirme que esta sessão está nele; se não estiver, mova-a com session_move).`,
        `- A porta reservada desta mesa é ${input.port}${address}. O Opex injeta a porta (${config.environment.portEnvVar}), OPEX_PREVIEW=1 e OPEX_PREVIEW_URL no ambiente do container ao subir: NÃO altere o .env do worktree (que pode apontar para a produção) nem peça esses dados.`,
        "",
        ...(input.backup ? [...backupSteps(input.backup), ""] : []),
        ...(remote
            ? [
                  "## Commit para a prévia no GitHub Action (sem abrir PR)",
                  "- Este modo autoriza publicar a branch da tarefa antes da aprovação. Confirme que TODAS as alterações estão commitadas na branch da mesa, seguindo o versionamento do projeto. Nunca envie .env, dump ou credenciais.",
                  "- NÃO faça push, NÃO dispare workflow e NÃO rode o script da prévia: o Opex roda o script assim que você responder e mostra a saída na aba Build.",
                  "",
              ]
            : []),
        "- NÃO rode `docker compose up` nem `docker compose build` (nem em segundo plano): o Opex sobe a prévia e mostra a saída na aba Build.",
        `- ${JSON_RULE} Formato: {"ok": true} quando ${[input.backup ? "o dump existir" : "", remote ? "tudo estiver commitado" : ""].filter(Boolean).join(" e ") || "o worktree estiver pronto"}, ou {"ok": false, "error": "motivo"}.`,
    ].join("\n") + extra(config, "build")
}

/**
 * Turno de correção do build: o app rodou o comando da prévia e ele falhou. O agente só corrige o
 * código (quem roda o build de novo é o app, que mostra a saída na aba Build). No GitHub Action, a
 * correção precisa ser commitada: o app abre uma nova tentativa com o SHA novo.
 */
export function buildFixPrompt(
    config: CentralConfig,
    ctx: WorkbenchContext,
    port: number,
    failure: { exitCode: number; tail: string; round: number; command: string },
    options: { docker?: PreviewDocker; method?: "local" | "github" } = {},
): string {
    const env = config.environment
    const composeFile = env.composeFile.trim()
    const remote = options.method === "github"
    const docker = remote ? undefined : options.docker
    const { logs } = previewBuildCommands(config, ctx, port, docker)
    const files = docker?.files?.length ? docker.files : null
    return [
        `Você agora é o agente de BUILD. O Opex rodou o build da prévia${remote ? " (GitHub Action)" : ""} no worktree e ele FALHOU (exit ${failure.exitCode}; correção ${failure.round}).`,
        `- Diretório: ${ctx.worktreePath} (confirme que esta sessão está nele; se não estiver, mova-a com session_move).`,
        `- Comando executado pelo Opex: \`${failure.command}\``,
        // Só no Local: o GitHub Action publica apenas o "Serviço da prévia", então a lista não vale lá.
        ...(!remote && env.composeServices.length
            ? [`- A central sobe só os serviços ${env.composeServices.map((service) => `\`${service}\``).join(", ")} do compose (e as dependências deles): serviços fora dessa lista não entram no build e não precisam ser corrigidos.`]
            : []),
        "- Final da saída do build:",
        "```text",
        failure.tail.trim() || "(sem saída)",
        "```",
        remote
            ? "- Descubra a causa. Se for do código ou do docker compose do projeto, corrija o mínimo necessário e COMMITE na branch da mesa (o Opex abre uma nova tentativa com o SHA novo). Se a causa estiver fora do repositório (infraestrutura do runner, credenciais, workflow ou script ausentes), NÃO altere arquivos e responda com o bloco JSON de falha explicando o motivo."
            : `- Descubra a causa e corrija o mínimo necessário no código ou no docker compose do projeto${composeFile ? ` (${composeFile})` : ""}. A porta publicada vem da variável ${env.portEnvVar}; a prévia usa EXCLUSIVAMENTE a porta ${port}.`,
        remote
            ? "- NÃO rode o script da prévia, NÃO faça push e NÃO dispare workflow: o Opex roda o script de novo assim que você responder e mostra a saída na aba Build."
            : "- NÃO rode `docker compose up` nem `docker compose build` (nem em segundo plano): o Opex roda o build de novo assim que você responder e mostra a saída na aba Build.",
        ...(remote ? [] : [`- Para investigar, pode usar \`${logs}\` e \`docker compose ps\` com o mesmo prefixo e arquivos.`]),
        ...(docker
            ? [
                  `- Esta prévia roda no Docker de OUTRA máquina: use o prefixo \`${docker.prefix}\` em TODO comando docker desta prévia. NÃO troque o contexto nem o builder padrão do host (\`docker context use\`, \`docker buildx use\`) e não crie outros.`,
                  "- Nessa máquina os volumes do compose que montam arquivos do worktree (bind mounts) não enxergam o código: a prévia precisa rodar só com a imagem construída.",
              ]
            : []),
        ...(files ? ["- O último arquivo `-f` do comando foi gerado pelo Opex e monta as CAs do PC nos containers. NÃO edite, mova nem apague esse arquivo."] : []),
        `- ${JSON_RULE} Formato: {"ok": true} quando tiver corrigido (o build roda de novo), ou {"ok": false, "error": "motivo"} quando não for possível corrigir.`,
    ].join("\n") + extra(config, "build")
}

export function prPrompt(config: CentralConfig, ctx: WorkbenchContext, task: { code: string; title: string; url?: string }, existingPr: { number: number; url: string } | null, options: { fromPreview?: boolean; approvedSha?:string } = {}): string {
    const git = config.git
    const title = renderPattern(git.prTitlePattern, task)
    const commit = renderPattern(git.commitPattern, task)
    const validate = git.validateCommands.trim()
    const flags = [git.prDraft ? "--draft" : "", ...git.prReviewers.map((name) => `--reviewer ${name}`), ...git.prLabels.map((label) => `--label "${label}"`)].filter(Boolean).join(" ")
    const intro = options.fromPreview === false ? "Você agora é o agente de PULL REQUEST. A implementação foi concluída e o fluxo PR automático dispensou a prévia: valide, publique e abra o Pull Request." : "Você agora é o agente de PULL REQUEST. O usuário aprovou a prévia."
    return [
        intro,
        `- Trabalhe no worktree ${ctx.worktreePath}, branch ${ctx.branch}.`,
        options.approvedSha?`- Confira a árvore limpa, branch, HEAD e origin. Só prossiga com o commit aprovado ${options.approvedSha}. Se houver divergência, pare e avise. Não edite nem faça commit. Se origin ainda não tiver a branch, publique exclusivamente esse SHA sem force.`:[
        validate ? `- Antes de tudo, rode a validação e corrija o que falhar:\n\`\`\`sh\n${validate}\n\`\`\`` : "",
        `- Faça commit de todas as alterações pendentes com a mensagem \`${commit}\` (siga a convenção do projeto, se houver; mantenha o código ${task.code} no título).`,
        `- \`git push -u origin ${ctx.branch}\`.`,
        ].join('\n'),
        existingPr
            ? `- O PR #${existingPr.number} (${existingPr.url}) já existe: o push o atualiza. Comente nele um resumo do que mudou nesta rodada (\`gh pr comment ${existingPr.number}\`). Não abra outro PR.`
            : `- Abra o PR com o gh: \`gh pr create --base ${git.prTargetBranch} --head ${ctx.branch} --title "${title}" ${flags}\` com um corpo em Markdown: resumo, o que mudou, como testar${task.url ? ` e o link da tarefa (${task.url})` : ""}.`,
        `- ${JSON_RULE} Formato: {"url": "<URL do PR>", "number": <número>}.`,
    ]
        .filter(Boolean)
        .join("\n") + extra(config, "pr")
}

export function conflictPrompt(config: CentralConfig, ctx: WorkbenchContext, pr: { number: number; url: string; baseBranch: string; headBranch: string }): string {
    const git = config.git
    const validate = git.validateCommands.trim()
    return [
        `Você agora é o agente de RESOLUÇÃO DE CONFLITOS. O PR #${pr.number} (${pr.url}) está com o merge BLOQUEADO por conflito entre a branch ${pr.headBranch} e a branch de destino ${pr.baseBranch}. Resolva o conflito e atualize o PR — sem nova aprovação do usuário.`,
        `- Trabalhe no worktree ${ctx.worktreePath}, na branch ${ctx.branch} (a branch do PR). Confirme o diretório atual e, se não for o worktree, ajuste antes de continuar.`,
        `- \`git fetch origin\` para trazer o estado mais recente.`,
        `- Integre a branch de destino por merge, preservando o histórico: \`git merge origin/${pr.baseBranch}\`. NÃO faça rebase nem force-push.`,
        "- Resolva cada conflito preservando a intenção das alterações dos dois lados (não descarte nenhum dos lados). Rode os testes pertinentes quando ajudar a decidir.",
        validate ? `- Antes de publicar, rode a validação e corrija o que falhar:\n\`\`\`sh\n${validate}\n\`\`\`` : "",
        `- Conclua o merge com um commit seguindo a convenção do projeto (mantenha o código ${ctx.code} no título) e faça \`git push\` na branch do PR.`,
        `- Comente um resumo da resolução no PR: \`gh pr comment ${pr.number} --body "..."\`. NÃO mencione @opex no comentário.`,
        "- NÃO abra outro Pull Request, NÃO faça merge do PR, NÃO use force-push e NÃO descarte alterações locais.",
        `- ${JSON_RULE} Formato: {"ok": true, "sha": "<sha publicado>"} quando o push concluir a resolução, ou {"ok": false, "error": "motivo"}.`,
    ]
        .filter(Boolean)
        .join("\n") + extra(config, "pr")
}

/** Marcador oculto dos comentários da correção de CI no PR. */
export const CI_FIX_MARKER = "<!-- opex:ci-fix -->"

export function ciFixPrompt(
    config: CentralConfig,
    ctx: WorkbenchContext,
    pr: { number: number; url: string; headBranch: string; headSha: string; rerunAllowed: boolean },
    failures: CiFailure[],
): string {
    const validate = config.git.validateCommands.trim()
    const list = failures
        .map((failure) => {
            const ids = failure.runId ? ` — run ${failure.runId}${failure.jobId ? `, job ${failure.jobId}` : ""}` : ""
            const link = failure.url ? ` (${failure.url})` : ""
            const summary = failure.summary ? `\n  ${failure.summary.replace(/\n/g, "\n  ")}` : ""
            return `- **${failure.name}**${ids}${link}${summary}`
        })
        .join("\n")
    return [
        `Você agora é o agente de CORREÇÃO DE CI. O CI do PR #${pr.number} (${pr.url}) FALHOU no commit ${pr.headSha.slice(0, 12)} da branch ${pr.headBranch}. Corrija e atualize o PR — sem nova aprovação do usuário.`,
        "",
        "## Verificações que falharam",
        list,
        "",
        "## Como corrigir",
        `- Trabalhe no worktree ${ctx.worktreePath}, na branch ${ctx.branch} (a branch do PR). Confirme o diretório atual e, se não for o worktree, ajuste antes de continuar.`,
        `- \`git fetch origin\` e alinhe a branch local com \`origin/${pr.headBranch}\` (\`git pull --ff-only\`), sem descartar alterações locais.`,
        "- Leia os logs das falhas: `gh run view <run> --log-failed` (ou `gh run view --job <job> --log-failed`).",
        "- Reproduza localmente rodando SÓ o que falhou (os testes, o lint ou o typecheck apontados), nunca a suíte completa.",
        "- Corrija o mínimo necessário, preservando o comportamento da tarefa e as regras do projeto (AGENTS.md etc.). NÃO desative, pule nem apague testes ou verificações para o CI passar.",
        validate ? `- Antes de publicar, rode a validação e corrija o que falhar:\n\`\`\`sh\n${validate}\n\`\`\`` : "",
        `- Faça commit seguindo a convenção do projeto (mantenha o código ${ctx.code} no título) e \`git push\` na branch do PR.`,
        pr.rerunAllowed
            ? "- Se a falha NÃO for do código (infraestrutura do runner, rede, serviço externo fora do ar, tempo esgotado sem relação com a mudança), não altere arquivos: reexecute só as falhas com `gh run rerun <run> --failed` e informe `\"rerun\": true`."
            : "- Estas falhas já foram reexecutadas neste commit: NÃO reexecute de novo. Corrija o código ou, se a causa estiver fora do repositório, pare e informe o motivo.",
        `- Comente um resumo no PR (causa e correção, ou a reexecução), começando o corpo com o marcador ${CI_FIX_MARKER}: \`gh pr comment ${pr.number} --body "..."\`. NÃO mencione @opex no comentário.`,
        "- NÃO abra outro Pull Request, NÃO faça merge do PR, NÃO use force-push nem rebase.",
        `- ${JSON_RULE} Formato: {"ok": true, "sha": "<sha publicado>"} quando o push concluir a correção, {"ok": true, "rerun": true} quando só reexecutou, ou {"ok": false, "error": "motivo"}.`,
    ]
        .filter(Boolean)
        .join("\n") + extra(config, "pr")
}

export function mergePrPrompt(config: CentralConfig, ctx: WorkbenchContext, pr: { number: number; url: string; baseBranch: string }): string {
    return [
        `Você agora é o agente de MERGE. O PR #${pr.number} (${pr.url}) está pronto: sem conflitos e com as verificações exigidas satisfeitas. Faça o merge — sem nova aprovação do usuário.`,
        `- Trabalhe no worktree ${ctx.worktreePath}, branch ${ctx.branch}. Confirme o diretório atual e, se não for o worktree, ajuste antes de continuar.`,
        `- Faça o merge preservando o histórico: \`gh pr merge ${pr.number} --merge\`. NÃO use squash nem rebase.`,
        `- NÃO use \`--admin\`, \`--auto\`, force-push nem contorne as proteções do repositório.`,
        `- Se o GitHub recusar o merge (conflito com a branch de destino, verificações, revisões obrigatórias, regras de branch), NÃO tente resolver, NÃO atualize a branch e NÃO repita o comando: pare e responda com {"ok": false, "error": "<mensagem do GitHub>"}. O Opex confere o estado do PR no GitHub e, se for conflito, encaminha sozinho a resolução.`,
        "- NÃO apague a branch remota nesta etapa (a exclusão é um passo separado) e NÃO abra outro Pull Request.",
        `- ${JSON_RULE} Formato: {"ok": true} quando o PR estiver mergeado, ou {"ok": false, "error": "motivo"}.`,
    ].join("\n") + extra(config, "pr")
}

export function deletePrBranchPrompt(config: CentralConfig, ctx: WorkbenchContext, pr: { number: number; url: string; branch: string }): string {
    return [
        `O PR #${pr.number} (${pr.url}) foi mergeado. Apague a branch remota de origem \`${pr.branch}\` — sem nova aprovação do usuário.`,
        `- Trabalhe no worktree ${ctx.worktreePath} (repositório do projeto). Confirme o diretório atual e, se não for o worktree, ajuste antes de continuar.`,
        `- Apague só a branch remota de origem: \`git push origin --delete ${pr.branch}\`.`,
        `- NUNCA apague a branch de destino \`${config.git.prTargetBranch}\` nem a branch padrão do repositório; apague apenas \`${pr.branch}\`.`,
        "- Se a branch remota já não existir, considere a exclusão concluída (idempotente).",
        `- ${JSON_RULE} Formato: {"ok": true} quando a branch remota tiver sido apagada (ou já não existir), ou {"ok": false, "error": "motivo"}.`,
    ].join("\n") + extra(config, "pr")
}

/**
 * Prompt de limpeza da mesa. É a MESMA rotina usada na conclusão (merge) e na exclusão da mesa
 * (OPE-68): `reason` muda só o enunciado. Os passos são idempotentes (recursos já ausentes contam
 * como removidos) e só entram quando a central manda (`config.cleanup`) e o recurso é conhecido
 * (worktree/branch vazios = a mesa não chegou a criá-los).
 */
export function cleanupPrompt(
    config: CentralConfig,
    ctx: WorkbenchContext,
    backup: PreviewBackupPaths | null,
    options: { preview?: boolean; reason?: "merge" | "deletion" | "manual"; plugin?: boolean } = {},
): string {
    const hasPreview = options.preview !== false
    // Mesa Plugin (OPE-172): a pasta de trabalho não é worktree do repositório (sem branch nem prévia em container).
    const steps = options.plugin
        ? [`- Primeiro MOVA ESTA SESSÃO de volta para ${ctx.sessionDirectory} com a ferramenta session_move.`, ctx.worktreePath ? `- Remova a pasta de trabalho do plugin (se ainda existir): \`rm -rf ${shellQuote(ctx.worktreePath)}\`.` : ""].filter(Boolean)
        : [
        `- Primeiro MOVA ESTA SESSÃO de volta para ${ctx.sessionDirectory} com a ferramenta session_move.`,
        backup ? `- Apague o backup do MongoDB da prévia (obrigatório): \`rm -rf ${shellQuote(backup.dir)}\` — o arquivo ${shellQuote(backup.path)} não pode continuar existindo.` : "",
        hasPreview && config.cleanup.teardownEnvironment ? `- Derrube a prévia: \`docker compose -p ${ctx.composeProject} down --remove-orphans\` (rode no worktree, se ele ainda existir).` : "",
        config.cleanup.removeWorktree && ctx.worktreePath ? `- Remova o worktree (se ainda existir): \`git worktree remove --force ${ctx.worktreePath}\` e depois \`git worktree prune\`.` : "",
        config.cleanup.deleteBranch && ctx.branch ? `- Apague a branch local \`${ctx.branch}\` se ela ainda existir (\`git branch -D ${ctx.branch}\`); não apague a remota.` : "",
        `- \`git fetch origin\` e, se for seguro (sem alterações locais), atualize ${config.git.prTargetBranch} no repositório principal.`,
          ].filter(Boolean)
    const intro =
        options.reason === "deletion"
            ? `A mesa da tarefa ${ctx.code} foi EXCLUÍDA pelo usuário: faça a LIMPEZA do ambiente dela. A limpeza é idempotente (o que já não existir conta como removido) e NÃO toque no Pull Request nem na branch remota.`
            : options.reason === "manual"
              ? `A mesa da tarefa ${ctx.code} foi CONCLUÍDA manualmente pelo usuário, sem PR: faça a LIMPEZA do ambiente dela. A limpeza é idempotente (o que já não existir conta como removido) e NÃO toque em Pull Requests nem na branch remota.`
              : `O PR foi mergeado e a tarefa ${ctx.code} foi concluída. Faça a LIMPEZA:`
    return [intro, ...steps, `- ${JSON_RULE} Formato: {"ok": true} ou {"ok": false, "error": "motivo"}.`].join("\n")
}

/** Último objeto JSON de nível superior do texto (o bloco ```json``` final), já interpretado (OPE-239). */
export function extractJsonBlock(text: string): unknown {
    return extractModelJson(text, { from: "last" })
}

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/g

/** URL e número do último PR do GitHub citado no texto. */
export function extractPrUrl(text: string): { url: string; number: number } | null {
    const matches = [...text.matchAll(PR_URL)]
    const last = matches.at(-1)
    return last ? { url: last[0], number: Number(last[1]) } : null
}

/** Pedidos de mudança do PR (comentários e revisões) → texto para o planejador (vazio = sem texto com o motivo). */
export function formatPrFeedback(sections: { author: string | null; body: string; comments: { path: string | null; line: number | null; body: string }[] }[]): string {
    return sections
        .map((section) => {
            const lines = [
                section.body.trim() ? section.body.trim() : "",
                ...section.comments.filter((comment) => comment.body.trim()).map((comment) => `- ${comment.path ? `\`${comment.path}${comment.line ? `:${comment.line}` : ""}\`: ` : ""}${comment.body.trim()}`),
            ].filter(Boolean)
            return lines.length ? `### ${section.author ? `@${section.author}` : "Revisor"}\n${lines.join("\n")}` : ""
        })
        .filter(Boolean)
        .join("\n\n")
}
