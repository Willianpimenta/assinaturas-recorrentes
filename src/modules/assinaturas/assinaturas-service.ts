import type { Pool } from 'pg';
import { emTransacao } from '../../shared/banco.js';
import { ErroHttp } from '../../shared/erros.js';
import type { Relogio } from '../../shared/relogio.js';
import type { CobrancaService } from '../cobranca/cobranca-service.js';
import type { Detalhe, NovaAssinatura, NovoPlano, Plano, Status } from './assinaturas-schema.js';
import { anotar, buscarAssinatura } from './consultas.js';
import { fimDoPeriodo, somarDias } from './periodo.js';

const VIOLACAO_DE_UNICIDADE = '23505';

const paraPlano = (l: Record<string, any>): Plano => ({
  id: Number(l.id),
  nome: l.nome,
  precoCentavos: l.preco_centavos,
  intervalo: l.intervalo,
  diasTeste: l.dias_teste,
});

export class AssinaturasService {
  constructor(
    private readonly pool: Pool,
    private readonly cobranca: CobrancaService,
    private readonly relogio: Relogio,
  ) {}

  async criarPlano(p: NovoPlano): Promise<Plano> {
    const { rows } = await this.pool.query(
      `INSERT INTO planos (nome, preco_centavos, intervalo, dias_teste) VALUES ($1, $2, $3, $4)
       ON CONFLICT (nome) DO NOTHING RETURNING *`,
      [p.nome, p.precoCentavos, p.intervalo, p.diasTeste],
    );
    if (!rows[0]) throw new ErroHttp(409, 'plano_repetido', `Já existe um plano chamado ${p.nome}.`);
    return paraPlano(rows[0]);
  }

  async listarPlanos(): Promise<Plano[]> {
    const { rows } = await this.pool.query('SELECT * FROM planos ORDER BY preco_centavos');
    return rows.map(paraPlano);
  }

  async assinar({ cliente, planoId, cartao }: NovaAssinatura): Promise<Detalhe> {
    const agora = await this.relogio.agora();
    const { id, faturaId } = await this.criar(cliente, planoId, cartao, agora);
    if (faturaId !== null) await this.cobranca.cobrarFatura(faturaId, agora);
    return buscarAssinatura(this.pool, id);
  }

  /** Por padrão, o cliente usa até o fim do que já pagou. */
  async cancelar(id: number, imediato: boolean): Promise<Detalhe> {
    const agora = await this.relogio.agora();
    return emTransacao(this.pool, async (conexao) => {
      const status = await this.travar(conexao, id);
      if (status === 'cancelada') throw new ErroHttp(409, 'ja_cancelada', 'Esta assinatura já foi cancelada.');
      if (imediato || status === 'pendente' || status === 'inadimplente') {
        await this.cobranca.encerrar(conexao, id, agora, 'Cancelada na hora, a pedido do cliente');
      } else {
        const { rowCount } = await conexao.query(
          'UPDATE assinaturas SET cancelar_no_fim = true WHERE id = $1 AND NOT cancelar_no_fim',
          [id],
        );
        if (rowCount) await anotar(conexao, id, agora, 'agendado', 'Cancelamento marcado para o fim do período');
      }
      return buscarAssinatura(conexao, id);
    });
  }

  async manter(id: number): Promise<Detalhe> {
    const agora = await this.relogio.agora();
    return emTransacao(this.pool, async (conexao) => {
      await this.travar(conexao, id);
      const { rowCount } = await conexao.query(
        'UPDATE assinaturas SET cancelar_no_fim = false WHERE id = $1 AND cancelar_no_fim',
        [id],
      );
      if (rowCount === 0) throw new ErroHttp(409, 'sem_cancelamento', 'Não há cancelamento marcado para desfazer.');
      await anotar(conexao, id, agora, 'mantida', 'O cliente desistiu de cancelar');
      return buscarAssinatura(conexao, id);
    });
  }

  /** Se havia fatura recusada esperando nova tentativa, cobra na hora com o cartão novo. */
  async trocarCartao(id: number, cartao: string): Promise<Detalhe> {
    const agora = await this.relogio.agora();
    const faturaId = await emTransacao(this.pool, async (conexao) => {
      const status = await this.travar(conexao, id);
      if (status === 'cancelada') throw new ErroHttp(409, 'ja_cancelada', 'Esta assinatura já foi cancelada.');
      await conexao.query('UPDATE assinaturas SET cartao = $2 WHERE id = $1', [id, cartao]);
      await anotar(conexao, id, agora, 'cartao', 'Cartão trocado');
      const { rows } = await conexao.query<{ id: string }>(
        `UPDATE faturas SET proxima_tentativa = $2
         WHERE assinatura_id = $1 AND status = 'aberta' AND proxima_tentativa IS NOT NULL RETURNING id`,
        [id, agora],
      );
      return rows[0] ? Number(rows[0].id) : null;
    });
    if (faturaId !== null) await this.cobranca.cobrarFatura(faturaId, agora);
    return buscarAssinatura(this.pool, id);
  }

  private async criar(cliente: NovaAssinatura['cliente'], planoId: number, cartao: string, agora: Date) {
    try {
      return await emTransacao(this.pool, async (conexao) => {
        const plano = (await conexao.query('SELECT * FROM planos WHERE id = $1', [planoId])).rows[0];
        if (!plano) throw new ErroHttp(404, 'plano_nao_encontrado', 'Plano não encontrado.');
        const { rows: clientes } = await conexao.query<{ id: string }>(
          `INSERT INTO clientes (nome, email) VALUES ($1, $2)
           ON CONFLICT (email) DO UPDATE SET nome = EXCLUDED.nome RETURNING id`,
          [cliente.nome, cliente.email],
        );
        const emTeste = plano.dias_teste > 0;
        const fimDoTeste = somarDias(agora, plano.dias_teste);
        const { rows } = await conexao.query<{ id: string }>(
          `INSERT INTO assinaturas (cliente_id, plano_id, status, cartao, dia_ancora, periodo_inicio, periodo_fim, criada_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $6) RETURNING id`,
          [clientes[0]!.id, planoId, emTeste ? 'teste' : 'pendente', cartao, fimDoTeste.getUTCDate(), agora, fimDoTeste],
        );
        const id = Number(rows[0]!.id);
        await anotar(
          conexao,
          id,
          agora,
          'criada',
          emTeste ? `Assinou o ${plano.nome} com ${plano.dias_teste} dias de teste` : `Assinou o ${plano.nome}`,
        );
        const faturaId = emTeste
          ? null
          : await this.cobranca.abrirFatura(conexao, {
              assinaturaId: id,
              valorCentavos: plano.preco_centavos,
              inicio: agora,
              fim: fimDoPeriodo(agora, plano.intervalo, agora.getUTCDate()),
              agora,
            });
        return { id, faturaId };
      });
    } catch (erro) {
      if ((erro as { code?: string }).code === VIOLACAO_DE_UNICIDADE) {
        throw new ErroHttp(409, 'ja_assina', 'Este cliente já tem uma assinatura deste plano.');
      }
      throw erro;
    }
  }

  private async travar(conexao: { query: Pool['query'] }, id: number): Promise<Status> {
    const { rows } = await conexao.query<{ status: Status }>(
      'SELECT status FROM assinaturas WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!rows[0]) throw new ErroHttp(404, 'assinatura_nao_encontrada', 'Assinatura não encontrada.');
    return rows[0].status;
  }
}
