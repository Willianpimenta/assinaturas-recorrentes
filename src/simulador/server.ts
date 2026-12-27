import { z } from 'zod';
import { criarSimulador } from './app.js';

const { SIMULADOR_PORT, WEBHOOK_URL, WEBHOOK_SEGREDO } = z
  .object({
    SIMULADOR_PORT: z.coerce.number().int().positive().default(3336),
    WEBHOOK_URL: z.url(),
    WEBHOOK_SEGREDO: z.string().min(16),
  })
  .parse(process.env);

const servidor = criarSimulador({ webhookUrl: WEBHOOK_URL, segredo: WEBHOOK_SEGREDO }).app.listen(SIMULADOR_PORT, () => {
  console.log(`Simulador de pagamentos em http://localhost:${SIMULADOR_PORT}`);
});
for (const sinal of ['SIGINT', 'SIGTERM'] as const) process.once(sinal, () => servidor.close(() => process.exit(0)));
