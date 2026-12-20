import { SkipThrottle } from '@nestjs/throttler';

/**
 * Tira a rota (ou o controller) do limite de pedidos por IP. Para o que chega de poucos IPs, em
 * rajadas, e não é de visitante: health checks da plataforma e webhooks do Clerk e do Asaas.
 */
export const SkipRateLimit = (): MethodDecorator & ClassDecorator => SkipThrottle();
