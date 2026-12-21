import { isPluginToolName } from "@/features/plugins/constants"
import { z } from "zod"
import { assertCatalog, availability, loadFeature, persistFeature } from "@/features/ai/server/settings"
import type { AiFeatureAvailability } from "@/features/ai/types"
import { getAiProvider } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { DomainError } from "@/lib/api/route"
import { LEGACY_OPEX_INSTRUCTION_LINES, OPEX_CREATE_TASK_INSTRUCTION, OPEX_DOCS_INSTRUCTION, OPEX_FEATURE } from "../constants"
import { normalizeHostDirectories } from "../host-terminal"
import { lockedMetaToolsIn, OPEX_META_TOOL_LOCKED_REASON } from "../dynamic-tools"
import { migrateLegacyToolSettings, type OpexToolMetaDto } from "../tool-tree"
import { DEFAULT_OPEX_AGENT_SETTINGS, opexAgentSettingsSchema, type OpexAgentSettings, type OpexMainModel, type OpexTitleModel } from "../schemas"
import type { OpexAgentSettingsDto } from "../types"

/**
 * Metadados das ferramentas do dono (import dinâmico: o registro importa serviços que leem esta configuração).
 * As ferramentas "Memória própria" (OPE-104) são montadas por turno, mas entram aqui para o dono ligar,
 * desligar e ajustar a confirmação delas (a política vale também no Maddox e nas mesas).
 */
async function toolMetas(): Promise<OpexToolMetaDto[]> {
    const [{ opexToolMetas }, { SELF_MEMORY_TOOL_METAS, SELF_MEMORY_TOOL_NAMES }] = await Promise.all([import("./tools/registry"), import("@/features/ai/self-memory")])
    const selfMemory: OpexToolMetaDto[] = SELF_MEMORY_TOOL_NAMES.map((name) => ({ name, group: "memories", ...SELF_MEMORY_TOOL_METAS[name], alwaysOn: false }))
    return [...opexToolMetas(), ...selfMemory]
}

export async function loadOpexSettings(): Promise<{ settings: OpexAgentSettings; isDefault: boolean; updatedAt: Date | null }> {
    // Configurações salvas antes de um campo novo existir recebem o padrão dele antes de validar.
    const metas = await toolMetas()
    return loadFeature<OpexAgentSettings>(OPEX_FEATURE, z.preprocess((saved) => withDefaults(saved, metas), opexAgentSettingsSchema), DEFAULT_OPEX_AGENT_SETTINGS)
}

/**
 * Completa a configuração salva com os padrões dos campos novos e converte o formato antigo (grupos
 * ligados/desligados + política geral de confirmação) para a seleção e confirmação por ferramenta.
 */
export function withDefaults(saved: unknown, metas: readonly OpexToolMetaDto[] = []): unknown {
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return saved
    const value = migrateLegacyToolSettings(saved as Record<string, unknown>, metas) as Partial<OpexAgentSettings>
    return {
        ...DEFAULT_OPEX_AGENT_SETTINGS,
        ...value,
        ...(typeof value.instructions === "string" ? { instructions: migrateOpexInstructions(value.instructions) } : {}),
        files: { ...DEFAULT_OPEX_AGENT_SETTINGS.files, ...(value.files ?? {}) },
        host: { ...DEFAULT_OPEX_AGENT_SETTINGS.host, ...(value.host ?? {}) },
    }
}

/**
 * Atualiza instruções já salvas: troca as frases padrão antigas exatas (criação pela prévia e arquivos
 * do chat) pelas novas e, quando o texto traz a frase padrão de criação de tarefa sem a regra da
 * documentação do app, acrescenta a regra logo depois. Texto editado à mão fica como está; aplicar de
 * novo não muda nada.
 */
export function migrateOpexInstructions(text: string): string {
    let next = text
    for (const { legacy, next: replacement } of LEGACY_OPEX_INSTRUCTION_LINES) next = next.split(legacy).join(replacement)
    if (!next.includes(OPEX_CREATE_TASK_INSTRUCTION) || next.includes(OPEX_DOCS_INSTRUCTION)) return next
    return next.replace(OPEX_CREATE_TASK_INSTRUCTION, `${OPEX_CREATE_TASK_INSTRUCTION}\n${OPEX_DOCS_INSTRUCTION}`)
}

export async function opexAvailability(settings: OpexAgentSettings): Promise<AiFeatureAvailability> {
    return availability({ enabled: settings.enabled, provider: settings.main.provider, model: settings.main.model }, '"Agente Opex"')
}

export async function getOpexSettings(): Promise<OpexAgentSettingsDto> {
    const { settings, isDefault, updatedAt } = await loadOpexSettings()
    return { settings, isDefault, availability: await opexAvailability(settings), updatedAt: updatedAt ? updatedAt.toISOString() : null, tools: await toolMetas() }
}

function normalizeMain(main: OpexMainModel): OpexMainModel {
    const supportsSampling = main.provider ? getAiProvider(main.provider).supportsSampling : false
    return {
        ...main,
        variant: main.variant || null,
        temperature: supportsSampling ? main.temperature : null,
        maxOutputTokens: supportsSampling ? main.maxOutputTokens : null,
    }
}

function normalizeTitle(title: OpexTitleModel): OpexTitleModel {
    if (!title.provider) return { provider: null, model: null, variant: null }
    return { ...title, variant: title.variant || null }
}

export function normalizeOpexSettings(input: OpexAgentSettings, metas: readonly OpexToolMetaDto[] = []): OpexAgentSettings {
    const known = new Map(metas.map((tool) => [tool.name, tool]))
    // Meta-ferramentas das ferramentas sob demanda (OPE-267): sempre ligadas e sem confirmação própria; nada é gravado.
    const locked = lockedMetaToolsIn([...input.disabledTools, ...Object.keys(input.confirmationOverrides)])
    if (locked.length) throw new DomainError(400, `${locked.join(", ")}: ${OPEX_META_TOOL_LOCKED_REASON}`, "OPEX_TOOL_LOCKED")
    if (metas.length) {
        // Ferramentas de plugin (OPE-172) podem estar descarregadas (plugin desligado): o ajuste fica guardado.
        const unknown = [...input.disabledTools, ...Object.keys(input.confirmationOverrides)].find((name) => !known.has(name) && !isPluginToolName(name))
        if (unknown) throw new DomainError(400, `Ferramenta desconhecida: ${unknown}`, "OPEX_TOOL_NOT_FOUND")
    }
    return {
        ...input,
        main: normalizeMain(input.main),
        title: normalizeTitle(input.title),
        host: { ...input.host, allowedDirectories: normalizeHostDirectories(input.host.allowedDirectories) },
        // Sempre ligadas nunca ficam desligadas; sem repetição.
        disabledTools: [...new Set(input.disabledTools)].filter((name) => !known.get(name)?.alwaysOn),
    }
}

/** Salva conferindo no catálogo os modelos e variantes do agente e do subagente de título. */
export async function saveOpexSettings(input: OpexAgentSettings, actorId: string): Promise<OpexAgentSettingsDto> {
    const next = normalizeOpexSettings(input, await toolMetas())
    await assertCatalog({ enabled: next.enabled, provider: next.main.provider, model: next.main.model, variant: next.main.variant, agent: null, temperature: null, maxOutputTokens: null })
    if (next.title.provider) {
        await assertCatalog({ enabled: next.enabled, provider: next.title.provider, model: next.title.model, variant: next.title.variant, agent: null, temperature: null, maxOutputTokens: null })
    }
    const before = await loadOpexSettings()
    await persistFeature(OPEX_FEATURE, next, actorId, before)
    return getOpexSettings()
}
