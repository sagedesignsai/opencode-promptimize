import type { PluginConfig } from "../types";
import type { Model as ModelV2 } from "@opencode-ai/sdk/v2";

// -------------------------------------------------------------------------
// experimental.provider.small_model — wire up suggestionModel config
// -------------------------------------------------------------------------

export function createSmallModelHook(config: PluginConfig) {
  return async (_input: any, output: { model?: any }) => {
    if (config.suggestionModel) {
      // Parse "provider/model" format (e.g. "anthropic/claude-haiku-3")
      const [providerID, modelID] = config.suggestionModel.split("/");
      if (providerID && modelID) {
        // The hook expects a full ModelV2, but the runtime resolves the
        // complete model object from providerID + modelID. We provide the
        // identifying fields and let the system fill in the rest.
        output.model = { id: modelID, name: modelID, providerID } as ModelV2;
      }
    }
  };
}
