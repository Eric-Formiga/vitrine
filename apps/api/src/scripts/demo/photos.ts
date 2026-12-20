// As fotos da demonstração (AC-119, ASM-039). O repositório guarda só a lista: o comando
// baixa cada foto da origem, reduz e envia ao Storage. Cada foto entra aqui depois de ser
// aberta e conferida (sem rosto reconhecível, na licença que a origem diz) e só de
// Unsplash ou Pexels, cujas licenças permitem o uso comercial sem pedir permissão.

export const PHOTO_LICENSES = ['Unsplash License', 'Pexels License'] as const;
export type PhotoLicense = (typeof PHOTO_LICENSES)[number];

/** Onde a foto pode estar: a página de origem, o arquivo e a licença que combina com o site. */
const SOURCES: Record<PhotoLicense, { pageHost: RegExp; imageHost: RegExp }> = {
  'Unsplash License': { pageHost: /^(www\.)?unsplash\.com$/, imageHost: /^images\.unsplash\.com$/ },
  'Pexels License': { pageHost: /^(www\.)?pexels\.com$/, imageHost: /^images\.pexels\.com$/ },
};

export const PHOTOS_PER_PRODUCT_MAX = 4;

export interface DemoPhoto {
  /** Identifica a foto e dá nome ao arquivo no Storage (`demo-{id}.webp`): letras, números, `_` e `-`. */
  id: string;
  /** `loja/produto` (veja `demoProductKey`). A ordem da lista é a ordem das fotos; a primeira é a capa. */
  product: string;
  /** Cor do produto que a foto mostra; nulo vale para todas. */
  color: string | null;
  /** A página da foto no Unsplash ou no Pexels: de onde ela veio. */
  sourceUrl: string;
  /** O arquivo da foto, para baixar. */
  imageUrl: string;
  author: string;
  license: PhotoLicense;
  /** Descreve a imagem para quem não a vê. */
  alt: string;
}

/** O que está faltando ou errado na foto, em português (lista vazia = a foto está completa). */
export function photoIssues(photo: DemoPhoto): string[] {
  return [
    ...missingFields(photo),
    ...(/^[\w-]+$/.test(photo.id) ? [] : ['id só com letras, números, "_" e "-"']),
    ...sourceIssues(photo),
  ];
}

const REQUIRED: (keyof DemoPhoto)[] = ['id', 'product', 'sourceUrl', 'imageUrl', 'author', 'license', 'alt'];

function missingFields(photo: DemoPhoto): string[] {
  return REQUIRED.filter((field) => !String(photo[field] ?? '').trim()).map((field) => `falta ${field}`);
}

function sourceIssues({ license, sourceUrl, imageUrl }: DemoPhoto): string[] {
  const source = SOURCES[license];
  if (!source) return sourceFieldIssue(license);
  const issues: string[] = [];
  if (sourceUrl && !hostMatches(sourceUrl, source.pageHost)) issues.push(`sourceUrl não é uma página do site da licença "${license}"`);
  if (imageUrl && !hostMatches(imageUrl, source.imageHost)) issues.push(`imageUrl não é um arquivo do site da licença "${license}"`);
  return issues;
}

function sourceFieldIssue(license: string): string[] {
  // Licença vazia já foi apontada por "falta license".
  return license ? [`licença desconhecida: "${license}"`] : [];
}

function hostMatches(address: string, allowed: RegExp): boolean {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && allowed.test(url.hostname);
  } catch {
    return false;
  }
}

interface PexelsEntry {
  /** O final do endereço da página da foto, `descricao-da-foto-123456`, como o Pexels mostra. */
  page: string;
  /** `loja/produto` (veja `demoProductKey`). */
  product: string;
  /** O nome do autor como aparece na página da foto. */
  author: string;
  alt: string;
  color?: string;
}

/**
 * Foto do Pexels: a página de origem e o arquivo saem do mesmo endereço. O arquivo pede
 * a versão de até 1600 px, para o comando não baixar o original de vários megabytes.
 */
function pexels({ page, product, author, alt, color }: PexelsEntry, n = 1): DemoPhoto {
  const pexelsId = /-(\d+)$/.exec(page)?.[1] ?? '';
  return {
    id: `${product.replace('/', '-')}-${n}`,
    product,
    color: color ?? null,
    sourceUrl: `https://www.pexels.com/photo/${page}/`,
    imageUrl: `https://images.pexels.com/photos/${pexelsId}/pexels-photo-${pexelsId}.jpeg?auto=compress&cs=tinysrgb&w=1600`,
    author,
    license: 'Pexels License',
    alt,
  };
}

/** Uma foto por produto (a primeira é a capa), na ordem das lojas. */
export const DEMO_PHOTOS: readonly DemoPhoto[] = [
  // Casa Bossa
  pexels({
    page: 'stylish-leather-tote-bags-on-white-background-36365228',
    product: 'casa-bossa/bolsa-tote-de-couro',
    author: 'Valentin Ivantsov',
    alt: 'Duas bolsas tote de couro, uma caramelo e outra branca, com alças marrons, sobre fundo branco',
  }),
  pexels({
    page: 'close-up-of-stylish-red-bag-18458794',
    product: 'casa-bossa/bolsa-transversal-mini',
    author: 'David Olokoba',
    alt: 'Bolsa pequena vermelha de couro com textura de crocodilo, com fecho redondo prateado, usada a tiracolo',
    color: 'Vermelho',
  }),
  pexels({
    page: 'elegant-black-leather-belts-display-on-black-background-31959215',
    product: 'casa-bossa/cinto-de-couro-com-fivela-prata',
    author: 'Shivam Patil',
    alt: 'Cintos de couro preto com costura aparente e fivelas de metal, sobre fundo escuro',
    color: 'Preto',
  }),
  pexels({
    page: 'brown-braided-leather-belt-20777832',
    product: 'casa-bossa/cinto-trancado',
    author: 'saeed karimi',
    alt: 'Cinto de couro marrom trançado, enrolado sobre um bloco branco',
  }),
  pexels({
    page: 'close-up-shot-of-a-pair-of-sunglasses-11882776',
    product: 'casa-bossa/oculos-de-sol-redondo',
    author: 'Justin L U C K',
    alt: 'Óculos de sol redondo com armação tartaruga apoiado no chão, com o fundo desfocado',
    color: 'Tartaruga',
  }),
  pexels({
    page: 'sunglasses-on-pink-bold-look-27703518',
    product: 'casa-bossa/oculos-gatinho-retro',
    author: 'GlassesShop GS',
    alt: 'Óculos de sol escuro de formato retrô sobre uma superfície rosa, ao lado de revistas abertas',
    color: 'Preto',
  }),
  pexels({
    page: 'close-up-photograph-of-gold-necklaces-hanging-from-a-rack-7679824',
    product: 'casa-bossa/colar-corrente-folheado',
    author: 'MART PRODUCTION',
    alt: 'Correntes douradas de elos finos penduradas em um expositor de joias',
    color: 'Dourado',
  }),
  pexels({
    page: 'photo-of-a-brown-cap-on-a-bench-7562957',
    product: 'casa-bossa/bone-dad-hat',
    author: 'Chris F',
    alt: 'Boné bege de aba curva pendurado em um banco de madeira ao ar livre',
    color: 'Bege',
  }),
];
