import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'vitrine:isPublic';

// Toda rota é privada por padrão; @Public() abre uma rota (health, webhooks, catálogo).
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);

export const IS_OPTIONAL_AUTH = 'vitrine:isOptionalAuth';

/**
 * Login opcional (carrinho, ASM-049): sem o cabeçalho Authorization, a rota segue sem pessoa
 * logada; com ele, o token é conferido como em qualquer rota privada (inválido: 401).
 */
export const OptionalAuth = (): MethodDecorator & ClassDecorator => SetMetadata(IS_OPTIONAL_AUTH, true);

/** Numa classe com @OptionalAuth(), esta rota exige login (ex.: juntar o carrinho). */
export const RequiredAuth = (): MethodDecorator => SetMetadata(IS_OPTIONAL_AUTH, false);
