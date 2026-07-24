/**
 * Baratrômetro — Serviço de detecção de "achadinhos" (ofertas reais) para o modelo de
 * conteúdo curado diário.
 *
 * DESCOBERTA IMPORTANTE (validada na documentação oficial, jul/2026):
 * - O Mercado Livre está DESCONTINUANDO os campos price/base_price/original_price
 *   embutidos na API de /items — o preço "vivo" passa a ser consultado via
 *   /items/{id}/prices.
 * - Os detalhes de promoção de um item (preço original, início/fim da oferta)
 *   só são retornados quando o token pertence ao PRÓPRIO VENDEDOR do item.
 *   Como afiliado, você NÃO consegue perguntar à API "este item de terceiro
 *   está em oferta agora?".
 *
 * CONSEQUÊNCIA DE DESIGN: a única fonte confiável de "isso caiu de preço" é o
 * SEU PRÓPRIO histórico — registrar o preço de cada item ao longo do tempo e
 * comparar com o mínimo/mediana histórica. É isso que este serviço faz.
 *
 * Depende de marketplace-adapter.ts — não conhece o Mercado Livre nem
 * nenhuma outra plataforma diretamente. Isso é o que permite adicionar
 * Amazon, Shopee etc. no futuro sem alterar uma linha deste arquivo.
 */

import type { MarketplaceRegistry } from './marketplace-adapter';

// ---------- Tipos ----------

export interface WatchlistItem {
  itemId: string;        // ex: "MLB1234567890" (o formato de ID é definido pela plataforma)
  source: string;        // chave da plataforma no MarketplaceRegistry, ex: "mercado_livre"
  category: string;      // sua categoria editorial, ex: "eletronicos"
  addedAt: string;       // ISO

  // Enquanto uma plataforma não tem adapter automatizado (ex: Amazon antes
  // das 3 vendas exigidas p/ liberar a PA-API), o item entra manualmente:
  // o job pula o fetch/histórico e usa esses dados fixos direto no post.
  manualPrice?: number;
  manualAffiliateUrl?: string;
}

export interface PriceSnapshot {
  itemId: string;
  price: number;
  capturedAt: string; // ISO
}

export interface DealResult {
  itemId: string;
  title: string;
  category: string;
  currentPrice: number;
  historicalMin: number;
  discountPct: number; // 0-100
  imageUrl: string;
  affiliateUrl: string;
}

/** Contrato de persistência — implemente com Postgres (pg) em produção. */
export interface SnapshotRepository {
  save(snapshot: PriceSnapshot): Promise<void>;
  getHistory(itemId: string, sinceDays: number): Promise<PriceSnapshot[]>;
}

// ---------- Avaliador de "achado" (regra de negócio isolada — fácil de testar) ----------

export class DealEvaluator {
  constructor(
    private readonly minDiscountPct: number = 15, // limiar mínimo pra considerar "achado"
    private readonly minSnapshotsRequired: number = 5, // evita falso positivo em item novo
  ) {}

  evaluate(currentPrice: number, history: PriceSnapshot[]): { isDeal: boolean; historicalMin: number; discountPct: number } {
    if (history.length < this.minSnapshotsRequired) {
      return { isDeal: false, historicalMin: currentPrice, discountPct: 0 };
    }

    const historicalMin = Math.min(...history.map((h) => h.price));
    const discountPct = ((historicalMin - currentPrice) / historicalMin) * 100;

    return {
      isDeal: discountPct >= this.minDiscountPct,
      historicalMin,
      discountPct: Math.max(0, Math.round(discountPct * 10) / 10),
    };
  }
}

// ---------- Orquestrador do job diário ----------

export class DailyDealTracker {
  constructor(
    private readonly registry: MarketplaceRegistry,
    private readonly repository: SnapshotRepository,
    private readonly evaluator: DealEvaluator,
  ) {}

  /**
   * Roda 1x ao dia (cron). Para cada item da watchlist:
   * 1. Busca preço atual (via adapter da plataforma correspondente)
   * 2. Grava snapshot no histórico
   * 3. Compara com o histórico e classifica como "achado" ou não
   */
  async runDailyCheck(watchlist: WatchlistItem[]): Promise<Record<string, DealResult[]>> {
    const dealsByCategory: Record<string, DealResult[]> = {};

    for (const watched of watchlist) {
      try {
        const adapter = this.registry.tryGet(watched.source);

        // Plataforma sem automação ainda (ex: Amazon na Fase 1) — usa dado manual,
        // sem comparação de histórico, e não passa pelo cache de preço.
        if (!adapter) {
          if (watched.manualPrice != null && watched.manualAffiliateUrl) {
            console.warn(
              `Sem adapter para "${watched.source}" — item ${watched.itemId} tratado como entrada manual, sem detecção de queda de preço.`,
            );
          }
          continue;
        }

        const product = await adapter.getItem(watched.itemId);
        const now = new Date().toISOString();

        await this.repository.save({ itemId: watched.itemId, price: product.price, capturedAt: now });

        const history = await this.repository.getHistory(watched.itemId, 30);
        const { isDeal, historicalMin, discountPct } = this.evaluator.evaluate(product.price, history);

        if (isDeal) {
          const deal: DealResult = {
            itemId: product.id,
            title: product.title,
            category: watched.category,
            currentPrice: product.price,
            historicalMin,
            discountPct,
            imageUrl: product.imageUrl,
            affiliateUrl: adapter.buildAffiliateLink(product.permalink),
          };
          (dealsByCategory[watched.category] ??= []).push(deal);
        }
      } catch (err) {
        // Um item com falha (removido, fora de estoque etc.) não pode derrubar o job inteiro.
        console.error(`Falha ao processar ${watched.itemId} (${watched.source}):`, err);
      }
    }

    return dealsByCategory;
  }
}

// ---------- Exemplo de uso (job agendado via Vercel Cron) ----------
//
// const registry = new MarketplaceRegistry();
// registry.register(new MercadoLivreAdapter(mlClient, mlLinkBuilder));
// // Quando a Amazon liberar a PA-API (após 3 vendas):
// // registry.register(new AmazonAdapter(amazonClient, amazonLinkBuilder));
//
// const tracker = new DailyDealTracker(registry, pgRepository, new DealEvaluator());
// const watchlist: WatchlistItem[] = [
//   { itemId: 'MLB123456789', source: 'mercado_livre', category: 'eletronicos', addedAt: '2026-07-01T00:00:00Z' },
//   // Amazon antes da PA-API — entrada manual, sem histórico automatizado:
//   { itemId: 'B0EXAMPLE', source: 'amazon', category: 'casa', addedAt: '2026-07-20T00:00:00Z',
//     manualPrice: 149.9, manualAffiliateUrl: 'https://amazon.com.br/dp/B0EXAMPLE?tag=SEUTAG-20' },
// ];
// const deals = await tracker.runDailyCheck(watchlist);
//
// for (const [categoria, itens] of Object.entries(deals)) {
//   // Gere 1 post por categoria: "Achadinhos de {categoria} de hoje"
//   // IMPORTANTE: adicione sempre uma linha editorial curta por item
//   // (por que vale a pena, pra quem serve) — isso é o que diferencia
//   // o post de um feed automático puro.
// }
