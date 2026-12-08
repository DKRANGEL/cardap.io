// Limites do pedido, sem dependências, para o checkout do navegador usá-los sem carregar o zod.
// Os mesmos números estão na migration de pedidos (checks e criar_pedido): mudou aqui, mude lá.
export const QUANTIDADE_MAX_POR_ITEM = 99
export const ITENS_MAX_POR_PEDIDO = 50
export const NOME_CLIENTE_MIN = 2
export const NOME_CLIENTE_MAX = 80
export const OBSERVACAO_PEDIDO_MAX = 300
export const TROCO_MAX_CENTAVOS = 99_999_999

export const TIPOS_DE_PEDIDO = ['entrega', 'retirada'] as const
export const FORMAS_DE_PAGAMENTO = ['dinheiro', 'pix', 'cartao'] as const

export type TipoDePedido = (typeof TIPOS_DE_PEDIDO)[number]
export type FormaDePagamento = (typeof FORMAS_DE_PAGAMENTO)[number]

export type PedidoCampos =
    | 'tipo'
    | 'cliente_nome'
    | 'cliente_telefone'
    | 'endereco'
    | 'bairro'
    | 'pagamento'
    | 'troco_para'
    | 'observacao'
    | 'itens'
