/**
 * Coleção em memória com o subconjunto de Mongoose usado pelos serviços da integração GitHub
 * (find/findOne/findById/create/updateOne/updateMany/findOneAndUpdate/deleteOne/exists/
 * countDocuments/bulkWrite/distinct). Filtros: igualdade, `$in`, `$nin`, `$ne`, comparações, `$elemMatch`, `$and` e `$or` (topo); `$set` e `$unset`
 * aceitam caminhos com pontos (`pr.lastReviewId`) e `sort` aceita campo com pontos.
 */

export type Doc = Record<string, unknown>

/** Transação de um cliente do banco: segura os documentos que gravou até ser desfeita. */
class MemorySession {
    private held: (() => void)[] = []
    private open = false
    startTransaction() {
        this.open = true
    }
    inTransaction = () => this.open
    hold(release: () => void) {
        this.held.push(release)
    }
    async abortTransaction() {
        this.open = false
        for (const release of this.held.splice(0)) release()
    }
    endSession = () => this.abortTransaction()
}

let seq = 0
export const fakeId = () => (++seq).toString(16).padStart(24, "0")

function matchValue(actual: unknown, expected: unknown): boolean {
    if (expected instanceof RegExp) return typeof actual === "string" && expected.test(actual)
    if (expected && typeof expected === "object" && !Array.isArray(expected) && !(expected instanceof Date)) {
        const ops = expected as Record<string, unknown>
        // Número e texto que não é data são comparados como estão (`coverage: 0.5`, prefixo de URL).
        const asTime = (value: unknown) => {
            if (typeof value === "number") return value
            if (typeof value === "string" && !/^\d{4}-\d{2}/.test(value)) return value
            return value instanceof Date ? value.getTime() : new Date(value as string).getTime()
        }
        const actualTime = actual == null ? null : asTime(actual)
        // ObjectId x string: compara pelo texto (como o Mongo, que converte o id do filtro).
        const same = (value: unknown) => value === actual || (value != null && actual != null && typeof value !== "boolean" && String(value) === String(actual))
        // Campo array: basta um elemento estar na lista (como no Mongo).
        const inList = (value: unknown) => (ops.$in as unknown[]).some((item) => item === value || (item != null && value != null && typeof item !== "boolean" && String(item) === String(value)))
        // Só `string`: é o único tipo que os serviços testados filtram.
        if ("$type" in ops) return ops.$type === "string" && typeof actual === "string"
        if ("$elemMatch" in ops) return Array.isArray(actual) && actual.some((item) => matches(item as Doc, ops.$elemMatch as Doc))
        if ("$in" in ops && !(Array.isArray(actual) ? actual.some(inList) : (ops.$in as unknown[]).some(same))) return false
        // Objeto é comparado pelo conteúdo (`{}`), como no Mongo.
        const isObject = (value: unknown) => value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype
        if ("$nin" in ops && (ops.$nin as unknown[]).some((item) => item === actual || (isObject(item) && isObject(actual) && JSON.stringify(item) === JSON.stringify(actual)))) return false
        // Campo array: nenhum elemento pode ser o valor (como no Mongo).
        if ("$ne" in ops && ((actual ?? null) === ops.$ne || (Array.isArray(actual) && actual.includes(ops.$ne)))) return false
        if ("$exists" in ops) {
            const present = actual !== undefined && actual !== null
            if (Boolean(ops.$exists) !== present) return false
        }
        if ("$lte" in ops && !(actualTime !== null && actualTime <= asTime(ops.$lte))) return false
        if ("$gte" in ops && !(actualTime !== null && actualTime >= asTime(ops.$gte))) return false
        if ("$lt" in ops && !(actualTime !== null && actualTime < asTime(ops.$lt))) return false
        if ("$gt" in ops && !(actualTime !== null && actualTime > asTime(ops.$gt))) return false
        if ("$in" in ops || "$nin" in ops || "$ne" in ops || "$exists" in ops || "$lte" in ops || "$gte" in ops || "$lt" in ops || "$gt" in ops) return true
    }
    // Data: igualdade exata (como o Mongo), não pelo texto (que só tem segundos).
    if (expected instanceof Date) return actual != null && new Date(actual as string | Date).getTime() === expected.getTime()
    if (Array.isArray(actual) && !Array.isArray(expected)) return actual.includes(expected)
    return (actual ?? null) === (expected ?? null) || String(actual) === String(expected)
}

/**
 * Resolve um caminho com pontos (`memberships.clientId`) num documento. Ao entrar num array, aplica
 * o restante do caminho a cada elemento e devolve a lista de valores (semântica de array do Mongo).
 */
