-- Nombres de abogado que tblLeads (prod) escribe distinto que refAttorneys, mapeados a mano al catálogo.
-- La lee loadAttorneyMap (src/migration/attorneyCatalog.js) cuando el nombre no está en ref_attorney.
-- id_accident_state = 0 vale para cualquier estado. Con un estado, el alias solo aplica a leads con ese
-- estado de accidente y gana sobre la fila con 0 (sirve cuando un mismo texto va a dos abogados).
-- Para agregar un alias: INSERT aquí y en la base. No hace falta tocar código.
CREATE TABLE IF NOT EXISTS ref_attorney_alias (
  id_alias INT NOT NULL AUTO_INCREMENT,
  alias_name VARCHAR(255) NOT NULL COMMENT 'Nombre como viene en tblLeads.attorney (sin sufijo MTD/NS)',
  id_accident_state SMALLINT NOT NULL DEFAULT 0 COMMENT 'ref_state.id_state del accidente; 0 = cualquier estado',
  id_attorney INT NOT NULL COMMENT 'FK ref_attorney',
  note VARCHAR(255) NULL COMMENT 'Por qué se mapeó así',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_alias),
  UNIQUE KEY uq_alias_state (alias_name, id_accident_state),
  KEY idx_alias_attorney (id_attorney),
  CONSTRAINT fk_alias_attorney FOREIGN KEY (id_attorney) REFERENCES ref_attorney (id_attorney)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Alias de nombres de abogado prod → ref_attorney, revisados a mano';

INSERT IGNORE INTO ref_attorney_alias (alias_name, id_accident_state, id_attorney, note) VALUES
  ('Shinner Law/Brian Quinn', 0, 629, 'Catálogo: Shiner Law/Brian Quinn (2026-12-21)'),
  ('Robert Rubenstein (Florida)', 0, 322, 'Catálogo: Robert Rubenstein (FL) (2026-12-21)'),
  ('Steinger Greene & Feiner (SFL/T)', 0, 577, 'Catálogo: Steinger, Greene & Feiner (SFL/T) (2026-12-21)'),
  ('Friendland & Associates (Illinois)', 0, 754, 'Catálogo: Friedland & Associates (Illinois) (2026-12-21)'),
  ('Rubenstein (Boston)', 0, 323, 'Catálogo: Robert Rubenstein (Boston) (2026-12-21)'),
  ('Schuerger Shunnarah (Ohio)', 0, 611, 'Catálogo: Schueger Shunnarah (Ohio) (2026-12-21)'),
  ('Your Insurance Attorney (North Carolina)', 0, 418, 'Catálogo: Your Insurance Attorney (NC) (2026-12-21)'),
  ('Your Insurance Attorney (Texas)', 0, 663, 'Catálogo: Your insurance Attorney (TX) (2026-12-21)'),
  ('Hess Will Assign', 0, 479, 'Hess Will Assign (New Jersey), original de Hess; NJ/FL/IL (2026-12-21)'),
  ('Hess Will Assign', (SELECT id_state FROM ref_state WHERE state_name = 'New York'), 600, 'Accidente en New York: Hess Will Assign (New York) NS (2026-12-21)'),
  ('Kanner & Pintaluga (SFL)', 0, 199, 'Kanner & Pintaluga (Florida); el de sufijo G:0/31 MTD es el 900001 (2026-12-21)'),
  ('Kanner & Pintaluga (ATL)', 0, 185, 'Kanner & Pintaluga (Georgia); el de sufijo G:0/37 MTD es el 900002 (2026-12-21)'),
  ('Mike F - Florida', 0, 640, 'Catálogo: Mike F - Florida (SGF), firma Mike F - Florida (2026-12-21)'),
  ('Mike F (Texas)', 0, 638, 'Catálogo: Mike F - Texas (2026-12-21)'),
  ('Mike F - Texas VG Law Group', 0, 751, 'Catálogo: VG Law Group (Texas), mismo período mar-may 2026 (2026-12-21)'),
  ('Rosenberg & Rosenberg (WC Florida)', 0, 334, 'Catálogo: Rosenberg & Rosenberg, el que lleva Workers Comp (2026-12-21)'),
  ('Steinger, Greene & Feiner (SFL/S)', 0, 370, 'Catálogo: Steinger, Green & Feiner (SFL), mismas clínicas (2026-12-21)'),
  ('Referred Out', 0, 900004, 'No es un abogado: Migration - No match (2026-12-21)'),
  -- sin sufijo MTD; solo Florida para no mandar al de FL un "Robert Rubenstein" de NY/NJ
  ('Robert Rubenstein', (SELECT id_state FROM ref_state WHERE state_name = 'Florida'), 322, 'Robert Rubenstein G:0/67 MTD = mismo contador que Robert Rubenstein (FL) G:0/67 MTD (2026-12-21)');
