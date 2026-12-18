(function () {
"use strict";

var SUPABASE_URL = "https://atyzxnbpxszpaeommbdc.supabase.co";
var SUPABASE_KEY = "sb_publishable_w4FgEPdRAJyHXkSK34A52w_4gMLDGYE";

function $(id) { return document.getElementById(id); }

var configOk = SUPABASE_URL.indexOf("https://") === 0 && SUPABASE_KEY.indexOf("COLE_AQUI") === -1 && SUPABASE_KEY.length > 20;
var sb = null;
if (configOk && window.supabase && window.supabase.createClient) {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
}

/* ---------------- utilidades ---------------- */
function toast(msg, ms) {
  var t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { t.classList.add("hidden"); }, ms || 3000);
}
function setMsg(id, text, kind) {
  var el = $(id);
  if (!text) { el.classList.add("hidden"); el.textContent = ""; return; }
  el.textContent = text;
  el.className = "msg" + (kind ? " " + kind : "");
}
function pad2(n) { return (n < 10 ? "0" : "") + n; }
function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  return pad2(Math.floor(s / 3600)) + ":" + pad2(Math.floor((s % 3600) / 60)) + ":" + pad2(s % 60);
}
function fmtKm(m) { return (m / 1000).toFixed(2).replace(".", ",") + " km"; }
function haversine(a, b) {
  var R = 6371000, rad = Math.PI / 180;
  var dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(x));
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function authErr(e) {
  var m = ((e && e.message) || "").toLowerCase();
  if (m.indexOf("invalid login") > -1) return "E-mail ou senha incorretos.";
  if (m.indexOf("email not confirmed") > -1) return "Confirme seu e-mail (veja a caixa de entrada) e tente entrar de novo.";
  if (m.indexOf("already registered") > -1) return "Este e-mail já tem cadastro. Toque em Entrar.";
  if (m.indexOf("password should be") > -1) return "Senha fraca. Use pelo menos 6 caracteres.";
  if (m.indexOf("valid email") > -1 || m.indexOf("invalid email") > -1) return "E-mail inválido.";
  if (m.indexOf("rate limit") > -1 || m.indexOf("too many") > -1) return "Muitas tentativas. Aguarde um pouco.";
  if (m.indexOf("failed to fetch") > -1 || m.indexOf("network") > -1) return "Sem internet. Verifique a conexão.";
  return "Erro: " + ((e && e.message) || "desconhecido");
}

/* ---------------- LOGIN ---------------- */
function loginMsg(t, kind) { setMsg("loginMsg", t, kind); }

function readCreds() {
  var email = $("lgEmail").value.trim();
  var senha = $("lgSenha").value;
  if (!email || !senha) { loginMsg("Preencha e-mail e senha.", "err"); return null; }
  return { email: email, senha: senha };
}
function needConfig() {
  if (!configOk) { loginMsg("Falta configurar o Supabase: cole a URL e a chave no começo do código.", "err"); return true; }
  if (!sb) { loginMsg("Não foi possível carregar o Supabase. Verifique a internet.", "err"); return true; }
  return false;
}

$("btnLogin").onclick = function () {
  if (needConfig()) return;
  var c = readCreds(); if (!c) return;
  loginMsg("Entrando...", "");
  sb.auth.signInWithPassword({ email: c.email, password: c.senha }).then(function (r) {
    if (r.error) loginMsg(authErr(r.error), "err");
  }).catch(function (e) { loginMsg(authErr(e), "err"); });
};

$("btnRegister").onclick = function () {
  if (needConfig()) return;
  var c = readCreds(); if (!c) return;
  loginMsg("Criando conta...", "");
  sb.auth.signUp({ email: c.email, password: c.senha }).then(function (r) {
    if (r.error) { loginMsg(authErr(r.error), "err"); return; }
    if (!r.data.session) {
      loginMsg("Conta criada! Enviamos um e-mail de confirmação. Confirme e depois toque em Entrar.", "ok");
    }
  }).catch(function (e) { loginMsg(authErr(e), "err"); });
};

