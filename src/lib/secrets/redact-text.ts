/**
 * Remoção de segredos de texto livre (módulo PURO). Usada no foco das memórias (OPE-117) e no que o Agente
 * Sentinela manda e recebe do redator ao explicar um desvio (OPE-238).
 */

export const SECRET_OMITTED = "[segredo]"

/** Padrões de credenciais comuns (tokens do Engramind e do Opex, Bearer, chaves de provedores, `KEY=valor`). */
const SECRET_PATTERNS: RegExp[] = [
    /\beng\.tk_[A-Za-z0-9]+\.[A-Za-z0-9._-]+/g,
    /\bmt_sys_[A-Za-z0-9_-]{8,}/g,
    /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
    /\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|PWD))\s*[=:]\s*("[^"]*"|'[^']*'|\S+)/g,
]

/** Remove segredos de um texto livre (o nome da variável de `KEY=valor` fica; o valor sai). */
export function redactSecretText(text: string): string {
    let out = text
    for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, (match, name: string | undefined) => (typeof name === "string" && /[=:]/.test(match) ? `${name}=${SECRET_OMITTED}` : SECRET_OMITTED))
    return out
}
