import { Controller, Get, Inject, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { Public } from '../../../shared/auth/public.decorator.js';
import { ApiProblems, ApiZodResponse } from '../../../shared/openapi/openapi.js';
import { STORAGE_GATEWAY, type StorageGateway } from '../../media/application/storage-gateway.port.js';
import { GetStorefrontProductUseCase } from '../application/get-storefront-product.use-case.js';
import { ListStoresUseCase } from '../application/list-stores.use-case.js';
import {
  type StorefrontProductResponse,
  storefrontProductSchema,
  type StoreProfileResponse,
  storeProfileSchema,
  type StoreSummaryResponse,
  storeSummarySchema,
  toStorefrontProduct,
  toStoreProfile,
  toStoreSummary,
} from './storefront.dto.js';

// /v1/stores — as lojas aprovadas e os produtos delas, para qualquer visitante. O slug do
// produto só é único dentro da loja, por isso o endereço leva os dois (ASM-033).
@Controller('stores')
@Public()
@ApiTags('catálogo')
export class StoresController {
  constructor(
    private readonly stores: ListStoresUseCase,
    private readonly getProduct: GetStorefrontProductUseCase,
    @Inject(STORAGE_GATEWAY) private readonly storage: StorageGateway,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Lojas com produtos à venda', description: 'Só as aprovadas, por nome.' })
  @ApiZodResponse(200, z.array(storeSummarySchema))
  async list(): Promise<StoreSummaryResponse[]> {
    return (await this.stores.list()).map(toStoreSummary);
  }

  @Get(':store')
  @ApiOperation({ summary: 'Perfil público da loja', description: 'Loja que não está aprovada: 404 SELLER_NOT_FOUND.' })
  @ApiZodResponse(200, storeProfileSchema)
  @ApiProblems(404)
  async get(@Param('store') store: string): Promise<StoreProfileResponse> {
    return toStoreProfile(await this.stores.get(store));
  }

  @Get(':store/products/:product')
  @ApiOperation({
    summary: 'Página do produto',
    description: 'Pelo slug da loja e do produto. Produto que não está à venda: 404 PRODUCT_NOT_FOUND; esgotado: 200.',
  })
  @ApiZodResponse(200, storefrontProductSchema)
  @ApiProblems(404)
  async product(@Param('store') store: string, @Param('product') product: string): Promise<StorefrontProductResponse> {
    return toStorefrontProduct(await this.getProduct.execute(store, product), (path) => this.storage.publicUrl(path));
  }
}
