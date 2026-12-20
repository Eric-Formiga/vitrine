import { type ProductCondition, slugCandidates } from '../../modules/catalog/domain/product.js';
import type { VariantInput } from '../../modules/catalog/domain/variant.js';

// Os 48 produtos da demonstração, 8 por loja (AC-116). Quem identifica o produto é o
// endereço dele na loja, que sai do título (`slugCandidates`): trocar um título aqui cria
// outro produto. Preços em centavos inteiros.

export interface DemoProduct {
  /** Slug da loja dona. */
  store: string;
  title: string;
  description: string;
  /** Slug da categoria (a mais específica). */
  category: string;
  condition: ProductCondition;
  variants: VariantInput[];
}

/** O endereço do produto na loja: o primeiro que o título gera, como o catálogo faz ao criar. */
export function demoProductSlug(title: string): string {
  return slugCandidates(title).next().value as string;
}

/** A chave do produto na demonstração: `loja/produto`. É como as fotos apontam para ele. */
export function demoProductKey(product: Pick<DemoProduct, 'store' | 'title'>): string {
  return `${product.store}/${demoProductSlug(product.title)}`;
}

type Color = readonly [name: string, hex: string];

const CLOTHING = {
  all: ['PP', 'P', 'M', 'G', 'GG'],
  mid: ['P', 'M', 'G', 'GG'],
  small: ['PP', 'P', 'M', 'G'],
  large: ['M', 'G', 'GG'],
};

interface Grid {
  sizes: readonly string[];
  colors: readonly Color[];
  priceCents: number;
  /** Preço "de", maior que o preço: o produto aparece em promoção. */
  compareAtCents?: number;
  weightGrams: number;
  /** 0 = esgotado; sem valor, o estoque varia de 2 a 8 unidades conforme a posição. */
  stock?: number;
}

const STOCK_CYCLE = [6, 4, 8, 3, 5, 2, 7];

/** Uma linha por tamanho e cor, com estoque que varia de forma previsível. */
function grid({ sizes, colors, priceCents, compareAtCents, weightGrams, stock }: Grid): VariantInput[] {
  return colors.flatMap(([color, colorHex], colorIndex) =>
    sizes.map((size, sizeIndex) => ({
      size,
      color,
      colorHex,
      priceCents,
      ...(compareAtCents ? { compareAtCents } : {}),
      stock: stock ?? STOCK_CYCLE[(colorIndex * sizes.length + sizeIndex) % STOCK_CYCLE.length]!,
      weightGrams,
    })),
  );
}

/** Peça única de brechó: um tamanho, uma unidade (ou nenhuma, se já foi vendida). */
function used(size: string, color: Color, priceCents: number, weightGrams: number, stock = 1, compareAtCents?: number): VariantInput[] {
  return grid({ sizes: [size], colors: [color], priceCents, weightGrams, stock, ...(compareAtCents ? { compareAtCents } : {}) });
}

const shoes = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

const PRETO: Color = ['Preto', '#1A1A1A'];
const BRANCO: Color = ['Branco', '#FFFFFF'];
const OFF_WHITE: Color = ['Off-white', '#F2EBDD'];
const CARAMELO: Color = ['Caramelo', '#B07A45'];
const MARROM: Color = ['Marrom', '#4E3524'];
const MARINHO: Color = ['Marinho', '#1F2A44'];
const AZUL_JEANS: Color = ['Azul-jeans', '#4A6FA5'];
const NUDE: Color = ['Nude', '#D9B9A0'];
const NATURAL: Color = ['Natural', '#D8BF8A'];
const VERMELHO: Color = ['Vermelho', '#B3202A'];

