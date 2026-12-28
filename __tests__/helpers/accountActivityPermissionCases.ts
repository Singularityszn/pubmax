import { describe, expect, it } from "vitest";

type Attempt = (role: "anon" | "authenticated", sub: string | null, statement: string) => { ok: boolean };

export function accountActivityPermissionCases(attempt: Attempt, alice: string, bob: string) {
  describe("account activity days (0319) pub daily counts (0325), pub visits (0327), pub costs (0332, 0343), pub stock and orders (0333, 0344, 0346) and pub tabs (0345, 0347)", () => {
    it("denies browser roles the private rows and service functions", () => {
      for (const [role, sub] of [["anon", null], ["authenticated", alice], ["authenticated", bob]] as const) {
        expect(attempt(role, sub, "select * from public.account_active_days").ok).toBe(false);
        expect(attempt(role, sub, "delete from public.account_active_days").ok).toBe(false);
        expect(attempt(role, sub, `select public.record_account_active_day('${alice}', 'phone', 'web', 'safari')`).ok).toBe(false);
        expect(attempt(role, sub, "select public.account_activity_metrics()").ok).toBe(false);
        expect(attempt(role, sub, "select * from public.venue_daily_counts").ok).toBe(false);
        expect(attempt(role, sub, "select public.record_venue_daily_count('venue-1', 'opened')").ok).toBe(false);
        for (const table of ["pub_rewards", "pub_visits", "pub_reward_uses", "pub_visit_codes", "pub_cost_lines", "pub_drink_costs", "pub_cost_settings", "pub_stock_lines", "pub_stock_moves", "pub_supplier_orders", "pub_drink_specs", "pub_tabs"]) {
          expect(attempt(role, sub, `select * from public.${table}`).ok).toBe(false);
          expect(attempt(role, sub, `delete from public.${table}`).ok).toBe(false);
        }
        expect(attempt(role, sub, "select * from public.use_pub_visit_code('ABCDEF', array['venue-1'], gen_random_uuid())").ok).toBe(false);
        expect(attempt(role, sub, `select public.count_pub_stock_line('venue-1', array['venue-1'], array['${alice}']::uuid[], '${alice}', gen_random_uuid(), 'mild|11 gal keg', 1)`).ok).toBe(false);
        expect(attempt(role, sub, `select public.append_pub_stock_moves('venue-1', array['venue-1'], array['${alice}']::uuid[], '${alice}', '[]'::jsonb)`).ok).toBe(false);
        expect(attempt(role, sub, `select * from public.pub_stock_moved(array['venue-1'], array['${alice}']::uuid[])`).ok).toBe(false);
        expect(attempt(role, sub, `select * from public.pub_orders_for_stock(array['venue-1'], array['${alice}']::uuid[], 20)`).ok).toBe(false);
        expect(attempt(role, sub, `select public.add_pub_supplier_order('venue-1', array['venue-1'], array['${alice}']::uuid[], '${alice}', 'Zed', '[{}]'::jsonb, 'zed-order-0001', 20)`).ok).toBe(false);
        expect(attempt(role, sub, "select public.pub_order_packs('2'::jsonb, 1)").ok).toBe(false);
        expect(attempt(role, sub, "select public.pub_supplier_order_lines_ok('[]'::jsonb)").ok).toBe(false);
        expect(attempt(role, sub, `select public.move_pub_supplier_order('venue-1', array['venue-1'], array['${alice}']::uuid[], '${alice}', gen_random_uuid(), 'sent', 1, null)`).ok).toBe(false);
        expect(attempt(role, sub, `select public.change_pub_tab_stock(array['venue-1'], array['${alice}']::uuid[], '${alice}', gen_random_uuid(), 0, 'void', '[]'::jsonb, gen_random_uuid(), '[]'::jsonb)`).ok).toBe(false);
        for (const view of ["account_activity_days", "plans_daily", "pint_drops_daily", "community_prices", "drinks", "pub_heritage"]) {
          expect(attempt(role, sub, `select * from analytics_export.${view}`).ok).toBe(false);
        }
      }
    });
  });
}
