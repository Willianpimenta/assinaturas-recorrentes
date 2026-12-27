import { setTimeout as esperar } from 'node:timers/promises';
import type { Pool } from 'pg';
import type { RelogioSimulado } from '../../shared/relogio.js';
import type { CobrancaService } from '../cobranca/cobranca-service.js';

const LIMITE_ESPERA_MS = 3000;

/** Avança dia por dia, rodando a cobrança e esperando os webhooks, como aconteceria de verdade. */
export class SimulacaoService {
  constructor(
    private readonly pool: Pool,
    private readonly relogio: RelogioSimulado,
    private readonly cobranca: CobrancaService,
  ) {}

  async avancar(dias: number): Promise<Date> {
    for (let dia = 0; dia < dias; dia++) {
      await this.relogio.avancarUmDia();
      await this.cobranca.rodarCiclo();
      await this.esperarWebhooks();
    }
    return this.relogio.agora();
  }

  async esperarWebhooks(): Promise<void> {
    const limite = Date.now() + LIMITE_ESPERA_MS;
    while (Date.now() < limite) {
      const { rowCount } = await this.pool.query(
        `SELECT 1 FROM cobrancas WHERE status = 'processando' AND id_externo IS NOT NULL LIMIT 1`,
      );
      if (rowCount === 0) return;
      await esperar(15);
    }
  }
}