const ATELIE: DemoProduct[] = [
  {
    store: 'atelie-aurora',
    title: 'Vestido Midi de Linho',
    description: 'Linho lavado com forro de algodão, decote quadrado e fenda lateral.\nModelagem soltinha, que não marca e amassa pouco.',
    category: 'vestidos-femininos',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.all, colors: [['Terracota', '#C2693E'], OFF_WHITE], priceCents: 28900, weightGrams: 420 }),
  },
  {
    store: 'atelie-aurora',
    title: 'Vestido Longo Floral Verão',
    description: 'Viscose leve com estampa floral exclusiva, alças ajustáveis e costas com elástico.\nComprimento abaixo do joelho.',
    category: 'vestidos-femininos',
    condition: 'NEW',
    variants: grid({
      sizes: CLOTHING.mid,
      colors: [['Azul-floral', '#3E5C8A']],
      priceCents: 24900,
      compareAtCents: 31900,
      weightGrams: 380,
    }),
  },
  {
    store: 'atelie-aurora',
    title: 'Blusa de Seda Fluida',
    description: 'Seda com toque acetinado e caimento fluido, manga bufante e botões forrados.\nLavar à mão, em água fria.',
    category: 'blusas-femininas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.small, colors: [['Champagne', '#E6D3B3'], PRETO], priceCents: 18900, weightGrams: 190 }),
  },
  {
    store: 'atelie-aurora',
    title: 'Camisa Oversize de Algodão',
    description: 'Algodão egípcio com fio 80, ombro caído e punhos largos.\nPara usar aberta sobre uma regata ou fechada, com calça de alfaiataria.',
    category: 'blusas-femininas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [BRANCO, ['Azul-claro', '#A9C4E4']], priceCents: 15900, weightGrams: 300 }),
  },
  {
    store: 'atelie-aurora',
    title: 'Calça Pantalona de Linho',
    description: 'Linho misto com cintura alta, pregas frontais e zíper lateral invisível.\nPerna ampla, que alonga a silhueta.',
    category: 'calcas-femininas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [['Verde-oliva', '#6B7A3A'], PRETO], priceCents: 26900, weightGrams: 520 }),
  },
  {
    store: 'atelie-aurora',
    title: 'Saia Midi Plissada',
    description: 'Poliéster com plissado permanente que não perde a forma na lavagem.\nCós elástico largo e forro curto.',
    category: 'saias',
    condition: 'NEW',
    variants: grid({
      sizes: CLOTHING.small,
      colors: [['Verde-oliva', '#6B7A3A']],
      priceCents: 19900,
      compareAtCents: 24900,
      weightGrams: 310,
    }),
  },
  {
    store: 'atelie-aurora',
    title: 'Jaqueta Jeans Cropped',
    description: 'Jeans de algodão com elastano, lavagem média e bolsos frontais com botão.\nCorte curto, na cintura. Esgotada: volta na próxima tiragem.',
    category: 'casacos-femininos',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [AZUL_JEANS], priceCents: 31900, weightGrams: 640, stock: 0 }),
  },
  {
    store: 'atelie-aurora',
    title: 'Short Jeans Destroyed',
    description: 'Jeans de algodão com lavagem clara, cintura alta e detalhes desfiados nos bolsos.\nBarra dobrada, na altura da coxa.',
    category: 'shorts-femininos',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [['Azul-claro', '#8FB3DB']], priceCents: 12900, weightGrams: 300 }),
  },
];

