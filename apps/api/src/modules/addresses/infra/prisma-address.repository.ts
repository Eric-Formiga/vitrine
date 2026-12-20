import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { AddressRepository, AddressSession } from '../application/address.repository.js';
import type { Address, AddressChanges, AddressData, BrazilianState } from '../domain/address.js';

type Row = Prisma.AddressGetPayload<object>;

/** O principal na frente, depois do mais novo para o mais antigo (o id, um UUID v7, desempata). */
const LIST_ORDER = [{ isDefault: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] as const satisfies Prisma.AddressOrderByWithRelationInput[];

function toAddress(row: Row): Address {
  // O banco confere o formato (CHECK): o estado só pode ser uma UF.
  return { ...row, state: row.state as BrazilianState };
}

@Injectable()
export class PrismaAddressRepository implements AddressRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<Address[]> {
    return (await this.prisma.address.findMany({ where: { userId }, orderBy: LIST_ORDER })).map(toAddress);
  }

  async find(userId: string, id: string): Promise<Address | null> {
    const row = await this.prisma.address.findFirst({ where: { id, userId } });
    return row ? toAddress(row) : null;
  }

  write<T>(userId: string, work: (session: AddressSession) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // Trava a pessoa até o fim da transação: as escritas dela entram uma depois da outra.
      // NO KEY: serializa as escritas de endereço da pessoa sem bloquear outras tabelas que
      // apontam para ela (carrinho, auditoria). Sugestão da revisão.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
      return work(sessionOf(tx, userId));
    });
  }
}

function sessionOf(tx: Prisma.TransactionClient, userId: string): AddressSession {
  return {
    count: () => tx.address.count({ where: { userId } }),

    async find(id) {
      const row = await tx.address.findFirst({ where: { id, userId } });
      return row ? toAddress(row) : null;
    },

    async list() {
      return (await tx.address.findMany({ where: { userId }, orderBy: LIST_ORDER })).map(toAddress);
    },

    async create(data: AddressData) {
      return toAddress(await tx.address.create({ data: { ...data, userId } }));
    },

    async update(id: string, changes: AddressChanges) {
      await tx.address.update({ where: { id, userId }, data: changes });
    },

    async makeDefault(id) {
      // Primeiro desmarca, depois marca: o índice único parcial aceita um principal por pessoa.
      await tx.address.updateMany({ where: { userId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      await tx.address.update({ where: { id, userId }, data: { isDefault: true } });
    },

    async remove(id) {
      await tx.address.delete({ where: { id, userId } });
    },
  };
}
