import { z } from "zod"
import { defineTool, type OpexTool } from "@/features/opex-agent/server/tools/define"
import { MURAL_LAYOUT_LIMITS, MURAL_LAYOUT_PAGE_CHARS, MURAL_READ_MAX_CHARS } from "../../murals/limits"
import { getAtPointer } from "../../murals/patch"
import { muralDescriptionSchema, muralNameSchema, muralOpsSchema } from "../../murals/schemas"
import { muralShape } from "../../murals/shape"
import type { MuralActor } from "../murals/service"

/**
 * Ferramentas de mural do agente rotineiro (OPE-255), internas e sempre liberadas: nos dois motores (no OpenCode, pelo
 * MCP da execução) e na conversa com o agente. Leem e gravam só nos murais a que o agente tem acesso; não há exclusão
 * (fica com o dono, na OPE-256). Os nomes das ferramentas estão em `ROUTINE_MURAL_TOOLS` (`constants.ts`).
 */

export interface RoutineMuralEnv {
    agentId: string
    slug: string
    /** Execução dona do turno; vazio na conversa (que informa `sessionId`). */
    runId: string
    sessionId?: string | null
}

const muralId = z.string().trim().regex(/^[a-f0-9]{24}$/, "Id do mural inválido: use o id de list_murals").describe("Id do mural (de list_murals ou do catálogo nas instruções)")
const revisaoEsperada = z.number().int().min(0).optional().describe("Revisão lida antes; diferente da atual → conflito (sem ela, as operações são reaplicadas sobre o estado atual)")
const service = () => import("../murals/service")

