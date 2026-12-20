import { Controller, Get, Header, Inject, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from '../../../shared/auth/public.decorator.js';
import { ApiProblems, ApiZodResponse } from '../../../shared/openapi/openapi.js';
import { IdParam } from '../../../shared/validation/id-param.pipe.js';
import { ZodValidationPipe } from '../../../shared/validation/zod-validation.js';
import { STORAGE_GATEWAY, type StorageGateway } from '../../media/application/storage-gateway.port.js';
import { GetAvailabilityUseCase } from '../application/get-availability.use-case.js';
import { ListStorefrontUseCase } from '../application/list-storefront.use-case.js';
import {
  ApiListingQuery,
  type ListingQueryParams,
  listingQuerySchema,
  type ProductAvailabilityResponse,
  productAvailabilitySchema,
  type ProductCardPage,
  productCardPageSchema,
  toAvailability,
  toProductCardPage,
} from './storefront.dto.js';

// /v1/products — os produtos à venda, para qualquer visitante (feature vitrine).
@Controller('products')
@Public()
@ApiTags('catálogo')
export class ProductsController {
  constructor(
    private readonly listStorefront: ListStorefrontUseCase,
    private readonly getAvailability: GetAvailabilityUseCase,
    @Inject(STORAGE_GATEWAY) private readonly storage: StorageGateway,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Produtos à venda',
    description:
      'Produtos ativos de lojas aprovadas. Tamanho, preço e promoção valem para a mesma variante. ' +
      'Esgotados ficam de fora, a não ser com includeSoldOut. Com q, busca por texto e ordena por relevância. ' +
      'Categoria inexistente: 404 CATEGORY_NOT_FOUND.',
  })
  @ApiListingQuery()
  @ApiZodResponse(200, productCardPageSchema)
  @ApiProblems(400, 404)
  async list(@Query(new ZodValidationPipe(listingQuerySchema)) query: ListingQueryParams): Promise<ProductCardPage> {
    const page = await this.listStorefront.execute({
      categorySlug: query.category,
      filters: {
        text: query.q,
        sellerSlugs: query.seller,
        colors: query.color,
        condition: query.condition,
        sizes: query.size,
        priceMinCents: query.priceMin,
        priceMaxCents: query.priceMax,
        promo: query.promo,
        includeSoldOut: query.includeSoldOut,
      },
      sort: query.sort,
      after: query.cursor ?? null,
      limit: query.limit,
      facets: query.facets,
    });
    return toProductCardPage(page, (path) => this.storage.publicUrl(path));
  }

  @Get(':id/availability')
  @Header('cache-control', 'no-store')
  @ApiOperation({
    summary: 'Disponibilidade de agora',
    description: 'Por variante, sem a quantidade exata. Produto que não está à venda: 404 PRODUCT_NOT_FOUND.',
  })
  @ApiZodResponse(200, productAvailabilitySchema)
  @ApiProblems(404)
  async availability(@IdParam() id: string): Promise<ProductAvailabilityResponse> {
    return toAvailability(await this.getAvailability.execute(id));
  }
}
