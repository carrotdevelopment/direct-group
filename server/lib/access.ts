import "server-only";
import { auth } from "@/auth";
import { hasModule, PASAJES_ALL } from "@/lib/module-access";
import { clientScopeFor, clientViewScopeFor, type ClientScope } from "@/lib/client-scope";
import { NextResponse } from "next/server";
import { redirect } from "next/navigation";

export async function requirePageModule(module: string) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!hasModule(session.user, module)) redirect("/sin-acceso");
  return session.user;
}

// Página a la que se entra con cualquiera de los módulos indicados.
export async function requireAnyPageModule(modules: string[]) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!modules.some((module) => hasModule(session.user, module))) redirect("/sin-acceso");
  return session.user;
}

export async function checkApiAccess(modules: string[], write = false) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ message: "Iniciá sesión para continuar." }, { status: 401 });
  if (!modules.some(module => hasModule(session.user, module)) || (write && session.user.role === "LECTURA")) {
    return NextResponse.json({ message: "No tenés permiso para realizar esta operación." }, { status: 403 });
  }
  return null;
}

// Clientes con los que puede operar el usuario (cargar, editar, borrar; null = todos). Se lee de la base
// en cada pedido, así un cambio en Permisos vale enseguida.
export async function currentClientScope(): Promise<ClientScope> {
  return clientScopeFor((await auth())?.user);
}

// Clientes cuyos datos puede consultar el usuario: todos, para cualquier usuario conectado. Se usa solo en
// lecturas; las operaciones siguen validando con currentClientScope.
export async function currentClientViewScope(): Promise<ClientScope> {
  return clientViewScopeFor((await auth())?.user);
}

export function clientForbidden() {
  return NextResponse.json({ ok: false, message: "No tenés acceso a los datos de ese cliente." }, { status: 403 });
}

export async function currentPasajeActor() {
  const user = (await auth())?.user;
  return {
    name: user?.name || user?.email || "desconocido",
    role: user?.role ?? "LECTURA",
    clients: user?.pasajeClients ?? [],
    seesAll: user?.role === "ADMIN" || !!user?.moduleAccess?.includes(PASAJES_ALL),
  };
}

// Nombre con el que se firma lo que hace el usuario (historiales y auditoría).
export async function currentUserName() {
  const user = (await auth())?.user;
  return user?.name || user?.email || "desconocido";
}
