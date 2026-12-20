-- Busca por texto (feature busca, ADR-0007): acentos, plurais e erros de digitação.

CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Português sem acentos: "calça" e "calca" viram o mesmo radical.
CREATE TEXT SEARCH CONFIGURATION pt_unaccent (COPY = portuguese);
ALTER TEXT SEARCH CONFIGURATION pt_unaccent
  ALTER MAPPING FOR hword, hword_part, word WITH unaccent, portuguese_stem;

-- O unaccent() puro não é IMMUTABLE; este é, com o dicionário fixado. O search_path cobre o
-- schema "extensions" do Supabase, onde a extensão pode já estar instalada.
CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  SET search_path = public, extensions
  AS $$ SELECT unaccent('unaccent'::regdictionary, $1) $$;

-- Texto de busca do produto: título (A), categoria e loja (B), descrição (C). Categoria e
-- loja estão em outras tabelas, por isso a coluna é mantida por gatilhos (ASM-040).
ALTER TABLE "products" ADD COLUMN "search_vector" tsvector;

CREATE FUNCTION products_search_vector_refresh() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('pt_unaccent', coalesce(NEW.title, '')), 'A') ||
    setweight(to_tsvector('pt_unaccent',
      coalesce((SELECT name FROM categories WHERE id = NEW.category_id), '') || ' ' ||
      coalesce((SELECT store_name FROM sellers WHERE id = NEW.seller_id), '')), 'B') ||
    setweight(to_tsvector('pt_unaccent', coalesce(NEW.description, '')), 'C');
  RETURN NEW;
END $$;

CREATE TRIGGER products_search_vector
  BEFORE INSERT OR UPDATE OF title, description, category_id, seller_id ON "products"
  FOR EACH ROW EXECUTE FUNCTION products_search_vector_refresh();

-- Renomear a categoria ou a loja refaz o texto dos produtos dela ("SET title = title"
-- dispara o gatilho acima sem mudar nada).
CREATE FUNCTION categories_touch_products() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  UPDATE products SET title = title WHERE category_id = NEW.id;
  RETURN NULL;
END $$;

CREATE TRIGGER categories_search_vector
  AFTER UPDATE OF name ON "categories"
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION categories_touch_products();

CREATE FUNCTION sellers_touch_products() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  UPDATE products SET title = title WHERE seller_id = NEW.id;
  RETURN NULL;
END $$;

CREATE TRIGGER sellers_search_vector
  AFTER UPDATE OF store_name ON "sellers"
  FOR EACH ROW WHEN (OLD.store_name IS DISTINCT FROM NEW.store_name)
  EXECUTE FUNCTION sellers_touch_products();

-- Os produtos que já existem.
UPDATE "products" SET title = title;

-- CreateIndex
CREATE INDEX "products_search_vector_idx" ON "products" USING GIN ("search_vector");
