import { describe, expect, it } from "vitest";
import { clientCodeLogKey, CLIENT_CODE_LOG_FIELDS, diffMasterRows, PRODUCT_LOG_FIELDS } from "@/lib/master-change-diff";

const product = (code: string, name: string, active = true) => ({ id: code, code, name, active, brand: "", supplier: "", supplierCode: "", category: "", unitsPerPackage: null });

describe("cambios de las tablas maestras", () => {
  it("detecta altas, cambios y bajas de productos", () => {
    const before = [product("luna039v", "Lámpara"), product("pe-vpy250", "Ventilador"), product("viejo", "Borrar")];
    const after = [product("luna039v", "Lámpara"), product("PE-VPY250", "Ventilador", false), product("LUNA039X", "Lámpara nueva")];
    const changes = diffMasterRows(before, after, (row) => row.code, PRODUCT_LOG_FIELDS);
    expect(changes.map((c) => [c.action, c.key, c.fields])).toEqual([
      ["cambio", "PE-VPY250", ["code", "active"]],
      ["alta", "LUNA039X", []],
      ["baja", "viejo", []],
    ]);
  });

  it("los códigos cliente se identifican por cliente y código; igual que antes no es cambio", () => {
    const code = { id: "1", client: "Pampa", clientCode: "76-5205", uniqueCode: "LUNA039X", assignedMonth: 12, assignedYear: 2026, active: true };
    const fixed = { ...code, id: "2", uniqueCode: "luna039v" };
    expect(diffMasterRows([code], [{ ...code, id: "9" }], clientCodeLogKey, CLIENT_CODE_LOG_FIELDS)).toEqual([]);
    const [change] = diffMasterRows([code], [fixed], clientCodeLogKey, CLIENT_CODE_LOG_FIELDS);
    expect(change).toMatchObject({ action: "cambio", key: "Pampa · 76-5205", fields: ["uniqueCode"] });
  });
});
