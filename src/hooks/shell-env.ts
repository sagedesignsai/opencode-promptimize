// -------------------------------------------------------------------------
// shell.env — inject environment variables into shell commands
// -------------------------------------------------------------------------

export function createShellEnvHook(projectRoot: string) {
  return async (input: { sessionID?: string }, output: { env: Record<string, string> }) => {
    output.env["PROMPTIMIZE_PROJECT_ROOT"] = projectRoot;
    output.env["PROMPTIMIZE_SESSION_ID"] = input.sessionID ?? "";
  };
}
