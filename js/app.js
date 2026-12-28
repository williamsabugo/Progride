/* =========================================================
   Progride — comportamento das páginas
   Módulos: armazenamento local, temporizador, autoavaliação,
   registo com feedback automático, página «O meu registo»
   e geração dos cartões QR.
   Os dados das estações (metas por nível) estão em js/dados.js.
   ========================================================= */
(function () {
  "use strict";

  var CHAVE_REGISTOS = "ci_registos_v1";
  var CHAVE_CODIGO = "ci_codigo_v1";

  /* ---------- Armazenamento local (protegido contra falhas) ---------- */
  var armazenamento = {
    disponivel: (function () {
      try {
        var t = "__ci_teste__";
        window.localStorage.setItem(t, t);
        window.localStorage.removeItem(t);
        return true;
      } catch (e) { return false; }
    })(),
    ler: function (chave, porDefeito) {
      try {
        var v = window.localStorage.getItem(chave);
        return v === null ? porDefeito : JSON.parse(v);
      } catch (e) { return porDefeito; }
    },
    gravar: function (chave, valor) {
      try { window.localStorage.setItem(chave, JSON.stringify(valor)); return true; }
      catch (e) { return false; }
    }
  };

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function hojeISO() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function limparCodigo(txt) { return String(txt || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6); }

  /* =========================================================
     1. TEMPORIZADOR (trabalho / pausa, com aviso sonoro)
     ========================================================= */
  function iniciarTemporizador(raiz) {
    var mostrador = $(".mostrador", raiz), fase = $(".fase", raiz), barra = $(".barra span", raiz);
    var bIniciar = $("[data-acao='iniciar']", raiz), bParar = $("[data-acao='parar']", raiz), bRepor = $("[data-acao='repor']", raiz);
    var sTrab = $("[name='trabalho']", raiz), sPausa = $("[name='pausa']", raiz), sSeries = $("[name='series']", raiz);
    var avisoVivo = $(".aviso-vivo", raiz);
    var intervalo = null, restante = 0, total = 0, emTrabalho = true, serie = 1, audio = null;

    function bip(freq) {
      try {
        audio = audio || new (window.AudioContext || window.webkitAudioContext)();
        var o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = freq; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.25, audio.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
        o.start(); o.stop(audio.currentTime + 0.4);
      } catch (e) { /* sem som: o aviso visual continua a funcionar */ }
    }
    function formatar(s) { return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); }
    function desenhar() {
      mostrador.textContent = formatar(restante);
      barra.style.width = total ? ((total - restante) / total * 100) + "%" : "0";
    }
    function anunciar(txt) { fase.textContent = txt; avisoVivo.textContent = txt; }
    function comecarFase(trabalho) {
      emTrabalho = trabalho;
      total = restante = parseInt(trabalho ? sTrab.value : sPausa.value, 10);
      raiz.classList.toggle("em-pausa", !trabalho);
      fase.className = "fase " + (trabalho ? "trabalho" : "pausa");
      anunciar(trabalho ? "Série " + serie + " de " + sSeries.value + " · TRABALHA!" : "PAUSA · respira e prepara a próxima série");
      bip(trabalho ? 880 : 440);
      desenhar();
    }
    var cCad = $("[name='cadencia']", raiz);
    function tique() {
      restante -= 1;
      // Cadência do FITescola: um sinal curto a cada 3 s durante o trabalho
      if (cCad && cCad.checked && emTrabalho && restante > 3 && (total - restante) % 3 === 0) bip(520);
      if (restante <= 3 && restante > 0) bip(660);
      if (restante > 0) { desenhar(); return; }
      if (emTrabalho) {
        if (serie >= parseInt(sSeries.value, 10)) { terminar(); return; }
        comecarFase(false);
      } else {
        serie += 1; comecarFase(true);
      }
    }
    function terminar() {
      clearInterval(intervalo); intervalo = null; restante = 0; desenhar();
      barra.style.width = "100%";
      fase.className = "fase trabalho";
      anunciar("Terminado! Faz a autoavaliação e regista o teu resultado.");
      bip(990); setTimeout(function () { bip(990); }, 250);
      bIniciar.textContent = "Iniciar"; bIniciar.disabled = false;
    }
    bIniciar.addEventListener("click", function () {
      if (intervalo) return;
      if (restante === 0) { serie = 1; comecarFase(true); }
      intervalo = setInterval(tique, 1000);
      bIniciar.disabled = true;
    });
    bParar.addEventListener("click", function () {
      if (!intervalo) return;
      clearInterval(intervalo); intervalo = null;
      bIniciar.disabled = false; bIniciar.textContent = "Continuar";
      anunciar("Em pausa (carrega em Continuar)");
    });
    bRepor.addEventListener("click", function () {
      clearInterval(intervalo); intervalo = null; restante = 0; total = 0; serie = 1;
      raiz.classList.remove("em-pausa"); fase.className = "fase"; anunciar("Pronto a começar");
      bIniciar.disabled = false; bIniciar.textContent = "Iniciar";
      mostrador.textContent = formatar(parseInt(sTrab.value, 10)); barra.style.width = "0";
    });
    [sTrab, sPausa, sSeries].forEach(function (s) {
      s.addEventListener("change", function () { if (!intervalo) bRepor.click(); });
    });
    bRepor.click();
  }

  /* =========================================================
     2. AUTOAVALIAÇÃO (checklist das componentes críticas)
     ========================================================= */
  function iniciarAutoavaliacao(form, estacao) {
    var caixa = $(".feedback", form);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var marcadas = $$("input[type='checkbox']", form);
      var falta = marcadas.filter(function (c) { return !c.checked; });
      var certas = marcadas.length - falta.length;
      form.dataset.pontuacao = certas;
      var registoAuto = $("#reg-autoav");
      if (registoAuto) registoAuto.value = certas + "/" + marcadas.length;

      if (falta.length === 0) {
        caixa.className = "feedback visivel ok";
        caixa.innerHTML = "<h3>Execução correta (" + certas + "/" + marcadas.length + ")</h3>" +
          "<p>Cumpriste todas as componentes críticas. Regista o teu resultado: se atingires a meta do teu nível, a página diz-te se podes subir.</p>";
      } else {
        var dicas = falta.map(function (c) { return "<li><strong>" + c.dataset.curto + "</strong> " + c.dataset.dica + "</li>"; }).join("");
        caixa.className = "feedback visivel melhorar";
        caixa.innerHTML = "<h3>Ainda podes melhorar (" + certas + "/" + marcadas.length + ")</h3>" +
          "<p>Na próxima série concentra-te em:</p><ul>" + dicas + "</ul>" +
          "<p>Primeiro a técnica, depois a quantidade: só sobes de nível com a execução toda correta.</p>";
      }
      caixa.setAttribute("tabindex", "-1"); caixa.focus();
    });
  }

  /* =========================================================
     3. REGRAS DE FEEDBACK (iguais às da folha de cálculo)
     1) autoavaliação incompleta  -> «Melhora a execução»
     2) meta do nível atingida nas 2 últimas sessões com execução
        completa -> «Sobe de nível» (no nível 3: «Nível máximo»)
     3) resultado melhor do que na sessão anterior no mesmo nível
        -> «Estás a evoluir»
     4) caso contrário -> «Mantém o nível»
     ========================================================= */
  function calcularFeedback(historico, novo) {
    var info = window.CI_ESTACOES[novo.estacao];
    var meta = info.metas[novo.nivel - 1];
    var mesmos = historico.filter(function (r) {
      return r.codigo === novo.codigo && r.estacao === novo.estacao && r.nivel === novo.nivel;
    });
    var anterior = mesmos.length ? mesmos[mesmos.length - 1] : null;
    var execCompleta = function (r) { return r.autoav === info.total; };

    if (!execCompleta(novo)) {
      return { tipo: "melhorar", titulo: "Melhora a execução",
        texto: "A tua autoavaliação ficou em " + novo.autoav + "/" + info.total + ". Revê as componentes críticas antes de aumentares as repetições." };
    }
    var atingiu = novo.resultado >= meta;
    if (atingiu && anterior && anterior.resultado >= meta && execCompleta(anterior)) {
      if (novo.nivel < 3) {
        return { tipo: "ok", titulo: "Sobe de nível! ↑",
          texto: "Atingiste a meta do nível " + novo.nivel + " (" + meta + ") em duas sessões seguidas, com boa execução. Na próxima aula experimenta o nível " + (novo.nivel + 1) + "." };
      }
      return { tipo: "ok", titulo: "Nível máximo",
        texto: "Já cumpres a meta do nível avançado. Mantém a qualidade e tenta bater o teu recorde." };
    }
    if (anterior && novo.resultado > anterior.resultado) {
      return { tipo: "ok", titulo: "Estás a evoluir",
        texto: "Fizeste " + novo.resultado + " (antes: " + anterior.resultado + "). " +
          (atingiu ? "Já atingiste a meta: repete na próxima sessão para confirmares a subida de nível." : "Faltam " + (meta - novo.resultado) + " para a meta do teu nível (" + meta + ").") };
    }
    return { tipo: "ok", titulo: "Mantém o nível",
      texto: (atingiu ? "Atingiste a meta (" + meta + "). Repete na próxima sessão com boa execução para subires." :
        "A meta do teu nível é " + meta + ". Mantém o nível e concentra-te na técnica.") };
  }

  /* =========================================================
     4. FORMULÁRIO DE REGISTO (página de estação)
     ========================================================= */
  function iniciarRegisto(form, estacao) {
    var caixa = $(".feedback", form);
    var campoCodigo = $("#reg-codigo", form), campoNivel = $("#reg-nivel", form), campoRes = $("#reg-resultado", form);
    campoCodigo.value = armazenamento.ler(CHAVE_CODIGO, "");
    if (!armazenamento.disponivel) {
      $(".aviso-armazenamento", form).hidden = false;
    }
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var info = window.CI_ESTACOES[estacao];
      var aa = $("form.autoavaliacao");
      var codigo = limparCodigo(campoCodigo.value);
      var resultado = parseInt(campoRes.value, 10);
      var erros = [];
      if (!codigo) erros.push("Escreve o teu código de aluno (por exemplo A07).");
      if (isNaN(resultado) || resultado < 0 || resultado > info.max) erros.push("Indica um resultado entre 0 e " + info.max + ".");
      if (!aa.dataset.pontuacao && aa.dataset.pontuacao !== "0") erros.push("Faz primeiro a autoavaliação (botão «Ver o meu feedback»).");
      if (erros.length) {
        caixa.className = "feedback visivel melhorar";
        caixa.innerHTML = "<h3>Falta completar</h3><ul><li>" + erros.join("</li><li>") + "</li></ul>";
        caixa.setAttribute("tabindex", "-1"); caixa.focus();
        return;
      }
      var novo = { codigo: codigo, data: hojeISO(), estacao: estacao, nivel: parseInt(campoNivel.value, 10),
        resultado: resultado, autoav: parseInt(aa.dataset.pontuacao, 10) };
      var historico = armazenamento.ler(CHAVE_REGISTOS, []);
      var fb = calcularFeedback(historico, novo);
      novo.feedback = fb.titulo;
      historico.push(novo);
      var gravou = armazenamento.gravar(CHAVE_REGISTOS, historico) && armazenamento.gravar(CHAVE_CODIGO, codigo);
      caixa.className = "feedback visivel " + (fb.tipo === "ok" ? "ok" : "melhorar");
      caixa.innerHTML = "<h3>" + fb.titulo + "</h3><p>" + fb.texto + "</p>" +
        (gravou ? "<p class='nota'>Registo guardado neste dispositivo. Vê todos em <a href='registo.html'>O meu registo</a>.</p>"
                : "<p class='nota'>Não foi possível guardar neste dispositivo: anota o resultado no cartão da estação.</p>");
      caixa.setAttribute("tabindex", "-1"); caixa.focus();
    });
  }

  /* =========================================================
     5. PÁGINA «O MEU REGISTO» (tabela + exportação CSV)
     ========================================================= */
  function iniciarPaginaRegisto(raiz) {
    var corpo = $("tbody", raiz), vazio = $(".vazio", raiz), filtro = $("#filtro-codigo", raiz), resumo = $(".resumo", raiz);
    function nomeEstacao(id) { return (window.CI_ESTACOES[id] || {}).nome || id; }
    function desenhar() {
      var todos = armazenamento.ler(CHAVE_REGISTOS, []);
      var cod = limparCodigo(filtro.value);
      var lista = cod ? todos.filter(function (r) { return r.codigo === cod; }) : todos;
      corpo.innerHTML = "";
      lista.forEach(function (r) {
        var tr = document.createElement("tr");
        [r.data, r.codigo, nomeEstacao(r.estacao), r.nivel, r.resultado, r.autoav + "/" + window.CI_ESTACOES[r.estacao].total, r.feedback || ""].forEach(function (v) {
          var td = document.createElement("td"); td.textContent = v; tr.appendChild(td);
        });
        corpo.appendChild(tr);
      });
      vazio.hidden = lista.length > 0;
      resumo.textContent = lista.length + (lista.length === 1 ? " registo" : " registos") + (cod ? " do código " + cod : " neste dispositivo");
    }
    filtro.value = armazenamento.ler(CHAVE_CODIGO, "");
    filtro.addEventListener("input", desenhar);

    $("#exportar", raiz).addEventListener("click", function () {
      var todos = armazenamento.ler(CHAVE_REGISTOS, []);
      var cod = limparCodigo(filtro.value);
      var lista = cod ? todos.filter(function (r) { return r.codigo === cod; }) : todos;
      if (!lista.length) { alert("Ainda não há registos para exportar."); return; }
      // Separador «;» e BOM UTF-8: o Excel em português abre o ficheiro com colunas e acentos corretos.
      var linhas = ["Codigo;Data;Estacao;Nivel;Resultado;Autoavaliacao"];
      lista.forEach(function (r) { linhas.push([r.codigo, r.data, r.estacao, r.nivel, r.resultado, r.autoav].join(";")); });
      var blob = new Blob(["\ufeff" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "registo_progride_" + (cod || "dispositivo") + "_" + hojeISO() + ".csv";
      document.body.appendChild(a); a.click(); a.remove();
    });
    $("#apagar", raiz).addEventListener("click", function () {
      if (!confirm("Apagar todos os registos guardados neste dispositivo? Esta ação não pode ser desfeita.")) return;
      armazenamento.gravar(CHAVE_REGISTOS, []); desenhar();
    });
    desenhar();
  }

  /* =========================================================
     6. CARTÕES QR (página para imprimir)
     ========================================================= */
  function iniciarCartoes(raiz) {
    var campo = $("#endereco-base"), aviso = $(".aviso-endereco");
    function enderecoPorDefeito() {
      var l = window.location;
      if (l.protocol === "http:" || l.protocol === "https:") return l.href.replace(/cartoes\.html.*$/, "");
      return "";
    }
    function gerar() {
      var base = campo.value.trim();
      if (base && !/\/$/.test(base)) base += "/";
      aviso.hidden = !!base;
      $$(".cartao-qr", raiz).forEach(function (c) {
        var pagina = c.dataset.pagina, alvo = $(".qr", c), txt = $(".url", c);
        if (!base) { alvo.innerHTML = "<p class='nota'>Indica acima o endereço do site para gerar o código QR.</p>"; txt.textContent = pagina; return; }
        var qr = qrcode(0, "M"); qr.addData(base + pagina); qr.make();
        alvo.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true, alt: "Código QR da estação " + c.dataset.nome });
        txt.textContent = base + pagina;
      });
    }
    campo.value = enderecoPorDefeito();
    campo.addEventListener("input", gerar);
    $("#imprimir").addEventListener("click", function () { window.print(); });
    gerar();
  }

  /* ---------- Arranque ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    var pagina = document.body.dataset.estacao;
    $$(".temporizador").forEach(iniciarTemporizador);
    $$("form.autoavaliacao").forEach(function (f) { iniciarAutoavaliacao(f, pagina); });
    $$("form.registo").forEach(function (f) { iniciarRegisto(f, pagina); });
    var pr = $("#pagina-registo"); if (pr) iniciarPaginaRegisto(pr);
    var pc = $("#pagina-cartoes"); if (pc) iniciarCartoes(pc);
  });

  // Exposto apenas para os testes automáticos.
  window.CI_calcularFeedback = calcularFeedback;
})();
