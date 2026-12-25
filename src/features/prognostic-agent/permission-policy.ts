/**
 * Permissões da sessão no OpenCode do host (módulo PURO): tudo é negado e só as leituras do MCP da própria análise são
 * liberadas. Vale a última regra que casa. A sessão criada é relida e comparada com esta lista antes de receber a primeira
 * mensagem: qualquer diferença bloqueia a análise.
 */

export interface PermissionRule {
    action: string
    resource: string
    effect: "allow" | "deny" | "ask"
}

export const hostToolName = (server: string, tool: string) => `${server}_${tool}`

export const sessionPermissions = (server: string, tools: readonly string[]): PermissionRule[] => [
    { action: "*", resource: "*", effect: "deny" },
    ...tools.map((tool): PermissionRule => ({ action: hostToolName(server, tool), resource: "*", effect: "allow" })),
]

/** Mesmas regras, na mesma ordem e sem nenhuma a mais. */
export function samePermissions(expected: readonly PermissionRule[], actual: readonly Partial<PermissionRule>[] | null | undefined): boolean {
    return actual?.length === expected.length && expected.every((rule, index) => rule.action === actual[index]?.action && rule.resource === actual[index]?.resource && rule.effect === actual[index]?.effect)
}

export const isOwnTool = (name: string, server: string, tools: readonly string[]) => tools.some((tool) => name === hostToolName(server, tool))

export const PERMISSION_REJECT_MESSAGE = "Esta análise só pode usar as leituras oferecidas pelo Opex. Continue com elas e entregue o relatório."
