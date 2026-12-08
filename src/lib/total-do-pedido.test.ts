import assert from 'node:assert/strict'
import { test } from 'node:test'
import { totalDoPedido } from './total-do-pedido.ts'

const itens = [
    { preco_centavos: 2790, qtd: 2 },
    { preco_centavos: 590, qtd: 1 },
]

test('carrinho vazio zera tudo', () => {
    assert.deepEqual(totalDoPedido([]), { quantidade: 0, subtotal: 0, taxaDeEntrega: 0, desconto: 0, total: 0 })
})

test('subtotal é preço x quantidade somado, em centavos inteiros', () => {
    const r = totalDoPedido(itens)
    assert.equal(r.quantidade, 3)
    assert.equal(r.subtotal, 6170)
    assert.equal(r.total, 6170)
})

test('taxa de entrega entra no total e desconto sai', () => {
    assert.equal(totalDoPedido(itens, { taxaDeEntrega: 500 }).total, 6670)
    assert.equal(totalDoPedido(itens, { desconto: 170 }).total, 6000)
    assert.equal(totalDoPedido(itens, { taxaDeEntrega: 500, desconto: 170 }).total, 6500)
})

test('desconto maior que o pedido não deixa o total negativo', () => {
    assert.equal(totalDoPedido(itens, { desconto: 999_999 }).total, 0)
})

test('taxa ou desconto negativos são ignorados', () => {
    const r = totalDoPedido(itens, { taxaDeEntrega: -500, desconto: -100 })
    assert.equal(r.total, 6170)
    assert.equal(r.taxaDeEntrega, 0)
    assert.equal(r.desconto, 0)
})
