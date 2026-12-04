"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Pause, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useRoutineAgentStatus } from "../../hooks/useRoutineAgents"
import type { RoutineAgentDto } from "../../types"

/**
 * Pausar/Retomar (OPE-213) compartilhado pelo botão e pelo menu do cabeçalho (OPE-254): a mesma mutação, com
 * resposta otimista. `null` para agente arquivado (sem a ação) ou ainda carregando.
 */
export function useRoutinePauseAction(agent: Pick<RoutineAgentDto, "id" | "status"> | undefined) {
    const status = useRoutineAgentStatus()
    if (!agent || agent.status === "archived") return null
    const paused = agent.status === "paused"
    return { paused, pending: status.isPending, toggle: () => status.mutate({ id: agent.id, action: paused ? "resume" : "pause" }) }
}

export type RoutinePauseAction = NonNullable<ReturnType<typeof useRoutinePauseAction>>

/**
 * Pausar/Retomar o agente (OPE-213), na lista `/agentes-rotineiros` e na página do agente. Resposta otimista pelo
 * `useRoutineAgentStatus`; não aparece para agente arquivado. Com `action`, usa a ação (e a mutação) de quem a
 * passou: na página do agente, a mesma do menu do cabeçalho, para o pendente valer nos dois (OPE-254).
 */
export function RoutinePauseToggle({ agent, className, action: shared }: { agent: Pick<RoutineAgentDto, "id" | "status" | "title">; className?: string; action?: RoutinePauseAction | null }) {
    const own = useRoutinePauseAction(agent)
    const action = shared === undefined ? own : shared
    if (!action) return null
    const { paused, pending, toggle } = action
    return (
        <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn("h-9 gap-1.5", className)}
            disabled={pending}
            onClick={toggle}
            aria-label={`${paused ? "Retomar" : "Pausar"} o ${agent.title}`}
        >
            <AnimatePresence mode="wait" initial={false}>
                <motion.span key={paused ? "resume" : "pause"} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }} transition={{ duration: 0.15 }} className="inline-flex">
                    {paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
                </motion.span>
            </AnimatePresence>
            {paused ? "Retomar" : "Pausar"}
        </Button>
    )
}
