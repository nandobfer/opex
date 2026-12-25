import { ENVIRONMENT_LABELS, LAYER_LABELS, SOURCE_LABELS } from "@/features/observability/constants"
import type { TaskPriority, TaskType } from "@/features/tasks/constants"
import { CONFIDENCE_LABELS, EFFORT_LABELS, PROPOSAL_TYPE_LABELS, SEVERITIES, SEVERITY_LABELS, type ProposalType, type Severity } from "../constants"
import { formatFactValue, formatWindow } from "../format"
import type { FactDto, FindingDto } from "../types"
import type { ProposalText } from "./proposals"

/**
 * Descrição da tarefa que nasce de uma proposta (OPE-278), no modelo da skill `planejar-epico`. Quem executa não leu o relatório:
 * o texto precisa bastar sozinho. Números, referência, operação, fonte e versão vêm dos fatos guardados, nunca do texto do agente.
 * Vai para a issue: sem endereços internos nem ids de evidência.
 */

export interface TaskDraftInput {
    epic: { code: string; title: string }
    /** Entrega investigada; `null` = o achado é do épico. */
    delivery: { code: string; title: string; releases: readonly string[] } | null
    text: ProposalText
    window: { from: string; to: string }
    evidence: readonly { finding: FindingDto; facts: readonly FactDto[] }[]
    /** Dependências confirmadas pelo dono. */
    dependencies: readonly { code: string; title: string }[]
}

type EvolutionTaskType = Extract<TaskType, "bugfix" | "feature">
const TASK_TYPE_OF: Record<ProposalType, EvolutionTaskType> = { fix: "bugfix", optimization: "feature", improvement: "feature", expansion: "feature" }
export const taskTypeOf = (type: ProposalType): EvolutionTaskType => TASK_TYPE_OF[type]

const PRIORITY_OF: Record<Severity, TaskPriority> = { critical: "urgent", high: "high", medium: "medium", low: "low" }
export const worstSeverity = (findings: readonly Pick<FindingDto, "severity">[]): Severity => findings.reduce<Severity>((current, { severity }) => (SEVERITIES.indexOf(severity) > SEVERITIES.indexOf(current) ? severity : current), "low")
/** Pela severidade mais alta dos achados de origem. */
export const priorityOf = (findings: readonly Pick<FindingDto, "severity">[]): TaskPriority => PRIORITY_OF[worstSeverity(findings)]

/** Uma linha só: o texto não pode abrir outra seção nem outra lista. */
const inline = (text: string) => text.replace(/\s+/g, " ").trim()
const bullets = (items: readonly string[]) => items.map((item) => `- ${inline(item)}`).join("\n")
const numbered = (items: readonly string[]) => items.map((item, index) => `${index + 1}. ${inline(item)}`).join("\n")
const section = (title: string, ...blocks: (string | null | false)[]) => `## ${title}\n${blocks.filter(Boolean).join("\n\n")}`

const MISSING = "_A análise não trouxe este conteúdo. Complete antes de aprovar._"

function factLine(fact: FactDto): string {
    const measured = [
        `${inline(fact.label)}: **${formatFactValue(fact.value, fact.unit)}**`,
        fact.denominator !== null ? `sobre ${formatFactValue(fact.denominator, "medições")}` : null,
        `de ${formatWindow(fact.window)}`,
    ]
    const reference = fact.reference ? `; ${inline(fact.reference.label)}: ${formatFactValue(fact.reference.value, fact.unit)}` : ""
    return `${measured.filter(Boolean).join(" ")}${reference}`
}

function signalLine(fact: FactDto): string {
    const parts = [
        `Indicador: ${inline(fact.label)}`,
        fact.operation ? `operação \`${fact.operation}\`` : null,
        fact.layer ? LAYER_LABELS[fact.layer].toLowerCase() : null,
        `ambiente ${ENVIRONMENT_LABELS[fact.environment].toLowerCase()}`,
        `fonte ${SOURCE_LABELS[fact.source]}`,
        `linha de base ${formatFactValue(fact.value, fact.unit)}`,
    ]
    return parts.filter(Boolean).join(", ")
}