export function routineMuralTools(env: RoutineMuralEnv): OpexTool[] {
    const actor: MuralActor = { kind: "agent", agentId: env.agentId, slug: env.slug, runId: env.runId || null, sessionId: env.sessionId ?? null }
    return [
        defineTool({
            name: "list_murals",
            group: "routine-agents",
            label: "Listar murais",
            risk: "read",
            description: "Lista os murais deste agente (id, nome, descrição, revisão, tamanhos, se o layout está vazio). Cada mural é uma aba da página do agente para o dono.",
            input: z.object({}),
            execute: async () => {
                const murals = await (await service()).listMurals(env.agentId)
                return {
                    murais: murals.map((mural) => ({
                        id: mural.id,
                        nome: mural.name,
                        descricao: mural.description,
                        revisao: mural.revision,
                        dadosBytes: mural.dataBytes,
                        layout: mural.layoutEmpty ? "vazio" : mural.layoutSizes,
                    })),
                }
            },
        }),
        defineTool({
            name: "create_mural",
            group: "routine-agents",
            label: "Criar mural",
            risk: "write",
            description:
                "Cria um mural (nova aba na página do agente) com dados (JSON livre) e, opcionalmente, o layout (HTML, CSS e JS). Crie só quando valer mostrar algo continuamente ao dono ou quando ele pedir; antes, confira os murais existentes e reaproveite. O nome é único por agente.",
            input: z.object({
                nome: muralNameSchema,
                descricao: muralDescriptionSchema.optional().describe("Para que serve o mural (vai no catálogo das suas instruções)"),
                dados: z.unknown().optional().describe("Dados iniciais (JSON). Padrão: {}"),
                html: z.string().max(MURAL_LAYOUT_LIMITS.html).optional(),
                css: z.string().max(MURAL_LAYOUT_LIMITS.css).optional(),
                js: z.string().max(MURAL_LAYOUT_LIMITS.js).optional(),
            }),
            execute: async (input) => {
                const mural = await (await service()).createMural(actor as MuralActor & { kind: "agent" }, input)
                return { id: mural.id, nome: mural.name, revisao: mural.revision, instrucao: mural.layoutEmpty ? "Escreva o layout com write_mural_layout." : "O dono já vê o mural na aba dele." }
            },
        }),
        defineTool({
            name: "read_mural_data",
            group: "routine-agents",
            label: "Ler dados do mural",
            risk: "read",
            description: `Lê os dados de um mural, inteiros ou num caminho (JSON Pointer, com [campo=valor] para achar um item de lista pelo campo). Acima de ${MURAL_READ_MAX_CHARS.toLocaleString("pt-BR")} caracteres volta só o resumo da estrutura: leia por caminho.`,
            input: z.object({ mural: muralId, caminho: z.string().max(1_000).optional().describe('Ex.: "/colunas/[id=enviada]/cards"') }),
            execute: async (input) => {
                const { data, revision } = await (await service()).getMuralData(env.agentId, input.mural)
                let valor: unknown = data
                if (input.caminho) {
                    try {
                        valor = getAtPointer(data as never, input.caminho)
                    } catch (error) {
                        return { revisao: revision, erro: `Caminho ${input.caminho}: ${error instanceof Error ? error.message : String(error)}`, resumo: muralShape(data) }
                    }
                }
                const size = (JSON.stringify(valor) ?? "").length
                if (size > MURAL_READ_MAX_CHARS) return { revisao: revision, caminho: input.caminho ?? "", resumo: muralShape(valor), aviso: `O valor tem ${size.toLocaleString("pt-BR")} caracteres: leia partes menores pelo caminho.` }
                return { revisao: revision, caminho: input.caminho ?? "", valor }
            },
        }),
        defineTool({
            name: "update_mural_data",
            group: "routine-agents",
            label: "Alterar dados do mural",
            risk: "write",
            description:
                'Altera os dados por operações JSON Patch (add, remove, replace, move, copy, test), aplicadas juntas (se uma falhar, nada é gravado). No caminho, "-" acrescenta no fim de uma lista e [campo=valor] acha o item pelo campo (ex.: {"op":"move","from":"/colunas/[id=enviada]/cards/[id=c1]","path":"/colunas/[id=entrevista]/cards/-"}). Gravações simultâneas de outros autores não se perdem: as operações são reaplicadas sobre o estado atual. O dono vê a mudança ao vivo.',
            input: z.object({ mural: muralId, operacoes: muralOpsSchema, revisaoEsperada }),
            execute: async (input) => {
                const result = await (await service()).updateMuralData(actor, input.mural, input.operacoes as never, input.revisaoEsperada)
                return { revisao: result.revision, aplicadas: result.applied }
            },
        }),
        defineTool({
            name: "read_mural_layout",
            group: "routine-agents",
            label: "Ler layout do mural",
            risk: "read",
            description: `Lê o layout (HTML, CSS e JS) de um mural, em páginas de ${MURAL_LAYOUT_PAGE_CHARS.toLocaleString("pt-BR")} caracteres por parte. Sem \`parte\`, traz o começo de cada uma; siga \`proximoInicio\` para o resto.`,
            input: z.object({ mural: muralId, parte: z.enum(["html", "css", "js"]).optional(), inicio: z.number().int().min(0).optional() }),
            execute: async (input) => {
                const { layout, revision, layoutRevision } = await (await service()).getMuralLayout(env.agentId, input.mural)
                const page = (part: "html" | "css" | "js", start: number) => {
                    const text = layout[part]
                    const end = start + MURAL_LAYOUT_PAGE_CHARS
                    return { conteudo: text.slice(start, end), tamanho: text.length, ...(end < text.length ? { proximoInicio: end } : {}) }
                }
                if (input.parte) return { revisao: revision, versaoLayout: layoutRevision, [input.parte]: page(input.parte, input.inicio ?? 0) }
                const third = Math.floor(MURAL_LAYOUT_PAGE_CHARS / 3)
                const head = (part: "html" | "css" | "js") => ({ conteudo: layout[part].slice(0, third), tamanho: layout[part].length, ...(layout[part].length > third ? { proximoInicio: third } : {}) })
                return { revisao: revision, versaoLayout: layoutRevision, html: head("html"), css: head("css"), js: head("js") }
            },
        }),
        defineTool({
            name: "write_mural_layout",
            group: "routine-agents",
            label: "Escrever layout do mural",
            risk: "write",
            description:
                "Escreve o layout do mural (HTML, CSS e JS puros; as partes omitidas ficam como estão). O JS tem a sintaxe conferida antes de gravar. A aba do dono recarrega com a versão nova. Siga o contrato do layout das suas instruções.",
            input: z.object({
                mural: muralId,
                html: z.string().max(MURAL_LAYOUT_LIMITS.html).optional(),
                css: z.string().max(MURAL_LAYOUT_LIMITS.css).optional(),
                js: z.string().max(MURAL_LAYOUT_LIMITS.js).optional(),
                revisaoEsperada,
            }),
            execute: async (input) => {
                const result = await (await service()).writeMuralLayout(actor, input.mural, { html: input.html, css: input.css, js: input.js }, input.revisaoEsperada)
                return { revisao: result.revision, tamanhos: { html: result.layout.html.length, css: result.layout.css.length, js: result.layout.js.length }, instrucao: "Erros de execução do layout aparecem em read_mural_errors depois que o dono abrir a aba." }
            },
        }),
        defineTool({
            name: "edit_mural_layout",
            group: "routine-agents",
            label: "Editar layout do mural",
            risk: "write",
            description: "Troca um trecho EXATO de uma parte do layout (html, css ou js) por outro, sem reescrever o resto. O trecho precisa ser único (ou use todas: true).",
            input: z.object({
                mural: muralId,
                parte: z.enum(["html", "css", "js"]),
                procurar: z.string().min(1).max(MURAL_LAYOUT_LIMITS.html),
                substituir: z.string().max(MURAL_LAYOUT_LIMITS.html),
                todas: z.boolean().optional(),
            }),
            execute: async (input) => {
                const result = await (await service()).editMuralLayout(actor, input.mural, input)
                return { revisao: result.revision, trocas: result.replaced }
            },
        }),
        defineTool({
            name: "update_mural_info",
            group: "routine-agents",
            label: "Renomear mural",
            risk: "write",
            description: "Altera o nome (rótulo da aba) ou a descrição de um mural.",
            input: z.object({ mural: muralId, nome: muralNameSchema.optional(), descricao: muralDescriptionSchema.optional() }),
            execute: async (input) => {
                const result = await (await service()).updateMuralInfo(actor, input.mural, { nome: input.nome, descricao: input.descricao })
                return { revisao: result.revision }
            },
        }),
        defineTool({
            name: "read_mural_errors",
            group: "routine-agents",
            label: "Ler erros do mural",
            risk: "read",
            description: "Lê os erros de JavaScript que o layout atual do mural deu na tela do dono (mensagem, linha, pilha, quantas vezes). Use depois de mudar o layout, na execução seguinte, para corrigir.",
            input: z.object({ mural: muralId, limite: z.number().int().min(1).max(50).optional() }),
            execute: async (input) => (await service()).readMuralErrors(env.agentId, input.mural, input.limite ?? 20),
        }),
    ]
}