$("btnForgot").onclick = function () {
  if (needConfig()) return;
  var email = $("lgEmail").value.trim();
  if (!email) { loginMsg("Digite seu e-mail acima primeiro.", "err"); return; }
  sb.auth.resetPasswordForEmail(email).then(function (r) {
    if (r.error) loginMsg(authErr(r.error), "err");
    else loginMsg("Enviamos um e-mail para redefinir a senha.", "ok");
  }).catch(function (e) { loginMsg(authErr(e), "err"); });
};

$("btnLogout").onclick = function () {
  if (state === "recording" && !confirm("Há uma gravação em andamento. Sair mesmo assim? (Ela fica guardada neste aparelho.)")) return;
  if (state === "recording") { saveDraft(); }
  sb.auth.signOut();
};

/* ---------------- ESTADO ---------------- */
var currentUid = null, currentEmail = "";
var map = null, meMarker = null, accCircle = null, recLine = null;
var guideLayers = [], guidePts = null, guideName = "", followActive = false;
var watchId = null, lastLL = null, firstFix = true, wakeLock = null;

var state = "idle";   // idle | recording | finished
var points = [], distM = 0, startTs = 0, durS = 0, timerId = null, lastDraftMs = 0;
var MIN_STEP_M = 5, MAX_ACC_M = 50;
var seguirGps = true; // false quando você arrasta o mapa
var hiddenAt = 0;     // quando a tela foi para segundo plano

var routes = [];      // rotas salvas (cópia local)
var selectedId = null;
var syncing = false;

var destLayers = [];  // pino + rota até o endereço digitado
var chosenDest = null; // destino escolhido numa sugestão
var sugTimer = null, sugSeq = 0, rotaSeq = 0;

/* ---------------- sessão (entrar / sair da tela) ---------------- */
function applySession(session) {
  var user = session && session.user ? session.user : null;
  if (user) {
    if (currentUid === user.id) return;
    currentUid = user.id;
    currentEmail = user.email || "";
    $("loginScreen").classList.add("hidden");
    $("appScreen").classList.remove("hidden");
    $("accountInfo").textContent = "Conectado. Suas rotas são salvas na sua conta.";
    $("lgSenha").value = "";
    loginMsg("");
    initMap();
    startGps();
    loadLocalRoutes();
    renderRoutes();
    checkDraft();
    syncRoutes(true);
  } else {
    currentUid = null;
    stopGps();
    stopTimer();
    releaseAwake();
    state = "idle";
    points = []; distM = 0; durS = 0;
    if (recLine) recLine.setLatLngs([]);
    clearGuide();
    clearDest();
    routes = []; selectedId = null;
    $("appScreen").classList.add("hidden");
    $("loginScreen").classList.remove("hidden");
  }
}

if (!sb) {
  $("loginScreen").classList.remove("hidden");
  if (!configOk) loginMsg("Falta configurar o Supabase: cole a URL e a chave no começo do código.", "err");
  else loginMsg("Não foi possível carregar o Supabase. Verifique a internet.", "err");
} else {
  sb.auth.onAuthStateChange(function (event, session) {
    setTimeout(function () { applySession(session); }, 0);
  });
  sb.auth.getSession().then(function (r) {
    if (r.data && r.data.session) applySession(r.data.session);
    else if (!currentUid) $("loginScreen").classList.remove("hidden");
  }).catch(function () { $("loginScreen").classList.remove("hidden"); });
}

/* ---------------- MAPA ---------------- */
function initMap() {
  if (map) { setTimeout(function () { map.invalidateSize(); }, 200); return; }
  map = L.map("map").setView([-18.9186, -48.2772], 13);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: "&copy; OpenStreetMap"
  }).addTo(map);
  recLine = L.polyline([], { color: "#c62828", weight: 6, opacity: 0.9 }).addTo(map);
  map.on("dragstart", function () { seguirGps = false; });
  setTimeout(function () { map.invalidateSize(); }, 200);
}

$("btnMyPos").onclick = function () {
  seguirGps = true;
  if (!map) return;
  if (lastLL) map.setView(lastLL, Math.max(map.getZoom(), 16));
  else toast("Ainda sem sinal de GPS.");
};

