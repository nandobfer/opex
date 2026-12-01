import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"

const eslintConfig = defineConfig([
    ...nextVitals,
    ...nextTs,
    {
        // OPE-233: uma cópia só do Radix (a mesma da lib de integrações); duas cópias não se enxergam.
        rules: {
            "no-restricted-imports": [
                "error",
                {
                    patterns: [
                        {
                            group: ["@radix-ui/*"],
                            message: "Importe do pacote `radix-ui`, o mesmo da lib de integrações: duas cópias do Radix quebram diálogos e painéis.",
                        },
                    ],
                },
            ],
        },
    },
    globalIgnores([
        ".next/**",
        "out/**",
        "build/**",
        "next-env.d.ts",
        "coverage/**",
        "dist/**",
        "node_modules/**",
        "docs/**",
        // SDK de plugins (OPE-172): arquivos exportados para a pasta de trabalho do plugin, fora do app.
        "plugin-sdk/**",
    ]),
])

export default eslintConfig
