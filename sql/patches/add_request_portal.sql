-- Request Portal — TNFG_INTAKE (copia de tnfg-intake-api/sql/request-portal/01_request_portal_schema.sql).
-- Lo aplica `npm run sync:glide-requests` si la tabla `request` todavía no existe.
-- Cada request se relaciona a un usuario/rep (related_user_id) cuando aplica.

CREATE TABLE IF NOT EXISTS ref_request_group (
  id_request_group tinyint NOT NULL AUTO_INCREMENT,
  group_code varchar(40) NOT NULL,
  group_label varchar(100) NOT NULL,
  group_description varchar(500) DEFAULT NULL,
  display_order smallint NOT NULL DEFAULT 0,
  is_active tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id_request_group),
  UNIQUE KEY uk_request_group_code (group_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ref_request_status (
  id_request_status smallint NOT NULL AUTO_INCREMENT,
  status_code varchar(40) NOT NULL,
  status_label varchar(100) NOT NULL,
  display_order smallint NOT NULL DEFAULT 0,
  is_terminal tinyint(1) NOT NULL DEFAULT 0 COMMENT 'Completed/Closed/Denied',
  is_active tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id_request_status),
  UNIQUE KEY uk_request_status_code (status_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ref_request_type (
  id_request_type smallint NOT NULL AUTO_INCREMENT,
  id_request_group tinyint NOT NULL,
  type_code varchar(60) NOT NULL,
  type_label varchar(120) NOT NULL,
  type_description varchar(500) DEFAULT NULL,
  requires_related_user tinyint(1) NOT NULL DEFAULT 0,
  requires_onboard_email tinyint(1) NOT NULL DEFAULT 0,
  display_order smallint NOT NULL DEFAULT 0,
  is_active tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id_request_type),
  UNIQUE KEY uk_request_type_code (type_code),
  KEY idx_request_type_group (id_request_group),
  CONSTRAINT fk_request_type_group FOREIGN KEY (id_request_group)
    REFERENCES ref_request_group (id_request_group)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS request (
  id_request int NOT NULL AUTO_INCREMENT,
  id_request_type smallint NOT NULL,
  id_request_status smallint NOT NULL,
  submitted_by_user_id int NOT NULL COMMENT 'Quien abre el request',
  related_user_id int DEFAULT NULL COMMENT 'Usuario/rep afectado (level-up, offboard, etc.)',
  id_company_office int DEFAULT NULL,
  onboard_email varchar(255) DEFAULT NULL COMMENT 'Solo Onboard: email del nuevo hire',
  title varchar(255) DEFAULT NULL COMMENT 'Subtítulo libre (ej. Orlando Onboarding)',
  description mediumtext,
  payload_json JSON DEFAULT NULL COMMENT 'Typed fields per request type (e.g. onboard)',
  needs_approval tinyint(1) NOT NULL DEFAULT 0,
  completed_at datetime DEFAULT NULL,
  closed_at datetime DEFAULT NULL,
  created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by_user_id int DEFAULT NULL,
  updated_by_user_id int DEFAULT NULL,
  PRIMARY KEY (id_request),
  KEY idx_request_status (id_request_status),
  KEY idx_request_type (id_request_type),
  KEY idx_request_submitter (submitted_by_user_id),
  KEY idx_request_related_user (related_user_id),
  KEY idx_request_office (id_company_office),
  KEY idx_request_created (created_at),
  CONSTRAINT fk_request_type FOREIGN KEY (id_request_type)
    REFERENCES ref_request_type (id_request_type),
  CONSTRAINT fk_request_status FOREIGN KEY (id_request_status)
    REFERENCES ref_request_status (id_request_status),
  CONSTRAINT fk_request_submitter FOREIGN KEY (submitted_by_user_id)
    REFERENCES app_user (id_user),
  CONSTRAINT fk_request_related_user FOREIGN KEY (related_user_id)
    REFERENCES app_user (id_user),
  CONSTRAINT fk_request_office FOREIGN KEY (id_company_office)
    REFERENCES ref_company_office (id_company_office),
  CONSTRAINT fk_request_created_by FOREIGN KEY (created_by_user_id)
    REFERENCES app_user (id_user),
  CONSTRAINT fk_request_updated_by FOREIGN KEY (updated_by_user_id)
    REFERENCES app_user (id_user)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Request Portal — tickets internos ligados a un usuario/rep';

CREATE TABLE IF NOT EXISTS request_attachment (
  id_request_attachment int NOT NULL AUTO_INCREMENT,
  id_request int NOT NULL,
  file_kind enum('image','file') NOT NULL DEFAULT 'file',
  file_name varchar(255) NOT NULL,
  file_url varchar(1000) DEFAULT NULL COMMENT 'URL o path; upload real TBD',
  mime_type varchar(120) DEFAULT NULL,
  created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_user_id int DEFAULT NULL,
  PRIMARY KEY (id_request_attachment),
  KEY idx_request_attachment_request (id_request),
  CONSTRAINT fk_request_attachment_request FOREIGN KEY (id_request)
    REFERENCES request (id_request) ON DELETE CASCADE,
  CONSTRAINT fk_request_attachment_created_by FOREIGN KEY (created_by_user_id)
    REFERENCES app_user (id_user)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS request_comment (
  id_request_comment int NOT NULL AUTO_INCREMENT,
  id_request int NOT NULL,
  body text NULL,
  file_url varchar(1000) DEFAULT NULL,
  file_name varchar(255) DEFAULT NULL,
  mime_type varchar(120) DEFAULT NULL,
  created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_user_id int DEFAULT NULL,
  PRIMARY KEY (id_request_comment),
  KEY idx_request_comment_request (id_request),
  KEY idx_request_comment_created (id_request, created_at),
  CONSTRAINT fk_request_comment_request FOREIGN KEY (id_request)
    REFERENCES request (id_request) ON DELETE CASCADE,
  CONSTRAINT fk_request_comment_created_by FOREIGN KEY (created_by_user_id)
    REFERENCES app_user (id_user)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Request Portal — comments / chat on a ticket';

INSERT IGNORE INTO ref_request_status (id_request_status, status_code, status_label, display_order, is_terminal) VALUES
(1,  'NOT_STARTED',          'Not Started',          10, 0),
(2,  'IN_PROGRESS',          'In Progress',          20, 0),
(3,  'IN_REVIEW',            'In Review',            30, 0),
(4,  'TECHNICAL_REVIEW',     'Technical Review',     40, 0),
(5,  'NEEDS_APPROVAL',       'Needs Approval',       50, 0),
(6,  'COMPLETED',            'Completed',            60, 1),
(7,  'COMPLETED_CONFIRMED',  'Completed Confirmed',  70, 1),
(8,  'NEEDS_MORE_INFO',      'Needs more Info',      80, 0),
(9,  'TBD_NUBIA',            'TBD - Nubia',           90, 0),
(10, 'CLOSED',               'Closed',              100, 1),
(11, 'DENIED',               'Denied',              110, 1),
(12, 'ADMINISTRATOR_APPROVAL', 'Administrator Approval', 45, 0);

INSERT IGNORE INTO ref_request_group (id_request_group, group_code, group_label, group_description, display_order) VALUES
(1, 'HR',               'HR',      'Find here all the human Resources related requests, employee status, compensation, Payments, etc.', 10),
(2, 'INTAKE_RETENTION', 'Intake',  'Intake & Retention related requests. Case Transfers, Audits and Customer Support', 20),
(3, 'IT',               'IT',      'To submit app issues or bugs, request enhancements and provide feedback and ask for Logs/Machine outputs', 30),
(4, 'FINANCE',          'Finance', 'Request reimbursements for everything from misc or travel expenses to Boost pay back.', 40);

INSERT IGNORE INTO ref_request_type
  (id_request_type, id_request_group, type_code, type_label, type_description, requires_related_user, requires_onboard_email, display_order)
VALUES
(1, 1, 'HR_ONBOARD',            'HR - Onboard',                       'A new hire has completed their interview process and is officially onboarded, set user in App.', 0, 1, 10),
(2, 1, 'HR_OFFBOARD',           'HR - Offboard/Pause Deal',           'Offboard or pause deal of an active employee as last step of termination process.', 1, 0, 20),
(3, 1, 'HR_REHIRE',             'HR - Rehire',                        'A previously terminated employee is returning and is officially part of the company', 1, 0, 30),
(4, 1, 'HR_LEVEL_UP',           'HR - Level Up',                      'An active employee/Rep merits a level up or was confirmed to receive a raise', 1, 0, 40),
(5, 1, 'HR_REDUCTION',          'HR - Reduction',                     'An active employee is receiving a reduction in compensation and metrics criteria.', 1, 0, 50),
(6, 1, 'HR_ROSTER_CHANGE',      'HR - Roster Change',                 'An active employee is changing or switching from Team/Pod/Office or is being Leveled up to a position that merits a re-orientation', 1, 0, 60),
(7, 1, 'HR_PAY_ISSUE',          'HR - Pay Issue',                     'Issues related with payments', 1, 0, 70),
(10, 2, 'INTAKE_SUPPORT',       'Intake - Support',                   'Intake customer / process support request.', 0, 0, 10),
(11, 2, 'RETENTION_SUPPORT',    'Retention - Support',                'A problem lead requires retention intervention/assistance.', 0, 0, 20),
(12, 2, 'AUDIT_SUPPORT',        'Audit - Support',                    'A problem log needs to be revised due to inconsistencies.', 0, 0, 30),
(13, 2, 'INTAKE_TRANSFER',      'Intake - Transfer Cases',            'A case needs to be transferred to a different case manager.', 0, 0, 40),
(14, 2, 'INTAKE_CONFLICT',      'Intake - Conflict case',             'A case presenting an issue between different submitters/teams up to discussion of belonging.', 0, 0, 50),
(20, 3, 'IT_REPORT_BUG',        'IT - Report Bug',                    'A bug/error was found within the App', 0, 0, 10),
(21, 3, 'IT_FEATURE',           'IT - Feature Enhancement',           'You have a suggestion to improve the systems/processes', 0, 0, 20),
(22, 3, 'IT_REQUEST_LOG',       'IT - Request Log',                   'Logs report are required for operation or business decision.', 0, 0, 30),
(23, 3, 'IT_MACHINE_OUTPUT',    'IT - Request Machine OutPut',        'A rep''s Machine Output is required for operations or business decision', 0, 0, 40),
(30, 4, 'FINANCE_REIMB_BOOST',  'Finance - Reimbursement - Boost',    'A Boost reimbursement is required, subject to verification', 0, 0, 10),
(31, 4, 'FINANCE_REIMB_TRAVEL', 'Finance - Reimbursement - Travel',   'You need a reimbursement for travel concept', 0, 0, 20),
(32, 4, 'FINANCE_REIMB_MEALS',  'Finance - Reimbursement - Meals/Birthday', 'You need a reimbursement for expenses related to an event or meals on a business context', 0, 0, 30),
(33, 4, 'FINANCE_REIMB_MISC',   'Finance - Reimbursement - Misc',     'You need a reimbursement for miscellaneous concept', 0, 0, 40);
