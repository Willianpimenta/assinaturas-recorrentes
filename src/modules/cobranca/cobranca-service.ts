import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { emTransacao } from '../../shared/banco.js';
import type { Relogio } from '../../shared/relogio.js';
import { anotar } from '../assinaturas/consultas.js';
import { fimDoPeriodo, type Intervalo, somarDias } from '../assinaturas/periodo.js';
import type { ProvedorPagamento } from '../pagamentos/provedor.js';

/** Dias de espera depois de cada recusa. Acabou a lista, a assinatura é cancelada. */
export const ESPERA_ENTRE_TENTATIVAS = [1, 3, 5];

export const eventoSchema = z.object({
  id: z.string().min(1).max(200),
  tipo: z.enum(['cobranca.aprovada', 'cobranca.recusada']),
  cobranca: z.object({
    id: z.string().min(1),
    referencia: z.string().regex(/^\d{1,18}$/),
    motivo: z.string().max(200).nullish(),
  }),
});
export type EventoPagamento = z.infer<typeof eventoSchema>;

const reais = (centavos: number) =>
  (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export class CobrancaService {
  constructor(
    private readonly pool: Pool,
    private readonly provedor: ProvedorPagamento,
    private readonly relogio: Relogio,
  ) {}

  /**
   * Trabalho periódico. Pode rodar em várias instâncias ao mesmo tempo, ou ser
   * interrompido no meio: cada passo confere o estado de novo antes de agir.
   */
  async rodarCiclo(): Promise<void> {
    const agora = await this.relogio.agora();
    await this.fecharPeriodosVencidos(agora);
    await this.cobrarFaturasAbertas(agora);
    await this.reenviarCobrancasSemResposta();
  }

  /** Cria a fatura do período, se ainda não existir. A primeira cobrança sai na hora. */
  async abrirFatura(
    conexao: PoolClient,
    fatura: { assinaturaId: number; valorCentavos: number; inicio: Date; fim: Date; agora: Date },
  ): Promise<number | null> {
    const { rows } = await conexao.query<{ id: string }>(
      `INSERT INTO faturas (assinatura_id, valor_centavos, periodo_inicio, periodo_fim, proxima_tentativa)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (assinatura_id, periodo_inicio) DO NOTHING RETURNING id`,
      [fatura.assinaturaId, fatura.valorCentavos, fatura.inicio, fatura.fim, fatura.agora],
    );
    return rows[0] ? Number(rows[0].id) : null;
  }

  /**
   * Registra a tentativa e só depois chama o provedor. Se o servidor cair entre
   * as duas coisas, a cobrança fica como "processando" sem id externo e o ciclo
   * reenvia com a mesma chave de idempotência.
   */
  async cobrarFatura(faturaId: number, agora: Date): Promise<void> {
    const cobrancaId = await emTransacao(this.pool, async (conexao) => {
      const { rows } = await conexao.query<{ tentativas: number }>(
        `UPDATE faturas SET tentativas = tentativas + 1, proxima_tentativa = NULL
         WHERE id = $1 AND status = 'aberta' AND proxima_tentativa <= $2
         RETURNING tentativas`,
        [faturaId, agora],
      );
      if (!rows[0]) return null; // outra instância já pegou esta fatura
      const nova = await conexao.query<{ id: string }>(
        'INSERT INTO cobrancas (fatura_id, tentativa, criada_em) VALUES ($1, $2, $3) RETURNING id',
        [faturaId, rows[0].tentativas, agora],
      );
      return Number(nova.rows[0]!.id);
    });
    if (cobrancaId !== null) await this.enviarAoProvedor(cobrancaId);
  }

  /** Devolve false quando o evento é repetido ou não muda mais nada. */
  async receberEvento(evento: EventoPagamento): Promise<boolean> {
    const agora = await this.relogio.agora();
    return emTransacao(this.pool, async (conexao) => {
      const novo = await conexao.query(
        'INSERT INTO webhooks_recebidos (id, tipo) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [evento.id, evento.tipo],
      );
      if (novo.rowCount === 0) return false;

      // Trava a assinatura primeiro, na mesma ordem do cancelamento, para um não travar o outro.
      await conexao.query(
        `SELECT a.id FROM cobrancas c JOIN faturas f ON f.id = c.fatura_id JOIN assinaturas a ON a.id = f.assinatura_id
         WHERE c.id = $1 FOR UPDATE OF a`,
        [evento.cobranca.referencia],
      );
      const aprovada = evento.tipo === 'cobranca.aprovada';
      // Só a primeira resposta conta. Um "recusada" atrasado não desfaz um "aprovada".
      const { rows } = await conexao.query<{ fatura_id: string }>(
        `UPDATE cobrancas SET status = $2, id_externo = $3, motivo = $4
         WHERE id = $1 AND status = 'processando' RETURNING fatura_id`,
        [
          evento.cobranca.referencia,
          aprovada ? 'aprovada' : 'recusada',
          evento.cobranca.id,
          evento.cobranca.motivo ?? null,
        ],
      );
      if (!rows[0]) return false;
      const faturaId = Number(rows[0].fatura_id);
      if (aprovada) await this.confirmarPagamento(conexao, faturaId, agora);
      else await this.registrarRecusa(conexao, faturaId, evento.cobranca.motivo ?? 'sem motivo informado', agora);
      return true;
    });
  }

  private async fecharPeriodosVencidos(agora: Date): Promise<void> {
    const vencidas = await this.pool.query<{ id: string }>(
      `SELECT id FROM assinaturas WHERE status IN ('teste', 'ativa') AND periodo_fim <= $1 ORDER BY periodo_fim`,
      [agora],
    );
    for (const { id } of vencidas.rows) {
      await emTransacao(this.pool, async (conexao) => {
        const { rows } = await conexao.query<{
          periodo_fim: Date;
          dia_ancora: number;
          cancelar_no_fim: boolean;
          preco_centavos: number;
          intervalo: Intervalo;
        }>(
          `SELECT a.*, p.preco_centavos, p.intervalo FROM assinaturas a JOIN planos p ON p.id = a.plano_id
           WHERE a.id = $1 AND a.status IN ('teste', 'ativa') AND a.periodo_fim <= $2
           FOR UPDATE OF a`,
          [id, agora],
        );
        const a = rows[0];
        if (!a) return;
        if (a.cancelar_no_fim) {
          await this.encerrar(conexao, Number(id), agora, 'O período terminou e a assinatura foi encerrada');
          return;
        }
        await this.abrirFatura(conexao, {
          assinaturaId: Number(id),
          valorCentavos: a.preco_centavos,
          inicio: a.periodo_fim,
          fim: fimDoPeriodo(a.periodo_fim, a.intervalo, a.dia_ancora),
          agora,
        });
      });
    }
  }

  private async cobrarFaturasAbertas(agora: Date): Promise<void> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM faturas WHERE status = 'aberta' AND proxima_tentativa <= $1 ORDER BY proxima_tentativa`,
      [agora],
    );
    for (const { id } of rows) await this.cobrarFatura(Number(id), agora);
  }

  private async reenviarCobrancasSemResposta(): Promise<void> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT c.id FROM cobrancas c JOIN faturas f ON f.id = c.fatura_id
       WHERE c.status = 'processando' AND c.id_externo IS NULL AND f.status = 'aberta' ORDER BY c.id`,
    );
    for (const { id } of rows) await this.enviarAoProvedor(Number(id));
  }

  private async enviarAoProvedor(cobrancaId: number): Promise<void> {
    const { rows } = await this.pool.query<{ tentativa: number; valor_centavos: number; cartao: string }>(
      `SELECT c.tentativa, f.valor_centavos, a.cartao
       FROM cobrancas c JOIN faturas f ON f.id = c.fatura_id JOIN assinaturas a ON a.id = f.assinatura_id
       WHERE c.id = $1`,
      [cobrancaId],
    );
    const c = rows[0]!;
    try {
      const { idExterno } = await this.provedor.cobrar({
        chaveIdempotencia: `cobranca-${cobrancaId}`,
        referencia: String(cobrancaId),
        valorCentavos: c.valor_centavos,
        cartao: c.cartao,
        tentativa: c.tentativa,
      });
      // O webhook pode ter chegado antes desta linha. Nesse caso o id já está lá.
      await this.pool.query('UPDATE cobrancas SET id_externo = $2 WHERE id = $1 AND id_externo IS NULL', [
        cobrancaId,
        idExterno,
      ]);
    } catch (erro) {
      console.error(`[cobranca] ${cobrancaId} não chegou ao provedor, o próximo ciclo reenvia:`, (erro as Error).message);
    }
  }

  private async confirmarPagamento(conexao: PoolClient, faturaId: number, agora: Date): Promise<void> {
    const { rows } = await conexao.query<{ assinatura_id: string; valor_centavos: number }>(
      `UPDATE faturas SET status = 'paga', paga_em = $2, proxima_tentativa = NULL WHERE id = $1
       RETURNING assinatura_id, valor_centavos`,
      [faturaId, agora],
    );
    const fatura = rows[0]!;
    const assinaturaId = Number(fatura.assinatura_id);
    const renovada = await conexao.query(
      `UPDATE assinaturas a SET status = 'ativa', periodo_inicio = f.periodo_inicio, periodo_fim = f.periodo_fim
       FROM faturas f WHERE f.id = $2 AND a.id = $1 AND a.status <> 'cancelada'`,
      [assinaturaId, faturaId],
    );
    await anotar(conexao, assinaturaId, agora, 'pago', `Pagamento de ${reais(fatura.valor_centavos)} aprovado`);
    if (renovada.rowCount === 0) {
      await anotar(conexao, assinaturaId, agora, 'atencao', 'O pagamento entrou depois do cancelamento e precisa de estorno');
    }
  }

  private async registrarRecusa(conexao: PoolClient, faturaId: number, motivo: string, agora: Date): Promise<void> {
    const { rows } = await conexao.query<{ assinatura_id: string; tentativas: number; status: string }>(
      'SELECT assinatura_id, tentativas, status FROM faturas WHERE id = $1 FOR UPDATE',
      [faturaId],
    );
    const { assinatura_id, tentativas, status } = rows[0]!;
    const assinaturaId = Number(assinatura_id);
    if (status !== 'aberta') return; // cancelada enquanto o provedor respondia

    const espera = ESPERA_ENTRE_TENTATIVAS[tentativas - 1];
    if (espera === undefined) {
      await conexao.query(`UPDATE faturas SET status = 'incobravel' WHERE id = $1`, [faturaId]);
      await anotar(conexao, assinaturaId, agora, 'recusado', `Tentativa ${tentativas} recusada: ${motivo}`);
      await this.encerrar(conexao, assinaturaId, agora, 'Cancelada depois de todas as tentativas de cobrança');
      return;
    }
    await conexao.query('UPDATE faturas SET proxima_tentativa = $2 WHERE id = $1', [faturaId, somarDias(agora, espera)]);
    await conexao.query(
      `UPDATE assinaturas SET status = 'inadimplente' WHERE id = $1 AND status IN ('teste', 'ativa')`,
      [assinaturaId],
    );
    await anotar(
      conexao,
      assinaturaId,
      agora,
      'recusado',
      `Tentativa ${tentativas} recusada: ${motivo}. Nova tentativa em ${espera} ${espera === 1 ? 'dia' : 'dias'}`,
    );
  }

  /** Encerra a assinatura e desiste do que ainda não foi pago. */
  async encerrar(conexao: PoolClient, assinaturaId: number, agora: Date, descricao: string): Promise<void> {
    await conexao.query(
      `UPDATE assinaturas SET status = 'cancelada', cancelada_em = $2, cancelar_no_fim = false WHERE id = $1`,
      [assinaturaId, agora],
    );
    await conexao.query(
      `UPDATE faturas SET status = 'cancelada', proxima_tentativa = NULL WHERE assinatura_id = $1 AND status = 'aberta'`,
      [assinaturaId],
    );
    await anotar(conexao, assinaturaId, agora, 'cancelada', descricao);
  }
}
