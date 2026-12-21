import { Injectable } from '@nestjs/common';

import { appendOrderEvent, type OutboxTransaction } from '../../../shared/outbox/outbox.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type {
  ConfirmedPayment,
  ConfirmOutcome,
  PaymentConfirmationRepository,
  RecordedRefund,
} from '../application/payment-confirmation.repository.js';

interface LockedOrder {
  status: string;
  userId: string;
  grandTotalCents: number;
}

interface LockedReservation {
  variantId: string;
  quantity: number;
}

const PAYABLE = ['PENDING_PAYMENT', 'PAYMENT_FAILED'];

// Pedido pago numa transação só, travando na ordem do checkout (pedido, reservas, variantes por
// id), a mesma da reserva e da liberação: sem deadlock com a expiração ou com outra compra.
@Injectable()
export class PrismaPaymentConfirmationRepository implements PaymentConfirmationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async confirm(orderId: string, payment: ConfirmedPayment, paidAt: Date, shipDeadlineAt: Date): Promise<ConfirmOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const [order] = await tx.$queryRaw<LockedOrder[]>`
        SELECT status::text, user_id::text AS "userId", grand_total_cents AS "grandTotalCents"
        FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      if (!order) return 'not-found';
      if (order.status === 'PAID' || order.status === 'COMPLETED') {
        // Outra cobrança já pagou este pedido: esta é um segundo pagamento (a pessoa pagou duas vezes).
        const stored = await tx.payment.findUnique({ where: { orderId }, select: { asaasPaymentId: true } });
        if (stored?.asaasPaymentId && stored.asaasPaymentId !== payment.asaasPaymentId) return 'duplicate';
        await this.recordPayment(tx, orderId, payment, paidAt);
        return 'already-paid';
      }
      if (!PAYABLE.includes(order.status)) return 'late';
      if (payment.amountCents !== order.grandTotalCents) return 'amount-mismatch';

      const reservations = await tx.$queryRaw<LockedReservation[]>`
        SELECT variant_id::text AS "variantId", quantity FROM stock_reservations
        WHERE order_id = ${orderId}::uuid AND status = 'ACTIVE'
        ORDER BY variant_id FOR UPDATE`;
      // Pedido sem reserva (o Asaas falhou e as reservas já voltaram, T-046): pagar agora venderia
      // sem estoque. Fica como pagamento tardio (reembolso, T-051).
      if (reservations.length === 0) return 'late';

      await this.commitStock(tx, orderId, reservations);
      await tx.$executeRaw`UPDATE orders SET status = 'PAID', paid_at = ${paidAt}, updated_at = now() WHERE id = ${orderId}::uuid`;
      await tx.$executeRaw`
        UPDATE seller_orders SET status = 'AWAITING_SHIPMENT', ship_deadline_at = ${shipDeadlineAt}, updated_at = now()
        WHERE order_id = ${orderId}::uuid`;
      await this.recordPayment(tx, orderId, payment, paidAt);
      await this.clearPurchasedFromCart(tx, order.userId, reservations);
      await appendOrderEvent(tx, 'OrderPaid', orderId);
      return 'paid';
    });
  }

  async markRefused(orderId: string): Promise<boolean> {
    const changed = await this.prisma.$executeRaw`
      UPDATE orders SET status = 'PAYMENT_FAILED', updated_at = now()
      WHERE id = ${orderId}::uuid AND status = 'PENDING_PAYMENT' AND reservation_expires_at > now()`;
    return changed > 0;
  }

  async recordRefund({ orderId, asaasPaymentId, amountCents, reason, refundedAt }: RecordedRefund): Promise<'recorded' | 'already' | 'no-payment'> {
    return this.prisma.$transaction(async (tx) => {
      // O pedido primeiro, como em toda mudança de pedido; o UPDATE condicional decide quem grava: só o primeiro.
      await tx.$executeRaw`SELECT 1 FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        UPDATE payments SET
          status = 'REFUNDED', asaas_payment_id = COALESCE(asaas_payment_id, ${asaasPaymentId}),
          amount_refunded_cents = ${amountCents}, refunded_at = ${refundedAt}, refund_reason = ${reason}::"PaymentRefundReason",
          updated_at = now()
        WHERE order_id = ${orderId}::uuid AND status <> 'REFUNDED'
        RETURNING id`;
      if (!row) return (await tx.payment.count({ where: { orderId } })) > 0 ? 'already' : 'no-payment';
      await appendOrderEvent(tx, 'LatePaymentRefunded', orderId);
      return 'recorded';
    });
  }

  /** Baixa o estoque e o reservado de cada variante, na ordem de id, e confirma as reservas. */
  private async commitStock(tx: OutboxTransaction, orderId: string, reservations: LockedReservation[]): Promise<void> {
    for (const { variantId, quantity } of reservations) {
      await tx.$executeRaw`
        UPDATE product_variants SET stock = stock - ${quantity}, reserved = reserved - ${quantity}, updated_at = now()
        WHERE id = ${variantId}::uuid`;
    }
    await tx.$executeRaw`UPDATE stock_reservations SET status = 'COMMITTED' WHERE order_id = ${orderId}::uuid AND status = 'ACTIVE'`;
  }

  /**
   * O que o Asaas confirmou. RECEIVED depois de CONFIRMED só avança, nunca volta, e mantém a data
   * da confirmação original (sugestão do Revisor).
   */
  private async recordPayment(tx: OutboxTransaction, orderId: string, payment: ConfirmedPayment, at: Date): Promise<void> {
    const received = payment.status === 'RECEIVED';
    const from = received ? ['PENDING', 'CONFIRMED'] : ['PENDING'];
    await tx.$executeRaw`
      UPDATE payments SET
        asaas_payment_id = ${payment.asaasPaymentId},
        status = ${payment.status}::"PaymentStatus",
        billing_type = ${payment.billingType}::"PaymentBillingType",
        net_amount_cents = ${payment.netAmountCents},
        confirmed_at = COALESCE(confirmed_at, ${at}),
        received_at = CASE WHEN ${received} THEN ${at} ELSE received_at END,
        updated_at = now()
      WHERE order_id = ${orderId}::uuid AND status::text = ANY(${from})`;
  }

  /** Tira do carrinho da pessoa só o que ela comprou: o que entrou depois, em outra aba, fica. */
  private async clearPurchasedFromCart(tx: OutboxTransaction, userId: string, reservations: LockedReservation[]): Promise<void> {
    const variantIds = reservations.map((r) => r.variantId);
    await tx.$executeRaw`
      DELETE FROM cart_items ci USING carts c
      WHERE ci.cart_id = c.id AND c.user_id = ${userId}::uuid AND ci.variant_id = ANY(${variantIds}::uuid[])`;
  }
}
