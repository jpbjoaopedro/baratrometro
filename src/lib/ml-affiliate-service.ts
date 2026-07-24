/**
 * Baratrômetro — Serviço de integração com a API pública do Mercado Livre
 * para busca de produtos + geração de links de afiliado.
 *
 * IMPORTANTE (validado em pesquisa técnica, jul/2026):
 * - NÃO existe uma API oficial de afiliados no Mercado Livre.
 * - Links de afiliado são gerados manualmente no painel "Mercado Afiliados"
 *   e seguem o padrão: <permalink_do_produto>?matt_tool=SEU_TOOL&matt_word=SEU_WORD
 * - Este serviço busca os dados do produto pela API pública oficial (documentada)
 *   e reconstrói o link de afiliado programaticamente, evitando o trabalho manual
 *   de gerar link produto a produto no painel.
 *
 * Requisitos de infraestrutura (env vars — NUNCA commitar no repo):
 *   ML_CLIENT_ID, ML_CLIENT_SECRET, ML_REFRESH_TOKEN, ML_MATT_TOOL, ML_MATT_WORD
 */

import { setTimeout as sleep } from 'node:timers/promises';
import type { MarketplaceAdapter, MarketplaceProduct } from './marketplace-adapter';

// ---------- Tipos ----------

interface MLTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

interface MLItem {
  id: string;
  title: string;
  price: number;
  currency_id: string;
  permalink: string;
  thumbnail: string;
  condition: string;
  sold_quantity: number;
}

export interface AffiliateProduct {
  id: string;
  title: string;
  price: number;
  currency: string;
  imageUrl: string;
  affiliateUrl: string;
  fetchedAt: string; // ISO — usado p/ invalidar cache e exibir "atualizado em"
}

export interface MLConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string; // obtido 1x via OAuth2 Authorization Code flow
  mattTool: string;      // ID da sua aplicação/canal no Mercado Afiliados
  mattWord: string;      // palavra-chave de rastreio da sua conta de afiliado
}

// ---------- Cliente OAuth2 + API pública (SRP: só fala com o Mercado Livre) ----------

export class MercadoLivreClient {
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(private readonly config: MLConfig) {}

