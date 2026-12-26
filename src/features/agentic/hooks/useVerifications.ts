import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { canRetryDispatch, type Verification } from "../verification"
import { toast } from "sonner"

export function useVerifications(id: string, v: Verification) {
    const url = `/agentic/workbenches/${id}/verifications`
    const cache = useQueryClient()
    const history = useQuery({
        queryKey: ["agentic", "verifications", id, v.id, v.runAttempt],
        queryFn: async () => unwrapApi((await api.get<ApiResponse<Verification[]>>(url)).data),
    })
    const retry = useMutation({
        mutationFn: () => api.post(url, { id: v.id, runAttempt: v.runAttempt, dispatchAt: canRetryDispatch(v) ? v.dispatch?.at : undefined }),
        onSuccess: () => cache.invalidateQueries({ queryKey: ["agentic"] }),
        onError: () => toast.error("Não foi possível reexecutar. Confira a versão da mesa."),
    })
    return { history, retry }
}