/* ---------------- GPS ---------------- */
function setGps(text, cls) {
  $("gpsText").textContent = text;
  $("gpsDot").className = "dot" + (cls ? " " + cls : "");
}
function startGps() {
  if (watchId !== null) return;
  if (!("geolocation" in navigator)) { setGps("Este aparelho não oferece GPS no navegador", "bad"); return; }
  watchId = navigator.geolocation.watchPosition(onPos, onPosErr, {
    enableHighAccuracy: true, maximumAge: 0, timeout: 20000
  });
}
function stopGps() {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
}
/* reinicia o GPS (o navegador costuma pausá-lo em segundo plano) */
function restartGps() {
  if (!currentUid) return;
  stopGps();
  startGps();
  try {
    navigator.geolocation.getCurrentPosition(onPos, function () {}, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 15000
    });
  } catch (e) {}
}
function onPosErr(err) {
  if (err.code === 1) setGps("Permissão de localização negada. Libere o GPS para este site.", "bad");
  else if (err.code === 2) setGps("Posição indisponível. Vá para um local aberto.", "bad");
  else setGps("Aguardando GPS", "");
}

function minDistToGuide(ll) {
  if (!guidePts || !guidePts.length) return null;
  var best = Infinity;
  for (var i = 0; i < guidePts.length; i++) {
    var d = haversine(ll, guidePts[i]);
    if (d < best) best = d;
  }
  return best;
}

function onPos(pos) {
  var lat = pos.coords.latitude, lng = pos.coords.longitude, acc = pos.coords.accuracy || 0;
  var ll = [lat, lng];
  lastLL = ll;
  if (!map) return;

  if (!meMarker) {
    meMarker = L.circleMarker(ll, { radius: 9, color: "#fff", weight: 3, fillColor: "#1565c0", fillOpacity: 1 }).addTo(map);
    accCircle = L.circle(ll, { radius: acc, color: "#1565c0", weight: 1, fillOpacity: 0.08 }).addTo(map);
  } else {
    meMarker.setLatLng(ll);
    accCircle.setLatLng(ll);
    accCircle.setRadius(acc);
  }
  if (firstFix && !guidePts && !destLayers.length && seguirGps) { map.setView(ll, 17); }
  firstFix = false;

  if (state === "recording") {
    setGps("Gravando · precisão ~" + Math.round(acc) + " m", "ok");
    if (acc <= MAX_ACC_M) {
      if (points.length === 0) {
        addPoint(ll);
      } else {
        var anterior = points[points.length - 1];
        var d = haversine(anterior, ll);
        if (d >= MIN_STEP_M) {
          distM += d;
          var novo = addPoint(ll);
          if (d >= GAP_M) preencherLacuna(anterior, novo, d);
        }
      }
      $("stDist").textContent = fmtKm(distM);
    }
    if (seguirGps) map.panTo(ll);
  } else {
    setGps("GPS ok · precisão ~" + Math.round(acc) + " m", "ok");
  }

  if (followActive && guidePts) {
    var md = minDistToGuide(ll);
    if (md !== null) {
      $("followText").textContent = "Seguindo: " + guideName + " · a " + Math.round(md) + " m do trajeto";
    }
    if (state !== "recording" && seguirGps) map.panTo(ll);
  }
}

function addPoint(ll) {
  var p = [Math.round(ll[0] * 1e6) / 1e6, Math.round(ll[1] * 1e6) / 1e6];
  points.push(p);
  recLine.addLatLng(ll);
  var now = Date.now();
  if (now - lastDraftMs > 3000) { saveDraft(); lastDraftMs = now; }
  return p;
}

/* Se o GPS ficou parado (segundo plano) e voltou longe do último ponto,
   completa o buraco seguindo as ruas em vez de ligar em linha reta. */
var GAP_M = 200;
function preencherLacuna(anterior, novo, retaM) {
  var url = "https://router.project-osrm.org/route/v1/driving/" +
    anterior[1] + "," + anterior[0] + ";" + novo[1] + "," + novo[0] +
    "?overview=full&geometries=geojson";
  fetch(url).then(function (r) {
    if (!r.ok) throw new Error("rota");
    return r.json();
  }).then(function (data) {
    if (!data || !data.routes || !data.routes.length) return;
    var rota = data.routes[0];
    if (rota.distance > retaM * 3 + 500) return; // desvio absurdo: mantém a linha reta
    var idx = points.indexOf(novo);
    if (idx < 1 || points[idx - 1] !== anterior) return;
    var meio = rota.geometry.coordinates.map(function (c) {
      return [Math.round(c[1] * 1e6) / 1e6, Math.round(c[0] * 1e6) / 1e6];
    }).slice(1, -1);
    if (!meio.length) return;
    Array.prototype.splice.apply(points, [idx, 0].concat(meio));
    distM += rota.distance - retaM;
    recLine.setLatLngs(points);
    $("stDist").textContent = fmtKm(distM);
    saveDraft();
  }).catch(function () {});
}