  private async refreshAccessToken(): Promise<void> {
    const response = await fetch('https://api.mercadolibre.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        refresh_token: this.config.refreshToken,
      }),
    });

    if (!response.ok) {
      throw new Error(`Falha ao renovar token ML: ${response.status} ${await response.text()}`);
    }

    const data = (await response.json()) as MLTokenResponse;
    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + (data.expires_in - 60) * 1000; // margem de 60s
  }

  private async getValidToken(): Promise<string> {
    if (!this.accessToken || Date.now() >= this.tokenExpiresAt) {
      await this.refreshAccessToken();
    }
    return this.accessToken!;
  }

  /** Busca produtos por termo no site MLB (Brasil). */
  async searchItems(query: string, limit = 20, allowRetry = true): Promise<MLItem[]> {
    const token = await this.getValidToken();
    const url = new URL('https://api.mercadolibre.com/sites/MLB/search');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(limit));

    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });

    if (response.status === 429 && allowRetry) {
      await sleep(1000); // backoff simples — respeita rate limit da API
      return this.searchItems(query, limit, false);
    }

    if (!response.ok) {
      throw new Error(`Erro na busca ML: ${response.status} ${await response.text()}`);
    }

    const data = await response.json();
    return data.results as MLItem[];
  }

  /** Busca um único item por ID (ex: "MLB1234567890"). Usado pelo rastreamento de preço. */
  async getItem(itemId: string, allowRetry = true): Promise<MLItem> {
    const token = await this.getValidToken();
    const response = await fetch(`https://api.mercadolibre.com/items/${itemId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (response.status === 429 && allowRetry) {
      await sleep(1000);
      return this.getItem(itemId, false);
    }

    if (!response.ok) {
      throw new Error(`Erro ao buscar item ${itemId}: ${response.status} ${await response.text()}`);
    }

    return (await response.json()) as MLItem;
  }
}

// ---------- Construtor de link de afiliado ----------
// Isolado numa classe própria: se o ML mudar o formato de rastreio
// (ex.: matt_tool/matt_word -> tag), só este arquivo/classe muda.

export class AffiliateLinkBuilder {
  constructor(private readonly mattTool: string, private readonly mattWord: string) {}

  build(permalink: string): string {
    const url = new URL(permalink);
    url.searchParams.set('matt_tool', this.mattTool);
    url.searchParams.set('matt_word', this.mattWord);
    return url.toString();
  }
}

// ---------- Cache (troque por Redis em produção com múltiplas instâncias) ----------

class ProductCache {
  private store = new Map<string, { data: AffiliateProduct[]; expiresAt: number }>();

  constructor(private readonly ttlMs: number) {}

  get(key: string): AffiliateProduct[] | null {
    const entry = this.store.get(key);
    if (!entry || Date.now() > entry.expiresAt) return null;
    return entry.data;
  }

  set(key: string, data: AffiliateProduct[]): void {
    this.store.set(key, { data, expiresAt: Date.now() + this.ttlMs });
  }
}

// ---------- Orquestração — o que o blog realmente chama ----------

export class NicheAffiliateService {
  // TTL de 30min: equilíbrio entre não estourar rate limit e não exibir
  // preço desatualizado por tempo demais (risco de UX/legal).
  private readonly cache = new ProductCache(30 * 60 * 1000);

  constructor(
    private readonly mlClient: MercadoLivreClient,
    private readonly linkBuilder: AffiliateLinkBuilder,
  ) {}

  async getProductsForNiche(query: string, limit = 20): Promise<AffiliateProduct[]> {
    const cached = this.cache.get(query);
    if (cached) return cached;

    const items = await this.mlClient.searchItems(query, limit);

    const products: AffiliateProduct[] = items.map((item) => ({
      id: item.id,
      title: item.title,
      price: item.price,
      currency: item.currency_id,
      imageUrl: item.thumbnail,
      affiliateUrl: this.linkBuilder.build(item.permalink),
      fetchedAt: new Date().toISOString(),
    }));

    this.cache.set(query, products);
    return products;
  }
}

// ---------- Adapter (ponte entre o cliente ML e o contrato comum de marketplace) ----------
// É esta classe — não o MercadoLivreClient diretamente — que o resto do
// sistema (DailyDealTracker) enxerga. Quando a Amazon (ou outra plataforma)
// entrar, ela ganha seu próprio Adapter simétrico a este, implementando o
// mesmo contrato.

export class MercadoLivreAdapter implements MarketplaceAdapter {
  readonly source = 'mercado_livre';

  constructor(
    private readonly client: MercadoLivreClient,
    private readonly linkBuilder: AffiliateLinkBuilder,
  ) {}

  async getItem(itemId: string): Promise<MarketplaceProduct> {
    const item = await this.client.getItem(itemId);
    return this.normalize(item);
  }

  async searchItems(query: string, limit = 20): Promise<MarketplaceProduct[]> {
    const items = await this.client.searchItems(query, limit);
    return items.map((item) => this.normalize(item));
  }

  buildAffiliateLink(permalink: string): string {
    return this.linkBuilder.build(permalink);
  }

  private normalize(item: MLItem): MarketplaceProduct {
    return {
      id: item.id,
      title: item.title,
      price: item.price,
      currency: item.currency_id,
      imageUrl: item.thumbnail,
      permalink: item.permalink,
    };
  }
}

// ---------- Exemplo de uso ----------
//
// const client = new MercadoLivreClient({
//   clientId: process.env.ML_CLIENT_ID!,
//   clientSecret: process.env.ML_CLIENT_SECRET!,
//   refreshToken: process.env.ML_REFRESH_TOKEN!,
//   mattTool: process.env.ML_MATT_TOOL!,
//   mattWord: process.env.ML_MATT_WORD!,
// });
// const linkBuilder = new AffiliateLinkBuilder(process.env.ML_MATT_TOOL!, process.env.ML_MATT_WORD!);
//
// // Uso avulso (buscar produtos por termo, sem o pipeline de achadinhos):
// const service = new NicheAffiliateService(client, linkBuilder);
// const produtos = await service.getProductsForNiche('fone de ouvido bluetooth');
//
// // Uso no pipeline de achadinhos (via contrato comum — ver marketplace-adapter.ts):
// const registry = new MarketplaceRegistry();
// registry.register(new MercadoLivreAdapter(client, linkBuilder));
