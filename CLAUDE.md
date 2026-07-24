@AGENTS.md

# Baratrômetro

Site de achadinhos diários por categoria. Diferencial central: **o desconto exibido vem de histórico de preço real rastreado pelo próprio sistema**, não de um campo "promoção" da plataforma de origem.

## Decisões já tomadas (não reabrir sem motivo novo)

### Escopo de conteúdo
- Rejeitado: réplica do catálogo completo do Mercado Livre (1 página por SKU). Isso se enquadra na política de "abuso de conteúdo em escala" do Google — risco real de penalização/exclusão do índice.
- Adotado: posts diários por categoria ("Achadinhos de eletrônicos de hoje"), com pelo menos 1 linha editorial por item. A curadoria e o histórico de preço são o que sustenta o SEO, não volume de páginas.

### Mercado Livre
- **Não existe API oficial de afiliados no Mercado Livre.** O link de afiliado é o permalink do produto + `matt_tool`/`matt_word` (obtidos manualmente uma vez no painel do Mercado Afiliados).
- **A API pública não expõe se um item de terceiro está em oferta** — esse dado só existe pra quem é o vendedor do item. Por isso o sistema mantém histórico de preço próprio (Postgres) e calcula desconto comparando com o mínimo dos últimos 30 dias.
- Os campos `price`/`base_price`/`original_price` do endpoint `/items` estão sendo descontinuados pelo ML — não depender deles a longo prazo.

### Amazon (fase futura, ainda não implementada)
- PA-API só libera após 3 vendas confirmadas em até 180 dias — não dá pra automatizar desde o dia 1. Fase 1 = links manuais via SiteStripe.
- **Restrição crítica:** o Contrato Operacional da Amazon proíbe usar conteúdo da PA-API em conjunto com IA generativa/modelos de ML. Texto editorial de itens Amazon precisa ser escrito por humano.
- Verificar regras de frescor/cache de preço da Amazon antes de estender o histórico de 30 dias (usado pro ML) pra itens Amazon.

### Arquitetura de código
- Adapter Pattern (`marketplace-adapter.ts`): `DailyDealTracker` e `DealEvaluator` não conhecem nenhuma plataforma diretamente, só o contrato `MarketplaceAdapter`. Adicionar uma nova plataforma = nova classe + `registry.register(...)`, sem tocar no motor de detecção de ofertas.
- `WatchlistItem.source` identifica a plataforma; itens sem adapter registrado (ex: Amazon fase 1) usam `manualPrice`/`manualAffiliateUrl` e são pulados pela detecção automática de queda de preço.

### Hospedagem
- Self-hosted descartado. Stack: Next.js na Vercel + Postgres (Neon) + Redis (Upstash).
- Fase de teste: tudo em free tier (Vercel Hobby permite cron 1x/dia, que é a cadência usada aqui). Hobby é uso não-comercial — migrar pra Pro (US$20/mês) antes de monetizar de verdade.
- Função serverless do cron: atenção ao limite de duração (60s no Hobby, 300s no Pro-padrão). Se a watchlist crescer muito, paralelizar em lotes ou dividir por categoria — não sair do Next.js/Vercel pra isso.

## Stack técnica

- Next.js (App Router, TypeScript, Tailwind CSS v4, ESLint), criado com `create-next-app`, **estrutura com `src/`**
- Postgres via Neon (free tier em teste) — `pg` como client
- Redis via Upstash (free tier em teste)
- Testes: Vitest
- Deploy: Vercel (Hobby em teste → Pro ao publicar)

## Estrutura de pastas (usa `src/`)

```
projeto/
├── src/
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── globals.css
│   │   ├── page.tsx
│   │   ├── achadinhos/[categoria]/page.tsx   # pendente
│   │   └── api/cron/daily-deals/route.ts      # pendente
│   ├── components/
│   │   └── ProductDealCard.tsx                # pendente (converter do mockup)
│   └── lib/
│       ├── marketplace-adapter.ts
│       ├── ml-affiliate-service.ts
│       ├── price-watch-service.ts
│       └── db/                                 # pendente (PostgresSnapshotRepository)
├── tsconfig.json    # alias "@/*" deve apontar para "./src/*"
├── CLAUDE.md
└── package.json
```

**Importante:** como o projeto usa `src/`, o alias de import precisa ser:
```jsonc
"paths": { "@/*": ["./src/*"] }
```

## Estado atual da implementação (checklist)

- [x] Projeto Next.js criado (`create-next-app`, TypeScript + Tailwind + ESLint + App Router + `src/`)
- [x] Repositório no GitHub
- [x] `tsconfig.json` — corrigir `paths` para `"./src/*"` (identificado, correção passada, aguardando confirmação de aplicação)
- [ ] Copiar `marketplace-adapter.ts`, `ml-affiliate-service.ts`, `price-watch-service.ts` para `src/lib/` (instruído, aguardando confirmação)
- [ ] Mesclar `.gitignore` do projeto com as linhas extras (`scripts/*.local.ts`, `watchlist.local.json`)
- [ ] Mesclar `package.json` (adicionar `pg`, `vitest`, `@types/pg`, script `test`)
- [ ] Substituir `README.md` pelo conteúdo do projeto
- [ ] Commit + push dessas mudanças
- [ ] Teste unitário do `DealEvaluator` (Vitest) — não depende de credencial nenhuma, pode ser feito a qualquer momento
- [ ] `PostgresSnapshotRepository` implementando `SnapshotRepository`
- [ ] Rota de API `/api/cron/daily-deals`
- [ ] `vercel.json` com cron diário
- [ ] Cadastro no Mercado Afiliados (`matt_tool`/`matt_word`) + registro de app em developers.mercadolivre.com.br
- [ ] Componente `ProductDealCard.tsx` (converter de `achadinhos-card-mockup.html`), responsivo mobile/desktop
- [ ] Página `/achadinhos/[categoria]`
- [ ] Primeiro deploy de teste na Vercel (Hobby)

## Próxima ação imediata

Terminar os itens pendentes do checklist acima na ordem em que aparecem — começando pela confirmação do `tsconfig.json` e da cópia dos 3 arquivos para `src/lib/`.

## Convenções de código

- TypeScript, Clean Code, SOLID (o adapter pattern é o exemplo principal já aplicado)
- Nunca commitar secrets — tudo via variáveis de ambiente (`ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REFRESH_TOKEN`, `ML_MATT_TOOL`, `ML_MATT_WORD`, `DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`)
- Tailwind v4 (config via `@theme` no `globals.css`, sem `tailwind.config.js`) — usar abordagem mobile-first (`md:`, `lg:` para breakpoints maiores)