const RUA_21: DemoProduct[] = [
  {
    store: 'rua-21',
    title: 'Camiseta Oversized Heavy Cotton',
    description: 'Algodão de 220 g/m² com gola reforçada e ombro caído.\nCorte largo: se prefere mais justa, peça um tamanho abaixo.',
    category: 'camisetas-masculinas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [PRETO, OFF_WHITE, ['Cinza-mescla', '#9A9A9A']], priceCents: 8900, weightGrams: 280 }),
  },
  {
    store: 'rua-21',
    title: 'Moletom Canguru de Algodão',
    description: 'Moletom felpado por dentro, com capuz duplo e bolso canguru.\nCorte reto, com punhos e barra em ribana.',
    category: 'casacos-masculinos',
    condition: 'NEW',
    variants: grid({
      sizes: CLOTHING.mid,
      colors: [['Argila', '#B98C7A']],
      priceCents: 17900,
      compareAtCents: 21900,
      weightGrams: 700,
    }),
  },
  {
    store: 'rua-21',
    title: 'Camisa Flanelada Xadrez',
    description: 'Flanela de algodão escovada, com botões e xadrez em rosa, azul e verde.\nBoa para o frio leve, sozinha ou por cima de uma camiseta.',
    category: 'camisas-masculinas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.large, colors: [['Rosa-xadrez', '#C9667A'], ['Azul-xadrez', '#2B4A7A']], priceCents: 17900, weightGrams: 360 }),
  },
  {
    store: 'rua-21',
    title: 'Camisa de Linho Manga Longa',
    description: 'Linho com algodão, gola italiana e manga que pode ser dobrada com botão.\nFresca no calor, com caimento solto.',
    category: 'camisas-masculinas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [['Bege', '#D9CBB0'], BRANCO], priceCents: 18900, weightGrams: 290 }),
  },
  {
    store: 'rua-21',
    title: 'Calça Cargo Utilitária',
    description: 'Sarja resistente com seis bolsos, barra com elástico e cintura com cordão.\nModelagem reta, com espaço nas pernas.',
    category: 'calcas-masculinas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [['Verde-militar', '#4B5320'], PRETO], priceCents: 22900, weightGrams: 680 }),
  },
  {
    store: 'rua-21',
    title: 'Calça Jogger com Listras',
    description: 'Moletom leve com cintura de elástico e cordão, listras laterais brancas e punhos nas barras.\nConfortável para o dia inteiro, com bolsos fundos.',
    category: 'calcas-masculinas',
    condition: 'NEW',
    variants: grid({
      sizes: CLOTHING.mid,
      colors: [['Cinza-mescla', '#B8B8B8']],
      priceCents: 19900,
      compareAtCents: 24900,
      weightGrams: 560,
    }),
  },
  {
    store: 'rua-21',
    title: 'Calça Jeans Reta',
    description: 'Jeans de algodão com 2% de elastano, corte reto e cintura média.\nCinco bolsos e lavagem que não desbota com o uso.',
    category: 'calcas-masculinas',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.mid, colors: [AZUL_JEANS, ['Azul-escuro', '#27364F']], priceCents: 21900, weightGrams: 700 }),
  },
  {
    store: 'rua-21',
    title: 'Moletom Azul com Capuz',
    description: 'Moletom de algodão com capuz, bolso canguru e estampa pequena no peito.\nEsgotado: a próxima remessa chega no mês que vem.',
    category: 'casacos-masculinos',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.large, colors: [['Azul-royal', '#1D3FBF']], priceCents: 19900, weightGrams: 680, stock: 0 }),
  },
];

