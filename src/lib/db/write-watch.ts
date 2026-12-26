import { Types, type Query, type Schema } from "mongoose"

/**
 * Acompanha, na memória deste processo, as gravações dos modelos que usam `trackWrites`. Responde na hora, sem consultar o banco,
 * se um documento pode ter mudado desde uma leitura: conta a gravação já concluída e a que ainda espera a resposta do banco.
 * Só guarda o que está em curso e o que uma observação aberta (`watchWrites`) precisa. O estado mora em `globalThis`: o Next pode
 * carregar o módulo em mais de um bundle do mesmo processo.
 */

type Filter = Record<string, unknown>

interface Store {
    inFlight: Map<object, Filter>
    watches: Set<Filter[]>
}

const STORE_KEY = Symbol.for("opex.write-watch")
const holder = globalThis as unknown as Record<symbol, Store | undefined>
const store = (): Store => (holder[STORE_KEY] ??= { inFlight: new Map(), watches: new Set() })

const WRITES = ["updateOne", "updateMany", "findOneAndUpdate", "deleteOne", "deleteMany"] as const

function settle(query: object): void {
    const { inFlight, watches } = store()
    const filter = inFlight.get(query)
    if (!filter) return
    inFlight.delete(query)
    for (const seen of watches) seen.push(filter)
}

/** Liga o acompanhamento num schema. Gravação com `timestamps: false` (anotação que não muda o estado do documento) não conta. */
export function trackWrites<T>(schema: Schema<T>): void {
    for (const operation of WRITES) {
        schema.pre(operation, function (this: Query<unknown, T>) {
            if (this.mongooseOptions().timestamps !== false) store().inFlight.set(this, this.getFilter())
        })
        schema.post(operation, function (this: Query<unknown, T>) {
            settle(this)
        })
        // Falhou: a gravação pode ter chegado ao banco, então conta do mesmo jeito.
        schema.post(operation, function (this: Query<unknown, T>, error: Error, _result: unknown, next: (error?: Error) => void) {
            settle(this)
            next(error)
        } as never)
    }
}

/** O filtro alcança algum destes documentos (`_id` ou `taskId`)? Filtro por outro campo ou por operador conta como sim. */
function reaches(filter: Filter, ids: string[]): boolean {
    return [filter._id, filter.taskId].every((value) => !(typeof value === "string" || value instanceof Types.ObjectId) || ids.includes(String(value)))
}

export interface WriteWatch {
    /** Marca o início de uma leitura: o que terminou antes dela já está no que será lido. */
    restart: () => void
    /** Algum destes documentos pode ter mudado desde o último `restart`. */
    touched: (ids: string[]) => boolean
    close: () => void
}

export function watchWrites(): WriteWatch {
    const { inFlight, watches } = store()
    const seen: Filter[] = []
    watches.add(seen)
    return {
        restart: () => void (seen.length = 0),
        touched: (ids) => [...inFlight.values(), ...seen].some((filter) => reaches(filter, ids)),
        close: () => void watches.delete(seen),
    }
}
