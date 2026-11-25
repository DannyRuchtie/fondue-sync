/** Fill one absent responsive token identity; never edits existing variables or modes. */
import { SyncEngine } from "./engine";
import { read } from "./metadata";
import { canonical } from "./plan";
import type { Bundle } from "./schema";
export async function installResponsiveToken(
  api: PluginAPI,
  bundle: Bundle,
  externalRollbackReceipt: string,
) {
  if (
    !externalRollbackReceipt ||
    externalRollbackReceipt.includes("REPLACE_WITH")
  )
    throw Error("Save the root rollback ledger externally first.");
  const engine = new SyncEngine(api, bundle);
  const token = bundle.tokens.find(
    (t) => t.id === "component-constant-border-width-0",
  );
  if (
    !token ||
    token.type !== "FLOAT" ||
    token.collection !== "Primitives" ||
    token.values.Value !== 0 ||
    token.css !== "0px"
  )
    throw Error("Unexpected zero-border source definition.");
  const ref = engine.index.assets["token:" + token.id];
  if (ref) {
    const existing = await api.variables.getVariableByIdAsync(ref.id);
    if (!existing || existing.resolvedType !== "FLOAT")
      throw Error("Existing zero-border identity needs review.");
    return { status: "already-managed", id: existing.id };
  }
  const collectionId = engine.index.collections.Primitives;
  const collection = collectionId
    ? await api.variables.getVariableCollectionByIdAsync(collectionId)
    : null;
  if (!collection || !collection.modes.some((m) => m.name === "Value"))
    throw Error(
      "Existing Primitives/Value mode required; no collection/mode will be created.",
    );
  const variables = await api.variables.getLocalVariablesAsync("FLOAT");
  if (
    variables.some(
      (v) => v.variableCollectionId === collection.id && v.name === token.name,
    )
  )
    throw Error(
      "Untracked same-name zero-border variable needs exact-ID review.",
    );
  const modes = JSON.stringify(collection.modes),
    release = engine.index.release,
    fingerprint = engine.index.fingerprint;
  const variable = api.variables.createVariable(
    token.name,
    collection,
    "FLOAT",
  );
  const entry = {
    id: "token:" + token.id,
    kind: "token" as const,
    definition: canonical({
      ...token,
      rendererRevision: bundle.provenance.rendererRevision,
    }),
  };
  await engine.checkpoint(
    { ...entry, definition: canonical({ ...token, pending: true }) },
    variable,
  );
  for (const mode of collection.modes) variable.setValueForMode(mode.modeId, 0);
  variable.description = `Fondue ${bundle.release}. Source-derived native constant; reviewed-native-recipe-constant. Source: ${JSON.stringify(token.provenance?.sourceFiles ?? [])}. Role: border-width. This is not an additional exported CSS token. 0px. Primitives; modes: Value. Numeric CSS rem values use the release root size 16px.`;
  variable.setVariableCodeSyntax("WEB", "0px");
  variable.scopes = ["STROKE_FLOAT"];
  await engine.checkpoint(entry, variable);
  if (
    JSON.stringify(collection.modes) !== modes ||
    engine.index.release !== release ||
    engine.index.fingerprint !== fingerprint
  )
    throw Error("Existing collection/global metadata changed unexpectedly.");
  return {
    status: "installed",
    id: variable.id,
    definition: JSON.parse(entry.definition),
    applied: read(variable, "applied"),
  };
}
