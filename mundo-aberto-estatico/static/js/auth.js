// ---------- FUNÇÕES ----------
function obterProximoDestino() {
    const raw = new URLSearchParams(window.location.search).get('next');
    if (!raw) return new URL('index.html', window.location.href).href;
    try {
        const target = new URL(raw, window.location.href);
        if (target.origin !== window.location.origin || /\/(login|cadastro)\.html$/i.test(target.pathname)) {
            return new URL('index.html', window.location.href).href;
        }
        return target.href;
    } catch {
        return new URL('index.html', window.location.href).href;
    }
}

function obterURLDeRetornoComCallback() {
    const callback = new URL('index.html', window.location.href);
    const target = obterProximoDestino();
    if (target !== callback.href) callback.searchParams.set('next', target);
    return callback.href;
}

function propagarDestinoDeConta() {
    const next = new URLSearchParams(window.location.search).get('next');
    if (!next) return;
    document.querySelectorAll('a[href="login.html"], a[href="cadastro.html"]').forEach(link => {
        const page = link.getAttribute('href');
        link.href = `${page}?next=${encodeURIComponent(next)}`;
    });
}

propagarDestinoDeConta();

async function cadastrarUsuario(nome, email, senha) {
    const { data, error } = await supabaseClient.auth.signUp({
        email: email,
        password: senha,
        options: {
            emailRedirectTo: obterURLDeRetornoComCallback(),
            data: {
                nome: nome,
                full_name: nome,
                display_name: nome
            }
        }
    });

    if (error) throw error;
    return data;
}

async function entrarUsuario(email, senha) {
    const { data, error } = await supabaseClient.auth.signInWithPassword({
        email: email,
        password: senha
    });

    if (error) throw error;

    return data;
}

async function entrarComGoogle() {
    const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: {
            redirectTo: obterURLDeRetornoComCallback()
        }
    });

    if (error) throw error;
}

async function sairDaConta() {
    await supabaseClient.auth.signOut();
    window.location.href = 'login.html';
}

function abrirDialogDesativacao() {
    const dialog = document.createElement('dialog');
    dialog.className = 'account-deactivate-dialog';
    dialog.innerHTML = '<form class="account-deactivate-card"><button class="account-dialog-close" type="button" aria-label="Fechar">×</button><p class="eyebrow dark">CONTA</p><h2>Desativar sua conta?</h2><p>Essa ação é permanente: encerra o acesso e remove a conta de autenticação. Seus favoritos e planos de viagem também serão apagados. Para confirmar, digite <strong>DESATIVAR</strong>.</p><label>Confirmação<input name="confirmation" autocomplete="off" required></label><p class="account-deactivate-message" aria-live="polite"></p><div class="account-deactivate-actions"><button class="btn-outline" type="button" data-keep-account>Manter conta</button><button class="btn-dark" type="submit" disabled>Desativar conta</button></div><small>A operação depende da função segura de desativação publicada no projeto Supabase.</small></form></dialog>';
    document.body.append(dialog);
    dialog.showModal();
    const input = dialog.querySelector('[name="confirmation"]');
    const submit = dialog.querySelector('[type="submit"]');
    const updateButton = () => { submit.disabled = input.value.trim() !== 'DESATIVAR'; };
    input.addEventListener('input', updateButton);
    dialog.querySelector('[data-keep-account]').addEventListener('click', () => dialog.close());
    dialog.querySelector('.account-dialog-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.querySelector('form').addEventListener('submit', async event => {
        event.preventDefault();
        if (input.value.trim() !== 'DESATIVAR') return;
        submit.disabled = true;
        dialog.querySelector('.account-deactivate-message').textContent = 'Encerrando a conta...';
        try {
            const { data: { user }, error: sessionError } = await supabaseClient.auth.getUser();
            if (sessionError || !user) throw new Error('Entre novamente antes de continuar.');
            const { error } = await supabaseClient.functions.invoke('deactivate-account', { body: { confirm: 'DESATIVAR' } });
            if (error) throw error;
            try {
                const plans = JSON.parse(localStorage.getItem('mundoAberto.pacotesSalvos') || '[]');
                localStorage.setItem('mundoAberto.pacotesSalvos', JSON.stringify(Array.isArray(plans) ? plans.filter(plan => plan.accountId !== user.id) : []));
            } catch { /* A conta foi encerrada; armazenamento local indisponível não desfaz isso. */ }
            try { await supabaseClient.auth.signOut({ scope: 'global' }); } catch { /* Conta já encerrada no servidor. */ }
            window.location.href = 'login.html?conta=desativada';
        } catch (error) {
            dialog.querySelector('.account-deactivate-message').textContent = error.message || 'Não foi possível desativar agora. Confira se a função está publicada no Supabase.';
            submit.disabled = false;
        }
    });
}

