# Baratrômetro

Site de achadinhos diários por categoria, com uma diferença central em relação aos sites de afiliados comuns: **o desconto exibido vem de um histórico de preço real rastreado pelo próprio sistema**, não de um campo "promoção" informado pela plataforma de origem.

## Por que isso existe (decisões já tomadas)

- **Não é um blog de nicho único** — cobre categorias amplas do Mercado Livre (e, futuramente, outras plataformas), mas evita replicar o catálogo inteiro produto a produto — isso cairia na política de "abuso de conteúdo em escala" do Google.
- **Não existe API de afiliados no Mercado Livre.** O link de afiliado é reconstruído programaticamente a partir do permalink do produto + `matt_tool`/`matt_word` obtidos manualmente no painel do Mercado Afiliados.
- **A API do ML não expõe se um item de terceiro está em oferta.** Por isso o Baratrômetro mantém seu próprio histórico de preço (Postgres) e calcula o desconto real comparando com o mínimo dos últimos 30 dias.
- **Arquitetura multi-plataforma desde o início** (Adapter Pattern) — Mercado Livre é a primeira integração, mas adicionar Amazon, Shopee etc. não exige alterar o motor de detecção de ofertas.

## Stack

- **Frontend/backend:** Next.js (TypeScript), hospedado na Vercel (Hobby em fase de teste → Pro ao publicar com monetização ativa)
- **Banco de histórico de preço:** Postgres (Neon, free tier em teste)
- **Cache:** Redis (Upstash, free tier em teste)
- **Job diário:** Vercel Cron (1x/dia — compatível com o plano gratuito)

## Estrutura de código

| Arquivo | Responsabilidade |
|---|---|
| `marketplace-adapter.ts` | Contrato comum entre plataformas (`MarketplaceAdapter`) e `MarketplaceRegistry` |
| `ml-affiliate-service.ts` | `MercadoLivreClient` (OAuth2 + API pública) e `MercadoLivreAdapter` |
| `price-watch-service.ts` | `DealEvaluator` (regra de negócio) e `DailyDealTracker` (orquestração do job diário) |
| `achadinhos-card-mockup.html` | Mockup visual do card de produto (referência de design) |

## Próximos passos em aberto

- Implementar `SnapshotRepository` com Postgres (Neon)
- Criar a rota de API que o Vercel Cron vai chamar (`/api/cron/daily-deals`)
- Converter o mockup HTML em componente React (`ProductDealCard.tsx`)
- Cadastro no Mercado Afiliados (obter `matt_tool`/`matt_word`) e registro da aplicação em developers.mercadolivre.com.br