import { Module } from '@nestjs/common';

import { SuggestUseCase } from './application/suggest.use-case.js';
import { SUGGESTIONS_REPOSITORY } from './application/suggestions.repository.js';
import { SuggestionsController } from './http/suggestions.controller.js';
import { PrismaSuggestionsRepository } from './infra/prisma-suggestions.repository.js';

// Busca (feature busca, spec 03): as sugestões da caixa de busca. Módulo próprio: lê o catálogo
// direto do banco, sem importar nada do módulo `catalog`. A porta do Storage vem do MediaModule (global).
@Module({
  controllers: [SuggestionsController],
  providers: [SuggestUseCase, { provide: SUGGESTIONS_REPOSITORY, useClass: PrismaSuggestionsRepository }],
})
export class SearchModule {}
