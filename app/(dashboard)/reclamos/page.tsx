import { requirePageModule } from "@/server/lib/access";
import { ACCESO_RECLAMOS } from "@/lib/reclamos";
import { PageHeader } from "@/components/domain/page-header";
import { ReclamosWorkspace } from "@/components/domain/reclamos-workspace";

export const metadata = { title: "Reclamos" };

export default async function ReclamosPage() {
  const user = await requirePageModule(ACCESO_RECLAMOS);
  return (
    <>
      <PageHeader title="Reclamos" />
      <ReclamosWorkspace puedeEditar={user.role !== "LECTURA"} usuario={user.name || user.email || ""} />
    </>
  );
}
