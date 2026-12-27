import type { Pool, PoolClient } from 'pg';
import { ErroHttp } from '../../shared/erros.js';
import type { Assinatura, Detalhe, Metricas, Status } from './assinaturas-schema.js';

export type Conexao = Pool | PoolClient;

/** Inadimplente continua com acesso enquanto as novas tentativas acontecem. */
export const temAcesso = (status: Status): boolean => ['teste', 'ativa', 'inadimplente'].includes(status);

const SELECT = `
  SELECT a.*, c.nome AS cliente_nome, c.email,
         p.nome AS plano_nome, p.preco_centavos, p.intervalo, p.dias_teste
  FROM assinaturas a
  JOIN clientes c ON c.id = a.cliente_id
  JOIN planos p ON p.id = a.plano_id`;

function paraAssinatura(l: Record<string, any>): Assinatura {
  return {
    id: Number(l.id),
    cliente: { nome: l.cliente_nome, email: l.email },
    plano: {
      id: Number(l.plano_id),
      nome: l.plano_nome,
      precoCentavos: l.preco_centavos,
      intervalo: l.intervalo,
      diasTeste: l.dias_teste,
    },
    status: l.status,
    temAcesso: temAcesso(l.status),
    periodoInicio: l.periodo_inicio.toISOString(),
    periodoFim: l.periodo_fim.toISOString(),
    cancelarNoFim: l.cancelar_no_fim,
    criadaEm: l.criada_em.toISOString(),
    canceladaEm: l.cancelada_em?.toISOString() ?? null,
  };
}

export async function listarAssinaturas(conexao: Conexao, status?: Status): Promise<Assinatura[]> {
  const { rows } = await conexao.query(
    `${SELECT} WHERE ($1::text IS NULL OR a.status = $1) ORDER BY a.id DESC LIMIT 200`,
    [status ?? null],
  );
  return rows.map(paraAssinatura);
}

export async function buscarAssinatura(conexao: Conexao, id: number): Promise<Detalhe> {
  const { rows } = await conexao.query(`${SELECT} WHERE a.id = $1`, [id]);
  if (!rows[0]) throw new ErroHttp(404, 'assinatura_nao_encontrada', 'Assinatura não encontrada.');
  const faturas = await conexao.query('SELECT * FROM faturas WHERE assinatura_id = $1 ORDER BY id DESC', [id]);
  const historico = await conexao.query('SELECT * FROM historico WHERE assinatura_id = $1 ORDER BY id DESC', [id]);
  return {
    ...paraAssinatura(rows[0]),
    faturas: faturas.rows.map((f) => ({
      id: Number(f.id),
      valorCentavos: f.valor_centavos,
      periodoInicio: f.periodo_inicio.toISOString(),
      periodoFim: f.periodo_fim.toISOString(),
      status: f.status,
      tentativas: f.tentativas,
      proximaTentativa: f.proxima_tentativa?.toISOString() ?? null,
      pagaEm: f.paga_em?.toISOString() ?? null,
    })),
    historico: historico.rows.map((h) => ({ tipo: h.tipo, descricao: h.descricao, em: h.em.toISOString() })),
  };
}

export async function calcularMetricas(conexao: Conexao): Promise<Metricas> {
  const { rows } = await conexao.query(
    `SELECT
       (SELECT COALESCE(round(sum(CASE p.intervalo WHEN 'anual' THEN p.preco_centavos / 12.0 ELSE p.preco_centavos END)), 0)
          FROM assinaturas a JOIN planos p ON p.id = a.plano_id
         WHERE a.status IN ('ativa', 'inadimplente'))::int AS receita_mensal,
       (SELECT COALESCE(sum(valor_centavos), 0) FROM faturas WHERE status = 'paga')::bigint AS recebido,
       (SELECT COALESCE(json_object_agg(status, total), '{}')
          FROM (SELECT status, count(*)::int AS total FROM assinaturas GROUP BY status) s) AS por_status`,
  );
  const m = rows[0];
  return {
    receitaMensalCentavos: m.receita_mensal,
    recebidoCentavos: Number(m.recebido),
    porStatus: { pendente: 0, teste: 0, ativa: 0, inadimplente: 0, cancelada: 0, ...m.por_status },
  };
}

export async function anotar(
  conexao: Conexao,
  assinaturaId: number,
  em: Date,
  tipo: string,
  descricao: string,
): Promise<void> {
  await conexao.query('INSERT INTO historico (assinatura_id, tipo, descricao, em) VALUES ($1, $2, $3, $4)', [
    assinaturaId,
    tipo,
    descricao,
    em,
  ]);
}
