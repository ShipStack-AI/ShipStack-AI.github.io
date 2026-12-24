select p.id, p.plan as old_plan, b.plan as new_plan
from public.profiles p
left join public.billing b on b.user_id = p.id
where coalesce(b.plan, 'free') is distinct from p.plan;
