'use strict';

// Usado pela tela e pela API para manter o arredondamento em centavos.
(function (raiz) {
  function percentual(valor) {
    return Math.min(Math.max(Number(valor) || 0, 0), 100);
  }

  function calcularValoresVenda(itens, descontoManual, descontoCondicao, recebido = 0) {
    const subtotal = itens.reduce((soma, item) =>
      soma + Math.round(Number(item.preco) * 100) * Number(item.quantidade), 0);
    const descontoManualCentavos = Math.round(subtotal * percentual(descontoManual) / 100);
    const baseCondicao = subtotal - descontoManualCentavos;
    const descontoCondicaoCentavos = Math.round(baseCondicao * percentual(descontoCondicao) / 100);
    const total = baseCondicao - descontoCondicaoCentavos;
    const recebidoCentavos = Math.round(Number(recebido) * 100);
    return {
      subtotal: subtotal / 100,
      descontoManual: descontoManualCentavos / 100,
      descontoCondicao: descontoCondicaoCentavos / 100,
      desconto: (descontoManualCentavos + descontoCondicaoCentavos) / 100,
      total: total / 100,
      recebido: recebidoCentavos / 100,
      troco: Math.max(recebidoCentavos - total, 0) / 100
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = calcularValoresVenda;
  } else {
    raiz.calcularValoresVenda = calcularValoresVenda;
  }
})(globalThis);