/* ---------------- tela ligada ---------------- */
function keepAwake() {
  try {
    if ("wakeLock" in navigator) {
      navigator.wakeLock.request("screen").then(function (w) {
        wakeLock = w;
        w.addEventListener("release", function () { if (wakeLock === w) wakeLock = null; });
      }).catch(function () {});
    }
  } catch (e) {}
}
function releaseAwake() {
  try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) {}
}

/* Ao sair do app (segundo plano) guarda tudo; ao voltar, religa tela e GPS. */
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
    if (state === "recording" || state === "finished") saveDraft();
  } else {
    if (state === "recording") {
      keepAwake();
      if (hiddenAt && Date.now() - hiddenAt > 30000) {
        toast("O navegador pausou o GPS com o app em segundo plano. Mantenha a tela ligada e o app aberto para não cortar o trajeto.", 6000);
      }
    }
    hiddenAt = 0;
    restartGps();
  }
});
window.addEventListener("pagehide", function () {
  if (state === "recording" || state === "finished") saveDraft();
});

/* ---------------- rascunho local ---------------- */
function draftKey() { return "tc_rascunho_" + currentUid; }
function saveDraft() {
  if (!currentUid) return;
  try {
    localStorage.setItem(draftKey(), JSON.stringify({
      points: points, distM: distM, startTs: startTs, durS: durS, state: state, savedAt: Date.now()
    }));
  } catch (e) {}
}
function clearDraft() {
  try { localStorage.removeItem(draftKey()); } catch (e) {}
}
/* Retoma sozinho (sem perguntar) quando o rascunho é recente. */
function checkDraft() {
  var d = null;
  try { d = JSON.parse(localStorage.getItem(draftKey()) || "null"); } catch (e) {}
  if (!d || !d.points || d.points.length < 2) return;

  var recente = d.savedAt && (Date.now() - d.savedAt) < 6 * 3600 * 1000;
  if (!recente) {
    var txt = d.state === "finished"
      ? "Há uma rota finalizada e ainda não salva (" + fmtKm(d.distM) + "). Deseja recuperá-la para salvar?"
      : "Há uma gravação antiga não finalizada (" + fmtKm(d.distM) + "). Deseja continuar de onde parou?";
    if (!confirm(txt)) { clearDraft(); return; }
  }

  points = d.points; distM = d.distM; startTs = d.startTs; durS = d.durS || 0;
  recLine.setLatLngs(points);
  $("stDist").textContent = fmtKm(distM);
  try { map.fitBounds(recLine.getBounds(), { padding: [30, 30] }); } catch (e) {}
  seguirGps = true;
  if (d.state === "finished") {
    state = "finished";
    $("stTime").textContent = fmtTime(durS);
    if (recente) toast("Rota finalizada recuperada. Dê um nome e salve.", 4000);
  } else {
    state = "recording";
    startTimer();
    keepAwake();
    if (recente) toast("Gravação retomada de onde parou.", 4000);
  }
  updateButtons();
}

/* ---------------- gravação ---------------- */
function startTimer() {
  stopTimer();
  timerId = setInterval(function () {
    $("stTime").textContent = fmtTime((Date.now() - startTs) / 1000);
  }, 1000);
  $("stTime").textContent = fmtTime((Date.now() - startTs) / 1000);
}
function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }

function updateButtons() {
  $("btnStart").disabled = state === "recording";
  $("btnFinish").disabled = state !== "recording";
  $("routeName").disabled = state !== "finished";
  $("btnSave").disabled = state !== "finished";
}

function resetTrack() {
  state = "idle";
  points = []; distM = 0; durS = 0; startTs = 0;
  stopTimer();
  releaseAwake();
  if (recLine) recLine.setLatLngs([]);
  $("stDist").textContent = "0,00 km";
  $("stTime").textContent = "00:00:00";
  $("routeName").value = "";
  clearDraft();
  updateButtons();
}

