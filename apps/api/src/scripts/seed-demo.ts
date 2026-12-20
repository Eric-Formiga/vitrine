import 'reflect-metadata';

import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CreateProductUseCase } from '../modules/catalog/application/create-product.use-case.js';
import type { ProductRef } from '../modules/catalog/application/product.repository.js';
import { PublishProductUseCase } from '../modules/catalog/application/publish-product.use-case.js';
import { ReplaceImagesUseCase } from '../modules/catalog/application/replace-images.use-case.js';
import { ReplaceVariantsUseCase } from '../modules/catalog/application/replace-variants.use-case.js';
import type { ImageInput } from '../modules/catalog/domain/product-image.js';
import { colorKey, type VariantInput } from '../modules/catalog/domain/variant.js';
import { PrismaCategoryRepository } from '../modules/catalog/infra/prisma-category.repository.js';
import { PrismaProductRepository } from '../modules/catalog/infra/prisma-product.repository.js';
import { PrismaProductImageRepository } from '../modules/catalog/infra/prisma-product-image.repository.js';
import { PrismaVariantRepository } from '../modules/catalog/infra/prisma-variant.repository.js';
import {
  type StorageGateway,
  StorageNotConfiguredError,
  StorageProviderError,
} from '../modules/media/application/storage-gateway.port.js';
import { sellerFolder, storedFileProblem } from '../modules/media/domain/upload.js';
import { SupabaseStorageGateway } from '../modules/media/infra/supabase-storage.gateway.js';
import type { DocumentVault } from '../modules/sellers/application/document-vault.port.js';
import { isValidCpf, maskTaxId } from '../modules/sellers/domain/tax-id.js';
import { AesDocumentVault } from '../modules/sellers/infra/aes-document-vault.js';
import type { AnnounceChangeService } from '../modules/storefront-cache/application/announce-change.service.js';
import { AuditTrail } from '../shared/audit/audit-trail.js';
import { PrismaService } from '../shared/prisma/prisma.service.js';
import { demoProductKey, DEMO_PRODUCTS, demoProductSlug, type DemoProduct } from './demo/products.js';
import { HttpPhotoSource, type PhotoSource } from './demo/photo-importer.js';
import { DEMO_PHOTOS, type DemoPhoto, PHOTOS_PER_PRODUCT_MAX, photoIssues } from './demo/photos.js';
import { DEMO_STORES, type DemoStore, ownerClerkId, ownerEmail } from './demo/stores.js';

// pnpm db:seed:demo — monta a demonstração: 6 lojas aprovadas e 48 produtos publicados, com
// grade, estoque e fotos (US-038). Só cria o que falta: loja e produto são achados pelo
// slug, e o que já existe (editado, arquivado, suspenso) não é tocado (AC-117). Precisa das
// categorias (pnpm db:seed) e do Storage configurado, e não grava nada antes de conferir os dois.

export interface DemoCatalog {
  stores: readonly DemoStore[];
  products: readonly DemoProduct[];
  photos: readonly DemoPhoto[];
}

export const DEMO_CATALOG: DemoCatalog = { stores: DEMO_STORES, products: DEMO_PRODUCTS, photos: DEMO_PHOTOS };

// ── Conferência do catálogo, sem banco nem rede ───────────────────────────────

