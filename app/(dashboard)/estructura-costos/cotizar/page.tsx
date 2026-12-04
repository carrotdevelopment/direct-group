import { requirePageModule } from "@/server/lib/access";
import { QuoteWorkspace } from "@/components/domain/quote-workspace";

export const metadata = { title: "Cotizar" };

export default async function CotizarPage() {
  await requirePageModule("precios");
  return <QuoteWorkspace />;
}
