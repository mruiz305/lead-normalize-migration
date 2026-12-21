-- Abogados que tblLeads (prod) usa pero que no existen en refAttorneys: se agregan solo a ref_attorney.
-- ids >= 900000 reservados para estas filas: los ids de prod vienen de refAttorneys.idAttorney
-- (AUTO_INCREMENT=893 el 2026-12-21), así que el upsert de syncAttorneyCatalog no los pisa.
-- El sync los deja con is_active = 0 porque no vienen de prod; es lo esperado (son históricos).
-- Sin correos ni portal, para que nada operativo los tome.
INSERT IGNORE INTO ref_attorney
  (id_attorney, display_name, firm_name, contract_group, internal_source, is_active, id_state,
   is_emails_enabled, is_emails_ld_enabled, is_misc, is_standard, is_active_on_portal, updated_at)
VALUES
  (900001, 'Kanner & Pintaluga (SFL) G:0/31 MTD (Satisfied)', 'Kanner & Pintaluga (SFL) G:0/31 MTD (Satisfied)', 'Kanner & Pintaluga (SFL) G:0/31 MTD (Satisfied)',
   'Manual 2026-12-21: no existe en refAttorneys', 0,
   (SELECT id_state FROM ref_state WHERE state_name = 'Florida'),
   0, 0, 0, 1, 0, NOW()),
  (900002, 'Kanner & Pintaluga (ATL) G:0/37 MTD (Satisfied)', 'Kanner & Pintaluga (ATL) G:0/37 MTD (Satisfied)', 'Kanner & Pintaluga (ATL) G:0/37 MTD (Satisfied)',
   'Manual 2026-12-21: no existe en refAttorneys', 0,
   (SELECT id_state FROM ref_state WHERE state_name = 'Georgia'),
   0, 0, 0, 1, 0, NOW()),
  -- varios estados en el nombre (y en los leads): sin id_state
  (900003, 'Capitol Injury - Scherger Shunnarah (WA, OR, NM)', 'Capitol Injury - Scherger Shunnarah (WA, OR, NM)', 'Capitol Injury - Scherger Shunnarah (WA, OR, NM)',
   'Manual 2026-12-21: no existe en refAttorneys', 0, NULL,
   0, 0, 0, 1, 0, NOW()),
  -- leads cuyo abogado en prod no es un abogado (p. ej. "Referred Out"); se enlazan vía ref_attorney_alias
  (900004, 'Migration - No match', 'Migration - No match', 'Migration - No match',
   'Manual 2026-12-21: sin abogado real en prod', 0, NULL,
   0, 0, 0, 1, 0, NOW()),
  (900005, 'Keller Keller Caracas Cox and Bellucio', 'Keller Keller Caracas Cox and Bellucio', 'Keller Keller Caracas Cox and Bellucio',
   'Manual 2026-12-21: no existe en refAttorneys', 0,
   (SELECT id_state FROM ref_state WHERE state_name = 'Florida'),
   0, 0, 0, 1, 0, NOW()),
  (900006, 'Robert Dominguez (Washington)', 'Robert Dominguez (Washington)', 'Robert Dominguez (Washington)',
   'Manual 2026-12-21: no existe en refAttorneys', 0,
   (SELECT id_state FROM ref_state WHERE state_name = 'Washington'),
   0, 0, 0, 1, 0, NOW());
