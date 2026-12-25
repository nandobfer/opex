"use client"

import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Loader2, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PROGNOSTIC_QUERY_KEY } from "@/features/prognostic-agent/constants"
import { useEpicDetail, useEpicMutations } from "../../hooks/useEpics"
import { ReopenEpicDialog } from "./ReopenEpicDialog"

/** Retomada junto de uma proposta: o épico encerrado só recebe tarefas depois dela, com o mesmo diálogo da página do épico. */
export function ResumeEpicButton({ epicId }: { epicId: string }) {
    const queryClient = useQueryClient()
    const [open, setOpen] = useState(false)
    const { data: epic, isFetching } = useEpicDetail(epicId, open)
    const { reopen } = useEpicMutations(epicId)
    const onSuccess = () => {
        setOpen(false)
        void queryClient.invalidateQueries({ queryKey: [PROGNOSTIC_QUERY_KEY] })
    }
    return (
        <>
            <Button type="button" size="sm" variant="outline" disabled={open && isFetching && !epic} onClick={() => setOpen(true)}>
                {open && isFetching && !epic ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : <RotateCcw aria-hidden />} Retomar desenvolvimento
            </Button>
            {epic && <ReopenEpicDialog epic={epic} open={open} pending={reopen.isPending} onClose={() => setOpen(false)} onConfirm={(reason) => reopen.mutate(reason, { onSuccess })} />}
        </>
    )
}
