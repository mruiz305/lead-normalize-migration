-- Identidad de origen del Request Portal de Glide ($rowID).
-- Los tickets que nacen en el portal quedan con glide_row_id NULL.

ALTER TABLE `request`
  ADD COLUMN glide_row_id varchar(64) DEFAULT NULL
    COMMENT 'Glide $rowID de generalRequestPortal'
    AFTER id_request,
  ADD UNIQUE KEY uk_request_glide_row_id (glide_row_id);
