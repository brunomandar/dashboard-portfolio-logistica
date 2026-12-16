/* Meta no financeiro da Home e dos projetos: true = mostra | false = mostra "-" */
window.DASHBOARD_SHOW_META = true;

(() => {
  'use strict';

  const ROADMAP_TODAY = new Date();
  const EXEC_MONTHS = Array.from({ length: 49 }, (_, index) => {
    const date = new Date(ROADMAP_TODAY.getFullYear(), ROADMAP_TODAY.getMonth() - 24 + index, 1);
    return {
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
      label: ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'][date.getMonth()],
      year: String(date.getFullYear()).slice(-2)
    };
  });
  const PROJECT_MONTHS = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(2026, 5 + index, 1);
    return {
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
      label: ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'][date.getMonth()],
      year: String(date.getFullYear()).slice(-2)
    };
  });
  const MONTH_ORDER = { Jan:0, Fev:1, Mar:2, Abr:3, Mai:4, Jun:5, Jul:6, Ago:7, Set:8, Out:9, Nov:10, Dez:11 };
  const STATUS_COLORS = ['#530b03', '#bfbfbf', '#ffc000', '#df3232', '#ed7d31', '#7f7f7f'];
  const state = {
    projects: [],
    selectedId: null,
    scheduleMode: 'macro',
    loadMode: '',
    failedFiles: 0,
    updatedAt: null,
    refreshing: false
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const clean = value => String(value ?? '').trim();
  const n = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const idNumber = value => { const match = String(value ?? '').match(/(\d+)(?:\.(\d+))?/); return match ? Number(match[1]) + (match[2] ? Number(match[2]) / 1000 : 0) : 0; };
  const pct = (part, total) => total ? Math.round(part * 100 / total) : 0;
  const compact = (value, max = 160) => {
    const text = clean(value).replace(/\s+/g, ' ');
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  };
  const arrayOf = value => Array.isArray(value) ? value : (value == null ? [] : [value]);
  const first = (object, keys, fallback = '') => {
    for (const key of keys) {
      const value = object?.[key];
      if (value !== undefined && value !== null && clean(value)) return value;
    }
    return fallback;
  };

  function formatDate(iso) {
    const match = clean(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Não informado';
  }

  function shortDate(iso) {
    const match = clean(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return 'S/D';
    return `${match[3]} ${['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'][Number(match[2]) - 1]}`;
  }

  function monthYear(iso) {
    const match = clean(iso).match(/^(\d{4})-(\d{2})/);
    if (!match) return 'não informado';
    return `${['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'][Number(match[2]) - 1]}/${match[1].slice(-2)}`;
  }

  function moneyMM(value) {
    const amount = n(value);
    const absolute = Math.abs(amount);
    const formatted = absolute.toLocaleString('pt-BR', {
      minimumFractionDigits: absolute < 10 ? 2 : 1,
      maximumFractionDigits: 2
    });
    return `${amount < 0 ? '-' : ''}R$ ${formatted}M`;
  }

  // Cards: sempre 2 casas decimais e sufixo MM
  function cardMM(value) {
    const absolute = Math.abs(n(value));
    return `R$ ${absolute.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}MM`;
  }

  function savingField(project, field) {
    const saving = project?.saving;
    if (saving && typeof saving === 'object') return n(saving[field]);
    const aliases = {
      opex12M: ['savingOpex12M','savingOpex','saving_opex_12m'],
      capex12M: ['savingCapex12M','savingCapex','saving_capex_12m'],
      total12M: ['savingTotal12M','savingTotal','saving_total','saving12m'],
      total2026: ['saving2026','savingTotal2026','saving_total_2026']
    };
    return n(first(project, aliases[field] || []));
  }

  function savingLabel(project) {
    const amount = savingField(project, 'total12M');
    if (amount || clean(project.ganhoProjeto).toLocaleLowerCase('pt-BR') === 'quantitativo') return moneyMM(amount);
    return clean(project.ganhoProjeto) || 'Não informado';
  }

  function situationOf(project) {
    return clean(first(project, ['situacao','situação','andamento','health','saude'])) || 'Não informado';
  }

  function normalizedSituation(project) {
    return situationOf(project).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  }

  function isDone(project) {
    return /concluido|concluida|finalizado|finalizada/.test(normalizedSituation(project));
  }

  function isInactive(project) {
    return isDone(project) || /cancelado|cancelada|duplicado|duplicada/.test(normalizedSituation(project));
  }

  function isRisk(project) {
    const situation = normalizedSituation(project);
    const risk = clean(project.risco).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    return /em risco|critico|critica/.test(situation) || /alto|critico|critica/.test(risk);
  }

  function countsBy(list, getter) {
    return list.reduce((counts, item) => {
      const key = clean(getter(item)) || 'Não informado';
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {});
  }

  function topKey(counts) {
    return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))[0]?.[0] || 'Não informado';
  }

  function flattenProjects(values) {
    return values.flatMap(value => Array.isArray(value) ? value : [value]).filter(Boolean);
  }

  function loadFallbackScript(force = false) {
    if (!force && Array.isArray(window.PORTFOLIO_DATA) && window.PORTFOLIO_DATA.length) {
      return Promise.resolve(window.PORTFOLIO_DATA);
    }
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `json/projects.data.js${force ? `?v=${Date.now()}` : ''}`;
      script.onload = () => resolve(Array.isArray(window.PORTFOLIO_DATA) ? window.PORTFOLIO_DATA : []);
      script.onerror = () => reject(new Error('Não foi possível carregar json/projects.data.js.'));
      document.head.appendChild(script);
    });
  }

  async function loadProjectIndex() {
    if (location.protocol === 'file:') return;
    try {
      const response = await fetch(`json/projects.index.json?v=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`projects.index.json: HTTP ${response.status}`);
      const index = await response.json();
      const files = Array.isArray(index) ? index : index?.arquivos;
      if (Array.isArray(files) && files.length) window.PORTFOLIO_JSON_FILES = files.map(clean).filter(Boolean);
    } catch (error) {
      console.warn('Lista de projetos não relida; usando a lista já carregada.', error);
    }
  }

  async function loadProjects({ force = false } = {}) {
    if (force) await loadProjectIndex();
    const files = Array.isArray(window.PORTFOLIO_JSON_FILES) ? window.PORTFOLIO_JSON_FILES : [];
    state.failedFiles = 0;

    if (location.protocol !== 'file:' && files.length) {
      const suffix = force ? `?v=${Date.now()}` : '';
      const results = await Promise.allSettled(files.map(file =>
        fetch(`json/${encodeURIComponent(file)}${suffix}`, { cache: 'no-store' }).then(response => {
          if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
          return response.json();
        })
      ));
      const loaded = flattenProjects(results.filter(result => result.status === 'fulfilled').map(result => result.value));
      state.failedFiles = results.length - results.filter(result => result.status === 'fulfilled').length;
      if (loaded.length) {
        state.loadMode = 'JSON';
        try { window.PORTFOLIO_DATA = loaded; } catch (_) { /* integração opcional com scripts do HTML */ }
        return loaded;
      }
    }

    state.loadMode = 'contingência local';
    return flattenProjects(await loadFallbackScript(force));
  }

  function projectPolicy(project) {
    return typeof window.isDashboardProjectAllowed === 'function'
      ? window.isDashboardProjectAllowed(project)
      : true;
  }

  // De/para das gerências unificadas: o Excel continua com o nome antigo; o dashboard sempre mostra o nome completo
  const GERENCIA_DE_PARA = {
    cds: 'Armazenagem, Reversa e Reparo', cd: 'Armazenagem, Reversa e Reparo', reparo: 'Armazenagem, Reversa e Reparo', armazenagemreversaereparo: 'Armazenagem, Reversa e Reparo',
    transportes: 'Transporte, Comex, Int. Logística e Atendimento', transporte: 'Transporte, Comex, Int. Logística e Atendimento', intlogistica: 'Transporte, Comex, Int. Logística e Atendimento', inteligencialogistica: 'Transporte, Comex, Int. Logística e Atendimento', analytics: 'Transporte, Comex, Int. Logística e Atendimento', dessistemico: 'Transporte, Comex, Int. Logística e Atendimento', desenvolvimentosistemico: 'Transporte, Comex, Int. Logística e Atendimento', transportecomexinteligencialogisticaeatendimento: 'Transporte, Comex, Int. Logística e Atendimento'
  };
  window.GERENCIA_DE_PARA = GERENCIA_DE_PARA;
  function normalizeGerencia(value) {
    const key = clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return GERENCIA_DE_PARA[key] || value;
  }

  function prepareProjects(projects) {
    return flattenProjects(projects)
      .map(project => {
        if (!project || typeof project !== 'object') return project;
        // Marca (DGP)/(ICG) do título: vira campo marcaDgpIcg e sai do nome exibido
        const raw = String(project.projeto ?? '');
        const tag = raw.match(/\(\s*(DGP|ICG)\s*\)/i);
        const projeto = tag ? raw.replace(/\s*\(\s*(?:DGP|ICG)\s*\)\s*/gi, ' ').replace(/\s{2,}/g, ' ').trim() : project.projeto;
        return { ...project, projeto, marcaDgpIcg: clean(project.marcaDgpIcg).toUpperCase() || (tag ? tag[1].toUpperCase() : ''), area: normalizeGerencia(project.area) };
      })
      .filter(project => project && /^LOG-\d+(?:\.\d+)?$/i.test(clean(project.id)) && projectPolicy(project))
      .sort((a, b) => idNumber(a.id) - idNumber(b.id));
  }

  function syncPortfolioStatusOptions() {
    // Filtros da tabela do Portfólio: Gerência e Iniciativa vêm dos projetos do recorte; Stage, Agenda e Captura são fixos
    const fill = (selector, label, values) => {
      const select = $(selector);
      if (!select) return;
      const selected = select.value;
      select.innerHTML = `<option value="">${label}</option>` + values.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('');
      if (values.includes(selected)) select.value = selected;
    };
    const uniqueOf = getter => [...new Set(filteredProjects().map(getter).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    fill('#pfGerencia', 'Todas as gerências', uniqueOf(project => clean(project.area)));
    fill('#pfIniciativa', 'Todas as iniciativas', uniqueOf(project => clean(first(project, ['iniciativa','forum','fórum']))));
  }

  function syncAdditionalFilterOptions() {
    const definitions = [
      { selector: '#filterIniciativa', emptyLabel: 'Todas', getter: project => clean(first(project, ['iniciativa','forum','fórum'])) },
      { selector: '#filterPontoFocal', emptyLabel: 'Todos', getter: project => clean(first(project, ['pontoFocal','ponto_focal','ponto focal'])) },
      { selector: '#filterFocalAcomp', emptyLabel: 'Todos', getter: project => clean(first(project, ['pmo','focalAcompanhamento'])) },
      { selector: '#filterFrente', emptyLabel: 'Todas', getter: project => clean(first(project, ['frenteTransversal','frenteTransv','frente'])) }
    ];
    definitions.forEach(({ selector, emptyLabel, getter }) => {
      const select = $(selector);
      if (!select) return;
      const selected = select.value;
      const values = [...new Set(state.projects.map(getter).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      select.innerHTML = `<option value="">${emptyLabel}</option>` + values.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('');
      if (values.includes(selected)) select.value = selected;
    });
  }
  // Filtros com checkbox (seleção múltipla): valores marcados ficam em select.dataset.multi
  const MULTI_FILTER_IDS = ['filterAno', 'filterMes', 'filterGerencia', 'filterStatus', 'filterPrioridade', 'filterIniciativa', 'filterPontoFocal', 'filterFocalAcomp', 'filterRisco', 'filterFrente'];
  const enabledOptionValues = select => select ? [...select.options].filter(option => !option.disabled).map(option => option.value).filter(Boolean) : [];
  // Anos marcados (sempre ao menos 1; padrão 2026) e meses marcados (índices 0-11; vazio = todos)
  function selectedYears() {
    const select = document.getElementById('filterAno');
    const chosen = multiValues('filterAno').filter(value => enabledOptionValues(select).includes(value)).map(Number);
    return chosen.length ? chosen : [2026];
  }
  function selectedMonthIndexes() {
    const list = activeMultiValues('filterMes');
    return list.map(month => MONTH_ORDER[month]).filter(index => index !== undefined);
  }
  window.dashboardSelectedYears = selectedYears;
  window.dashboardSelectedMonths = selectedMonthIndexes;
  function multiValues(id) {
    try { return JSON.parse(document.getElementById(id)?.dataset.multi || '[]'); } catch (_) { return []; }
  }
  // Para filtrar: todos marcados = sem filtro (igual a "Todas"/"Todos")
  function activeMultiValues(id) {
    const select = document.getElementById(id);
    const options = enabledOptionValues(select);
    const chosen = multiValues(id).filter(value => options.includes(value));
    return chosen.length === options.length ? [] : chosen;
  }
  // Compatibilidade: com 1 item marcado envia o texto; com 0 ou vários envia '' (a filtragem real usa as listas)
  const singleOf = list => list.length === 1 ? list[0] : '';

  function currentFilters() {
    const gerenciaList = activeMultiValues('filterGerencia');
    const statusList = activeMultiValues('filterStatus');
    const iniciativaList = activeMultiValues('filterIniciativa');
    const pontoFocalList = activeMultiValues('filterPontoFocal');
    const focalAcompList = activeMultiValues('filterFocalAcomp');
    const prioridadeList = activeMultiValues('filterPrioridade');
    const riscoList = activeMultiValues('filterRisco');
    const frenteList = activeMultiValues('filterFrente');
    // Tipo de Agenda: seleção única (Todas / Estratégica / Geral)
    const agendaValue = $('#filterAgenda')?.value || '';
    const agendaList = agendaValue ? [agendaValue] : [];
    return {
      // Ano: 2026 marcado = sem filtro de projetos (comportamento anterior); só 2027 = filtra 2027
      ano: (() => { const years = activeMultiValues('filterAno'); return years.length === 1 && years[0] !== '2026' ? years[0] : ''; })(),
      anoList: selectedYears(),
      mesList: activeMultiValues('filterMes'),
      gerencia: singleOf(gerenciaList),
      status: singleOf(statusList),
      ganho: $('#filterGanho')?.value || '',
      tipo: $('#filterTipo')?.value || '',
      iniciativa: singleOf(iniciativaList),
      pontoFocal: singleOf(pontoFocalList),
      focalAcomp: singleOf(focalAcompList),
      gerenciaList, statusList, iniciativaList, pontoFocalList, focalAcompList, prioridadeList, agendaList, riscoList, frenteList
    };
  }

  // Filtros da tabela do Portfólio com checkbox (Stage, Gerência, Iniciativa)
  const PF_MULTI_IDS = ['pfStage', 'pfGerencia', 'pfIniciativa'];
  const pfValues = id => { const select = document.getElementById(id); const options = select ? [...select.options].map(o => o.value).filter(Boolean) : []; const chosen = multiValues(id).filter(v => options.includes(v)); return chosen.length === options.length ? [] : chosen; };
  function setupPortfolioMultiFilters() {
    PF_MULTI_IDS.forEach(id => {
      const select = document.getElementById(id);
      if (!select || select.dataset.multiReady) return;
      select.dataset.multiReady = '1';
      select.dataset.multi = '[]';
      select.style.display = 'none';
      const box = document.createElement('div');
      box.className = 'mf-box pf-multi';
      box.title = select.title || '';
      box.innerHTML = `<button type="button" class="mf-trigger"></button><div class="mf-menu"><div class="mf-acts"><button type="button" class="mf-act" data-act="all">Selecionar todos</button><button type="button" class="mf-act" data-act="none">Limpar</button></div><div class="mf-opts"></div></div>`;
      select.insertAdjacentElement('afterend', box);
      const trigger = box.querySelector('.mf-trigger');
      const opts = box.querySelector('.mf-opts');
      const values = () => [...select.options].map(o => o.value).filter(Boolean);
      const emptyLabel = () => select.options[0]?.textContent || 'Todos';
      const updateLabel = () => {
        const chosen = multiValues(id).filter(v => values().includes(v));
        trigger.textContent = !chosen.length || chosen.length === values().length ? emptyLabel() : chosen.length === 1 ? chosen[0] : `${chosen.length} selecionados`;
        trigger.title = chosen.length ? chosen.join(', ') : emptyLabel();
      };
      const save = list => { select.dataset.multi = JSON.stringify(list); updateLabel(); renderTable(); };
      const build = () => {
        const chosen = multiValues(id);
        opts.innerHTML = values().map(v => `<label class="mf-opt"><input type="checkbox" value="${esc(v)}" ${chosen.includes(v) ? 'checked' : ''}><span>${esc(v)}</span></label>`).join('') || '<div class="mf-empty">Sem opções</div>';
        opts.querySelectorAll('input').forEach(input => input.addEventListener('change', () => save([...opts.querySelectorAll('input:checked')].map(i => i.value))));
      };
      trigger.addEventListener('click', event => { event.stopPropagation(); const open = box.classList.contains('open'); document.querySelectorAll('.mf-box.open').forEach(i => i.classList.remove('open')); if (!open) { build(); box.classList.add('open'); } });
      box.querySelector('.mf-menu').addEventListener('click', event => event.stopPropagation());
      box.querySelector('[data-act="all"]').addEventListener('click', () => { save(values()); build(); });
      box.querySelector('[data-act="none"]').addEventListener('click', () => { save([]); build(); });
      new MutationObserver(updateLabel).observe(select, { childList: true });
      updateLabel();
    });
    document.addEventListener('click', () => document.querySelectorAll('.pf-multi.open').forEach(i => i.classList.remove('open')));
  }
  function setupMultiFilters() {
    MULTI_FILTER_IDS.forEach(id => {
      const select = document.getElementById(id);
      if (!select || select.dataset.multiReady) return;
      select.dataset.multiReady = '1';
      select.dataset.multi = select.dataset.multi || '[]';
      select.style.display = 'none';
      const box = document.createElement('div');
      box.className = 'mf-box';
      box.innerHTML = `<button type="button" class="mf-trigger"></button><div class="mf-menu"><div class="mf-acts"><button type="button" class="mf-act" data-act="all">Selecionar todos</button><button type="button" class="mf-act" data-act="none">Limpar</button></div><div class="mf-opts"></div></div>`;
      select.insertAdjacentElement('afterend', box);
      const trigger = box.querySelector('.mf-trigger');
      const opts = box.querySelector('.mf-opts');
      const optionValues = () => enabledOptionValues(select);
      const emptyLabel = () => select.options[0]?.textContent || 'Todos';
      const updateLabel = () => {
        const values = optionValues();
        const chosen = multiValues(id).filter(value => values.includes(value));
        const allLabel = select.dataset.multiRequired ? chosen.join(', ') : emptyLabel();
        trigger.textContent = !chosen.length ? emptyLabel() : chosen.length === values.length && values.length > 1 ? allLabel : chosen.length === 1 ? chosen[0] : `${chosen.length} selecionados`;
        trigger.title = chosen.length ? chosen.join(', ') : emptyLabel();
      };
      const save = list => { if (!list.length && select.dataset.multiRequired) list = [select.dataset.multiRequired]; select.dataset.multi = JSON.stringify(list); updateLabel(); if (typeof window.applyGlobalFilters === 'function') window.applyGlobalFilters(); };
      const buildOptions = () => {
        const chosen = multiValues(id);
        // Mantém a ordem original; opções desabilitadas aparecem bloqueadas
        opts.innerHTML = [...select.options].filter(option => option.index > 0 && (option.disabled || option.value)).map(option => option.disabled
          ? `<label class="mf-opt mf-disabled" title="Indisponível no momento"><input type="checkbox" disabled><span>${esc(option.textContent)}</span></label>`
          : `<label class="mf-opt"><input type="checkbox" value="${esc(option.value)}" ${chosen.includes(option.value) ? 'checked' : ''}><span>${esc(option.textContent)}</span></label>`).join('') || '<div class="mf-empty">Sem opções</div>';
        opts.querySelectorAll('input:not([disabled])').forEach(input => input.addEventListener('change', () => { save([...opts.querySelectorAll('input:checked')].map(item => item.value)); if (select.dataset.multiRequired) buildOptions(); }));
      };
      trigger.addEventListener('click', event => {
        event.stopPropagation();
        const open = box.classList.contains('open');
        document.querySelectorAll('.mf-box.open').forEach(item => item.classList.remove('open'));
        if (!open) { buildOptions(); box.classList.add('open'); }
      });
      box.querySelector('.mf-menu').addEventListener('click', event => event.stopPropagation());
      box.querySelector('[data-act="all"]').addEventListener('click', () => { save(optionValues()); buildOptions(); });
      box.querySelector('[data-act="none"]').addEventListener('click', () => { save([]); buildOptions(); });
      // Atualiza o rótulo quando as opções do select forem recarregadas
      new MutationObserver(updateLabel).observe(select, { childList: true });
      updateLabel();
    });
    if (!window.__mfCloseBound) {
      window.__mfCloseBound = true;
      document.addEventListener('click', () => document.querySelectorAll('.mf-box.open').forEach(item => item.classList.remove('open')));
    }
  }

  const projectInYear = (project, year) => {
    if (!year) return true;
    const y = Number(year);
    const start = Number(String(project.inicio || '').slice(0, 4)) || 0;
    const end = Number(String(project.termino || '').slice(0, 4)) || start;
    if (!start && !end) return false;
    return (start || end) <= y && y <= (end || start);
  };
  window.projectInYear = projectInYear;

  function filteredProjects() {
    const filters = currentFilters();
    return state.projects.filter(project =>
      projectInYear(project, filters.ano) &&
      (!filters.mesList.length || filters.anoList.some(year => filters.mesList.some(month => overlaps({ inicio: project.inicio, fim: project.termino }, `${year}-${String(MONTH_ORDER[month] + 1).padStart(2, '0')}`)))) &&
      (!filters.gerenciaList.length || filters.gerenciaList.includes(clean(project.area))) &&
      (!filters.statusList.length || filters.statusList.includes(clean(project.status))) &&
      (!filters.prioridadeList.length || filters.prioridadeList.includes(roadmapKey(project))) &&
      (!filters.frenteList.length || filters.frenteList.includes(clean(first(project, ['frenteTransversal','frenteTransv','frente'])))) &&
      (!filters.riscoList.length || filters.riscoList.map(v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()).includes(clean(project.risco).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())) &&
      (!filters.ganho || clean(project.ganhoProjeto) === filters.ganho) &&
      (!filters.tipo || arrayOf(project.tipos).map(clean).includes(filters.tipo)) &&
      (!filters.iniciativaList.length || filters.iniciativaList.includes(clean(first(project, ['iniciativa','forum','fórum'])))) &&
      (!filters.pontoFocalList.length || filters.pontoFocalList.includes(clean(first(project, ['pontoFocal','ponto_focal','ponto focal'])))) &&
      (!filters.focalAcompList.length || filters.focalAcompList.includes(clean(first(project, ['pmo','focalAcompanhamento'])))) &&
      (!filters.agendaList.length || filters.agendaList.map(v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()).includes(clean(project.tipoAgenda).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()))
    );
  }

  // Última atualização REAL dos dados: horário em que algum projeto mudou (gravado pelo gerar_jsons.py)
  function dataUpdatedAt(projects) {
    const times = arrayOf(projects).map(project => Date.parse(project?.fonte?.extraidoEm || '')).filter(Number.isFinite);
    return times.length ? new Date(Math.max(...times)) : new Date();
  }
  function renderHero(projects) {
    const topArea = topKey(countsBy(state.projects, project => project.area));
    const updateDate = state.updatedAt || new Date();
    const dateLabel = new Intl.DateTimeFormat('pt-BR').format(updateDate);
    const timeLabel = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(updateDate);
    const shortDateLabel = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }).format(updateDate);
    const meta = $('.hero-meta');
    if (meta) meta.innerHTML = `<div><b>2026–2027</b>Período do roadmap</div><div><b>${esc(dateLabel)}</b>Última atualização</div><div><b>${esc(topArea)}</b>Gerência predominante</div>`;
    const notice = $('.notice');
    if (notice) notice.style.display = 'none'; // barra "Dados integrados" removida
    const updated = $('.updated');
    if (updated) updated.textContent = `${state.projects.length} projeto(s) • ${shortDateLabel} • ${timeLabel}`;
    const sideFoot = $('.side-foot');
    if (sideFoot) sideFoot.innerHTML = `Dashboard integrado<br>${state.projects.length} projeto(s) disponível(is).`;
    renderNotifications();
  }

  // ===== Notificações (sino): projetos sem atualização no "Status do Projeto" há 8 dias ou mais =====
  // Leitura fica só em memória: ao dar F5 as notificações voltam como não lidas.
  // Um projeto sai da lista quando ganha uma nova data no "Status do Projeto" (menos de 8 dias).
  const NOTIF_DIAS = 10;
  const notifRead = new Set();
  let notifItems = [];
  function notifDaysSince(iso) {
    const match = clean(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const then = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((today - then) / 86400000);
  }
  function staleProjects() {
    return arrayOf(state.projects)
      .filter(project => !isInactive(project) && !['L4', 'L5'].includes(clean(project.status).toUpperCase()) && !/^(concluid|cancelad)/.test(clean(project.prioridade).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()))
      .map(project => {
        const last = projectTimeline(project)[0]?.data || '';
        const dias = notifDaysSince(last);
        return { id: clean(project.id), projeto: clean(project.projeto), focal: clean(first(project, ['pmo', 'focalAcompanhamento'])), last, dias };
      })
      .filter(item => item.dias !== null && item.dias >= NOTIF_DIAS)
      .sort((a, b) => b.dias - a.dias || idNumber(a.id) - idNumber(b.id));
  }
  const notifKey = item => `${item.id}|${item.last}`;
  function mountNotifBell() {
    const stack = $('.update-stack');
    if (!stack) return null;
    let bell = $('#btnNotificacoes');
    if (!bell) {
      bell = document.createElement('button');
      bell.type = 'button';
      bell.id = 'btnNotificacoes';
      bell.className = 'ntf-bell';
      bell.setAttribute('aria-haspopup', 'true');
      bell.setAttribute('aria-expanded', 'false');
      bell.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"/></svg><span class="ntf-badge" hidden></span>';
      bell.addEventListener('click', event => { event.stopPropagation(); toggleNotifPanel(); });
    }
    // Sempre imediatamente antes do bloco "Atualizar dados" (fica entre "Nova demanda" e o botão)
    const place = () => { if (bell.nextElementSibling !== stack) stack.parentNode.insertBefore(bell, stack); };
    place();
    if (!bell.dataset.ntfObserved) {
      bell.dataset.ntfObserved = '1';
      new MutationObserver(place).observe(stack.parentNode, { childList: true });
    }
    return bell;
  }
  function notifPanel() {
    let panel = $('#ntfPanel');
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = 'ntfPanel';
    panel.className = 'ntf-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notificações');
    panel.addEventListener('click', event => event.stopPropagation());
    document.body.appendChild(panel);
    document.addEventListener('click', () => closeNotifPanel());
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeNotifPanel(); });
    window.addEventListener('resize', positionNotifPanel);
    window.addEventListener('scroll', positionNotifPanel, true);
    return panel;
  }
  function positionNotifPanel() {
    const panel = $('#ntfPanel'), bell = $('#btnNotificacoes');
    if (!panel || !bell || !panel.classList.contains('show')) return;
    const rect = bell.getBoundingClientRect();
    const width = Math.min(380, window.innerWidth - 16);
    panel.style.width = `${width}px`;
    panel.style.top = `${Math.round(rect.bottom + 10)}px`;
    panel.style.left = `${Math.round(Math.max(8, Math.min(rect.right - width + 18, window.innerWidth - width - 8)))}px`;
  }
  function renderNotifPanel(unreadKeys) {
    const panel = notifPanel();
    const list = notifItems.length
      ? notifItems.map(item => `<div class="ntf-item${unreadKeys.has(notifKey(item)) ? ' unread' : ''}"><div class="ntf-icon">!</div><div class="ntf-text"><b>${esc(item.id)} · ${esc(item.projeto || 'Projeto sem nome')} · ${esc(item.focal || 'Focal não informado')}</b><small>Sem atualização há ${item.dias} dias</small></div>${unreadKeys.has(notifKey(item)) ? '<i class="ntf-dot"></i>' : ''}</div>`).join('')
      : '<div class="ntf-empty">Nenhum projeto sem atualização há 8 dias ou mais.</div>';
    panel.innerHTML = `<div class="ntf-head"><b>Notificações</b><small>Projetos sem atualização no Status do Projeto há ${NOTIF_DIAS} dias ou mais</small></div><div class="ntf-list">${list}</div>`;
  }
  function updateNotifBadge() {
    const bell = mountNotifBell();
    if (!bell) return;
    const unread = notifItems.filter(item => !notifRead.has(notifKey(item))).length;
    const badge = bell.querySelector('.ntf-badge');
    if (badge) { badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : String(unread); }
    bell.classList.toggle('has-unread', unread > 0);
    bell.title = unread ? `${unread} notificação(ões) não lida(s)` : 'Notificações';
    bell.setAttribute('aria-label', bell.title);
  }
  function openNotifPanel() {
    const panel = notifPanel();
    const unreadKeys = new Set(notifItems.map(notifKey).filter(key => !notifRead.has(key)));
    renderNotifPanel(unreadKeys);
    panel.classList.add('show');
    $('#btnNotificacoes')?.setAttribute('aria-expanded', 'true');
    positionNotifPanel();
    // Ao abrir, marca tudo como lido (o destaque só aparece nesta abertura)
    unreadKeys.forEach(key => notifRead.add(key));
    updateNotifBadge();
  }
  function closeNotifPanel() {
    const panel = $('#ntfPanel');
    if (!panel || !panel.classList.contains('show')) return;
    panel.classList.remove('show');
    $('#btnNotificacoes')?.setAttribute('aria-expanded', 'false');
  }
  function toggleNotifPanel() {
    if ($('#ntfPanel')?.classList.contains('show')) closeNotifPanel(); else openNotifPanel();
  }
  function renderNotifications() {
    notifItems = staleProjects();
    updateNotifBadge();
    const panel = $('#ntfPanel');
    if (panel && panel.classList.contains('show')) renderNotifPanel(new Set());
  }

  function renderKpis(projects) {
    const grid = $('.kpi-grid');
    if (!grid) return;
    const active = projects.filter(project => !isInactive(project));
    const priorityBlocksRisk = project => /^(cancelad|congelad|concluid)/.test(clean(project.prioridade).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
    const risk = active.filter(project => isRisk(project) && clean(project.status).toUpperCase() !== 'L5' && !priorityBlocksRisk(project));
    const done = projects.filter(isDone);
    // Saving potencial = Saving OPEX + Saving CAPEX (Base_Financ., mesmo cálculo da seção financeira)
    const savingBase = savingFromBase(projects, selectedYears());
    const savingOpex = savingBase.opex;
    const savingCapex = savingBase.capex;
    const saving = savingOpex + savingCapex;
    grid.innerHTML = `
      <article class="card kpi" style="--accent:#ed7d31"><div class="kpi-label">Projetos ativos</div><div class="kpi-value">${active.length}</div><div class="kpi-foot">${projects.length} projeto(s) no recorte</div></article>
      <article class="card kpi kpi-risk" style="--accent:#c00000" data-risk-list="${esc(JSON.stringify(risk.slice().sort((a, b) => idNumber(a.id) - idNumber(b.id)).map(project => `${project.id} · ${clean(project.projeto)}`)))}"><div class="kpi-label">Em risco</div><div class="kpi-value">${risk.length}</div><div class="kpi-foot"><span class="danger">${pct(risk.length, active.length)}%</span> da carteira ativa</div></article>
      <article class="card kpi" style="--accent:#530b03"><div class="kpi-label">Concluídos</div><div class="kpi-value">${done.length}</div><div class="kpi-foot"><span class="positive">${pct(done.length, projects.length)}%</span> da carteira</div></article>
      <article class="card kpi" style="--accent:#ffc000"><div class="kpi-label">Saving potencial</div><div class="kpi-value">${cardMM(saving)}</div><div class="kpi-foot">Opex ${cardMM(savingOpex)} · Capex ${cardMM(savingCapex)}</div></article>`;
  }

  function bindRiskTooltip() {
    if (window.__riskTooltipBound) return;
    window.__riskTooltipBound = true;
    let tip = null;
    const place = event => {
      if (!tip) return;
      const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
      let x = event.clientX + pad, y = event.clientY + pad;
      if (x + w > window.innerWidth - 8) x = event.clientX - w - pad;
      if (y + h > window.innerHeight - 8) y = event.clientY - h - pad;
      tip.style.left = `${Math.max(8, x)}px`;
      tip.style.top = `${Math.max(8, y)}px`;
    };
    document.addEventListener('mouseover', event => {
      const card = event.target.closest && event.target.closest('.kpi-risk[data-risk-list]');
      if (!card) return;
      let list = [];
      try { list = JSON.parse(card.dataset.riskList); } catch (error) { list = []; }
      if (!tip) { tip = document.createElement('div'); tip.className = 'roadmap-tooltip risk-tooltip'; document.body.appendChild(tip); }
      tip.innerHTML = `<b>Projetos em risco (${list.length})</b>${list.length ? `<ul style="margin:0;padding-left:16px;max-height:260px;overflow:hidden">${list.map(item => `<li style="margin:3px 0;font-weight:600">${esc(item)}</li>`).join('')}</ul>` : '<div style="color:#bfbfbf">Nenhum projeto em risco no recorte.</div>'}`;
      tip.classList.add('show');
      place(event);
    });
    document.addEventListener('mousemove', event => { if (tip && tip.classList.contains('show')) place(event); });
    document.addEventListener('mouseout', event => {
      const card = event.target.closest && event.target.closest('.kpi-risk[data-risk-list]');
      if (!card || (event.relatedTarget && card.contains(event.relatedTarget))) return;
      if (tip) tip.classList.remove('show');
    });
  }
  bindRiskTooltip();

  function bindListTooltip() {
    if (window.__listTooltipBound) return;
    window.__listTooltipBound = true;
    let tip = null;
    const hostOf = target => target && target.closest ? target.closest('[data-list-tip]') : null;
    const place = event => {
      if (!tip) return;
      const pad = 12, w = tip.offsetWidth, h = tip.offsetHeight;
      let x = event.clientX + pad, y = event.clientY + pad;
      if (x + w > window.innerWidth - 8) x = event.clientX - w - pad;
      if (y + h > window.innerHeight - 8) y = event.clientY - h - pad;
      tip.style.left = `${Math.max(8, x)}px`;
      tip.style.top = `${Math.max(8, y)}px`;
    };
    document.addEventListener('mouseover', event => {
      const host = hostOf(event.target);
      if (!host) return;
      let list = [];
      try { list = JSON.parse(host.getAttribute('data-list-tip')); } catch (error) { list = []; }
      const title = host.getAttribute('data-list-title') || 'Projetos';
      if (!tip) { tip = document.createElement('div'); tip.className = 'roadmap-tooltip list-tooltip'; document.body.appendChild(tip); }
      const shown = list.slice(0, 15);
      tip.innerHTML = `<b>${esc(title)} (${list.length})</b>${list.length ? `<ul>${shown.map(item => `<li>${esc(item)}</li>`).join('')}</ul>${list.length > shown.length ? `<div class="list-more">+ ${list.length - shown.length} projeto(s)</div>` : ''}` : '<div class="list-more">Nenhum projeto.</div>'}`;
      tip.classList.add('show');
      place(event);
    });
    document.addEventListener('mousemove', event => { if (tip && tip.classList.contains('show')) place(event); });
    document.addEventListener('mouseout', event => {
      const host = hostOf(event.target);
      if (!host || (event.relatedTarget && host.contains(event.relatedTarget))) return;
      if (tip) tip.classList.remove('show');
    });
  }
  bindListTooltip();

  function renderHealth(projects) {
    // Rosca pelo estágio (L) de TODOS os projetos do recorte
    const STAGE_GROUP = { L0: 'Ideia', L1: 'Planejado', L2: 'Planejado', L3: 'Em Execução', L4: 'Em Execução', L5: 'Concluído' };
    const GROUP_COLORS = { 'Ideia': '#bfbfbf', 'Planejado': '#ffc000', 'Em Execução': '#c00000', 'Concluído': '#530b03', 'Sem estágio': '#7f7f7f' };
    const groupOf = project => STAGE_GROUP[clean(project.status).toUpperCase()] || '';
    const staged = projects.filter(project => groupOf(project));
    const situationCounts = countsBy(staged, groupOf);
    const situations = ['Ideia','Planejado','Em Execução','Concluído'].filter(value => situationCounts[value]);
    const GROUP_LABELS = { 'Ideia': 'Ideia - L0', 'Planejado': 'Planejado - L1 e L2', 'Em Execução': 'Em Execução - L3 e L4', 'Concluído': 'Concluído - L5' };
    const labelOf = key => GROUP_LABELS[key] || key;
    const colorOf = key => GROUP_COLORS[key] || '#7f7f7f';
    const total = staged.length;
    const listAttr = (title, list) => `data-list-title="${esc(title)}" data-list-tip="${esc(JSON.stringify(list.slice().sort((a, b) => idNumber(a.id) - idNumber(b.id)).map(project => `${project.id} · ${clean(project.projeto)}`)))}"`;
    const groupAttr = key => listAttr(labelOf(key), staged.filter(project => groupOf(project) === key));
    let cursor = 0;
    const stops = [];
    situations.forEach((key, index) => {
      const start = total ? cursor * 100 / total : 0;
      cursor += situationCounts[key] || 0;
      const end = total ? cursor * 100 / total : 0;
      stops.push(`${colorOf(key)} ${start}% ${end}%`);
    });
    const donut = $('.donut');
    if (donut) {
      donut.dataset.total = total;
      donut.classList.add('donut-v2');
      donut.style.background = 'none';
      const radius = 78;
      const circumference = 2 * Math.PI * radius;
      const gap = situations.length > 1 ? 7 : 0;
      let offset = 0;
      const arcs = situations.map((key, index) => {
        const value = situationCounts[key] || 0;
        const length = total ? value * circumference / total : 0;
        const visible = Math.max(0.01, length - gap);
        const arc = `<circle class="donut-arc" ${groupAttr(key)} cx="100" cy="100" r="${radius}" fill="none" stroke="${colorOf(key)}" stroke-width="20" stroke-linecap="round" stroke-dasharray="${visible.toFixed(2)} ${circumference.toFixed(2)}" stroke-dashoffset="${(-offset - gap / 2).toFixed(2)}" transform="rotate(-90 100 100)"><title>${esc(key)}: ${value}</title></circle>`;
        offset += length;
        return arc;
      }).join('');
      donut.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true"><defs><filter id="donutShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#18212f" flood-opacity=".12"/></filter></defs><circle cx="100" cy="100" r="${radius}" fill="none" stroke="#eef1f5" stroke-width="20"/><g filter="url(#donutShadow)">${arcs}</g><circle cx="100" cy="100" r="58" fill="#fff"/><text x="100" y="99" text-anchor="middle" class="donut-total">${total}</text><text x="100" y="122" text-anchor="middle" class="donut-caption">PROJETOS</text></svg>`;
    }
    const legend = $('.legend');
    if (legend) legend.innerHTML = situations.map(key => `<div class="legend-item" ${groupAttr(key)}><i style="background:${colorOf(key)}"></i>${esc(labelOf(key))} <b>${situationCounts[key]}</b><em>${pct(situationCounts[key], total)}%</em></div>`).join('') || '<div>Sem projetos no recorte.</div>';

    const stageCounts = countsBy(projects, project => project.status);
    const stages = ['L0','L1','L2','L3','L4','L5'];
    const STAGE_NAMES = { L0: 'Ideia / Conceito', L1: 'Em Análise', L2: 'Planejamento', L3: 'Em Execução', L4: 'Implantação', L5: 'Concluído' };
    const max = Math.max(1, ...stages.map(stage => stageCounts[stage] || 0));
    const bars = $('.bars');
    if (bars) bars.innerHTML = stages.map(stage => {
      const value = stageCounts[stage] || 0;
      const height = value ? Math.max(10, value * 100 / max) : 3;
      const stageColor = colorOf(STAGE_GROUP[stage]); // mesma cor da etapa no gráfico de rosca
      // Degradê com brilho: topo mais claro (esbranquiçado) descendo para a cor da etapa
      const STAGE_GRADIENT = {
        '#bfbfbf': 'linear-gradient(180deg,#f2f2f2 0%,#d4d4d4 45%,#a6a6a6 100%)',
        '#ffc000': 'linear-gradient(180deg,#ffe58a 0%,#ffcb2e 45%,#f0a800 100%)',
        '#c00000': 'linear-gradient(180deg,#ff6b6b 0%,#df2626 45%,#a80000 100%)',
        '#530b03': 'linear-gradient(180deg,#a8382a 0%,#741a0e 45%,#3f0702 100%)'
      };
      const stageFill = STAGE_GRADIENT[stageColor] || stageColor;
      return `<div class="bar-group" ${listAttr(`${stage} · ${STAGE_NAMES[stage]}`, projects.filter(project => clean(project.status).toUpperCase() === stage))}><div class="vbar" style="--h:${height}%;background:${stageFill}!important;box-shadow:inset 0 2px 0 rgba(255,255,255,.45),0 6px 14px rgba(24,33,47,.12)" data-v="${value}"></div><span>${stage}<small class="stage-name">${STAGE_NAMES[stage]}</small></span></div>`;
    }).join('');
  }

  // Alterna o eixo do gráfico: 'gerencia' (padrão) ou 'focal' (Focal Acompanhamento)
  state.mfMode = state.mfMode || 'gerencia';
  // mode: 'focal' ou 'frente'; clicar de novo no modo ativo volta para 'gerencia'
  window.toggleManagerForum = (mode = 'focal') => {
    const host = $('#destaques .card');
    const body = host && host.querySelector('.mf-body');
    const next = state.mfMode === mode ? 'gerencia' : mode;
    if (!body) { state.mfMode = next; renderManagerForum(filteredProjects()); return; }
    body.classList.add('mf-leave');
    setTimeout(() => { state.mfMode = next; renderManagerForum(filteredProjects(), true); }, 220);
  };
  function renderManagerForum(projects, animate = false) {
    const host = $('#destaques .card');
    if (!host) return;
    const byFocal = state.mfMode === 'focal';
    const byFrente = state.mfMode === 'frente';
    const groupOf = project => byFrente ? clean(first(project, ['frenteTransversal','frenteTransv','frente'])) : byFocal ? clean(first(project, ['pmo','focalAcompanhamento'])) : clean(project.area);
    const valid = projects.filter(project => groupOf(project) && groupOf(project) !== 'Não informado');
    // Frente Transv.: séries por Gerência (Frente x Gerência); demais visões: séries por Fórum
    const forumOf = project => byFrente ? (clean(project.area) || 'Não informado') : (clean(first(project, ['iniciativa','forum','fórum'])) || 'Não informado');
    const forums = Object.entries(countsBy(valid, forumOf))
      .filter(([key]) => key !== 'Não informado')
      .sort((a, b) => b[1] - a[1])
      .map(([key]) => key); // todas as iniciativas do recorte (antes: só as 3 maiores)
    const isConsultoria = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'consultoria';
    const consultoria = Object.keys(countsBy(valid, forumOf)).find(isConsultoria);
    if (consultoria && !forums.includes(consultoria)) forums.push(consultoria);
    const isIcg = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'icg';
    const icg = Object.keys(countsBy(valid, forumOf)).find(isIcg);
    if (icg && !forums.includes(icg)) forums.push(icg);
    const isConsDgp = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '') === 'consultoriadgp';
    const consDgp = Object.keys(countsBy(valid, forumOf)).find(isConsDgp);
    if (consDgp && !forums.includes(consDgp)) forums.push(consDgp);
    const managers = Object.entries(countsBy(valid, groupOf))
      .sort((a, b) => b[1] - a[1])
      .map(([key]) => key);
    const baseColors = byFrente ? ['#530b03', '#c00000', '#df3232', '#ed7d31', '#ffc000', '#7f7f7f', '#bfbfbf', '#1f1f1f'] : ['#530b03', '#df3232', '#bfbfbf', '#ffc000', '#7f7f7f', '#1f1f1f'];
    const isDgp = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'dgp';
    let colorIndex = 0;
    const colors = forums.map(forum => byFrente ? baseColors[colorIndex++ % baseColors.length] : isConsultoria(forum) ? '#ed7d31' : isDgp(forum) ? '#a3a3a3' : isIcg(forum) ? '#ffc000' : isConsDgp(forum) ? '#7f7f7f' : baseColors[colorIndex++ % baseColors.length]);
    const listAttrMF = (title, list) => `data-list-title="${esc(title)}" data-list-tip="${esc(JSON.stringify(list.slice().sort((a, b) => idNumber(a.id) - idNumber(b.id)).map(project => `${project.id} · ${clean(project.projeto)}`)))}"`;
    const max = Math.max(1, ...managers.flatMap(manager => forums.map(forum => valid.filter(project => groupOf(project) === manager && forumOf(project) === forum).length)));
    const title = byFrente ? 'Demandas por Frente Transv. x Gerência' : byFocal ? 'Demandas por Focal Acomp. x Fórum' : 'Demandas por Gerência x Fórum';
    const unit = byFrente ? 'frente(s) transversal(is)' : byFocal ? 'focal(is) de acompanhamento' : 'gerência(s)';
    const focalLabel = byFocal ? '⇄ Ver por Gerência' : '⇄ Ver por Focal Acomp.';
    const frenteLabel = byFrente ? '⇄ Ver por Gerência' : '⇄ Ver por Frente Transv.';
    const sectionTitle = $('#destaques .section-head h2');
    if (sectionTitle) sectionTitle.textContent = title;
    host.innerHTML = `<div class="mf-title-row"><h3>${title}</h3><div class="mf-toggles"><button type="button" class="mf-toggle${byFocal ? ' active' : ''}" onclick="toggleManagerForum('focal')" title="Alternar entre Gerência e Focal Acompanhamento">${focalLabel}</button><button type="button" class="mf-toggle${byFrente ? ' active' : ''}" onclick="toggleManagerForum('frente')" title="Alternar entre Gerência e Frente Transversal">${frenteLabel}</button></div></div><div class="mf-body${animate ? ' mf-enter' : ''}"><div class="manager-total">Total: <b>${valid.length}</b> projeto(s) em <b>${managers.length}</b> ${unit}</div><div class="manager-scroll"><div class="manager-chart">${managers.map(manager => {
      const values = forums.map(forum => valid.filter(project => groupOf(project) === manager && forumOf(project) === forum).length);
      return `<div class="manager-group"><div class="manager-bars">${values.map((value, index) => value <= 0 ? '' : `<div ${listAttrMF(`${manager} · ${forums[index]}`, valid.filter(project => groupOf(project) === manager && forumOf(project) === forums[index]))} style="position:relative;height:${Math.max(10, value * 150 / max)}px;background:${colors[index]}">${value > 0 ? `<span style="position:absolute;left:50%;top:-24px;transform:translateX(-50%);z-index:5;display:block;font-size:12px;font-weight:800;color:#111827;line-height:1;white-space:nowrap;pointer-events:none">${value}</span>` : ''}</div>`).join('')}</div><span>${esc(manager)}</span><em class="manager-count">${valid.filter(project => groupOf(project) === manager).length} projeto(s)</em></div>`;
    }).join('')}</div></div><div class="manager-legend">${forums.map((forum, index) => `<div><span style="background:${colors[index]}"></span>${esc(forum)}</div>`).join('') || (byFrente ? '<div>Sem gerências disponíveis no recorte.</div>' : '<div>Sem fóruns disponíveis no recorte.</div>')}</div></div>`;
  }

  function monthRange(key) {
    const [year, month] = key.split('-').map(Number);
    return [new Date(year, month - 1, 1), new Date(year, month, 0, 23, 59, 59)];
  }

  function overlaps(item, monthKey) {
    if (!item.inicio && !item.fim) return false;
    const start = new Date(`${clean(item.inicio || item.fim).slice(0, 10)}T12:00:00`);
    const end = new Date(`${clean(item.fim || item.inicio).slice(0, 10)}T12:00:00`);
    const [monthStart, monthEnd] = monthRange(monthKey);
    return !Number.isNaN(start.valueOf()) && !Number.isNaN(end.valueOf()) && start <= monthEnd && end >= monthStart;
  }

  function priorityKey(value) {
    const key = String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    if (['P0','P1','P2'].includes(key)) return key;
    if (key.startsWith('CONGELAD')) return 'Congelado';
    if (key.startsWith('CANCELAD')) return 'Cancelado';
    return '';
  }

  // Roadmap: segue o campo Prioridade; L5 sem prioridade = Concluído
  const ROADMAP_RANK = { P0: 0, P1: 1, P2: 2, Congelado: 3, Cancelado: 4, 'Concluído': 5, '': 6 };
  function roadmapKey(item) {
    const prioridade = String(item?.prioridade ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    // Roadmap segue o campo Prioridade (P0, P1, P2, Congelado, Cancelado, Concluído)
    if (prioridade.startsWith('CONCLUID')) return 'Concluído';
    const key = priorityKey(item?.prioridade);
    if (key) return key;
    // Sem prioridade válida: L5 continua aparecendo como Concluído
    return String(item?.status ?? '').toUpperCase().trim() === 'L5' ? 'Concluído' : '';
  }

  const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, Congelado: 3, Cancelado: 4, '': 5 };
  const priorityRank = value => PRIORITY_RANK[priorityKey(value)];
  const byPriority = (a, b) => priorityRank(a.prioridade) - priorityRank(b.prioridade) || clean(a.inicio || '9999').localeCompare(clean(b.inicio || '9999')) || idNumber(a.id) - idNumber(b.id);
  const roadmapPrioritySelected = item => Boolean(roadmapKey(item)) && (!Array.isArray(window.roadmapPriorityFilter) || window.roadmapPriorityFilter.includes(roadmapKey(item)));

  function executiveMonthsHeader() {
    return `<div class="months"><div>Projeto e período</div>${EXEC_MONTHS.map(month => `<div class="month-label">${month.label}<span>${month.year}</span></div>`).join('')}</div>`;
  }

  function todayLayer() {
    const today = new Date();
    const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const index = EXEC_MONTHS.findIndex(month => month.key === key);
    if (index < 0) return '';
    const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const ratio = Math.max(0, Math.min(1, (today.getDate() - 1) / days));
    const label = new Intl.DateTimeFormat('pt-BR').format(today);
    return `<div class="today-layer" aria-hidden="true"><div></div>${EXEC_MONTHS.map((month, monthIndex) => `<div class="today-cell">${monthIndex === index ? `<i class="today-line" style="left:${(ratio * 100).toFixed(3)}%"><span>Hoje · ${label}</span></i>` : ''}</div>`).join('')}</div>`;
  }

  function executiveRoadmapRows(items) {
    return items.map(item => {
      const priority = roadmapKey(item);
      const end = item.fim || item.termino;
      const label = `<b>${esc(item.id || 'SEM LOG')} · ${esc(clean(item.projeto))}</b><small>${esc(monthYear(item.inicio))} → ${esc(monthYear(end))} · ${priority}</small><button class="road-open" type="button" data-project-id="${esc(item.id || '')}" onclick="event.stopPropagation();if(typeof openProject==='function')openProject(this.dataset.projectId)">Abrir visão</button>`;
      return `<div class="road-row priority-${priority.replace('/', '-').toLowerCase()}"><div class="road-name" ${typeof window.roadmapTipAttr === 'function' ? window.roadmapTipAttr(item) : `title="${esc(`${item.id || ''} ${item.projeto || ''}`)}"`}>${label}</div>${EXEC_MONTHS.map(month => overlaps({ inicio: item.inicio, fim: end }, month.key) ? `<div class="road-block" title="${priority}"></div>` : '<div class="road-cell"></div>').join('')}</div>`;
    }).join('');
  }

  function renderRoadmap(projects) {
    const card = $('#roadmap .roadmap-card');
    if (!card) return;
    const candidates = projects
      .filter(project => project.inicio || project.termino)
      .filter(roadmapPrioritySelected)
      .filter(project => typeof window.roadmapSearchMatch !== 'function' || window.roadmapSearchMatch(project))
      .map(project => ({ ...project, fim: project.termino }))
      .sort((a, b) => ROADMAP_RANK[roadmapKey(a)] - ROADMAP_RANK[roadmapKey(b)] || clean(a.inicio || '9999').localeCompare(clean(b.inicio || '9999')) || idNumber(a.id) - idNumber(b.id));
    const roadmapCount = document.getElementById('roadmapCount'); if (roadmapCount) roadmapCount.textContent = `${candidates.length} projeto(s)`;
    card.innerHTML = `<div class="roadmap-legend"><span><i class="legend-p0"></i>P0</span><span><i class="legend-p1"></i>P1</span><span><i class="legend-p2"></i>P2</span><span><i class="legend-congelado"></i>Congelado</span><span><i class="legend-cancelado"></i>Cancelado</span><span><i class="legend-concluido"></i>Concluído</span><span class="today-legend"><i></i>Data atual</span></div><div class="roadmap-scroll"><div class="roadmap-grid">${executiveMonthsHeader()}${executiveRoadmapRows(candidates) || '<div class="empty-state">Sem cronograma no recorte.</div>'}${todayLayer()}</div></div>`;
    if (typeof window.layoutRoadmapTimeline === 'function') window.layoutRoadmapTimeline(card);
  }

  // Projeto "só com Meta": em 2026 (linha Total) tem Budget, mas Realizado e Forecast zerados.
  // Fica fora dos cálculos agregados até ser preenchido no Excel.
  function isMetaOnly(project) {
    const totals = { Budget: 0, Fcst: 0, Real: 0 };
    arrayOf(project.financeiro).forEach(record => {
      if (Number(record?.ano) !== 2026 || clean(record?.tipoDespesa) !== 'Total' || !(record?.icg in totals)) return;
      totals[record.icg] += Math.abs(n(record.resultado));
    });
    return totals.Budget > 0 && totals.Real === 0 && totals.Fcst === 0;
  }

  function aggregateFinancial(projects) {
    const series = { Budget: Array(12).fill(0), Fcst: Array(12).fill(0), Real: Array(12).fill(0) };
    projects.filter(project => !isMetaOnly(project)).forEach(project => arrayOf(project.financeiro).forEach(record => {
      if (Number(record?.ano) !== 2026 || clean(record?.tipoDespesa) !== 'Total' || !(record?.icg in series)) return;
      const index = MONTH_ORDER[record.mes];
      const months = selectedMonthIndexes();
      if (index !== undefined && (!months.length || months.includes(index))) series[record.icg][index] += n(record.resultado);
    }));
    return series;
  }

  // Períodos do gráfico financeiro: 1 ano = 12 meses | 2 anos = 24 meses | 3+ anos = últimos 24 meses
  // Ano + meses = só os meses marcados de cada ano marcado
  function financePeriods() {
    const years = selectedYears().slice().sort((a, b) => a - b);
    const chosenMonths = selectedMonthIndexes().slice().sort((a, b) => a - b);
    const months = chosenMonths.length ? chosenMonths : Array.from({ length: 12 }, (_, index) => index);
    const list = years.flatMap(year => months.map(month => ({ year, month })));
    return list.length > 24 ? list.slice(-24) : list;
  }
  // 12 meses a partir do início da captura (mesma regra da tela individual do projeto)
  function capturePeriods(project) {
    const monthOf = value => { const m = clean(value).match(/^(\d{4})-(\d{2})/); return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : null; };
    const capture = monthOf(project.inicioCaptura);
    const end = monthOf(project.termino);
    const base = capture || (end ? new Date(end.getFullYear(), end.getMonth() + 1, 1) : new Date(new Date().getFullYear(), 0, 1));
    return Array.from({ length: 12 }, (_, index) => { const date = new Date(base.getFullYear(), base.getMonth() + index, 1); return { year: date.getFullYear(), month: date.getMonth() }; });
  }
  function aggregateFinancialPeriods(projects, periods) {
    const series = { Budget: periods.map(() => 0), Fcst: periods.map(() => 0), Real: periods.map(() => 0) };
    const position = new Map(periods.map((period, index) => [`${period.year}-${period.month}`, index]));
    projects.filter(project => !isMetaOnly(project)).forEach(project => arrayOf(project.financeiro).forEach(record => {
      if (clean(record?.tipoDespesa) !== 'Total' || !(record?.icg in series)) return;
      const index = position.get(`${Number(record?.ano)}-${MONTH_ORDER[record?.mes]}`);
      if (index !== undefined) series[record.icg][index] += n(record.resultado);
    }));
    return series;
  }
  const periodLabel = periods => {
    const L = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
    if (!periods.length) return '';
    const a = periods[0], b = periods[periods.length - 1];
    return periods.length === 1 ? `${L[a.month]}/${String(a.year).slice(-2)}` : `${L[a.month]}/${String(a.year).slice(-2)} a ${L[b.month]}/${String(b.year).slice(-2)}`;
  };

  // Saving = Realizado da Base_Financ. (ICG = Real), linhas OPEX e CAPEX; Total = OPEX + CAPEX.
  // years: lista de anos considerados (vazio = todos os anos).
  // monthRange (opcional): [primeiroMês, últimoMês] em índices 0-11, usado no YTD/YTG
  function savingFromBase(projects, years, monthRange) {
    const out = { opex: 0, capex: 0, total: 0 };
    const months = selectedMonthIndexes();
    const inRange = index => !monthRange || (index >= monthRange[0] && index <= monthRange[1]);
    const inYears = record => (!years.length || years.includes(Number(record?.ano))) && (!months.length || months.includes(MONTH_ORDER[record?.mes])) && inRange(MONTH_ORDER[record?.mes]);
    projects.forEach(project => {
      const records = arrayOf(project.financeiro).filter(record => clean(record?.icg) === 'Real' && inYears(record));
      const split = records.filter(record => /^(opex|capex)$/i.test(clean(record?.tipoDespesa)));
      if (split.length) {
        split.forEach(record => { out[clean(record.tipoDespesa).toLowerCase()] += n(record.resultado); });
        return;
      }
      // Projeto sem linhas OPEX/CAPEX: usa a linha Total no tipo único do projeto
      const tipos = arrayOf(project.tipos).map(value => clean(value).toLowerCase()).filter(value => value === 'opex' || value === 'capex');
      const value = records.filter(record => clean(record?.tipoDespesa) === 'Total').reduce((sum, record) => sum + n(record.resultado), 0);
      if (tipos.length === 1) out[tipos[0]] += value;
    });
    out.total = out.opex + out.capex;
    return out;
  }
  const cumulative = values => values.reduce((result, value, index) => {
    result.push(value + (result[index - 1] || 0));
    return result;
  }, []);

  function chartPolyline(series) {
    const lines = { Budget: cumulative(series.Budget), Fcst: cumulative(series.Fcst), Real: cumulative(series.Real) };
    const values = Object.values(lines).flat();
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (max === min) max = min + 1;
    const points = valuesList => valuesList.map((value, index) => `${(index * 900 / 11).toFixed(1)},${(190 - (value - min) * 160 / (max - min)).toFixed(1)}`).join(' ');
    return `<g stroke="#e8ebf0" stroke-width="1"><line x1="0" y1="30" x2="900" y2="30"/><line x1="0" y1="83" x2="900" y2="83"/><line x1="0" y1="136" x2="900" y2="136"/><line x1="0" y1="190" x2="900" y2="190"/></g><polyline fill="none" stroke="#bfbfbf" stroke-width="3" points="${points(lines.Budget)}"/><polyline fill="none" stroke="#ed7d31" stroke-width="4" points="${points(lines.Fcst)}"/><polyline fill="none" stroke="#c00000" stroke-width="4" points="${points(lines.Real)}"/>`;
  }

  function isQualitative(project) {
    return clean(project.ganhoProjeto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().startsWith('qualitativ');
  }

  // Projetos qualitativos: progresso geral pelas etapas do Macro Cronograma
  function qualitativeProgressCard(project) {
    const items = scheduleItemsOf(project, 'macro');
    const total = items.length;
    const count = code => items.filter(item => effectiveScheduleStatus(item) === code).length;
    const done = count(4);
    const percent = total ? Math.round(done * 100 / total) : 0;
    const rows = [
      ['Etapas concluídas', `${done} / ${total}`],
      ['Em andamento', count(1)],
      ['Em risco', count(2)],
      ['Atrasadas', count(3)]
    ];
    return `<article class="card line-chart project-finance-chart qualitative-progress"><div class="chart-title">Progresso geral do projeto</div><div class="chart-sub">Projeto qualitativo · calculado pelas etapas do Macro Cronograma</div>${total ? `<div class="qp-bar-row"><div class="qp-bar"><i style="width:${percent}%"></i></div><b class="qp-pct">${percent}%</b></div><dl class="qp-list">${rows.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>` : '<div class="empty-state">Macro Cronograma sem etapas registradas.</div>'}</article>`;
  }

  function projectFinanceChart(project) {
    const LABELS = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
    const monthOf = value => { const m = clean(value).match(/^(\d{4})-(\d{2})/); return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : null; };
    const capture = monthOf(project.inicioCaptura);
    const end = monthOf(project.termino);
    const base = capture || (end ? new Date(end.getFullYear(), end.getMonth() + 1, 1) : new Date(new Date().getFullYear(), 0, 1));
    const months = Array.from({ length: 12 }, (_, index) => {
      const date = new Date(base.getFullYear(), base.getMonth() + index, 1);
      return { key: `${date.getFullYear()}-${date.getMonth()}`, label: LABELS[date.getMonth()], year: String(date.getFullYear()).slice(-2) };
    });
    const indexOf = Object.fromEntries(months.map((month, index) => [month.key, index]));
    const kindOf = value => {
      const key = clean(value).toLowerCase();
      if (/budget|meta/.test(key)) return 'meta';
      if (/real/.test(key)) return 'real';
      if (/fcst|forecast/.test(key)) return 'fcst';
      if (/baseline|base line|^bl$|ano anterior|ano passado|^ly$|last year/.test(key)) return 'base';
      return '';
    };
    const series = { meta: Array(12).fill(0), real: Array(12).fill(0), fcst: Array(12).fill(0), base: Array(12).fill(0) };
    let hasBase = false;
    arrayOf(project.financeiro).forEach(record => {
      if (clean(record?.tipoDespesa) && clean(record?.tipoDespesa) !== 'Total') return;
      const kind = kindOf(record?.icg);
      const month = MONTH_ORDER[clean(record?.mes).slice(0, 1).toUpperCase() + clean(record?.mes).slice(1, 3).toLowerCase()];
      const index = indexOf[`${Number(record?.ano)}-${month}`];
      if (!kind || index === undefined) return;
      series[kind][index] += n(record.resultado);
      if (kind === 'base') hasBase = true;
    });
    const body = financeChartSVG({ labels: months.map(m => m.label), years: months.map(m => m.year), real: series.real, fcst: series.fcst, meta: series.meta, base: hasBase ? series.base : null, id: `p${clean(project.id).replace(/[^a-z0-9]/gi, '')}`, noFcst: true, open: months.map(m => { const [yy, mm] = m.key.split('-').map(Number); return isOpenMonth(yy, mm); }) });
    const period = `${months[0].label}/${months[0].year} a ${months[11].label}/${months[11].year}`;
    const sub = `${period} · Valores em R$ milhões`;
    return { sub, body };
  }


  // Gráfico financeiro padrão (Home e projeto): Realizado e Forecast em barras lado a lado, desvio entre eles e Meta em linha azul
  // Mês ainda não fechado (mês atual em diante) = YTG
  const isOpenMonth = (year, month) => { const now = new Date(); return year > now.getFullYear() || (year === now.getFullYear() && month >= now.getMonth()); };
  function financeChartSVG({ labels, years, real, fcst, meta, base, id, width, fs = 1, noFcst = false, open = [] }) {
    const abs = list => (list || []).map(value => n(value)); // valores com sinal (negativos considerados)
    real = abs(real); fcst = abs(fcst); meta = abs(meta); base = base ? abs(base) : null;
    const fcstTotal = fcst.reduce((acc, value) => acc + value, 0);
    const count = labels.length;
    const SHOW_META = window.DASHBOARD_SHOW_META !== false; // Meta: controlada por DASHBOARD_SHOW_META (topo do arquivo)
    const max = Math.max(0.0001, ...real, ...fcst, ...(SHOW_META ? meta : []), ...(base || [])) * 1.45;
    const pos = value => Math.max(0, value);
    const occupied = labels.map(() => Infinity);
    const W = width || 960, H = 340, left = 20, right = 20, top = 56, bottom = 46;
    const plotH = H - top - bottom;
    const slot = (W - left - right) / count;
    const x = index => left + slot * index + slot / 2;
    const y = value => top + plotH - (Math.max(0, value) / max) * plotH;
    const fmt = value => `${Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}M`;
    const fmtCard = value => `${Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}MM`;
    // Gráfico da Home: números dentro do gráfico sem "M"/"MM" (unidade informada no subtítulo); caixinhas do topo mantêm "MM"
    const plain = true; // Home e projeto individual: números do gráfico sem unidade
    const fmtBar = value => plain ? Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : fmt(value);
    const fmtBox = value => plain ? Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : fmtCard(value);
    const grid = [0, 0.25, 0.5, 0.75, 1].map(step => `<line x1="${left}" x2="${W - right}" y1="${(top + plotH * step).toFixed(1)}" y2="${(top + plotH * step).toFixed(1)}" stroke="#eceef2" stroke-width="1"/>`).join('');
    const columns = labels.map((label, index) => `<rect x="${(left + slot * index).toFixed(1)}" y="${top}" width="${slot.toFixed(1)}" height="${plotH}" fill="${index % 2 ? '#fafafa' : '#ffffff'}"/>`).join('');
    const barW = Math.min(28, slot * 0.36);
    const gap = 3;
    const floor = top + plotH;
    const valueLabels = [];
    const pairs = labels.map((label, index) => {
      const r = real[index], f = fcst[index];
      const rx = x(index) - gap / 2 - barW, fx = x(index) + gap / 2;
      let out = '', lbl = '';
      const floorY = top + plotH;
      let rLabelY = r ? y(r) - 6 : null;
      let fLabelY = f ? y(f) - 6 : null;
      if (rLabelY !== null && fLabelY !== null && Math.abs(rLabelY - fLabelY) < 12 * fs) {
        if (rLabelY <= fLabelY) rLabelY -= 12 * fs; else fLabelY -= 12 * fs;
      }
      const ytgBar = Boolean(open[index]); // mês ainda não realizado: barra cinza (YTG)
      if (r) out += `<rect x="${rx.toFixed(1)}" y="${y(r).toFixed(1)}" width="${barW.toFixed(1)}" height="${(floor - y(r)).toFixed(1)}" rx="4" fill="url(#${id}${ytgBar ? 'Ytg' : 'Real'})"><title>${ytgBar ? 'YTG (a realizar)' : 'Real+FCST'} ${label}: R$ ${fmt(r)}</title></rect>`; if (r) lbl += `<text x="${(rx + barW / 2).toFixed(1)}" y="${rLabelY.toFixed(1)}" text-anchor="middle" font-size="${(10 * fs).toFixed(1)}" font-weight="800" fill="#1f1f1f">${fmtBar(r)}</text>`;
      if (f) out += `<rect x="${fx.toFixed(1)}" y="${y(f).toFixed(1)}" width="${barW.toFixed(1)}" height="${(floor - y(f)).toFixed(1)}" rx="4" fill="url(#${id}Fcst)"><title>Forecast ${label}: R$ ${fmt(f)}</title></rect>`; if (f) lbl += `<text x="${(fx + barW / 2).toFixed(1)}" y="${fLabelY.toFixed(1)}" text-anchor="middle" font-size="${(10 * fs).toFixed(1)}" font-weight="800" fill="#15803d">${fmtBar(f)}</text>`;
      [rLabelY, fLabelY].forEach(value => { if (value !== null) occupied[index] = Math.min(occupied[index], value - 11 * fs); });
      if (floorY && occupied[index] === Infinity) occupied[index] = floorY;
      if (r && f && !noFcst) { // projeto individual: sem selo de desvio
        const diff = r - f;
        const upY = Math.min(rLabelY, fLabelY) - 30 * fs;
        occupied[index] = Math.min(occupied[index], upY - 2);
        const good = diff >= 0;
        // Desvio zero (0,00 após arredondar): traço cinza, sem indicador verde/vermelho
        const zero = Math.round(Math.abs(diff) * 100) === 0;
        const color = zero ? '#7f7f7f' : good ? '#15803d' : '#c00000';
        const bg = zero ? '#f2f2f2' : good ? '#e8f7ee' : '#fbeaea';
        const text = zero ? `- ${fmtBox(0)}` : `${good ? '▲' : '▼'} ${fmtBox(Math.abs(diff))}`;
        const pw = (Math.max(text.length, 3) * 5.6 + 8) * fs;
        lbl += `<g><title>Desvio Realizado x FCST ${label}: ${zero ? 'sem desvio' : `${good ? 'acima' : 'abaixo'} em R$ ${fmt(Math.abs(diff))}`}</title><rect x="${(x(index) - pw / 2).toFixed(1)}" y="${(upY - 1).toFixed(1)}" width="${pw.toFixed(1)}" height="${(15 * fs).toFixed(1)}" rx="${(7.5 * fs).toFixed(1)}" fill="${bg}" stroke="${color}" stroke-width="1"/><text x="${x(index).toFixed(1)}" y="${(upY + 10.5 * fs).toFixed(1)}" text-anchor="middle" font-size="${(9 * fs).toFixed(1)}" font-weight="800" fill="${color}">${text}</text></g>`;
      }
      valueLabels.push(lbl);
      return out;
    }).join('');
    const path = list => list.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
    const dots = (list, color, name) => list.map((value, index) => `<circle cx="${x(index).toFixed(1)}" cy="${y(value).toFixed(1)}" r="4.5" fill="#fff" stroke="${color}" stroke-width="2.5"><title>${name} ${labels[index]}: R$ ${fmt(value)}</title></circle>`).join('');
    // Meta: caixinha azul pequena; se o ponto estiver perto dos valores das barras, sobe acima de tudo com linha de ligação
    const metaLeaders = [];
    const metaLabels = meta.map((value, index) => {
      if (!SHOW_META || !value) return '';
      const text = fmtBox(value);
      const bw = (text.length * 6 + 10) * fs, bh = 15 * fs;
      const cx = x(index), py = y(value);
      const limit = occupied[index];
      let by = py - bh - 8;
      let leader = false;
      if (by + bh > limit - 3) {
        by = limit - bh - 10;
        leader = true;
      }
      by = Math.max(2, by);
      const line = leader ? `<line x1="${cx.toFixed(1)}" y1="${py.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(by + bh).toFixed(1)}" stroke="#2563eb" stroke-width="1" stroke-dasharray="2 2"/>` : '';
      metaLeaders.push(line);
      return `<rect x="${(cx - bw / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="#fff" stroke="#2563eb" stroke-width="1.2"/><text x="${cx.toFixed(1)}" y="${(by + 11 * fs).toFixed(1)}" text-anchor="middle" font-size="${(9.5 * fs).toFixed(1)}" font-weight="800" fill="#1d4ed8">${text}</text>`;
    }).join('');
    const baseLine = base ? `<path d="${path(base)}" fill="none" stroke="#f08a00" stroke-width="2.5"/>${dots(base, '#f08a00', 'Baseline')}` : '';
    const axis = labels.map((label, index) => `<text x="${x(index).toFixed(1)}" y="${H - 22}" text-anchor="middle" font-size="${(10 * fs).toFixed(1)}" font-weight="800" fill="#1f1f1f">${label}</text><text x="${x(index).toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="${(8.5 * fs).toFixed(1)}" fill="#7f7f7f">${years[index]}</text>`).join('');
    const defs = `<defs><linearGradient id="${id}Real" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4b4f57"/><stop offset="1" stop-color="#15171b"/></linearGradient><linearGradient id="${id}Fcst" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34c26b"/><stop offset="1" stop-color="#15803d"/></linearGradient><linearGradient id="${id}Ytg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b7bbc2"/><stop offset="1" stop-color="#7d828b"/></linearGradient></defs>`;
    const svg = `<svg class="fin-chart" viewBox="0 0 ${W} ${H}" role="img">${defs}${columns}${grid}${pairs}${baseLine}${SHOW_META ? `<path d="${path(meta)}" fill="none" stroke="#2563eb" stroke-width="3"/>${dots(meta, '#2563eb', 'Meta')}` : ''}${metaLeaders.join('')}${valueLabels.join('')}${metaLabels}${axis}</svg>`;
    const legend = `<div class="fin-legend"><span><i class="lg-bar"></i>Real+FCST</span>${open.some(Boolean) ? '<span><i class="lg-bar ytg"></i>YTG (a realizar)</span>' : ''}<span><i class="lg-bar fcst"></i>Forecast</span><span><i class="lg-line"></i>Meta${SHOW_META ? '' : ': -'}</span>${base ? '<span><i class="lg-line base"></i>Baseline / ano anterior</span>' : ''}${noFcst ? '' : '<span><i class="lg-dev">▲▼</i>Desvio Realizado x FCST</span>'}</div>`;
    const sum = list => list.reduce((acc, value) => acc + value, 0);
    const tReal = sum(real), tFcst = noFcst ? fcstTotal : sum(fcst), tMeta = sum(meta);
    const gapBox = (a, b) => { const d = a - b; return `<b class="${d >= 0 ? 'pos' : 'neg'}">${d >= 0 ? '▲' : '▼'} ${fmtCard(Math.abs(d))}</b>`; };
    const minis = `<div class="fin-mini"><div><small>Meta</small><b>${SHOW_META ? fmtCard(tMeta) : '-'}</b></div>${noFcst ? '' : `<div><small>Forecast</small><b>${fmtCard(tFcst)}</b></div>`}<div><small>Real+FCST</small><b>${fmtCard(tReal)}</b></div><div><small>Real x Meta</small>${SHOW_META ? gapBox(tReal, tMeta) : '<b>-</b>'}</div>${noFcst ? '' : `<div><small>Real x FCST</small>${gapBox(tReal, tFcst)}</div>`}</div>`;
    return `<div class="fin-top">${legend}${minis}</div>${svg}`;
  }

  // Home: busca de projeto dentro do gráfico (vazio = visão geral)
  function filterFinanceChart(value) {
    const body = $('#finBody');
    const sub = $('#finSub');
    if (!body) return;
    const norm = text => clean(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    // Seleção de projetos (checkbox): lista de IDs; vazia = todos os projetos
    const ids = (Array.isArray(value) ? value : (clean(value) ? [clean(value)] : [])).map(clean).filter(Boolean);
    const query = ids.join(',');
    const pool = Array.isArray(state.finProjects) ? state.finProjects : [];
    const list = ids.length ? pool.filter(project => ids.includes(clean(project.id))) : pool;
    const LABELS = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
    // Projeto único na busca: ignora o filtro de anos e usa os 12 meses da captura financeira
    const periods = query && list.length === 1 ? capturePeriods(list[0]) : financePeriods();
    const label = periodLabel(periods);
    if (sub) sub.textContent = !query || list.length > 1 ? `${label} · Valores em R$ milhões${list.length > 1 && query ? ` · ${list.length} projetos selecionados` : ''}`
      : list.length === 1 ? `${label} (captura ${list[0].id}) · Valores em R$ milhões` : 'Nenhum projeto encontrado';
    if (query && !list.length) { body.innerHTML = '<div class="empty-state">Nenhum projeto encontrado para a busca.</div>'; $('#finMiniSlot')?.replaceChildren(); return; }
    const series = aggregateFinancialPeriods(list, periods);
    body.innerHTML = financeChartSVG({ labels: periods.map(period => LABELS[period.month]), years: periods.map(period => String(period.year).slice(-2)), real: series.Real, fcst: series.Fcst, meta: series.Budget, id: 'home', width: 1150, fs: periods.length > 12 ? 1 : 1.3, open: periods.map(period => isOpenMonth(period.year, period.month)), noFcst: true });
    const slot = $('#finMiniSlot');
    const mini = body.querySelector('.fin-mini');
    if (slot) slot.replaceChildren(...(mini ? [mini] : []));
  }
  window.filterFinanceChart = filterFinanceChart;

  function renderFinance(projects) {
    const series = aggregateFinancialPeriods(projects, financePeriods());
    const total = key => series[key].reduce((sum, value) => sum + value, 0);
    const budget = total('Budget');
    const forecast = total('Fcst');
    const real = total('Real');
    const gapMeta = real - budget;
    const gapForecast = real - forecast;
    // Saving vem da Base_Financ. (Realizado). Total segue o ano selecionado no filtro Ano ("Todos" = todos os anos)
    const anosTotal = selectedYears();
    const savingTotal = savingFromBase(projects, anosTotal);
    const opex = savingTotal.opex;
    const capex = savingTotal.capex;
    // YTD = meses fechados do ano até hoje | YTG = do mês atual até dezembro (só com 1 ano selecionado)
    const ytdYears = selectedYears();
    let ytd = null, ytg = null;
    if (ytdYears.length === 1) {
      const today = new Date(), currentYear = today.getFullYear(), currentMonth = today.getMonth();
      const lastClosed = ytdYears[0] < currentYear ? 11 : ytdYears[0] > currentYear ? -1 : currentMonth - 1;
      ytd = lastClosed >= 0 ? savingFromBase(projects, ytdYears, [0, lastClosed]).total : 0;
      ytg = lastClosed < 11 ? savingFromBase(projects, ytdYears, [lastClosed + 1, 11]).total : 0;
    }
    const grid = $('#financeiro .finance-grid');
    if (grid) grid.innerHTML = `<article class="card finance-kpi"><small>Meta</small><b>${window.DASHBOARD_SHOW_META !== false ? cardMM(budget) : '-'}</b></article><article class="card finance-kpi"><small>Real+FCST</small><b>${cardMM(real)}</b></article><article class="card finance-kpi"><small>Real x Meta</small>${window.DASHBOARD_SHOW_META !== false ? `<b style="color:${gapMeta < 0 ? 'var(--claro)' : '#530b03'}">${cardMM(gapMeta)}</b>` : '<b>-</b>'}</article><article class="card finance-kpi" title="FCST do mês atual x FCST do mês anterior (em definição)"><small>FCST x FCST (mês atual x mês anterior)</small><b>-</b></article><article class="card finance-kpi"><small>Saving Opex</small><b>${cardMM(opex)}</b></article><article class="card finance-kpi"><small>Saving Capex</small><b>${cardMM(capex)}</b></article><article class="card finance-kpi"><small>YTD (Year To Date)</small><b>${ytd === null ? '-' : cardMM(ytd)}</b></article><article class="card finance-kpi"><small>YTG (Year To Go)</small><b>${ytg === null ? '-' : cardMM(ytg)}</b></article>`;
    state.finProjects = projects;
    const card = $('#financeiro .line-chart');
    if (card) {
      if (!card.querySelector('#finSearch')) card.innerHTML = `<div class="fin-head"><div><div class="chart-title">Evolução Mensal</div><div class="chart-sub" id="finSub"></div></div><div class="fin-head-right"><div id="finMiniSlot"></div><div id="finSearch" class="mf-box fin-search fin-multi"><button type="button" class="mf-trigger">Todos os projetos</button><div class="mf-menu"><div class="mf-acts"><button type="button" class="mf-act" data-act="all">Selecionar todos</button><button type="button" class="mf-act" data-act="none">Limpar</button></div><div class="mf-opts"></div></div></div></div></div><div id="finBody"></div>`;
      const finBox = card.querySelector('#finSearch');
      const finOptions = projects.filter(project => clean(project.ganhoProjeto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().startsWith('quantitativ')).sort((a, b) => idNumber(a.id) - idNumber(b.id));
      const validIds = finOptions.map(project => clean(project.id));
      state.finSelected = (state.finSelected || []).filter(id => validIds.includes(id));
      const finTrigger = finBox.querySelector('.mf-trigger');
      const finOpts = finBox.querySelector('.mf-opts');
      const finLabel = () => {
        const chosen = state.finSelected;
        finTrigger.textContent = !chosen.length || chosen.length === validIds.length ? 'Todos os projetos' : chosen.length === 1 ? (() => { const p = finOptions.find(item => clean(item.id) === chosen[0]); return p ? `${p.id} · ${clean(p.projeto)}` : chosen[0]; })() : `${chosen.length} projetos selecionados`;
        finTrigger.title = chosen.length ? chosen.join(', ') : 'Todos os projetos';
      };
      const finApply = () => { finLabel(); filterFinanceChart(state.finSelected.length === validIds.length ? [] : state.finSelected); };
      const finBuild = () => {
        finOpts.innerHTML = finOptions.map(project => `<label class="mf-opt"><input type="checkbox" value="${esc(project.id)}" ${state.finSelected.includes(clean(project.id)) ? 'checked' : ''}><span>${esc(project.id)} · ${esc(clean(project.projeto))}</span></label>`).join('') || '<div class="mf-empty">Sem projetos</div>';
        finOpts.querySelectorAll('input').forEach(input => input.addEventListener('change', () => { state.finSelected = [...finOpts.querySelectorAll('input:checked')].map(item => item.value); finApply(); }));
      };
      if (!finBox.dataset.ready) {
        finBox.dataset.ready = '1';
        finTrigger.addEventListener('click', event => { event.stopPropagation(); const open = finBox.classList.contains('open'); document.querySelectorAll('.mf-box.open').forEach(item => item.classList.remove('open')); if (!open) { finBuild(); finBox.classList.add('open'); } });
        finBox.querySelector('.mf-menu').addEventListener('click', event => event.stopPropagation());
        finBox.querySelector('[data-act="all"]').addEventListener('click', () => { state.finSelected = finOptions.map(project => clean(project.id)); finBuild(); finApply(); });
        finBox.querySelector('[data-act="none"]').addEventListener('click', () => { state.finSelected = []; finBuild(); finApply(); });
        document.addEventListener('click', () => finBox.classList.remove('open'));
      }
      finApply();
    }
  }

  function riskClass(risk) {
    const normalized = clean(risk).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    if (/alto|critico|critica/.test(normalized)) return 'red';
    if (/baixo|nao/.test(normalized)) return 'green';
    return '';
  }

  // Saving 2026 do projeto = Realizado 2026 da Base_Financ. (OPEX + CAPEX), mesma regra dos cards de saving
  function saving2026Label(project) {
    const records = arrayOf(project.financeiro).filter(record => clean(record?.icg) === 'Real' && Number(record?.ano) === 2026);
    const split = records.filter(record => /^(opex|capex)$/i.test(clean(record?.tipoDespesa)));
    let total = split.reduce((sum, record) => sum + n(record.resultado), 0);
    if (!split.length) total = records.filter(record => clean(record?.tipoDespesa) === 'Total').reduce((sum, record) => sum + n(record.resultado), 0);
    if (total || clean(project.ganhoProjeto).toLocaleLowerCase('pt-BR') === 'quantitativo') return moneyMM(total);
    return clean(project.ganhoProjeto) || 'Não informado';
  }
  // Meta (Budget) e Forecast 2026 do projeto: linha Total da Base_Financ. (mesma base do financeiro da Home)
  function finance2026Label(project, icg) {
    const records = arrayOf(project.financeiro).filter(record => clean(record?.icg) === icg && Number(record?.ano) === 2026 && clean(record?.tipoDespesa) === 'Total');
    const total = records.reduce((sum, record) => sum + n(record.resultado), 0);
    if (records.length || clean(project.ganhoProjeto).toLocaleLowerCase('pt-BR') === 'quantitativo') return moneyMM(total);
    return clean(project.ganhoProjeto) || 'Não informado';
  }
  // Portfólio: célula de valor em R$ milhões, 3 casas (2,300 = R$ 2,3 milhões). data-num leva o número para o Exportar Excel.
  function mmCell(label, value, project) {
    // Qualitativo = valor zerado; sem informação = traço
    const quali = project && clean(project.ganhoProjeto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().startsWith('qualitativ');
    if (!/^-?R\$/.test(label) && !quali) return `<td title="-">-</td>`;
    if (quali && !/^-?R\$/.test(label)) value = 0;
    const num = Math.round(n(value) * 100) / 100;
    const text = `${num < 0 ? '-' : ''}R$ ${Math.abs(num).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return `<td class="portfolio-num" data-num="${num}" title="${esc(text)}">${esc(text)}</td>`;
  }
  const finance2026Value = (project, icg) => arrayOf(project.financeiro).filter(record => clean(record?.icg) === icg && Number(record?.ano) === 2026 && clean(record?.tipoDespesa) === 'Total').reduce((sum, record) => sum + n(record.resultado), 0);
  function saving2026Value(project) {
    const records = arrayOf(project.financeiro).filter(record => clean(record?.icg) === 'Real' && Number(record?.ano) === 2026);
    const split = records.filter(record => /^(opex|capex)$/i.test(clean(record?.tipoDespesa)));
    return split.length ? split.reduce((sum, record) => sum + n(record.resultado), 0) : records.filter(record => clean(record?.tipoDespesa) === 'Total').reduce((sum, record) => sum + n(record.resultado), 0);
  }
  function renderTable() {
    const query = clean($('#tableSearch')?.value).toLocaleLowerCase('pt-BR');
    const plain = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const pf = { stage: pfValues('pfStage'), gerencia: pfValues('pfGerencia'), iniciativa: pfValues('pfIniciativa'), agenda: $('#pfAgenda')?.value || '', captura: $('#pfCaptura')?.value || '' };
    const rows = filteredProjects()
      .filter(project => !pf.stage.length || pf.stage.includes(clean(project.status).toUpperCase()))
      .filter(project => !pf.gerencia.length || pf.gerencia.includes(clean(project.area)))
      .filter(project => !pf.iniciativa.length || pf.iniciativa.includes(clean(first(project, ['iniciativa','forum','fórum']))))
      .filter(project => !pf.agenda || plain(project.tipoAgenda) === plain(pf.agenda))
      .filter(project => !pf.captura || plain(project.ganhoProjeto).startsWith(plain(pf.captura).slice(0, 9)))
      .filter(project => !query || `${project.id} ${project.projeto} ${project.pontoFocal} ${project.area} ${situationOf(project)} ${project.status}`.toLocaleLowerCase('pt-BR').includes(query))
      .sort(byPriority);
    const body = $('#portfolioRows');
    if (!body) return;
    body.innerHTML = rows.map(project => {
      const id = clean(project.id) || 'Sem ID';
      const name = clean(project.projeto) || 'Projeto sem nome';
      const dash = value => clean(value) || '-'; // sem informação = traço
      const focal = dash(project.pontoFocal);
      const management = dash(project.area);
      const situation = situationOf(project);
      const stage = dash(project.status);
      const risk = dash(project.risco);
      const initiative = dash(first(project, ['iniciativa','forum','fórum']));
      const agenda = dash(project.tipoAgenda);
      const year = dash(project.anoProjeto);
      const capture = dash(project.ganhoProjeto);
      const dateCell = iso => { const t = formatDate(iso); return t === 'Não informado' ? '-' : t.replace(/^(\d{2}\/\d{2}\/)\d{2}(\d{2})$/, '$1$2'); };
      return `<tr data-status="${esc(situation)}"><td title="${esc(`${id} · ${name}`)}"><span class="portfolio-project"><b>${esc(id)}</b> · ${esc(name)}</span></td><td class="portfolio-detail" title="${esc(dateCell(project.inicio))}">${esc(dateCell(project.inicio))}</td><td class="portfolio-detail" title="${esc(dateCell(project.termino))}">${esc(dateCell(project.termino))}</td><td class="portfolio-detail" title="${esc(year)}">${esc(year)}</td><td class="portfolio-detail" title="${esc(focal)}">${esc(focal)}</td><td class="portfolio-detail" title="${esc(management)}">${esc(management)}</td><td class="portfolio-detail" title="${esc(initiative)}">${esc(initiative)}</td><td class="portfolio-detail" title="${esc(agenda)}">${esc(agenda)}</td><td title="${esc(capture)}">${esc(capture)}</td><td title="${esc(stage)}">${esc(stage)}</td><td title="${esc(risk)}">${risk === '-' ? '-' : `<span class="chip ${riskClass(risk)}">${esc(risk)}</span>`}</td>${mmCell(finance2026Label(project, 'Budget'), finance2026Value(project, 'Budget'), project)}${mmCell(finance2026Label(project, 'Fcst'), finance2026Value(project, 'Fcst'), project)}${mmCell(savingLabel(project), savingField(project, 'total12M'), project)}${mmCell(saving2026Label(project), saving2026Value(project), project)}<td><button class="open-project" type="button" data-project-id="${esc(id)}" onclick="if(typeof openProject==='function')openProject(this.dataset.projectId)">Abrir visão</button></td></tr>`;
    }).join('') || '<tr><td colspan="16" class="empty-state">Nenhum projeto corresponde aos filtros.</td></tr>';
  }

  const SCHEDULE_STATUS = [
    { label: 'Não iniciado', className: 'schedule-status-0' },
    { label: 'Iniciado', className: 'schedule-status-1' },
    { label: 'Em risco', className: 'schedule-status-2' },
    { label: 'Atrasado', className: 'schedule-status-3' },
    { label: 'Concluído', className: 'schedule-status-4' }
  ];

  function scheduleTopicNumber(item, index) {
    const recorded = clean(first(item, [
      'numero', 'número', 'num', 'numeroTopico', 'numeroTópico', 'númeroTopico', 'númeroTópico',
      'topicoNumero', 'tópicoNumero', 'numeroAtividade', 'númeroAtividade', 'numeroEtapa', 'númeroEtapa',
      'idTopico', 'idTópico', 'ordem', 'sequencia', 'sequência', 'id'
    ]));
    return recorded || String(index + 1);
  }

  function scheduleStatusCode(item) {
    const raw = first(item, [
      'status', 'statusNumero', 'statusNúmero', 'statusCodigo', 'codigoStatus', 'statusEtapa', 'status_etapa',
      'situacao', 'situação', 'andamento'
    ], 0);
    const numeric = Number(clean(raw).replace(',', '.'));
    if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 4) return numeric;
    const normalized = clean(raw).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    if (/concluido|concluida|finalizado|finalizada/.test(normalized)) return 4;
    if (/atrasado|atrasada/.test(normalized)) return 3;
    if (/em risco|risco|atencao|critico|critica/.test(normalized)) return 2;
    if (/iniciado|iniciada|em andamento|execucao/.test(normalized)) return 1;
    return 0;
  }

  // Anotação da etapa (comentário do Excel) = data reprogramada
  function scheduleNote(item) {
    return clean(first(item, ['anotacao', 'anotação', 'comentario', 'comentário', 'reprogramacao', 'reprogramação']));
  }

  // Status exibido: se a data final já passou e a etapa não está concluída, vira 3 · Atrasado
  function effectiveScheduleStatus(item) {
    const code = scheduleStatusCode(item);
    if (code === 4) return 4;
    const end = scheduleDate(item.fim || item.termino);
    if (!end) return code;
    const today = new Date();
    const todayNoon = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
    return end < todayNoon ? 3 : code;
  }

  function scheduleItemsOf(project, mode) {
    const source = mode === 'detalhado' ? arrayOf(project.cronogramaDetalhado) : arrayOf(project.macroAtividades);
    return source.filter(item => item && item.atividade && item.atividade !== 0 && item.atividade !== '0');
  }

  function scheduleSummaryAttr(project, mode, title) {
    const items = scheduleItemsOf(project, mode);
    const count = code => items.filter(item => effectiveScheduleStatus(item) === code).length;
    const lines = items.length ? [
      ['Total de etapas', items.length],
      ['Concluídas', count(4)],
      ['Iniciadas', count(1)],
      ['Em risco', count(2)],
      ['Atrasadas', count(3)],
      ['Não iniciadas', count(0)],
      ['Reprogramadas', items.filter(item => scheduleNote(item)).length]
    ] : [['Sem etapas registradas', '']];
    return `data-info-tip="${esc(JSON.stringify({ t: title, lines }))}"`;
  }

  function bindInfoTooltip() {
    if (window.__infoTooltipBound) return;
    window.__infoTooltipBound = true;
    let tip = null;
    const hostOf = target => target && target.closest ? target.closest('[data-info-tip]') : null;
    const place = event => {
      if (!tip) return;
      const pad = 12, w = tip.offsetWidth, h = tip.offsetHeight;
      let x = event.clientX + pad, y = event.clientY + pad;
      if (x + w > window.innerWidth - 8) x = event.clientX - w - pad;
      if (y + h > window.innerHeight - 8) y = event.clientY - h - pad;
      tip.style.left = `${Math.max(8, x)}px`;
      tip.style.top = `${Math.max(8, y)}px`;
    };
    document.addEventListener('mouseover', event => {
      const host = hostOf(event.target);
      if (!host) return;
      let data = {};
      try { data = JSON.parse(host.getAttribute('data-info-tip')); } catch (error) { data = {}; }
      if (!tip) { tip = document.createElement('div'); tip.className = 'roadmap-tooltip list-tooltip info-tooltip'; document.body.appendChild(tip); }
      const lines = Array.isArray(data.lines) ? data.lines : [];
      tip.innerHTML = `<b>${esc(data.t || '')}</b>${data.text ? `<div class="info-text">${esc(data.text)}</div>` : ''}${lines.length ? `<dl>${lines.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>` : ''}`;
      tip.classList.add('show');
      place(event);
    });
    document.addEventListener('mousemove', event => { if (tip && tip.classList.contains('show')) place(event); });
    document.addEventListener('mouseout', event => {
      const host = hostOf(event.target);
      if (!host || (event.relatedTarget && host.contains(event.relatedTarget))) return;
      if (tip) tip.classList.remove('show');
    });
  }
  bindInfoTooltip();

  // Parte do mês ocupada pela etapa (proporcional aos dias)
  function monthFill(item, monthKey) {
    const [year, month] = monthKey.split('-').map(Number);
    const days = new Date(year, month, 0).getDate();
    const start = scheduleDate(item.inicio || item.fim);
    const end = scheduleDate(item.fim || item.termino || item.inicio);
    const inMonth = date => date && date.getFullYear() === year && date.getMonth() === month - 1;
    const from = inMonth(start) ? (start.getDate() - 1) / days : 0;
    const to = inMonth(end) ? end.getDate() / days : 1;
    const left = Math.max(0, Math.min(1, from));
    const width = Math.max(0.02, Math.min(1, to) - left);
    return { left: (left * 100).toFixed(2), width: (width * 100).toFixed(2) };
  }

  function scheduleDate(value) {
    const match = clean(value).match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3] || 1), 12);
    return Number.isNaN(date.valueOf()) ? null : date;
  }

  function scheduleMonths(project, items) {
    const dates = [project.inicio, project.termino];
    items.forEach(item => dates.push(item.inicio, item.fim || item.termino));
    const validDates = dates.map(scheduleDate).filter(Boolean).sort((a, b) => a - b);
    if (!validDates.length) return PROJECT_MONTHS;
    const start = validDates[0];
    const end = validDates[validDates.length - 1];
    const months = [];
    for (let cursor = new Date(start.getFullYear(), start.getMonth(), 1, 12); cursor <= end; cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1, 12)) {
      months.push({
        key: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`,
        label: ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'][cursor.getMonth()],
        year: String(cursor.getFullYear()).slice(-2)
      });
    }
    while (months.length < 12) {
      const last = months[months.length - 1];
      const [year, month] = last.key.split('-').map(Number);
      const next = new Date(year, month, 1, 12);
      months.push({
        key: `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`,
        label: ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'][next.getMonth()],
        year: String(next.getFullYear()).slice(-2)
      });
    }
    return months;
  }

  function scheduleTodayLayer(months) {
    const today = new Date();
    const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const index = months.findIndex(month => month.key === key);
    if (index < 0) return '';
    const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const ratio = Math.max(0, Math.min(1, (today.getDate() - 1) / days));
    const label = new Intl.DateTimeFormat('pt-BR').format(today);
    return `<div class="schedule-today-layer" aria-hidden="true"><div></div>${months.map((month, monthIndex) => `<div class="schedule-today-cell">${monthIndex === index ? `<i class="schedule-today-line" style="left:${(ratio * 100).toFixed(3)}%"><span>Hoje · ${label}</span></i>` : ''}</div>`).join('')}</div>`;
  }

  function projectScheduleRows(items, months) {
    return items.map((item, index) => {
      const topicNumber = scheduleTopicNumber(item, index);
      const statusCode = effectiveScheduleStatus(item);
      const status = SCHEDULE_STATUS[statusCode];
      const note = scheduleNote(item);
      const noteTag = note ? ` <em class="reprog-tag" data-info-tip="${esc(JSON.stringify({ t: 'Data reprogramada', text: note }))}">reprogramado</em>` : '';
      const activity = clean(item.projeto) || 'Tópico sem descrição';
      const topicLabel = `${topicNumber} · ${activity}`;
      const period = `${formatDate(item.inicio)} → ${formatDate(item.fim || item.termino)}`;
      const barTitle = `${topicLabel} · ${period} · Status ${statusCode}: ${status.label}`;
      const periodTip = `data-info-tip="${esc(JSON.stringify({ t: 'Período', text: period }))}"`;
      return `<div class="road-row"><div class="road-name"><b>${esc(topicNumber)}</b><span>${esc(activity)}${noteTag}</span></div>${months.map(month => {
        if (!overlaps(item, month.key)) return '<div class="road-cell"></div>';
        const fill = monthFill(item, month.key);
        return `<div class="road-cell schedule-month-cell"><div class="road-block road-fill ${status.className}" style="margin-left:${fill.left}%;width:${fill.width}%" ${periodTip}></div></div>`;
      }).join('')}</div>`;
    }).join('');
  }

  function scheduleLegend() {
    return `<div class="project-schedule-legend" aria-label="Legenda de status das etapas">${SCHEDULE_STATUS.map((status, code) => `<span><i class="${status.className}"></i>${code} · ${status.label}</span>`).join('')}<span class="schedule-today-legend"><i></i>Data atual</span></div>`;
  }

  function scheduleCard(project, mode) {
    const items = scheduleItemsOf(project, mode)
      .map(item => ({ ...item, projeto: item.atividade, fim: item.fim || item.termino }));
    const months = scheduleMonths(project, items);
    const rows = projectScheduleRows(items, months);
    const gridWidth = Math.max(850, 420 + months.length * 64);
    return `${scheduleLegend()}<div class="project-schedule-scroll schedule-${mode}"><div class="project-schedule-grid" style="--schedule-month-count:${months.length};--schedule-grid-width:${gridWidth}px"><div class="months"><div>Tópico e etapa</div>${months.map(month => `<div class="month-label">${month.label}<span>${month.year}</span></div>`).join('')}</div>${rows || '<div class="empty-state">Cronograma não preenchido no arquivo de origem.</div>'}${scheduleTodayLayer(months)}</div></div>`;
  }

  function splitTimelineDate(value) {
    const text = clean(value);
    const match = text.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})(?:\s*[-–—|:]\s*|\s+)/);
    if (!match) return { data: '', texto: text };

    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3].length === 2 ? `20${match[3]}` : match[3]);
    const validDate = new Date(year, month - 1, day);
    if (validDate.getFullYear() !== year || validDate.getMonth() !== month - 1 || validDate.getDate() !== day) {
      return { data: '', texto: text };
    }

    return {
      data: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      texto: text.slice(match[0].length).trim()
    };
  }

  function normalizeTimelineItem(item) {
    const detail = splitTimelineDate(item?.detalhe);
    const action = splitTimelineDate(item?.acoes);
    return {
      ...item,
      data: clean(item?.data) || detail.data || action.data,
      detalhe: detail.texto,
      acoes: action.texto
    };
  }

  function projectRiskNote(project) {
    // Texto de risco registrado no "Status do Projeto" (linha "Risco: ..." e continuações até a próxima data)
    const lines = clean(project.statusProjeto).split(/\r?\n+/).map(line => clean(String(line).replace(/\u00a0/g, ' ')));
    const dateLine = /^\d{1,2}[\/.\-]\d{1,2}(?:[\/.\-](?:\d{2}|\d{4}))?(?=\s|[-–—|:]|$)/;
    const parts = [];
    let reading = false;
    lines.forEach(line => {
      if (!line) return;
      const match = line.match(/^risco\s*:?\s*(.*)$/i);
      if (match) { reading = true; if (clean(match[1])) parts.push(clean(match[1])); return; }
      if (dateLine.test(line)) { reading = false; return; }
      if (reading) parts.push(line);
    });
    const text = clean(parts.join(' '));
    return /^data\s*[-–—:]\s*pontos relevantes/i.test(text) ? '' : text;
  }

  function projectTimeline(project) {
    // Fonte única: campo "Status do Projeto". Só entram linhas no padrão DATA + atualização
    // (ex.: "21/10/26 - texto"). Linhas sem data antes da 1ª data (ex.: "Risco: ...") são ignoradas.
    const today = new Date();
    const entries = [];
    clean(project.statusProjeto).split(/\r?\n+/).forEach(rawLine => {
      const line = clean(String(rawLine).replace(/\u00a0/g, ' '));
      if (!line) return;
      const match = line.match(/^(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2}|\d{4}))?(?=\s|[-–—|:]|$)\s*[-–—|:]?\s*/);
      if (match) {
        const day = Number(match[1]);
        const month = Number(match[2]);
        const year = match[3] ? Number(match[3].length === 2 ? `20${match[3]}` : match[3]) : today.getFullYear();
        const valid = new Date(year, month - 1, day);
        const text = clean(line.slice(match[0].length));
        if (text && valid.getFullYear() === year && valid.getMonth() === month - 1 && valid.getDate() === day) {
          entries.push({ data: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, detalhe: text, ordem: entries.length });
          return;
        }
      }
      if (entries.length && !/^risco\b/i.test(line)) entries[entries.length - 1].detalhe = clean(`${entries[entries.length - 1].detalhe} ${line}`);
    });
    return entries
      .sort((a, b) => b.data.localeCompare(a.data) || a.ordem - b.ordem)
      .slice(0, 3);
  }


  // Datas perdidas: datas escritas na anotação da célula de Início/Término (One_Page), exibidas riscadas no card
  function lostDates(note, current) {
    const found = [];
    clean(note).replace(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/g, (all, dd, mm, yy) => {
      const year = Number(yy.length === 2 ? `20${yy}` : yy), month = Number(mm), day = Number(dd);
      const valid = new Date(year, month - 1, day);
      if (valid.getFullYear() !== year || valid.getMonth() !== month - 1 || valid.getDate() !== day) return all;
      const label = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
      if (label !== formatDate(current) && !found.includes(label)) found.push(label);
      return all;
    });
    return found;
  }
  function dateCard(label, value, note) {
    const lost = lostDates(note, value);
    const tip = clean(note) ? ` data-info-tip="${esc(JSON.stringify({ t: `${label} reprogramado`, text: clean(note) }))}"` : '';
    return `<article class="card detail"${tip}><small>${label}</small>${lost.length ? `<span class="lost-dates"><s>${lost[lost.length - 1]}</s></span>` : ''}<b>${formatDate(value)}</b></article>`;
  }
  function renderProject(project) {
    const view = $('#projectView');
    if (!view) return;
    const deliverables = arrayOf(project.entregaveis).filter(Boolean);
    const timeline = projectTimeline(project);
    const projectFinance = projectFinanceChart(project);
    const initiative = clean(first(project, ['iniciativa','forum','fórum'])) || 'Iniciativa não informada';
    view.innerHTML = `
      <div class="project-topbar"><button class="back" type="button" onclick="closeProject()">← Voltar ao portfólio</button><select class="project-selector" onchange="openProject(this.value)">${state.projects.map(item => `<option value="${esc(item.id)}" ${item.id === project.id ? 'selected' : ''}>${esc(item.id)} · ${esc(item.projeto)}</option>`).join('')}</select><div class="project-search"><input type="search" id="projectSearch" placeholder="Buscar projeto por nome ou LOG..." autocomplete="off" oninput="searchProjects(this.value)" onkeydown="if(event.key==='Enter'){const f=document.querySelector('#projectSearchResults [data-id]');if(f)openProject(f.dataset.id);}"><div id="projectSearchResults" class="project-search-results"></div></div></div>
      <section class="project-hero hero-v9"><div class="hero-main"><div class="hero-top"><div class="pid">${esc(project.id)} · ${esc(project.area || 'Não informado')} · ${esc(initiative)}</div></div><h1>${esc(project.projeto || 'Projeto sem nome')}</h1><div class="hero-tags-row"><div class="meta-row"><span class="chip">${esc(project.status || 'Sem estágio')}</span><span class="chip">${esc(project.prioridade || 'S/P')}</span><span class="chip green">${esc(project.ganhoProjeto || 'Não informado')}</span><span class="chip risk-tag risk-${clean(project.risco || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '') || 'na'}">Risco - ${esc(project.risco || 'Não informado')}</span></div><div class="hero-info-row"><span class="hero-info"><small>Frente Transv.</small><b title="${esc(clean(first(project, ['frenteTransversal','frenteTransv','frente'])) || '-')}">${esc(clean(first(project, ['frenteTransversal','frenteTransv','frente'])) || '-')}</b></span><span class="hero-info"><small>OKRs</small><b title="${esc(clean(project.okrs) || '-')}">${esc(clean(project.okrs) || '-')}</b></span></div></div></div></section>
      <section class="detail-grid">${dateCard('Início', project.inicio, project.inicioAnotacao)}${dateCard('Término', project.termino, project.terminoAnotacao)}<article class="card detail"><small>Ponto focal</small><b class="focal-name" title="${esc(project.pontoFocal)}">${esc(clean(project.pontoFocal).split(/\s+/).filter(Boolean).slice(0, 2).join(' ') || 'Não informado')}</b></article><article class="card detail"><small>Focal Acomp.</small><b title="${esc(project.pmo)}">${esc(compact(project.pmo || 'Não informado', 25))}</b></article></section>
      <section class="detail-grid"><article class="card detail"><small>Saving Opex 12M</small><b>${cardMM(savingField(project, 'opex12M'))}</b></article><article class="card detail"><small>Saving Capex 12M</small><b>${cardMM(savingField(project, 'capex12M'))}</b></article><article class="card detail"><small>Saving total 12M</small><b>${cardMM(savingField(project, 'total12M'))}</b></article><article class="card detail"><small>Saving 2026</small><b>${cardMM(savingField(project, 'total2026'))}</b></article></section>
      <section class="section two-col"><article class="card text-card scroll-card"><div class="chart-title">Escopo do projeto</div><p class="scroll-content">${esc(project.escopo || 'Escopo não preenchido no arquivo de origem.')}</p></article><article class="card text-card scroll-card"><div class="chart-title">Principais entregáveis</div><ul class="checklist scroll-content">${deliverables.length ? deliverables.map(item => `<li>${esc(item)}</li>`).join('') : '<li>Entregáveis não preenchidos no arquivo de origem.</li>'}</ul></article></section>
      <section class="section"><div class="section-head"><div><h2>Cronograma do projeto</h2><p>Alternância entre visão executiva e detalhada.</p></div></div><div class="tabs"><button class="tab ${state.scheduleMode === 'macro' ? 'active' : ''}" type="button" ${scheduleSummaryAttr(project, 'macro', 'Resumo do Macro Cronograma')} onclick="switchSchedule('macro')">Macro Cronograma</button>${canOpenDetailed(project) ? `<button class="tab ${state.scheduleMode === 'detalhado' ? 'active' : ''}" type="button" ${scheduleSummaryAttr(project, 'detalhado', 'Resumo do cronograma detalhado')} onclick="switchSchedule('detalhado')">Cronograma detalhado</button>` : `<button class="tab tab-locked" type="button" disabled title="Cronograma detalhado disponível apenas para projetos da gerência de Transportes">🔒 Cronograma detalhado</button>`}</div><article class="card roadmap-card" id="projectSchedule">${scheduleCard(project, state.scheduleMode)}</article></section>
      <section class="section two-col">${isQualitative(project) ? qualitativeProgressCard(project) : `<article class="card line-chart project-finance-chart"><div class="chart-title">Desempenho financeiro do projeto</div><div class="chart-sub">${esc(projectFinance.sub)}</div>${projectFinance.body}</article>`}<article class="card timeline"><div class="chart-title" style="margin-bottom:18px">Histórico de atualizações</div>${projectRiskNote(project) ? `<div class="timeline-risk"><b>⚠ Risco</b><p>${esc(projectRiskNote(project))}</p></div>` : ''}${timeline.length ? timeline.map(item => `<div class="time-item"><div class="time-date">${shortDate(item.data)}</div><div class="time-line"></div><div class="time-copy"><b>Atualização registrada</b><p>${esc(item.detalhe)}</p></div></div>`).join('') : '<div class="empty-state">Sem atualizações registradas no Status do Projeto.</div>'}</article></section>`;
  }

  function renderDashboard() {
    syncAdditionalFilterOptions();
    const projects = filteredProjects();
    renderHero(projects);
    renderKpis(projects);
    renderHealth(projects);
    renderManagerForum(projects);
    renderRoadmap(projects);
    renderFinance(projects);
    syncPortfolioStatusOptions();
    renderTable();
  }

  window.applyGlobalFilters = () => {
    window.dashboardFilters = currentFilters();
    document.dispatchEvent(new CustomEvent('dashboardFiltersChanged', { detail: window.dashboardFilters }));
    renderDashboard();
  };

  window.refreshRoadmapPriority = () => {
    if (state.projects.length) renderRoadmap(filteredProjects());
    else document.dispatchEvent(new CustomEvent('roadmapPriorityChanged'));
  };

  window.filterPortfolioTable = renderTable;
  window.filterTable = renderTable;

  function canOpenDetailed(project) {
    const area = clean(project?.area).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return area.startsWith('transporte');
  }

  window.openProject = id => {
    const project = state.projects.find(item => item.id === id) || state.projects[0];
    if (!project) return;
    state.selectedId = project.id;
    state.scheduleMode = 'macro';
    renderProject(project);
    document.body.classList.add('project-open');
    $('#home')?.classList.add('hide');
    $('#projectView')?.classList.add('show');
    const crumb = $('#crumbName');
    if (crumb) crumb.textContent = `${project.id} · Visão do Projeto`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.searchProjects = value => {
    const box = $('#projectSearchResults');
    if (!box) return;
    const norm = text => clean(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const query = norm(value);
    if (!query) { box.innerHTML = ''; box.classList.remove('show'); return; }
    const found = state.projects.filter(item => norm(`${item.id} ${item.projeto}`).includes(query)).slice(0, 12);
    box.innerHTML = found.length
      ? found.map(item => `<button type="button" data-id="${esc(item.id)}" onmousedown="event.preventDefault();openProject(this.dataset.id)"><b>${esc(item.id)}</b> · ${esc(item.projeto)}</button>`).join('')
      : '<div class="empty">Nenhum projeto encontrado.</div>';
    box.classList.add('show');
  };
  document.addEventListener('focusout', event => {
    if (event.target && event.target.id === 'projectSearch') setTimeout(() => $('#projectSearchResults')?.classList.remove('show'), 150);
  });

  window.closeProject = () => {
    document.body.classList.remove('project-open');
    $('#home')?.classList.remove('hide');
    $('#projectView')?.classList.remove('show');
    const crumb = $('#crumbName');
    if (crumb) crumb.textContent = 'Visão Geral';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.switchSchedule = mode => {
    const project = state.projects.find(item => item.id === state.selectedId);
    state.scheduleMode = mode === 'detalhado' && canOpenDetailed(project) ? 'detalhado' : 'macro';
    if (project) renderProject(project);
  };

  async function refreshDashboard() {
    if (state.refreshing) return;
    const button = $('#btnAtualizarDashboard');
    const originalText = button?.textContent;
    state.refreshing = true;
    document.body.classList.add('loading-data');
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = '↻ Atualizando…';
    }
    try {
      const projects = prepareProjects(await loadProjects({ force: true }));
      if (!projects.length) throw new Error('Nenhum projeto compatível foi carregado.');
      state.projects = projects;
      state.updatedAt = dataUpdatedAt(projects);
      renderDashboard();
      if (state.selectedId) {
        const selected = state.projects.find(project => project.id === state.selectedId);
        if (selected) renderProject(selected);
        else window.closeProject();
      }
    } catch (error) {
      console.error(error);
      const updated = $('.updated');
      if (updated) updated.textContent = `Falha ao atualizar: ${error.message}`;
    } finally {
      state.refreshing = false;
      document.body.classList.remove('loading-data');
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.textContent = originalText || '↻ Atualizar dados';
      }
    }
  }

  function bindEvents() {
    const searchMini = $('.search-mini');
    if (searchMini) searchMini.addEventListener('input', event => {
      const tableSearch = $('#tableSearch');
      if (tableSearch) tableSearch.value = event.target.value;
      renderTable();
    });
    $('#btnAtualizarDashboard')?.addEventListener('click', refreshDashboard);
    $$('.nav a').forEach(link => link.addEventListener('click', () => {
      $$('.nav a').forEach(item => item.classList.remove('active'));
      link.classList.add('active');
      if (document.body.classList.contains('project-open')) window.closeProject();
    }));
  }

  // Atualização automática: a cada 15 min, das 08h às 18h, relê os JSONs publicados (mantém filtros e tela aberta)
  const AUTO_REFRESH_MIN = 15, AUTO_REFRESH_START = 8, AUTO_REFRESH_END = 18;
  function startAutoRefresh() {
    if (window.__autoRefreshTimer) return;
    window.__autoRefreshTimer = setInterval(() => {
      const hour = new Date().getHours();
      if (hour < AUTO_REFRESH_START || hour >= AUTO_REFRESH_END) return;
      if (document.hidden || state.refreshing) return;
      if (document.querySelector('.mf-box.open, .nd-modal.show, #dgpFcaModal.show')) return; // não interrompe quem está usando um filtro/janela
      refreshDashboard();
    }, AUTO_REFRESH_MIN * 60 * 1000);
  }
  async function init() {
    try {
      const projects = prepareProjects(await loadProjects());
      if (!projects.length) throw new Error('Nenhum projeto compatível foi carregado.');
      state.projects = projects;
      state.updatedAt = dataUpdatedAt(projects);
      setupMultiFilters();
      setupPortfolioMultiFilters();
      window.dashboardFilters = currentFilters();
      renderDashboard();
      bindEvents();
      startAutoRefresh();
    } catch (error) {
      console.error(error);
      const updated = $('.updated');
      if (updated) updated.textContent = 'Falha ao carregar os dados';
      const notice = $('.notice');
      if (notice) notice.innerHTML = `<b>Falha de integração:</b> ${esc(error.message)} Execute o dashboard por servidor local ou mantenha a pasta <code>json</code> ao lado do HTML.`;
      bindEvents();
    }
  }

  init();
})();