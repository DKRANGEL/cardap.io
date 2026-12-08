-- Pedidos: tabelas, criar_pedido (total sempre calculado no banco), mudança de etapa e consulta pública.
-- Regras de entrega, mínimo, horário e pausa entram nas issues #49 e #50 (create or replace de criar_pedido).

-- ========== CONTADOR POR LOJA ==========

alter table public.lojas
    add column ultimo_numero_pedido int not null default 0;

-- ========== TABELAS ==========

create table public.pedidos (
    id uuid primary key default gen_random_uuid(),
    loja_id uuid not null references public.lojas (id) on delete cascade,
    numero int not null,
    -- token aleatório do link de acompanhamento (122 bits); não dá para adivinhar
    codigo text not null unique default replace(gen_random_uuid()::text, '-', ''),
    status text not null default 'em_analise',
    tipo text not null,
    cliente_nome text not null,
    cliente_telefone text not null,
    endereco text,
    bairro text,
    pagamento text not null,
    troco_para_centavos int,
    observacao text,
    subtotal_centavos int not null,
    taxa_entrega_centavos int not null default 0,
    desconto_centavos int not null default 0,
    total_centavos int not null,
    created_at timestamptz not null default now(),
    em_preparo_em timestamptz,
    pronto_em timestamptz,
    saiu_entrega_em timestamptz,
    concluido_em timestamptz,
    cancelado_em timestamptz,
    constraint pedidos_numero_por_loja unique (loja_id, numero),
    constraint pedidos_status_valido check (
        status in ('em_analise', 'em_preparo', 'pronto', 'saiu_entrega', 'concluido', 'cancelado')
    ),
    constraint pedidos_tipo_valido check (tipo in ('entrega', 'retirada')),
    constraint pedidos_pagamento_valido check (pagamento in ('dinheiro', 'pix', 'cartao')),
    constraint pedidos_nome_valido check (char_length(cliente_nome) between 2 and 80),
    constraint pedidos_telefone_valido check (cliente_telefone ~ '^[0-9]{10,11}$'),
    constraint pedidos_entrega_com_endereco check (
        tipo = 'retirada' or (nullif(btrim(endereco), '') is not null and nullif(btrim(bairro), '') is not null)
    ),
    constraint pedidos_troco_so_no_dinheiro check (
        troco_para_centavos is null or (pagamento = 'dinheiro' and troco_para_centavos > 0)
    ),
    constraint pedidos_observacao_tamanho check (observacao is null or char_length(observacao) <= 300),
    constraint pedidos_valores_validos check (
        subtotal_centavos >= 0 and taxa_entrega_centavos >= 0 and desconto_centavos >= 0 and total_centavos >= 0
    )
);

create index pedidos_loja_criado_idx on public.pedidos (loja_id, created_at desc);

-- Cópia do produto no momento do pedido: editar ou apagar o produto depois não muda pedido antigo.
create table public.pedido_itens (
    id uuid primary key default gen_random_uuid(),
    pedido_id uuid not null references public.pedidos (id) on delete cascade,
    produto_id uuid references public.produtos (id) on delete set null,
    nome text not null,
    preco_centavos int not null check (preco_centavos >= 0),
    quantidade int not null check (quantidade between 1 and 99),
    subtotal_centavos int not null check (subtotal_centavos >= 0)
);

create index pedido_itens_pedido_id_idx on public.pedido_itens (pedido_id);

-- ========== RLS ==========
-- Sem policy de insert/delete: o pedido só nasce por criar_pedido. Anon não lê nada direto.

alter table public.pedidos enable row level security;
alter table public.pedido_itens enable row level security;

revoke all on public.pedidos, public.pedido_itens from anon;

create policy "pedidos_select_dono" on public.pedidos
    for select using (
        exists (select 1 from public.lojas l where l.id = loja_id and l.owner_id = auth.uid())
    );

