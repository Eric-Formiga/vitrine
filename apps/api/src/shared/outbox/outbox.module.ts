import { Global, Module } from '@nestjs/common';

import { OutboxRelay } from './outbox-relay.js';

// Outbox (ARCHITECTURE §5): quem grava um fato usa `appendOrderEvent` na própria transação e,
// depois do commit, pode acordar o relay. Global: checkout e pagamentos usam o mesmo relay.
@Global()
@Module({
  providers: [OutboxRelay],
  exports: [OutboxRelay],
})
export class OutboxModule {}
