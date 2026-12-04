import React from "react";
import ForgeReconciler, { Text, useProductContext } from "@forge/react";

const View = () => {
  const context = useProductContext();
  const value = context?.extension?.fieldValue;
  return <Text>{value || "—"}</Text>;
};

ForgeReconciler.render(<React.StrictMode><View /></React.StrictMode>);