function getPath(doc: Doc, path: string): unknown {
    const parts = path.split(".")
    let current: unknown = doc
    for (let index = 0; index < parts.length; index++) {
        // Índice numérico (`plans.2`): o elemento daquela posição, como no Mongo.
        if (Array.isArray(current) && /^\d+$/.test(parts[index]!)) {
            current = current[Number(parts[index])]
            continue
        }
        if (Array.isArray(current)) {
            const rest = parts.slice(index).join(".")
            return current.flatMap((item) => {
                const value = getPath(item as Doc, rest)
                return value === undefined ? [] : [value]
            })
        }
        if (current == null) return undefined
        current = (current as Doc)[parts[index]!]
    }
    return current
}

const matches = (doc: Doc, filter: Doc): boolean =>
    Object.entries(filter).every(([key, value]) => {
        if (key === "$or") return (value as Doc[]).some((branch) => matches(doc, branch))
        if (key === "$and") return (value as Doc[]).every((branch) => matches(doc, branch))
        return matchValue(getPath(doc, key), value)
    })

/** Grava um valor num caminho com pontos, criando os objetos intermediários. */
function setPath(doc: Doc, path: string, value: unknown): void {
    const parts = path.split(".")
    let current = doc
    for (const part of parts.slice(0, -1)) {
        // Copia o objeto intermediário: cópias já devolvidas pelo `find` não mudam por tabela.
        current[part] = current[part] != null && typeof current[part] === "object" ? { ...(current[part] as Doc) } : {}
        current = current[part] as Doc
    }
    current[parts.at(-1)!] = value
}

/** Remove um caminho com pontos (`previewBuild.job`); sem o objeto intermediário, não faz nada. */
function unsetPath(doc: Doc, path: string): void {
    const parts = path.split(".")
    let current = doc
    for (const part of parts.slice(0, -1)) {
        if (current[part] == null || typeof current[part] !== "object") return
        current[part] = { ...(current[part] as Doc) }
        current = current[part] as Doc
    }
    delete current[parts.at(-1)!]
}

function applyUpdate(doc: Doc, update: Doc, inserting: boolean): void {
    const ops = update as { $set?: Doc; $setOnInsert?: Doc; $addToSet?: Doc; $inc?: Record<string, number>; $unset?: Doc; $pull?: Doc; $push?: Doc; $max?: Doc }
    if (!ops.$set && !ops.$setOnInsert && !ops.$addToSet && !ops.$inc && !ops.$unset && !ops.$pull && !ops.$push && !ops.$max) Object.assign(doc, update)
    for (const [key, value] of Object.entries(ops.$set ?? {})) setPath(doc, key, value)
    if (inserting && ops.$setOnInsert) Object.assign(doc, ops.$setOnInsert)
    // Caminho com pontos (`usage.inputTokens`) como o Mongo: soma no campo aninhado.
    for (const [key, value] of Object.entries(ops.$inc ?? {})) setPath(doc, key, ((getPath(doc, key) as number | null | undefined) ?? 0) + value)
    for (const [key, value] of Object.entries(ops.$max ?? {})) if (doc[key] == null || (doc[key] as number) < (value as number)) doc[key] = value
    for (const key of Object.keys(ops.$unset ?? {})) unsetPath(doc, key)
    for (const [key, value] of Object.entries(ops.$push ?? {})) {
        // `{ $each: [...] }` acrescenta todos, como no Mongo.
        const each = value !== null && typeof value === "object" && "$each" in (value as Doc) ? ((value as { $each: unknown[] }).$each ?? []) : [value]
        const list = [...(Array.isArray(doc[key]) ? (doc[key] as unknown[]) : []), ...each]
        // `$slice` negativo guarda só os últimos, como no Mongo.
        const keep = value !== null && typeof value === "object" ? (value as { $slice?: number }).$slice : undefined
        doc[key] = keep !== undefined && keep < 0 ? list.slice(keep) : list
    }
    for (const [key, value] of Object.entries(ops.$addToSet ?? {})) {
        const list = Array.isArray(doc[key]) ? (doc[key] as unknown[]) : []
        const each = value !== null && typeof value === "object" && "$each" in (value as Doc) ? (value as { $each: unknown[] }).$each : [value]
        const known = (item: unknown) => list.some((own) => own === item || (own instanceof Date && item instanceof Date && own.getTime() === item.getTime()))
        for (const item of each) if (!known(item)) list.push(item)
        doc[key] = list
    }
    for (const [key, value] of Object.entries(ops.$pull ?? {})) {
        const list = Array.isArray(doc[key]) ? (doc[key] as unknown[]) : []
        const isDoc = value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)
        doc[key] = list.filter((item) => (isDoc ? !matches(item as Doc, value as Doc) : !matchValue(item, value)))
    }
}

