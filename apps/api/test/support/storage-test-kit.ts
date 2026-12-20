import type { SignedUpload, StorageGateway } from '../../src/modules/media/application/storage-gateway.port.js';
import type { StoredFile } from '../../src/modules/media/domain/upload.js';

// Storage em memória para os testes da API: guarda o que "o navegador enviou" e responde
// como o Supabase. O caminho real é provado à parte, no cassete (AC-070).
export class FakeStorage implements StorageGateway {
  readonly files = new Map<string, StoredFile>();
  /** Caminhos para os quais a API pediu URL assinada, em ordem. */
  readonly signed: string[] = [];
  readonly removed: string[] = [];
  /** Cada chamada de remoção, com os caminhos dela (para conferir os lotes). */
  readonly removeCalls: string[][] = [];
  /** Liga para simular o Storage fora do ar na remoção. */
  failRemove = false;
  /** Caminhos enviados pelo servidor (`put`), em ordem: o seed da demonstração. */
  readonly puts: string[] = [];
  /** Quantos envios do servidor ainda dão certo; o seguinte falha (nulo = todos dão certo). */
  putsBeforeFailure: number | null = null;

  async createSignedUpload(path: string): Promise<SignedUpload> {
    this.signed.push(path);
    return { uploadUrl: `https://storage.test/upload/${path}?token=teste`, expiresAt: new Date(Date.now() + 7_200_000) };
  }

  /** O navegador enviando o arquivo pela URL assinada. */
  upload(path: string, file: Partial<StoredFile> = {}): void {
    this.files.set(path, { contentType: 'image/webp', sizeBytes: 120_000, ...file });
  }

  async put(path: string, body: Uint8Array, contentType: string): Promise<void> {
    if (this.putsBeforeFailure !== null && this.puts.length >= this.putsBeforeFailure) {
      throw new Error('Storage fora do ar no envio (simulado).');
    }
    this.puts.push(path);
    this.files.set(path, { contentType, sizeBytes: body.byteLength });
  }

  async stat(path: string): Promise<StoredFile | null> {
    return this.files.get(path) ?? null;
  }

  async remove(paths: readonly string[]): Promise<void> {
    if (this.failRemove) throw new Error('Storage fora do ar (simulado).');
    this.removeCalls.push([...paths]);
    for (const path of paths) {
      this.files.delete(path);
      this.removed.push(path);
    }
  }

  publicUrl(path: string): string {
    return `https://storage.test/public/${path}`;
  }

  reset(): void {
    this.files.clear();
    this.signed.length = 0;
    this.removed.length = 0;
    this.removeCalls.length = 0;
    this.failRemove = false;
    this.puts.length = 0;
    this.putsBeforeFailure = null;
  }
}
