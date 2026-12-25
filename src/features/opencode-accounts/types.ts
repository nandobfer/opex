import { z } from "zod"
import type { FormField } from "@opencode/client"
import { OPENCODE_ACCOUNT_LABEL_MAX } from "./constants"

/** Contratos das contas dos providers do OpenCode (tela e API). Nenhum DTO carrega segredos. */

/** Campo de formulário de um método de login, como o OpenCode descreve (ex.: tipo de deploy do GitHub). */
export type OpencodeFormField = FormField

export type OpencodeAuthMethodDto =
    | { kind: "key"; id: "key"; label: string; fields: OpencodeFormField[] }
    | { kind: "oauth"; id: string; label: string; fields: OpencodeFormField[] }
    | { kind: "command"; id: string; label: string; command: string[] }

export interface OpencodeAccountDto {
    id: string
    label: string
    /** `external`: credencial mantida fora do OpenCode (OpenCode 2.4). */
    method: "key" | "oauth" | "external"
    /** Conta ativa: a que o OpenCode usa agora. */
    active: boolean
    /** Mensagem do OpenCode quando a conta precisa ser autenticada de novo. */
    needsAuth: string | null
    /** Em uso: entra na rotação do opencode-multiaccount (sem o plugin, só a ativa). */
    inRotation: boolean
    /** Cooldown por rate limit (429) vigente, com o fim em epoch ms. */
    cooldown: OpencodeAccountCooldownDto | null
}

export interface OpencodeAccountCooldownDto {
    until: number
    /** Origem do fim: `retry-after`, `reset-header` (headers do provedor) ou `default`. */
    source: string
}

/** Rotação do plugin opencode-multiaccount para o provider. */
export interface OpencodeRotationDto {
    available: boolean
    /** O plugin existe, mas a leitura falhou agora. */
    failed?: true
    /** Aviso em pt-BR quando indisponível. */
    reason: string | null
}

export interface OpencodeEnvConnectionDto {
    name: string
    needsAuth: string | null
}

export interface OpencodeAuthProviderDto {
    /** Id da integração no OpenCode (ex.: `anthropic`). */
    id: string
    name: string
    /** Providers do OpenCode que usam esta integração. */
    providers: string[]
    methods: OpencodeAuthMethodDto[]
    /** Variáveis de ambiente que o OpenCode aceita para este provider (somente leitura aqui). */
    envNames: string[]
    accounts: OpencodeAccountDto[]
    envConnections: OpencodeEnvConnectionDto[]
    activeAccountId: string | null
    connected: boolean
    rotation: OpencodeRotationDto
}

export type OpencodeLoginStatus = "pending" | "complete" | "failed" | "expired"

export interface OpencodeLoginStatusDto {
    status: OpencodeLoginStatus
    message: string | null
}

export interface OpencodeOauthAttemptDto {
    attemptId: string
    url: string
    instructions: string
    /** `code`: o usuário cola o código; `auto`: o OpenCode conclui sozinho (código de dispositivo). */
    mode: "auto" | "code"
    expiresAt: number
}

export interface OpencodeCommandAttemptDto {
    attemptId: string
    expiresAt: number
}

const formValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])
export const formAnswerInputSchema = z.record(z.string(), formValueSchema)
export type OpencodeFormAnswer = z.infer<typeof formAnswerInputSchema>

const labelSchema = z.string().trim().max(OPENCODE_ACCOUNT_LABEL_MAX, `Use até ${OPENCODE_ACCOUNT_LABEL_MAX} caracteres`).optional()

export const keyConnectSchema = z.object({
    key: z.string().trim().min(1, "Informe a chave"),
    label: labelSchema,
    answer: formAnswerInputSchema.optional(),
})
export type KeyConnectInput = z.infer<typeof keyConnectSchema>

