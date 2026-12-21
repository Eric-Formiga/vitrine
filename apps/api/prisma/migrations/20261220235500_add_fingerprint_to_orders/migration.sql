-- A "impressão" do pedido (feature checkout, AC-163): SHA-256 dos itens e do endereço. Pedido
-- pendente da mesma pessoa com a mesma impressão é reaproveitado em vez de reservar de novo.
-- Nula nos pedidos criados antes desta migração (nunca batem com uma impressão nova).

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "fingerprint" CHAR(64);

-- CreateIndex
CREATE INDEX "orders_user_id_fingerprint_idx" ON "orders"("user_id", "fingerprint");
