import type { PageContext } from "@arc/framework/web";
import { StockAvailability } from "../../cart/stock-availability.tsx";
import { workspaceChanges } from "../../orders/changes.ts";
import { OrdersPage } from "../../orders/page.tsx";
import { UsersPage } from "../../users/page.tsx";

export const title = "Замовлення — ARC Workspace";

export default function OrdersScreen({ own }: PageContext) {
  own(workspaceChanges());
  return (
    <section>
      <h1>Замовлення</h1>
      <div class="content-grid">
        <div>
          <UsersPage />
          <StockAvailability />
        </div>
        <OrdersPage />
      </div>
    </section>
  );
}
