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
  // Passo Certo
  pexels({
    page: 'top-close-up-view-of-white-sneaker-shoes-on-light-floor-panels-7193625',
    product: 'passo-certo/tenis-casual-branco',
    author: 'kaboompics',
    alt: 'Par de tênis brancos de cadarço, visto de cima, sobre piso claro',
    color: 'Branco',
  }),
  pexels({
    page: 'top-view-of-white-sneakers-26852035',
    product: 'passo-certo/tenis-de-corrida-leve',
    author: 'Andrey Matveev',
    alt: 'Par de tênis de corrida cinza-azulados com cadarço, visto de cima, sobre superfície cinza',
  }),
  pexels({
    page: 'top-view-of-black-and-white-snickers-against-purple-background-9781851',
    product: 'passo-certo/tenis-cano-alto-de-lona',
    author: 'Karen Laårk Boshoff',
    alt: 'Par de tênis de cano alto de lona preta, com cadarço branco e biqueira de borracha, sobre fundo roxo',
    color: 'Preto',
  }),
  pexels({
    page: 'sandals-and-smartphone-on-a-stone-wall-23692992',
    product: 'passo-certo/sandalia-rasteira-de-couro',
    author: 'Jonathan Santiago',
    alt: 'Sandália rasteira de couro caramelo, com tiras, apoiada em um muro de pedra',
    color: 'Caramelo',
  }),
  pexels({
    page: 'elegant-brown-leather-heeled-sandals-on-display-36589774',
    product: 'passo-certo/sandalia-salto-bloco',
    author: 'Valentin Ivantsov',
    alt: 'Sandália de salto em couro marrom-claro, com tira no tornozelo, sobre fundo branco',
  }),
  pexels({
    page: 'classic-leather-boots-in-warm-natural-light-35654925',
    product: 'passo-certo/bota-chelsea-de-couro',
    author: 'Daniel & Hannah Snipes',
    alt: 'Botas chelsea de couro claro, com elástico nas laterais e solado de borracha, sob luz quente',
  }),
  pexels({
    page: 'stylish-black-combat-boots-on-white-fabric-31129830',
    product: 'passo-certo/coturno-feminino',
    author: 'Eugenia Remark',
    alt: 'Par de coturnos pretos de cadarço e solado tratorado sobre um tecido claro',
    color: 'Preto',
  }),
  pexels({
    page: 'elegant-black-formal-shoes-on-grey-background-37465528',
    product: 'passo-certo/sapato-social-derby',
    author: 'Lee Hanson',
    alt: 'Par de sapatos sociais pretos de couro, com cadarço, sobre fundo cinza',
    color: 'Preto',
  }),
  // Maré Alta
  pexels({
    page: 'a-flatlay-of-swimwear-and-summer-essentials-4271767',
    product: 'mare-alta/biquini-cortininha-liso',
    author: 'alleksana',
    alt: 'Biquíni verde-menta de cortininha com amarração, aberto sobre uma superfície clara, ao lado de uma revista e um frasco',
  }),
  pexels({
    page: 'woman-in-black-swimwear-with-flower-on-chest-7886249',
    product: 'mare-alta/maio-decote-profundo',
    author: 'Darina Belonogova',
    alt: 'Maiô preto de alças largas, fotografado do pescoço para baixo, com uma flor rosa presa no peito',
    color: 'Preto',
  }),
  pexels({
    page: 'brown-woven-bag-8093163',
    product: 'mare-alta/bolsa-de-praia-de-palha',
    author: 'Kindel Media',
    alt: 'Bolsa de palha trançada com alças altas e lenço estampado amarrado, sobre a areia, com o mar ao fundo',
    color: 'Natural',
  }),
  pexels({
    page: 'elegant-straw-sun-hat-with-black-ribbon-bow-38915535',
    product: 'mare-alta/chapeu-de-palha-aba-larga',
    author: 'Valentin Ivantsov',
    alt: 'Chapéu de palha de aba larga com franjas e laço de fita preta, sobre fundo branco',
    color: 'Natural',
  }),
  pexels({
    page: 'colorful-tropical-print-shirts-on-display-rack-31842962',
    product: 'mare-alta/camisa-havaiana-manga-curta',
    author: 'Nimit N',
    alt: 'Camisas de manga curta com estampa tropical de folhagens, penduradas em uma arara de loja',
  }),
  pexels({
    page: 'pink-flip-flops-on-the-beach-27719438',
    product: 'mare-alta/chinelo-de-dedo-praia',
    author: 'Cintia Bianco',
    alt: 'Chinelo de dedo rosa fincado na areia da praia, com o mar ao fundo',
    color: 'Rosa',
  }),
  pexels({
    page: 'stylish-aviator-sunglasses-on-grey-fabric-surface-29332838',
    product: 'mare-alta/oculos-de-sol-aviador',
    author: 'Alireza Heidarpour',
    alt: 'Óculos de sol aviador de armação dourada e lentes espelhadas azuis, sobre um tecido cinza, com fundo escuro',
    color: 'Dourado',
  }),
  pexels({
    page: 'elegant-seashell-necklace-with-beads-on-mirror-38909340',
    product: 'mare-alta/colar-de-conchas',
    author: "César O'neill",
    alt: 'Colar com miçangas turquesa e uma concha dourada de pingente, sobre uma superfície espelhada',
    color: 'Turquesa',
  }),
  // Ateliê Aurora
  pexels({
    page: 'stylish-clothes-on-the-bed-9788969',
    product: 'atelie-aurora/vestido-midi-de-linho',
    author: 'Marcus Aurelius',
    alt: 'Roupas leves em tons de pêssego e amarelo sobre uma cama de lençol claro, com um cabide de metal por cima',
  }),
  pexels({
    page: 'elegant-vintage-floral-dress-hanging-in-closet-31683080',
    product: 'atelie-aurora/vestido-longo-floral-verao',
    author: 'Lisa Fotios',
    alt: 'Vestido longo de manga comprida com estampa floral escura pendurado em um cabide, contra uma parede clara',
  }),
  pexels({
    page: 'yellow-retro-style-blouse-hanging-above-the-dresser-23495731',
    product: 'atelie-aurora/blusa-de-seda-fluida',
    author: 'Eugenia Remark',
    alt: 'Blusa creme de mangas bufantes pendurada em um cabide ao lado de uma janela, em um quarto de luz suave',
    color: 'Champagne',
  }),
  pexels({
    page: 'minimalist-white-shirt-hanging-on-hanger-28576622',
    product: 'atelie-aurora/camisa-oversize-de-algodao',
    author: 'Jonathan Borba',
    alt: 'Camisa branca de botões em um cabide de arame, segurada por uma mão, contra uma parede clara',
    color: 'Branco',
  }),
  pexels({
    page: 'clothes-hanging-on-wooden-rack-6461398',
    product: 'atelie-aurora/calca-pantalona-de-linho',
    author: 'Pavel Danilyuk',
    alt: 'Peças de linho penduradas em uma arara de madeira: camisas escuras, uma amarela e calças verdes e pretas de perna larga',
  }),
  pexels({
    page: 'a-person-wearing-a-converse-sneakers-and-accordion-skirt-4271569',
    product: 'atelie-aurora/saia-midi-plissada',
    author: 'alleksana',
    alt: 'Saia plissada clara, vista do joelho para baixo, ao lado de um tênis preto, sobre uma parede de ripas escuras',
  }),
  pexels({
    page: 'denim-jacket-in-midair-16428734',
    product: 'atelie-aurora/jaqueta-jeans-cropped',
    author: 'James Frid',
    alt: 'Jaqueta jeans azul-escura suspensa no ar, sobre fundo cinza',
    color: 'Azul-jeans',
  }),
  pexels({
    page: 'blue-denim-shorts-on-white-background-4554337',
    product: 'atelie-aurora/short-jeans-destroyed',
    author: 'Engin Akyurt',
    alt: 'Short jeans de lavagem clara com detalhes desfiados nos bolsos e barra dobrada, sobre fundo branco',
    color: 'Azul-claro',
  }),
  // Rua 21
  pexels({
    page: 'black-t-shirts-on-rack-in-studio-setting-35625406',
    product: 'rua-21/camiseta-oversized-heavy-cotton',
    author: 'Joint X',
    alt: 'Camisetas pretas penduradas em fileira em uma arara de metal, em um estúdio',
    color: 'Preto',
  }),
  pexels({
    page: 'a-person-holding-a-brown-hoodie-6786666',
    product: 'rua-21/moletom-canguru-de-algodao',
    author: 'Artem Podrez',
    alt: 'Moletom cor de argila com capuz pendurado em um cabide, preso a uma barra branca, com uma mão ao canto',
    color: 'Argila',
  }),
  pexels({
    page: 'person-wearing-blue-and-red-plaid-up-button-shirt-8152917',
    product: 'rua-21/camisa-flanelada-xadrez',
    author: 'Natalie Dmay',
    alt: 'Detalhe de uma camisa xadrez de botões em rosa, azul e verde, com sombras de folhas sobre o tecido',
    color: 'Rosa-xadrez',
  }),
  pexels({
    page: 'shirt-on-hanger-on-branch-22441297',
    product: 'rua-21/camisa-de-linho-manga-longa',
    author: 'dayong tien',
    alt: 'Camisa clara de gola alta e botões, pendurada em um cabide de madeira preso a um galho, contra uma parede bege',
  }),
  pexels({
    page: 'a-person-wearing-green-pants-13125260',
    product: 'rua-21/calca-cargo-utilitaria',
    author: 'Ulises Peña',
    alt: 'Calça cargo verde com bolsos laterais, fotografada do quadril para baixo, contra um fundo escuro',
    color: 'Verde-militar',
  }),
  pexels({
    page: 'fashionable-grey-sweatpants-on-white-background-39457742',
    product: 'rua-21/calca-jogger-com-listras',
    author: 'Engin Akyurt',
    alt: 'Calça jogger cinza com listras brancas na lateral, fotografada da cintura para baixo, sobre fundo branco',
    color: 'Cinza-mescla',
  }),
  pexels({
    page: 'pile-of-denim-jeans-2129970',
    product: 'rua-21/calca-jeans-reta',
    author: 'Waldemar Brandt',
    alt: 'Pilhas de calças jeans dobradas, em tons de azul, com etiquetas de couro, em uma loja',
  }),
  pexels({
    page: 'vibrant-blue-hoodie-on-warm-background-37468337',
    product: 'rua-21/moletom-azul-com-capuz',
    author: 'McFollis',
    alt: 'Moletom azul-royal com capuz e pequena estampa no peito, pendurado em uma barra, sobre fundo laranja',
    color: 'Azul-royal',
  }),
  // Brechó Ciclo
  pexels({
    page: 'black-trousers-and-transparent-dress-on-hanger-placed-on-chandelier-6046220',
    product: 'brecho-ciclo/vestido-preto-de-renda',
    author: 'Skylar Kang',
    alt: 'Vestido preto transparente de renda e uma calça preta penduradas em um cabide preso a um lustre, em um cômodo claro',
    color: 'Preto',
  }),
  pexels({
    page: 'a-denim-jacket-with-a-white-collar-and-a-zipper-27923957',
    product: 'brecho-ciclo/jaqueta-jeans-vintage',
    author: 'Daniel Maurício Bertoli',
    alt: 'Jaqueta jeans azul com gola e forro de pelúcia branca, com botões e bolsos frontais',
  }),
  pexels({
    page: 'assorted-polos-tightly-hanging-in-close-up-shot-7755387',
    product: 'brecho-ciclo/camisa-polo-vintage',
    author: 'Chris F',
    alt: 'Camisas polo de várias cores penduradas bem juntas em cabides de madeira, em uma loja',
  }),
  pexels({
    page: 'jeans-hanging-on-hangers-16390574',
    product: 'brecho-ciclo/calca-jeans-vintage',
    author: 'Wolf Art',
    alt: 'Calças jeans em tons de azul penduradas em cabides de madeira, vistas de perto',
    color: 'Azul-jeans',
  }),
  pexels({
    page: 'black-and-white-photography-of-a-person-wearing-a-woollen-blazer-21904480',
    product: 'brecho-ciclo/blazer-de-tweed-classico',
    author: 'Laura Chouette',
    alt: 'Detalhe de um blazer de tweed preto e branco de botões duplos, com acabamento em veludo preto, fotografado do pescoço para baixo',
  }),
  pexels({
    page: 'assorted-woolen-vests-and-coats-in-a-closet-41677065',
    product: 'brecho-ciclo/casaco-de-la-masculino',
    author: 'Magda Ehlers',
    alt: 'Coletes e casacos de lã em tons de azul, cinza e marrom pendurados lado a lado em um armário',
  }),
  pexels({
    page: 'leather-bag-with-decorative-embossing-27137636',
    product: 'brecho-ciclo/bolsa-de-couro-vintage',
    author: 'Book Hut',
    alt: 'Bolsa de couro caramelo com desenhos gravados e alça fina, sobre um lençol branco',
    color: 'Caramelo',
  }),
  pexels({
    page: 'stylish-brown-leather-boots-on-white-shelf-30229954',
    product: 'brecho-ciclo/botas-de-couro-marrom',
    author: '丹 师',
    alt: 'Par de botas de couro marrom com cadarço e solado tratorado, sobre uma prateleira branca, ao lado de um caixote de madeira',
    color: 'Marrom',
  }),
];
