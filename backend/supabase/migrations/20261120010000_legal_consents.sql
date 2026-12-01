-- Prueba de las autorizaciones y aceptaciones (Ley 1581 de 2012, art. 9; Decreto 1377 de 2013, art. 7;
-- Ley 1480 de 2011, art. 50): qué versión de la política o de los términos aceptó cada persona y cuándo.
alter table participants  add column if not exists consent_version text;
alter table registrations add column if not exists terms_accepted_at timestamptz;
alter table registrations add column if not exists terms_version text;
alter table registrations add column if not exists sensitive_consent_at timestamptz;

comment on column participants.consent_version is 'Versión de la Política de tratamiento de datos autorizada (consent_at es la fecha).';
comment on column registrations.terms_accepted_at is 'Aceptación de los Términos y condiciones antes del primer pago.';
comment on column registrations.sensitive_consent_at is 'Autorización expresa para tratar la EPS (dato sensible).';
