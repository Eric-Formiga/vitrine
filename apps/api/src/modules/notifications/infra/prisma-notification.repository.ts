import { Inject, Injectable } from '@nestjs/common';
import type { StoreOrderData } from '@vitrine/emails';

import { ENV } from '../../../shared/config/config.module.js';
import type { Env } from '../../../shared/config/env.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { NotificationRepository, OrderPaidMessages, Recipient } from '../application/notification.repository.js';
import type { LatePaymentRefundedData, OrderExpiredData } from '@vitrine/emails';

const LOCAL_SITE = 'http://localhost:3000';
/** O motivo que o e-mail do estorno conta, por motivo gravado no pagamento. */
const REFUND_REASON_TEXT = {
  LATE_PAYMENT: 'o pagamento chegou depois que a reserva dos itens tinha vencido',
  AMOUNT_MISMATCH: 'o valor pago foi diferente do valor do pedido',
} as const;

const PAID_ORDER = {
  id: true,
  number: true,
  paidAt: true,
  grandTotalCents: true,
  user: { select: { email: true, name: true, deletedAt: true } },
  sellerOrders: {
    orderBy: { createdAt: 'asc' },
    select: {
      itemsSubtotalCents: true,
      shippingCents: true,
      shipDeadlineAt: true,
      seller: { select: { storeName: true, user: { select: { email: true, deletedAt: true } } } },
      items: { orderBy: { productTitle: 'asc' }, select: { productTitle: true, variantLabel: true, quantity: true, unitPriceCents: true, totalCents: true } },
    },
  },
} as const;

type SellerOrderRow = { itemsSubtotalCents: number; shippingCents: number; shipDeadlineAt: Date | null; items: { productTitle: string; variantLabel: string; quantity: number; unitPriceCents: number; totalCents: number }[]; seller: { storeName: string } };

function storeOrder(row: SellerOrderRow, paidAt: Date): StoreOrderData {
  return {
    storeName: row.seller.storeName,
    items: row.items.map((item) => ({ title: item.productTitle, variant: item.variantLabel, quantity: item.quantity, unitPriceCents: item.unitPriceCents, totalCents: item.totalCents })),
    subtotalCents: row.itemsSubtotalCents,
    shippingCents: row.shippingCents,
    totalCents: row.itemsSubtotalCents + row.shippingCents,
    shipBy: row.shipDeadlineAt ?? paidAt,
  };
}

// Lê o pedido e monta os dados de cada e-mail (só o que o modelo mostra). Conta excluída
// (LGPD) não recebe e-mail.
@Injectable()
export class PrismaNotificationRepository implements NotificationRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async claim(key: string, template: string): Promise<boolean> {
    await this.prisma.notification.createMany({ data: [{ key, template }], skipDuplicates: true });
    const row = await this.prisma.notification.findUniqueOrThrow({ where: { key }, select: { sentAt: true } });
    return row.sentAt === null;
  }

  async markSent(key: string): Promise<void> {
    await this.prisma.notification.update({ where: { key }, data: { sentAt: new Date() } });
  }

  async orderPaid(orderId: string): Promise<OrderPaidMessages | null> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: PAID_ORDER });
    if (!order) return null;
    const paidAt = order.paidAt ?? new Date();
    const stores = order.sellerOrders.map((row) => ({ row, data: storeOrder(row, paidAt) }));
    return {
      buyer: order.user.deletedAt ? null : {
        email: order.user.email,
        data: { buyerName: order.user.name ?? 'cliente', orderCode: order.number, orderUrl: this.orderUrl(order.id), paidAt, stores: stores.map((s) => s.data), totalCents: order.grandTotalCents },
      },
      sellers: stores
        .filter(({ row }) => !row.seller.user.deletedAt)
        .map(({ row, data }) => ({ email: row.seller.user.email, data: { orderCode: order.number, orderUrl: this.site('/minha-loja'), paidAt, store: data } })),
    };
  }

  async orderExpired(orderId: string): Promise<Recipient<OrderExpiredData> | null> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { number: true, grandTotalCents: true, user: { select: { email: true, name: true, deletedAt: true } } },
    });
    if (!order || order.user.deletedAt) return null;
    return { email: order.user.email, data: { buyerName: order.user.name ?? 'cliente', orderCode: order.number, cartUrl: this.site('/carrinho'), totalCents: order.grandTotalCents } };
  }

  // O valor, a data e o motivo do estorno são os gravados no pagamento na hora em que ele saiu (T-051): o e-mail
  // sai igual a cada nova tentativa, e a chave de idempotência do Resend não recusa um corpo diferente.
  async latePaymentRefunded(orderId: string): Promise<Recipient<LatePaymentRefundedData> | null> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        number: true,
        user: { select: { email: true, name: true, deletedAt: true } },
        payment: { select: { amountRefundedCents: true, refundedAt: true, refundReason: true } },
      },
    });
    const refund = order?.payment;
    if (!order || !refund?.refundedAt || !refund.refundReason || order.user.deletedAt) return null;
    return {
      email: order.user.email,
      data: {
        buyerName: order.user.name ?? 'cliente',
        orderCode: order.number,
        orderUrl: this.orderUrl(order.id),
        amountCents: refund.amountRefundedCents,
        reason: REFUND_REASON_TEXT[refund.refundReason],
        refundedAt: refund.refundedAt,
      },
    };
  }

  private orderUrl(orderId: string): string {
    return this.site(`/checkout/confirmacao?pedido=${orderId}`);
  }

  private site(path: string): string {
    return new URL(path, this.env.SITE_URL ?? LOCAL_SITE).toString();
  }
}
