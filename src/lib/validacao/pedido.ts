import { z } from 'zod'
import {
    FORMAS_DE_PAGAMENTO,
    ITENS_MAX_POR_PEDIDO,
    NOME_CLIENTE_MAX,
    NOME_CLIENTE_MIN,
    OBSERVACAO_PEDIDO_MAX,
    QUANTIDADE_MAX_POR_ITEM,
    TIPOS_DE_PEDIDO,
    TROCO_MAX_CENTAVOS,
} from '../limites-pedido.ts'
import { centavosDoTexto } from '../preco.ts'

export { OBSERVACAO_PEDIDO_MAX }

const espacos = (v: string) => v.replace(/\s+/g, ' ').trim()

// O payload leva só ids e quantidades: preço, taxa e total NUNCA vêm do navegador (quem calcula é `criar_pedido`).
export const pedidoSchema = z
    .object({
        tipo: z.enum(TIPOS_DE_PEDIDO, 'Escolha entre entrega e retirada.'),
        cliente_nome: z
            .string()
            .transform(espacos)
            .pipe(
                z
                    .string()
                    .min(NOME_CLIENTE_MIN, 'Informe seu nome.')
                    .max(NOME_CLIENTE_MAX, `Use no máximo ${NOME_CLIENTE_MAX} caracteres.`),
            ),
        cliente_telefone: z
            .string()
            .transform((v) => v.replace(/\D/g, ''))
            .pipe(z.string().regex(/^\d{10,11}$/, 'Informe um telefone com DDD, por exemplo (11) 98888-7777.')),
        endereco: z.string().default('').transform(espacos),
        bairro: z.string().default('').transform(espacos),
        pagamento: z.enum(FORMAS_DE_PAGAMENTO, 'Escolha a forma de pagamento.'),
        // "Troco para quanto": texto com máscara em reais; vazio ou 0 significa sem troco.
        troco_para: z
            .string()
            .default('')
            .transform((v) => centavosDoTexto(v))
            .pipe(z.number().int().max(TROCO_MAX_CENTAVOS, 'Esse valor de troco é alto demais.')),
        observacao: z
            .string()
            .default('')
            .transform(espacos)
            .pipe(z.string().max(OBSERVACAO_PEDIDO_MAX, `Use no máximo ${OBSERVACAO_PEDIDO_MAX} caracteres.`))
            .transform((v) => (v === '' ? null : v)),
        itens: z
            .array(
                z.object({
                    produto_id: z.uuid('Algum item do pedido é inválido.'),
                    qtd: z
                        .number('Informe a quantidade.')
                        .int('A quantidade precisa ser um número inteiro.')
                        .min(1, 'A quantidade mínima é 1.')
                        .max(QUANTIDADE_MAX_POR_ITEM, `A quantidade máxima por item é ${QUANTIDADE_MAX_POR_ITEM}.`),
                }),
            )
            .min(1, 'Seu pedido está vazio. Adicione pelo menos um item.')
            .max(ITENS_MAX_POR_PEDIDO, 'Pedido com itens demais. Divida em dois pedidos.'),
    })
    .superRefine((pedido, ctx) => {
        if (pedido.tipo === 'entrega') {
            if (!pedido.endereco) ctx.addIssue({ code: 'custom', path: ['endereco'], message: 'Informe o endereço da entrega.' })
            if (!pedido.bairro) ctx.addIssue({ code: 'custom', path: ['bairro'], message: 'Informe o bairro.' })
        }

        // Linhas repetidas do mesmo produto são somadas pelo servidor: o teto vale para a soma.
        const porProduto = new Map<string, number>()
        for (const { produto_id, qtd } of pedido.itens) porProduto.set(produto_id, (porProduto.get(produto_id) ?? 0) + qtd)
        if ([...porProduto.values()].some((qtd) => qtd > QUANTIDADE_MAX_POR_ITEM)) {
            ctx.addIssue({
                code: 'custom',
                path: ['itens'],
                message: `A quantidade máxima por item é ${QUANTIDADE_MAX_POR_ITEM}.`,
            })
        }
    })
    .transform((pedido) => ({
        ...pedido,
        // Retirada não leva endereço; troco só existe no dinheiro.
        endereco: pedido.tipo === 'entrega' ? pedido.endereco : '',
        bairro: pedido.tipo === 'entrega' ? pedido.bairro : '',
        troco_para: pedido.pagamento === 'dinheiro' ? pedido.troco_para : 0,
    }))

export type PedidoEntrada = z.input<typeof pedidoSchema>
export type PedidoValidado = z.output<typeof pedidoSchema>
