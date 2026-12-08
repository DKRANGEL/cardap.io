'use server'

import { z } from 'zod'
import { mensagemDoPedido } from '@/lib/erros-pedido'
import type { PedidoCampos } from '@/lib/limites-pedido'
import { createClient } from '@/lib/supabase/server'
import type { PedidoCriado } from '@/lib/types'
import { pedidoSchema } from '@/lib/validacao/pedido'

export type ResultadoPedido =
    | ({ ok: true } & PedidoCriado)
    | { ok: false; erro?: string; erros?: Partial<Record<PedidoCampos, string>> }

const LOJA_NAO_ENCONTRADA = 'Não encontramos esta loja. Confira o link e tente de novo.'

// Grava o pedido por `criar_pedido`. O navegador manda só ids e quantidades; preço, taxa e total
// são recalculados no banco, então nada que venha daqui altera o valor gravado.
export async function criarPedido(slug: string, dados: unknown): Promise<ResultadoPedido> {
    if (typeof slug !== 'string' || slug === '') return { ok: false, erro: LOJA_NAO_ENCONTRADA }

    const lido = pedidoSchema.safeParse(dados)
    if (!lido.success) {
        const { fieldErrors } = z.flattenError(lido.error)
        const erros: Partial<Record<PedidoCampos, string>> = {}
        for (const [campo, mensagens] of Object.entries(fieldErrors)) {
            if (mensagens?.[0]) erros[campo as PedidoCampos] = mensagens[0]
        }
        return { ok: false, erros }
    }

    const { troco_para, ...pedido } = lido.data
    const supabase = await createClient()

    // Só o parâmetro `p` existe na função: o PostgREST espera o corpo como { p: {...} }.
    const { data, error } = await supabase.rpc('criar_pedido', {
        p: {
            slug,
            ...pedido,
            endereco: pedido.endereco || null,
            bairro: pedido.bairro || null,
            troco_para_centavos: troco_para > 0 ? troco_para : null,
        },
    })

    if (error) return { ok: false, erro: mensagemDoPedido(error) }
    if (!data || typeof data !== 'object') return { ok: false, erro: mensagemDoPedido(null) }

    return { ok: true, ...(data as PedidoCriado) }
}
