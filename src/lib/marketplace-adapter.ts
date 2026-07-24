/**
 * Baratrômetro — Contrato comum entre marketplaces (Adapter Pattern).
 *
 * OBJETIVO: o resto do sistema (DailyDealTracker, DealEvaluator, geração de
 * post) nunca deve saber se um produto veio do Mercado Livre, da Amazon ou
 * de qualquer outra plataforma futura — ele só conhece este contrato.
 *
 * Princípio Aberto/Fechado (SOLID): adicionar uma nova plataforma = criar uma
 * nova classe que implementa `MarketplaceAdapter` e registrá-la. Nada no
 * restante do sistema precisa mudar.
 */

/** Formato normalizado de produto, independente da plataforma de origem. */
export interface MarketplaceProduct {
  id: string;
  title: string;
  price: number;
  currency: string;
  imageUrl: string;
  permalink: string;
}

export interface MarketplaceAdapter {
  /** Identificador estável usado no WatchlistItem.source — ex: 'mercado_livre', 'amazon'. */
  readonly source: string;

  getItem(itemId: string): Promise<MarketplaceProduct>;
  searchItems(query: string, limit?: number): Promise<MarketplaceProduct[]>;
  buildAffiliateLink(permalink: string): string;
}

/**
 * Registro central de adapters. O DailyDealTracker consulta este registro
 * pelo campo `source` de cada item da watchlist — não conhece nenhuma
 * plataforma diretamente.
 */
export class MarketplaceRegistry {
  private readonly adapters = new Map<string, MarketplaceAdapter>();

  register(adapter: MarketplaceAdapter): void {
    this.adapters.set(adapter.source, adapter);
  }

  /** Retorna null se a plataforma ainda não tem adapter automatizado (ex: Amazon na Fase 1, ver price-watch-service.ts). */
  tryGet(source: string): MarketplaceAdapter | null {
    return this.adapters.get(source) ?? null;
  }

  get(source: string): MarketplaceAdapter {
    const adapter = this.tryGet(source);
    if (!adapter) {
      throw new Error(`Nenhum adapter registrado para a plataforma "${source}".`);
    }
    return adapter;
  }
}

// ---------- Exemplo de registro (na inicialização da aplicação) ----------
//
// const registry = new MarketplaceRegistry();
// registry.register(new MercadoLivreAdapter(mlClient, mlLinkBuilder));
// // Futuramente, sem tocar em mais nada:
// // registry.register(new AmazonAdapter(amazonClient, amazonLinkBuilder));