const PASSO_CERTO: DemoProduct[] = [
  {
    store: 'passo-certo',
    title: 'Tênis Casual Branco',
    description: 'Couro sintético macio com solado de borracha e palmilha acolchoada.\nCombina com tudo e se limpa com um pano úmido.',
    category: 'tenis',
    condition: 'NEW',
    variants: grid({ sizes: shoes(36, 43), colors: [BRANCO], priceCents: 29900, weightGrams: 850 }),
  },
  {
    store: 'passo-certo',
    title: 'Tênis de Corrida Leve',
    description: 'Cabedal em malha respirável e entressola de espuma com retorno de energia.\nPesa menos de 280 g, para treinos longos.',
    category: 'tenis',
    condition: 'NEW',
    variants: grid({
      sizes: shoes(37, 43),
      colors: [PRETO, ['Azul', '#2F5DA8']],
      priceCents: 34900,
      compareAtCents: 42900,
      weightGrams: 780,
    }),
  },
  {
    store: 'passo-certo',
    title: 'Tênis Cano Alto de Lona',
    description: 'Lona resistente com biqueira de borracha e cadarço reforçado.\nClássico de todo guarda-roupa, para chuva fina e uso diário.',
    category: 'tenis',
    condition: 'NEW',
    variants: grid({ sizes: shoes(36, 43), colors: [PRETO, VERMELHO], priceCents: 22900, weightGrams: 820 }),
  },
  {
    store: 'passo-certo',
    title: 'Sandália Rasteira de Couro',
    description: 'Couro legítimo com tiras ajustáveis e palmilha anatômica.\nAmacia com o uso e fica a sua cara.',
    category: 'sandalias',
    condition: 'NEW',
    variants: grid({ sizes: shoes(34, 39), colors: [CARAMELO, PRETO], priceCents: 15900, weightGrams: 380 }),
  },
  {
    store: 'passo-certo',
    title: 'Sandália Salto Bloco',
    description: 'Salto bloco de 6 cm com tira no tornozelo e palmilha macia.\nEsgotada no momento.',
    category: 'sandalias',
    condition: 'NEW',
    variants: grid({ sizes: shoes(35, 39), colors: [NUDE], priceCents: 21900, weightGrams: 520, stock: 0 }),
  },
  {
    store: 'passo-certo',
    title: 'Bota Chelsea de Couro',
    description: 'Couro com elástico nas laterais e solado de borracha antiderrapante.\nCalce fácil, para o trabalho e para sair.',
    category: 'botas',
    condition: 'NEW',
    variants: grid({ sizes: shoes(36, 41), colors: [PRETO, MARROM], priceCents: 38900, weightGrams: 1100 }),
  },
  {
    store: 'passo-certo',
    title: 'Coturno Feminino',
    description: 'Cano médio com cadarço, zíper lateral e solado tratorado.\nFirme no pé e fácil de calçar.',
    category: 'botas',
    condition: 'NEW',
    variants: grid({ sizes: shoes(34, 40), colors: [PRETO], priceCents: 33900, compareAtCents: 39900, weightGrams: 1050 }),
  },
  {
    store: 'passo-certo',
    title: 'Sapato Social Derby',
    description: 'Couro com forro de couro, cadarço encerado e solado de borracha leve.\nBom para a semana toda de escritório.',
    category: 'sapatos',
    condition: 'NEW',
    variants: grid({ sizes: shoes(38, 45), colors: [PRETO, MARROM], priceCents: 32900, weightGrams: 900 }),
  },
];

const BRECHO_CICLO: DemoProduct[] = [
  {
    store: 'brecho-ciclo',
    title: 'Vestido Preto de Renda',
    description: 'Usado, em ótimo estado: renda inteira, sem fios puxados, forro de cetim.\nDecote nas costas e barra levemente assimétrica.',
    category: 'vestidos-femininos',
    condition: 'USED',
    variants: used('M', PRETO, 9900, 320),
  },
  {
    store: 'brecho-ciclo',
    title: 'Jaqueta Jeans Vintage',
    description: 'Usada, em bom estado: desbotado natural do uso, sem rasgos.\nJeans grosso dos anos 90, com gola e forro de pelúcia.',
    category: 'casacos-femininos',
    condition: 'USED',
    variants: used('G', AZUL_JEANS, 14900, 880),
  },
  {
    store: 'brecho-ciclo',
    title: 'Camisa Polo Vintage',
    description: 'Usada, em ótimo estado: piquê firme, gola sem desbotar e botões originais.\nAlgodão de manga curta, no azul-claro dos anos 90.',
    category: 'camisas-masculinas',
    condition: 'USED',
    variants: [...used('M', ['Azul-claro', '#A9C4E4'], 5900, 260), ...used('G', ['Azul-claro', '#A9C4E4'], 5900, 280)],
  },
  {
    store: 'brecho-ciclo',
    title: 'Calça Jeans Vintage',
    description: 'Usada, em bom estado: lavagem natural, sem furos e com a bainha original.\nJeans de algodão pesado, com corte reto e cintura alta.',
    category: 'calcas-masculinas',
    condition: 'USED',
    variants: [...used('M', AZUL_JEANS, 7900, 720), ...used('G', AZUL_JEANS, 7900, 760)],
  },
  {
    store: 'brecho-ciclo',
    title: 'Blazer de Tweed Clássico',
    description: 'Usado, em bom estado: um fio solto na manga, já arrematado.\nTweed preto e branco com acabamento em veludo e forro de cetim. Já encontrou dona: esgotado.',
    category: 'casacos-femininos',
    condition: 'USED',
    variants: used('M', ['Preto e branco', '#3A3A3A'], 11900, 720, 0),
  },
  {
    store: 'brecho-ciclo',
    title: 'Casaco de Lã Masculino',
    description: 'Usado, em ótimo estado: lã pesada, sem bolinhas, forro inteiro.\nBotões de madeira e bolsos fundos, para o inverno do Sul.',
    category: 'casacos-masculinos',
    condition: 'USED',
    variants: used('G', MARINHO, 12900, 1200, 1, 16900),
  },
  {
    store: 'brecho-ciclo',
    title: 'Bolsa de Couro Vintage',
    description: 'Usada, em bom estado: couro com marcas de uso que dão charme, ferragens firmes.\nCouro gravado à mão, alça ajustável e dois compartimentos.',
    category: 'bolsas',
    condition: 'USED',
    variants: used('U', CARAMELO, 9900, 650),
  },
  {
    store: 'brecho-ciclo',
    title: 'Botas de Couro Marrom',
    description: 'Usadas, em bom estado: solado refeito, couro hidratado.\nCano curto, com cadarço e solado tratorado.',
    category: 'botas',
    condition: 'USED',
    variants: [...used('38', MARROM, 17900, 1250), ...used('39', MARROM, 17900, 1280)],
  },
];

