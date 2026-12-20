-- CreateIndex
CREATE INDEX "products_status_published_at_id_idx" ON "products"("status", "published_at" DESC, "id" DESC);
