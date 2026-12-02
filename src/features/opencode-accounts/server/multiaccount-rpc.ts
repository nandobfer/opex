import type { OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { MULTIACCOUNT_RPC_ID, MULTIACCOUNT_RPC_METHODS, MULTIACCOUNT_RPC_TIMEOUT_MS } from "../constants"
import { credentialRefreshSchema, rotationStateListSchema, rotationStateSchema, type CredentialRefresh, type RotationState } from "../types"

/**
 * RPC `nandobfer.opencode-multiaccount` do plugin opencode-multiaccount (≥ 0.3.0) no `opencode serve`.
 * Chamado sem `location`: o `ctx.storage` do plugin é o mesmo em todas as locations (conferido no host
 * na OPE-224). Só ids e instantes trafegam; nenhum segredo.
 */

/** `unavailable`: plugin ausente, inativo ou sem o RPC (versão antiga). `rule`: erro declarado pelo plugin. */
export type MultiaccountRpcError =
    | { kind: "unavailable"; message: string }
    | { kind: "rule"; type: string; message: string }
    | { kind: "failed"; message: string }

export class MultiaccountRpcFailure extends Error {
    constructor(readonly detail: MultiaccountRpcError) {
        super(detail.message)
        this.name = "MultiaccountRpcFailure"
    }
}

const UNAVAILABLE_TYPES = new Set(["rpc.unavailable", "rpc.method_not_found", "rpc.not_found"])

/** Classifica o erro do `@opencode/client` (`RpcError` com `type`, `NotFound`, transporte...). */
export function classifyMultiaccountError(error: unknown): MultiaccountRpcError {
    const value = (error ?? {}) as { _tag?: unknown; type?: unknown; message?: unknown; status?: unknown }
    const message = typeof value.message === "string" ? value.message : error instanceof Error ? error.message : String(error)
    const tag = typeof value._tag === "string" ? value._tag : ""
    const type = typeof value.type === "string" ? value.type : ""
    if (tag === "RpcError" && type && !type.startsWith("rpc.")) return { kind: "rule", type, message }
    if ((tag === "RpcError" && UNAVAILABLE_TYPES.has(type)) || /NotFound/.test(tag) || value.status === 404) return { kind: "unavailable", message }
    return { kind: "failed", message }
}

type RpcInput = Parameters<OpencodeClient["rpc"]["call"]>[0]["input"]

async function callRpc(client: OpencodeClient, method: string, input: RpcInput): Promise<unknown> {
    try {
        const result = await client.rpc.call({ rpcID: MULTIACCOUNT_RPC_ID, method, input }, { signal: AbortSignal.timeout(MULTIACCOUNT_RPC_TIMEOUT_MS) })
        return result.output
    } catch (error) {
        throw new MultiaccountRpcFailure(classifyMultiaccountError(error))
    }
}

function parse<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, output: unknown): T {
    const parsed = schema.safeParse(output)
    if (!parsed.success) throw new MultiaccountRpcFailure({ kind: "unavailable", message: "Resposta inesperada do plugin opencode-multiaccount" })
    return parsed.data
}

/** Estado de todas as integrações com credenciais (ordem, excluídas, ativa e cooldowns). */
export async function readRotationStates(client: OpencodeClient): Promise<RotationState[]> {
    return parse(rotationStateListSchema, await callRpc(client, MULTIACCOUNT_RPC_METHODS.state, {})).integrations
}

export async function writeRotationOrder(client: OpencodeClient, integrationID: string, order: readonly string[]): Promise<RotationState> {
    return parse(rotationStateSchema, await callRpc(client, MULTIACCOUNT_RPC_METHODS.setOrder, { integrationID, order: [...order] }))
}

/**
 * Renova agora uma credencial OAuth vencida (plugin ≥ 0.4.0, OPE-237): o plugin chama o `resolve` do OpenCode, que roda
 * o refresh do provedor e grava o token novo. Volta só o vencimento; erros declarados (`not_renewable`,
 * `refresh_failed`…) chegam como `rule` e plugin sem o método como `unavailable`.
 */
export async function refreshCredential(client: OpencodeClient, credentialID: string): Promise<CredentialRefresh> {
    return parse(credentialRefreshSchema, await callRpc(client, MULTIACCOUNT_RPC_METHODS.refresh, { credentialID }))
}

export async function writeRotationSelection(client: OpencodeClient, integrationID: string, credentialID: string, selected: boolean): Promise<RotationState> {
    return parse(rotationStateSchema, await callRpc(client, MULTIACCOUNT_RPC_METHODS.setSelected, { integrationID, credentialID, selected }))
}
