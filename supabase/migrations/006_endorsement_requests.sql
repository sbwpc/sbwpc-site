-- SBWPC: endorsement request responses, kept private and shown in the Sanity Studio.
-- Run once in the Supabase SQL editor, after 005_studio_signin.sql.
--
-- The Candidate Endorsement Request form is a Google Form. Its answers land in a Google Sheet.
-- A small script on that Sheet sends each new response to the website's server
-- (web/netlify/functions/endorsement-intake.mjs), which saves it here. The Studio screen
-- "Endorsement requests" reads it back through web/netlify/functions/endorsement-requests.mjs.
--
-- The Sanity dataset is public, so candidate contact details must never be stored there.
-- This table has row level security on and NO policies. Nobody signed in through the public
-- key or an admin session can read or write it. Only the website's server (service role) can.

create table public.endorsement_requests (
  id uuid primary key default gen_random_uuid(),
  -- Fingerprint of the response (time submitted plus every answer). Sending the same response twice saves it once.
  source_key text not null unique,
  submitted_at timestamptz,
  received_at timestamptz not null default now(),
  -- Pulled out of the answers for the list screen. The full answers are kept untouched below.
  candidate text,
  office text,
  email text,
  -- [{"q": "question text", "a": "answer text"}, ...] in the order the form asks them
  answers jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array')
);

create index endorsement_requests_newest on public.endorsement_requests (submitted_at desc nulls last, received_at desc);

alter table public.endorsement_requests enable row level security;

revoke all on public.endorsement_requests from anon, authenticated, public;
grant all on public.endorsement_requests to service_role;
