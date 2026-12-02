/** @vitest-environment happy-dom */

import React from "react"
import { AxiosError, AxiosHeaders } from "axios"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

/** Hooks do Exportar / Importar (OPE-237): rotas chamadas, releitura da aba e falha parcial. */
const mocks = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), api: { post: mocks.post, get: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))

import { OPENCODE_ACCOUNTS_QUERY_KEY } from "@/features/opencode-accounts/hooks/useOpencodeAccounts"
import { importFailureResult, useExportOpencodeAccounts, useImportOpencodeAccounts, usePreviewOpencodeImport } from "@/features/opencode-accounts/hooks/useOpencodeAccountsTransfer"

const entry = { id: "cred_a", integrationID: "anthropic", label: "Pessoal", active: true, value: { type: "key" as const, key: "sk" } }

function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue(undefined)
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    return { wrapper, invalidate }
}

const failure = (data: unknown) => new AxiosError("falhou", "ERR_BAD_RESPONSE", undefined, undefined, { data, status: 502, statusText: "Bad Gateway", headers: {}, config: { headers: new AxiosHeaders() } })

beforeEach(() => vi.clearAllMocks())

describe("hooks do Exportar / Importar", () => {
    it("exportar e pré-visualizar chamam as rotas sem prefixo /api e não mexem no cache", async () => {
        const { wrapper, invalidate } = setup()
        mocks.post.mockResolvedValueOnce({ data: { success: true, data: { json: "[]", count: 1, providers: ["anthropic"] } } })
        const exporting = renderHook(() => useExportOpencodeAccounts(), { wrapper })
        await act(async () => {
            await exporting.result.current.mutateAsync()
        })
        expect(mocks.post).toHaveBeenCalledWith("/ai/providers/opencode/accounts/export")
        mocks.post.mockResolvedValueOnce({ data: { success: true, data: [{ key: 0 }] } })
        const preview = renderHook(() => usePreviewOpencodeImport(), { wrapper })
        await act(async () => {
            await preview.result.current.mutateAsync([entry])
        })
        expect(mocks.post).toHaveBeenLastCalledWith("/ai/providers/opencode/accounts/import/preview", { entries: [entry] })
        expect(invalidate).not.toHaveBeenCalled()
    })

    it("importar relê a lista da aba e os modelos, com sucesso ou com falha", async () => {
        const { wrapper, invalidate } = setup()
        mocks.post.mockResolvedValueOnce({ data: { success: true, data: { created: 1, updated: 0, unchanged: 0, renewed: 1, failed: [] } } })
        const { result } = renderHook(() => useImportOpencodeAccounts(), { wrapper })
        act(() => result.current.mutate({ entries: [entry], renew: ["cred_a"] }))
        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: OPENCODE_ACCOUNTS_QUERY_KEY }))
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ["ai", "models", "opencode"] })
        expect(mocks.post).toHaveBeenCalledWith("/ai/providers/opencode/accounts/import", { entries: [entry], renew: ["cred_a"] })

        invalidate.mockClear()
        mocks.post.mockRejectedValueOnce(failure({ success: false, error: "x", code: "OPENCODE_IMPORT_FAILED" }))
        act(() => result.current.mutate({ entries: [entry], renew: ["cred_a"] }))
        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: OPENCODE_ACCOUNTS_QUERY_KEY }))
    })

    it("importFailureResult só lê o resultado parcial do 502 OPENCODE_IMPORT_FAILED", () => {
        const details = { created: 1, updated: 0, unchanged: 0, failed: [{ id: "cred_a", label: "Pessoal", message: "x" }] }
        expect(importFailureResult(failure({ success: false, error: "x", code: "OPENCODE_IMPORT_FAILED", details }))).toEqual(details)
        expect(importFailureResult(failure({ success: false, error: "x", code: "OPENCODE_ERROR", details }))).toBeNull()
        expect(importFailureResult(failure({ success: false, error: "x", code: "OPENCODE_IMPORT_FAILED", details: { failed: "?" } }))).toBeNull()
        expect(importFailureResult(new Error("rede"))).toBeNull()
    })
})
