-- Modo prueba, regla del jersey y trazabilidad (1 de diciembre de 2026).

-- Fin de inscripciones con jersey: quien termina de pagar después conserva el cupo, sin jersey.
-- El saldo se puede pagar hasta events.balance_due_at (más el periodo de gracia).
alter table events add column if not exists jersey_deadline_at timestamptz;
comment on column events.jersey_deadline_at is
  'Fin de inscripciones con jersey. Quien completa el pago después conserva el cupo pero no recibe jersey.';

-- Inscripciones de prueba (modo prueba): pagos simulados, fuera de los totales reales, borrables.
alter table registrations add column if not exists is_test boolean not null default false;
comment on column registrations.is_test is 'Inscripción de prueba: no cuenta en los totales y se borra desde el panel.';

-- Se fija al completar el pago: true si se completó antes del cierre del jersey.
alter table registrations add column if not exists jersey_included boolean;
comment on column registrations.jersey_included is 'Jersey incluido: se decide al completar el pago (antes o después del cierre del jersey).';

create index if not exists registrations_event_test_idx on registrations (event_id, is_test, created_at desc);
create index if not exists payment_attempts_gateway_tx_idx on payment_attempts (lower(gateway_tx_id)) where status = 'APPROVED';