export class DemoCatalogError extends Error {
  constructor(readonly issues: string[]) {
    super(`O catálogo da demonstração tem problemas:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'DemoCatalogError';
  }
}

function photosByProduct(photos: readonly DemoPhoto[]): Map<string, DemoPhoto[]> {
  const grouped = new Map<string, DemoPhoto[]>();
  for (const photo of photos) grouped.set(photo.product, [...(grouped.get(photo.product) ?? []), photo]);
  return grouped;
}

function duplicates(values: readonly string[]): string[] {
  return [...new Set(values.filter((value, i) => values.indexOf(value) !== i))];
}

function storeIssues({ stores }: DemoCatalog): string[] {
  return [
    ...duplicates(stores.map((store) => store.slug)).map((slug) => `loja repetida: ${slug}`),
    ...duplicates(stores.map((store) => store.cpf)).map((cpf) => `CPF repetido entre lojas: ${maskTaxId(cpf)}`),
    ...stores.filter((store) => !isValidCpf(store.cpf)).map((store) => `${store.slug}: CPF inválido`),
  ];
}

function productIssues({ stores, products }: DemoCatalog): string[] {
  const slugs = new Set(stores.map((store) => store.slug));
  return [
    ...duplicates(products.map(demoProductKey)).map((key) => `produto repetido: ${key}`),
    ...products.filter((p) => !slugs.has(p.store)).map((p) => `${p.title}: a loja "${p.store}" não existe`),
    ...products.filter((p) => p.variants.length === 0).map((p) => `${p.title}: sem variantes`),
  ];
}

function photoIssuesOf(photo: DemoPhoto, products: ReadonlyMap<string, DemoProduct>): string[] {
  const own = photoIssues(photo).map((issue) => `foto ${photo.id || '(sem id)'}: ${issue}`);
  const product = products.get(photo.product);
  if (!product) return [...own, `foto ${photo.id}: o produto "${photo.product}" não existe`];
  const colors = new Set(product.variants.map((variant) => colorKey(variant.color)));
  const wrongColor = photo.color !== null && !colors.has(colorKey(photo.color));
  return wrongColor ? [...own, `foto ${photo.id}: o produto não tem a cor "${photo.color}"`] : own;
}

function photoListIssues({ products, photos }: DemoCatalog): string[] {
  const byKey = new Map(products.map((product) => [demoProductKey(product), product]));
  const perProduct = photosByProduct(photos);
  const lacking = products
    .filter((product) => !perProduct.has(demoProductKey(product)))
    .map((product) => `${demoProductKey(product)}: sem nenhuma foto na lista`);
  const tooMany = [...perProduct.entries()]
    .filter(([, list]) => list.length > PHOTOS_PER_PRODUCT_MAX)
    .map(([key, list]) => `${key}: ${list.length} fotos (o máximo é ${PHOTOS_PER_PRODUCT_MAX})`);
  return [
    ...photos.flatMap((photo) => photoIssuesOf(photo, byKey)),
    ...duplicates(photos.map((photo) => photo.id)).map((id) => `foto repetida: ${id}`),
    ...lacking,
    ...tooMany,
  ];
}

/** Tudo o que impede a demonstração de rodar (AC-119); vazio = pode rodar. */
export function catalogIssues(catalog: DemoCatalog): string[] {
  return [...storeIssues(catalog), ...productIssues(catalog), ...photoListIssues(catalog)];
}

export function assertDemoCatalog(catalog: DemoCatalog): void {
  const issues = catalogIssues(catalog);
  if (issues.length > 0) throw new DemoCatalogError(issues);
}

// ── O seed ────────────────────────────────────────────────────────────────────

export interface SeedDemoResult {
  stores: { created: number; existing: number };
  /** `completed`: era rascunho de uma rodada que parou no meio, e foi terminado agora. */
  products: { created: number; completed: number; existing: number };
  photosSent: number;
}

export class DemoSeedError extends Error {
  constructor(
    message: string,
    readonly progress?: SeedDemoResult,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'DemoSeedError';
  }
}

export interface SeedDemoDeps {
  prisma: PrismaService;
  storage: StorageGateway;
  vault: DocumentVault;
  photos: PhotoSource;
  /** Uma linha por loja e por produto; o comando mostra, o teste ignora. */
  log?: (message: string) => void;
}

/** Um arquivo que não existe no bucket: a consulta só prova que o Storage responde. */
const PREFLIGHT_PATH = 'demo/.preflight';

/** Antes de gravar qualquer coisa: o Storage está configurado e responde? (AC-118) */
async function assertStorageReady(storage: StorageGateway): Promise<void> {
  try {
    await storage.stat(PREFLIGHT_PATH);
  } catch (error) {
    if (error instanceof StorageNotConfiguredError) {
      throw new DemoSeedError('O Storage não está configurado: defina SUPABASE_URL e SUPABASE_SECRET_KEY no .env. Nada foi gravado.');
    }
    if (error instanceof StorageProviderError) throw new DemoSeedError(`${error.message} Nada foi gravado.`, undefined, { cause: error });
    throw error;
  }
}

/** As categorias que a demonstração usa, pelo slug: elas vêm do `pnpm db:seed`. */
async function loadCategoryIds(prisma: PrismaService, catalog: DemoCatalog): Promise<Map<string, string>> {
  const wanted = [...new Set([...catalog.products.map((p) => p.category), ...catalog.stores.map((s) => s.mainCategory)])];
  const rows = await prisma.category.findMany({
    where: { slug: { in: wanted }, archivedAt: null },
    select: { id: true, slug: true },
  });
  const ids = new Map(rows.map((row) => [row.slug, row.id]));
  const missing = wanted.filter((slug) => !ids.has(slug));
  if (missing.length > 0) {
    throw new DemoSeedError(`Faltam categorias (${missing.join(', ')}). Rode "pnpm db:seed" antes. Nada foi gravado.`);
  }
  return ids;
}

interface Context {
  deps: SeedDemoDeps;
  catalog: DemoCatalog;
  categoryIds: ReadonlyMap<string, string>;
  sellerIds: Map<string, string>;
  photosByProduct: ReadonlyMap<string, readonly DemoPhoto[]>;
  catalogUseCases: ReturnType<typeof catalogUseCases>;
  result: SeedDemoResult;
}

/**
 * O seed não avisa o site: ele roda antes de alguém visitar, e as páginas expiram sozinhas em
 * 5 minutos (ASM-038). Assim o comando não depende da fila nem do site no ar.
 */
const SILENT_ANNOUNCER = { announce: async () => undefined } as unknown as AnnounceChangeService;

/** Os casos de uso do catálogo, ligados ao banco como a API os liga: as regras são as mesmas. */
function catalogUseCases({ prisma, storage }: Pick<SeedDemoDeps, 'prisma' | 'storage'>) {
  const trail = new AuditTrail();
  const products = new PrismaProductRepository(prisma, trail);
  const categories = new PrismaCategoryRepository(prisma, trail);
  const variants = new PrismaVariantRepository(prisma);
  const images = new PrismaProductImageRepository(prisma);
  return {
    create: new CreateProductUseCase(products, categories),
    replaceVariants: new ReplaceVariantsUseCase(products, categories, variants, images, SILENT_ANNOUNCER),
    replaceImages: new ReplaceImagesUseCase(products, images, variants, storage, SILENT_ANNOUNCER),
    publish: new PublishProductUseCase(products, images, variants, SILENT_ANNOUNCER),
  };
}

// ── Lojas ─────────────────────────────────────────────────────────────────────

/** A loja pelo slug; se faltar, cria a conta dona, a loja aprovada e o frete numa escrita só. */
async function ensureStore(ctx: Context, store: DemoStore): Promise<void> {
  const { prisma, vault } = ctx.deps;
  const found = await prisma.seller.findUnique({ where: { slug: store.slug }, select: { id: true } });
  if (found) {
    ctx.sellerIds.set(store.slug, found.id);
    ctx.result.stores.existing += 1;
    return;
  }

  const sealed = vault.seal(store.cpf);
  const now = new Date();
  const owner = await prisma.user.create({
    data: {
      clerkId: ownerClerkId(store),
      email: ownerEmail(store),
      name: store.ownerName,
      roles: ['customer', 'seller'],
      seller: {
        create: {
          storeName: store.storeName,
          slug: store.slug,
          bio: store.bio,
          instagram: store.instagram,
          mainCategoryId: ctx.categoryIds.get(store.mainCategory)!,
          documentEncrypted: sealed.encrypted,
          documentHash: sealed.hash,
          status: 'APPROVED',
          approvedAt: now,
          pixKeyType: store.pixKey.type,
          pixKey: store.pixKey.key,
          pixKeyOwnerName: store.ownerName,
          pixKeyOwnerDocument: maskTaxId(store.cpf),
          pixKeyVerifiedAt: now,
          shipping: { create: { ...store.shipping, rates: store.shipping.rates } },
        },
      },
    },
    select: { seller: { select: { id: true } } },
  });
  ctx.sellerIds.set(store.slug, owner.seller!.id);
  ctx.result.stores.created += 1;
}

// ── Produtos ──────────────────────────────────────────────────────────────────

function isSoldOut(variants: readonly VariantInput[]): boolean {
  return variants.every((variant) => variant.stock === 0);
}

/** Para publicar o produto precisa de estoque; o esgotado nasce com 1 e é zerado depois. */
function publishable(variants: readonly VariantInput[]): VariantInput[] {
  if (!isSoldOut(variants)) return [...variants];
  return variants.map((variant, i) => (i === 0 ? { ...variant, stock: 1 } : variant));
}

/** Onde a foto fica no Storage: um nome fixo por foto, para a segunda rodada reconhecê-la. */
export function demoPhotoPath(sellerId: string, photoId: string): string {
  return `${sellerFolder(sellerId)}demo-${photoId}.webp`;
}

/** Garante o arquivo no Storage (envia só se faltar) e o registro dele, e devolve a foto do produto. */
async function ensurePhoto(ctx: Context, sellerId: string, photo: DemoPhoto): Promise<ImageInput> {
  const { prisma, storage, photos } = ctx.deps;
  const path = demoPhotoPath(sellerId, photo.id);
  let stored = await storage.stat(path);
  if (!stored || storedFileProblem(stored)) {
    const prepared = await photos.load(photo);
    await storage.put(path, prepared.body, prepared.contentType);
    stored = { contentType: prepared.contentType, sizeBytes: prepared.body.byteLength };
    ctx.result.photosSent += 1;
  }
  // O registro do envio é o que deixa a foto entrar no produto; a limpeza (US-030) o apaga se sobrar.
  await prisma.upload.upsert({
    where: { path },
    create: { path, sellerId, contentType: stored.contentType, sizeBytes: stored.sizeBytes },
    update: { sizeBytes: stored.sizeBytes },
  });
  return { path, alt: photo.alt, color: photo.color };
}

async function ensurePhotos(ctx: Context, sellerId: string, photos: readonly DemoPhoto[]): Promise<ImageInput[]> {
  const inputs: ImageInput[] = [];
  // Uma a uma: a ordem das fotos é a ordem do envio, e a rede não é sobrecarregada.
  for (const photo of photos) inputs.push(await ensurePhoto(ctx, sellerId, photo));
  return inputs;
}

/**
 * Do rascunho ao publicado, na ordem das regras da T-023: grade, fotos, publicação. Cada passo
 * devolve a versão nova do produto, que o próximo usa (If-Match). Se alguma coisa falhar, o
 * produto continua rascunho.
 */
async function finishProduct(ctx: Context, ref: ProductRef, product: DemoProduct): Promise<void> {
  const { replaceVariants, replaceImages, publish } = ctx.catalogUseCases;
  const next = (version: number): ProductRef => ({ ...ref, expectedVersion: version });

  const withGrid = await replaceVariants.execute(ref, publishable(product.variants));
  const photos = ctx.photosByProduct.get(demoProductKey(product)) ?? [];
  const inputs = await ensurePhotos(ctx, ref.sellerId, photos);
  const withImages = await replaceImages.execute(next(withGrid.product.version), inputs);
  const published = await publish.execute(next(withImages.product.version));
  // Esgotado: já publicado, volta ao estoque zero que o produto tem de verdade.
  if (isSoldOut(product.variants)) await replaceVariants.execute(next(published.version), product.variants);
}

type ProductOutcome = 'created' | 'completed' | 'existing';

async function ensureProduct(ctx: Context, product: DemoProduct): Promise<ProductOutcome> {
  const { prisma } = ctx.deps;
  const sellerId = ctx.sellerIds.get(product.store)!;
  const found = await prisma.product.findUnique({
    where: { sellerId_slug: { sellerId, slug: demoProductSlug(product.title) } },
    select: { id: true, status: true, version: true },
  });
  // Publicado, editado, arquivado ou suspenso: já não é da demonstração, não se mexe (AC-117).
  if (found && found.status !== 'DRAFT') return 'existing';

  const draft =
    found ??
    (await ctx.catalogUseCases.create.execute(sellerId, {
      title: product.title,
      description: product.description,
      categoryId: ctx.categoryIds.get(product.category)!,
      condition: product.condition,
    }));
  await finishProduct(ctx, { sellerId, productId: draft.id, expectedVersion: draft.version }, product);
  return found ? 'completed' : 'created';
}

function describeFailure(product: DemoProduct, error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `Parei no produto "${product.title}" (${product.store}): ${reason}`;
}

async function seedProducts(ctx: Context): Promise<void> {
  const { log } = ctx.deps;
  const total = ctx.catalog.products.length;
  for (const [index, product] of ctx.catalog.products.entries()) {
    let outcome: ProductOutcome;
    try {
      outcome = await ensureProduct(ctx, product);
    } catch (error) {
      // Para na primeira falha: o que ficou pela metade é rascunho, e a próxima rodada continua dali.
      throw new DemoSeedError(
        `${describeFailure(product, error)}\nRode o comando de novo para continuar de onde parou.`,
        ctx.result,
        { cause: error },
      );
    }
    ctx.result.products[outcome] += 1;
    log?.(`[${index + 1}/${total}] ${product.store} — ${product.title}: ${outcome}`);
  }
}

export async function seedDemo(deps: SeedDemoDeps, catalog: DemoCatalog = DEMO_CATALOG): Promise<SeedDemoResult> {
  // Tudo o que dá para conferir sem gravar vem antes de qualquer escrita.
  assertDemoCatalog(catalog);
  await assertStorageReady(deps.storage);
  const categoryIds = await loadCategoryIds(deps.prisma, catalog);

  const ctx: Context = {
    deps,
    catalog,
    categoryIds,
    sellerIds: new Map(),
    photosByProduct: photosByProduct(catalog.photos),
    catalogUseCases: catalogUseCases(deps),
    result: { stores: { created: 0, existing: 0 }, products: { created: 0, completed: 0, existing: 0 }, photosSent: 0 },
  };
  for (const store of catalog.stores) {
    await ensureStore(ctx, store);
    deps.log?.(`Loja ${store.storeName}: ${ctx.sellerIds.has(store.slug) ? 'pronta' : 'faltou'}`);
  }
  await seedProducts(ctx);
  return ctx.result;
}

// ── O comando ─────────────────────────────────────────────────────────────────

export interface SeedDemoIo {
  out: (message: string) => void;
  err: (message: string) => void;
}

type EnvSource = Record<string, string | undefined>;

const REQUIRED_ENV = ['DATABASE_URL', 'SELLER_DOCUMENT_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY'] as const;

/** Os nomes (nunca os valores) das variáveis ausentes ou inválidas. */
export function demoEnvIssues(env: EnvSource): string[] {
  const issues: string[] = REQUIRED_ENV.filter((name) => !env[name]).map((name) => `${name} (ausente)`);
  const key = env.SELLER_DOCUMENT_KEY;
  if (key && Buffer.from(key, 'base64').length !== 32) issues.push('SELLER_DOCUMENT_KEY (precisa ter 32 bytes em base64)');
  return issues;
}

function summary(result: SeedDemoResult): string {
  const { stores, products, photosSent } = result;
  return [
    `Lojas: ${stores.created} criada(s), ${stores.existing} já existia(m).`,
    `Produtos: ${products.created} criado(s), ${products.completed} terminado(s), ${products.existing} já existia(m).`,
    `Fotos enviadas ao Storage: ${photosSent}.`,
  ].join('\n');
}

export interface SeedDemoCommandOptions {
  /** De onde vêm as fotos (padrão: baixa da origem). Os testes passam fotos de mentira. */
  photos?: PhotoSource;
  catalog?: DemoCatalog;
  /** Padrão: o Supabase Storage das variáveis de ambiente. Os testes passam um Storage falso. */
  storage?: StorageGateway;
}

function storageFrom(env: EnvSource): StorageGateway {
  return new SupabaseStorageGateway({
    url: env.SUPABASE_URL,
    secretKey: env.SUPABASE_SECRET_KEY,
    bucket: env.SUPABASE_STORAGE_BUCKET ?? 'product-images',
  });
}

/** O que impede de começar, sem tocar no banco nem na rede; nulo = pode começar. */
function startupProblem(env: EnvSource, catalog: DemoCatalog): string | null {
  const issues = catalogIssues(catalog);
  if (issues.length > 0) return new DemoCatalogError(issues).message;
  const envIssues = demoEnvIssues(env);
  if (envIssues.length === 0) return null;
  return `Faltam variáveis no .env: ${envIssues.join(', ')}. Veja o .env.example. Nada foi gravado.`;
}

/** Mostra o erro esperado do seed e dá o código de saída; erro inesperado sobe. */
function reportFailure(error: unknown, io: SeedDemoIo): number {
  if (!(error instanceof DemoSeedError || error instanceof DemoCatalogError)) throw error;
  io.err(error.message);
  if (error instanceof DemoSeedError && error.progress) io.err(`Até aqui:\n${summary(error.progress)}`);
  return 1;
}

/** Executa o seed e devolve o código de saída do processo (0 = deu certo). */
export async function seedDemoCommand(env: EnvSource, io: SeedDemoIo, options: SeedDemoCommandOptions = {}): Promise<number> {
  const catalog = options.catalog ?? DEMO_CATALOG;
  const problem = startupProblem(env, catalog);
  if (problem) {
    io.err(problem);
    return 1;
  }

  const prisma = new PrismaService({ DATABASE_URL: env.DATABASE_URL! });
  const deps: SeedDemoDeps = {
    prisma,
    storage: options.storage ?? storageFrom(env),
    vault: new AesDocumentVault({ SELLER_DOCUMENT_KEY: env.SELLER_DOCUMENT_KEY! }),
    photos: options.photos ?? new HttpPhotoSource(),
    log: io.out,
  };
  try {
    io.out(summary(await seedDemo(deps, catalog)));
    return 0;
  } catch (error) {
    return reportFailure(error, io);
  } finally {
    await prisma.$disconnect();
  }
}

// Rodando como comando (node dist/scripts/seed-demo.js), e não importado pelos testes.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rootEnvFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
  if (!process.env.DATABASE_URL && existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

  process.exitCode = await seedDemoCommand(process.env, {
    out: (message) => console.log(message),
    err: (message) => console.error(message),
  });
}
