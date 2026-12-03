REVOKE EXECUTE ON FUNCTION public.__probe_has(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.intelligence_audit_changes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.intelligence_audit_changes() TO service_role;