create policy "pedidos_update_dono" on public.pedidos
    for update using (
        exists (select 1 from public.lojas l where l.id = loja_id and l.owner_id = auth.uid())
    ) with check (
        exists (select 1 from public.lojas l where l.id = loja_id and l.owner_id = auth.uid())
    );

create policy "pedido_itens_select_dono" on public.pedido_itens
    for select using (
        exists (
            select 1 from public.pedidos pd
            join public.lojas l on l.id = pd.loja_id
            where pd.id = pedido_id and l.owner_id = auth.uid()
        )
    );

-- O dono só pode mexer na etapa; valores, cliente e itens nunca mudam depois de gravados.
revoke update on public.pedidos from authenticated;
grant update (status) on public.pedidos to authenticated;

-- ========== TRANSIÇÕES DE ETAPA ==========

create or replace function public.transicao_de_pedido_valida(p_de text, p_para text)
returns boolean
language sql
immutable
set search_path = public
as $$
    select (p_de, p_para) in (
        ('em_analise', 'em_preparo'), ('em_analise', 'cancelado'),
        ('em_preparo', 'pronto'), ('em_preparo', 'cancelado'),
        ('pronto', 'saiu_entrega'), ('pronto', 'concluido'), ('pronto', 'cancelado'),
        ('saiu_entrega', 'concluido'), ('saiu_entrega', 'cancelado')
    )
$$;

-- Vale também para UPDATE direto (RLS do dono), não só para mudar_status_pedido.
create or replace function public.pedidos_antes_de_mudar_status()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if not public.transicao_de_pedido_valida(old.status, new.status) then
        raise exception 'transicao_invalida' using errcode = 'P0001';
    end if;

    case new.status
        when 'em_preparo' then new.em_preparo_em := now();
        when 'pronto' then new.pronto_em := now();
        when 'saiu_entrega' then new.saiu_entrega_em := now();
        when 'concluido' then new.concluido_em := now();
        when 'cancelado' then new.cancelado_em := now();
    end case;
    return new;
end $$;

create trigger pedidos_status_antes_de_atualizar
    before update of status on public.pedidos
    for each row
    when (old.status is distinct from new.status)
    execute function public.pedidos_antes_de_mudar_status();

-- SECURITY INVOKER: a RLS do dono continua valendo; pedido de outra loja aparece como inexistente.
create or replace function public.mudar_status_pedido(p_pedido uuid, p_status text)
returns text
language plpgsql
security invoker
set search_path = public
as $$
begin
    update public.pedidos set status = p_status where id = p_pedido;
    if not found then
        raise exception 'pedido_nao_encontrado' using errcode = 'P0001';
    end if;
    return p_status;
end $$;

revoke all on function public.mudar_status_pedido(uuid, text) from public;
grant execute on function public.mudar_status_pedido(uuid, text) to authenticated;

-- ========== CRIAR PEDIDO ==========
-- Payload: { slug, tipo, cliente_nome, cliente_telefone, endereco, bairro, pagamento,
--            troco_para_centavos, observacao, itens: [{ produto_id, qtd }] }
-- Nenhum preço, taxa ou total vem do navegador: tudo é recalculado aqui a partir do banco.
-- Erros esperados saem como exceção P0001 com uma chave curta (ex.: 'produto_indisponivel').

