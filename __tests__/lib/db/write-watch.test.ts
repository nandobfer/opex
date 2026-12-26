import { beforeEach, describe, expect, it, vi } from "vitest"
import { Schema, Types, model } from "mongoose"
import { trackWrites, watchWrites, type WriteWatch } from "@/lib/db/write-watch"

/** Modelo real do Mongoose, com o driver trocado: os ganchos rodam como no app. */

const ID = new Types.ObjectId()
const OTHER = new Types.ObjectId()
const schema = new Schema({ taskId: String, title: String }, { timestamps: true })
trackWrites(schema)
const Item = model("WriteWatchItem", schema)
const native = Item.collection as unknown as Record<string, unknown>
const stored = () => (globalThis as unknown as Record<symbol, { inFlight: Map<object, unknown>; watches: Set<unknown> }>)[Symbol.for("opex.write-watch")]!

let watch: WriteWatch
const touched = () => watch.touched([String(ID), "t1"])

beforeEach(() => {
    for (const operation of ["updateOne", "updateMany", "deleteOne", "deleteMany"]) native[operation] = vi.fn(async () => ({ matchedCount: 1, deletedCount: 1 }))
    native.findOneAndUpdate = vi.fn(async () => ({ _id: ID }))
    watch = watchWrites()
    return () => watch.close()
})

describe("acompanhamento das gravações", () => {
    it.each([
        ["updateOne pelo id", () => Item.updateOne({ _id: ID }, { title: "a" })],
        ["updateOne pela tarefa", () => Item.updateOne({ taskId: "t1" }, { title: "a" })],
        ["updateMany por outro campo", () => Item.updateMany({ title: "x" }, { title: "a" })],
        ["updateOne por operador", () => Item.updateOne({ _id: { $in: [ID] } }, { title: "a" })],
        ["findOneAndUpdate", () => Item.findOneAndUpdate({ _id: String(ID) }, { title: "a" }).lean()],
        ["deleteOne", () => Item.deleteOne({ _id: ID })],
        ["deleteMany por outro campo", () => Item.deleteMany({ title: "x" })],
    ])("%s conta como mudança, até a leitura seguinte", async (_, write) => {
        expect(touched()).toBe(false)
        await write()
        expect(touched()).toBe(true)
        watch.restart()
        expect(touched()).toBe(false)
    })

    it("gravação em curso conta antes da confirmação, mesmo começada antes da leitura", async () => {
        let confirm!: () => void
        native.updateOne = () => new Promise((resolve) => (confirm = () => resolve({ matchedCount: 1 })))
        const writing = Item.updateOne({ _id: ID }, { title: "a" }).exec()
        await vi.waitFor(() => expect(confirm).toBeDefined())
        watch.restart()
        expect(touched()).toBe(true)
        confirm()
        await writing
        expect(touched()).toBe(true)
        expect(stored().inFlight.size).toBe(0)
    })

    it("a que falha também conta, devolve o erro e não fica guardada", async () => {
        native.updateOne = async () => Promise.reject(new Error("rede"))
        await expect(Item.updateOne({ _id: ID }, { title: "a" })).rejects.toThrow("rede")
        expect(touched()).toBe(true)
        await expect(Item.updateOne({ _id: "inválido" }, { title: "a" })).rejects.toThrow()
        expect(stored().inFlight.size).toBe(0)
    })

    it("outro documento e anotação sem data de atualização não contam", async () => {
        await Item.updateOne({ _id: OTHER }, { title: "a" })
        await Item.updateOne({ _id: ID, taskId: "t2" }, { title: "a" })
        await Item.updateOne({ _id: ID }, { title: "a" }, { timestamps: false })
        expect(touched()).toBe(false)
    })

    it("fechada a observação, nada fica guardado", async () => {
        watch.close()
        await Item.updateOne({ _id: ID }, { title: "a" })
        expect(stored().watches.size).toBe(0)
        expect(stored().inFlight.size).toBe(0)
    })
})
