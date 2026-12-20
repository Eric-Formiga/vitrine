import request from 'supertest';

import type { TestApp } from './admin-test-kit.js';

// Kit dos testes do carrinho: as chamadas como visitante (token) ou como pessoa logada.

export interface CartCaller {
  auth?: string;
  token?: string;
}

function as<T extends request.Test>(req: T, caller: CartCaller): T {
  if (caller.auth) req.set('authorization', caller.auth);
  if (caller.token) req.set('x-cart-token', caller.token);
  return req;
}

export const cartApi = (t: TestApp) => {
  const http = () => request(t.app.getHttpServer());
  return {
    add: (caller: CartCaller, variantId: string, quantity = 1) => as(http().post('/v1/cart/items'), caller).send({ variantId, quantity }),
    change: (caller: CartCaller, itemId: string, quantity: number) => as(http().patch(`/v1/cart/items/${itemId}`), caller).send({ quantity }),
    remove: (caller: CartCaller, itemId: string) => as(http().delete(`/v1/cart/items/${itemId}`), caller),
    get: (caller: CartCaller, query = '') => as(http().get(`/v1/cart${query}`), caller),
    merge: (caller: CartCaller) => as(http().post('/v1/cart/merge'), caller),
  };
};

/** Os ids das variantes de um produto, pelo tamanho e cor. */
export async function variantIds(prisma: TestApp['prisma'], productId: string): Promise<Record<string, string>> {
  const rows = await prisma.productVariant.findMany({ where: { productId }, select: { id: true, size: true, color: true } });
  return Object.fromEntries(rows.map((v) => [`${v.size}/${v.color}`, v.id]));
}