$("btnStart").onclick = function () {
  seguirGps = true;
  if (state === "finished" && !confirm("Existe uma rota finalizada que ainda não foi salva. Descartá-la e iniciar uma nova?")) return;
  resetTrack();
  state = "recording";
  startTs = Date.now();
  if (lastLL) addPoint(lastLL);
  startTimer();
  keepAwake();
  startGps();
  updateButtons();
  saveDraft();
  toast("Gravação iniciada");
};

$("btnFinish").onclick = function () {
  if (state !== "recording") return;
  durS = Math.round((Date.now() - startTs) / 1000);
  stopTimer();
  releaseAwake();
  $("stTime").textContent = fmtTime(durS);
  if (points.length < 2) {
    toast("Rota muito curta, nada foi gravado.");
    resetTrack();
    return;
  }
  state = "finished";
  saveDraft();
  updateButtons();
  try { map.fitBounds(recLine.getBounds(), { padding: [30, 30] }); } catch (e) {}
  $("routeName").focus();
  toast("Dê um nome à rota e toque em Salvar rota.");
};

$("btnSave").onclick = function () {
  if (state !== "finished") return;
  var nome = $("routeName").value.trim();
  if (!nome) { toast("Digite um nome para a rota."); return; }
  var r = {
    lid: "l" + Date.now() + Math.floor(Math.random() * 1000),
    cid: null,
    nome: nome,
    distM: Math.round(distM),
    durS: durS,
    pts: points.slice(),
    criado: new Date().toISOString()
  };
  routes.unshift(r);
  persistRoutes();
  resetTrack();
  renderRoutes();
  toast("Rota \"" + nome + "\" salva. Enviando para a nuvem...");
  syncRoutes(false);
};

/* ---------------- BUSCAR ENDEREÇO (barra no topo + sugestões) ---------------- */
function clearDest() {
  rotaSeq++;
  if (map) { for (var i = 0; i < destLayers.length; i++) map.removeLayer(destLayers[i]); }
  destLayers = [];
  chosenDest = null;
  var info = $("destInfo");
  if (info) { info.classList.add("hidden"); info.textContent = ""; }
}

function hideSuggestions() { $("sugList").innerHTML = ""; }

function pinIcon() {
  return L.divIcon({
    className: "pin-wrap",
    html: '<div class="pin"></div>',
    iconSize: [30, 30],
    iconAnchor: [15, 28]
  });
}

function nomeCurto(nome) { return String(nome).split(", ").slice(0, 3).join(", "); }

/* marca o destino no mapa na hora (mesmo sem GPS ou sem internet para a rota) */
function marcarDestino(dest, nome) {
  clearDest();
  var pino = L.marker(dest, { icon: pinIcon() }).addTo(map).bindTooltip(nomeCurto(nome));
  destLayers = [pino];
  chosenDest = { ll: dest, nome: nome };
  seguirGps = false;
  map.setView(dest, 16);
  var info = $("destInfo");
  info.textContent = "Destino: " + nomeCurto(nome);
  info.classList.remove("hidden");
}

$("btnDestClear").onclick = function () {
  clearDest();
  hideSuggestions();
  $("destInput").value = "";
  setMsg("destMsg", "");
};

$("destInput").addEventListener("keydown", function (ev) {
  if (ev.key === "Enter" || ev.keyCode === 13) {
    ev.preventDefault();
    clearTimeout(sugTimer);
    $("btnDestGo").onclick();
    this.blur();
  }
});

document.addEventListener("click", function (ev) {
  var barra = $("searchBar");
  if (barra && !barra.contains(ev.target)) hideSuggestions();
});

function viewbox() {
  if (!lastLL) return "";
  var d = 0.5;
  return "&viewbox=" + (lastLL[1] - d) + "," + (lastLL[0] + d) + "," + (lastLL[1] + d) + "," + (lastLL[0] - d);
}

