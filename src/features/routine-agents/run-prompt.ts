import type { RoutineRunStatus, RoutineTriggerOrigin } from "./status"
import { ROUTINE_TRIGGER_ORIGIN_LABELS } from "./status"
import { DEFAULT_LIVE_WAIT_MINUTES, MAX_WEBHOOK_PAYLOAD_BYTES, ROUTINE_MEMORY_INDEX_KEY, ROUTINE_MEMORY_TEXT_MAX } from "./constants"
import { muralsSection, type MuralCatalogItem } from "./murals/instructions"
import { MCP_APPROVAL_GUIDANCE } from "@/features/opex-agent/mcp-approval"

/**
 * Textos da execução (OPE-130, módulo PURO): instruções do sistema (obrigam a confirmação antes de
 * ações irreversíveis quando o switch está ligado) e a mensagem de cada ativação (disparo ou retomada).
 *
 * Cache de prompt (OPE-204): as instruções não levam nada que mude a cada execução (data e hora vão na
 * mensagem da ativação), para que o prefixo do prompt se repita byte a byte e o provedor acerte o cache.
 *
 * Memórias por índice (OPE-209): o agente lê a memória `indice` do canal e consulta o resto por chave; listar
 * os títulos do canal inteiro é exceção (sem índice ou item fora dele), e o índice é mantido pelo próprio agente.
 */

export interface RoutineInstructionInput {
    name: string
    objective: string
    instructions: string
    engine: "opex" | "opencode"
    confirmIrreversible: boolean
    maxLiveWaitMinutes: number | null
    memoryBlock: string
    /** Canais em que as ferramentas de memória leem e gravam (o próprio primeiro). */
    memoryChannels?: readonly string[]
    /** Prefixo das ferramentas internas no OpenCode (`rotina_xxxx_`); vazio no motor Opex. */
    toolPrefix: string
    warnings: readonly string[]
    /** Chamada HTTP liberada (nome da ferramenta no motor) e o catálogo dos segredos, sem valores. */
    http?: { tool: string; secrets: readonly { name: string; description: string; allowedHosts: readonly string[] }[] } | null
    /** Bloco "Skills disponíveis" (motor Opex: só as skills da seleção; o corpo vem sob demanda). */
    skillsBlock?: string
    /** Murais do agente (OPE-255): só o catálogo (id, nome e descrição); a seção entra sempre que informado. */
    murals?: { catalog: readonly MuralCatalogItem[] } | null
    /** O agente tem MCP do Opex liberado (OPE-259): entra a regra das aprovações pedidas pelo servidor. */
    mcp?: boolean
}

/** Chamada HTTP e segredos do agente: só nomes, descrições e domínios (o valor nunca vai ao modelo). */
function httpSection(http: NonNullable<RoutineInstructionInput["http"]>, engine: RoutineInstructionInput["engine"]): string {
    const lines = [
        "",
        "## Chamadas HTTP e segredos",
        `- Use ${http.tool} para chamar APIs e endereços (qualquer método, cabeçalhos e corpo).`,
        http.secrets.length
            ? "- Para usar um segredo, escreva {{secret:NOME}} na URL, num cabeçalho ou no corpo: o Opex troca pelo valor no envio e o valor volta mascarado. Nunca peça nem tente descobrir o valor."
            : "- Este agente não tem segredos cadastrados (o dono cadastra na aba Segredos da página do agente).",
        ...http.secrets.map((secret) => `  - ${secret.name}${secret.description ? ` — ${secret.description}` : ""}${secret.allowedHosts.length ? ` (só em ${secret.allowedHosts.join(", ")})` : ""}`),
    ]
    if (engine === "opencode") lines.push("- As ferramentas próprias do OpenCode (webfetch, bash) NÃO têm acesso aos segredos: use a ferramenta acima.")
    return lines.join("\n")
}

