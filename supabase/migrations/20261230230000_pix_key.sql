-- Valora - The Pix key of the company
-- Apply after 20261230210000_admin_invitations.sql.
--
-- Two columns in the company, read by everyone in it and changed only by who changes the company:
--   * pix_key, as the bank knows it: a CPF or a CNPJ without marks, +55 and a cell phone, an e-mail in small letters, or a
--     random key;
--   * pix_on_proposals: whether the PDF of a proposal has the QR Code that pays it.
-- No record is changed. Any version of the app works with this file. Can be run again. The last result must say "Pronto".

alter table public.companies
  add column if not exists pix_key text,
  add column if not exists pix_on_proposals boolean not null default false;

alter table public.companies
  drop constraint if exists companies_pix_key_check,
  add constraint companies_pix_key_check check (
    pix_key ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2}|\+55[1-9]{2}9[0-9]{8}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$'
    or (pix_key ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and pix_key = lower(pix_key) and char_length(pix_key) <= 77)
  );

select 'Pronto: a empresa pode ter uma chave Pix.' as resultado;
