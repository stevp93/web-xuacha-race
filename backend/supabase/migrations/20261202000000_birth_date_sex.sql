-- Fecha de nacimiento y rama de cada participante. Con ellas el servidor asigna la categoría:
-- rama + edad que la persona cumple en el año del evento (año del evento menos año de nacimiento).
-- Quedan vacías en los registros anteriores; la inscripción las pide antes de asignar la categoría.
alter table participants add column if not exists birth_date date;
alter table participants add column if not exists sex text;
alter table participants drop constraint if exists participants_sex_check;
alter table participants add constraint participants_sex_check check (sex in ('F', 'M'));
alter table participants drop constraint if exists participants_birth_date_check;
alter table participants add constraint participants_birth_date_check check (birth_date >= date '1920-01-01');
