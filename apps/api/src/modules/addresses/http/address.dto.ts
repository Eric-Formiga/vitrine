import { z } from 'zod';

import { type Address, isState, normalizeZipCode } from '../domain/address.js';

// Formatos das rotas de endereços da conta. Cada schema com .meta({ id }) vira um componente
// do contrato OpenAPI e um tipo do @vitrine/api-client (ADR-0008). Os erros de campo saem no
// 400 padrão, com `errors[].field` igual ao nome do campo do corpo.

// O Postgres recusa o caractere nulo num texto (erro 22021, que viraria 500): caractere de
// controle no que a pessoa digita é 400, como qualquer entrada inválida.
const isControl = (char: string) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f;
const noControl = (value: string) => ![...value].some(isControl);

/** Texto obrigatório: sem espaços nas pontas, sem vazio e sem caractere de controle. */
const required = (what: string, max: number) =>
  z
    .string({ error: `Informe ${what}.` })
    .trim()
    .min(1, `Informe ${what}.`)
    .max(max, `Use no máximo ${max} caracteres.`)
    .refine(noControl, 'Caractere inválido.');

const COMPLEMENT_MAX = 60;

const fields = {
  label: required('um nome para o endereço (ex.: Casa)', 40),
  recipientName: required('o nome de quem recebe', 120),
  zipCode: z
    .string({ error: 'Informe o CEP com 8 dígitos.' })
    .refine((value) => normalizeZipCode(value) !== null, 'Informe o CEP com 8 dígitos.')
    .overwrite((value) => normalizeZipCode(value) ?? value)
    .describe('8 dígitos; o traço ("01310-100") é aceito e removido.'),
  street: required('a rua', 120),
  number: required('o número (ou S/N)', 20),
  complement: z
    .string()
    .trim()
    .max(COMPLEMENT_MAX, `Use no máximo ${COMPLEMENT_MAX} caracteres.`)
    .refine(noControl, 'Caractere inválido.')
    .nullable()
    .describe('Opcional; vazio ou nulo apaga.'),
  district: required('o bairro', 80),
  city: required('a cidade', 80),
  state: z
    .string({ error: 'Informe a UF.' })
    .trim()
    .toUpperCase()
    .refine(isState, 'UF inexistente: use a sigla do estado, ex.: SP.')
    .describe('Sigla do estado, 2 letras; minúsculas são aceitas.'),
  isDefault: z.boolean({ error: 'Use true ou false.' }),
};

export const createAddressSchema = z
  .object({
    label: fields.label,
    recipientName: fields.recipientName,
    zipCode: fields.zipCode,
    street: fields.street,
    number: fields.number,
    complement: fields.complement.optional(),
    district: fields.district,
    city: fields.city,
    state: fields.state,
    isDefault: fields.isDefault.optional().describe('Marcar desmarca o principal de antes. O primeiro endereço é sempre o principal.'),
  })
  .strict()
  .meta({ id: 'CreateAddress' });

export const updateAddressSchema = z
  .object({
    label: fields.label.optional(),
    recipientName: fields.recipientName.optional(),
    zipCode: fields.zipCode.optional(),
    street: fields.street.optional(),
    number: fields.number.optional(),
    complement: fields.complement.optional(),
    district: fields.district.optional(),
    city: fields.city.optional(),
    state: fields.state.optional(),
    isDefault: fields.isDefault.optional().describe('true troca o principal; false no que já é o principal não muda nada.'),
  })
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, { message: 'Informe ao menos um campo para alterar.' })
  .meta({ id: 'UpdateAddress', description: 'Só os campos enviados mudam.' });

export type CreateAddressBody = z.output<typeof createAddressSchema>;
export type UpdateAddressBody = z.output<typeof updateAddressSchema>;

export const addressSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    recipientName: z.string(),
    zipCode: z.string().describe('8 dígitos, sem traço.'),
    street: z.string(),
    number: z.string(),
    complement: z.string().nullable(),
    district: z.string(),
    city: z.string(),
    state: z.string().describe('UF, 2 letras maiúsculas.'),
    isDefault: z.boolean(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Address' });

export type AddressResponse = z.output<typeof addressSchema>;

/** Campo a campo: o dono do endereço (`userId`) nunca sai da API. */
export function toAddressResponse(address: Address): AddressResponse {
  return {
    id: address.id,
    label: address.label,
    recipientName: address.recipientName,
    zipCode: address.zipCode,
    street: address.street,
    number: address.number,
    complement: address.complement,
    district: address.district,
    city: address.city,
    state: address.state,
    isDefault: address.isDefault,
    createdAt: address.createdAt.toISOString(),
  };
}
