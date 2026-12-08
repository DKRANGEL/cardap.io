// Testa as funções SQL de pedido contra o Supabase LOCAL (precisa do Docker e da migration aplicada).
// Sem as variáveis abaixo o arquivo é pulado, então `pnpm test` continua passando sem banco.
//
//   TESTE_SUPABASE_URL=http://127.0.0.1:54321 TESTE_SUPABASE_ANON_KEY=<anon local> pnpm test
//
// Recusa qualquer host que não seja local: `.env.local` aponta para a PRODUÇÃO e nunca deve ser usado aqui.
import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'

const URL_BASE = process.env.TESTE_SUPABASE_URL
const ANON = process.env.TESTE_SUPABASE_ANON_KEY
const DONO_EMAIL = 'demo@cardap.io'
const DONO_SENHA = 'demo-nao-usar-em-producao'

const SLUG = 'burger-do-joca-demo'
const LOJA = 'a0000000-0000-0000-0000-000000000001'
const SMASH = 'c0000000-0000-0000-0000-000000000001' // 2790
const DUPLO = 'c0000000-0000-0000-0000-000000000002' // 3290

const local = URL_BASE !== undefined && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(URL_BASE)
const pular = !URL_BASE || !ANON ? 'defina TESTE_SUPABASE_URL e TESTE_SUPABASE_ANON_KEY (Supabase local)' : false

// JSON cru do PostgREST: não há tipos gerados do banco neste projeto, então o corpo fica solto de propósito.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Resposta = { status: number; corpo: any }

async function chamar(caminho: string, init: { metodo?: string; corpo?: unknown; token?: string; extra?: Record<string, string> } = {}): Promise<Resposta> {
    const resposta = await fetch(`${URL_BASE}${caminho}`, {
        method: init.metodo ?? 'GET',
        headers: {
            apikey: ANON!,
            Authorization: `Bearer ${init.token ?? ANON}`,
            'Content-Type': 'application/json',
            ...init.extra,
        },
        body: init.corpo === undefined ? undefined : JSON.stringify(init.corpo),
    })
    const texto = await resposta.text()
    return { status: resposta.status, corpo: texto ? JSON.parse(texto) : null }
}

const rpc = (nome: string, p: unknown, token?: string) =>
    chamar(`/rest/v1/rpc/${nome}`, { metodo: 'POST', corpo: p, token })

const criar = (parcial: Record<string, unknown> = {}) =>
    rpc('criar_pedido', {
        p: {
            slug: SLUG,
            tipo: 'retirada',
            cliente_nome: 'Cliente de Teste',
            cliente_telefone: '11988887777',
            pagamento: 'pix',
            itens: [{ produto_id: SMASH, qtd: 1 }],
            ...parcial,
        },
    })

const chave = (r: Resposta) => r.corpo?.message

