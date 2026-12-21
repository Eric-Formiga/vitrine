import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3333),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // true: o processo HTTP também consome as filas (demo, ADR-0010); false: só enfileira.
  RUN_WORKER: z.stringbool().default(true),
  // Segredo do endpoint de webhook no painel do Clerk (Svix); confere a origem dos avisos.
  CLERK_WEBHOOK_SECRET: z.string().startsWith('whsec_'),
  // Chave pública (PEM) da instância do Clerk: valida tokens sem chamar a rede.
  // Aceita "\n" escrito literalmente, para caber numa linha do .env.
  CLERK_JWT_KEY: z
    .string()
    .min(1)
    .transform((key) => key.replace(/\\n/g, '\n')),
  // Chave da API do Clerk, usada só para buscar quem ainda não está no banco (AC-006).
  CLERK_SECRET_KEY: z.string().startsWith('sk_'),
  // Origens do site que podem usar os tokens (claim azp), separadas por vírgula.
  CLERK_AUTHORIZED_PARTIES: z
    .string()
    .default('http://localhost:3000')
    .transform((list) => list.split(',').map((origin) => origin.trim()).filter(Boolean)),
  // Asaas (ADR-0011). Opcionais na subida: sem a chave, a API sobe e só o pagamento
  // fica indisponível. A chave começa com "$": no .env, entre aspas simples.
  ASAAS_API_KEY: z.string().min(1).optional(),
  ASAAS_API_URL: z.url({ protocol: /^https$/ }).default('https://api-sandbox.asaas.com/v3'),
  // Token que o Asaas manda no cabeçalho asaas-access-token dos webhooks (32 a 255 caracteres).
  ASAAS_WEBHOOK_TOKEN: z.string().min(32).max(255).optional(),
  // Supabase Storage (ADR-0004), para as imagens dos produtos. Opcionais: sem a URL e a
  // chave, a API sobe e só as rotas de imagem respondem 503 STORAGE_NOT_CONFIGURED.
  SUPABASE_URL: z.url({ protocol: /^https$/ }).optional(),
  // Secret key (sb_secret_...): acesso total ao projeto, só no servidor.
  SUPABASE_SECRET_KEY: z.string().min(1).optional(),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default('product-images'),
  // Site (Next): para onde o Asaas devolve quem pagou (obrigatória em produção) e para a API avisar o
  // que mudou no catálogo (feature vitrine; sem REVALIDATE_SECRET, nada é avisado e as páginas expiram em 5 minutos).
  SITE_URL: z.url({ protocol: /^https?$/ }).optional(),
  // Segredo combinado com o site (o mesmo REVALIDATE_SECRET dele), 32 caracteres ou mais.
  REVALIDATE_SECRET: z.string().min(32).max(255).optional(),
  // Limite de pedidos por IP, por minuto, em toda a API (RNF-7). Ficam de fora o /health e os
  // webhooks do Clerk e do Asaas. Passou disso: 429 RATE_LIMITED com Retry-After.
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(100),
  // Segredo combinado com o site (o mesmo SITE_API_KEY dele), 32 caracteres ou mais. Com ele, o
  // servidor do site repassa o IP de cada visitante (x-site-key e x-visitor-ip) e o limite de
  // pedidos conta cada visitante à parte; sem ele, o site inteiro dividiria o mesmo limite.
  // Opcional: sem a variável, o cabeçalho x-visitor-ip é sempre ignorado.
  SITE_API_KEY: z.string().min(32).max(255).optional(),
  // Resend (feature confirmacao): sem a chave, os e-mails vão para o log (ConsoleMailer).
  RESEND_API_KEY: z.string().startsWith('re_').optional(),
  // Remetente. Sem domínio próprio, o de testes do Resend só entrega para o e-mail da conta (ASM-059).
  EMAIL_FROM: z.string().min(3).default('Vitrine <onboarding@resend.dev>'),
  // Quantos proxies de confiança há entre a internet e a API (Railway: 1). Com 0, o cabeçalho
  // X-Forwarded-For é ignorado e o IP é o de quem abriu a conexão; atrás de um proxy isso faria
  // todo mundo parecer o mesmo IP. Com n, o IP vem do X-Forwarded-For, contando n proxies a partir do último.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  // Chave que protege o CPF/CNPJ das lojas (ASM-016): 32 bytes em base64.
  // Gere com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  SELLER_DOCUMENT_KEY: z
    .base64()
    .refine((key) => Buffer.from(key, 'base64').length === 32, 'Precisa ter 32 bytes em base64.'),
})
  // O Checkout do Asaas devolve quem pagou ao site: em produção, sem SITE_URL o pagamento não fecha o ciclo.
  .refine((env) => env.NODE_ENV !== 'production' || env.SITE_URL !== undefined, { path: ['SITE_URL'], message: 'Obrigatória em produção.' });

export type Env = z.infer<typeof envSchema>;

export class InvalidEnvError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `Configuração inválida — confira estas variáveis de ambiente: ${problems.join(', ')}. ` +
        'Veja o .env.example na raiz do projeto.',
    );
    this.name = 'InvalidEnvError';
  }
}

// Valida as variáveis na subida. A mensagem cita só nomes, nunca valores (AC-015).
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
  const problems = names.map((name) => `${name} (${source[name] === undefined ? 'ausente' : 'inválida'})`);
  throw new InvalidEnvError(problems);
}