function query<T>(result: () => T) {
    let sorter: ((list: Doc[]) => Doc[]) | null = null
    let max: number | null = null
    let offset = 0
    let slices: [string, number][] = []
    const resolve = () => {
        const value = result() as unknown
        if (!Array.isArray(value)) return value as T
        let list = [...(value as Doc[])]
        if (sorter) list = sorter(list)
        if (offset > 0) list = list.slice(offset)
        if (max !== null) list = list.slice(0, max)
        return list.map((doc) => ({ ...doc, ...Object.fromEntries(slices.map(([field, size]) => [field, ((doc[field] as unknown[]) ?? []).slice(size)])) })) as T
    }
    const chain = {
        sort: (spec: Record<string, 1 | -1>) => {
            const norm = (v: unknown) => (v instanceof Date ? v.getTime() : v)
            sorter = (list) =>
                list.sort((a, b) => {
                    // O campo seguinte desempata o anterior.
                    for (const [field, dir] of Object.entries(spec)) {
                        const av = norm(getPath(a, field))
                        const bv = norm(getPath(b, field))
                        if (av !== bv) return (av as number) > (bv as number) ? dir : -dir
                    }
                    return 0
                })
            return chain
        },
        // A projeção devolve o documento inteiro; só o `$slice` negativo (últimos itens de um array) é aplicado.
        select: (spec?: unknown) => {
            if (spec && typeof spec === "object") slices = Object.entries(spec as Record<string, { $slice?: number } | number>).flatMap(([field, rule]) => (typeof rule === "object" && typeof rule.$slice === "number" ? [[field, rule.$slice] as [string, number]] : []))
            return chain
        },
        maxTimeMS: () => chain,
        limit: (n: number) => {
            max = n
            return chain
        },
        skip: (n: number) => {
            offset = n
            return chain
        },
        lean: async () => resolve(),
        catch: () => chain,
        then: (onFulfilled: (value: T) => unknown, onRejected?: (error: unknown) => unknown) => Promise.resolve().then(resolve).then(onFulfilled, onRejected),
    }
    return chain
}

