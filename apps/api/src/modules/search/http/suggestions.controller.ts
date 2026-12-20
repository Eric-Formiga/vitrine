import { Controller, Get, Header, Inject, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { Public } from '../../../shared/auth/public.decorator.js';
import { ApiProblems, ApiZodResponse } from '../../../shared/openapi/openapi.js';
import { ZodValidationPipe } from '../../../shared/validation/zod-validation.js';
import { STORAGE_GATEWAY, type StorageGateway } from '../../media/application/storage-gateway.port.js';
import { SuggestUseCase } from '../application/suggest.use-case.js';
import {
  SUGGESTION_TEXT_MAX,
  type SuggestionsQuery,
  type SuggestionsResponse,
  suggestionsQuerySchema,
  suggestionsSchema,
  toSuggestionsResponse,
} from './suggestions.dto.js';

// /v1/search — a caixa de busca do site (feature busca), para qualquer visitante.
@Controller('search')
@Public()
@ApiTags('busca')
export class SuggestionsController {
  constructor(
    private readonly suggest: SuggestUseCase,
    @Inject(STORAGE_GATEWAY) private readonly storage: StorageGateway,
  ) {}

  @Get('suggestions')
  // A cada letra a resposta muda e o estoque também: nada de cache no caminho.
  @Header('cache-control', 'no-store')
  @ApiOperation({
    summary: 'Sugestões da caixa de busca',
    description:
      'Até 6 produtos à venda (ativos, de loja aprovada e com variante disponível) cujo título, categoria ou loja ' +
      'tem uma palavra começando pelo termo, os mais relevantes primeiro, e até 3 categorias ativas. ' +
      'Com menos de 2 letras, as listas vêm vazias. Caractere de controle ou mais de 100 caracteres: 400.',
  })
  @ApiQuery({ name: 'q', required: false, description: `O que a pessoa já digitou, até ${SUGGESTION_TEXT_MAX} caracteres.` })
  @ApiZodResponse(200, suggestionsSchema)
  @ApiProblems(400)
  async suggestions(@Query(new ZodValidationPipe(suggestionsQuerySchema)) { q }: SuggestionsQuery): Promise<SuggestionsResponse> {
    return toSuggestionsResponse(await this.suggest.execute(q), (path) => this.storage.publicUrl(path));
  }
}
