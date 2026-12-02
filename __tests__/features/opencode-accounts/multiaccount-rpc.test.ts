import { describe, expect, it, vi } from "vitest"
import type { OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { MultiaccountRpcFailure, refreshCredential } from "@/features/opencode-accounts/server/multiaccount-rpc"

const clientWith = (call: ReturnType<typeof vi.fn>) => ({ rpc: { call } }) as unknown as OpencodeClient

const failureOf = async (promise: Promise<unknown>) => {
    try {
        await promise
    } catch (error) {
        expect(error).toBeInstanceOf(MultiaccountRpcFailure)
        return (error as MultiaccountRpcFailure).detail
    }
    throw new Error("era esperada uma falha")
}

describe("RPC refresh do opencode-multiaccount", () => {
    it("chama o método refresh com o id e devolve só id, refreshed e expires", async () => {
        const call = vi.fn(async () => ({ output: { credentialID: "cred_a", refreshed: true, expires: 123, access: "nunca" } }))
        const result = await refreshCredential(clientWith(call), "cred_a")
        expect(call).toHaveBeenCalledWith({ rpcID: "nandobfer.opencode-multiaccount", method: "refresh", input: { credentialID: "cred_a" } }, expect.anything())
        expect(result).toEqual({ credentialID: "cred_a", refreshed: true, expires: 123 })
    })

    it("plugin antigo (sem o método) ou ausente é indisponível; erro declarado é regra", async () => {
        expect(await failureOf(refreshCredential(clientWith(vi.fn().mockRejectedValue({ _tag: "RpcError", type: "rpc.method_not_found", message: "x" })), "cred_a"))).toMatchObject({ kind: "unavailable" })
        expect(await failureOf(refreshCredential(clientWith(vi.fn().mockRejectedValue({ _tag: "RpcError", type: "refresh_failed", message: "x" })), "cred_a"))).toEqual({ kind: "rule", type: "refresh_failed", message: "x" })
    })
})
