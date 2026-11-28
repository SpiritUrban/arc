import { CartPage } from "../cart/page.tsx";
import { UsersPage } from "../users/page.tsx";

export const title = "Кошик — ARC Workspace";

export default function CartScreen() {
  return (
    <section>
      <h1>Кошик</h1>
      <div class="content-grid">
        <UsersPage />
        <CartPage />
      </div>
    </section>
  );
}
