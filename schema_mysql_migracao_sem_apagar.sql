USE sistema_venda_simples;

-- Ajusta a tabela de cargos, caso ela tenha sido criada com a coluna antiga "nome".
SET @existe_nome_cargo = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'cargos'
    AND COLUMN_NAME = 'nome'
);

SET @sql_cargo = IF(
  @existe_nome_cargo > 0,
  'ALTER TABLE cargos CHANGE COLUMN nome cargo VARCHAR(80) NOT NULL UNIQUE',
  'SELECT "Tabela cargos já está correta" AS mensagem'
);

PREPARE stmt FROM @sql_cargo;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Garante que a tabela de categorias exista.
CREATE TABLE IF NOT EXISTS categorias (
  id_categoria INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(80) NOT NULL UNIQUE
);

-- Garante que a tabela produtos tenha id_categoria.
SET @existe_id_categoria = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'produtos'
    AND COLUMN_NAME = 'id_categoria'
);

SET @sql_produto_categoria = IF(
  @existe_id_categoria = 0,
  'ALTER TABLE produtos ADD COLUMN id_categoria INT NULL',
  'SELECT "Coluna id_categoria já existe em produtos" AS mensagem'
);

PREPARE stmt FROM @sql_produto_categoria;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Garante que a chave estrangeira de produtos para categorias exista.
SET @existe_fk_produto_categoria = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'produtos'
    AND CONSTRAINT_NAME = 'fk_produto_categoria'
);

SET @sql_fk_produto_categoria = IF(
  @existe_fk_produto_categoria = 0,
  'ALTER TABLE produtos ADD CONSTRAINT fk_produto_categoria FOREIGN KEY (id_categoria) REFERENCES categorias(id_categoria)',
  'SELECT "Chave fk_produto_categoria já existe" AS mensagem'
);

PREPARE stmt FROM @sql_fk_produto_categoria;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Categorias iniciais.
INSERT IGNORE INTO categorias (nome) VALUES
('Papelaria'),
('Material escolar'),
('Eletrônicos');

CREATE TABLE IF NOT EXISTS condicoes_pagamento_parcelas (
  id_parcela_condicao INT AUTO_INCREMENT PRIMARY KEY,
  id_condicao_pagamento INT NOT NULL,
  numero_parcela INT NOT NULL,
  dias INT NOT NULL,
  percentual DECIMAL(10,2) NOT NULL,
  forma_pagamento VARCHAR(80) NOT NULL,
  FOREIGN KEY (id_condicao_pagamento)
    REFERENCES condicoes_pagamento(id_condicao_pagamento) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS transportadores (
  id_transportador INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(100) NOT NULL,
  documento VARCHAR(20),
  telefone VARCHAR(20),
  id_cidade INT NULL,
  FOREIGN KEY (id_cidade) REFERENCES cidades(id_cidade) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS compras (
  id_compra INT AUTO_INCREMENT PRIMARY KEY,
  numero_nfe INT NOT NULL,
  serie SMALLINT NOT NULL,
  modelo_fiscal CHAR(2) NOT NULL,
  chave_nfe CHAR(44) NOT NULL UNIQUE,
  id_fornecedor INT NOT NULL,
  data_emissao DATE NOT NULL,
  data_entrada DATE NOT NULL,
  hora_entrada TIME NOT NULL,
  id_condicao_pagamento INT NOT NULL,
  forma_pagamento TEXT NOT NULL,
  id_transportador INT,
  veiculo VARCHAR(20),
  frete_por_conta CHAR(1) NOT NULL,
  total DECIMAL(12,2) NOT NULL,
  UNIQUE KEY uk_compra_nota (id_fornecedor, modelo_fiscal, serie, numero_nfe),
  FOREIGN KEY (id_fornecedor) REFERENCES fornecedores(id_fornecedor),
  FOREIGN KEY (id_condicao_pagamento) REFERENCES condicoes_pagamento(id_condicao_pagamento),
  FOREIGN KEY (id_transportador) REFERENCES transportadores(id_transportador)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS compra_itens (
  id_compra_item INT AUTO_INCREMENT PRIMARY KEY,
  id_compra INT NOT NULL,
  id_produto INT NOT NULL,
  quantidade INT NOT NULL,
  valor_unitario DECIMAL(10,2) NOT NULL,
  desconto DECIMAL(10,2) NOT NULL,
  total DECIMAL(12,2) NOT NULL,
  FOREIGN KEY (id_compra) REFERENCES compras(id_compra),
  FOREIGN KEY (id_produto) REFERENCES produtos(id_produto)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS veiculos (
  id_veiculo INT AUTO_INCREMENT PRIMARY KEY,
  placa CHAR(7) NOT NULL UNIQUE,
  descricao VARCHAR(80)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cria a coluna somente se ainda não existir.
SET @existe_id_veiculo = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'compras'
    AND COLUMN_NAME = 'id_veiculo'
);

SET @sql_id_veiculo = IF(
  @existe_id_veiculo = 0,
  'ALTER TABLE compras ADD COLUMN id_veiculo INT NULL AFTER id_transportador',
  'SELECT ''A coluna compras.id_veiculo já existe'' AS mensagem'
);

PREPARE stmt FROM @sql_id_veiculo;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Cria a chave estrangeira somente se o vínculo ainda não existir.
SET @existe_fk_compra_veiculo = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'compras'
    AND COLUMN_NAME = 'id_veiculo'
    AND REFERENCED_TABLE_SCHEMA = DATABASE()
    AND REFERENCED_TABLE_NAME = 'veiculos'
    AND REFERENCED_COLUMN_NAME = 'id_veiculo'
);

SET @sql_fk_compra_veiculo = IF(
  @existe_fk_compra_veiculo = 0,
  'ALTER TABLE compras ADD CONSTRAINT fk_compra_veiculo
   FOREIGN KEY (id_veiculo) REFERENCES veiculos(id_veiculo)',
  'SELECT ''A chave estrangeira de compras para veiculos já existe'' AS mensagem'
);

PREPARE stmt FROM @sql_fk_compra_veiculo;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Usuários do login. As senhas são gravadas com hash (scrypt) pela API;
-- ao iniciar com a tabela vazia, a API cria Admin, Gerente, Vendedor e Estoquista (senha 1234).
CREATE TABLE IF NOT EXISTS usuarios (
  id_usuario INT AUTO_INCREMENT PRIMARY KEY,
  usuario VARCHAR(50) NOT NULL UNIQUE,
  nome VARCHAR(100) NULL,
  senha_hash VARCHAR(200) NOT NULL,
  perfil VARCHAR(20) NOT NULL DEFAULT 'Vendedor',
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  data_cadastro DATETIME NULL
);
