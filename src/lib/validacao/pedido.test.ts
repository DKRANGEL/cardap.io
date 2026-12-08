import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OBSERVACAO_PEDIDO_MAX, pedidoSchema } from './pedido.ts'

const PRODUTO = '3f2b8c1e-5a4d-4e7b-9c6a-1d2e3f4a5b6c'
const OUTRO = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'

const base = {
    tipo: 'entrega',
    cliente_nome: 'Maria da Silva',
    cliente_telefone: '(11) 98888-7777',
    endereco: 'Rua das Flores, 120',
    bairro: 'Centro',
    pagamento: 'pix',
    troco_para: '',
    observacao: '',
    itens: [{ produto_id: PRODUTO, qtd: 2 }],
}

const ler = (parcial: Record<string, unknown> = {}) => pedidoSchema.safeParse({ ...base, ...parcial })
const erroEm = (r: ReturnType<typeof ler>, campo: string) =>
    !r.success ? r.error.issues.find((i) => i.path[0] === campo)?.message : undefined

test('pedido completo de entrega é aceito e normalizado', () => {
    const r = ler({ cliente_nome: '  Maria   da  Silva ' })
    assert.ok(r.success)
    assert.equal(r.data.cliente_nome, 'Maria da Silva')
    assert.equal(r.data.cliente_telefone, '11988887777')
    assert.equal(r.data.observacao, null)
})

test('o resultado não carrega preço, taxa nem total', () => {
    const r = ler({ preco: 1, total: 1, taxa_entrega: 0, itens: [{ produto_id: PRODUTO, qtd: 1, preco_centavos: 1 }] })
    assert.ok(r.success)
    const texto = JSON.stringify(r.data)
    assert.doesNotMatch(texto, /preco|total|taxa/)
})

test('telefone aceita 10 e 11 dígitos e recusa o resto', () => {
    assert.ok(ler({ cliente_telefone: '1133334444' }).success)
    assert.ok(ler({ cliente_telefone: '11 98888-7777' }).success)
    for (const v of ['', '123', '119888877770', 'abc']) assert.ok(erroEm(ler({ cliente_telefone: v }), 'cliente_telefone'), v)
})

test('nome muito curto ou vazio é recusado', () => {
    for (const v of ['', ' ', 'A']) assert.match(erroEm(ler({ cliente_nome: v }), 'cliente_nome') ?? '', /nome/, JSON.stringify(v))
})

test('entrega exige endereço e bairro; retirada não', () => {
    assert.match(erroEm(ler({ endereco: '  ' }), 'endereco') ?? '', /endereço/)
    assert.match(erroEm(ler({ bairro: '' }), 'bairro') ?? '', /bairro/)
    assert.ok(ler({ tipo: 'retirada', endereco: '', bairro: '' }).success)
})

test('retirada descarta endereço e bairro enviados', () => {
    const r = ler({ tipo: 'retirada' })
    assert.ok(r.success)
    assert.equal(r.data.endereco, '')
    assert.equal(r.data.bairro, '')
})

test('troco só vale no dinheiro e vem em centavos', () => {
    const dinheiro = ler({ pagamento: 'dinheiro', troco_para: 'R$ 100,00' })
    assert.ok(dinheiro.success)
    assert.equal(dinheiro.data.troco_para, 10000)
    const pix = ler({ pagamento: 'pix', troco_para: 'R$ 100,00' })
    assert.ok(pix.success)
    assert.equal(pix.data.troco_para, 0)
})

test('forma de pagamento e tipo desconhecidos são recusados', () => {
    assert.ok(erroEm(ler({ pagamento: 'fiado' }), 'pagamento'))
    assert.ok(erroEm(ler({ tipo: 'drive-thru' }), 'tipo'))
})

test('observação respeita o limite', () => {
    assert.ok(ler({ observacao: 'x'.repeat(OBSERVACAO_PEDIDO_MAX) }).success)
    assert.match(erroEm(ler({ observacao: 'x'.repeat(OBSERVACAO_PEDIDO_MAX + 1) }), 'observacao') ?? '', /máximo/)
    const r = ler({ observacao: 'Sem   cebola,\n ponto da carne' })
    assert.ok(r.success)
    assert.equal(r.data.observacao, 'Sem cebola, ponto da carne')
})

test('itens: vazio, quantidade inválida e id inválido são recusados', () => {
    assert.match(erroEm(ler({ itens: [] }), 'itens') ?? '', /vazio/)
    for (const qtd of [0, -1, 1.5, 100]) {
        assert.equal(ler({ itens: [{ produto_id: PRODUTO, qtd }] }).success, false, String(qtd))
    }
    assert.equal(ler({ itens: [{ produto_id: 'nao-e-uuid', qtd: 1 }] }).success, false)
    assert.equal(ler({ itens: [{ produto_id: PRODUTO, qtd: '2' }] }).success, false)
})

test('linhas repetidas do mesmo produto somam para o teto de 99', () => {
    const repetido = [
        { produto_id: PRODUTO, qtd: 60 },
        { produto_id: PRODUTO, qtd: 60 },
    ]
    assert.match(erroEm(ler({ itens: repetido }), 'itens') ?? '', /máxima/)
    assert.ok(
        ler({
            itens: [
                { produto_id: PRODUTO, qtd: 60 },
                { produto_id: OUTRO, qtd: 60 },
            ],
        }).success,
    )
})

test('mais de 50 linhas é recusado', () => {
    const itens = Array.from({ length: 51 }, () => ({ produto_id: PRODUTO, qtd: 1 }))
    assert.ok(erroEm(ler({ itens }), 'itens'))
})
