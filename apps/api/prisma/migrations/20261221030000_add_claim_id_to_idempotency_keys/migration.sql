-- Dono da chave de idempotência (feature checkout): a retomada de uma chave abandonada troca o dono,
-- e só o dono atual guarda a resposta ou solta a chave. Nulo nas chaves anteriores a esta migração.

-- AlterTable
ALTER TABLE "idempotency_keys" ADD COLUMN     "claim_id" UUID;
