-- Prod.SpecialList usa REF OUT además de ACTIVE/DROPPED. El enum original
-- truncaba REF OUT y el espejo lo colapsaba a ACTIVE.
ALTER TABLE ref_special_list
  MODIFY status_code VARCHAR(32) NOT NULL;
