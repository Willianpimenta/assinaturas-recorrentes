/** Povoa o sistema pela própria API. A API e o simulador precisam estar no ar. */
const API = `http://localhost:${process.env.PORT ?? 3335}/api`;

async function enviar(caminho: string, corpo: object) {
  const resposta = await fetch(API + caminho, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  if (!resposta.ok) throw new Error(`${caminho}: ${await resposta.text()}`);
  return resposta.json() as Promise<{ id: number }>;
}

const basico = await enviar('/planos', { nome: 'Básico', precoCentavos: 2990, intervalo: 'mensal' });
const pro = await enviar('/planos', { nome: 'Pro', precoCentavos: 7990, intervalo: 'mensal', diasTeste: 7 });
const anual = await enviar('/planos', { nome: 'Pro anual', precoCentavos: 79900, intervalo: 'anual' });

const assinar = (nome: string, planoId: number, cartao: string) =>
  enviar('/assinaturas', {
    cliente: { nome, email: `${nome.split(' ')[0]!.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}@exemplo.com` },
    planoId,
    cartao,
  });
const avancar = (dias: number) => enviar('/relogio/avancar', { dias });

await assinar('Teresa Maia', basico.id, 'cartao_ok');
await assinar('Estúdio Farol', anual.id, 'cartao_ok');
await assinar('Bruno Paiva', pro.id, 'cartao_instavel');
await assinar('Célia Dantas', pro.id, 'cartao_sem_saldo');
await avancar(20);
const lara = await assinar('Lara Couto', basico.id, 'cartao_ok');
await avancar(18);
await assinar('Marcos Yuri', pro.id, 'cartao_vencido');
await enviar(`/assinaturas/${lara.id}/cancelar`, {});
await avancar(8);
await assinar('Nádia Freire', pro.id, 'cartao_ok');
console.log('3 planos e 7 assinaturas criados, com 46 dias de história');
