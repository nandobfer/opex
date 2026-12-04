import { MURAL_ERRORS_PER_LOAD, MURAL_MAX_PENDING_UPDATES, MURAL_PENDING_UPDATES_ERROR } from "./limits"

/**
 * SDK `window.opex` injetado no documento de cada mural (OPE-255, módulo PURO): JavaScript puro, num `<script>`
 * antes do HTML do agente. O próprio SDK cria o `MessageChannel` e entrega uma ponta à página junto com o `ready`
 * (só para a origem exata do Opex); dali em diante tudo vai por essa porta, que pertence a ESTE documento — um
 * documento que tome o lugar do mural não tem a outra ponta. Toda mensagem leva o token daquele carregamento:
 *
 * - `opex.onChange(fn)`: chamado já com os dados atuais e a cada mudança (`{ revision, source }`); devolve o cancelar;
 * - `opex.data` / `opex.revision`;
 * - `opex.update(ops)`: pede à página que grave as operações (Promise `{ ok, revision }` ou `{ ok: false, error }`);
 * - `opex.resize()`: mede a altura (também automático, por `ResizeObserver`);
 * - `opex.open(url)`: abre um link em nova aba; os `<a href>` sem `target` também abrem em nova aba.
 *
 * Erros (`error`, `unhandledrejection` e exceções nos `onChange`) voltam à página, sem repetir e no máximo
 * `MURAL_ERRORS_PER_LOAD` por carregamento.
 */

export function muralSdkSource(input: { token: string; parentOrigin: string }): string {
    return `(function () {
  "use strict";
  var TOKEN = ${JSON.stringify(input.token)};
  var ORIGIN = ${JSON.stringify(input.parentOrigin)};
  var MAX_ERRORS = ${MURAL_ERRORS_PER_LOAD};
  var MAX_PENDING = ${MURAL_MAX_PENDING_UPDATES};
  var PENDING_ERROR = ${JSON.stringify(MURAL_PENDING_UPDATES_ERROR)};
  var listeners = [];
  var pending = {};
  var inFlight = 0;
  var seq = 0;
  var ready = false;
  var errors = 0;
  var seen = {};
  var lastHeight = -1;
  var channel = new MessageChannel();
  var port = channel.port1;
  /** Envia pela porta; devolve false quando não conseguiu (quem espera resposta resolve com erro). */
  function post(message) {
    message.token = TOKEN;
    try { port.postMessage(message); return true; } catch (e) { return false; }
  }
  function report(kind, message, source, line, column, stack) {
    var key = kind + "|" + message + "|" + line + "|" + column;
    if (seen[key] || errors >= MAX_ERRORS) return;
    seen[key] = true;
    errors++;
    post({ type: "error", kind: kind, message: String(message || "Erro desconhecido").slice(0, 5000), source: source ? String(source).slice(0, 2000) : null, line: typeof line === "number" ? line : null, column: typeof column === "number" ? column : null, stack: stack ? String(stack).slice(0, 10000) : null });
  }
  function call(fn, data, info) {
    try { fn(data, info); } catch (e) { report("error", e && e.message ? e.message : String(e), "onChange", null, null, e && e.stack); }
  }
  function measure() {
    var body = document.body;
    if (!body) return;
    var height = Math.ceil(Math.max(body.scrollHeight, body.getBoundingClientRect().height));
    if (Math.abs(height - lastHeight) < 1) return;
    lastHeight = height;
    post({ type: "resize", height: height });
  }
  function openUrl(url) {
    var href = String(url || "");
    if (!/^https?:\\/\\//i.test(href)) return;
    var opened = null;
    try { opened = window.open(href, "_blank", "noopener,noreferrer"); } catch (e) {}
    if (!opened) post({ type: "open", url: href });
  }
  var api = {
    data: null,
    revision: 0,
    onChange: function (fn) {
      if (typeof fn !== "function") return function () {};
      listeners.push(fn);
      if (ready) call(fn, api.data, { revision: api.revision, source: "init" });
      return function () { listeners = listeners.filter(function (item) { return item !== fn; }); };
    },
    update: function (ops) {
      return new Promise(function (resolve) {
        if (inFlight >= MAX_PENDING) { resolve({ ok: false, error: PENDING_ERROR }); return; }
        var id = String(++seq);
        pending[id] = resolve;
        inFlight++;
        if (!post({ type: "update", requestId: id, ops: ops })) {
          delete pending[id];
          inFlight--;
          resolve({ ok: false, error: "Não foi possível enviar a alteração: as operações precisam ser JSON simples (sem funções nem elementos da página)." });
        }
      });
    },
    resize: measure,
    open: openUrl
  };
  Object.defineProperty(window, "opex", { value: api, writable: false, configurable: false });
  function receive(message) {
    if (!message || message.token !== TOKEN) return;
    if (message.type === "data") {
      api.data = message.data;
      api.revision = message.revision;
      ready = true;
      var info = { revision: message.revision, source: message.source || "agent" };
      listeners.slice().forEach(function (fn) { call(fn, api.data, info); });
      setTimeout(measure, 0);
    } else if (message.type === "result") {
      var resolve = pending[message.requestId];
      if (resolve) { delete pending[message.requestId]; inFlight--; resolve(message.result); }
    }
  }
  port.onmessage = function (portEvent) { receive(portEvent.data); };
  window.addEventListener("error", function (event) {
    report("error", event.message, event.filename, event.lineno, event.colno, event.error && event.error.stack);
  });
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason;
    report("unhandledrejection", reason && reason.message ? reason.message : String(reason), null, null, null, reason && reason.stack);
  });
  document.addEventListener("click", function (event) {
    var target = event.target;
    var anchor = target && target.closest ? target.closest("a[href]") : null;
    if (!anchor || event.defaultPrevented) return;
    var href = anchor.getAttribute("href") || "";
    if (href.charAt(0) === "#" || /^javascript:/i.test(href)) return;
    event.preventDefault();
    openUrl(anchor.href);
  });
  document.addEventListener("DOMContentLoaded", function () {
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(measure).observe(document.body);
    measure();
  });
  window.addEventListener("load", measure);
  try { window.parent.postMessage({ type: "ready", token: TOKEN }, ORIGIN, [channel.port2]); } catch (e) {}
})();`
}
