require('dotenv').config();

const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');
const crypto = require('crypto');
const calcularValoresVenda = require('../calculo-venda');

const app = express();

app.use(cors());
app.use(express.json());

// Normaliza somente textos cadastrais recebidos; não atualiza registros em lote.
const camposTextoCadastro = new Set([
  'nome', 'produto', 'marca', 'categoria', 'unidade', 'descricao', 'pais', 'sigla',
  'estado', 'uf', 'cidade', 'cargo', 'funcionario', 'apelido', 'tipo', 'genero',
  'email', 'endereco', 'complemento', 'bairro', 'rg', 'cnh', 'carteiraTrabalho',
  'formaPagamento', 'numero'
]);
app.use('/api', (req, _res, next) => {
  if (['POST', 'PUT'].includes(req.method) && req.body && !req.path.startsWith('/vendas')) {
    for (const [chave, valor] of Object.entries(req.body)) {
      if (camposTextoCadastro.has(chave) && typeof valor === 'string') req.body[chave] = valor.toLocaleUpperCase('pt-BR');
    }
    if (req.body.tipo === 'PESSOA JURÍDICA') req.body.genero = '';
  }
  next();
});

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'sistema_venda_simples',
  port: Number(process.env.DB_PORT) || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

function toNull(value) {
  return value === undefined || value === null || value === '' ? null : value;
}

function toNumberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function toMoney(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function agruparQuantidadesEstoque(itens, campoProduto) {
  const quantidades = new Map();

  for (const item of itens) {
    const codigo = Number(item?.[campoProduto]);
    const quantidade = Number(item?.quantidade);

    if (!Number.isInteger(codigo) || codigo < 1 || codigo > 2147483647 ||
        !Number.isInteger(quantidade) || quantidade < 1 || quantidade > 2147483647) {
      return null;
    }

    const acumulado = (quantidades.get(codigo) || 0) + quantidade;
    if (acumulado > 2147483647) return null;

    quantidades.set(codigo, acumulado);
  }

  return [...quantidades.entries()].sort(([a], [b]) => a - b);
}

function normalizarUnidade(value) {
  const unidade = String(value || 'UN').trim().toUpperCase();
  return unidade ? unidade.slice(0, 3) : 'UN';
}

async function obterOuCriarCategoria(conexao, categoria) {
  if (!categoria || !categoria.trim()) {
    return null;
  }

  const nomeCategoria = categoria.trim();

  await conexao.query(
    'INSERT IGNORE INTO categorias (nome) VALUES (?)',
    [nomeCategoria]
  );

  const [linhas] = await conexao.query(
    'SELECT id_categoria FROM categorias WHERE nome = ?',
    [nomeCategoria]
  );

  return linhas[0]?.id_categoria || null;
}

app.get('/', (_req, res) => {
  res.json({ mensagem: 'API do Sistema de Vendas Simples funcionando.' });
});

app.get('/api', (_req, res) => {
  res.json({
    mensagem: 'API do Sistema de Vendas Simples funcionando.',
    rotas: [
      '/api/teste-banco',
      '/api/produtos',
      '/api/clientes',
      '/api/fornecedores',
      '/api/funcionarios',
      '/api/paises',
      '/api/estados',
      '/api/cidades',
      '/api/cargos',
      '/api/condicoes-pagamento',
      '/api/categorias',
      '/api/vendas'
    ]
  });
});

app.get('/api/teste-banco', async (_req, res) => {
  try {
    const [linhas] = await pool.query('SELECT NOW() AS dataServidor');
    res.json({ conectado: true, dataServidor: linhas[0].dataServidor });
  } catch (erro) {
    res.status(500).json({ conectado: false, erro: erro.message });
  }
});

/* =========================
   LISTAS AUXILIARES
   ========================= */

app.get('/api/paises', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT id_pais AS codigo, pais, sigla
      FROM paises
      ORDER BY pais
    `);
    res.json(linhas);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/paises', async (req, res) => {
  const { pais, sigla } = req.body;
  if (!pais) return res.status(400).json({ erro: 'Informe o país.' });

  try {
    const [resultado] = await pool.query(
      'INSERT INTO paises (pais, sigla) VALUES (?, ?)',
      [pais, sigla || '']
    );
    res.status(201).json({ codigo: resultado.insertId, pais, sigla });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.put('/api/paises/:codigo', async (req, res) => {
  const { pais, sigla } = req.body;
  try {
    await pool.query(
      'UPDATE paises SET pais = ?, sigla = ? WHERE id_pais = ?',
      [pais, sigla || '', req.params.codigo]
    );
    res.json({ mensagem: 'País atualizado com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/paises/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM paises WHERE id_pais = ?',
      [req.params.codigo]
    );

    res.json({
      mensagem: 'País excluído com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.get('/api/estados', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        e.id_estado AS codigo,
        e.estado,
        e.uf,
        e.id_pais AS idPais,
        p.pais
      FROM estados e
      INNER JOIN paises p ON p.id_pais = e.id_pais
      ORDER BY e.estado
    `);
    res.json(linhas);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/estados', async (req, res) => {
  const { estado, uf, idPais } = req.body;
  if (!estado || !uf || !idPais) {
    return res.status(400).json({ erro: 'Informe país, estado e UF.' });
  }

  try {
    const [resultado] = await pool.query(
      'INSERT INTO estados (estado, uf, id_pais) VALUES (?, ?, ?)',
      [estado, uf, idPais]
    );
    res.status(201).json({ codigo: resultado.insertId, estado, uf, idPais });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.put('/api/estados/:codigo', async (req, res) => {
  const { estado, uf, idPais } = req.body;
  try {
    await pool.query(
      'UPDATE estados SET estado = ?, uf = ?, id_pais = ? WHERE id_estado = ?',
      [estado, uf, idPais, req.params.codigo]
    );
    res.json({ mensagem: 'Estado atualizado com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/estados/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM estados WHERE id_estado = ?',
      [req.params.codigo]
    );

    res.json({
      mensagem: 'Estado excluído com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.get('/api/cidades', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        c.id_cidade AS codigo,
        c.cidade,
        c.ddd,
        c.id_estado AS idEstado,
        e.estado,
        e.uf,
        c.data_cadastro AS dataCadastro,
        c.data_alteracao AS dataAlteracao
      FROM cidades c
      LEFT JOIN estados e ON e.id_estado = c.id_estado
      ORDER BY c.id_cidade
    `);

    res.json(linhas);
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.post('/api/cidades', async (req, res) => {
  const { idEstado, cidade, ddd } = req.body;

  if (!idEstado || !cidade) {
    return res.status(400).json({
      erro: 'Informe estado e cidade.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO cidades (
        id_estado,
        cidade,
        ddd
      ) VALUES (?, ?, ?)
      `,
      [
        idEstado,
        String(cidade).trim().toUpperCase(),
        String(ddd || '').trim()
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      idEstado,
      cidade,
      ddd
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/cidades/:codigo', async (req, res) => {
  const { idEstado, cidade, ddd } = req.body;

  if (!idEstado || !cidade) {
    return res.status(400).json({
      erro: 'Informe estado e cidade.'
    });
  }

  try {
    await pool.query(
      `
      UPDATE cidades
      SET id_estado = ?, cidade = ?, ddd = ?
      WHERE id_cidade = ?
      `,
      [
        idEstado,
        String(cidade).trim().toUpperCase(),
        String(ddd || '').trim(),
        req.params.codigo
      ]
    );

    res.json({
      mensagem: 'Cidade atualizada com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.delete('/api/cidades/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM cidades WHERE id_cidade = ?',
      [req.params.codigo]
    );

    res.json({
      mensagem: 'Cidade excluída com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.get('/api/cargos', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT id_cargo AS codigo, cargo AS cargo
      FROM cargos
      ORDER BY cargo
    `);
    res.json(linhas);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/cargos', async (req, res) => {
  const { cargo } = req.body;
  if (!cargo) return res.status(400).json({ erro: 'Informe o cargo.' });

  try {
    const [resultado] = await pool.query(
      'INSERT INTO cargos (cargo) VALUES (?)',
      [cargo]
    );
    res.status(201).json({ codigo: resultado.insertId, cargo });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.put('/api/cargos/:codigo', async (req, res) => {
  const { cargo } = req.body;
  try {
    await pool.query('UPDATE cargos SET cargo = ? WHERE id_cargo = ?', [cargo, req.params.codigo]);
    res.json({ mensagem: 'Cargo atualizado com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/cargos/:codigo', async (req, res) => {
  try {
    const [resultado] = await pool.query(
      'DELETE FROM cargos WHERE id_cargo = ?',
      [req.params.codigo]
    );

    if (resultado.affectedRows === 0) {
      return res.status(404).json({
        erro: 'Cargo não encontrado.'
      });
    }

    res.json({
      mensagem: 'Cargo excluído com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

/* =========================
   PARCELAS
   ========================= */

app.get('/api/parcelas', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        id_parcela AS codigo,
        descricao,
        quantidade,
        ativo
      FROM parcelas
      ORDER BY id_parcela
    `);

    res.json(linhas.map(item => ({
      ...item,
      ativo: Boolean(item.ativo)
    })));
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.post('/api/parcelas', async (req, res) => {
  const { descricao, quantidade, ativo } = req.body;

  if (!descricao || !quantidade) {
    return res.status(400).json({
      erro: 'Informe descrição e quantidade de parcelas.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO parcelas (
        descricao,
        quantidade,
        ativo
      ) VALUES (?, ?, ?)
      `,
      [
        descricao.trim(),
        Number(quantidade) || 1,
        ativo === false ? 0 : 1
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      descricao,
      quantidade,
      ativo
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/parcelas/:codigo', async (req, res) => {
  const { descricao, quantidade, ativo } = req.body;

  try {
    await pool.query(
      `
      UPDATE parcelas
      SET descricao = ?, quantidade = ?, ativo = ?
      WHERE id_parcela = ?
      `,
      [
        String(descricao || '').trim(),
        Number(quantidade) || 1,
        ativo === false ? 0 : 1,
        req.params.codigo
      ]
    );

    res.json({
      mensagem: 'Parcela atualizada com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.delete('/api/parcelas/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM parcelas WHERE id_parcela = ?',
      [req.params.codigo]
    );

    res.json({
      mensagem: 'Parcela excluída com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.get('/api/condicoes-pagamento', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT c.id_condicao_pagamento AS codigo, c.descricao, c.parcelas, c.ativo,
             c.multa_percentual AS multaPercentual, c.juros_percentual AS jurosPercentual,
             c.desconto_percentual AS descontoPercentual,
             p.numero_parcela AS numeroParcela, p.dias, p.percentual,
             p.forma_pagamento AS formaPagamento
      FROM condicoes_pagamento c
      LEFT JOIN condicoes_pagamento_parcelas p
        ON p.id_condicao_pagamento = c.id_condicao_pagamento
      ORDER BY c.id_condicao_pagamento, p.numero_parcela
    `);

    const condicoes = new Map();
    for (const linha of linhas) {
      const { codigo, descricao, parcelas, ativo, numeroParcela, dias,
        percentual, formaPagamento, multaPercentual, jurosPercentual, descontoPercentual } = linha;

      if (!condicoes.has(codigo)) {
        condicoes.set(codigo, {
          codigo, descricao, parcelas, ativo: Boolean(ativo),
          multaPercentual: Number(multaPercentual), jurosPercentual: Number(jurosPercentual),
          descontoPercentual: Number(descontoPercentual), parcelasDetalhadas: []
        });
      }

      if (numeroParcela !== null) {
        condicoes.get(codigo).parcelasDetalhadas.push({
          numeroParcela, dias, percentual: Number(percentual), formaPagamento
        });
      }
    }

    res.json([...condicoes.values()]);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

async function salvarCondicaoComParcelas(req, res) {
  const { parcelas, ativo, parcelasDetalhadas } = req.body;
  const descricao = String(req.body.descricao || '').trim();
  const codigo = req.params.codigo;
  const temDetalhes = parcelasDetalhadas !== undefined;
  const percentuais = ['multaPercentual', 'jurosPercentual', 'descontoPercentual']
    .map(campo => req.body[campo] == null ? null : Number(req.body[campo]));

  if (percentuais.some(valor => valor !== null && (!Number.isFinite(valor) || valor < 0 || valor > 100))) {
    return res.status(400).json({ erro: 'Os percentuais de multa, juros e desconto devem estar entre 0 e 100.' });
  }

  if (!descricao || descricao.length > 80) {
    return res.status(400).json({ erro: 'Informe uma condição de até 80 caracteres.' });
  }

  if (temDetalhes && (!Array.isArray(parcelasDetalhadas) || !parcelasDetalhadas.length)) {
    return res.status(400).json({ erro: 'Adicione pelo menos uma parcela.' });
  }

  const numeros = new Set();
  let somaPercentuais = 0;

  for (const parcela of parcelasDetalhadas || []) {
    const percentual = Math.round(Number(parcela?.percentual) * 100);
    const forma = parcela?.formaPagamento;

    if (!Number.isInteger(parcela?.numeroParcela) || parcela.numeroParcela < 1 ||
        numeros.has(parcela.numeroParcela) || !Number.isInteger(parcela.dias) ||
        parcela.dias < 0 || !Number.isFinite(percentual) ||
        percentual <= 0 || percentual > 10000 ||
        typeof forma !== 'string' || !forma.trim() || forma.trim().length > 80) {
      return res.status(400).json({
        erro: 'Revise os números, dias, percentuais e formas das parcelas.'
      });
    }

    numeros.add(parcela.numeroParcela);
    somaPercentuais += percentual;
  }

  if (temDetalhes && Math.abs(somaPercentuais - 10000) > 5) {
    return res.status(400).json({ erro: 'O total das parcelas precisa fechar 100%.' });
  }

  let conexao;
  try {
    conexao = await pool.getConnection();
    await conexao.beginTransaction();

    const quantidade = temDetalhes ? parcelasDetalhadas.length : Number(parcelas) || 1;
    const dados = [descricao, quantidade, ativo === false ? 0 : 1];
    let id = codigo;

    if (codigo) {
      const [resultado] = await conexao.query(
        `UPDATE condicoes_pagamento
         SET descricao = ?, parcelas = ?, ativo = ?, multa_percentual = COALESCE(?, multa_percentual),
             juros_percentual = COALESCE(?, juros_percentual),
             desconto_percentual = COALESCE(?, desconto_percentual)
         WHERE id_condicao_pagamento = ?`, [...dados, ...percentuais, codigo]
      );
      if (!resultado.affectedRows) {
        await conexao.rollback();
        return res.status(404).json({ erro: 'Condição não encontrada.' });
      }
    } else {
      const [resultado] = await conexao.query(
        `INSERT INTO condicoes_pagamento
           (descricao, parcelas, ativo, multa_percentual, juros_percentual, desconto_percentual)
         VALUES (?, ?, ?, ?, ?, ?)`, [...dados, ...percentuais.map(valor => valor ?? 0)]
      );
      id = resultado.insertId;
    }

    if (temDetalhes) {
      await conexao.query(
        'DELETE FROM condicoes_pagamento_parcelas WHERE id_condicao_pagamento = ?', [id]
      );

      const valores = parcelasDetalhadas.map(parcela => [
        id, parcela.numeroParcela, parcela.dias, parcela.percentual,
        parcela.formaPagamento.trim()
      ]);

      await conexao.query(
        `INSERT INTO condicoes_pagamento_parcelas
          (id_condicao_pagamento, numero_parcela, dias, percentual, forma_pagamento)
         VALUES ?`, [valores]
      );
    }

    await conexao.commit();
    res.status(codigo ? 200 : 201).json({
      codigo: Number(id), descricao, parcelas: quantidade, ativo: ativo !== false,
      mensagem: 'Condição de pagamento salva com sucesso.'
    });
  } catch (erro) {
    if (conexao) await conexao.rollback();
    res.status(500).json({ erro: erro.message });
  } finally {
    conexao?.release();
  }
}

app.post('/api/condicoes-pagamento', salvarCondicaoComParcelas);
app.put('/api/condicoes-pagamento/:codigo', salvarCondicaoComParcelas);

app.delete('/api/condicoes-pagamento/:codigo', async (req, res) => {
  try {
    await pool.query('DELETE FROM condicoes_pagamento WHERE id_condicao_pagamento = ?', [req.params.codigo]);
    res.json({ mensagem: 'Condição excluída com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

/* =========================
   FORMAS DE PAGAMENTO
   ========================= */

app.get('/api/formas-pagamento', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        id_forma_pagamento AS codigo,
        forma_pagamento AS formaPagamento,
        ativo,
        data_cadastro AS dataCadastro,
        data_alteracao AS dataAlteracao
      FROM formas_pagamento
      ORDER BY id_forma_pagamento
    `);

    res.json(linhas.map(item => ({
      ...item,
      ativo: Boolean(item.ativo)
    })));
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.post('/api/formas-pagamento', async (req, res) => {
  const { formaPagamento, ativo } = req.body;

  if (!formaPagamento) {
    return res.status(400).json({
      erro: 'Informe a forma de pagamento.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO formas_pagamento (
        forma_pagamento,
        ativo
      ) VALUES (?, ?)
      `,
      [
        String(formaPagamento).trim().toUpperCase(),
        ativo === false ? 0 : 1
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      formaPagamento,
      ativo
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/formas-pagamento/:codigo', async (req, res) => {
  const { formaPagamento, ativo } = req.body;

  if (!formaPagamento) {
    return res.status(400).json({
      erro: 'Informe a forma de pagamento.'
    });
  }

  try {
    await pool.query(
      `
      UPDATE formas_pagamento
      SET forma_pagamento = ?, ativo = ?
      WHERE id_forma_pagamento = ?
      `,
      [
        String(formaPagamento).trim().toUpperCase(),
        ativo === false ? 0 : 1,
        req.params.codigo
      ]
    );

    res.json({
      mensagem: 'Forma de pagamento atualizada com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.delete('/api/formas-pagamento/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM formas_pagamento WHERE id_forma_pagamento = ?',
      [req.params.codigo]
    );

    res.json({
      mensagem: 'Forma de pagamento excluída com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.get('/api/categorias', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT id_categoria AS codigo, nome
      FROM categorias
      ORDER BY id_categoria
    `);

    res.json(linhas);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/categorias', async (req, res) => {
  const { nome } = req.body;

  if (!nome) {
    return res.status(400).json({ erro: 'Informe a categoria.' });
  }

  try {
    const [resultado] = await pool.query(
      'INSERT INTO categorias (nome) VALUES (?)',
      [nome]
    );

    res.status(201).json({ codigo: resultado.insertId, nome });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.put('/api/categorias/:codigo', async (req, res) => {
  const { nome } = req.body;

  if (!nome) {
    return res.status(400).json({ erro: 'Informe a categoria.' });
  }

  try {
    await pool.query(
      'UPDATE categorias SET nome = ? WHERE id_categoria = ?',
      [nome, req.params.codigo]
    );

    res.json({ mensagem: 'Categoria atualizada com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/categorias/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM categorias WHERE id_categoria = ?',
      [req.params.codigo]
    );

    res.json({ mensagem: 'Categoria excluída com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

/* =========================
   UNIDADES
   ========================= */

app.get('/api/unidades', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        id_unidade AS codigo,
        unidade,
        descricao,
        ativo
      FROM unidades
      ORDER BY id_unidade
    `);

    res.json(linhas.map(item => ({
      ...item,
      ativo: Boolean(item.ativo)
    })));
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.post('/api/unidades', async (req, res) => {
  const { unidade, descricao, ativo } = req.body;

  if (!unidade || !descricao) {
    return res.status(400).json({
      erro: 'Informe unidade e descrição.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO unidades (
        unidade,
        descricao,
        ativo
      ) VALUES (?, ?, ?)
      `,
      [
        String(unidade).trim().toUpperCase(),
        descricao.trim(),
        ativo === false ? 0 : 1
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      unidade,
      descricao,
      ativo
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/unidades/:codigo', async (req, res) => {
  const { unidade, descricao, ativo } = req.body;

  try {
    await pool.query(
      `
      UPDATE unidades
      SET unidade = ?, descricao = ?, ativo = ?
      WHERE id_unidade = ?
      `,
      [
        String(unidade || '').trim().toUpperCase(),
        String(descricao || '').trim(),
        ativo === false ? 0 : 1,
        req.params.codigo
      ]
    );

    res.json({
      mensagem: 'Unidade atualizada com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.delete('/api/unidades/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM unidades WHERE id_unidade = ?',
      [req.params.codigo]
    );

    res.json({
      mensagem: 'Unidade excluída com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

/* =========================
   MARCAS
   ========================= */

app.get('/api/marcas', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        id_marca AS codigo,
        marca,
        ativo,
        data_cadastro AS dataCadastro,
        data_alteracao AS dataAlteracao
      FROM marcas
      ORDER BY id_marca
    `);

    res.json(linhas.map(item => ({
      ...item,
      ativo: Boolean(item.ativo)
    })));
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.post('/api/marcas', async (req, res) => {
  const { marca, ativo } = req.body;

  if (!marca) {
    return res.status(400).json({
      erro: 'Informe a marca.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO marcas (
        marca,
        ativo
      ) VALUES (?, ?)
      `,
      [
        String(marca).trim().toUpperCase(),
        ativo === false ? 0 : 1
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      marca,
      ativo
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/marcas/:codigo', async (req, res) => {
  const { marca, ativo } = req.body;

  if (!marca) {
    return res.status(400).json({
      erro: 'Informe a marca.'
    });
  }

  try {
    await pool.query(
      `
      UPDATE marcas
      SET marca = ?, ativo = ?
      WHERE id_marca = ?
      `,
      [
        String(marca).trim().toUpperCase(),
        ativo === false ? 0 : 1,
        req.params.codigo
      ]
    );

    res.json({
      mensagem: 'Marca atualizada com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.delete('/api/marcas/:codigo', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM marcas WHERE id_marca = ?',
      [req.params.codigo]
    );

    res.json({
      mensagem: 'Marca excluída com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

/* =========================
   PRODUTOS
   ========================= */

function estoqueMinimoValido(valor) {
  return Number.isInteger(valor) && valor >= 0 && valor <= 2147483647;
}

app.get('/api/produtos', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        p.id_produto AS codigo,
        p.produto,
        p.marca,
        p.preco,
        p.custo,
        p.estoque,
        p.estoque_minimo AS estoqueMinimo,
        p.unidade,
        c.nome AS categoria,
        p.ativo,
        p.data_cadastro AS dataCadastro,
        p.data_ultima_alteracao AS dataAlteracao
      FROM produtos p
      LEFT JOIN categorias c ON c.id_categoria = p.id_categoria
      ORDER BY p.id_produto
    `);

    res.json(linhas.map(item => ({
      ...item,
      ativo: item.ativo === undefined ? true : Boolean(item.ativo)
    })));
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.post('/api/produtos', async (req, res) => {
  const {
    produto,
    preco,
    unidade,
    categoria,
    marca,
    estoqueMinimo = 0
  } = req.body;

  if (!produto) {
    return res.status(400).json({
      erro: 'Informe o produto.'
    });
  }

  if (!estoqueMinimoValido(estoqueMinimo)) {
    return res.status(400).json({
      erro: 'Informe um estoque mínimo inteiro entre 0 e 2147483647.'
    });
  }

  try {
    let idCategoria = null;

    if (categoria) {
      const [categorias] = await pool.query(
        'SELECT id_categoria FROM categorias WHERE nome = ? LIMIT 1',
        [String(categoria).trim().toUpperCase()]
      );

      if (categorias.length > 0) {
        idCategoria = categorias[0].id_categoria;
      }
    }

    const [resultado] = await pool.query(
      `
      INSERT INTO produtos (
        produto,
        marca,
        preco,
        custo,
        estoque,
        estoque_minimo,
        unidade,
        id_categoria,
        ativo
      ) VALUES (?, ?, ?, 0, 0, ?, ?, ?, 1)
      `,
      [
        String(produto).trim().toUpperCase(),
        String(marca || '').trim().toUpperCase(),
        Number(preco) || 0,
        estoqueMinimo,
        String(unidade || 'UN').trim().toUpperCase(),
        idCategoria
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/produtos/:codigo', async (req, res) => {
  const {
    produto,
    preco,
    unidade,
    categoria,
    marca,
    estoqueMinimo
  } = req.body;

  if (!produto) {
    return res.status(400).json({
      erro: 'Informe o produto.'
    });
  }

  if (estoqueMinimo !== undefined && !estoqueMinimoValido(estoqueMinimo)) {
    return res.status(400).json({
      erro: 'Informe um estoque mínimo inteiro entre 0 e 2147483647.'
    });
  }

  try {
    let idCategoria = null;

    if (categoria) {
      const [categorias] = await pool.query(
        'SELECT id_categoria FROM categorias WHERE nome = ? LIMIT 1',
        [String(categoria).trim().toUpperCase()]
      );

      if (categorias.length > 0) {
        idCategoria = categorias[0].id_categoria;
      }
    }

    await pool.query(
      `
      UPDATE produtos
      SET
        produto = ?,
        marca = ?,
        preco = ?,
        unidade = ?,
        id_categoria = ?,
        estoque_minimo = COALESCE(?, estoque_minimo)
      WHERE id_produto = ?
      `,
      [
        String(produto).trim().toUpperCase(),
        String(marca || '').trim().toUpperCase(),
        Number(preco) || 0,
        String(unidade || 'UN').trim().toUpperCase(),
        idCategoria,
        estoqueMinimo ?? null,
        req.params.codigo
      ]
    );

    res.json({
      mensagem: 'Produto atualizado com sucesso.'
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.delete('/api/produtos/:codigo', async (req, res) => {
  try {
    await pool.query('DELETE FROM produtos WHERE id_produto = ?', [req.params.codigo]);
    res.json({ mensagem: 'Produto excluído com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

/* =========================
   CLIENTES
   ========================= */

app.get('/api/clientes', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        cl.id_cliente AS codigo,
        cl.tipo,
        cl.data_cadastro AS dataCadastro,
        cl.data_ultima_alteracao AS dataAlteracao,
        cl.cliente AS nome,
        cl.apelido,
        cl.data_nascimento AS dataNascimento,
        cl.cpf_cnpj AS cpfCnpj,
        cl.rg,
        cl.email,
        cl.celular,
        cl.endereco,
        cl.numero,
        cl.complemento,
        cl.bairro,
        cl.id_cidade AS idCidade,
        ci.cidade,
        e.id_estado AS idEstado,
        e.estado,
        e.uf,
        p.id_pais AS idPais,
        p.pais,
        cl.cep,
        cl.ativo,
        cl.genero,
        cl.id_condicao_pagamento AS idCondicaoPagamento,
        cp.descricao AS formaPagamento,
        cl.limite_credito AS limiteCredito
      FROM clientes cl
      LEFT JOIN cidades ci ON ci.id_cidade = cl.id_cidade
      LEFT JOIN estados e ON e.id_estado = ci.id_estado
      LEFT JOIN paises p ON p.id_pais = e.id_pais
      LEFT JOIN condicoes_pagamento cp ON cp.id_condicao_pagamento = cl.id_condicao_pagamento
      ORDER BY cl.id_cliente
    `);

    res.json(linhas.map(c => ({
      ...c,
      ativo: Boolean(c.ativo),
      limiteCredito: Number(c.limiteCredito || 0)
    })));
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/clientes', async (req, res) => {
  const c = req.body;

  if (!c.nome) {
    return res.status(400).json({
      erro: 'Informe o nome do cliente.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO clientes (
        tipo, data_cadastro, data_ultima_alteracao,
        cliente,
        apelido,
        data_nascimento,
        cpf_cnpj,
        rg,
        email,
        celular,
        endereco,
        numero,
        complemento,
        bairro,
        id_cidade,
        cep,
        ativo,
        genero,
        id_condicao_pagamento,
        limite_credito
      ) VALUES (?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        c.tipo || '',
        c.nome,
        c.apelido || '',
        toNull(c.dataNascimento),
        c.cpfCnpj || '',
        c.rg || '',
        c.email || '',
        c.celular || '',
        c.endereco || '',
        c.numero || '',
        c.complemento || '',
        c.bairro || '',
        toNumberOrNull(c.idCidade),
        c.cep || '',
        c.ativo === false ? 0 : 1,
        c.genero || '',
        toNumberOrNull(c.idCondicaoPagamento),
        toMoney(c.limiteCredito)
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      ...c
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/clientes/:codigo', async (req, res) => {
  const c = req.body;

  try {
    await pool.query(
      `
      UPDATE clientes
      SET tipo = ?, data_ultima_alteracao = CURRENT_TIMESTAMP, cliente = ?, apelido = ?, data_nascimento = ?, cpf_cnpj = ?, rg = ?,
          email = ?, celular = ?, endereco = ?, numero = ?,
          complemento = ?, bairro = ?, id_cidade = ?, cep = ?, ativo = ?,
          genero = ?, id_condicao_pagamento = ?, limite_credito = ?
      WHERE id_cliente = ?
      `,
      [
        c.tipo || '',
        c.nome,
        c.apelido || '',
        toNull(c.dataNascimento),
        c.cpfCnpj || '',
        c.rg || '',
        c.email || '',
        c.celular || '',
        c.endereco || '',
        c.numero || '',
        c.complemento || '',
        c.bairro || '',
        toNumberOrNull(c.idCidade),
        c.cep || '',
        c.ativo === false ? 0 : 1,
        c.genero || '',
        toNumberOrNull(c.idCondicaoPagamento),
        toMoney(c.limiteCredito),
        req.params.codigo
      ]
    );

    res.json({ mensagem: 'Cliente atualizado com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/clientes/:codigo', async (req, res) => {
  try {
    await pool.query('DELETE FROM clientes WHERE id_cliente = ?', [req.params.codigo]);
    res.json({ mensagem: 'Cliente excluído com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

/* =========================
   FORNECEDORES
   ========================= */

app.get('/api/fornecedores', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        f.id_fornecedor AS codigo,
        f.tipo,
        f.data_cadastro AS dataCadastro,
        f.data_ultima_alteracao AS dataAlteracao,
        f.fornecedor AS nome,
        f.apelido,
        f.data_nascimento AS dataNascimento,
        f.cpf_cnpj AS cpfCnpj,
        f.rg,
        f.email,
        f.celular,
        f.telefone,
        f.endereco,
        f.numero,
        f.complemento,
        f.bairro,
        f.id_cidade AS idCidade,
        ci.cidade,
        e.id_estado AS idEstado,
        e.estado,
        e.uf,
        p.id_pais AS idPais,
        p.pais,
        f.cep,
        f.ativo,
        f.genero,
        f.id_condicao_pagamento AS idCondicaoPagamento,
        cp.descricao AS formaPagamento,
        f.limite_credito AS limiteCredito
      FROM fornecedores f
      LEFT JOIN cidades ci ON ci.id_cidade = f.id_cidade
      LEFT JOIN estados e ON e.id_estado = ci.id_estado
      LEFT JOIN paises p ON p.id_pais = e.id_pais
      LEFT JOIN condicoes_pagamento cp ON cp.id_condicao_pagamento = f.id_condicao_pagamento
      ORDER BY f.id_fornecedor
    `);

    res.json(linhas.map(f => ({
      ...f,
      ativo: Boolean(f.ativo),
      limiteCredito: Number(f.limiteCredito || 0)
    })));
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/fornecedores', async (req, res) => {
  const f = req.body;

  if (!f.nome) {
    return res.status(400).json({
      erro: 'Informe o nome do fornecedor.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO fornecedores (
        tipo, data_cadastro, data_ultima_alteracao,
        fornecedor,
        apelido,
        data_nascimento,
        cpf_cnpj,
        rg,
        email,
        telefone,
        celular,
        endereco,
        numero,
        complemento,
        bairro,
        id_cidade,
        cep,
        ativo,
        genero,
        id_condicao_pagamento,
        limite_credito
      ) VALUES (?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        f.tipo || '',
        f.nome,
        f.apelido || '',
        toNull(f.dataNascimento),
        f.cpfCnpj || '',
        f.rg || '',
        f.email || '',
        f.telefone || '',
        f.celular || '',
        f.endereco || '',
        f.numero || '',
        f.complemento || '',
        f.bairro || '',
        toNumberOrNull(f.idCidade),
        f.cep || '',
        f.ativo === false ? 0 : 1,
        f.genero || '',
        toNumberOrNull(f.idCondicaoPagamento),
        toMoney(f.limiteCredito)
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      ...f
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/fornecedores/:codigo', async (req, res) => {
  const f = req.body;

  try {
    await pool.query(
      `
      UPDATE fornecedores
      SET tipo = ?, data_ultima_alteracao = CURRENT_TIMESTAMP, fornecedor = ?, apelido = ?, data_nascimento = ?, cpf_cnpj = ?, rg = ?,
          email = ?, telefone = ?, celular = ?, endereco = ?, numero = ?,
          complemento = ?, bairro = ?, id_cidade = ?, cep = ?, ativo = ?,
          genero = ?, id_condicao_pagamento = ?, limite_credito = ?
      WHERE id_fornecedor = ?
      `,
      [
        f.tipo || '',
        f.nome,
        f.apelido || '',
        toNull(f.dataNascimento),
        f.cpfCnpj || '',
        f.rg || '',
        f.email || '',
        f.telefone || '',
        f.celular || '',
        f.endereco || '',
        f.numero || '',
        f.complemento || '',
        f.bairro || '',
        toNumberOrNull(f.idCidade),
        f.cep || '',
        f.ativo === false ? 0 : 1,
        f.genero || '',
        toNumberOrNull(f.idCondicaoPagamento),
        toMoney(f.limiteCredito),
        req.params.codigo
      ]
    );

    res.json({ mensagem: 'Fornecedor atualizado com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/fornecedores/:codigo', async (req, res) => {
  try {
    await pool.query('DELETE FROM fornecedores WHERE id_fornecedor = ?', [req.params.codigo]);
    res.json({ mensagem: 'Fornecedor excluído com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

/* =========================
   FUNCIONÁRIOS
   ========================= */

app.get('/api/funcionarios', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT
        f.id_funcionario AS codigo,
        f.tipo,
        f.data_cadastro AS dataCadastro,
        f.data_ultima_alteracao AS dataAlteracao,
        f.tipo || '',
        f.funcionario,
        f.apelido,
        f.data_nascimento AS dataNascimento,
        f.cpf,
        f.rg,
        f.cnh,
        f.carteira_trabalho AS carteiraTrabalho,
        f.email,
        f.celular,
        f.endereco,
        f.numero,
        f.complemento,
        f.bairro,
        f.id_cidade AS idCidade,
        ci.cidade,
        e.id_estado AS idEstado,
        e.estado,
        e.uf,
        p.id_pais AS idPais,
        p.pais,
        f.cep,
        f.id_cargo AS idCargo,
        ca.cargo AS cargo,
        f.salario,
        f.ativo,
        f.genero
      FROM funcionarios f
      LEFT JOIN cidades ci ON ci.id_cidade = f.id_cidade
      LEFT JOIN estados e ON e.id_estado = ci.id_estado
      LEFT JOIN paises p ON p.id_pais = e.id_pais
      LEFT JOIN cargos ca ON ca.id_cargo = f.id_cargo
      ORDER BY f.id_funcionario
    `);

    res.json(linhas.map(f => ({
      ...f,
      salario: Number(f.salario || 0),
      ativo: Boolean(f.ativo)
    })));
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/funcionarios', async (req, res) => {
  const f = req.body;

  if (!f.funcionario) {
    return res.status(400).json({
      erro: 'Informe o nome do funcionário.'
    });
  }

  try {
    const [resultado] = await pool.query(
      `
      INSERT INTO funcionarios (
        tipo, data_cadastro, data_ultima_alteracao,
        funcionario,
        apelido,
        data_nascimento,
        cpf,
        rg,
        cnh,
        carteira_trabalho,
        email,
        celular,
        endereco,
        numero,
        complemento,
        bairro,
        id_cidade,
        cep,
        id_cargo,
        salario,
        ativo,
        genero
      ) VALUES (?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        f.tipo || '',
        f.funcionario,
        f.apelido || '',
        toNull(f.dataNascimento),
        f.cpf || '',
        f.rg || '',
        f.cnh || '',
        f.carteiraTrabalho || '',
        f.email || '',
        f.celular || '',
        f.endereco || '',
        f.numero || '',
        f.complemento || '',
        f.bairro || '',
        toNumberOrNull(f.idCidade),
        f.cep || '',
        toNumberOrNull(f.idCargo),
        toMoney(f.salario),
        f.ativo === false ? 0 : 1,
        f.genero || ''
      ]
    );

    res.status(201).json({
      codigo: resultado.insertId,
      ...f
    });
  } catch (erro) {
    res.status(500).json({
      erro: erro.message
    });
  }
});

app.put('/api/funcionarios/:codigo', async (req, res) => {
  const f = req.body;

  try {
    await pool.query(
      `
      UPDATE funcionarios
      SET tipo = ?, data_ultima_alteracao = CURRENT_TIMESTAMP, funcionario = ?, apelido = ?, data_nascimento = ?, cpf = ?, rg = ?, cnh = ?,
          carteira_trabalho = ?, email = ?, celular = ?, endereco = ?,
          numero = ?, complemento = ?, bairro = ?, id_cidade = ?, cep = ?,
          id_cargo = ?, salario = ?, ativo = ?, genero = ?
      WHERE id_funcionario = ?
      `,
      [
        f.tipo || '',
        f.funcionario,
        f.apelido || '',
        toNull(f.dataNascimento),
        f.cpf || '',
        f.rg || '',
        f.cnh || '',
        f.carteiraTrabalho || '',
        f.email || '',
        f.celular || '',
        f.endereco || '',
        f.numero || '',
        f.complemento || '',
        f.bairro || '',
        toNumberOrNull(f.idCidade),
        f.cep || '',
        toNumberOrNull(f.idCargo),
        toMoney(f.salario),
        f.ativo === false ? 0 : 1,
        f.genero || '',
        req.params.codigo
      ]
    );

    res.json({ mensagem: 'Funcionário atualizado com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/funcionarios/:codigo', async (req, res) => {
  try {
    await pool.query('DELETE FROM funcionarios WHERE id_funcionario = ?', [req.params.codigo]);
    res.json({ mensagem: 'Funcionário excluído com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

/* =========================
   VENDAS
   ========================= */

app.get('/api/vendas', async (_req, res) => {
  try {
    const [vendasLinhas] = await pool.query(`
      SELECT
        v.id_venda AS codigo,
        v.data_venda AS data,
        v.subtotal,
        v.desconto_percentual AS descontoPercentual,
        v.desconto,
        v.total,
        v.forma_pagamento AS formaPagamento,
        v.id_condicao_pagamento AS idCondicaoPagamento,
        v.condicao_pagamento AS condicaoPagamento,
        v.recebido AS recebido,
        v.troco,
        c.id_cliente AS clienteCodigo,
        c.cliente AS clienteNome,
        f.id_funcionario AS funcionarioCodigo,
        f.funcionario AS funcionarioNome
      FROM vendas v
      INNER JOIN clientes c ON c.id_cliente = v.id_cliente
      LEFT JOIN funcionarios f ON f.id_funcionario = v.id_funcionario
      LEFT JOIN condicoes_pagamento cp ON cp.id_condicao_pagamento = v.id_condicao_pagamento
      ORDER BY v.id_venda
    `);

    const [itensLinhas] = await pool.query(`
      SELECT
        vi.id_venda AS vendaCodigo,
        vi.id_produto AS produtoCodigo,
        p.produto AS produtoNome,
        p.unidade AS produtoUnidade,
        vi.quantidade,
        vi.preco_unitario AS preco,
        vi.subtotal
      FROM venda_itens vi
      INNER JOIN produtos p ON p.id_produto = vi.id_produto
      ORDER BY vi.id_item
    `);

    const vendasFormatadas = vendasLinhas.map(v => ({
      codigo: v.codigo,
      data: v.data,
      cliente: {
        codigo: v.clienteCodigo,
        nome: v.clienteNome
      },
      funcionario: v.funcionarioCodigo ? {
        codigo: v.funcionarioCodigo,
        funcionario: v.funcionarioNome
      } : null,
      subtotal: Number(v.subtotal),
      descontoPercentual: Number(v.descontoPercentual),
      desconto: Number(v.desconto),
      total: Number(v.total),
      formaPagamento: v.formaPagamento || '',
      idCondicaoPagamento: v.idCondicaoPagamento,
      condicaoPagamento: v.condicaoPagamento || '',
      recebido: Number(v.recebido),
      troco: Number(v.troco),
      itens: itensLinhas
        .filter(i => i.vendaCodigo === v.codigo)
        .map(i => ({
          produtoCodigo: i.produtoCodigo,
          produtoNome: i.produtoNome,
          produtoUnidade: i.produtoUnidade,
          quantidade: Number(i.quantidade),
          preco: Number(i.preco),
          subtotal: Number(i.subtotal)
        }))
    }));

    res.json(vendasFormatadas);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/vendas', async (req, res) => {
  const venda = req.body;

  if (!venda.cliente || !Array.isArray(venda.itens) || venda.itens.length === 0) {
    return res.status(400).json({
      erro: 'Venda inválida. Informe cliente e itens.'
    });
  }

  const quantidadesEstoque = agruparQuantidadesEstoque(venda.itens, 'produtoCodigo');
  const descontoManual = Number(venda.descontoPercentual ?? 0);
  const recebido = Number(venda.recebido ?? 0);
  const idCondicao = toNumberOrNull(venda.idCondicaoPagamento);
  if (!quantidadesEstoque || !Number.isFinite(descontoManual) || descontoManual < 0 ||
      descontoManual > 100 || !Number.isFinite(recebido) || recebido < 0 ||
      venda.itens.some(item => !Number.isFinite(Number(item.preco)) || Number(item.preco) < 0)) {
    return res.status(400).json({ erro: 'Revise as quantidades e os valores da venda.' });
  }

  let conexao;

  try {
    conexao = await pool.getConnection();
    await conexao.beginTransaction();

    let descontoCondicao = 0;
    if (idCondicao) {
      const [[condicao]] = await conexao.query(
        `SELECT ativo, desconto_percentual AS desconto
         FROM condicoes_pagamento WHERE id_condicao_pagamento = ? FOR UPDATE`, [idCondicao]
      );
      if (!condicao?.ativo) {
        await conexao.rollback();
        return res.status(409).json({ erro: 'A condição de pagamento selecionada está indisponível.' });
      }
      descontoCondicao = Number(condicao.desconto);
    }

    const valores = calcularValoresVenda(venda.itens, descontoManual, descontoCondicao, recebido);
    if (venda.total !== undefined && Math.round(Number(venda.total) * 100) !== Math.round(valores.total * 100)) {
      await conexao.rollback();
      return res.status(409).json({ erro: 'O total da venda mudou. Atualize a página e revise o pagamento.' });
    }
    if (valores.recebido < valores.total) {
      await conexao.rollback();
      return res.status(400).json({ erro: 'O valor recebido é menor que o total da venda.' });
    }

    for (const [codigo, quantidade] of quantidadesEstoque) {
      const [resultado] = await conexao.query(
        `UPDATE produtos
        SET estoque = estoque - ?
        WHERE id_produto = ? AND ativo = 1 AND estoque >= ?`,
        [quantidade, codigo, quantidade]
      );

      if (!resultado.affectedRows) {
        await conexao.rollback();
        return res.status(409).json({
          erro: `Produto #${codigo} indisponível ou com estoque insuficiente. Revise o carrinho.`
        });
      }
    }

    const [resultadoVenda] = await conexao.query(
      `
      INSERT INTO vendas (
        id_cliente,
        id_funcionario,
        forma_pagamento,
        id_condicao_pagamento,
        condicao_pagamento,
        subtotal,
        desconto_percentual,
        desconto,
        total,
        recebido,
        troco
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        venda.cliente.codigo,
        venda.funcionario?.codigo || null,
        venda.formaPagamento || null,
        idCondicao,
        venda.condicaoPagamento || null,
        valores.subtotal,
        descontoManual,
        valores.desconto,
        valores.total,
        valores.recebido,
        valores.troco
      ]
    );

    const idVenda = resultadoVenda.insertId;

    for (const item of venda.itens) {
      await conexao.query(
        `
        INSERT INTO venda_itens (
          id_venda,
          id_produto,
          quantidade,
          preco_unitario,
          subtotal
        )
        VALUES (?, ?, ?, ?, ?)
        `,
        [
          idVenda,
          item.produtoCodigo,
          Number(item.quantidade),
          Math.round(Number(item.preco) * 100) / 100,
          Math.round(Number(item.preco) * 100) * Number(item.quantidade) / 100
        ]
      );
    }

    await conexao.commit();

    res.status(201).json({
      mensagem: 'Venda salva com sucesso.',
      codigo: idVenda
    });
  } catch (erro) {
    if (conexao) {
      await conexao.rollback();
    }

    res.status(500).json({
      erro: erro.message
    });
  } finally {
    if (conexao) {
      conexao.release();
    }
  }
});

app.delete('/api/historico', async (req, res) => {
  let conexao;

  try {
    conexao = await pool.getConnection();

    await conexao.query('SET FOREIGN_KEY_CHECKS = 0');
    await conexao.query('TRUNCATE TABLE venda_itens');
    await conexao.query('TRUNCATE TABLE vendas');
    await conexao.query('SET FOREIGN_KEY_CHECKS = 1');

    res.json({
      mensagem: 'Histórico limpo com sucesso.'
    });
  } catch (erro) {
    try {
      if (conexao) {
        await conexao.query('SET FOREIGN_KEY_CHECKS = 1');
      }
    } catch (erroInterno) {
      console.error(erroInterno);
    }

    res.status(500).json({
      erro: erro.message
    });
  } finally {
    if (conexao) {
      conexao.release();
    }
  }
});

function validarNotaCompra(dados) {
  const numero = String(dados.numeroNfe ?? '').trim();
  const serie = String(dados.serie ?? '').trim();
  const modelo = String(dados.modelo ?? '');
  const chave = String(dados.chaveNfe ?? '').replace(/\s/g, '').toUpperCase();
  const emissao = String(dados.dataEmissao ?? '');
  const data = new Date(emissao + 'T00:00:00Z');
  const hoje = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());

  if (!/^\d{4}-\d{2}-\d{2}$/.test(emissao) || emissao < '1000-01-01' ||
      Number.isNaN(data.valueOf()) || data.toISOString().slice(0, 10) !== emissao ||
      emissao > hoje) {
    return { erro: 'Informe uma data de emissão válida, até hoje.' };
  }

  if (!/^\d{1,9}$/.test(numero) || Number(numero) === 0 ||
      !/^\d{1,3}$/.test(serie) || !['55', '65'].includes(modelo)) {
    return { erro: 'Revise o número, a série e o modelo da nota.' };
  }

  if (!/^\d{6}[A-Z0-9]{12}\d{26}$/.test(chave)) {
    return { erro: 'Informe os 44 caracteres da chave de acesso.' };
  }

  let soma = 0;
  for (let i = 42; i >= 0; i--) {
    soma += (chave.charCodeAt(i) - 48) * (2 + (42 - i) % 8);
  }

  const resto = soma % 11;
  const digito = resto < 2 ? 0 : 11 - resto;
  if (digito !== Number(chave[43])) {
    return { erro: 'Dígito verificador inválido. Confira a chave de acesso.' };
  }

  const anoMes = emissao.slice(2, 4) + emissao.slice(5, 7);
  if (chave.slice(2, 6) !== anoMes || chave.slice(20, 22) !== modelo ||
      chave.slice(22, 25) !== serie.padStart(3, '0') ||
      chave.slice(25, 34) !== numero.padStart(9, '0')) {
    return { erro: 'A chave diverge do mês de emissão, modelo, série ou número informado.' };
  }

  return { numero: Number(numero), serie: Number(serie), modelo, chave, emissao };
}

app.post('/api/compras/verificar-nfe', (req, res) => {
  const nota = validarNotaCompra(req.body || {});
  if (nota.erro) return res.status(400).json({ erro: nota.erro });

  res.json({ mensagem: 'Chave válida. Número, série, modelo e mês de emissão conferem.' });
});

app.get('/api/transportadores', async (_req, res) => {
  try {
    const [linhas] = await pool.query(
      'SELECT id_transportador AS codigo, nome, documento, telefone, id_cidade AS idCidade FROM transportadores ORDER BY id_transportador ASC'
    );
    res.json(linhas);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

function dadosTransportadorApi(body) {
  const nome = String(body?.nome ?? '').trim().toLocaleUpperCase('pt-BR');
  const documento = String(body?.documento ?? '').trim();
  const telefone = String(body?.telefone ?? '').trim();
  const idCidade = body?.idCidade == null || body.idCidade === '' ? null : codigoTransportadorApi(body.idCidade);

  if (!nome || nome.length > 100 || documento.length > 20 || telefone.length > 20 ||
      (body?.idCidade && !idCidade)) {
    return null;
  }

  return [nome, documento || null, telefone || null, idCidade];
}

function codigoTransportadorApi(valor) {
  const codigo = Number(valor);
  return Number.isInteger(codigo) && codigo > 0 && codigo <= 2147483647
    ? codigo : null;
}

app.post('/api/transportadores', async (req, res) => {
  const dados = dadosTransportadorApi(req.body);
  if (!dados) {
    return res.status(400).json({ erro: 'Revise o nome, o documento e o telefone.' });
  }

  try {
    const [resultado] = await pool.query(
      'INSERT INTO transportadores (nome, documento, telefone, id_cidade) VALUES (?, ?, ?, ?)',
      dados
    );
    res.status(201).json({ codigo: resultado.insertId });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.put('/api/transportadores/:codigo', async (req, res) => {
  const codigo = codigoTransportadorApi(req.params.codigo);
  const dados = dadosTransportadorApi(req.body);

  if (!codigo || !dados) {
    return res.status(400).json({ erro: 'Revise o código, o nome, o documento e o telefone.' });
  }

  try {
    const [resultado] = await pool.query(
      'UPDATE transportadores SET nome = ?, documento = ?, telefone = ?, id_cidade = ? WHERE id_transportador = ?',
      [...dados, codigo]
    );

    if (resultado.affectedRows === 0) {
      return res.status(404).json({ erro: 'Transportador não encontrado.' });
    }

    res.json({ mensagem: 'Transportador atualizado.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/transportadores/:codigo', async (req, res) => {
  const codigo = codigoTransportadorApi(req.params.codigo);
  if (!codigo) {
    return res.status(400).json({ erro: 'Código de transportador inválido.' });
  }

  try {
    const [resultado] = await pool.query(
      'DELETE FROM transportadores WHERE id_transportador = ?', [codigo]
    );

    if (resultado.affectedRows === 0) {
      return res.status(404).json({ erro: 'Transportador não encontrado.' });
    }

    res.json({ mensagem: 'Transportador excluído.' });
  } catch (erro) {
    if (erro.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        erro: 'Este transportador está vinculado a uma compra e não pode ser excluído.'
      });
    }

    res.status(500).json({ erro: erro.message });
  }
});

app.get('/api/veiculos', async (_req, res) => {
  try {
    const [linhas] = await pool.query(
      'SELECT id_veiculo AS codigo, placa, descricao FROM veiculos ORDER BY id_veiculo ASC'
    );
    res.json(linhas);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

async function salvarVeiculoApi(req, res) {
  const placa = String(req.body?.placa ?? '').toUpperCase().replace(/[\s-]/g, '');
  const descricao = String(req.body?.descricao ?? '').trim().toLocaleUpperCase('pt-BR');
  const editando = req.params.codigo !== undefined;
  const codigo = Number(req.params.codigo);

  if (editando && (!Number.isInteger(codigo) || codigo < 1 || codigo > 2147483647)) {
    return res.status(400).json({ erro: 'Código de veículo inválido.' });
  }

  if (!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa) || descricao.length > 80) {
    return res.status(400).json({
      erro: 'Informe uma placa como ABC-1234 ou ABC1D23 e revise a descrição.'
    });
  }

  try {
    if (editando) {
      const [resultado] = await pool.query(
        'UPDATE veiculos SET placa = ?, descricao = ? WHERE id_veiculo = ?',
        [placa, descricao || null, codigo]
      );
      if (!resultado.affectedRows) {
        return res.status(404).json({ erro: 'Veículo não encontrado.' });
      }
      return res.json({ codigo });
    }

    const [resultado] = await pool.query(
      'INSERT INTO veiculos (placa, descricao) VALUES (?, ?)',
      [placa, descricao || null]
    );
    res.status(201).json({ codigo: resultado.insertId });
  } catch (erro) {
    if (erro.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ erro: 'Essa placa já está cadastrada.' });
    }
    res.status(500).json({ erro: erro.message });
  }
}

app.post('/api/veiculos', salvarVeiculoApi);
app.put('/api/veiculos/:codigo', salvarVeiculoApi);

app.delete('/api/veiculos/:codigo', async (req, res) => {
  const codigo = Number(req.params.codigo);
  if (!Number.isInteger(codigo) || codigo < 1 || codigo > 2147483647) {
    return res.status(400).json({ erro: 'Código de veículo inválido.' });
  }

  try {
    const [resultado] = await pool.query(
      'DELETE FROM veiculos WHERE id_veiculo = ?', [codigo]
    );
    if (!resultado.affectedRows) {
      return res.status(404).json({ erro: 'Veículo não encontrado.' });
    }
    res.json({ mensagem: 'Veículo excluído.' });
  } catch (erro) {
    if (erro.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ erro: 'Este veículo está vinculado a uma compra.' });
    }
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/compras', async (req, res) => {
  const compra = req.body || {};
  const nota = validarNotaCompra(compra);
  if (nota.erro) return res.status(400).json({ erro: nota.erro });

  const { idFornecedor, idCondicao, idTransportador, idVeiculo, dataEntrada, horaEntrada, frete, itens } = compra;
  let veiculo = String(compra.veiculo ?? '').trim().toUpperCase();
  const entrada = new Date(dataEntrada + 'T00:00:00Z');
  const idValido = id => Number.isInteger(id) && id > 0 && id <= 2147483647;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataEntrada) || Number.isNaN(entrada.valueOf()) ||
      entrada.toISOString().slice(0, 10) !== dataEntrada || dataEntrada < nota.emissao ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(horaEntrada)) {
    return res.status(400).json({
      erro: 'Informe data e hora de entrada válidas. A entrada deve ser a partir da emissão.'
    });
  }

  if (!idValido(idFornecedor) || !idValido(idCondicao) ||
      (idTransportador != null && !idValido(idTransportador)) ||
      (idVeiculo != null && !idValido(idVeiculo)) ||
      !['0', '1', '2', '3', '4', '9'].includes(frete) || veiculo.length > 20 ||
      (frete === '9' && (idTransportador || idVeiculo || veiculo)) ||
      !Array.isArray(itens) || !itens.length) {
    return res.status(400).json({ erro: 'Revise fornecedor, pagamento, transporte e itens.' });
  }

  const valores = [];
  const custoPorProduto = new Map();
  let totalCompra = 0;
  const valorValido = valor => Number.isFinite(valor) && valor >= 0 &&
    valor <= 99999999.99 && /^\d+(\.\d{1,2})?$/.test(String(valor));

  for (const item of itens) {
    if (!idValido(item?.produto) || !idValido(item.quantidade) ||
        !valorValido(item.unitario) || !valorValido(item.desconto)) {
      return res.status(400).json({
        erro: 'Revise quantidade, valor unitário e desconto dos itens.'
      });
    }

    const bruto = item.quantidade * Math.round(item.unitario * 100);
    const total = bruto - Math.round(item.desconto * 100);
    totalCompra += total;

    if (!Number.isSafeInteger(bruto) || total < 0 || totalCompra > 999999999999) {
      return res.status(400).json({
        erro: 'O desconto supera o valor do item ou a compra excede o limite de valor.'
      });
    }

    valores.push([item.produto, item.quantidade, item.unitario, item.desconto, total / 100]);
    custoPorProduto.set(item.produto, (custoPorProduto.get(item.produto) || 0) + total);
  }

  const quantidades = agruparQuantidadesEstoque(itens, 'produto');
  if (!quantidades) {
    return res.status(400).json({ erro: 'A quantidade total de um produto excede o limite de estoque.' });
  }

  let conexao;
  try {
    conexao = await pool.getConnection();
    await conexao.beginTransaction();

    const [[condicao]] = await conexao.query(
      'SELECT ativo FROM condicoes_pagamento WHERE id_condicao_pagamento = ? FOR UPDATE',
      [idCondicao]
    );
    const [parcelas] = await conexao.query(
      `SELECT forma_pagamento AS forma FROM condicoes_pagamento_parcelas
       WHERE id_condicao_pagamento = ? ORDER BY numero_parcela, id_parcela_condicao`,
      [idCondicao]
    );

    if (!condicao?.ativo || !parcelas.length || parcelas.some(p => !p.forma.trim())) {
      await conexao.rollback();
      return res.status(400).json({
        erro: 'Escolha uma condição ativa com formas de pagamento nas parcelas.'
      });
    }

    const formas = [...new Set(parcelas.map(p => p.forma))].join(' / ');

    if (idVeiculo != null) {
      const [[cadastroVeiculo]] = await conexao.query(
        'SELECT placa FROM veiculos WHERE id_veiculo = ? FOR UPDATE',
        [idVeiculo]
      );

      if (!cadastroVeiculo) {
        await conexao.rollback();
        return res.status(400).json({ erro: 'O veículo selecionado não está mais cadastrado.' });
      }

      veiculo = cadastroVeiculo.placa;
    }

    const [resultado] = await conexao.query(
      `INSERT INTO compras
        (numero_nfe, serie, modelo_fiscal, chave_nfe, id_fornecedor, data_emissao,
          data_entrada, hora_entrada, id_condicao_pagamento, forma_pagamento,
          id_transportador, id_veiculo, veiculo, frete_por_conta, total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [nota.numero, nota.serie, nota.modelo, nota.chave, idFornecedor, nota.emissao,
        dataEntrada, horaEntrada, idCondicao, formas, idTransportador ?? null,
        idVeiculo ?? null, veiculo || null, frete, totalCompra / 100]
    );

    for (const [codigo, quantidade] of quantidades) {
      const custo = Math.round(custoPorProduto.get(codigo) / quantidade) / 100;
      const [atualizacao] = await conexao.query(
        `UPDATE produtos SET estoque = estoque + ?, custo = ?, data_ultima_alteracao = NOW()
         WHERE id_produto = ? AND ativo = 1 AND estoque <= 2147483647 - ?`,
        [quantidade, custo, codigo, quantidade]
      );
      if (!atualizacao.affectedRows) {
        await conexao.rollback();
        return res.status(409).json({
          erro: `Produto #${codigo} indisponível ou com saldo acima do limite de estoque.`
        });
      }
    }

    await conexao.query(
      `INSERT INTO compra_itens
         (id_compra, id_produto, quantidade, valor_unitario, desconto, total)
       VALUES ?`,
      [valores.map(item => [resultado.insertId, ...item])]
    );

    await conexao.commit();
    res.status(201).json({ codigo: resultado.insertId, total: totalCompra / 100 });
  } catch (erro) {
    if (conexao) await conexao.rollback();
    if (erro.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ erro: 'A nota já está cadastrada.' });
    }
    if (erro.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({
        erro: 'Confira se o fornecedor, os produtos e o transportador ainda existem.'
      });
    }
    res.status(500).json({ erro: erro.message });
  } finally {
    conexao?.release();
  }
});

/* =========================
   USUÁRIOS E LOGIN
   ========================= */

const PERFIS_USUARIO = ['Admin', 'Gerente', 'Vendedor', 'Estoquista'];

function gerarHashSenha(senha) {
  const sal = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(senha), sal, 64).toString('hex');
  return `${sal}:${hash}`;
}

function senhaConfere(senha, senhaHash) {
  const [sal, hash] = String(senhaHash || '').split(':');
  if (!sal || !hash) return false;
  const esperado = Buffer.from(hash, 'hex');
  const calculado = crypto.scryptSync(String(senha), sal, esperado.length);
  return esperado.length === calculado.length && crypto.timingSafeEqual(esperado, calculado);
}

function normalizarPerfil(perfil) {
  return PERFIS_USUARIO.find(p => p.toLowerCase() === String(perfil || '').trim().toLowerCase()) || null;
}

function validarUsuario(dados, exigirSenha) {
  const usuario = String(dados.usuario || '').trim();
  const senha = String(dados.senha || '');
  if (!usuario) return 'Informe o usuário.';
  if (usuario.length > 50) return 'O usuário pode ter no máximo 50 caracteres.';
  if (!normalizarPerfil(dados.perfil)) return 'Selecione um perfil válido.';
  if (exigirSenha || senha) {
    if (senha.length < 4) return 'A senha precisa ter pelo menos 4 caracteres.';
    if (senha.length > 100) return 'A senha pode ter no máximo 100 caracteres.';
  }
  return null;
}

async function contarAdminsAtivos(ignorarId) {
  const [[linha]] = await pool.query(
    `SELECT COUNT(*) AS total FROM usuarios
     WHERE perfil = 'Admin' AND ativo = 1 AND id_usuario <> ?`,
    [Number(ignorarId) || 0]
  );
  return Number(linha.total);
}

app.post('/api/login', async (req, res) => {
  const usuario = String(req.body?.usuario || '').trim();
  const senha = String(req.body?.senha || '');
  if (!usuario || !senha) return res.status(400).json({ erro: 'Informe usuário e senha.' });

  try {
    const [linhas] = await pool.query(
      'SELECT id_usuario, usuario, nome, senha_hash, perfil, ativo FROM usuarios WHERE LOWER(usuario) = LOWER(?)',
      [usuario]
    );
    const encontrado = linhas[0];

    // O código permite à tela de login sugerir a área de cadastro.
    if (!encontrado) {
      return res.status(404).json({ erro: 'Usuário não cadastrado.', codigo: 'USUARIO_NAO_CADASTRADO' });
    }
    if (!senhaConfere(senha, encontrado.senha_hash)) {
      return res.status(401).json({ erro: 'Senha incorreta.' });
    }
    if (!encontrado.ativo) {
      return res.status(403).json({ erro: 'Usuário inativo ou aguardando liberação. Procure um administrador.' });
    }

    res.json({
      codigo: encontrado.id_usuario,
      usuario: encontrado.usuario,
      nome: encontrado.nome,
      perfil: encontrado.perfil
    });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Confere se usuário/senha pertencem a um Admin ativo (autorização na tela de login).
async function adminAutorizado(usuario, senha) {
  if (!String(usuario || '').trim() || !senha) return false;
  const [admins] = await pool.query(
    `SELECT senha_hash FROM usuarios
     WHERE LOWER(usuario) = LOWER(?) AND perfil = 'Admin' AND ativo = 1`,
    [String(usuario).trim()]
  );
  return admins.length > 0 && senhaConfere(senha, admins[0].senha_hash);
}

// Cadastro feito pela tela de login. A pessoa escolhe o cargo (perfil):
// - Admin: precisa da confirmação de um Admin ativo; a conta já nasce liberada.
// - Demais perfis: a conta nasce inativa e aguarda um Admin liberar na aba Usuários.
app.post('/api/cadastro-login', async (req, res) => {
  const dados = req.body || {};
  const erroValidacao = validarUsuario(dados, true);
  if (erroValidacao) return res.status(400).json({ erro: erroValidacao });

  const usuario = String(dados.usuario).trim();
  const perfil = normalizarPerfil(dados.perfil);
  const ehAdmin = perfil === 'Admin';

  try {
    const [existentes] = await pool.query(
      'SELECT id_usuario FROM usuarios WHERE LOWER(usuario) = LOWER(?)', [usuario]
    );
    if (existentes.length) return res.status(409).json({ erro: 'Já existe um usuário com esse login.' });

    if (ehAdmin) {
      const adminUsuario = String(dados.adminUsuario || '').trim();
      const adminSenha = String(dados.adminSenha || '');
      if (!adminUsuario || !adminSenha) {
        return res.status(400).json({ erro: 'Para criar um Admin, informe usuário e senha de um Admin existente.' });
      }

      if (!await adminAutorizado(adminUsuario, adminSenha)) {
        return res.status(403).json({ erro: 'Autorização de Admin inválida. Confira o usuário e a senha do Admin.' });
      }
    }

    await pool.query(
      'INSERT INTO usuarios (usuario, nome, senha_hash, perfil, ativo, data_cadastro) VALUES (?, ?, ?, ?, ?, NOW())',
      [usuario, toNull(dados.nome), gerarHashSenha(dados.senha), perfil, ehAdmin ? 1 : 0]
    );

    res.status(201).json({
      ativo: ehAdmin,
      perfil,
      mensagem: ehAdmin
        ? 'Cadastro realizado com sucesso! Acesso de Admin liberado.'
        : 'Cadastro realizado com sucesso! Aguarde um administrador liberar o seu acesso.'
    });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// "Esqueci minha senha": sem a senha atual, a troca exige a autorização de um Admin ativo.
app.post('/api/redefinir-senha', async (req, res) => {
  const usuario = String(req.body?.usuario || '').trim();
  const novaSenha = String(req.body?.novaSenha || '');

  if (!usuario || !novaSenha) return res.status(400).json({ erro: 'Informe usuário e nova senha.' });
  if (novaSenha.length < 4) return res.status(400).json({ erro: 'A nova senha precisa ter pelo menos 4 caracteres.' });
  if (novaSenha.length > 100) return res.status(400).json({ erro: 'A nova senha pode ter no máximo 100 caracteres.' });

  try {
    if (!await adminAutorizado(req.body?.adminUsuario, String(req.body?.adminSenha || ''))) {
      return res.status(403).json({ erro: 'Autorização de Admin inválida. Confira o usuário e a senha do Admin.' });
    }

    const [resultado] = await pool.query(
      'UPDATE usuarios SET senha_hash = ? WHERE LOWER(usuario) = LOWER(?)',
      [gerarHashSenha(novaSenha), usuario]
    );
    if (!resultado.affectedRows) {
      return res.status(404).json({ erro: 'Usuário não cadastrado.', codigo: 'USUARIO_NAO_CADASTRADO' });
    }
    res.json({ mensagem: 'Senha redefinida com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Troca de senha feita pela tela de login: exige a senha atual do próprio usuário.
app.post('/api/alterar-senha', async (req, res) => {
  const usuario = String(req.body?.usuario || '').trim();
  const senhaAtual = String(req.body?.senhaAtual || '');
  const novaSenha = String(req.body?.novaSenha || '');

  if (!usuario || !senhaAtual || !novaSenha) {
    return res.status(400).json({ erro: 'Informe usuário, senha atual e nova senha.' });
  }
  if (novaSenha.length < 4) return res.status(400).json({ erro: 'A nova senha precisa ter pelo menos 4 caracteres.' });
  if (novaSenha.length > 100) return res.status(400).json({ erro: 'A nova senha pode ter no máximo 100 caracteres.' });
  if (novaSenha === senhaAtual) return res.status(400).json({ erro: 'A nova senha deve ser diferente da atual.' });

  try {
    const [linhas] = await pool.query(
      'SELECT id_usuario, senha_hash, ativo FROM usuarios WHERE LOWER(usuario) = LOWER(?)',
      [usuario]
    );
    const encontrado = linhas[0];

    if (!encontrado || !senhaConfere(senhaAtual, encontrado.senha_hash)) {
      return res.status(401).json({ erro: 'Usuário ou senha atual incorretos.' });
    }
    if (!encontrado.ativo) {
      return res.status(403).json({ erro: 'Usuário inativo. Procure um administrador.' });
    }

    await pool.query('UPDATE usuarios SET senha_hash = ? WHERE id_usuario = ?',
      [gerarHashSenha(novaSenha), encontrado.id_usuario]);
    res.json({ mensagem: 'Senha alterada com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.get('/api/usuarios', async (_req, res) => {
  try {
    const [linhas] = await pool.query(`
      SELECT id_usuario AS codigo, usuario, nome, perfil, ativo, data_cadastro AS dataCadastro
      FROM usuarios
      ORDER BY id_usuario
    `);
    res.json(linhas.map(l => ({ ...l, ativo: Boolean(l.ativo) })));
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.post('/api/usuarios', async (req, res) => {
  const erroValidacao = validarUsuario(req.body || {}, true);
  if (erroValidacao) return res.status(400).json({ erro: erroValidacao });

  const usuario = String(req.body.usuario).trim();
  const perfil = normalizarPerfil(req.body.perfil);
  const ativo = req.body.ativo === false || req.body.ativo === 'false' ? 0 : 1;

  try {
    const [existentes] = await pool.query(
      'SELECT id_usuario FROM usuarios WHERE LOWER(usuario) = LOWER(?)', [usuario]
    );
    if (existentes.length) return res.status(409).json({ erro: 'Já existe um usuário com esse login.' });

    const [resultado] = await pool.query(
      'INSERT INTO usuarios (usuario, nome, senha_hash, perfil, ativo, data_cadastro) VALUES (?, ?, ?, ?, ?, NOW())',
      [usuario, toNull(req.body.nome), gerarHashSenha(req.body.senha), perfil, ativo]
    );
    res.status(201).json({ codigo: resultado.insertId, usuario, nome: req.body.nome || null, perfil, ativo: Boolean(ativo) });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.put('/api/usuarios/:codigo', async (req, res) => {
  const erroValidacao = validarUsuario(req.body || {}, false);
  if (erroValidacao) return res.status(400).json({ erro: erroValidacao });

  const codigo = Number(req.params.codigo);
  const usuario = String(req.body.usuario).trim();
  const perfil = normalizarPerfil(req.body.perfil);
  const ativo = req.body.ativo === false || req.body.ativo === 'false' ? 0 : 1;

  try {
    const [existentes] = await pool.query(
      'SELECT id_usuario FROM usuarios WHERE LOWER(usuario) = LOWER(?) AND id_usuario <> ?', [usuario, codigo]
    );
    if (existentes.length) return res.status(409).json({ erro: 'Já existe um usuário com esse login.' });

    if ((perfil !== 'Admin' || !ativo) && await contarAdminsAtivos(codigo) === 0) {
      return res.status(400).json({ erro: 'O sistema precisa manter pelo menos um Admin ativo.' });
    }

    const campos = ['usuario = ?', 'nome = ?', 'perfil = ?', 'ativo = ?'];
    const valores = [usuario, toNull(req.body.nome), perfil, ativo];
    if (req.body.senha) {
      campos.push('senha_hash = ?');
      valores.push(gerarHashSenha(req.body.senha));
    }
    valores.push(codigo);

    const [resultado] = await pool.query(`UPDATE usuarios SET ${campos.join(', ')} WHERE id_usuario = ?`, valores);
    if (!resultado.affectedRows) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    res.json({ mensagem: 'Usuário atualizado com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/api/usuarios/:codigo', async (req, res) => {
  const codigo = Number(req.params.codigo);
  try {
    if (await contarAdminsAtivos(codigo) === 0) {
      return res.status(400).json({ erro: 'O sistema precisa manter pelo menos um Admin ativo.' });
    }
    const [resultado] = await pool.query('DELETE FROM usuarios WHERE id_usuario = ?', [codigo]);
    if (!resultado.affectedRows) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    res.json({ mensagem: 'Usuário excluído com sucesso.' });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Cria a tabela de usuários e, se estiver vazia, os quatro acessos padrão (senha 1234).
async function garantirTabelaUsuarios() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id_usuario INT AUTO_INCREMENT PRIMARY KEY,
      usuario VARCHAR(50) NOT NULL UNIQUE,
      nome VARCHAR(100) NULL,
      senha_hash VARCHAR(200) NOT NULL,
      perfil VARCHAR(20) NOT NULL DEFAULT 'Vendedor',
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      data_cadastro DATETIME NULL
    )
  `);

  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM usuarios');
  if (Number(total) > 0) return;

  for (const perfil of PERFIS_USUARIO) {
    await pool.query(
      'INSERT INTO usuarios (usuario, nome, senha_hash, perfil, ativo, data_cadastro) VALUES (?, ?, ?, ?, 1, NOW())',
      [perfil, perfil, gerarHashSenha('1234'), perfil]
    );
  }
  console.log('Usuários padrão criados (Admin, Gerente, Vendedor, Estoquista / senha 1234).');
}

const porta = process.env.PORT || 3000;

async function garantirColuna(tabela, nome, definicao) {
  try {
    await pool.query(`ALTER TABLE ${tabela} ADD COLUMN ${nome} ${definicao}`);
  } catch (erro) {
    if (erro.code !== 'ER_DUP_FIELDNAME') throw erro;
  }
}

async function garantirCamposCadastro() {
  for (const tabela of ['clientes', 'fornecedores', 'funcionarios']) {
    const [colunas] = await pool.query(
      'SELECT COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [tabela]
    );
    const nomes = new Set(colunas.map(c => c.COLUMN_NAME));
    const campos = { tipo: 'VARCHAR(30) NULL', data_cadastro: 'DATETIME NULL', data_ultima_alteracao: 'DATETIME NULL' };
    if (tabela === 'fornecedores') campos.telefone = 'VARCHAR(20) NULL';
    for (const [nome, definicao] of Object.entries(campos)) {
      if (!nomes.has(nome)) await garantirColuna(tabela, nome, definicao);
    }
    const cpf = colunas.find(c => c.COLUMN_NAME === 'cpf');
    if (tabela === 'funcionarios' && cpf && Number(cpf.CHARACTER_MAXIMUM_LENGTH) < 18) {
      await pool.query('ALTER TABLE funcionarios MODIFY COLUMN cpf VARCHAR(18)');
    }
  }

  const [colunas] = await pool.query(
    `SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('condicoes_pagamento', 'transportadores')`
  );
  const condicoes = new Set(colunas.filter(coluna => coluna.TABLE_NAME === 'condicoes_pagamento')
    .map(coluna => coluna.COLUMN_NAME));
  for (const campo of ['multa_percentual', 'juros_percentual', 'desconto_percentual']) {
    if (!condicoes.has(campo)) {
      await garantirColuna('condicoes_pagamento', campo, 'DECIMAL(5,2) NOT NULL DEFAULT 0.00');
    }
  }

  const transportadores = colunas.filter(coluna => coluna.TABLE_NAME === 'transportadores');
  if (transportadores.length && !transportadores.some(coluna => coluna.COLUMN_NAME === 'id_cidade')) {
    await garantirColuna('transportadores', 'id_cidade',
      'INT NULL, ADD FOREIGN KEY (id_cidade) REFERENCES cidades(id_cidade) ON DELETE SET NULL');
  }
}

garantirCamposCadastro()
  .then(garantirTabelaUsuarios)
  .then(() => {
    app.listen(porta, async (erro) => {
      if (erro) {
        console.error(
          'Não foi possível iniciar a API:',
          erro.code,
          erro.message
        );

        if (erro.code === 'EADDRINUSE') {
          console.error(`A porta ${porta} já está sendo usada por outro processo.`);
        }

        process.exitCode = 1;

        try {
          await pool.end();
        } catch (erroPool) {
          console.error('Erro ao encerrar conexões:', erroPool.message);
        }

        return;
      }

      console.log(`API rodando em http://localhost:${porta}`);
      console.log('Mantenha este terminal aberto.');
    });
  })
  .catch(async (erro) => {
    console.error(
      'Não foi possível preparar os campos dos cadastros:',
      erro.code,
      erro.message
    );

    process.exitCode = 1;

    try {
      await pool.end();
    } catch (erroPool) {
      console.error('Erro ao encerrar conexões:', erroPool.message);
    }
  });