const MARE_ALTA: DemoProduct[] = [
  {
    store: 'mare-alta',
    title: 'Biquíni Cortininha Liso',
    description: 'Poliamida com proteção UV 50+, bojo removível e laterais com regulagem.\nSecagem rápida e cor que não desbota no sol.',
    category: 'moda-praia-feminina',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.small, colors: [['Coral', '#F26B5B'], ['Turquesa', '#1FA2A6'], PRETO], priceCents: 11900, weightGrams: 90 }),
  },
  {
    store: 'mare-alta',
    title: 'Maiô Decote Profundo',
    description: 'Poliamida com elastano, forro duplo e costas abertas.\nModela a cintura sem apertar.',
    category: 'moda-praia-feminina',
    condition: 'NEW',
    variants: grid({ sizes: CLOTHING.small, colors: [PRETO, VERMELHO], priceCents: 16900, compareAtCents: 21900, weightGrams: 140 }),
  },
  {
    store: 'mare-alta',
    title: 'Chinelo de Dedo Praia',
    description: 'Borracha macia com tira anatômica e solado antiderrapante.\nLeve, seca rápido e não escorrega na areia molhada. Esgotado: volta no próximo verão.',
    category: 'sandalias',
    condition: 'NEW',
    variants: grid({ sizes: shoes(34, 41), colors: [['Rosa', '#E0457B'], PRETO], priceCents: 4990, weightGrams: 260, stock: 0 }),
  },
  {
    store: 'mare-alta',
    title: 'Bolsa de Praia de Palha',
    description: 'Palha trançada com forro de algodão e alças de couro.\nCabe canga, protetor e garrafa.',
    category: 'bolsas',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [NATURAL], priceCents: 14900, weightGrams: 480, stock: 5 }),
  },
  {
    store: 'mare-alta',
    title: 'Chapéu de Palha Aba Larga',
    description: 'Palha com aba de 9 cm e fita de algodão que ajusta ao tamanho da cabeça.\nDobra sem quebrar, e cabe na mala.',
    category: 'bones-e-chapeus',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [NATURAL, PRETO], priceCents: 8900, weightGrams: 120 }),
  },
  {
    store: 'mare-alta',
    title: 'Óculos de Sol Aviador',
    description: 'Armação de metal dourado com lentes espelhadas azuis e proteção UV400.\nHastes com ponteira de silicone, que não escorrega.',
    category: 'oculos',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [['Dourado', '#D4AF37']], priceCents: 12900, compareAtCents: 15900, weightGrams: 35 }),
  },
  {
    store: 'mare-alta',
    title: 'Colar de Conchas',
    description: 'Fio encerado com miçangas turquesa e uma concha natural de pingente.\nFecho ajustável, para usar curto ou longo.',
    category: 'bijuterias',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [['Turquesa', '#1FA2A6']], priceCents: 5900, weightGrams: 30 }),
  },
  {
    store: 'mare-alta',
    title: 'Camisa Havaiana Manga Curta',
    description: 'Viscose fresca com estampa tropical, gola aberta e botões de coco.\nCaimento solto, para o calor.',
    category: 'camisas-masculinas',
    condition: 'NEW',
    variants: grid({
      sizes: CLOTHING.large,
      colors: [['Azul-tropical', '#1F6F9E']],
      priceCents: 13900,
      compareAtCents: 17900,
      weightGrams: 250,
    }),
  },
];

