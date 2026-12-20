import { Inject, Injectable } from '@nestjs/common';

import { type Product, type ProductTransition, transition } from '../domain/product.js';
import { PRODUCT_REPOSITORY, type ProductRepository } from './product.repository.js';
import { AnnounceChangeService } from '../../storefront-cache/application/announce-change.service.js';

// AC-079, AC-080: o admin suspende o produto ativo (com motivo) e reativa o suspenso.
// Sem If-Match, mas a versão sobe; o antes e o depois vão para a auditoria.
@Injectable()
export class ModerateProductUseCase {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    private readonly cache: AnnounceChangeService,
  ) {}

  suspend(productId: string, reason: string, now = new Date()): Promise<Product> {
    return this.decide(productId, { kind: 'suspend', reason }, now);
  }

  reinstate(productId: string, now = new Date()): Promise<Product> {
    return this.decide(productId, { kind: 'reinstate' }, now);
  }

  private async decide(productId: string, change: ProductTransition, now: Date): Promise<Product> {
    const product = await this.products.moderate(productId, (current) => transition(current, change, now));
    await this.cache.announce({ kind: 'product', productId: product.id, sellerId: product.sellerId });
    return product;
  }
}
