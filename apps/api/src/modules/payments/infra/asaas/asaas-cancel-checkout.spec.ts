import { describe, expect, it } from 'vitest';

import { PaymentProviderError } from '../../domain/payment-errors.js';
import { AsaasGateway } from './asaas.gateway.js';
import { AsaasHttpClient } from './asaas-http.client.js';

// Sem gravação do sandbox (não há chave, ASM-054): o adaptador é provado com as respostas que a
// documentação do Asaas descreve para `POST /v3/checkouts/{id}/cancel`.
function gatewayAnswering(status: number, body: unknown) {
  const calls: { method: string; url: string; body: string | undefined }[] = [];
  const gateway = new AsaasGateway(
    new AsaasHttpClient({
      apiKey: 'chave-de-teste',
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      fetch: async (input, init) => {
        calls.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body as string | undefined });
        return new Response(JSON.stringify(body), { status });
      },
    }),
  );
  return { gateway, calls };
}

describe('cancelar o Checkout no Asaas (ASM-054)', () => {
  it('ASM-054: POST em /checkouts/{id}/cancel, com o id na rota e sem corpo útil', async () => {
    const { gateway, calls } = gatewayAnswering(200, { id: 'chk_1', status: 'CANCELED' });

    await expect(gateway.cancelCheckout('chk_1')).resolves.toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://api-sandbox.asaas.com/v3/checkouts/chk_1/cancel' });
  });

  it('ASM-054: o id é escapado na rota @spec:AC-164', async () => {
    const { gateway, calls } = gatewayAnswering(200, {});
    await gateway.cancelCheckout('a/b?c');
    expect(calls[0]!.url).toBe('https://api-sandbox.asaas.com/v3/checkouts/a%2Fb%3Fc/cancel');
  });

  it('ASM-054: Checkout que já não existe (404) conta como cancelado; repetir é seguro', async () => {
    const { gateway } = gatewayAnswering(404, { errors: [{ code: 'not_found', description: 'Checkout não encontrado.' }] });
    await expect(gateway.cancelCheckout('chk_sumiu')).resolves.toBeUndefined();
    await expect(gateway.cancelCheckout('chk_sumiu')).resolves.toBeUndefined();
  });

  it('ASM-054: outra recusa ou queda do Asaas continua erro, para a fila tentar de novo', async () => {
    for (const status of [400, 401, 500, 503]) {
      const { gateway } = gatewayAnswering(status, { errors: [{ code: 'x', description: 'recusado' }] });
      const falha = await gateway.cancelCheckout('chk_1').catch((error: unknown) => error);
      expect(falha, String(status)).toBeInstanceOf(PaymentProviderError);
      expect((falha as PaymentProviderError).providerStatus).toBe(status);
    }
  });
});
