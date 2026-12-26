# syntax=docker/dockerfile:1

FROM node:22-alpine AS base

# Stage 1: Dependencies
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts

# Stage 2: Development
FROM deps AS dev
WORKDIR /app
COPY . .
ENV HOSTNAME="0.0.0.0"

# Stage 3: Builder
FROM base AS builder
WORKDIR /app

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Variáveis públicas entram no bundle do cliente durante o next build.
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_BASE_PATH
ARG NEXT_PUBLIC_PUSHER_KEY
ARG NEXT_PUBLIC_PUSHER_CLUSTER
ARG NEXT_PUBLIC_PUSHER_URL

ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_BASE_PATH=$NEXT_PUBLIC_BASE_PATH
ENV NEXT_PUBLIC_PUSHER_KEY=$NEXT_PUBLIC_PUSHER_KEY
ENV NEXT_PUBLIC_PUSHER_CLUSTER=$NEXT_PUBLIC_PUSHER_CLUSTER
ENV NEXT_PUBLIC_PUSHER_URL=$NEXT_PUBLIC_PUSHER_URL

# Placeholders de build: evitam exigir segredos reais na imagem.
ENV MONGODB_URI="mongodb://localhost:27017/dummy"
ENV NEXT_TELEMETRY_DISABLED=1
# Heap do Node para o `next build` (webpack): com 4 GB a compilação do servidor estourava. O tsc do TypeScript 7 é um binário nativo, fora desse heap.
ENV NODE_OPTIONS=--max-old-space-size=8192
# O type check sai do `next build` (next.config.ts) e roda em processo próprio depois dele: somado ao
# compilador dentro do mesmo build, ele estourava a memória do runner de 2 vCPU (cannot allocate
# memory) com o projeto já neste tamanho. Em processo separado o pico é só o do tsc (TypeScript 7,
# nativo, OPE-258), com o mesmo escopo, inclusive os tipos de rota que o build acabou de gerar em `.next/types`.
ENV OPEX_SEPARATE_TYPE_CHECK=1

RUN pnpm run build

RUN pnpm exec tsc --noEmit

# Compilador de plugins (OPE-172): o rastreamento do Next leva o JS do Rolldown e do Tailwind ao
# standalone, mas não o binário nativo do Rolldown (dependência opcional, `require` dinâmico) nem as
# folhas de estilo do Tailwind (`theme.css`, `utilities.css`, lidas do disco). Copia os dois e confere
# na própria árvore do standalone: se o compilador não funcionar, o build da imagem falha aqui.
RUN set -e; \
    for binding in node_modules/.pnpm/rolldown@*/node_modules/@rolldown/binding-*; do \
        dest=".next/standalone/$binding"; mkdir -p "$(dirname "$dest")"; rm -rf "$dest"; cp -RL "$binding" "$dest"; \
    done; \
    rm -rf .next/standalone/node_modules/tailwindcss; \
    cp -RL node_modules/tailwindcss .next/standalone/node_modules/tailwindcss; \
    node scripts/plugin-runtime-check.mjs .next/standalone

# OAuth dos MCPs do Agente Opex (OPE-176): o @ai-sdk/provider-utils carrega o `undici` (fetch com DNS
# validado contra SSRF) por `createRequire` dinâmico, que o rastreamento do Next não leva ao standalone.
# Copia o mesmo `undici` do repositório e confere que ele carrega a partir dos chunks do servidor.
RUN node scripts/standalone-runtime-deps.mjs .next/standalone

# Stage 4: Runner
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public

RUN mkdir .next
RUN chown nextjs:nodejs .next

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Documentação do app lida pelo Agente Opex do dono (list_app_docs/read_app_doc/search_app_docs).
COPY --from=builder --chown=nextjs:nodejs /app/aicontext ./aicontext
# SDK de plugins (OPE-172): tipos, helpers de teste, tema e guia exportados para a pasta de trabalho do plugin.
COPY --from=builder --chown=nextjs:nodejs /app/plugin-sdk ./plugin-sdk

USER nextjs

ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
