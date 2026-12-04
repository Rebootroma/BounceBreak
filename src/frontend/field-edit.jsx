import React, { useState, useCallback } from "react";
import ForgeReconciler, { Label, Select, useProductContext } from "@forge/react";
import { CustomFieldEdit } from "@forge/react/jira";
import { view } from "@forge/bridge";

// Keep in sync with TEAMS in src/types.ts (not imported: the Custom UI/UI Kit jsx bundle is built
// separately from the TS backend, and the import is unverified without a deploy).
const OPTIONS = ["Network", "Desktop", "Identity", "Access"].map((t) => ({ label: t, value: t }));

const Edit = () => {
  const context = useProductContext();
  const [value, setValue] = useState(undefined);
  const current = context?.extension?.fieldValue ?? null;
  const selected = value === undefined ? current : value;
  const onSubmit = useCallback(async () => {
    try { await view.submit(selected); } catch (e) { console.error(e); }
  }, [selected]);
  return (
    <CustomFieldEdit onSubmit={onSubmit}>
      <Label labelFor="owning-team">Owning team</Label>
      <Select
        inputId="owning-team"
        options={OPTIONS}
        value={OPTIONS.find((o) => o.value === selected) ?? null}
        onChange={(o) => setValue(o ? o.value : null)}
      />
    </CustomFieldEdit>
  );
};

ForgeReconciler.render(<React.StrictMode><Edit /></React.StrictMode>);