const CASA_BOSSA: DemoProduct[] = [
  {
    store: 'casa-bossa',
    title: 'Bolsa Tote de Couro',
    description: 'Couro legítimo com forro de algodão, bolso com zíper e fecho de ímã.\nCabe notebook de 14 polegadas.',
    category: 'bolsas',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [PRETO, CARAMELO], priceCents: 34900, weightGrams: 780 }),
  },
  {
    store: 'casa-bossa',
    title: 'Bolsa Transversal Mini',
    description: 'Couro sintético com alça removível e ferragens douradas.\nCabe celular, chaves e carteira.',
    category: 'bolsas',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [VERMELHO, NUDE, PRETO], priceCents: 19900, compareAtCents: 25900, weightGrams: 320 }),
  },
  {
    store: 'casa-bossa',
    title: 'Cinto de Couro com Fivela Prata',
    description: 'Couro bovino de 3 cm de largura, com fivela de metal e cinco furos.\nPara jeans, alfaiataria e tudo no meio.',
    category: 'cintos',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [PRETO, MARROM], priceCents: 8900, weightGrams: 140 }),
  },
  {
    store: 'casa-bossa',
    title: 'Cinto Trançado',
    description: 'Couro trançado à mão, elástico escondido e fivela dourada.\nAjuste livre, sem furos.',
    category: 'cintos',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [CARAMELO], priceCents: 7900, weightGrams: 120 }),
  },
  {
    store: 'casa-bossa',
    title: 'Óculos de Sol Redondo',
    description: 'Armação de acetato com lentes com proteção UV400 e hastes flexíveis.\nVem com estojo e flanela.',
    category: 'oculos',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [PRETO, ['Tartaruga', '#6B4423']], priceCents: 14900, weightGrams: 40 }),
  },
  {
    store: 'casa-bossa',
    title: 'Óculos Gatinho Retrô',
    description: 'Acetato com lentes UV400 e ponta levantada nas laterais.\nEsgotado: nova remessa em breve.',
    category: 'oculos',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [PRETO, ['Rosa', '#E8A0B4']], priceCents: 15900, weightGrams: 42, stock: 0 }),
  },
  {
    store: 'casa-bossa',
    title: 'Colar Corrente Folheado',
    description: 'Corrente de elos com banho de ouro 18k e fecho de lagosta.\nHipoalergênico, com 45 cm.',
    category: 'bijuterias',
    condition: 'NEW',
    variants: grid({ sizes: ['U'], colors: [['Dourado', '#D4AF37'], ['Prata', '#C0C0C0']], priceCents: 6900, weightGrams: 25 }),
  },
  {
    store: 'casa-bossa',
    title: 'Boné Dad Hat',
    description: 'Sarja de algodão lavada, aba curva e regulagem de tira com fivela.\nTamanho único, para todas as cabeças.',
    category: 'bones-e-chapeus',
    condition: 'NEW',
    variants: grid({
      sizes: ['U'],
      colors: [PRETO, ['Bege', '#D9CBB0'], MARINHO],
      priceCents: 5900,
      compareAtCents: 7900,
      weightGrams: 90,
    }),
  },
];

export const DEMO_PRODUCTS: readonly DemoProduct[] = [
  ...ATELIE,
  ...RUA_21,
  ...PASSO_CERTO,
  ...BRECHO_CICLO,
  ...MARE_ALTA,
  ...CASA_BOSSA,
];
