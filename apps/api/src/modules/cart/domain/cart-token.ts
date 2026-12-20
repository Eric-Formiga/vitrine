import { createHash, randomBytes } from 'node:crypto';

// Token do carrinho de visitante (ASM-045): 32 bytes aleatórios em base64url. O banco guarda só o
// SHA-256: quem lê o banco não consegue usar o carrinho de ninguém.

const TOKEN_FORMAT = /^[\w-]{43}$/;

export function newCartToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashCartToken(token) };
}

export function hashCartToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Token fora do formato é tratado como desconhecido: nunca chega ao banco. */
export function isCartTokenFormat(token: string): boolean {
  return TOKEN_FORMAT.test(token);
}
