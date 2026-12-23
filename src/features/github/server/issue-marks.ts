import { GithubError, githubGraphql, type GithubGraphqlError } from "../client"
import { reservedTaskOfIssue } from "../logic"

/**
 * Marca da tarefa reservada na versão **original** da issue. A descrição pode ser editada e perder a marca, mas o
 * histórico de edições do GitHub guarda o texto com que a issue nasceu. Somente servidor.
 */

/** Folga para a diferença entre os relógios do Opex e do GitHub. */
export const CLOCK_SLACK_MS = 10 * 60_000

const BATCH = 20

interface RawHistory {
    body: string
    /** Da edição mais nova para a mais antiga: a última é o texto original. */
    userContentEdits: { totalCount: number; nodes: ({ deletedAt: string | null; diff: string | null } | null)[] | null } | null
}

export interface OriginalMark {
    taskId: string | null
    /**
     * Versão original apagada do histórico: não dá para saber de qual tarefa é. Vale para qualquer autor, porque a conta da
     * integração pode ter mudado desde a criação; só uma marca na descrição desfaz a dúvida.
     */
    unknown: boolean
}

function toMark(raw: RawHistory): OriginalMark {
    if (raw.userContentEdits?.totalCount === 0) return { taskId: reservedTaskOfIssue(raw.body), unknown: false }
    const original = raw.userContentEdits?.nodes?.at(-1)
    const text = original && !original.deletedAt ? original.diff : null
    const taskId = reservedTaskOfIssue(text) ?? reservedTaskOfIssue(raw.body)
    return { taskId, unknown: text === null && !taskId }
}

/** Marca original de cada issue. Issue que não existe mais fica de fora; leitura parcial vira erro. */
export async function originalMarks(repo: string, numbers: readonly number[]): Promise<Map<number, OriginalMark>> {
    const result = new Map<number, OriginalMark>()
    const [owner, name] = repo.split("/")
    for (let start = 0; start < numbers.length; start += BATCH) {
        const chunk = numbers.slice(start, start + BATCH)
        const errors: GithubGraphqlError[] = []
        const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${chunk.map((number) => `i${number}: issue(number: ${number}) { body userContentEdits(last: 1) { totalCount nodes { deletedAt diff } } }`).join("\n")} } }`
        const data = await githubGraphql<{ repository: Record<string, RawHistory | null> | null }>(query, { owner, name }, { label: `histórico das issues de ${repo}`, onErrors: (items) => errors.push(...items) })
        if (!data.repository || errors.some((error) => error.type !== "NOT_FOUND")) throw new GithubError(`Não foi possível ler o histórico das issues de ${repo}. Tente de novo.`, "UNAVAILABLE")
        for (const number of chunk) {
            const raw = data.repository[`i${number}`]
            if (raw) result.set(number, toMark(raw))
        }
    }
    return result
}