function buscarSugestoes(q) {
  var minha = ++sugSeq;
  var url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&addressdetails=0&countrycodes=br&accept-language=pt-BR" + viewbox() + "&q=" + encodeURIComponent(q);
  fetch(url).then(function (r) {
    if (!r.ok) throw new Error("busca");
    return r.json();
  }).then(function (res) {
    if (minha !== sugSeq) return;
    var box = $("sugList");
    if (!res || !res.length) {
      box.innerHTML = '<div class="empty">Nenhuma sugestão. Tente rua, número e cidade.</div>';
      return;
    }
    var html = "";
    for (var i = 0; i < res.length; i++) {
      var nome = res[i].display_name || "";
      var partes = nome.split(", ");
      var titulo = partes.slice(0, 2).join(", ");
      var resto = partes.slice(2, 5).join(", ");
      html += '<div class="sug" data-lat="' + esc(res[i].lat) + '" data-lon="' + esc(res[i].lon) + '" data-nome="' + esc(nome) + '">' +
        esc(titulo) + '<small>' + esc(resto) + '</small></div>';
    }
    box.innerHTML = html;
  }).catch(function () {
    if (minha !== sugSeq) return;
    $("sugList").innerHTML = '<div class="empty">Sem internet para buscar sugestões.</div>';
  });
}

$("destInput").addEventListener("input", function () {
  chosenDest = null;
  var q = this.value.trim();
  clearTimeout(sugTimer);
  if (q.length < 3) { hideSuggestions(); return; }
  sugTimer = setTimeout(function () { buscarSugestoes(q); }, 700);
});

$("sugList").addEventListener("click", function (ev) {
  var el = ev.target;
  while (el && el !== this && !(el.getAttribute && el.getAttribute("data-lat"))) el = el.parentNode;
  if (!el || el === this) return;
  var ll = [parseFloat(el.getAttribute("data-lat")), parseFloat(el.getAttribute("data-lon"))];
  var nome = el.getAttribute("data-nome");
  $("destInput").value = nomeCurto(nome);
  hideSuggestions();
  tracarRota(ll, nome);
});

function tracarRota(dest, nomeLocal) {
  if (!map) return;
  marcarDestino(dest, nomeLocal);
  if (!lastLL) {
    setMsg("destMsg", "Destino marcado no mapa. Aguarde o ponto azul (GPS) aparecer para traçar o caminho.", "err");
    return;
  }
  var origem = lastLL.slice();
  var meu = ++rotaSeq;
  setMsg("destMsg", "Traçando o melhor caminho...", "");
  var rotaUrl = "https://router.project-osrm.org/route/v1/driving/" +
    origem[1] + "," + origem[0] + ";" + dest[1] + "," + dest[0] +
    "?overview=full&geometries=geojson";
  fetch(rotaUrl).then(function (r) {
    if (!r.ok) throw new Error("rota");
    return r.json();
  }).then(function (data) {
    if (meu !== rotaSeq) return; // o usuário limpou ou escolheu outro destino
    if (!data || !data.routes || !data.routes.length) {
      setMsg("destMsg", "O destino está marcado, mas não foi possível traçar o caminho até lá.", "err");
      return;
    }
    var rota = data.routes[0];
    var pts = rota.geometry.coordinates.map(function (c) { return [c[1], c[0]]; });
    var linha = L.polyline(pts, { color: "#d32f2f", weight: 7, opacity: 0.9 }).addTo(map);
    destLayers.push(linha);
    seguirGps = false;
    map.fitBounds(linha.getBounds(), { padding: [40, 40] });
    var info = $("destInfo");
    info.textContent = "Destino: " + nomeCurto(nomeLocal) + " · " + fmtKm(rota.distance) + " · cerca de " + Math.round(rota.duration / 60) + " min (caminho de carro)";
    info.classList.remove("hidden");
    setMsg("destMsg", "Rota traçada em vermelho. Confira sempre as placas e as restrições da via.", "ok");
    window.scrollTo(0, 0);
  }).catch(function () {
    if (meu !== rotaSeq) return;
    setMsg("destMsg", "O destino está marcado, mas faltou internet ou o serviço de rotas está indisponível. Tente de novo.", "err");
  });
}

