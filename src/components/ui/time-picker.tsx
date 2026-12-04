"use client"

import { useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from "react"
import { Clock } from "lucide-react"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { maskTimeInput, nearestSlot, parseTypedTime } from "@/components/ui/time-input"
import { buildTimeSlots, timeToMinutes, TimeSlotList, type TimeSlotListProps } from "@/components/ui/time-slot-list"
import { cn } from "@/lib/utils"

export interface TimePickerProps extends Omit<TimeSlotListProps, "className" | "id" | "highlight"> {
    id?: string
    placeholder?: string
    className?: string
}

/**
 * Seletor de horário do app (combobox, OPE-253): campo digitável com máscara 24 h (`HH:mm`) no desenho
 * do `DatePicker` + popover com a `TimeSlotList`. Grava ao sair do campo ou no Enter; horário inválido
 * ou indisponível (`min`/`max`/`isDisabled`) volta ao valor anterior, assim como o Esc. Aceita minutos
 * fora do `step` da lista. Use no lugar de `<input type="time">`.
 */
export function TimePicker({ id, value, onChange, placeholder = "Selecionar horário", disabled, className, "aria-label": ariaLabel, "aria-labelledby": ariaLabelledby, ...list }: TimePickerProps) {
    const { min, max, step, isDisabled } = list
    const listId = `${useId()}-time-list`
    const inputRef = useRef<HTMLInputElement>(null)
    const anchorRef = useRef<HTMLDivElement>(null)
    const contentRef = useRef<HTMLDivElement>(null)
    const focusListOnOpen = useRef(false)
    const refocusOnClose = useRef(false)
    const [open, setOpen] = useState(false)
    const [draft, setDraftState] = useState(value)
    // O commit pode rodar no mesmo evento que mudou o rascunho (Esc seguido de blur): lê a ref, não o estado.
    const draftRef = useRef(value)
    const setDraft = (next: string) => {
        draftRef.current = next
        setDraftState(next)
    }
    const [synced, setSynced] = useState(value)
    if (synced !== value) {
        setSynced(value)
        setDraftState(value)
    }
    useLayoutEffect(() => {
        draftRef.current = value
    }, [value])
    const slots = useMemo(() => buildTimeSlots(min, max, step), [min, max, step])
    const highlight = draft !== value ? nearestSlot(slots, draft) : undefined

    const allowed = (time: string) => (!min || timeToMinutes(time) >= timeToMinutes(min)) && (!max || timeToMinutes(time) <= timeToMinutes(max)) && !isDisabled?.(time)

    const commit = () => {
        if (draftRef.current === value) return
        const time = parseTypedTime(draftRef.current)
        if (!time || !allowed(time)) {
            setDraft(value)
            return
        }
        setDraft(time)
        if (time !== value) onChange(time)
    }

    // Campo e lista são um controle só: o foco andar entre eles não confirma o rascunho.
    const insideControl = (target: EventTarget | null) => target instanceof Node && (anchorRef.current?.contains(target) || contentRef.current?.contains(target)) === true
    const commitOnLeave = (event: FocusEvent) => {
        if (!insideControl(event.relatedTarget)) commit()
    }

    const focusList = () => anchorRef.current?.ownerDocument.getElementById(listId)?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus()

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Enter") {
            event.preventDefault()
            commit()
            setOpen(false)
        } else if (event.key === "Escape") {
            setDraft(value)
        } else if (event.key === "ArrowDown") {
            event.preventDefault()
            if (open) focusList()
            else {
                focusListOnOpen.current = true
                setOpen(true)
            }
        }
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverAnchor asChild>
                <div
                    ref={anchorRef}
                    // No envoltório (campo + relógio): sair pelo relógio para fora do controle também grava.
                    onBlur={commitOnLeave}
                    className={cn(
                        "flex h-10 w-full items-center rounded-md border border-input bg-background text-sm shadow-sm transition-colors focus-within:ring-1 focus-within:ring-ring",
                        disabled && "cursor-not-allowed opacity-50",
                        className,
                    )}
                >
                    <PopoverTrigger asChild>
                        <button type="button" tabIndex={-1} disabled={disabled} aria-label="Abrir lista de horários" className="flex h-full shrink-0 items-center pl-3 pr-2 text-muted-foreground hover:text-foreground disabled:pointer-events-none">
                            <Clock className="h-4 w-4" aria-hidden />
                        </button>
                    </PopoverTrigger>
                    <input
                        ref={inputRef}
                        id={id}
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={5}
                        role="combobox"
                        aria-haspopup="listbox"
                        aria-autocomplete="none"
                        aria-expanded={open}
                        aria-controls={listId}
                        aria-label={ariaLabel}
                        aria-labelledby={ariaLabelledby}
                        disabled={disabled}
                        placeholder={placeholder}
                        value={draft}
                        onChange={(event) => {
                            setDraft(maskTimeInput(event.target.value))
                            setOpen(true)
                        }}
                        onClick={() => setOpen(true)}
                        onKeyDown={onKeyDown}
                        className="h-full min-w-0 flex-1 bg-transparent pr-3 font-normal tabular-nums text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
                    />
                </div>
            </PopoverAnchor>
            <PopoverContent
                ref={contentRef}
                onBlur={commitOnLeave}
                className="w-36 p-1"
                align="start"
                onOpenAutoFocus={(event) => {
                    event.preventDefault()
                    if (!focusListOnOpen.current) return
                    focusListOnOpen.current = false
                    requestAnimationFrame(focusList)
                }}
                onInteractOutside={(event) => {
                    if (event.target instanceof Node && anchorRef.current?.contains(event.target)) event.preventDefault()
                }}
                onEscapeKeyDown={() => {
                    refocusOnClose.current = true
                    setDraft(value)
                }}
                onCloseAutoFocus={(event) => {
                    event.preventDefault()
                    if (!refocusOnClose.current) return
                    refocusOnClose.current = false
                    inputRef.current?.focus()
                }}
            >
                <TimeSlotList
                    {...list}
                    id={listId}
                    highlight={highlight}
                    aria-label={ariaLabel}
                    aria-labelledby={ariaLabelledby}
                    value={value}
                    className="border-0"
                    onChange={(next) => {
                        refocusOnClose.current = true
                        setDraft(next)
                        onChange(next)
                        setOpen(false)
                    }}
                />
            </PopoverContent>
        </Popover>
    )
}
