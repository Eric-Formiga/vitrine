import type { Prisma } from '../../generated/prisma/client.js';

import type { OrderEventType } from './order-events.js';

/** O cliente de dentro de uma transação interativa do Prisma (`prisma.$transaction(async (tx) => …)`). */
export type OutboxTransaction = Prisma.TransactionClient;

/**
 * Grava um fato do pedido na outbox, dentro da transação de quem o causa (AC-176): se a transação
 * falhar, o fato não existe; se der certo, existe exatamente uma vez. Devolve o id do evento.
 * Depois do commit, quem gravou pode chamar `OutboxRelay.wake()` para publicar na hora.
 */
export async function appendOrderEvent(tx: OutboxTransaction, type: OrderEventType, orderId: string): Promise<string> {
  const event = await tx.outboxEvent.create({
    data: { aggregateType: 'Order', aggregateId: orderId, type, payload: { orderId } },
    select: { id: true },
  });
  return event.id;
}