$("btnDestGo").onclick = function () {
  if (chosenDest) { hideSuggestions(); tracarRota(chosenDest.ll, chosenDest.nome); return; }
  var q = $("destInput").value.trim();
  if (!q) { setMsg("destMsg", "Digite um endereço.", "err"); return; }
  setMsg("destMsg", "Procurando o endereço...", "");
  var url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&accept-language=pt-BR" + viewbox() + "&q=" + encodeURIComponent(q);
  fetch(url).then(function (r) {
    if (!r.ok) throw new Error("busca");
    return r.json();
  }).then(function (res) {
    if (!res || !res.length) {
      setMsg("destMsg", "Endereço não encontrado. Tente com rua, número e cidade.", "err");
      return;
    }
    hideSuggestions();
    tracarRota([parseFloat(res[0].lat), parseFloat(res[0].lon)], res[0].display_name || q);
  }).catch(function () {
    setMsg("destMsg", "Sem internet ou serviço indisponível. Tente de novo em instantes.", "err");
  });
};

/* ---------------- rotas salvas (local + nuvem) ---------------- */
function routesKey() { return "tc_rotas_" + currentUid; }
function loadLocalRoutes() {
  try { routes = JSON.parse(localStorage.getItem(routesKey()) || "[]"); } catch (e) { routes = []; }
  if (!Array.isArray(routes)) routes = [];
}
function persistRoutes() {
  try { localStorage.setItem(routesKey(), JSON.stringify(routes)); } catch (e) {
    toast("Sem espaço para guardar no aparelho.");
  }
}
function sortRoutes() {
  routes.sort(function (a, b) { return String(b.criado).localeCompare(String(a.criado)); });
}

function renderRoutes() {
  var box = $("routeList");
  if (!routes.length) {
    box.innerHTML = '<div class="empty">Nenhuma rota salva ainda.</div>';
  } else {
    var html = "";
    for (var i = 0; i < routes.length; i++) {
      var r = routes[i];
      var dt = "";
      try { dt = new Date(r.criado).toLocaleString("pt-BR"); } catch (e) {}
      html += '<div class="ritem' + (r.lid === selectedId ? " sel" : "") + '" data-id="' + esc(r.lid) + '">' +
        '<b>' + esc(r.nome) + '</b>' +
        '<span>' + fmtKm(r.distM || 0) + ' · ' + fmtTime(r.durS || 0) + ' · ' + esc(dt) + '</span><br>' +
        '<span>' + (r.cid ? "☁ na nuvem" : "⏳ só neste aparelho (toque em Sincronizar)") + '</span>' +
        '</div>';
    }
    box.innerHTML = html;
  }
  $("btnOpen").disabled = !selectedId;
  $("btnDelete").disabled = !selectedId;
}

$("routeList").addEventListener("click", function (ev) {
  var el = ev.target;
  while (el && el !== this && !(el.getAttribute && el.getAttribute("data-id"))) el = el.parentNode;
  if (!el || el === this) return;
  selectedId = el.getAttribute("data-id");
  renderRoutes();
  var r = findRoute(selectedId);
  if (r) setMsg("routesMsg", "Selecionada: " + r.nome, "");
});

function findRoute(lid) {
  for (var i = 0; i < routes.length; i++) if (routes[i].lid === lid) return routes[i];
  return null;
}

try { var savedMode = localStorage.getItem("tc_modo"); if (savedMode) $("openMode").value = savedMode; } catch (e) {}
$("openMode").onchange = function () {
  try { localStorage.setItem("tc_modo", $("openMode").value); } catch (e) {}
};

/* ---------------- abrir rota no mapa ---------------- */
function clearGuide() {
  if (map) { for (var i = 0; i < guideLayers.length; i++) map.removeLayer(guideLayers[i]); }
  guideLayers = []; guidePts = null; guideName = ""; followActive = false;
  $("followInfo").classList.add("hidden");
}
$("btnStopFollow").onclick = function () { clearGuide(); };