// Use em páginas que exigem login (ex.: roteiro.html, favoritos.html)
async function exigirLogin() {
    const { data } = await supabaseClient.auth.getSession();
    if (!data.session) {
        window.location.href = 'login.html';
    }
    return data.session;
}

// ---------- CADASTRO ----------
const registerForm = document.getElementById('register-form');

if (registerForm) {
    registerForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        const name = document.getElementById('name').value.trim();
        const email = document.getElementById('email').value.trim();
        const password = document.getElementById('password').value;
        const confirmPassword = document.getElementById('confirm-password').value;

        const message = document.getElementById('register-message');
        const button = registerForm.querySelector('button[type="submit"]');

        if (password !== confirmPassword) {
            message.textContent = 'As senhas não coincidem.';
            return;
        }

        button.disabled = true;
        message.textContent = 'Criando sua conta...';

        try {
            const data = await cadastrarUsuario(name, email, password);

            // Com confirmação de e-mail ligada, não vem sessão ainda
            if (!data.session) {
                message.textContent = 'Conta criada! Confirme seu e-mail para entrar.';
                return;
            }

            message.textContent = 'Conta criada com sucesso! Redirecionando...';
            setTimeout(() => {
                window.location.href = obterProximoDestino();
            }, 1200);

        } catch (error) {
            message.textContent = error.message || 'Erro ao criar conta.';
        } finally {
            button.disabled = false;
        }
    });
}

// ---------- LOGIN ----------
const loginForm = document.getElementById('login-form');

if (loginForm && new URLSearchParams(window.location.search).get('conta') === 'desativada') {
    document.getElementById('login-message').textContent = 'A conta foi encerrada. Você já pode fechar esta página.';
}

if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        const email = document.getElementById('email').value.trim();
        const password = document.getElementById('password').value;

        const message = document.getElementById('login-message');
        const button = loginForm.querySelector('button[type="submit"]');

        button.disabled = true;
        message.textContent = 'Entrando...';

        try {
            await entrarUsuario(email, password);
            window.location.href = obterProximoDestino();
        } catch (error) {
            message.textContent = 'E-mail ou senha incorretos.';
        } finally {
            button.disabled = false;
        }
    });
}

// ---------- GOOGLE ----------
const googleBtn = document.getElementById('google-btn');

if (googleBtn) {
    googleBtn.addEventListener('click', async () => {
        try {
            await entrarComGoogle();
        } catch (error) {
            const message = document.getElementById('login-message')
                || document.getElementById('register-message');
            if (message) message.textContent = error.message || 'Erro ao entrar com Google.';
        }
    });
}

// ---------- SESSÃO / NAVBAR ----------


function atualizarNavbar(session) {
    const nav = document.querySelector('.navbar nav');
    if (!nav) return;

    // Usa o link "Entrar" que já existe; se não houver, cria um
    let link = nav.querySelector('a.nav-login, a[href="login.html"]');
    if (!link) {
        link = document.createElement('a');
        nav.appendChild(link);
    }
    link.classList.add('nav-login'); // garante que será achado de novo depois

    const registerLink = nav.querySelector('a.nav-register, a[href="cadastro.html"]');
    let deactivateLink = nav.querySelector('a.nav-deactivate');

    if (session) {
        link.textContent = 'Sair';
        link.href = '#';
        link.setAttribute('aria-label', 'Sair da conta');
        link.onclick = async (e) => {
            e.preventDefault();
            link.textContent = 'Saindo...';
            try {
                await sairDaConta();
            } catch {
                link.textContent = 'Sair';
            }
        };
        if (registerLink) registerLink.hidden = true;
        if (!deactivateLink) {
            deactivateLink = document.createElement('a');
            deactivateLink.className = 'nav-deactivate';
            link.insertAdjacentElement('afterend', deactivateLink);
        }
        deactivateLink.href = '#';
        deactivateLink.textContent = 'Desativar conta';
        deactivateLink.setAttribute('aria-label', 'Desativar sua conta');
        deactivateLink.onclick = event => { event.preventDefault(); abrirDialogDesativacao(); };
    } else {
        link.textContent = 'Entrar';
        link.href = 'login.html';
        link.onclick = null;
        link.setAttribute('aria-label', 'Entrar na conta');
        if (registerLink) registerLink.hidden = false;
        deactivateLink?.remove();
    }
}

async function verificarSessao() {
    try {
        const { data, error } = await supabaseClient.auth.getSession();
        if (error) throw error;
        atualizarNavbar(data.session);
        const next = new URLSearchParams(window.location.search).get('next');
        if (data.session && next) {
            const target = obterProximoDestino();
            if (target !== window.location.href) window.location.replace(target);
        }
        return data.session;
    } catch {
        atualizarNavbar(null);
        return null;
    }
}

