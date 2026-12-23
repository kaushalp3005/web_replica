// Who may open the Customer Returns screens: admins, and anyone whose role holds
// customer_returns.returns.create — store heads, by backend migration 163. The
// server checks every write again (permissions.cr_permission) and holds a
// warehouse-locked user to returns of their own factory units.
import { useHasPermission } from "@/lib/user";

/** The list, dashboard, New, detail and view screens. */
export function useCustomerReturnsAccess(): boolean {
  return useHasPermission("customer_returns", "returns", null, "create");
}

/** Entering, printing and removing a return's boxes. */
export function useCustomerReturnsBoxAccess(): boolean {
  return useHasPermission("customer_returns", "boxes", null, "edit");
}