const uniqueBy = <T>(items: readonly T[], keyOf: (item: T) => string): T[] => [...new Map(items.map((item) => [keyOf(item), item])).values()]

function originSection({ epic, delivery, text, window, evidence }: TaskDraftInput): string {
    const subject = delivery ? `a entrega ${delivery.code} (${inline(delivery.title)})` : `o épico ${epic.code}`
    const findings = evidence.map(({ finding, facts }) => {
        const lines = [`**${inline(finding.title)}** (severidade ${SEVERITY_LABELS[finding.severity].toLowerCase()}, confiança ${CONFIDENCE_LABELS[finding.confidence].toLowerCase()})`, inline(finding.impact), ...facts.map((fact) => `  - ${factLine(fact)}`)]
        return `- ${lines[0]}: ${lines[1]}${lines.length > 2 ? `\n${lines.slice(2).join("\n")}` : ""}`
    })
    return section(
        "Origem da evolução",
        `Proposta aprovada a partir de uma análise dos dados de uso sobre ${subject}, no período de ${formatWindow(window)}.${delivery?.releases.length ? ` Versões publicadas examinadas: ${delivery.releases.map(inline).join(", ")}.` : ""} A origem não é uma dependência.`,
        findings.length > 0 ? `**O que os dados mostram**\n${findings.join("\n")}` : null,
        `**Resultado esperado:** ${inline(text.expectedResult)}`,
        `**Como confirmar a melhora:** ${inline(text.reassessment)}`,
    )
}

const SAFETY =
    "Use os testes direcionados e os recursos já disponíveis no projeto. Sem autorização explícita do dono, não instale emuladores, simuladores, navegadores, ferramentas de carga, serviços ou dependências globais no servidor, não provisione infraestrutura, não altere serviços compartilhados e não execute testes de carga, estresse, sessões prolongadas ou simulações de vários usuários. Se faltar um recurso, registre a limitação e o impacto. Não gere tráfego para completar uma amostra de telemetria."

export function buildTaskDescription(input: TaskDraftInput): string {
    const { epic, delivery, text, evidence, dependencies } = input
    const { brief } = text
    const facts = uniqueBy(evidence.flatMap((item) => item.facts), (fact) => fact.id)
    const list = (items: readonly string[] | undefined, format: (items: readonly string[]) => string) => (items?.length ? format(items) : MISSING)
    return [
        section(
            "Contexto e objetivo",
            `${PROPOSAL_TYPE_LABELS[text.type]} do épico ${epic.code} (${inline(epic.title)})${delivery ? `, sobre o que foi entregue em ${delivery.code} (${inline(delivery.title)})` : ""}.`,
            inline(text.impact),
        ),
        section("Dependências", dependencies.length > 0 ? bullets(dependencies.map(({ code, title }) => `${code}: ${title}`)) : "Nenhuma."),
        originSection(input),
        section("Experiência do usuário", "**A experiência do usuário é o principal critério de aceite.**", list(brief?.experience, numbered)),
        section("Funcionalidades e regras", brief?.rules.length ? bullets(brief.rules) : "Sem regras além da experiência descrita acima. O comportamento atual que não foi citado continua igual."),
        section(
            "Telemetria e observabilidade",
            facts.length > 0 ? `Reaproveite os sinais que já existem para comparar antes e depois:\n${bullets(uniqueBy(facts.map(signalLine), (line) => line))}` : "Nenhum indicador medido sustenta esta proposta diretamente.",
            "A versão vem do deploy. Não duplique sinais nem crie rótulos com ids, dados pessoais, textos livres ou segredos. Se faltar um sinal para confirmar a melhora, acrescente só o mínimo ao catálogo de telemetria do projeto.",
        ),
        section("Segurança operacional", SAFETY),
        section("Critérios de aceite", list(brief?.acceptance, numbered)),
        section("Testes", list(brief?.tests, bullets), "Simule integrações externas e execute só os testes ligados à mudança."),
        section("Riscos e esforço", `**Risco:** ${inline(text.risk)}`, `**Esforço estimado:** ${EFFORT_LABELS[text.effort].toLowerCase()}.`),
        section("Fora do escopo", "O que não está descrito acima, inclusive outros achados da mesma análise."),
    ].join("\n\n")
}
