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
  const issues = [
    ...missingFields(photo),
    ...(/^[\w-]+$/.test(photo.id) ? [] : ['id só com letras, números, "_" e "-"']),
    ...sourceIssues(photo),
  ];
  return issues;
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

/** Uma foto por linha, na ordem em que aparece no produto. */
export const DEMO_PHOTOS: readonly DemoPhoto[] = [];
