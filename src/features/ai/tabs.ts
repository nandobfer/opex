import { Rocket } from "lucide-react"
import type { IntegrationTabDef } from "@nandobfer/integracoes/react"
import { createAiAgentRegistry, defineAiAgent, type AiAgentRequirements } from "@nandobfer/integracoes/ia/agents"
import { AGENT_CATALOG } from "@/features/agent-metrics/catalog"
import type { AiTab } from "./constants"

/**
 * Abas de Integrações › Agentes (`/integracoes/ia`, OPE-230): um agente por aba, na ordem, com os nomes (sem "Agente")
 * e os ícones do catálogo de agentes — os mesmos da sidebar (OPE-122). Os provedores ficam em "Provedores de IA".
 */
export const AI_EDITOR_TABS: readonly IntegrationTabDef<AiTab>[] = [
    ...AGENT_CATALOG.map((agent) => ({ id: agent.settingsTab, label: agent.navLabel, icon: agent.icon })),
    // Agente de Bootstrap (OPE-215): só a aba, fora do catálogo de agentes (sem item na sidebar nem página própria).
    { id: "agente-bootstrap", label: "Bootstrap", icon: Rocket },
]

/** Configurações salvas (`ai_feature_settings`) de cada aba de agente. Os rotineiros guardam a deles em `routine_agents`. */
const SETTINGS_KEYS: Record<AiTab, readonly string[]> = {
    "agente-opex": ["opex-agent"],
    "agente-maddox": ["maddox-agent"],
    "agente-secretario": ["secretary-agent"],
    orcamentista: ["budget-preview", "estimate-hours"],
    catalogador: ["task-summary", "task-tags", "plugin-version-summary"],
    "refinar-tarefa": ["task-refinement"],
    "desenvolvimento-agentico": ["agentic-dev"],
    "agente-arquiteto": ["architect-agent"],
    "agente-sentinela": ["sentinel-agent"],
    "agente-adversario": ["adversarial-agent"],
    "revisao-pr": ["pr-review"],
    "agente-mentor": ["adversarial-mentor"],
    // Guarda a dele em `prognostic_settings` (padrão e ajuste por épico).
    "agente-prognostico": [],
    rotineiros: [],
    "agente-bootstrap": ["project-bootstrap"],
}

/** Do que cada agente precisa do provedor: os de sessão longa só rodam no OpenCode; o Agente Opex executa as ferramentas do app. */
const REQUIREMENTS: Partial<Record<AiTab, AiAgentRequirements>> = {
    "agente-opex": { needsTools: true },
    "agente-maddox": { opencodeOnly: true },
    orcamentista: { allowJev: true },
    catalogador: { allowJev: true },
    // Agente Sentinela (OPE-232): o JEV pode dar a nota (o redator é modelo de texto).
    "agente-sentinela": { allowJev: true },
    "refinar-tarefa": { opencodeOnly: true },
    "desenvolvimento-agentico": { opencodeOnly: true },
    "agente-adversario": { opencodeOnly: true },
    "revisao-pr": { opencodeOnly: true },
    "agente-prognostico": { needsTools: true },
    "agente-bootstrap": { opencodeOnly: true },
}

/**
 * Agentes do Opex declarados no core de agentes da biblioteca (OPE-230): a lib não conhece os agentes do app. O id é a
 * aba de `/integracoes/ia`; usado pelo teste do hub "Agentes" e pela lista de usos de um provedor customizado.
 */
export const OPEX_AI_AGENTS = createAiAgentRegistry([
    ...AGENT_CATALOG.map((agent) =>
        defineAiAgent({ id: agent.settingsTab, label: agent.navLabel, role: agent.description, settingsKeys: SETTINGS_KEYS[agent.settingsTab], requirements: REQUIREMENTS[agent.settingsTab] }),
    ),
    defineAiAgent({ id: "agente-bootstrap", label: "Bootstrap", role: "Cria projetos novos a partir do catálogo de tecnologias", settingsKeys: SETTINGS_KEYS["agente-bootstrap"], requirements: REQUIREMENTS["agente-bootstrap"] }),
])
