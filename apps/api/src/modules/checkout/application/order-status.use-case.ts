import { Inject, Injectable } from '@nestjs/common';

import { OrderNotFoundError } from '../domain/checkout-errors.js';
import { type OrderStatusName, paymentPageStillValid } from '../domain/order.js';
import { ORDER_REPOSITORY, type OrderRepository, type PaidStoreOrder } from './order.repository.js';

export interface OrderStatusView {
  orderId: string;
  number: string;
  status: OrderStatusName;
  /** Quando a reserva do estoque vence. */
  expiresAt: Date;
  /** A página de pagamento, só enquanto ela ainda vale (aguardando o pagamento e dentro da reserva). */
  checkoutUrl: string | null;
  paidAt: Date | null;
  totalCents: number;
  /** AC-182: o que foi comprado de cada loja e o prazo de envio, só depois de pago. */
  stores: PaidStoreOrder[] | null;
}

// AC-166: a situação do pedido, para a página de confirmação perguntar a cada 2 segundos. Só o dono vê:
// o pedido de outra pessoa é como se não existisse.
@Injectable()
export class OrderStatusUseCase {
  constructor(@Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository) {}

  async execute(userId: string, orderId: string): Promise<OrderStatusView> {
    const order = await this.orders.statusOf(userId, orderId);
    if (!order) throw new OrderNotFoundError();
    const valid = paymentPageStillValid(order.status, order.reservationExpiresAt, new Date());
    return {
      orderId: order.orderId,
      number: order.number,
      status: order.status,
      expiresAt: order.reservationExpiresAt,
      checkoutUrl: valid ? order.checkoutUrl : null,
      paidAt: order.paidAt,
      totalCents: order.grandTotalCents,
      stores: order.paidAt ? order.stores : null,
    };
  }
}