export const oauthStartSchema = z.object({
    methodId: z.string().min(1),
    label: labelSchema,
    answer: formAnswerInputSchema.optional(),
})
export type OauthStartInput = z.infer<typeof oauthStartSchema>

export const oauthCompleteSchema = z.object({ code: z.string().trim().min(1, "Cole o código recebido") })
export type OauthCompleteInput = z.infer<typeof oauthCompleteSchema>

export const commandStartSchema = z.object({ methodId: z.string().min(1), label: labelSchema })
export type CommandStartInput = z.infer<typeof commandStartSchema>

export const renameAccountSchema = z.object({
    label: z.string().trim().min(1, "Informe o nome da conta").max(OPENCODE_ACCOUNT_LABEL_MAX, `Use até ${OPENCODE_ACCOUNT_LABEL_MAX} caracteres`),
})
export type RenameAccountInput = z.infer<typeof renameAccountSchema>

export const rotationOrderSchema = z.object({
    order: z.array(z.string().min(1)).min(1, "Informe a ordem das contas").max(200),
})
export type RotationOrderInput = z.infer<typeof rotationOrderSchema>

export const rotationSelectionSchema = z.object({ selected: z.boolean() })
export type RotationSelectionInput = z.infer<typeof rotationSelectionSchema>

/** Estado da rotação de uma integração, como o RPC do plugin devolve (só ids e instantes). */
export const rotationStateSchema = z.object({
    integrationID: z.string(),
    configured: z.boolean(),
    order: z.array(z.string()),
    excluded: z.array(z.string()),
    activeID: z.string().nullable(),
    cooldowns: z.array(z.object({ credentialID: z.string(), until: z.number(), source: z.string() })),
})
export type RotationState = z.infer<typeof rotationStateSchema>

export const rotationStateListSchema = z.object({ version: z.string(), integrations: z.array(rotationStateSchema) })

/* ---------- Exportar / Importar (OPE-237): JSON do `opencode auth export` / `auth import` ---------- */

/** Limite de contas num arquivo de importação. */
export const OPENCODE_IMPORT_MAX_ENTRIES = 500

const requiredText = (message: string) => z.string({ error: message }).min(1, message)
const metadataSchema = z.record(z.string(), z.json(), { error: "Os metadados precisam ser um objeto" }).optional()

/** Valor da credencial como o OpenCode exporta (`CredentialValue`): chave, OAuth ou externa. */
export const exportedCredentialValueSchema = z.discriminatedUnion(
    "type",
    [
        z.object({ type: z.literal("key"), key: requiredText("Informe a chave"), metadata: metadataSchema }),
        z.object({
            type: z.literal("oauth"),
            methodID: requiredText("Informe o método de login (methodID)"),
            refresh: z.string({ error: "Informe o refresh token" }),
            access: z.string({ error: "Informe o access token" }),
            expires: z
                .number({ error: "Informe a validade (expires) em milissegundos" })
                .min(0, "A validade (expires) não pode ser negativa")
                // Maior instante que uma data do JavaScript representa (ex.: expires em nanossegundos é recusado).
                .max(8.64e15, "A validade (expires) precisa estar em milissegundos"),
            metadata: metadataSchema,
        }),
        z.object({ type: z.literal("external"), methodID: requiredText("Informe o método (methodID)"), metadata: metadataSchema }),
    ],
    { error: "Tipo de credencial desconhecido: use key, oauth ou external" },
)

/** Uma conta do JSON do `opencode auth export` (`CredentialEntry`). */
export const exportedCredentialSchema = z.object(
    {
        id: requiredText("Informe o id da conta"),
        integrationID: requiredText("Informe o provider (integrationID)"),
        label: z.string({ error: "O nome da conta (label) precisa ser texto" }).max(OPENCODE_ACCOUNT_LABEL_MAX, `Use até ${OPENCODE_ACCOUNT_LABEL_MAX} caracteres no nome`).default(""),
        active: z.boolean({ error: "O campo active precisa ser verdadeiro ou falso" }).default(false),
        value: exportedCredentialValueSchema,
    },
    { error: "Cada conta precisa ser um objeto" },
)
export type ExportedCredential = z.infer<typeof exportedCredentialSchema>

