// O termo das sugestões da caixa de busca (feature busca, US-041): regras puras, sem Nest nem
// banco (ADR-0002). Aqui o que o visitante digitou vira só palavras de letras e números, o
// único formato que o repositório aceita montar numa consulta de prefixo.

export const SUGGESTION_MIN_CHARS = 2;
export const SUGGESTION_PRODUCT_LIMIT = 6;
export const SUGGESTION_CATEGORY_LIMIT = 3;
/** Passar disso não melhora a sugestão e só alarga a consulta. */
export const SUGGESTION_MAX_WORDS = 5;

export interface SuggestionTerm {
  /** Só letras e números (qualquer idioma), sem acento tratado: quem tira o acento é o banco. */
  words: readonly string[];
}

/**
 * Tudo o que não é letra nem número separa palavras: `&`, `|`, `!`, `:`, `*`, aspas, parênteses,
 * `%` e `_` não passam daqui, então nem o tsquery nem o LIKE recebem operador do visitante.
 * Com menos de 2 caracteres úteis não há o que sugerir: nulo, e ninguém consulta o banco.
 */
export function parseSuggestionTerm(raw: string): SuggestionTerm | null {
  const words = raw
    .normalize('NFC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, SUGGESTION_MAX_WORDS);
  const chars = [...words.join('')].length;
  return chars < SUGGESTION_MIN_CHARS ? null : { words };
}

/** `vest:*AB & mid:*AB`: cada palavra é prefixo, no título, na categoria ou na loja (não na descrição). */
export function prefixQuery({ words }: SuggestionTerm): string {
  return words.map((word) => `${word}:*AB`).join(' & ');
}

/** As palavras de volta numa frase, para comparar com o começo do nome de uma categoria. */
export function phraseOf({ words }: SuggestionTerm): string {
  return words.join(' ');
}
