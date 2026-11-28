import api from '../lib/api';
import type {
  Operation,
  CreateOperationRequest,
  UpdateOperationRequest,
  AssetClass,
  Asset,
  AssetOption,
  ProviderSearchResult,
} from '../types/api';

// A provider hit is shown like a stored asset; the -1 ids mark what does not exist yet.
const toProviderOption = (result: ProviderSearchResult): AssetOption => {
  const symbol = result.symbol ?? '';
  return {
    id: -1,
    ticker: symbol,
    name: result.name ?? symbol,
    asset_class: { id: -1, name: result.type ?? 'Stock' },
    currency: { id: -1, code: result.currency ?? 'USD', exchange_rate: 1, base_currency_id: null },
    current_price: 0,
    exchange: result.exchange ?? '',
    sector: result.sector ?? null,
    updated_at: new Date().toISOString(),
    isFromProvider: true,
  };
};

export const operationService = {
  async getOperations(pocketName?: string): Promise<Operation[]> {
    const response = await api.get<Operation[]>('/portfolios/operations', {
      params: pocketName ? { portfolio_name: pocketName } : undefined,
    });
    return response.data;
  },

  async createOperation(data: CreateOperationRequest): Promise<Operation> {
    const response = await api.post<Operation>('/portfolios/operations', data);
    return response.data;
  },

  async updateOperation(id: number, data: UpdateOperationRequest): Promise<Operation> {
    const response = await api.patch<Operation>(`/portfolios/operations/${id}`, data);
    return response.data;
  },

  async deleteOperation(id: number): Promise<void> {
    await api.delete(`/portfolios/operations/${id}`);
  },

  async getAssetClasses(): Promise<AssetClass[]> {
    const response = await api.get<AssetClass[]>('/assets/asset-classes');
    return response.data;
  },

  async searchAssets(query: string): Promise<AssetOption[]> {
    if (!query || query.length < 2) {
      return [];
    }

    const response = await api.get<{ local?: Asset[]; yahoo?: ProviderSearchResult[] }>(
      '/assets/search-yahoo',
      { params: { q: query } }
    );

    const localAssets: AssetOption[] = (response.data.local ?? []).map((asset) => ({
      ...asset,
      isFromProvider: false,
    }));
    const providerAssets: AssetOption[] = (response.data.yahoo ?? [])
      .filter((result) => !!result.symbol)
      .map((result) => toProviderOption(result));

    return [...localAssets, ...providerAssets];
  },

  async createAssetFromYahoo(
    ticker: string,
    assetClassId?: number,
    currencyId?: number
  ): Promise<Asset> {
    const response = await api.post<Asset>('/assets/create-from-yahoo', {
      ticker,
      asset_class_id: assetClassId,
      currency_id: currencyId,
    });
    return response.data;
  },
};