/** O arquivo inteiro: a lista de contas. */
export const exportFileSchema = z
    .array(exportedCredentialSchema, { error: "O JSON precisa ser uma lista de contas, como o opencode auth export gera" })
    .max(OPENCODE_IMPORT_MAX_ENTRIES, `Importe até ${OPENCODE_IMPORT_MAX_ENTRIES} contas por vez`)

/** Corpo das rotas de pré-visualização e de importação. */
export const importBodySchema = z.object({
    entries: exportFileSchema.min(1, "Nenhuma conta para importar"),
    /** Ids das contas OAuth com "Renovar imediatamente": gravadas com o token de acesso vencido. */
    renew: z.array(z.string().min(1, "Id inválido"), { error: "A lista de renovação precisa ser uma lista de ids" }).max(OPENCODE_IMPORT_MAX_ENTRIES).default([]),
})
export type ImportBody = z.infer<typeof importBodySchema>

/**
 * `new`: não existe no OpenCode; `update`: existe e muda (valor mais novo ou rótulo); `unchanged`: já está igual (ou a do
 * OpenCode é mais recente); `unknown_provider`: o OpenCode não conhece o provider; `duplicate`: repetida no arquivo;
 * `id_conflict`: o id já pertence a uma conta de outro provider no OpenCode (não importada).
 */
export type OpencodeImportStatus = "new" | "update" | "unchanged" | "unknown_provider" | "duplicate" | "id_conflict"

/** Item da pré-visualização: nunca carrega o valor da credencial. */
export interface OpencodeImportItemDto {
    /** Posição no arquivo (chave estável da lista e da remoção). */
    key: number
    /** Id da conta no arquivo. */
    id: string
    integrationId: string
    providerName: string
    label: string
    method: ExportedCredential["value"]["type"]
    methodLabel: string
    status: OpencodeImportStatus
    /** Explicação curta da situação (ex.: "A conta do OpenCode é mais recente"). */
    note: string | null
    /** Nome atual no OpenCode quando a conta casou por conteúdo com outro nome. */
    existingLabel: string | null
    /** O que muda (nomes, sem valores): "chave", "tokens", "rótulo"… */
    changes: string[]
    /** Vencimento do token de acesso no arquivo (só OAuth; `0` = não expira). */
    expiresAt: number | null
    /** Vencimento do token de acesso da conta atual no OpenCode (OAuth que casou). */
    currentExpiresAt: number | null
    /** OAuth com refresh token e que expira: pode ser gravada com o token vencido para o OpenCode renovar. */
    renewable: boolean
}

export interface OpencodeExportDto {
    /** JSON igual ao do `opencode auth export` (contém segredos: só vai à tela do dono que pediu). */
    json: string
    count: number
    providers: string[]
}

export interface OpencodeImportFailureDto {
    id: string
    label: string
    message: string
}

export interface OpencodeImportResultDto {
    created: number
    updated: number
    unchanged: number
    /** Contas com o token renovado na importação ("Renovar", pelo RPC `refresh` do plugin). */
    renewed: number
    /** Contas importadas cuja renovação falhou: ficaram com o token do arquivo. */
    renewFailed: OpencodeImportFailureDto[]
    /** Contas gravadas vencidas sem o plugin ≥ 0.4.0: o OpenCode renova na primeira chamada. */
    renewDeferred: number
    failed: OpencodeImportFailureDto[]
}

/** Resposta do RPC `refresh` do opencode-multiaccount: só o vencimento, nunca o token. */
export const credentialRefreshSchema = z.object({ credentialID: z.string(), refreshed: z.boolean(), expires: z.number() })
export type CredentialRefresh = z.infer<typeof credentialRefreshSchema>
