// Total do carrinho, só para MOSTRAR na tela. O valor que vale é o que `criar_pedido` calcula no banco
// a partir do preço cadastrado; nada daqui é enviado ao servidor.

export type ItemDoCarrinho = { preco_centavos: number; qtd: number }

export type TotalDoPedido = {
    quantidade: number
    subtotal: number
    taxaDeEntrega: number
    desconto: number
    total: number
}

export function totalDoPedido(
    itens: readonly ItemDoCarrinho[],
    extras: { taxaDeEntrega?: number; desconto?: number } = {},
): TotalDoPedido {
    const taxaDeEntrega = Math.max(0, extras.taxaDeEntrega ?? 0)
    const desconto = Math.max(0, extras.desconto ?? 0)
    const quantidade = itens.reduce((soma, item) => soma + item.qtd, 0)
    const subtotal = itens.reduce((soma, item) => soma + item.preco_centavos * item.qtd, 0)
    // Desconto nunca deixa o total negativo.
    const total = Math.max(0, subtotal + taxaDeEntrega - desconto)
    return { quantidade, subtotal, taxaDeEntrega, desconto, total }
}