// Busca os IDs dos pacotes favoritados pelo usuário
async function buscarFavoritos() {
    const { data: { user }, error: erroUsuario } =
        await supabaseClient.auth.getUser();

    if (erroUsuario) throw erroUsuario;
    if (!user) throw new Error("Usuário não autenticado.");

    const { data, error } = await supabaseClient
        .from("favoritos")
        .select("roteiro_id")
        .eq("user_id", user.id);

    if (error) throw error;

    return data.map(favorito => favorito.roteiro_id);
}


// Adiciona um pacote aos favoritos
async function adicionarFavorito(pacoteId) {
    const { data: { user }, error: erroUsuario } =
        await supabaseClient.auth.getUser();

    if (erroUsuario) throw erroUsuario;
    if (!user) throw new Error("Usuário não autenticado.");

    const { error } = await supabaseClient
        .from("favoritos")
        .upsert(
            {
                user_id: user.id,
                roteiro_id: String(pacoteId)
            },
            {
                onConflict: "user_id,roteiro_id",
                ignoreDuplicates: true
            }
        );

    if (error) throw error;
}


// Remove um pacote dos favoritos
async function removerFavorito(pacoteId) {
    const { data: { user }, error: erroUsuario } =
        await supabaseClient.auth.getUser();

    if (erroUsuario) throw erroUsuario;
    if (!user) throw new Error("Usuário não autenticado.");

    const { error } = await supabaseClient
        .from("favoritos")
        .delete()
        .eq("user_id", user.id)
        .eq("roteiro_id", String(pacoteId));

    if (error) throw error;
}

async function carregarPacotesFavoritos() {
    try {
        // Busca os IDs salvos no Supabase
        const idsFavoritos = await buscarFavoritos();

        // Carrega os pacotes do JSON
        const resposta = await fetch("static/json/pacotes.json");
        const dados = await resposta.json();

        // Mantém somente os pacotes favoritados
        const pacotesFavoritos = dados.pacotes.filter(pacote =>
            idsFavoritos.includes(`pacote:${pacote.destino}:${pacote.id}`)
        );

        return pacotesFavoritos;

    } catch (erro) {
        console.error("Erro ao carregar favoritos:", erro);
        return [];
    }
}
// ---------- PLANOS (rascunho, cronograma confirmado, pago e cancelado) ----------
const PLANO_RANK = { rascunho: 0, cronograma_confirmado: 1, pago_simulado: 2, cancelado: 3 };

function statusDoPlano(plan) {
    if (plan.cancellation) return 'cancelado';
    if (plan.demoPayment?.status === 'simulado') return 'pago_simulado';
    if (plan.scheduleConfirmed) return 'cronograma_confirmado';
    return 'rascunho';
}

// objeto "plan" do navegador -> linha da tabela planos_comprados
function planoParaLinha(plan, userId) {
    const pay = plan.demoPayment || null;
    const can = plan.cancellation || null;
    return {
        user_id: userId,
        plano_local_id: String(plan.id),
        status: statusDoPlano(plan),
        destino_slug: plan.destination,
        destino_nome: plan.destinationName,
        pacote_id: String(plan.packageId),
        pacote_nome: plan.packageName,
        pacote_imagem: plan.packageImage || null,
        pacote_duracao: plan.packageDuration || null,
        data_inicio: plan.startDate || null,
        horario_inicio_atividades: plan.activityStart || null,
        viajantes: Number(plan.travelers) || 1,
        extras: plan.extras ?? [],
        total: Number(plan.total) || 0,
        cronograma: plan.schedule ?? [],
        cronograma_confirmado: Boolean(plan.scheduleConfirmed),
        cronograma_confirmado_em: plan.scheduleConfirmedAt || null,
        pagamento_metodo: pay?.method || null,
        pagamento_rotulo: pay?.methodLabel || null,
        pagamento_parcelas: pay ? (Number(pay.installments) || 1) : null,
        pagamento_referencia: pay?.reference || null,
        pagamento_valor: pay ? (Number(pay.amount ?? plan.total) || 0) : null,
        pago_em: pay?.closedAt || null,
        cancelamento_motivo: can?.reason || null,
        cancelamento_referencia: can?.reference || null,
        cancelado_em: can?.cancelledAt || null
    };
}

