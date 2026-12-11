-- Removes the combined save function. Saved plan details and routes remain unchanged.
drop function public.replace_plan_route_with_details_atomic(uuid,text,integer,jsonb,jsonb,boolean,text,timestamptz);
