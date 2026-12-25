import type { EvolutionPlace } from "./evolution"
import { layoutGraph, layoutWaves, NODE_GAP, RANK_GAP, WAVE_HEADER, type GraphLayout, type LayoutNode, type NodeBox } from "./layout"
import type { GraphEdgeDto } from "./types"

/** Layout do épico com o bloco da evolução à direita (OPE-278, módulo puro). */

export interface EvolutionLayoutInput {
    /** Todos os cartões, inclusive análises e propostas. */
    boxes: readonly LayoutNode[]
    edges: readonly GraphEdgeDto[]
    places: ReadonlyMap<string, EvolutionPlace>
    waveOf: ReadonlyMap<string, number> | null
}

const START = 16
const bySlot = (a: { place: EvolutionPlace }, b: { place: EvolutionPlace }) => (a.place.slot < b.place.slot ? -1 : a.place.slot > b.place.slot ? 1 : 0)

/** Onde o bloco começa: depois de tudo o que já existe, no topo dele. */
function anchor(base: GraphLayout) {
    const boxes = [...base.values()]
    return {
        x: boxes.length ? Math.max(...boxes.map((box) => box.x + box.width)) + RANK_GAP : START,
        y: boxes.length ? Math.min(...boxes.map((box) => box.y)) : START,
        rank: boxes.length ? Math.max(...boxes.map((box) => box.rank)) + 1 : 0,
    }
}

/** Em camadas: cada análise com as propostas e tarefas dela, da mais antiga para a mais nova. */
function layoutLayers({ boxes, edges, places }: EvolutionLayoutInput): GraphLayout {
    const layout = new Map<string, NodeBox>(
        layoutGraph(
            boxes.filter(({ key }) => !places.has(key)),
            edges.filter(({ source, target }) => !places.has(source) && !places.has(target)),
        ),
    )
    const start = anchor(layout)
    const columns = new Map<string, { box: LayoutNode; place: EvolutionPlace }[]>()
    for (const box of boxes) {
        const place = places.get(box.key)
        if (!place) continue
        const key = `${place.group}:${place.column}`
        columns.set(key, [...(columns.get(key) ?? []), { box, place }])
    }
    const ordered = [...columns.values()].sort(([a], [b]) => a!.place.group - b!.place.group || a!.place.column - b!.place.column)
    let { x, rank } = start
    for (const members of ordered) {
        let { y } = start
        for (const { box } of members.sort(bySlot)) {
            layout.set(box.key, { key: box.key, width: box.width, height: box.height, x, y, rank })
            y += box.height + NODE_GAP
        }
        x += Math.max(...members.map(({ box }) => box.width)) + RANK_GAP
        rank++
    }
    return layout
}

/** Em ondas: as tarefas aprovadas ficam na onda delas, e uma coluna final traz cada análise seguida das propostas. */
function layoutEvolutionWaves({ boxes, edges, places, waveOf }: EvolutionLayoutInput, diagnostics: ReadonlySet<string>): GraphLayout {
    const layout = new Map<string, NodeBox>(
        layoutWaves(
            boxes.filter(({ key }) => !diagnostics.has(key)),
            edges.filter(({ source, target }) => !diagnostics.has(source) && !diagnostics.has(target)),
            waveOf!,
        ),
    )
    const { x, rank } = anchor(layout)
    let y = START + WAVE_HEADER
    const column = boxes.filter(({ key }) => diagnostics.has(key)).map((box) => ({ box, place: places.get(box.key)! }))
    for (const { box } of column.sort((a, b) => a.place.group - b.place.group || a.place.column - b.place.column || bySlot(a, b))) {
        layout.set(box.key, { key: box.key, width: box.width, height: box.height, x, y, rank })
        y += box.height + NODE_GAP
    }
    return layout
}

export const layoutEpic = (input: EvolutionLayoutInput, diagnostics: ReadonlySet<string>): GraphLayout => (input.waveOf ? layoutEvolutionWaves(input, diagnostics) : layoutLayers(input))

export const placesSignature = (places: ReadonlyMap<string, EvolutionPlace>) => [...places].map(([key, { group, column, slot }]) => `${key}@${group}:${column}:${slot}`).join("|")
