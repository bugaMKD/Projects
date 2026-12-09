-- Restrict authenticated users to the required CRUD permissions.
REVOKE TRUNCATE, TRIGGER, REFERENCES
ON TABLE public.psp_releases
FROM authenticated;