export function routineInstructions(input: RoutineInstructionInput): string {
    const t = (name: string) => `${input.toolPrefix}${name}`
    const live = input.maxLiveWaitMinutes ?? DEFAULT_LIVE_WAIT_MINUTES
    const index = ROUTINE_MEMORY_INDEX_KEY
    return [
        `Você é o agente rotineiro "${input.name}" do Opex: um agente autônomo que planeja e executa a solicitação SOZINHO, sem conversar com o dono (ninguém responde no meio do turno).`,
        "",
        "## Objetivo",
        input.objective,
        input.instructions.trim() ? `\n## Instruções do dono\n${input.instructions.trim()}` : "",
        "",
        "## Como trabalhar",
        "- Planeje em poucos passos e execute. Use as ferramentas liberadas; não invente resultados.",
        "- Antes de agir, consulte as memórias abaixo: não repita o que já foi feito e siga as correções do dono.",
        `- Grave com ${t("remember")} o que precisa lembrar nas próximas execuções (o que já fez, o que aprendeu)${input.memoryChannels?.length ? `, num destes canais: ${input.memoryChannels.join(", ")} (sem \`canal\`, o primeiro)` : ""}.`,
        `- O bloco "Memórias" abaixo é só um recorte. Para consultar um canal, leia primeiro a memória de chave \`${index}\` (${t("list_my_memories")} com \`chave: "${index}"\`, o mapa das chaves do canal) e depois busque cada item por \`chave\`.`,
        `- Listar os títulos do canal inteiro (formato "titulos", seguindo o cursor) é exceção: só quando o canal não tem \`${index}\` ou o item procurado não está nele. Acrescente ao \`${index}\` o que encontrar assim. Canal sem \`${index}\`: crie-o uma única vez com as chaves que já existem (uma por linha, \`chave\` — o que guarda), com ${t("remember")} e \`chave: "${index}"\`. Se não couber numa memória (até ${ROUTINE_MEMORY_TEXT_MAX / 1000} mil caracteres), mantenha o \`${index}\` como mapa curto e divida em índices por tema (\`${index}-<tema>\`), citados nele.`,
        `- Ao criar uma chave nova, acrescente-a ao \`${index}\` do mesmo canal nesta execução, editando com ${t("update_memory")} (id e \`versao\` da leitura, para não sobrescrever uma gravação feita no meio do caminho).`,
        "- Leituras e consultas independentes (várias chaves, canais diferentes) saem juntas, no mesmo passo.",
        "- Se as instruções do dono acima definirem outro jeito de consultar as memórias, elas valem.",
        `- Para manter uma entrada por item (repositório, vaga, cliente), grave sempre com a mesma \`chave\`: a entrada existente é atualizada, nunca duplicada. Para editar uma memória sem chave, use ${t("update_memory")} com o id.`,
        `- Espera curta: ${t("wait")} (espera viva, no máximo ${live} min somados por turno). Espera longa ou condição externa: ${t("hibernate")} com o motivo; a execução volta sozinha no horário e você reagenda até a condição acontecer.`,
        input.confirmIrreversible
            ? `- OBRIGATÓRIO: antes de QUALQUER ação irreversível (enviar candidatura, formulário, mensagem, pagamento, exclusão, compra), chame ${t("request_confirmation")} com o resumo exato da ação e encerre a resposta. Só execute depois de receber "Confirmado". Recusado: siga sem a ação ou conclua.${input.engine === "opencode" ? " O OpenCode não intercepta cliques no navegador: a confirmação depende de você." : ""}`
            : "- O dono liberou as ações irreversíveis: execute-as direto, com cuidado, e registre no relato.",
        `- No fim, chame ${t("finish")} com o relato final em pt-BR (o que foi feito, resultado e pendências).`,
        input.http ? httpSection(input.http, input.engine) : "",
        input.mcp ? `\n## Aprovações dos MCPs\n${MCP_APPROVAL_GUIDANCE}` : "",
        input.skillsBlock?.trim() ? `\n${input.skillsBlock.trim()}` : "",
        input.murals ? muralsSection({ catalog: input.murals.catalog, toolPrefix: input.toolPrefix }) : "",
        input.warnings.length ? `\n## Avisos\n${input.warnings.map((warning) => `- ${warning}`).join("\n")}` : "",
        input.memoryBlock.trim() ? `\n## Memórias\n${input.memoryBlock.trim()}` : "",
    ]
        .filter((line) => line !== "")
        .join("\n")
}

export interface ActivationMessageInput {
    kind: "start" | "resume"
    origin: RoutineTriggerOrigin
    request: string | null
    payload: unknown
    delayMs: number | null
    /** Motivo da hibernação ou resultado da confirmação (retomada). */
    resumeNote: string | null
    previousStatus?: RoutineRunStatus | null
    /** Instante da ativação (na retomada, o da retomada); `null` omite a linha (parte do disparo na mensagem combinada). */
    now: Date | null
}

const nowLine = (now: Date) => `Data e hora atual: ${now.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} (horário de Brasília).`

const formatDelay = (ms: number) => (ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`)

/** Payload do webhook serializado e cortado (o limite de entrada já é 64 KB). */
export function payloadText(payload: unknown): string | null {
    if (payload === undefined || payload === null) return null
    const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2)
    return text.length > MAX_WEBHOOK_PAYLOAD_BYTES ? `${text.slice(0, MAX_WEBHOOK_PAYLOAD_BYTES)}…` : text
}

export function activationMessage(input: ActivationMessageInput): string {
    if (input.kind === "resume") {
        return [
            `[Retomada da execução${input.delayMs && input.delayMs > 60_000 ? `, com ${formatDelay(input.delayMs)} de atraso` : ""}]`,
            input.now ? nowLine(input.now) : "",
            input.resumeNote ?? "Continue de onde parou.",
            "Verifique a condição e siga: conclua, espere, hiberne de novo ou peça confirmação.",
        ]
            .filter(Boolean)
            .join("\n")
    }
    const payload = payloadText(input.payload)
    return [
        `[Execução disparada por: ${ROUTINE_TRIGGER_ORIGIN_LABELS[input.origin]}${input.delayMs && input.delayMs > 60_000 ? ` — rodando com ${formatDelay(input.delayMs)} de atraso` : ""}]`,
        input.now ? nowLine(input.now) : "",
        input.request?.trim() ? `Solicitação desta execução:\n${input.request.trim()}` : "Sem solicitação específica: cumpra o objetivo.",
        payload ? `\nDados recebidos (payload do webhook):\n\`\`\`json\n${payload}\n\`\`\`` : "",
    ]
        .filter(Boolean)
        .join("\n")
}
