import { describe, expect, it } from 'vitest';

import { quantityProblem } from './cart.js';
import { hashCartToken, isCartTokenFormat, newCartToken } from './cart-token.js';

describe('regras do carrinho', () => {
  it('AC-140: de 1 a 10 por item, e nunca mais que o disponível @spec:AC-140', () => {
    expect(quantityProblem(3, 3)).toBeNull();
    expect(quantityProblem(4, 3)).toBe('out-of-stock');
    expect(quantityProblem(11, 50)).toBe('too-many');
    expect(quantityProblem(10, 10)).toBeNull();
  });

  it('AC-139: o token é aleatório, e o banco guarda só o hash @spec:AC-139', () => {
    const a = newCartToken();
    const b = newCartToken();
    expect(a.token).not.toBe(b.token);
    expect(isCartTokenFormat(a.token)).toBe(true);
    expect(a.hash).toBe(hashCartToken(a.token));
    expect(a.hash).not.toContain(a.token);
    expect(isCartTokenFormat("x' OR 1=1")).toBe(false);
  });
});
