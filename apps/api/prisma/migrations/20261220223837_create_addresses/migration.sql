-- Endereços de entrega da conta (feature carrinho, spec 04).

-- CreateTable
CREATE TABLE "addresses" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "recipient_name" TEXT NOT NULL,
    "zip_code" CHAR(8) NOT NULL,
    "street" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "complement" TEXT,
    "district" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" CHAR(2) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "addresses_user_id_created_at_idx" ON "addresses"("user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Uma pessoa tem no máximo um endereço principal. É o banco quem garante, mesmo com dois pedidos
-- ao mesmo tempo (declarado também no schema.prisma, como o do SKU das variantes, para a próxima migração gerada não o apagar).
CREATE UNIQUE INDEX "addresses_user_id_default_key" ON "addresses"("user_id") WHERE (is_default);

-- O formato também é conferido no banco: CEP só com 8 dígitos e UF com 2 letras maiúsculas.
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_zip_code_check" CHECK (zip_code ~ '^[0-9]{8}$');
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_state_check" CHECK (state ~ '^[A-Z]{2}$');
