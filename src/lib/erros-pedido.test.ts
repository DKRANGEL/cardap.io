import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mensagemDoPedido } from './erros-pedido.ts'

test('cada chave do banco vira uma mensagem em português, sem jargão', () => {
    const chaves = [
        'loja_inativa',
        'produto_indisponivel',
        'quantidade_invalida',
        'pedido_vazio',
        'tipo_invalido',
        'pagamento_invalido',
        'nome_invalido',
        'telefone_invalido',
        'endereco_obrigatorio',
        'observacao_longa',
        'troco_invalido',
    ]
    for (const message of chaves) {
        const texto = mensagemDoPedido({ code: 'P0001', message })
        assert.notEqual(texto, mensagemDoPedido({ code: 'P0001', message: 'outra_coisa' }), message)
        assert.doesNotMatch(texto, /P0001|_|exception/i, message)
    }
})

test('produto indisponível manda o cliente conferir o cardápio', () => {
    assert.match(mensagemDoPedido({ code: 'P0001', message: 'produto_indisponivel' }), /cardápio/)
})

test('chave desconhecida e erro de outro tipo caem na mensagem genérica', () => {
    assert.match(mensagemDoPedido({ code: 'P0001', message: 'inventada' }), /Tente de novo/)
    assert.match(mensagemDoPedido({ code: '42501', message: 'permission denied' }), /Tente de novo/)
    assert.match(mensagemDoPedido(null), /Tente de novo/)
})

test('sem código do Postgres é falha de conexão', () => {
    assert.match(mensagemDoPedido({ message: 'fetch failed' }), /servidor/)
})
