-- Estorno do pagamento que não pagou o pedido (feature confirmacao, AC-175): o valor, quando saiu e por
-- quê ficam gravados uma vez, e o e-mail lê sempre os mesmos (a chave de idempotência do Resend recusa
-- um corpo diferente para a mesma chave).

-- CreateEnum
CREATE TYPE "PaymentRefundReason" AS ENUM ('LATE_PAYMENT', 'AMOUNT_MISMATCH');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "refund_reason" "PaymentRefundReason",
ADD COLUMN     "refunded_at" TIMESTAMP(3);

-- O estorno de um pagamento de valor diferente do pedido (AMOUNT_MISMATCH) pode passar do total do
-- pedido: o que limita é o que foi pago, e o Asaas já recusa estornar mais do que isso. O resto da
-- conferência (valores positivos, líquido não negativo) continua, e o estorno só vem com data e motivo.
ALTER TABLE "payments" DROP CONSTRAINT "payments_amounts_check";
ALTER TABLE "payments" ADD CONSTRAINT "payments_amounts_check" CHECK (
  amount_cents > 0 AND (net_amount_cents IS NULL OR net_amount_cents >= 0)
  AND amount_refunded_cents >= 0
  AND ((amount_refunded_cents = 0) OR (refunded_at IS NOT NULL AND refund_reason IS NOT NULL))
);
