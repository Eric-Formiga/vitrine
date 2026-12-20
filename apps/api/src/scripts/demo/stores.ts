import type { PixKey } from '../../modules/payments/domain/pix-key.js';
import type { ShippingSettings } from '../../modules/sellers/domain/shipping.js';

// As 6 lojas da demonstração (AC-116). Tudo aqui é inventado, e nada serve para entrar:
// - o CPF é fictício, com dígitos verificadores válidos, e vai cifrado pelo cofre da API;
// - a chave Pix é uma das chaves de teste do Banco Central que o sandbox do Asaas aceita
//   (as mesmas das gravações em test/fixtures/asaas);
// - a conta dona tem e-mail `.invalid` e nenhum login no Clerk: ninguém entra por ela.

export interface DemoStore {
  /** O endereço da loja; é por ele que o comando sabe se ela já existe. */
  slug: string;
  storeName: string;
  bio: string;
  instagram: string;
  ownerName: string;
  /** CPF só com os dígitos. */
  cpf: string;
  /** Slug do departamento de moda em que a loja mais vende. */
  mainCategory: string;
  pixKey: PixKey;
  shipping: ShippingSettings;
}

// ATENÇÃO: são chaves de TESTE do Banco Central, usadas só no sandbox do Asaas. Não
// pertencem a nenhuma loja e não recebem repasse de verdade: servem para a demonstração
// passar pela conferência da chave Pix e pelo fluxo de repasse simulado.
const SANDBOX_PIX_KEYS = ['cliente-a00001@pix.bcb.gov.br', 'cliente-a00002@pix.bcb.gov.br', 'cliente-a00003@pix.bcb.gov.br'];

function pixKeyFor(index: number): PixKey {
  return { type: 'EMAIL', key: SANDBOX_PIX_KEYS[index % SANDBOX_PIX_KEYS.length]! };
}

/** Frete por região (centavos): mais barato perto da origem. */
function rates(n: number, ne: number, co: number, se: number, s: number): ShippingSettings['rates'] {
  return { N: n, NE: ne, CO: co, SE: se, S: s };
}

const STORES: Omit<DemoStore, 'pixKey'>[] = [
  {
    slug: 'atelie-aurora',
    storeName: 'Ateliê Aurora',
    bio: 'Vestidos, blusas e alfaiataria feminina em tecidos naturais, com modelagem pensada para o dia a dia. Feito em pequenas tiragens, em São Paulo.',
    instagram: '@atelie.aurora',
    ownerName: 'Aurora Menezes',
    cpf: '28491576002',
    mainCategory: 'feminino',
    shipping: { originZip: '01310100', rates: rates(3290, 2690, 2290, 1490, 1890), freeShippingThresholdCents: 39900, handlingDays: 2 },
  },
  {
    slug: 'rua-21',
    storeName: 'Rua 21',
    bio: 'Streetwear masculino de algodão pesado, cortes largos e estampas de skate. Direto do Rio de Janeiro para a sua quebrada.',
    instagram: '@rua21.oficial',
    ownerName: 'Rafael Tavares',
    cpf: '73104826544',
    mainCategory: 'masculino',
    shipping: { originZip: '20040020', rates: rates(3490, 2490, 2390, 1590, 1990), freeShippingThresholdCents: 29900, handlingDays: 1 },
  },
  {
    slug: 'passo-certo',
    storeName: 'Passo Certo',
    bio: 'Tênis, sandálias, botas e sapatos para todo tipo de caminhada, com numeração de 34 a 45 e troca simples.',
    instagram: '@passocerto.calcados',
    ownerName: 'Paulo Cardoso',
    cpf: '94632051799',
    mainCategory: 'calcados',
    shipping: { originZip: '30130010', rates: rates(3190, 2290, 1890, 1390, 1790), freeShippingThresholdCents: 34900, handlingDays: 2 },
  },
  {
    slug: 'brecho-ciclo',
    storeName: 'Brechó Ciclo',
    bio: 'Peças usadas, selecionadas e higienizadas uma a uma, cada uma com o estado descrito. Moda que dura mais de uma dona.',
    instagram: '@brecho.ciclo',
    ownerName: 'Cecília Duarte',
    cpf: '15846709320',
    mainCategory: 'feminino',
    shipping: { originZip: '80010010', rates: rates(3390, 2590, 2190, 1690, 1290), freeShippingThresholdCents: 24900, handlingDays: 3 },
  },
  {
    slug: 'mare-alta',
    storeName: 'Maré Alta',
    bio: 'Moda praia e roupas leves para o verão inteiro: biquínis, maiôs, saídas, chapéus e bermudas, direto de Salvador.',
    instagram: '@mare.alta.praia',
    ownerName: 'Marina Albuquerque',
    cpf: '60285197401',
    mainCategory: 'feminino',
    shipping: { originZip: '40015970', rates: rates(2890, 1190, 2390, 1990, 2390), freeShippingThresholdCents: 29900, handlingDays: 2 },
  },
  {
    slug: 'casa-bossa',
    storeName: 'Casa Bossa',
    bio: 'Bolsas, cintos, óculos, bijuterias e bonés com acabamento de verdade, para fechar o look sem pesar no bolso.',
    instagram: '@casabossa.acessorios',
    ownerName: 'Beatriz Nogueira',
    cpf: '39720418613',
    mainCategory: 'acessorios',
    shipping: { originZip: '90010000', rates: rates(3590, 2790, 2390, 1790, 1190), freeShippingThresholdCents: 24900, handlingDays: 2 },
  },
];

export const DEMO_STORES: readonly DemoStore[] = STORES.map((store, index) => ({
  ...store,
  pixKey: pixKeyFor(index),
}));

/** O e-mail da conta dona: o domínio `.invalid` nunca existe, então ninguém recebe nem entra. */
export function ownerEmail(store: Pick<DemoStore, 'slug'>): string {
  return `${store.slug}@demo.vitrine.invalid`;
}

/** Sem login no Clerk: um identificador de mentira, que o Clerk nunca vai emitir. */
export function ownerClerkId(store: Pick<DemoStore, 'slug'>): string {
  return `demo_seed_${store.slug}`;
}
