import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { ApiProblems, ApiZodResponse, SECURITY_SCHEME } from '../../../shared/openapi/openapi.js';
import { IdParam } from '../../../shared/validation/id-param.pipe.js';
import { ZodBody } from '../../../shared/validation/zod-validation.js';
import { CurrentUser, type CurrentUserData } from '../../identity/http/current-user.decorator.js';
import { CreateAddressUseCase } from '../application/create-address.use-case.js';
import { DeleteAddressUseCase } from '../application/delete-address.use-case.js';
import { GetAddressUseCase } from '../application/get-address.use-case.js';
import { ListAddressesUseCase } from '../application/list-addresses.use-case.js';
import { UpdateAddressUseCase } from '../application/update-address.use-case.js';
import {
  type AddressResponse,
  addressSchema,
  type CreateAddressBody,
  createAddressSchema,
  toAddressResponse,
  type UpdateAddressBody,
  updateAddressSchema,
} from './address.dto.js';

// /v1/me/addresses — os endereços de entrega de quem está logado (AC-151, AC-152). Toda consulta
// é pela pessoa logada: o endereço de outra pessoa responde 404 ADDRESS_NOT_FOUND.
@Controller('me/addresses')
@ApiTags('conta')
@ApiBearerAuth(SECURITY_SCHEME)
export class AddressesController {
  constructor(
    private readonly listAddresses: ListAddressesUseCase,
    private readonly getAddress: GetAddressUseCase,
    private readonly createAddress: CreateAddressUseCase,
    private readonly updateAddress: UpdateAddressUseCase,
    private readonly deleteAddress: DeleteAddressUseCase,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Meus endereços', description: 'O principal na frente, depois do mais novo para o mais antigo.' })
  @ApiZodResponse(200, z.array(addressSchema))
  @ApiProblems(401)
  async list(@CurrentUser() user: CurrentUserData): Promise<AddressResponse[]> {
    return (await this.listAddresses.execute(user.id)).map(toAddressResponse);
  }

  @Post()
  @ApiOperation({
    summary: 'Guardar um endereço',
    description: 'O primeiro nasce principal. Com isDefault, o principal de antes é desmarcado. No máximo 10 por pessoa: 422 ADDRESS_LIMIT.',
  })
  @ApiZodResponse(201, addressSchema, 'Criado')
  @ApiProblems(400, 401, 422)
  async create(@CurrentUser() user: CurrentUserData, @ZodBody(createAddressSchema) body: CreateAddressBody): Promise<AddressResponse> {
    return toAddressResponse(await this.createAddress.execute(user.id, body));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Um endereço meu', description: 'De outra pessoa: 404 ADDRESS_NOT_FOUND.' })
  @ApiZodResponse(200, addressSchema)
  @ApiProblems(401, 404)
  async get(@CurrentUser() user: CurrentUserData, @IdParam() id: string): Promise<AddressResponse> {
    return toAddressResponse(await this.getAddress.execute(user.id, id));
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Editar um endereço meu',
    description: 'Só os campos enviados mudam. isDefault true troca o principal; de outra pessoa: 404 ADDRESS_NOT_FOUND.',
  })
  @ApiZodResponse(200, addressSchema)
  @ApiProblems(400, 401, 404)
  async update(
    @CurrentUser() user: CurrentUserData,
    @IdParam() id: string,
    @ZodBody(updateAddressSchema) body: UpdateAddressBody,
  ): Promise<AddressResponse> {
    return toAddressResponse(await this.updateAddress.execute(user.id, id, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Apagar um endereço meu', description: 'Apagar o principal promove o mais recente dos que sobram.' })
  @ApiNoContentResponse({ description: 'Apagado' })
  @ApiProblems(401, 404)
  async remove(@CurrentUser() user: CurrentUserData, @IdParam() id: string): Promise<void> {
    await this.deleteAddress.execute(user.id, id);
  }
}