create or replace function public.criar_pedido(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_loja public.lojas%rowtype;
    v_tipo text := p->>'tipo';
    v_pagamento text := p->>'pagamento';
    v_nome text := btrim(regexp_replace(coalesce(p->>'cliente_nome', ''), '\s+', ' ', 'g'));
    v_telefone text := regexp_replace(coalesce(p->>'cliente_telefone', ''), '\D', '', 'g');
    v_endereco text := nullif(btrim(p->>'endereco'), '');
    v_bairro text := nullif(btrim(p->>'bairro'), '');
    v_observacao text := nullif(btrim(p->>'observacao'), '');
    v_troco int;
    v_item jsonb;
    v_qtd_ok boolean;
    v_itens jsonb;
    v_linhas int;
    v_validas int;
    v_maior_qtd int;
    v_subtotal int;
    v_taxa int := 0;
    v_desconto int := 0;
    v_total int;
    v_numero int;
    v_pedido public.pedidos%rowtype;
begin
    select * into v_loja from public.lojas where slug = p->>'slug' and ativo = true;
    if not found then
        raise exception 'loja_inativa' using errcode = 'P0001';
    end if;

    if v_tipo is null or v_tipo not in ('entrega', 'retirada') then
        raise exception 'tipo_invalido' using errcode = 'P0001';
    end if;
    if v_pagamento is null or v_pagamento not in ('dinheiro', 'pix', 'cartao') then
        raise exception 'pagamento_invalido' using errcode = 'P0001';
    end if;
    if char_length(v_nome) < 2 or char_length(v_nome) > 80 then
        raise exception 'nome_invalido' using errcode = 'P0001';
    end if;
    if v_telefone !~ '^[0-9]{10,11}$' then
        raise exception 'telefone_invalido' using errcode = 'P0001';
    end if;
    if v_tipo = 'entrega' and (v_endereco is null or v_bairro is null) then
        raise exception 'endereco_obrigatorio' using errcode = 'P0001';
    end if;
    if v_tipo = 'retirada' then
        v_endereco := null;
        v_bairro := null;
    end if;
    if char_length(coalesce(v_observacao, '')) > 300 then
        raise exception 'observacao_longa' using errcode = 'P0001';
    end if;

    -- itens: lista não vazia, cada um com produto_id (uuid) e qtd inteira de 1 a 99
    if jsonb_typeof(p->'itens') is distinct from 'array' or jsonb_array_length(p->'itens') = 0 then
        raise exception 'pedido_vazio' using errcode = 'P0001';
    end if;
    if jsonb_array_length(p->'itens') > 50 then
        raise exception 'quantidade_invalida' using errcode = 'P0001';
    end if;
    for v_item in select * from jsonb_array_elements(p->'itens') loop
        if coalesce(v_item->>'produto_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            raise exception 'produto_indisponivel' using errcode = 'P0001';
        end if;
        -- número JSON inteiro de 1 a 99 (texto como "2" não vale); o case garante que o cast só roda com dígitos.
        -- Numa atribuição porque o PL/pgSQL termina a condição de um `if` no primeiro `then`, inclusive o do case.
        v_qtd_ok := jsonb_typeof(v_item->'qtd') = 'number'
                    and case
                            when (v_item->>'qtd') ~ '^[0-9]{1,3}$' then (v_item->>'qtd')::int between 1 and 99
                            else false
                        end;
        if not coalesce(v_qtd_ok, false) then
            raise exception 'quantidade_invalida' using errcode = 'P0001';
        end if;
    end loop;

    -- itens repetidos viram uma linha só; preço e nome vêm sempre do banco.
    -- Um produto inativo, inexistente ou de outra loja não casa no join e fica com id nulo.
    select
        coalesce(jsonb_agg(jsonb_build_object(
            'produto_id', pr.id,
            'nome', pr.nome,
            'preco_centavos', pr.preco_centavos,
            'quantidade', i.qtd
        )), '[]'::jsonb),
        count(*),
        count(pr.id),
        max(i.qtd),
        sum(pr.preco_centavos * i.qtd)::int
      into v_itens, v_linhas, v_validas, v_maior_qtd, v_subtotal
      from (
          select (e->>'produto_id')::uuid as pid, sum((e->>'qtd')::int)::int as qtd
            from jsonb_array_elements(p->'itens') e
           group by 1
      ) i
      left join public.produtos pr
             on pr.id = i.pid and pr.loja_id = v_loja.id and pr.ativo = true;

    if v_linhas <> v_validas then
        raise exception 'produto_indisponivel' using errcode = 'P0001';
    end if;
    if v_maior_qtd > 99 then
        raise exception 'quantidade_invalida' using errcode = 'P0001';
    end if;

    v_total := v_subtotal + v_taxa - v_desconto;

    if v_pagamento = 'dinheiro' and p->>'troco_para_centavos' is not null then
        if p->>'troco_para_centavos' !~ '^[0-9]{1,8}$' then
            raise exception 'troco_invalido' using errcode = 'P0001';
        end if;
        v_troco := (p->>'troco_para_centavos')::int;
        if v_troco < v_total then
            raise exception 'troco_invalido' using errcode = 'P0001';
        end if;
    end if;

    -- a linha da loja fica travada até o fim da transação: sem número repetido em pedidos simultâneos
    update public.lojas
       set ultimo_numero_pedido = ultimo_numero_pedido + 1
     where id = v_loja.id
    returning ultimo_numero_pedido into v_numero;

    insert into public.pedidos (
        loja_id, numero, tipo, cliente_nome, cliente_telefone, endereco, bairro,
        pagamento, troco_para_centavos, observacao,
        subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos
    ) values (
        v_loja.id, v_numero, v_tipo, v_nome, v_telefone, v_endereco, v_bairro,
        v_pagamento, v_troco, v_observacao,
        v_subtotal, v_taxa, v_desconto, v_total
    ) returning * into v_pedido;

    insert into public.pedido_itens (pedido_id, produto_id, nome, preco_centavos, quantidade, subtotal_centavos)
    select v_pedido.id, x.produto_id, x.nome, x.preco_centavos, x.quantidade, x.preco_centavos * x.quantidade
      from jsonb_to_recordset(v_itens) as x(produto_id uuid, nome text, preco_centavos int, quantidade int);

    return jsonb_build_object(
        'numero', v_pedido.numero,
        'codigo', v_pedido.codigo,
        'subtotal_centavos', v_pedido.subtotal_centavos,
        'taxa_entrega_centavos', v_pedido.taxa_entrega_centavos,
        'total_centavos', v_pedido.total_centavos,
        'whatsapp', v_loja.whatsapp
    );
end $$;

revoke all on function public.criar_pedido(jsonb) from public;
grant execute on function public.criar_pedido(jsonb) to anon, authenticated;

-- ========== CONSULTA PÚBLICA ==========
-- O cliente final só enxerga o pedido que tem o código. Sem telefone nem endereço na resposta.

create or replace function public.pedido_publico(p_codigo text)
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
    select jsonb_build_object(
        'numero', pd.numero,
        'status', pd.status,
        'tipo', pd.tipo,
        'pagamento', pd.pagamento,
        'subtotal_centavos', pd.subtotal_centavos,
        'taxa_entrega_centavos', pd.taxa_entrega_centavos,
        'desconto_centavos', pd.desconto_centavos,
        'total_centavos', pd.total_centavos,
        'created_at', pd.created_at,
        'em_preparo_em', pd.em_preparo_em,
        'pronto_em', pd.pronto_em,
        'saiu_entrega_em', pd.saiu_entrega_em,
        'concluido_em', pd.concluido_em,
        'cancelado_em', pd.cancelado_em,
        'loja', jsonb_build_object('nome', l.nome, 'slug', l.slug),
        'itens', coalesce((
            select jsonb_agg(
                jsonb_build_object('nome', i.nome, 'preco_centavos', i.preco_centavos, 'quantidade', i.quantidade)
                order by i.nome
            )
            from public.pedido_itens i where i.pedido_id = pd.id
        ), '[]'::jsonb)
    )
    from public.pedidos pd
    join public.lojas l on l.id = pd.loja_id
    where pd.codigo = p_codigo
$$;

revoke all on function public.pedido_publico(text) from public;
grant execute on function public.pedido_publico(text) to anon, authenticated;
