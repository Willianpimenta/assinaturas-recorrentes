import pg from 'pg';
import request from 'supertest';
import { criarApp } from '../src/app.js';
import { somarDias } from '../src/modules/assinaturas/periodo.js';
import type { EventoPagamento } from '../src/modules/cobranca/cobranca-service.js';
import { assinarWebhook } from '../src/modules/pagamentos/assinatura-webhook.js';
import type { PedidoCobranca, ProvedorPagamento } from '../src/modules/pagamentos/provedor.js';
import { criarPool, migrar } from '../src/shared/banco.js';
import type { Relogio } from '../src/shared/relogio.js';

export const SEGREDO = 'segredo-so-para-testes';

/** Cria um banco limpo só para o arquivo de teste. */
export async function bancoDeTeste(nome: string) {
  const base = process.env.TEST_DATABASE_URL ?? 'postgres://assinaturas:assinaturas@localhost:5435/assinaturas';
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${nome}`);
  await admin.end();
  const url = new URL(base);
  url.pathname = `/${nome}`;
  const pool = criarPool(url.toString());
  await migrar(pool);
  return pool;
}

export const limpar = (pool: pg.Pool) =>
  pool.query(
    'TRUNCATE planos, clientes, assinaturas, faturas, cobrancas, webhooks_recebidos, historico RESTART IDENTITY',
  );

export class RelogioDeTeste implements Relogio {
  constructor(private instante: Date) {}
  agora = async () => this.instante;
  avancar(dias: number) {
    this.instante = somarDias(this.instante, dias);
  }
}

/** Provedor controlado pelo teste: guarda os pedidos e pode ficar fora do ar. */
export class ProvedorFalso implements ProvedorPagamento {
  readonly pedidos: PedidoCobranca[] = [];
  foraDoAr = false;

  async cobrar(pedido: PedidoCobranca) {
    if (this.foraDoAr) throw new Error('sem conexão');
    this.pedidos.push(pedido);
    return { idExterno: `cob_${pedido.chaveIdempotencia}` };
  }

  get cobrancasUnicas(): number {
    return new Set(this.pedidos.map((p) => p.chaveIdempotencia)).size;
  }
}

export function montar(pool: pg.Pool, inicio = '2027-01-10T12:00:00Z') {
  const relogio = new RelogioDeTeste(new Date(inicio));
  const provedor = new ProvedorFalso();
  const { app, cobranca } = criarApp({ pool, provedor, relogio, webhookSegredo: SEGREDO });
  const api = request(app);
  let eventos = 0;

  const enviarEvento = (evento: EventoPagamento) => {
    const corpo = JSON.stringify(evento);
    return api
      .post('/api/webhooks/pagamentos')
      .set('Content-Type', 'application/json')
      .set('X-Assinatura', assinarWebhook(corpo, SEGREDO))
      .send(corpo);
  };
  const criarEvento = (tipo: 'aprovada' | 'recusada', pedido = provedor.pedidos.at(-1)!): EventoPagamento => ({
    id: `evt_${++eventos}`,
    tipo: `cobranca.${tipo}`,
    cobranca: {
      id: `cob_${pedido.chaveIdempotencia}`,
      referencia: pedido.referencia,
      motivo: tipo === 'recusada' ? 'saldo insuficiente' : null,
    },
  });

  return {
    api,
    relogio,
    provedor,
    cobranca,
    enviarEvento,
    criarEvento,
    /** Responde à última cobrança enviada ao provedor. */
    responder: (tipo: 'aprovada' | 'recusada') => enviarEvento(criarEvento(tipo)),
    async assinar({ diasTeste = 0, intervalo = 'mensal', email = 'ana@exemplo.com' } = {}): Promise<number> {
      const nome = `Plano ${diasTeste} ${intervalo}`;
      await api.post('/api/planos').send({ nome, precoCentavos: 5000, intervalo, diasTeste });
      const planos = (await api.get('/api/planos')).body;
      const r = await api.post('/api/assinaturas').send({
        cliente: { nome: 'Ana Reis', email },
        planoId: planos.find((p: { nome: string }) => p.nome === nome).id,
        cartao: 'cartao_ok',
      });
      if (r.status !== 201) throw new Error(JSON.stringify(r.body));
      return r.body.id;
    },
    async ver(id: number) {
      return (await api.get(`/api/assinaturas/${id}`)).body;
    },
    async passarDias(dias: number) {
      relogio.avancar(dias);
      await cobranca.rodarCiclo();
    },
  };
}
