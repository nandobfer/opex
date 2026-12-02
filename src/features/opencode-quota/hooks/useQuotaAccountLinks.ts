"use client"

import { useCallback } from "react"
import type { OpencodeQuotaDto, QuotaProviderDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"
import { useOpencodeAccounts, useOpencodeAccountsRealtime } from "@/features/opencode-accounts/hooks/useOpencodeAccounts"
import { matchQuotaAccount, type QuotaAccountLink } from "../logic"

export type QuotaAccountResolver = (provider: Pick<QuotaProviderDto, "id" | "name">, account: string | null) => QuotaAccountLink | null

/**
 * Contas do OpenCode ligadas às contas da quota (botão de ativar, OPE-224/OPE-234). Só consulta com a
 * quota `ok`; falha ou carregamento das contas → nenhum botão, e a quota segue igual.
 */
export function useQuotaAccountLinks(data: OpencodeQuotaDto | undefined): QuotaAccountResolver {
    const accounts = useOpencodeAccounts(data?.state === "ok")
    useOpencodeAccountsRealtime()
    const rows = accounts.data
    return useCallback((provider, account) => (Array.isArray(rows) ? matchQuotaAccount(provider, account, rows) : null), [rows])
}
