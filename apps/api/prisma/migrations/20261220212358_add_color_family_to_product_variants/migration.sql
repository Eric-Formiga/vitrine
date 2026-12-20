-- Família de cor (feature busca, ASM-041): a paleta base de 12 cores do filtro, calculada a
-- partir do código da cor que o vendedor escolhe. Uma regra só, aqui no banco.
--   1. Quase sem cor (croma < 0,08) ou muito escuro: preto, cinza ou branco, pela luminosidade.
--   2. O resto, pelo matiz: vermelho (ou rosa, se claro), laranja (bege se claro e suave,
--      marrom se escuro), amarelo, verde, azul, roxo e rosa.
CREATE FUNCTION color_family(hex text) RETURNS text
  LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE STRICT AS $$
DECLARE
  r float8 := ('x' || substr(hex, 2, 2))::bit(8)::int / 255.0;
  g float8 := ('x' || substr(hex, 4, 2))::bit(8)::int / 255.0;
  b float8 := ('x' || substr(hex, 6, 2))::bit(8)::int / 255.0;
  mx float8 := greatest(r, g, b);
  mn float8 := least(r, g, b);
  chroma float8 := mx - mn;
  light float8 := (mx + mn) / 2;
  hue float8;
BEGIN
  IF chroma < 0.08 OR light < 0.12 THEN
    RETURN CASE WHEN light < 0.18 THEN 'preto' WHEN light > 0.85 THEN 'branco' ELSE 'cinza' END;
  END IF;
  hue := CASE
    WHEN mx = r THEN 60 * (((g - b) / chroma)::numeric % 6)::float8
    WHEN mx = g THEN 60 * ((b - r) / chroma + 2)
    ELSE 60 * ((r - g) / chroma + 4)
  END;
  IF hue < 0 THEN hue := hue + 360; END IF;
  RETURN CASE
    WHEN hue < 15 OR hue >= 345 THEN CASE WHEN light > 0.75 THEN 'rosa' ELSE 'vermelho' END
    WHEN hue < 50 THEN CASE WHEN light > 0.6 AND chroma < 0.4 THEN 'bege' WHEN light < 0.45 THEN 'marrom' ELSE 'laranja' END
    WHEN hue < 70 THEN 'amarelo'
    WHEN hue < 170 THEN 'verde'
    WHEN hue < 250 THEN 'azul'
    WHEN hue < 320 THEN 'roxo'
    ELSE 'rosa'
  END;
END $$;

ALTER TABLE "product_variants"
  ADD COLUMN "color_family" TEXT GENERATED ALWAYS AS (color_family(color_hex)) STORED;

-- CreateIndex
CREATE INDEX "product_variants_color_family_idx" ON "product_variants"("color_family");
