import { MURAL_LAYOUT_PAGE_CHARS, MURAL_READ_MAX_CHARS } from "../../murals/limits"
import { getAtPointer } from "../../murals/patch"
import type { MuralLayout } from "../../murals/schemas"
import { muralShape } from "../../murals/shape"
import type { MuralSummaryDto } from "../../murals/types"

/**
 * Leitura dos murais pelas ferramentas (OPE-256): as do rotineiro (`server/tools/murals.ts`) e as do dono no Agente Opex
 * e no Maddox (`opex-agent/server/tools/routine-murals.ts`) usam a MESMA paginação do layout e o mesmo teto da leitura
 * dos dados.
 */

type LayoutPart = keyof MuralLayout

/** Uma página de uma parte do layout (`proximoInicio` quando sobra texto). */
export function layoutPage(layout: MuralLayout, part: LayoutPart, start: number) {
    const text = layout[part]
    const end = start + MURAL_LAYOUT_PAGE_CHARS
    return { conteudo: text.slice(start, end), tamanho: text.length, ...(end < text.length ? { proximoInicio: end } : {}) }
}

/** Layout por parte (`parte` informada) ou o começo de cada uma. */
export function layoutRead(layout: MuralLayout, revision: number, layoutRevision: number, input: { parte?: LayoutPart; inicio?: number }) {
    if (input.parte) return { revisao: revision, versaoLayout: layoutRevision, [input.parte]: layoutPage(layout, input.parte, input.inicio ?? 0) }
    const third = Math.floor(MURAL_LAYOUT_PAGE_CHARS / 3)
    const head = (part: LayoutPart) => ({ conteudo: layout[part].slice(0, third), tamanho: layout[part].length, ...(layout[part].length > third ? { proximoInicio: third } : {}) })
    return { revisao: revision, versaoLayout: layoutRevision, html: head("html"), css: head("css"), js: head("js") }
}

/** Dados inteiros ou num caminho; acima do teto, só o resumo da estrutura. */
export function dataRead(data: unknown, revision: number, caminho?: string) {
    let valor: unknown = data
    if (caminho) {
        try {
            valor = getAtPointer(data as never, caminho)
        } catch (error) {
            return { revisao: revision, erro: `Caminho ${caminho}: ${error instanceof Error ? error.message : String(error)}`, resumo: muralShape(data) }
        }
    }
    const size = (JSON.stringify(valor) ?? "").length
    if (size > MURAL_READ_MAX_CHARS) return { revisao: revision, caminho: caminho ?? "", resumo: muralShape(valor), aviso: `O valor tem ${size.toLocaleString("pt-BR")} caracteres: leia partes menores pelo caminho.` }
    return { revisao: revision, caminho: caminho ?? "", valor }
}

/** Resumo de um mural para o modelo (sem conteúdo). */
export function muralToolSummary(mural: MuralSummaryDto, options: { selfAgentId?: string } = {}) {
    const others = mural.access.filter((agent) => agent.agentId !== options.selfAgentId)
    return {
        id: mural.id,
        nome: mural.name,
        descricao: mural.description,
        revisao: mural.revision,
        dadosBytes: mural.dataBytes,
        layout: mural.layoutEmpty ? "vazio" : mural.layoutSizes,
        ...(options.selfAgentId !== undefined
            ? { compartilhadoCom: others.map((agent) => agent.name) }
            : { agentes: mural.access.map((agent) => ({ id: agent.agentId, nome: agent.name, ...(agent.archived ? { arquivado: true } : {}) })) }),
    }
}
