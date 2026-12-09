import { describe, expect, it } from "vitest";
import { accessModules, hasModule, pageModule } from "@/lib/module-access";
import {
  ACCESO_RECLAMOS, claveAgente, debeEscalar, decidirRegistro, destinoPorTipo, diasHabilesEntre, enmascararDni, estaVencido, normalizarDni, numeroReclamo,
  validarAlta, validarCambio, type EstadoReclamo, type TipoReclamo,
} from "@/lib/reclamos";

const existente = (id: number, tipo: TipoReclamo, estado: EstadoReclamo, idRedencion: string | null = "900100", dia = id) => ({
  id, tipo, estado, idRedencion, dni: "30111222", createdAt: new Date(Date.UTC(2026, 11, dia)),
});

describe("reclamos: reiteración", () => {
  const nuevo = { dni: "30111222", idRedencion: "900100", tipo: "NO_RECIBIO" as TipoReclamo };

  it("el mismo reclamo abierto suma una reiteración", () => {
    expect(decidirRegistro(nuevo, [existente(1, "NO_RECIBIO", "EN_GESTION")])).toEqual({ tipo: "REITERACION", reclamoId: 1 });
  });
  it("no recibió, reenvío y entrega urgente son el mismo reclamo sobre el mismo canje", () => {
    expect(decidirRegistro(nuevo, [existente(1, "REENVIO", "NUEVO")])).toEqual({ tipo: "REITERACION", reclamoId: 1 });
    expect(decidirRegistro({ ...nuevo, tipo: "ENTREGA_URGENTE" }, [existente(1, "NO_RECIBIO", "NUEVO")]).tipo).toBe("REITERACION");
  });
  it("otro canje, otro tipo u otro socio abren un reclamo nuevo", () => {
    expect(decidirRegistro({ ...nuevo, idRedencion: "900200" }, [existente(1, "NO_RECIBIO", "NUEVO")])).toEqual({ tipo: "NUEVO", anteriorId: null });
    expect(decidirRegistro({ ...nuevo, tipo: "GARANTIA" }, [existente(1, "NO_RECIBIO", "NUEVO")])).toEqual({ tipo: "NUEVO", anteriorId: null });
    expect(decidirRegistro({ ...nuevo, dni: "30111223" }, [existente(1, "NO_RECIBIO", "NUEVO")])).toEqual({ tipo: "NUEVO", anteriorId: null });
  });
  it("si el anterior está cerrado se abre uno nuevo que apunta al último", () => {
    const cerrados = [existente(1, "NO_RECIBIO", "CERRADO"), existente(2, "REENVIO", "DESCARTADO")];
    expect(decidirRegistro(nuevo, cerrados)).toEqual({ tipo: "NUEVO", anteriorId: 2 });
  });
  it("prefiere el abierto aunque haya uno cerrado más nuevo", () => {
    expect(decidirRegistro(nuevo, [existente(1, "NO_RECIBIO", "RESPONDIDO"), existente(2, "NO_RECIBIO", "CERRADO")]))
      .toEqual({ tipo: "REITERACION", reclamoId: 1 });
  });
  it("sin canje, se compara por tipo", () => {
    const reintegro = { dni: "30111222", idRedencion: null, tipo: "REINTEGRO_PUNTOS" as TipoReclamo };
    expect(decidirRegistro(reintegro, [existente(1, "REINTEGRO_PUNTOS", "NUEVO", null)]).tipo).toBe("REITERACION");
    expect(decidirRegistro(reintegro, [existente(1, "REINTEGRO_PUNTOS", "NUEVO", "900100")]).tipo).toBe("NUEVO");
  });
  it("Otro nunca se suma como reiteración", () => {
    const otro = { dni: "30111222", idRedencion: null, tipo: "OTRO" as TipoReclamo };
    expect(decidirRegistro(otro, [existente(1, "OTRO", "NUEVO", null)])).toEqual({ tipo: "NUEVO", anteriorId: null });
  });
  it("la clave del agente junta la familia y el canje de una llamada", () => {
    expect(claveAgente("c1", "REENVIO", "900100")).toBe(claveAgente("c1", "NO_RECIBIO", "900100"));
    expect(claveAgente("c1", "GARANTIA", null)).toBe("agente:c1:GARANTIA:");
  });
  it("a la tercera vez se marca para supervisión, salvo que ya esté cerrado", () => {
    expect(debeEscalar(2, "NUEVO")).toBe(false);
    expect(debeEscalar(3, "EN_GESTION")).toBe(true);
    expect(debeEscalar(5, "CERRADO")).toBe(false);
  });
});

