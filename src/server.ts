import { criarApp } from './app.js';
import { carregarConfig } from './config.js';
import { ProvedorHttp } from './modules/pagamentos/provedor.js';
import { criarPool, migrar } from './shared/banco.js';
import { RelogioSimulado, relogioReal } from './shared/relogio.js';

const INTERVALO_CICLO_MS = 60_000;

const config = carregarConfig();
const pool = criarPool(config.DATABASE_URL);
await migrar(pool);

const { app, cobranca } = criarApp({
  pool,
  provedor: new ProvedorHttp(config.PROVEDOR_URL),
  relogio: config.SIMULACAO ? new RelogioSimulado(pool) : relogioReal,
  webhookSegredo: config.WEBHOOK_SEGREDO,
});

let ciclo: Promise<void> = Promise.resolve();
const agendador = setInterval(() => {
  ciclo = ciclo.then(() => cobranca.rodarCiclo()).catch((erro) => console.error('[ciclo]', erro));
}, INTERVALO_CICLO_MS);

const servidor = app.listen(config.PORT, () => {
  console.log(`Assinaturas no ar em http://localhost:${config.PORT}${config.SIMULACAO ? ' (tempo simulado)' : ''}`);
});

for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sinal, () => {
    clearInterval(agendador);
    servidor.close(async () => {
      await ciclo;
      await pool.end();
      process.exit(0);
    });
  });
}
