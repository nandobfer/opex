import { getLocalUser } from "@/lib/local-user"
import type { ProjectActor } from "./registry-write"

/** Autor das edições feitas pela tela. */
export const screenActor = (): ProjectActor => ({ ...getLocalUser(), via: "screen" })