// linha da tabela -> objeto "plan" que o main.js sabe desenhar (accountId = dono da linha)
function linhaParaPlano(row) {
    const plan = {
        id: row.plano_local_id,
        accountId: row.user_id,
        destination: row.destino_slug,
        destinationName: row.destino_nome,
        packageId: row.pacote_id,
        packageName: row.pacote_nome,
        packageImage: row.pacote_imagem,
        packageDuration: row.pacote_duracao,
        startDate: row.data_inicio,
        activityStart: row.horario_inicio_atividades,
        travelers: row.viajantes,
        extras: row.extras,
        total: Number(row.total),
        scheduleConfirmed: row.cronograma_confirmado,
        schedule: row.cronograma
    };
    if (row.cronograma_confirmado_em) plan.scheduleConfirmedAt = row.cronograma_confirmado_em;
    if (row.pagamento_referencia) {
        plan.demoPayment = {
            status: 'simulado',
            method: row.pagamento_metodo,
            methodLabel: row.pagamento_rotulo,
            installments: row.pagamento_parcelas,
            closedAt: row.pago_em,
            reference: row.pagamento_referencia,
            amount: Number(row.pagamento_valor)
        };
    }
    if (row.status === 'cancelado') {
        plan.cancellation = {
            status: 'cancelado_simulado',
            reason: row.cancelamento_motivo || '',
            cancelledAt: row.cancelado_em,
            reference: row.cancelamento_referencia
        };
    }
    return plan;
}

// Usuário da sessão atual (null = visitante). Usa a sessão local, sem ir à rede.
async function usuarioLogado() {
    const { data } = await supabaseClient.auth.getSession();
    return data.session?.user || null;
}

// Cria ou atualiza vários planos de uma vez (upsert por user_id + plano_local_id)
async function salvarPlanosComprados(plans) {
    const user = await usuarioLogado();
    if (!user) throw new Error("Usuário não autenticado.");
    if (!plans.length) return;

    const { error } = await supabaseClient
        .from("planos_comprados")
        .upsert(plans.map(plan => planoParaLinha(plan, user.id)), {
            onConflict: "user_id,plano_local_id"
        });

    if (error) throw error;
}

// Apaga planos da conta. ids = lista de ids locais; null = apaga todos
async function removerPlanosComprados(ids) {
    const user = await usuarioLogado();
    if (!user) throw new Error("Usuário não autenticado.");

    let consulta = supabaseClient.from("planos_comprados").delete().eq("user_id", user.id);
    if (Array.isArray(ids)) consulta = consulta.in("plano_local_id", ids.map(String));

    const { error } = await consulta;
    if (error) throw error;
}

// Busca os planos do usuário, do mais novo para o mais antigo
async function buscarPlanosComprados() {
    const user = await usuarioLogado();
    if (!user) throw new Error("Usuário não autenticado.");

    const { data, error } = await supabaseClient
        .from("planos_comprados")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

    if (error) throw error;
    return data.map(linhaParaPlano);
}

supabaseClient.auth.onAuthStateChange((_event, session) => atualizarNavbar(session));
verificarSessao();

// Buscar um destino do roteiro

async function buscarRoteiro() {
    const { data: { user }, error: erroUsuario } =
        await supabaseClient.auth.getUser();

    if (erroUsuario) throw erroUsuario;
    if (!user) throw new Error("Usuário não autenticado.");

    const { data, error } = await supabaseClient
        .from("roteiro_itens")
        .select("destino_slug, posicao, dia, horario, observacao")
        .eq("user_id", user.id)
        .order("posicao", { ascending: true });

    if (error) throw error;
    return data;
}

async function salvarItemRoteiro(item) {
    const { data: { user }, error: erroUsuario } =
        await supabaseClient.auth.getUser();

    if (erroUsuario) throw erroUsuario;
    if (!user) throw new Error("Usuário não autenticado.");

    const { error } = await supabaseClient
        .from("roteiro_itens")
        .upsert(
            {
                user_id: user.id,
                ...item
            },
            {
                onConflict: "user_id,destino_slug",
            }
        );

    if (error) throw error;
}

async function removerItemRoteiro(slug) {
    const { data: { user }, error: erroUsuario } =
        await supabaseClient.auth.getUser();

    if (erroUsuario) throw erroUsuario;
    if (!user) throw new Error("Usuário não autenticado.");

    const { error } = await supabaseClient
        .from("roteiro_itens")
        .delete()
        .eq("user_id", user.id)
        .eq("destino_slug", slug);

    if (error) throw error;
}
async function carregarItemRoteiro() {
    try {
        // Linhas do Supabase: { destino_slug, posicao, dia, horario, observacao }
        const itens = await buscarRoteiro();

        // Catálogo de destinos
        const resposta = await fetch("static/json/dados.json");
        if (!resposta.ok) throw new Error(`Falha ao carregar dados.json (${resposta.status})`);
        const dados = await resposta.json();

        // Junta cada item salvo com o destino correspondente, mantendo a ordem
        return itens
            .map(item => {
                const destino = dados.destinos.find(d => d.slug === item.destino_slug);
                return destino ? { ...destino, ...item } : null;
            })
            .filter(Boolean);
    } catch (erro) {
        console.error("Erro ao carregar o roteiro:", erro);
        return [];
    }
}