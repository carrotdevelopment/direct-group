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

  it("un código repetido en varios meses no genera cambios falsos aunque cambie el orden", () => {
    const base = { client: "Credicoop", clientCode: "4871", uniqueCode: "IMP-3002", active: false };
    const before = [
      { ...base, id: "1", assignedMonth: 10, assignedYear: 2026 },
      { ...base, id: "2", assignedMonth: 11, assignedYear: 2026 },
      { ...base, id: "3", assignedMonth: 12, assignedYear: 2026, active: true },
    ];
    const reordered = [before[2], before[0], before[1]].map((row) => ({ ...row, id: `n${row.id}` }));
    expect(diffMasterRows(before, reordered, clientCodeLogKey, CLIENT_CODE_LOG_FIELDS)).toEqual([]);

    const edited = [{ ...before[2], uniqueCode: "IMP-3010" }, before[0], before[1], { ...base, id: "4", assignedMonth: 1, assignedYear: 2027 }];
    const changes = diffMasterRows(before, edited, clientCodeLogKey, CLIENT_CODE_LOG_FIELDS);
    expect(changes.map((c) => [c.action, c.fields])).toEqual([
      ["cambio", ["uniqueCode"]],
      ["alta", []],
    ]);
    expect(changes[0].before).toBe(before[2]);

    const removed = diffMasterRows(before, [before[0], before[2]], clientCodeLogKey, CLIENT_CODE_LOG_FIELDS);
    expect(removed).toEqual([{ key: "Credicoop · 4871", action: "baja", fields: [], before: before[1] }]);
  });
});