export function memoryModel() {
    const docs: Doc[] = []
    const locks = new Map<Doc, { freed: Promise<void>; free: () => void }>()
    const first = (filter: Doc, sort?: Record<string, 1 | -1>) => {
        const found = docs.filter((doc) => matches(doc, filter))
        if (sort) {
            const [[field, dir]] = Object.entries(sort)
            const norm = (v: unknown) => (v instanceof Date ? v.getTime() : v)
            found.sort((a, b) => {
                const av = norm(a[field!])
                const bv = norm(b[field!])
                if (av === bv) return 0
                return (av as number) > (bv as number) ? dir! : -dir!
            })
        }
        return found[0] ?? null
    }
    const updateOne = async (filter: Doc, update: Doc, options?: { upsert?: boolean }) => {
        let found = docs.find((doc) => matches(doc, filter))
        // Documento travado por uma transação: a gravação de fora espera, como no Mongo.
        while (found && locks.has(found)) {
            await locks.get(found)!.freed
            found = docs.find((doc) => matches(doc, filter))
        }
        if (found) {
            applyUpdate(found, update, false)
            return { matchedCount: 1, upsertedCount: 0, modifiedCount: 1 }
        }
        if (options?.upsert) {
            const doc: Doc = { _id: fakeId(), createdAt: new Date(), updatedAt: new Date(), ...Object.fromEntries(Object.entries(filter).filter(([, value]) => typeof value !== "object" || value === null)) }
            applyUpdate(doc, update, true)
            docs.push(doc)
            return { matchedCount: 0, upsertedCount: 1, modifiedCount: 0 }
        }
        return { matchedCount: 0, upsertedCount: 0, modifiedCount: 0 }
    }
    /** Gravação dentro de uma transação que será desfeita: trava o documento e devolve o que havia nele. */
    const lockOne = async (filter: Doc, session: MemorySession) => {
        const found = docs.find((doc) => matches(doc, filter))
        if (!found) return null
        if (locks.has(found)) throw Object.assign(new Error("WriteConflict"), { hasErrorLabel: (label: string) => label === "TransientTransactionError" })
        let resolve = () => {}
        const freed = new Promise<void>((done) => (resolve = done))
        const lock = {
            freed,
            free: () => {
                if (locks.get(found) === lock) locks.delete(found)
                resolve()
            },
        }
        locks.set(found, lock)
        session.hold(lock.free)
        return { ...found }
    }
    return {
        docs,
        find: (filter: Doc = {}) => query(() => docs.filter((doc) => matches(doc, filter))),
        findOne: (filter: Doc = {}) => {
            let spec: Record<string, 1 | -1> | undefined
            const chain = {
                sort: (value: Record<string, 1 | -1>) => {
                    spec = value
                    return chain
                },
                collation: () => chain,
                select: () => chain,
                lean: async () => {
                    const found = first(filter, spec)
                    return found ? { ...found } : null
                },
            }
            return chain
        },
        findById: (id: string) => query(() => {
            const found = docs.find((doc) => String(doc._id) === String(id))
            return found ? { ...found } : null
        }),
        create: async (doc: Doc) => {
            const created = { _id: fakeId(), createdAt: new Date(), updatedAt: new Date(), ...doc }
            docs.push(created)
            return { ...created, toObject: () => ({ ...created }) }
        },
        insertMany: async (items: Doc[]) => {
            const created = items.map((doc) => ({ _id: fakeId(), createdAt: new Date(), updatedAt: new Date(), ...doc }))
            docs.push(...created)
            return created.map((doc) => ({ ...doc }))
        },
        updateOne,
        bulkWrite: async (operations: { updateOne?: { filter: Doc; update: Doc; upsert?: boolean }; replaceOne?: { filter: Doc; replacement: Doc; upsert?: boolean } }[]) => {
            const total = { upsertedCount: 0, modifiedCount: 0 }
            for (const { updateOne: item, replaceOne } of operations) {
                if (replaceOne) {
                    const index = docs.findIndex((doc) => matches(doc, replaceOne.filter))
                    const next = { ...replaceOne.filter, ...replaceOne.replacement }
                    if (index === -1) docs.push(next)
                    else docs[index] = next
                    total[index === -1 ? "upsertedCount" : "modifiedCount"]++
                }
                if (!item) continue
                const result = await updateOne(item.filter, item.update, { upsert: item.upsert })
                total.upsertedCount += result.upsertedCount
                total.modifiedCount += result.modifiedCount
            }
            return total
        },
        distinct: async (path: string, filter: Doc = {}) => [...new Set(docs.filter((doc) => matches(doc, filter)).flatMap((doc) => getPath(doc, path)))],
        updateMany: async (filter: Doc, update: Doc) => {
            const found = docs.filter((item) => matches(item, filter))
            for (const doc of found) applyUpdate(doc, update, false)
            return { matchedCount: found.length, modifiedCount: found.length }
        },
        findOneAndUpdate: (filter: Doc, update: Doc, options?: { session?: unknown }) =>
            query((): Doc | null => {
                if (options?.session) return lockOne(filter, options.session as MemorySession) as unknown as Doc | null
                const found = docs.find((doc) => matches(doc, filter))
                if (!found) return null
                applyUpdate(found, update, false)
                return { ...found }
            }),
        startSession: async () => new MemorySession(),
        lockOne,
        /** O banco desfaz sozinho a transação de um cliente que caiu. */
        expireLocks: () => [...locks.values()].forEach((lock) => lock.free()),
        deleteOne: async (filter: Doc) => {
            const index = docs.findIndex((doc) => matches(doc, filter))
            if (index !== -1) docs.splice(index, 1)
            return { deletedCount: index === -1 ? 0 : 1 }
        },
        deleteMany: async (filter: Doc) => {
            for (let i = docs.length - 1; i >= 0; i--) if (matches(docs[i]!, filter)) docs.splice(i, 1)
        },
        exists: async (filter: Doc) => (docs.some((doc) => matches(doc, filter)) ? { _id: "x" } : null),
        countDocuments: (filter: Doc = {}) => query(() => docs.filter((doc) => matches(doc, filter)).length),
        aggregate: async () => [],
    }
}

export type MemoryModel = ReturnType<typeof memoryModel>

/** Modelo real do Mongoose (schema, conversões e ganchos) gravando numa coleção em memória. */
export function backWithMemory(model: { collection: unknown }, memory: MemoryModel): void {
    Object.assign(model, { startSession: memory.startSession })
    Object.assign(model.collection as object, {
        // Projeção só do `_id`: é o `exists`.
        findOne: (filter: Doc, options?: { projection?: Doc }) => (Object.keys(options?.projection ?? {}).join() === "_id" ? memory.exists(filter) : memory.findOne(filter).lean()),
        updateOne: (filter: Doc, update: Doc) => memory.updateOne(filter, update),
        deleteOne: (filter: Doc) => memory.deleteOne(filter),
        // Só o que muda o documento o trava, e só dentro de uma transação.
        findOneAndUpdate: (filter: Doc, update: { $set?: Doc }, options?: { session?: MemorySession }) => {
            if (!options?.session?.inTransaction() || !Object.keys(update.$set ?? {}).length) throw new Error("findOneAndUpdate fora do que a coleção em memória cobre")
            return memory.lockOne(filter, options.session)
        },
    })
}
