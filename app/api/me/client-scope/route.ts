import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { clientScopeFor, clientViewScopeFor } from "@/lib/client-scope";

export const runtime = "nodejs";

// Clientes cuyos datos ve quien está conectado (todos) y con los que puede operar (los asignados; null = todos),
// para que las pantallas ofrezcan los primeros y habiliten la edición solo en los segundos.
export async function GET() {
  const user = (await auth())?.user;
  if (!user) return NextResponse.json({ message: "Iniciá sesión para continuar." }, { status: 401 });
  const view = clientViewScopeFor(user);
  const edit = clientScopeFor(user);
  return NextResponse.json({
    restricted: view !== null,
    clients: view ?? [],
    editRestricted: edit !== null,
    editableClients: edit ?? [],
  });
}
