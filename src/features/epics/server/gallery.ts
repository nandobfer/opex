import { needsAttention, nodeStateOf } from "../graph/delivery-state"
import { miniGraph } from "../graph/project"
import type { EpicGalleryDto, EpicGalleryItemDto } from "../graph/types"
import { buildEpicGraphs } from "./graph-view"
import { loadAllEpics } from "./service"

/** Galeria de épicos: resumo, mesas, pendências e o grafo mínimo da miniatura, numa leitura só. */
export async function listEpicGallery(): Promise<EpicGalleryDto> {
    const graphs = await buildEpicGraphs(await loadAllEpics())
    return {
        items: graphs.map(({ epic, nodes, edges, lastActivityAt }): EpicGalleryItemDto => {
            const deliveries = nodes.filter((node) => node.kind === "delivery")
            const { issue: _, ...summary } = epic
            return {
                ...summary,
                running: deliveries.filter((node) => node.workbench?.running).length,
                attention: deliveries.filter((node) => needsAttention(nodeStateOf(node))).length,
                lastActivityAt,
                graph: miniGraph(nodes, edges),
            }
        }),
        fetchedAt: new Date().toISOString(),
    }
}
