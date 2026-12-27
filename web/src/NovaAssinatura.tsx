import { useEffect, useRef, useState } from 'react';
import { api, CARTOES, esperarWebhook, type Plano, preco } from './api';

export function NovaAssinatura({ aoFechar, aoCriar }: { aoFechar: () => void; aoCriar: (id: number) => void }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    dialogo.current?.showModal();
    api.planos().then(setPlanos, (e: Error) => setErro(e.message));
  }, []);

  async function criar(dados: FormData) {
    setEnviando(true);
    setErro('');
    try {
      const { id } = await api.assinar({
        cliente: { nome: String(dados.get('nome')), email: String(dados.get('email')) },
        planoId: Number(dados.get('plano')),
        cartao: String(dados.get('cartao')),
      });
      await esperarWebhook();
      aoCriar(id);
    } catch (e) {
      setErro((e as Error).message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} onClose={aoFechar} aria-labelledby="titulo-nova">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void criar(new FormData(e.currentTarget));
        }}
      >
        <h2 id="titulo-nova">Nova assinatura</h2>
        <label>
          Nome
          <input name="nome" required minLength={2} maxLength={100} />
        </label>
        <label>
          E-mail
          <input name="email" type="email" required />
        </label>
        <fieldset>
          <legend>Plano</legend>
          {planos.map((p, i) => (
            <label key={p.id} className="opcao">
              <input type="radio" name="plano" value={p.id} defaultChecked={i === 0} required />
              <span>
                {p.nome}
                <small>{preco(p)}{p.diasTeste > 0 && `, ${p.diasTeste} dias de teste`}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <label>
          Cartão de teste
          <select name="cartao">
            {Object.entries(CARTOES).map(([valor, nome]) => (
              <option key={valor} value={valor}>{nome}</option>
            ))}
          </select>
        </label>
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="acoes">
          <button type="submit" className="botao forte" disabled={enviando}>
            {enviando ? 'Assinando...' : 'Assinar'}
          </button>
          <button type="button" className="botao" onClick={() => dialogo.current?.close()}>Fechar</button>
        </div>
      </form>
    </dialog>
  );
}
