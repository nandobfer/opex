export interface AppRelease {
    version: string | null
    buildId: string | null
    commit: string | null
}

/** Versão que este processo executa. O commit é a tag da imagem, repassada pelo `docker-compose.deploy.yml`. */
export function currentRelease(): AppRelease {
    const commit = /:([0-9a-f]{40})$/.exec(process.env.OPEX_IMAGE ?? "")?.[1] ?? null
    return { version: process.env.APP_VERSION || null, buildId: process.env.APP_BUILD_ID || null, commit }
}

/** Identificação curta. A versão do `package.json` sozinha se repete entre deploys. */
export function releaseLabel({ version, buildId, commit }: AppRelease): string | null {
    if (commit) return version ? `${version}+${commit.slice(0, 7)}` : commit.slice(0, 7)
    return buildId ?? version
}
