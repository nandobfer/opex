import type { PermissionRule } from "../adversarial-agent/permission-policy"

export function validationPrompt(text: string, stage: string) {
    return [
        text
            .replace("Escreva/atualize os testes previstos e rode-os.", "Escreva/atualize os testes previstos.")
            .replace("Rode os testes pertinentes quando ajudar a decidir.", "")
            .replace(
                "Reproduza localmente rodando SÓ o que falhou (os testes, o lint ou o typecheck apontados), nunca a suíte completa.",
                "Use os logs do GitHub para diagnosticar.",
            ),
        "## Validação da mesa (prevalece sobre plano, memórias e instruções adicionais)",
        "A suíte completa e o TypeScript do projeto ficam para o GitHub Actions. No servidor execute somente arquivos individuais de teste que você esteja criando ou corrigindo, com caminhos explícitos. Proibidos diretórios, seleção automática por dependências ou alterações e typecheck do projeto. Informe os arquivos executados e o que ficou para o GitHub. Em planejamento apenas descreva essa divisão.",
        ["implementing", "building"].includes(stage) ? "Faça commit local de todas as mudanças. Deixe a árvore limpa. Não faça push nem abra PR." : "",
    ].join("\n")
}

export function validationPermissions(): PermissionRule[] {
    const deny = (resource: string): PermissionRule => ({ action: "bash", resource, effect: "deny" })
    return [
        ...["*vitest*", "*pnpm test*", "*npm test*", "*npm run test*"].map(deny),
        ...["*.test.ts", "*.test.tsx", "*.spec.ts", "*.spec.tsx"].map((suffix): PermissionRule => ({
            action: "bash",
            resource: `*vitest run ${suffix}`,
            effect: "ask",
        })),
        ...["*tsc", "*tsc *", "*typecheck*", "*vitest*--changed*", "*vitest*related*"].map(deny),
    ]
}