$("btnOpen").onclick = function () {
  var r = findRoute(selectedId);
  if (!r || !r.pts || r.pts.length < 2) { toast("Rota sem pontos."); return; }
  clearGuide();
  var follow = $("openMode").value === "seguir";
  var line = L.polyline(r.pts, {
    color: "#1565c0", weight: 6, opacity: 0.8, dashArray: follow ? "10 10" : null
  }).addTo(map);
  var a = L.circleMarker(r.pts[0], { radius: 8, color: "#fff", weight: 2, fillColor: "#1f9d55", fillOpacity: 1 }).addTo(map).bindTooltip("Início");
  var b = L.circleMarker(r.pts[r.pts.length - 1], { radius: 8, color: "#fff", weight: 2, fillColor: "#c62828", fillOpacity: 1 }).addTo(map).bindTooltip("Fim");
  guideLayers = [line, a, b];
  guidePts = r.pts;
  guideName = r.nome;
  followActive = follow;
  seguirGps = follow;
  map.fitBounds(line.getBounds(), { padding: [30, 30] });
  if (follow) {
    $("followText").textContent = "Seguindo: " + r.nome;
    $("followInfo").classList.remove("hidden");
    setMsg("routesMsg", "Siga a linha azul tracejada. Você também pode gravar enquanto segue.", "ok");
  } else {
    setMsg("routesMsg", "Mostrando a rota \"" + r.nome + "\" no mapa.", "ok");
  }
  window.scrollTo(0, 0);
};

$("btnDelete").onclick = function () {
  var r = findRoute(selectedId);
  if (!r) return;
  if (!confirm("Excluir a rota \"" + r.nome + "\"? Isso não pode ser desfeito.")) return;
  var finish = function () {
    routes = routes.filter(function (x) { return x.lid !== r.lid; });
    selectedId = null;
    persistRoutes();
    renderRoutes();
    setMsg("routesMsg", "Rota excluída.", "ok");
  };
  if (r.cid && sb) {
    sb.from("rotas").delete().eq("id", r.cid).then(function (res) {
      if (res.error) { toast("Erro ao excluir na nuvem: " + res.error.message, 5000); return; }
      finish();
    }).catch(function (e) { toast("Sem internet para excluir na nuvem.", 4000); });
  } else {
    finish();
  }
};

/* ---------------- sincronizar com a nuvem ---------------- */
$("btnSync").onclick = function () { syncRoutes(false); };

function syncRoutes(silent) {
  if (!sb || !currentUid || syncing) return;
  syncing = true;
  if (!silent) setMsg("cloudMsg", "Sincronizando...", "");

  var pending = routes.filter(function (r) { return !r.cid; });
  var chain = Promise.resolve();

  pending.forEach(function (r) {
    chain = chain.then(function () {
      return sb.from("rotas").insert({
        nome: r.nome, distancia_m: r.distM, duracao_s: r.durS, pontos: r.pts
      }).select("id").single().then(function (res) {
        if (res.error) throw res.error;
        r.cid = res.data.id;
        persistRoutes();
      });
    });
  });

  chain.then(function () {
    return sb.from("rotas")
      .select("id,nome,distancia_m,duracao_s,pontos,criado_em")
      .order("criado_em", { ascending: false });
  }).then(function (res) {
    if (res.error) throw res.error;
    var rows = res.data || [];
    var known = {}, cloudIds = {};
    routes.forEach(function (r) { if (r.cid) known[r.cid] = true; });
    rows.forEach(function (row) {
      cloudIds[row.id] = true;
      if (!known[row.id]) {
        routes.push({
          lid: "c" + row.id, cid: row.id, nome: row.nome,
          distM: row.distancia_m, durS: row.duracao_s,
          pts: row.pontos, criado: row.criado_em
        });
      }
    });
    routes = routes.filter(function (r) { return !r.cid || cloudIds[r.cid]; });
    if (selectedId && !findRoute(selectedId)) selectedId = null;
    sortRoutes();
    persistRoutes();
    renderRoutes();
    setMsg("cloudMsg", "Sincronizado. " + routes.length + " rota(s) na sua conta.", "ok");
    if (pending.length) toast("☁ " + pending.length + " rota(s) enviada(s) para a nuvem");
  }).catch(function (e) {
    var m = (e && e.message) ? e.message : "erro desconhecido";
    if (/failed to fetch|network/i.test(m)) m = "sem internet. As rotas continuam guardadas no aparelho.";
    else if (/relation .*rotas|does not exist|schema cache/i.test(m)) m = "a tabela 'rotas' não existe no Supabase. Rode o SQL de criação.";
    setMsg("cloudMsg", "Não foi possível sincronizar: " + m, "err");
    renderRoutes();
  }).then(function () { syncing = false; });
}

window.addEventListener("beforeunload", function () {
  if (state === "recording" || state === "finished") saveDraft();
});

updateButtons();
})();