import { createHash } from "node:crypto"

type Entry = { mode: "100644" | "40000"; name: string; id: string }

function objectId(type: "blob" | "tree", content: Buffer): string {
    return createHash("sha1").update(`${type} ${content.length}\0`).update(content).digest("hex")
}

/**
 * Hash da árvore do git que estes arquivos formam, sem repositório nem host: o mesmo que `git write-tree` dá para eles.
 * Arquivo executável ou link simbólico teria outro modo no git; aí os hashes diferem, e a versão conta como outra.
 */
export function gitTree(files: readonly { path: string; content: string }[]): string {
    const entries: Entry[] = []
    const folders = new Map<string, { path: string; content: string }[]>()
    for (const file of files) {
        const slash = file.path.indexOf("/")
        if (slash < 0) entries.push({ mode: "100644", name: file.path, id: objectId("blob", Buffer.from(file.content, "utf8")) })
        else folders.set(file.path.slice(0, slash), [...(folders.get(file.path.slice(0, slash)) ?? []), { path: file.path.slice(slash + 1), content: file.content }])
    }
    for (const [name, inside] of folders) entries.push({ mode: "40000", name, id: gitTree(inside) })
    // O git ordena por bytes, com a pasta valendo como "nome/".
    const key = (entry: Entry) => Buffer.from(entry.mode === "40000" ? `${entry.name}/` : entry.name, "utf8")
    entries.sort((a, b) => Buffer.compare(key(a), key(b)))
    return objectId("tree", Buffer.concat(entries.flatMap((entry) => [Buffer.from(`${entry.mode} ${entry.name}\0`, "utf8"), Buffer.from(entry.id, "hex")])))
}
