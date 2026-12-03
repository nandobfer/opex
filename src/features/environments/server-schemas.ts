import { z } from "zod"
import { classifyPrivateKey, FINGERPRINT_PATTERN } from "@/lib/ssh/private-key"
import { environmentsSettingsSchema } from "./schemas"

/** Servidores dos ambientes (OPE-241): contrato da tela, da API e das ferramentas do Agente Opex (puro). */

export const SERVER_KINDS = ["opex", "custom"] as const
export type ServerKind = (typeof SERVER_KINDS)[number]

export const SERVER_AUTH_KINDS = ["key", "password"] as const
export type ServerAuthKind = (typeof SERVER_AUTH_KINDS)[number]
export const SERVER_AUTH_LABELS: Record<ServerAuthKind, string> = { key: "Chave privada", password: "Senha" }

/** Campos secretos (cifrados no banco; só o "Visualizar" do dono os mostra). */
export const SERVER_SECRET_FIELDS = ["password", "privateKey", "passphrase"] as const
export type ServerSecretField = (typeof SERVER_SECRET_FIELDS)[number]
export const SERVER_SECRET_LABELS: Record<ServerSecretField, string> = { password: "senha", privateKey: "chave privada", passphrase: "passphrase" }

export const serverHostSchema = z
    .string()
    .trim()
    .min(1, "Informe o host (IP ou nome) do servidor")
    .max(253)
    .regex(/^[A-Za-z0-9.:_-]+$/, "Informe só o host ou o IP (ex.: 192.168.0.64), sem usuário, porta ou protocolo")
export const serverUserSchema = z
    .string()
    .trim()
    .min(1, "Informe o usuário SSH")
    .max(64)
    .regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/, "Usuário inválido: use letras, números, _, . ou -")
export const serverPortSchema = z.number({ message: "Informe a porta SSH" }).int("A porta é um número inteiro").min(1, "Porta entre 1 e 65535").max(65535, "Porta entre 1 e 65535")
export const serverNameSchema = z.string().trim().min(2, "Informe um nome com ao menos 2 letras").max(80, "Nome com até 80 letras")
export const hostFingerprintSchema = z.string().trim().regex(FINGERPRINT_PATTERN, "Impressão digital inválida (esperado SHA256:…)")

const privateKeyField = z
    .string()
    .max(32_000, "Chave grande demais")
    .optional()
    .superRefine((value, ctx) => {
        if (!value) return
        const check = classifyPrivateKey(value)
        if (!check.ok) ctx.addIssue({ code: "custom", message: check.message })
    })

/**
 * Cadastro de um servidor. Segredos vazios ou ausentes mantêm o valor salvo (edição); `clearPassphrase` tira a
 * passphrase salva. `hostFingerprint` é a impressão digital confiada (o Testar conexão preenche).
 */
export const environmentServerInputSchema = z.object({
    name: serverNameSchema,
    host: serverHostSchema,
    port: serverPortSchema,
    username: serverUserSchema,
    authKind: z.enum(SERVER_AUTH_KINDS),
    password: z.string().max(1000, "Senha grande demais").optional(),
    privateKey: privateKeyField,
    privateKeyFileName: z.string().trim().max(200).nullable().optional(),
    passphrase: z.string().max(1000, "Passphrase grande demais").optional(),
    hostFingerprint: hostFingerprintSchema.nullable(),
    /** Destino (`host:porta`, `serverTargetKey`) que confirmou uma impressão digital nova; outro destino é recusado ao salvar. */
    hostFingerprintTarget: z.string().trim().max(300).nullable().optional(),
    settings: environmentsSettingsSchema,
    /** Versão editada (`updatedAt` lido pelo formulário ou pela ferramenta): outra gravação no meio dá 409. */
    expectedUpdatedAt: z.string().trim().max(40).nullable().optional(),
})
export type EnvironmentServerInput = z.infer<typeof environmentServerInputSchema>

/** Chave de um destino (`host:porta`, host em minúsculas): a confiança numa impressão digital vale só para ele. */
export const serverTargetKey = (host: string | null | undefined, port: number | null | undefined) => `${(host ?? "").trim().toLowerCase()}:${port ?? ""}`

/** O que já está salvo (para a regra da credencial na edição). */
export interface SavedCredential {
    authKind: ServerAuthKind
    hasPassword: boolean
    hasPrivateKey: boolean
}

/**
 * Credencial exigida: no Novo, a do tipo escolhido; na edição, só ao trocar o tipo de autenticação (os segredos
 * do tipo anterior são apagados). Devolve a mensagem e o campo, ou `null`.
 */
export function credentialProblem(input: Pick<EnvironmentServerInput, "authKind" | "password" | "privateKey">, saved: SavedCredential | null): { field: "password" | "privateKey"; message: string } | null {
    const provided = input.authKind === "key" ? Boolean(input.privateKey?.trim()) : Boolean(input.password)
    if (provided) return null
    const kept = saved && saved.authKind === input.authKind && (input.authKind === "key" ? saved.hasPrivateKey : saved.hasPassword)
    if (kept) return null
    // Edição sem trocar o tipo e ainda sem credencial (ex.: Servidor do Opex incompleto): salva e fica incompleto.
    if (saved && saved.authKind === input.authKind) return null
    return input.authKind === "key" ? { field: "privateKey", message: "Envie a chave privada SSH do servidor" } : { field: "password", message: "Informe a senha SSH do usuário" }
}

/** Schema do formulário (o mesmo da API) com a regra da credencial do que está salvo. */
export function environmentServerFormSchema(saved: SavedCredential | null) {
    return environmentServerInputSchema.superRefine((value, ctx) => {
        const problem = credentialProblem(value, saved)
        if (problem) ctx.addIssue({ code: "custom", path: [problem.field], message: problem.message })
    })
}

/** `POST /api/environments/servers/test`: o rascunho do formulário, o servidor salvo (segredos vazios = os salvos) e a impressão a confiar. */
export const serverTestSchema = z.object({
    server: environmentServerInputSchema,
    serverId: z.string().trim().min(1).nullable().optional(),
    trustFingerprint: hostFingerprintSchema.nullable().optional(),
})
export type ServerTestInput = z.infer<typeof serverTestSchema>

export const inspectKeySchema = z.object({
    privateKey: z.string().min(1, "Envie a chave privada").max(32_000, "Chave grande demais"),
    passphrase: z.string().max(1000).optional(),
})
export type InspectKeyInput = z.infer<typeof inspectKeySchema>

export const revealSecretSchema = z.object({ field: z.enum(SERVER_SECRET_FIELDS, { message: "Campo inválido" }) })
export type RevealSecretInput = z.infer<typeof revealSecretSchema>
