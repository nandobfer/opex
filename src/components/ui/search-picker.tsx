"use client"

import { useId, useMemo, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react"
import Fuse, { type FuseOptionKey } from "fuse.js"
import { AnimatePresence, motion } from "framer-motion"
import { Check, Loader2, Plus, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

const MAX_VISIBLE = 100

export interface SearchPickerProps<T> {
    /** Elemento que abre a busca (botão ou campo); recebe o estado aberto/fechado do popover. */
    trigger: ReactElement
    items: readonly T[]
    getKey: (item: T) => string
    /** Conteúdo da opção (foto, nome, preço...). `state.searching`: há termo (ex.: mostrar o caminho na árvore). */
    renderItem: (item: T, state: { searching: boolean; selected: boolean }) => ReactNode
    onPick: (item: T) => void
    /**
     * Busca LOCAL (fuse.js, tolera erro de digitação) nestes campos. Sem `searchKeys`, a lista não é
     * filtrada aqui: use `onSearchChange` para buscar no servidor.
     */
    searchKeys?: FuseOptionKey<T>[]
    /** Filtro local próprio (ex.: trecho sem acento), no lugar da busca tolerante do fuse.js. */
    filterItems?: (items: readonly T[], term: string) => T[]
    /**
     * Ordena as opções ANTES da busca (ex.: repositórios usados recentemente primeiro). Sem termo,
     * essa é a ordem da lista; com termo, o fuse.js reordena por relevância e a ordenação de entrada
     * decide os empates. Memoize a função para não recriar o índice a cada render.
     */
    orderItems?: (items: readonly T[]) => T[]
    /**
     * Itens fixados no topo (ex.: modelos favoritos). Diferente de `orderItems`, vale DEPOIS da busca:
     * com termo, os fixados que casam vêm antes dos demais (cada bloco na ordem de relevância), e o
     * corte de itens visíveis acontece depois, para nenhum fixado ficar de fora.
     */
    pinFirst?: (item: T) => boolean
    /**
     * Ação à direita da opção (ex.: estrela de favorito). Fica FORA do botão da opção: clicar nela não
     * escolhe o item nem fecha a lista.
     */
    renderItemAction?: (item: T) => ReactNode
    onSearchChange?: (term: string) => void
    onOpenChange?: (open: boolean) => void
    /**
     * Ao fechar, recebe o evento de restauração de foco no gatilho. Ex.: quem escolheu um item e vai
     * devolver o foco para outro campo chama `event.preventDefault()` para o gatilho não retomá-lo.
     */
    onCloseAutoFocus?: (event: Event) => void
    /** Motivo do bloqueio (vira dica da opção) ou `false` quando a opção pode ser escolhida. */
    disabledReason?: (item: T) => string | false
    loading?: boolean
    fetching?: boolean
    disabled?: boolean
    placeholder?: string
    searchLabel: string
    listLabel: string
    emptyText: string
    emptySearchText: string
    loadingText?: string
    align?: "start" | "center" | "end"
    /** Popover na largura do gatilho (campo de largura total) em vez de largura fixa. */
    matchTriggerWidth?: boolean
    /** Conteúdo fixo abaixo da lista (ex.: link "Ver todas"). */
    footer?: ReactNode
    /** Classe do popover (largura). */
    contentClassName?: string
    /**
     * Seleção múltipla: chaves marcadas (a opção mostra a marca e `aria-checked`). Combine com
     * `closeOnPick={false}` para a lista ficar aberta enquanto o usuário marca e desmarca.
     */
    selectedKeys?: readonly string[]
    /** Fecha ao escolher (padrão). Em seleção múltipla, `false`. */
    closeOnPick?: boolean
    /**
     * Árvore: chave do pai de cada item (os itens vêm na ordem de leitura, pai antes dos filhos). Sem
     * busca, as opções aparecem recuadas por nível (`getDepth`); com busca, os ancestrais de cada
     * resultado continuam visíveis, para o resultado não perder o contexto.
     */
    getParentKey?: (item: T) => string | null
    getDepth?: (item: T) => number
    /**
     * Opção de criar com o termo digitado (ex.: "Criar repositório «nome»"), no fim da lista, também pelo
     * teclado. Só aparece com termo e quando `visible` (padrão: sempre) aceita o termo.
     */
    createOption?: { label: (term: string) => ReactNode; onCreate: (term: string) => void; visible?: (term: string) => boolean }
    /** Abre a lista ao montar (ex.: o diálogo cuja primeira ação é escolher, OPE-257). */
    defaultOpen?: boolean
}

/**
 * Busca com lista em popover para escolher UM item de uma lista grande (produto, oferta, item da
 * oferta): campo de busca, opções ricas com entrada/saída animadas, ↑/↓ + Enter para escolher e
 * Esc para fechar. Fecha e limpa a busca ao escolher. A ordem das opções é a recebida, salvo
 * `orderItems` (ex.: uso recente).
 */
/** Separação estável: os itens fixados primeiro, cada bloco na ordem recebida. */
export function pinItemsFirst<T>(items: readonly T[], isPinned: (item: T) => boolean): T[] {
    const pinned: T[] = []
    const rest: T[] = []
    for (const item of items) (isPinned(item) ? pinned : rest).push(item)
    return [...pinned, ...rest]
}

/**
 * Resultados de busca numa árvore com os ancestrais de cada um (na ordem original), para o resultado
 * aparecer dentro do seu caminho.
 */
export function withAncestors<T>(ordered: readonly T[], found: readonly T[], getKey: (item: T) => string, getParentKey: (item: T) => string | null): T[] {
    const byKey = new Map(ordered.map((item) => [getKey(item), item]))
    const keep = new Set<string>()
    for (const item of found) {
        let key: string | null = getKey(item)
        while (key && !keep.has(key)) {
            keep.add(key)
            const node = byKey.get(key)
            key = node ? getParentKey(node) : null
        }
    }
    return ordered.filter((item) => keep.has(getKey(item)))
}

export function SearchPicker<T>({
    trigger,
    items,
    getKey,
    renderItem,
    onPick,
    searchKeys,
    filterItems,
    orderItems,
    pinFirst,
    renderItemAction,
    onSearchChange,
    onOpenChange,
    onCloseAutoFocus,
    disabledReason,
    loading,
    fetching,
    disabled,
    placeholder = "Buscar...",
    searchLabel,
    listLabel,
    emptyText,
    emptySearchText,
    loadingText = "Carregando…",
    align = "start",
    matchTriggerWidth,
    footer,
    contentClassName,
    selectedKeys,
    closeOnPick = true,
    getParentKey,
    getDepth,
    createOption,
    defaultOpen = false,
}: SearchPickerProps<T>) {
    const listId = useId()
    const [open, setOpen] = useState(defaultOpen)
    const [term, setTerm] = useState("")
    const [active, setActive] = useState(-1)
    const ordered = useMemo(() => (orderItems ? orderItems(items) : items), [items, orderItems])
    const fuse = useMemo(() => (searchKeys ? new Fuse([...ordered], { keys: searchKeys, threshold: 0.35, ignoreLocation: true }) : null), [ordered, searchKeys])
    const query = term.trim()
    const visible = useMemo(() => {
        const found = filterItems ? filterItems(ordered, query) : fuse && query ? fuse.search(query).map((result) => result.item) : [...ordered]
        const shaped = getParentKey && query ? withAncestors(ordered, found, getKey, getParentKey) : found
        return (pinFirst ? pinItemsFirst(shaped, pinFirst) : shaped).slice(0, MAX_VISIBLE)
    }, [filterItems, fuse, ordered, query, pinFirst, getParentKey, getKey])
    const selectedSet = useMemo(() => (selectedKeys ? new Set(selectedKeys) : null), [selectedKeys])
    const showCreate = Boolean(createOption && query && (createOption.visible?.(query) ?? true))
    const createIndex = visible.length
    const optionCount = visible.length + (showCreate ? 1 : 0)

    const changeTerm = (next: string) => {
        setTerm(next)
        setActive(-1)
        onSearchChange?.(next)
    }
    const changeOpen = (next: boolean) => {
        setOpen(next)
        setActive(-1)
        if (!next) changeTerm("")
        onOpenChange?.(next)
    }
    const pick = (item: T) => {
        if (disabledReason?.(item)) return
        onPick(item)
        if (closeOnPick) changeOpen(false)
    }
    const create = () => {
        if (!createOption || !query) return
        createOption.onCreate(query)
        changeOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing || loading || fetching || disabled) return
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault()
            if (optionCount === 0) return
            const step = event.key === "ArrowDown" ? 1 : -1
            setActive((current) => (current + step + optionCount) % optionCount)
        } else if (event.key === "Enter") {
            event.preventDefault()
            if (showCreate && active === createIndex) return create()
            const available = visible.filter((item) => !disabledReason?.(item))
            const item = visible[active] ?? (query || available.length === 1 ? available[0] : undefined)
            if (item) pick(item)
            else if (showCreate) create()
        }
    }
    const optionDomId = (index: number) => `${listId}-opt-${index}`

    return (
        <Popover open={open} onOpenChange={changeOpen}>
            <PopoverTrigger asChild disabled={disabled}>
                {trigger}
            </PopoverTrigger>
            <PopoverContent align={align} onCloseAutoFocus={onCloseAutoFocus} className={cn("p-0", matchTriggerWidth ? "w-[var(--radix-popover-trigger-width)] min-w-[min(420px,calc(100vw-2rem))]" : "w-[min(420px,calc(100vw-2rem))]", contentClassName)}>
                <div className="flex items-center gap-2 border-b px-3">
                    <Search className="h-4 w-4 text-muted-foreground" aria-hidden />
                    <Input
                        value={term}
                        onChange={(event) => changeTerm(event.target.value)}
                        onKeyDown={onKeyDown}
                        placeholder={placeholder}
                        className="border-0 px-0 shadow-none focus-visible:ring-0"
                        aria-label={searchLabel}
                        aria-controls={listId}
                        aria-activedescendant={active >= 0 ? optionDomId(active) : undefined}
                        autoFocus
                    />
                    {fetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />}
                </div>
                <ul id={listId} className="max-h-72 overflow-y-auto p-1" role="listbox" aria-label={listLabel}>
                    <AnimatePresence initial={false}>
                        {visible.map((item, index) => {
                            const reason = disabledReason?.(item) || undefined
                            const action = renderItemAction?.(item)
                            const checked = selectedSet ? selectedSet.has(getKey(item)) : undefined
                            const depth = getDepth ? getDepth(item) : 0
                            const option = (
                                <button
                                    type="button"
                                    id={optionDomId(index)}
                                    role="option"
                                    aria-selected={index === active}
                                    aria-checked={checked}
                                    data-depth={getDepth ? depth : undefined}
                                    aria-disabled={reason ? true : undefined}
                                    disabled={Boolean(reason)}
                                    title={reason}
                                    onMouseEnter={action ? undefined : () => setActive(index)}
                                    onClick={() => pick(item)}
                                    className={cn(
                                        "flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted",
                                        index === active && "bg-muted",
                                        reason && "cursor-not-allowed opacity-50 hover:bg-transparent",
                                        action && "pr-10",
                                    )}
                                    style={depth ? { paddingLeft: `${0.5 + depth * 1}rem` } : undefined}
                                >
                                    {selectedSet && (
                                        <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-primary/60", checked && "bg-primary text-primary-foreground")} aria-hidden>
                                            {checked && <Check className="h-3 w-3" />}
                                        </span>
                                    )}
                                    {renderItem(item, { searching: Boolean(query), selected: Boolean(checked) })}
                                </button>
                            )
                            return (
                                <motion.li
                                    key={getKey(item)}
                                    layout="position"
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 0.12 }}
                                    className={action ? "relative" : undefined}
                                    onMouseEnter={action ? () => setActive(index) : undefined}
                                >
                                    {option}
                                    {action && <div className="absolute top-1/2 right-1 -translate-y-1/2">{action}</div>}
                                </motion.li>
                            )
                        })}
                    </AnimatePresence>
                    {showCreate && createOption && (
                        <motion.li key="__create" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12 }}>
                            <button
                                type="button"
                                id={optionDomId(createIndex)}
                                role="option"
                                aria-selected={active === createIndex}
                                data-create-option
                                onMouseEnter={() => setActive(createIndex)}
                                onClick={create}
                                className={cn("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-primary hover:bg-muted", active === createIndex && "bg-muted")}
                            >
                                <Plus className="h-4 w-4 shrink-0" aria-hidden />
                                <span className="min-w-0 truncate">{createOption.label(query)}</span>
                            </button>
                        </motion.li>
                    )}
                    {!loading && visible.length === 0 && !showCreate && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{query ? emptySearchText : emptyText}</li>}
                    {loading && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{loadingText}</li>}
                </ul>
                {footer && <div className="border-t p-1">{footer}</div>}
            </PopoverContent>
        </Popover>
    )
}
