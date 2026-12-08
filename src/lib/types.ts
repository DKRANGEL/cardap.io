export type Loja = {
    id: string
    slug: string
    nome: string
    whatsapp: string
    cor_primaria: string | null
    cor_contraste: string | null
    cor_tinta: string | null
    logo_url: string | null
}

export type Categoria = {
    id: string
    nome: string
    ordem: number
}

export type Produto = {
    id: string
    categoria_id: string | null
    nome: string
    descricao: string | null
    preco_centavos: number
    foto_url: string | null
    ordem: number
}

export type StatusPedido = 'em_analise' | 'em_preparo' | 'pronto' | 'saiu_entrega' | 'concluido' | 'cancelado'

// Resposta de `criar_pedido`: o que a tela precisa para mostrar o número e abrir o WhatsApp.
export type PedidoCriado = {
    numero: number
    codigo: string
    subtotal_centavos: number
    taxa_entrega_centavos: number
    total_centavos: number
    whatsapp: string
}
