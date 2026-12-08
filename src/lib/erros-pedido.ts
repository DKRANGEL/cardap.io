// Traduz a chave que `criar_pedido` devolve (exceção P0001) em mensagem para o cliente final, sem jargão.

type ErroDoBanco = { code?: string; message?: string } | null | undefined

const SEM_CONEXAO = 'Não deu pra falar com o servidor. Confira a conexão e tente de novo.'

const MENSAGENS: Record<string, string> = {
    loja_inativa: 'Esta loja não está recebendo pedidos agora.',
    produto_indisponivel: 'Algum item do seu pedido não está mais disponível. Volte ao cardápio e confira.',
    quantidade_invalida: 'A quantidade de algum item está fora do permitido. Ajuste e tente de novo.',
    pedido_vazio: 'Seu pedido está vazio. Adicione pelo menos um item.',
    tipo_invalido: 'Escolha entre entrega e retirada.',
    pagamento_invalido: 'Escolha a forma de pagamento.',
    nome_invalido: 'Informe seu nome.',
    telefone_invalido: 'Informe um telefone com DDD, por exemplo (11) 98888-7777.',
    endereco_obrigatorio: 'Informe o endereço e o bairro para a entrega.',
    observacao_longa: 'A observação ficou grande demais. Resuma um pouco.',
    troco_invalido: 'O valor do troco precisa ser maior ou igual ao total do pedido.',
}

const GENERICA = 'Não foi possível enviar o pedido. Tente de novo.'

export function mensagemDoPedido(erro: ErroDoBanco): string {
    if (!erro) return GENERICA
    if (erro.code === 'P0001' && erro.message && erro.message in MENSAGENS) return MENSAGENS[erro.message]
    // Erro de rede: o supabase-js não traz `code` do Postgres.
    if (!erro.code) return SEM_CONEXAO
    return GENERICA
}