describe("reclamos: datos", () => {
  it("el DNI se limpia y se enmascara en listas", () => {
    expect(normalizarDni("30.111.222")).toBe("30111222");
    expect(normalizarDni("7111222")).toBe("7111222");
    expect(normalizarDni("123")).toBeNull();
    expect(enmascararDni("30111222")).toBe("•••••222");
    expect(numeroReclamo(42)).toBe("R-00042");
  });
  it("los reintegros van a su propia bandeja", () => {
    expect(destinoPorTipo("REINTEGRO_PUNTOS")).toBe("REINTEGRO");
    expect(destinoPorTipo("PRODUCTO_DANADO")).toBe("LOGISTICA");
  });
  it("valida el alta y limpia teléfono y puntos", () => {
    const ok = validarAlta({
      tipo: "NO_RECIBIO", dni: "30.111.222", apellidoNombre: "  Pérez   Ana ", descripcion: "No llegó la freidora",
      telefono: "(341) 555-0101", puntos: "12.500", idRedencion: "900100",
    });
    expect(ok).toEqual({ ok: true, alta: {
      tipo: "NO_RECIBIO", dni: "30111222", apellidoNombre: "Pérez Ana", idRedencion: "900100", descripcion: "No llegó la freidora",
      telefono: "3415550101", mail: null, direccionNueva: null, puntos: 12500,
    } });
  });
  it("rechaza lo que falta o no tiene forma", () => {
    const base = { tipo: "NO_RECIBIO", dni: "30111222", apellidoNombre: "Pérez Ana", descripcion: "x" };
    expect(validarAlta({ ...base, tipo: "CUALQUIERA" }).ok).toBe(false);
    expect(validarAlta({ ...base, dni: "12" }).ok).toBe(false);
    expect(validarAlta({ ...base, descripcion: " " }).ok).toBe(false);
    expect(validarAlta({ ...base, telefono: "1234" }).ok).toBe(false);
    expect(validarAlta({ ...base, mail: "ana@" }).ok).toBe(false);
    expect(validarAlta({ ...base, idRedencion: "90 01" }).ok).toBe(false);
  });
  it("no deja pasar a Respondido sin respuesta para el socio", () => {
    expect(validarCambio({ estado: "RESPONDIDO" }, { estado: "EN_GESTION", respuestaParaSocio: null }).ok).toBe(false);
    expect(validarCambio({ estado: "RESPONDIDO", respuestaParaSocio: "Sale el lunes." }, { estado: "EN_GESTION", respuestaParaSocio: null }))
      .toEqual({ ok: true, cambio: { estado: "RESPONDIDO", respuestaParaSocio: "Sale el lunes." } });
    expect(validarCambio({ respuestaParaSocio: "" }, { estado: "A_CONTACTAR", respuestaParaSocio: "Sale el lunes." }).ok).toBe(false);
    expect(validarCambio({ estado: "CERRADO" }, { estado: "EN_GESTION", respuestaParaSocio: null }).ok).toBe(true);
    expect(validarCambio({ estado: "OTRO" }, { estado: "NUEVO", respuestaParaSocio: null }).ok).toBe(false);
  });
});

describe("reclamos: vencidos", () => {
  it("cuenta días hábiles sin fines de semana", () => {
    // Lunes 7/12/2026 a lunes 14/12/2026: cinco días hábiles.
    expect(diasHabilesEntre(new Date("2026-12-07T12:00:00Z"), new Date("2026-12-14T12:00:00Z"))).toBe(5);
  });
  it("logística vence a los 14 días corridos y reintegros a los 15 hábiles", () => {
    const alta = new Date("2026-11-02T12:00:00Z");
    expect(estaVencido({ estado: "NUEVO", destino: "LOGISTICA", createdAt: alta }, new Date("2026-11-16T13:00:00Z"))).toBe(true);
    expect(estaVencido({ estado: "NUEVO", destino: "REINTEGRO", createdAt: alta }, new Date("2026-11-16T13:00:00Z"))).toBe(false);
    expect(estaVencido({ estado: "NUEVO", destino: "REINTEGRO", createdAt: alta }, new Date("2026-11-24T13:00:00Z"))).toBe(true);
    expect(estaVencido({ estado: "CERRADO", destino: "LOGISTICA", createdAt: alta }, new Date("2026-12-30T13:00:00Z"))).toBe(false);
  });
});

describe("reclamos: acceso", () => {
  it("por ahora solo lo ven los administradores", () => {
    expect(pageModule("/reclamos")).toBe(ACCESO_RECLAMOS);
    expect("reclamos" in accessModules).toBe(false);
    expect(hasModule({ role: "ADMIN", moduleAccess: [] }, ACCESO_RECLAMOS)).toBe(true);
    expect(hasModule({ role: "VENDEDOR", moduleAccess: ["reclamos", "ventas"] }, ACCESO_RECLAMOS)).toBe(false);
  });
});