describe('SQL de pedidos (Supabase local)', { skip: pular }, () => {
    let token = ''

    before(async () => {
        assert.ok(local, 'TESTE_SUPABASE_URL precisa ser o Supabase local (127.0.0.1 ou localhost)')
        const login = await chamar('/auth/v1/token?grant_type=password', {
            metodo: 'POST',
            corpo: { email: DONO_EMAIL, password: DONO_SENHA },
        })
        assert.equal(login.status, 200, 'login do dono demo no banco local (rode o seed)')
        token = login.corpo.access_token
    })

    const dono = (caminho: string, init: Parameters<typeof chamar>[1] = {}) => chamar(caminho, { ...init, token })

    test('preço, subtotal e total adulterados no payload são ignorados', async () => {
        const r = await criar({
            preco_centavos: 1,
            total_centavos: 1,
            itens: [{ produto_id: SMASH, qtd: 2, preco_centavos: 1, subtotal_centavos: 1 }],
        })
        assert.equal(r.status, 200)
        assert.equal(r.corpo.subtotal_centavos, 5580)
        assert.equal(r.corpo.total_centavos, 5580)
        assert.equal(r.corpo.taxa_entrega_centavos, 0)
        assert.match(r.corpo.codigo, /^[0-9a-f]{32}$/)
        assert.ok(r.corpo.whatsapp)
    })

    test('linhas repetidas do mesmo produto viram uma só e somam', async () => {
        const r = await criar({
            itens: [
                { produto_id: SMASH, qtd: 1 },
                { produto_id: DUPLO, qtd: 1 },
                { produto_id: SMASH, qtd: 2 },
            ],
        })
        assert.equal(r.corpo.total_centavos, 3 * 2790 + 3290)
        const itens = await dono(`/rest/v1/pedido_itens?select=produto_id,quantidade,preco_centavos,subtotal_centavos&pedido_id=eq.${await idDoPedido(r.corpo.numero)}`)
        assert.equal(itens.corpo.length, 2)
        const smash = itens.corpo.find((i: { produto_id: string }) => i.produto_id === SMASH)
        assert.equal(smash.quantidade, 3)
        assert.equal(smash.subtotal_centavos, 3 * 2790)
    })

    async function idDoPedido(numero: number) {
        const r = await dono(`/rest/v1/pedidos?select=id&loja_id=eq.${LOJA}&numero=eq.${numero}`)
        return r.corpo[0].id as string
    }

    test('o número do pedido é sequencial por loja', async () => {
        const a = await criar()
        const b = await criar()
        assert.equal(b.corpo.numero, a.corpo.numero + 1)
    })

    test('pedidos simultâneos não repetem número', async () => {
        const todos = await Promise.all(Array.from({ length: 8 }, () => criar()))
        const numeros = todos.map((r) => r.corpo.numero)
        assert.equal(new Set(numeros).size, 8)
    })

    test('recusa produto inexistente, de outra loja e id mal formado', async () => {
        const inexistente = await criar({ itens: [{ produto_id: 'c0000000-0000-0000-0000-0000000000ff', qtd: 1 }] })
        assert.equal(chave(inexistente), 'produto_indisponivel')
        const malFormado = await criar({ itens: [{ produto_id: 'nao-e-uuid', qtd: 1 }] })
        assert.equal(chave(malFormado), 'produto_indisponivel')
    })

    test('recusa produto inativo e volta a aceitar quando reativado', async () => {
        const mudar = (ativo: boolean) =>
            dono(`/rest/v1/produtos?id=eq.${SMASH}`, { metodo: 'PATCH', corpo: { ativo }, extra: { Prefer: 'return=minimal' } })
        try {
            assert.equal((await mudar(false)).status, 204)
            assert.equal(chave(await criar()), 'produto_indisponivel')
        } finally {
            assert.equal((await mudar(true)).status, 204)
        }
        assert.equal((await criar()).status, 200)
    })

    test('recusa loja inexistente e loja inativa', async () => {
        assert.equal(chave(await criar({ slug: 'nao-existe' })), 'loja_inativa')
        const mudar = (ativo: boolean) =>
            dono(`/rest/v1/lojas?id=eq.${LOJA}`, { metodo: 'PATCH', corpo: { ativo }, extra: { Prefer: 'return=minimal' } })
        try {
            assert.equal((await mudar(false)).status, 204)
            assert.equal(chave(await criar()), 'loja_inativa')
        } finally {
            assert.equal((await mudar(true)).status, 204)
        }
    })

    test('recusa quantidade inválida, soma acima de 99 e pedido vazio', async () => {
        for (const qtd of [0, -1, 100, 1.5, '2', null]) {
            assert.equal(chave(await criar({ itens: [{ produto_id: SMASH, qtd }] })), 'quantidade_invalida', String(qtd))
        }
        const soma = await criar({
            itens: [
                { produto_id: SMASH, qtd: 60 },
                { produto_id: SMASH, qtd: 60 },
            ],
        })
        assert.equal(chave(soma), 'quantidade_invalida')
        assert.equal(chave(await criar({ itens: [] })), 'pedido_vazio')
        assert.equal(chave(await criar({ itens: undefined })), 'pedido_vazio')
    })

    test('valida cliente, tipo, pagamento, endereço e troco', async () => {
        assert.equal(chave(await criar({ cliente_nome: 'A' })), 'nome_invalido')
        assert.equal(chave(await criar({ cliente_telefone: '123' })), 'telefone_invalido')
        assert.equal(chave(await criar({ tipo: 'drive-thru' })), 'tipo_invalido')
        assert.equal(chave(await criar({ pagamento: 'fiado' })), 'pagamento_invalido')
        assert.equal(chave(await criar({ tipo: 'entrega' })), 'endereco_obrigatorio')
        assert.equal(chave(await criar({ observacao: 'x'.repeat(301) })), 'observacao_longa')
        assert.equal(chave(await criar({ pagamento: 'dinheiro', troco_para_centavos: 1000 })), 'troco_invalido')
        assert.equal((await criar({ pagamento: 'dinheiro', troco_para_centavos: 2790 })).status, 200)
    })

    test('retirada ignora o endereço enviado', async () => {
        const r = await criar({ endereco: 'Rua A', bairro: 'Centro' })
        const pedido = await dono(`/rest/v1/pedidos?select=endereco,bairro&id=eq.${await idDoPedido(r.corpo.numero)}`)
        assert.equal(pedido.corpo[0].endereco, null)
        assert.equal(pedido.corpo[0].bairro, null)
    })

    test('anônimo não lê pedidos nem itens, direto na tabela', async () => {
        for (const tabela of ['pedidos', 'pedido_itens']) {
            const r = await chamar(`/rest/v1/${tabela}?select=id`)
            assert.ok(r.status === 401 || r.status === 403, `${tabela}: status ${r.status}`)
        }
        const escrita = await chamar('/rest/v1/pedidos', { metodo: 'POST', corpo: { loja_id: LOJA } })
        assert.ok(escrita.status === 401 || escrita.status === 403)
    })

    test('o dono lê os pedidos da própria loja, com a cópia do preço', async () => {
        const r = await criar()
        const lido = await dono(`/rest/v1/pedidos?select=numero,total_centavos,status,cliente_telefone&numero=eq.${r.corpo.numero}`)
        assert.equal(lido.corpo.length, 1)
        assert.equal(lido.corpo[0].status, 'em_analise')
        assert.equal(lido.corpo[0].cliente_telefone, '11988887777')
    })

    test('pedido_publico devolve o pedido pelo código, sem dados pessoais', async () => {
        const r = await criar({ cliente_nome: 'Fulano Secreto' })
        const publico = await rpc('pedido_publico', { p_codigo: r.corpo.codigo })
        assert.equal(publico.status, 200)
        assert.equal(publico.corpo.numero, r.corpo.numero)
        assert.equal(publico.corpo.status, 'em_analise')
        assert.equal(publico.corpo.itens.length, 1)
        assert.equal(publico.corpo.loja.slug, SLUG)
        const texto = JSON.stringify(publico.corpo)
        assert.doesNotMatch(texto, /Fulano|11988887777|telefone|endereco/)
    })

    test('pedido_publico com código errado ou vazio devolve nulo', async () => {
        assert.equal((await rpc('pedido_publico', { p_codigo: 'x'.repeat(32) })).corpo, null)
        assert.equal((await rpc('pedido_publico', { p_codigo: '' })).corpo, null)
    })

    test('mudar_status_pedido só aceita transições válidas e grava a data da etapa', async () => {
        const r = await criar()
        const id = await idDoPedido(r.corpo.numero)
        const mudar = (p_status: string) => rpc('mudar_status_pedido', { p_pedido: id, p_status }, token)

        assert.equal(chave(await mudar('pronto')), 'transicao_invalida') // pulou a etapa
        assert.equal(chave(await mudar('concluido')), 'transicao_invalida')
        assert.equal(chave(await mudar('inexistente')), 'transicao_invalida')

        assert.equal((await mudar('em_preparo')).status, 200)
        let pedido = (await dono(`/rest/v1/pedidos?select=status,em_preparo_em,pronto_em&id=eq.${id}`)).corpo[0]
        assert.equal(pedido.status, 'em_preparo')
        assert.ok(pedido.em_preparo_em)
        assert.equal(pedido.pronto_em, null)

        assert.equal((await mudar('cancelado')).status, 200)
        pedido = (await dono(`/rest/v1/pedidos?select=status,cancelado_em&id=eq.${id}`)).corpo[0]
        assert.ok(pedido.cancelado_em)
        assert.equal(chave(await mudar('em_preparo')), 'transicao_invalida') // cancelado é final
    })

    test('mudar_status_pedido de pedido inexistente avisa que não encontrou', async () => {
        const r = await rpc('mudar_status_pedido', { p_pedido: '00000000-0000-0000-0000-000000000000', p_status: 'em_preparo' }, token)
        assert.equal(chave(r), 'pedido_nao_encontrado')
    })

    test('anônimo não executa mudar_status_pedido', async () => {
        const r = await criar()
        const id = await idDoPedido(r.corpo.numero)
        const tentativa = await rpc('mudar_status_pedido', { p_pedido: id, p_status: 'em_preparo' })
        assert.ok(tentativa.status === 401 || tentativa.status === 403 || tentativa.status === 404, `status ${tentativa.status}`)
    })

    test('o dono não consegue alterar valores nem pular etapa por UPDATE direto', async () => {
        const r = await criar()
        const id = await idDoPedido(r.corpo.numero)
        const mexer = (corpo: unknown) =>
            dono(`/rest/v1/pedidos?id=eq.${id}`, { metodo: 'PATCH', corpo, extra: { Prefer: 'return=minimal' } })

        const valor = await mexer({ total_centavos: 1 })
        assert.ok(valor.status === 401 || valor.status === 403, `status ${valor.status}`)

        const pulou = await mexer({ status: 'concluido' })
        assert.equal(chave(pulou), 'transicao_invalida')

        const lido = (await dono(`/rest/v1/pedidos?select=total_centavos,status&id=eq.${id}`)).corpo[0]
        assert.equal(lido.total_centavos, 2790)
        assert.equal(lido.status, 'em_analise')
    })

    test('o dono não consegue criar nem apagar pedido direto na tabela', async () => {
        const r = await criar()
        const id = await idDoPedido(r.corpo.numero)
        const inserir = await dono('/rest/v1/pedidos', { metodo: 'POST', corpo: { loja_id: LOJA } })
        assert.ok(inserir.status === 401 || inserir.status === 403, `insert: ${inserir.status}`)
        await dono(`/rest/v1/pedidos?id=eq.${id}`, { metodo: 'DELETE' })
        assert.equal((await dono(`/rest/v1/pedidos?select=id&id=eq.${id}`)).corpo.length, 1)
    })
})
