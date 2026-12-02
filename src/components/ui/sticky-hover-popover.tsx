"use client"

import { useEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { CTRL_ENTER_SCOPE_ATTR } from "@/components/ctrl-enter-submit"
import { usePortalContainer } from "@/components/ui/portal-container"
import { cn } from "@/lib/utils"

/**
 * Controles fora do painel cujo clique não conta como "fora" (ex.: "Citar no campo de resposta", que insere a
 * citação no campo do painel aberto e precisa dele aberto).
 */
export const KEEP_POPOVER_OPEN_ATTR = "data-keep-popover-open"

/** Como o painel abriu: o hover e o foco por Tab não roubam o foco; o clique leva o foco ao campo. */
type OpenedBy = "hover" | "focus" | "touch" | "external"

export interface StickyHoverPopoverProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    /** Gatilho (o botão). Fica dentro da âncora, que recebe hover, foco e toque. */
    trigger: ReactNode
    children: ReactNode
    /** Nome acessível do painel. */
    label: string
    /** Bloqueia a abertura (hover, foco e toque); um painel já aberto continua aberto. */
    disabled?: boolean
    /**
     * Toque no gatilho com o painel fechado abre o painel em vez de acionar o botão (sem hover, é a forma
     * de chegar ao conteúdo; ex.: "Informações adicionais" do Implementar).
     */
    touchOpensInsteadOfClick?: boolean
    side?: "top" | "bottom" | "left" | "right"
    align?: "start" | "center" | "end"
    className?: string
    testId?: string
}

/**
 * Painel ancorado num botão que **abre no hover** (na hora), no foco por teclado e no toque e **só fecha** com
 * clique fora, Esc ou pelo próprio conteúdo (OPE-245): sair com o cursor ou perder o foco não fecha. Controlado
 * (`open`/`onOpenChange`), não modal (cliques fora seguem para o alvo) e animado com Framer Motion. O clique no
 * próprio gatilho não conta como "fora". O painel é um escopo de Ctrl+Enter (o conteúdo vai para um portal).
 */
export function StickyHoverPopover({ open, onOpenChange, trigger, children, label, disabled = false, touchOpensInsteadOfClick = false, side = "top", align = "end", className, testId }: StickyHoverPopoverProps) {
    const reduceMotion = useReducedMotion() ?? false
    const container = usePortalContainer()
    const anchorRef = useRef<HTMLSpanElement>(null)
    const openedBy = useRef<OpenedBy>("external")
    const pointerDown = useRef<string | null>(null)

    // Fechado, a próxima abertura sem hover/foco/toque é do consumidor (clique no botão): leva o foco ao campo.
    useEffect(() => {
        if (!open) openedBy.current = "external"
    }, [open])

    const openBy = (reason: OpenedBy) => {
        if (disabled || open) return
        openedBy.current = reason
        onOpenChange(true)
    }

    const anchorHandlers = {
        onPointerEnter: (event: PointerEvent) => {
            if (event.pointerType !== "touch") openBy("hover")
        },
        onPointerDown: (event: PointerEvent) => {
            pointerDown.current = event.pointerType || "mouse"
        },
        onFocus: () => {
            // Foco vindo de um clique é do clique; só o foco por teclado abre aqui.
            if (pointerDown.current === null) openBy("focus")
        },
        onBlur: () => {
            pointerDown.current = null
        },
        onClickCapture: (event: MouseEvent) => {
            const touch = pointerDown.current === "touch"
            pointerDown.current = null
            if (touch && touchOpensInsteadOfClick && !open && !disabled) {
                event.preventDefault()
                event.stopPropagation()
                openBy("touch")
            }
        },
    }

    return (
        <PopoverPrimitive.Root open={open} onOpenChange={(next) => (next ? undefined : onOpenChange(false))}>
            <PopoverPrimitive.Anchor asChild>
                <span ref={anchorRef} className="inline-flex" {...anchorHandlers}>
                    {trigger}
                </span>
            </PopoverPrimitive.Anchor>
            <AnimatePresence>
                {open && (
                    <PopoverPrimitive.Portal forceMount container={container}>
                        <PopoverPrimitive.Content
                            forceMount
                            asChild
                            side={side}
                            align={align}
                            sideOffset={8}
                            collisionPadding={12}
                            aria-label={label}
                            onOpenAutoFocus={(event) => {
                                event.preventDefault()
                                if (openedBy.current === "hover" || openedBy.current === "focus") return
                                const content = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
                                content?.querySelector<HTMLElement>("textarea, input")?.focus()
                            }}
                            onCloseAutoFocus={(event) => event.preventDefault()}
                            onFocusOutside={(event) => event.preventDefault()}
                            onPointerDownOutside={(event) => {
                                const target = event.target instanceof Node ? event.target : null
                                if (target && anchorRef.current?.contains(target)) event.preventDefault()
                                else if (target instanceof Element && target.closest(`[${KEEP_POPOVER_OPEN_ATTR}]`)) event.preventDefault()
                            }}
                        >
                            <motion.div
                                initial={{ opacity: 0, y: side === "top" ? 6 : -6, scale: 0.97 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: side === "top" ? 4 : -4, scale: 0.97, transition: { duration: reduceMotion ? 0 : 0.15 } }}
                                transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
                                style={{ transformOrigin: "var(--radix-popover-content-transform-origin)" }}
                                className={cn("z-50 w-[min(32rem,var(--radix-popover-content-available-width))] rounded-lg border bg-popover p-3 text-popover-foreground shadow-2xl shadow-primary/10 outline-none", className)}
                                data-testid={testId}
                                {...{ [CTRL_ENTER_SCOPE_ATTR]: "" }}
                            >
                                {children}
                            </motion.div>
                        </PopoverPrimitive.Content>
                    </PopoverPrimitive.Portal>
                )}
            </AnimatePresence>
        </PopoverPrimitive.Root>
    )
}
