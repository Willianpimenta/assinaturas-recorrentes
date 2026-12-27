CREATE TABLE planos (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nome            TEXT NOT NULL UNIQUE,
  preco_centavos  INT  NOT NULL CHECK (preco_centavos > 0),
  intervalo       TEXT NOT NULL CHECK (intervalo IN ('mensal', 'anual')),
  dias_teste      INT  NOT NULL DEFAULT 0 CHECK (dias_teste >= 0)
);

CREATE TABLE clientes (
  id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nome   TEXT NOT NULL,
  email  TEXT NOT NULL UNIQUE
);

CREATE TABLE assinaturas (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cliente_id       BIGINT      NOT NULL REFERENCES clientes (id),
  plano_id         BIGINT      NOT NULL REFERENCES planos (id),
  status           TEXT        NOT NULL
                   CHECK (status IN ('pendente', 'teste', 'ativa', 'inadimplente', 'cancelada')),
  -- Só o identificador que o provedor devolve. Número de cartão nunca passa por aqui.
  cartao           TEXT        NOT NULL,
  -- Dia de vencimento original: quem assina dia 31 paga dia 28 em fevereiro e volta ao 31 em março.
  dia_ancora       INT         NOT NULL CHECK (dia_ancora BETWEEN 1 AND 31),
  periodo_inicio   TIMESTAMPTZ NOT NULL,
  periodo_fim      TIMESTAMPTZ NOT NULL,
  cancelar_no_fim  BOOLEAN     NOT NULL DEFAULT false,
  criada_em        TIMESTAMPTZ NOT NULL,
  cancelada_em     TIMESTAMPTZ,
  CHECK (periodo_fim >= periodo_inicio)
);

-- Um cliente não assina o mesmo plano duas vezes ao mesmo tempo.
CREATE UNIQUE INDEX assinatura_viva_idx ON assinaturas (cliente_id, plano_id) WHERE status <> 'cancelada';
CREATE INDEX assinaturas_vencimento_idx ON assinaturas (periodo_fim) WHERE status IN ('teste', 'ativa');

CREATE TABLE faturas (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assinatura_id      BIGINT      NOT NULL REFERENCES assinaturas (id),
  valor_centavos     INT         NOT NULL CHECK (valor_centavos > 0),
  periodo_inicio     TIMESTAMPTZ NOT NULL,
  periodo_fim        TIMESTAMPTZ NOT NULL,
  status             TEXT        NOT NULL DEFAULT 'aberta'
                     CHECK (status IN ('aberta', 'paga', 'incobravel', 'cancelada')),
  tentativas         INT         NOT NULL DEFAULT 0,
  proxima_tentativa  TIMESTAMPTZ,
  paga_em            TIMESTAMPTZ,
  -- Trava principal contra cobrança dupla: cada período tem uma fatura, e só uma.
  UNIQUE (assinatura_id, periodo_inicio)
);
CREATE INDEX faturas_a_cobrar_idx ON faturas (proxima_tentativa) WHERE status = 'aberta';

CREATE TABLE cobrancas (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fatura_id   BIGINT      NOT NULL REFERENCES faturas (id),
  tentativa   INT         NOT NULL,
  status      TEXT        NOT NULL DEFAULT 'processando'
              CHECK (status IN ('processando', 'aprovada', 'recusada')),
  id_externo  TEXT UNIQUE,
  motivo      TEXT,
  criada_em   TIMESTAMPTZ NOT NULL,
  UNIQUE (fatura_id, tentativa)
);
-- No máximo uma cobrança em andamento por fatura.
CREATE UNIQUE INDEX cobranca_em_andamento_idx ON cobrancas (fatura_id) WHERE status = 'processando';

CREATE TABLE webhooks_recebidos (
  id           TEXT PRIMARY KEY,
  tipo         TEXT        NOT NULL,
  recebido_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE historico (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assinatura_id  BIGINT      NOT NULL REFERENCES assinaturas (id),
  tipo           TEXT        NOT NULL,
  descricao      TEXT        NOT NULL,
  em             TIMESTAMPTZ NOT NULL
);
CREATE INDEX historico_assinatura_idx ON historico (assinatura_id, id DESC);
